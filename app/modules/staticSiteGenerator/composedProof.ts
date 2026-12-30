import {Headers, request} from 'undici';
import {createHash} from 'node:crypto';
import {CID} from 'multiformats/cid';
import {normalizeStorageId, sameCid} from '../../storageIdentity.js';
import {bounded} from './contentListPublication.js';

// Kubo 0.42 emits one aggregate only after traversal with progress disabled.
// Use the RPC directly so we can require offline mode and inspect error trailers.
export function proveLocalDag(app, cid: string, limits = {}) {
    const root = normalizeStorageId(cid);
    const endpoint = app.ms.storage.node.getEndpointConfig();
    const url = new URL(`${endpoint.protocol}//${endpoint.host}:${endpoint.port}${endpoint.pathname.replace(/\/$/, '')}/dag/stat`);
    return bounded(async ({signal, timeout}) => {
        url.search = new URLSearchParams({arg: root, offline: 'true', progress: 'false', timeout: timeout + 'ms'}).toString();
        const response = await request(url, {method: 'POST', signal,
            headers: Object.fromEntries(new Headers(app.config?.storageConfig?.goNode?.headers))});
        let body = '';
        for await (const chunk of response.body) {
            body += chunk.toString();
            if (body.length > 8192) {
                throw Error('composed_dag_response_too_large');
            }
        }
        if (response.statusCode !== 200 || response.trailers['x-stream-error'] || response.headers['x-stream-error']) {
            throw Error('composed_dag_unavailable');
        }
        const result = JSON.parse(body);
        const stat = result?.DagStats?.[0];
        if (!Array.isArray(result?.DagStats) || result.DagStats.length !== 1 || !sameCid(stat?.Cid, root)
            || !Number.isSafeInteger(stat.NumBlocks) || stat.NumBlocks < 1 || stat.NumBlocks !== result.UniqueBlocks
            || !Number.isSafeInteger(stat.Size) || stat.Size < 1 || stat.Size !== result.TotalSize
            || result.Error || stat.Error) {
            throw Error('composed_dag_incomplete');
        }
    }, limits);
}

type Link = {cid: string; size: number; type: string};

// Kubo's client can keep cancellation listeners until a request signal aborts.
// Give each RPC its own signal while preserving the proof deadline and fence.
function offlineRead(options) {
    options.signal.throwIfAborted();
    return {...options, offline: true, signal: AbortSignal.any([options.signal])};
}

async function links(node, cid, options, details = false) {
    const entries = new Map<string, Link>();
    for await (const entry of node.ls(normalizeStorageId(cid), {...offlineRead(options), resolveType: details, size: details})) {
        if (!entry.name || entries.has(entry.name)) {
            throw Error('composed_invalid_link');
        }
        entries.set(entry.name, {cid: normalizeStorageId(String(entry.cid)), size: entry.size, type: entry.type});
    }
    return entries;
}

export function readCompositionSource(node, cid, feedPath) {
    return bounded(async options => {
        const entries = new Map(Array.from(await links(node, cid, options), ([name, link]) => [name, link.cid]));
        if (entries.has(feedPath)) {
            throw Error('site_composition_mount_exists');
        }
        const index = entries.get('index.html');
        if (!index) {
            throw Error('incorrect_site_composition_index');
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of node.cat(index, offlineRead(options))) {
            size += chunk.length;
            if (size > 1024 * 1024) {
                throw Error('incorrect_site_composition_index');
            }
            chunks.push(chunk);
        }
        if (!size) {
            throw Error('incorrect_site_composition_index');
        }
        return {entries, html: Buffer.concat(chunks).toString('utf8')};
    });
}

export function originalPath(content) {
    normalizeStorageId(content.storageId);
    if (content.extension && /[\\/\0?#%]/.test(content.extension)) {
        throw Error('static_site_path_invalid');
    }
    return 'content/' + content.storageId + (content.extension ? '.' + content.extension : '');
}

export function verifyComposition(node, root, source: Map<string, string>, feedPath, files: Map<string, string>, publicDir) {
    return bounded(async options => {
        const top = await links(node, root, options);
        if (!top.has(feedPath) || top.size !== source.size + 1) {
            throw Error('composed_mount_mismatch');
        }
        for (const [name, cid] of source) {
            if (!sameCid(top.get(name)?.cid, cid)) {
                throw Error('composed_source_mismatch');
            }
        }
        // The client bundle is added to the imported public directory.
        for (const [name, {cid}] of await links(node, publicDir, options)) {
            if (name !== 'client.js') {
                files.set('public/' + name, cid);
            }
        }
        const resolve = resolver(node, top.get(feedPath).cid, options);
        for (const [path, cid] of files) {
            if (!sameCid((await resolve(path)).cid, cid)) {
                throw Error('composed_asset_mismatch');
            }
        }
    });
}

function resolver(node, root, options, details = false) {
    const cache = new Map<string, Map<string, Link>>();
    return async (path: string) => {
        let current: Link = {cid: root, size: 0, type: 'dir'};
        for (const name of path.split('/')) {
            if (!cache.has(current.cid)) {
                cache.set(current.cid, await links(node, current.cid, options, details));
            }
            current = cache.get(current.cid).get(name);
            if (!current) {
                throw Error('composed_asset_missing');
            }
        }
        return current;
    };
}

// Record hashes while encoding. Most imports need only one ls per directory.
// A chunked generated file or differently encoded legacy original may require
// streaming that file alone, since a UnixFS DAG CID isn't a byte digest.
export function editorImportProof() {
    const files = new Map<string, {size: number; digest: Buffer; cid?: string}>();
    function expect(path: string, bytes: Buffer | string, cid?: string) {
        files.set(path, {size: Buffer.byteLength(bytes), digest: createHash('sha256').update(bytes).digest(), cid});
    }
    function verify(node, root) {
        return bounded(async options => {
            const resolve = resolver(node, root, options, true);
            for (const [path, expected] of files) {
                const link = await resolve(path);
                if (link.type !== 'file' || link.size !== expected.size) {
                    throw Error('composed_editor_asset_mismatch');
                }
                if (sameCid(link.cid, expected.cid)) {
                    continue;
                }
                const cid = CID.parse(link.cid);
                if (cid.code === 0x55 && cid.multihash.code === 0x12) {
                    if (!expected.digest.equals(cid.multihash.digest)) {
                        throw Error('composed_editor_asset_mismatch');
                    }
                    continue;
                }
                const hash = createHash('sha256');
                let size = 0;
                for await (const chunk of node.cat(link.cid, offlineRead(options))) {
                    size += chunk.length;
                    if (size > expected.size) {
                        throw Error('composed_editor_asset_mismatch');
                    }
                    hash.update(chunk);
                }
                if (size !== expected.size || !expected.digest.equals(hash.digest())) {
                    throw Error('composed_editor_asset_mismatch');
                }
            }
        });
    }
    return {expect, verify};
}
