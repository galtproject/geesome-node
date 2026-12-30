import {createHash, randomUUID} from 'node:crypto';
import {Op} from 'sequelize';
import {normalizeStorageId, sameCid, variants} from '../../storageIdentity.js';
import {storageRpcOptions} from '../storage/rpcDeadline.js';
import {problem} from '../content/publicationInput.js';

export function contentPaths(contents) {
    const paths = new Map<string, string>();
    for (const [i, item] of contents.entries()) {
        if (!item || !Number.isSafeInteger(Number(item.id))) {
            problem('static_site_render_source_changed');
        }
        if (item.type === 'text') {
            continue;
        }
        const add = (dir, cid, ext) => {
            normalizeStorageId(cid);
            if (/[\\/\0]/.test(String(ext))) {
                problem('static_site_path_invalid');
            }
            paths.set(`${dir}/${i + 1}_${cid}.${ext}`, cid);
        };
        add('content', item.storageId, item.extension);
        if (item.previewStorageId) {
            add('preview', item.previewStorageId, item.previewExtension || item.extension);
        }
    }
    return paths;
}

// Race even adapters that fail to settle an iterator on abort.
export async function bounded<T>(run: (options: any) => Promise<T>, limits = {}) {
    const options = storageRpcOptions(limits);
    const {signal} = options;
    signal.throwIfAborted();
    let abort;
    const stopped = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, {once: true});
    });
    try {
        const value = await Promise.race([run(options), stopped]);
        signal.throwIfAborted();
        return value;
    } finally {
        signal.removeEventListener('abort', abort);
    }
}

export async function provePin(storage, cid, pin = false, limits = {}) {
    const root = normalizeStorageId(cid);
    if (!storage.node?.pin?.ls || typeof storage.assertKuboRecursivePin !== 'function') {
        problem('static_site_pin_proof_unsupported');
    }
    if (pin) {
        await bounded(options => storage.addPin(root, {...options, recursive: true}), limits);
    }
    await bounded(options => storage.assertKuboRecursivePin(root, options), limits);
}

export async function verifyTree(storage, cid, expected?, files = {}) {
    const root = normalizeStorageId(cid);
    return bounded(async options => {
        const links = async path => {
            const result = new Map<string, string>();
            for await (const entry of storage.node.ls(path, {...options, resolveType: false, size: false})) {
                if (result.has(entry.name)) {
                    problem('static_site_duplicate_path');
                }
                result.set(entry.name, String(entry.cid));
            }
            return result;
        };
        const top = await links(root);
        for (const [name, id] of Object.entries(files)) {
            const actual = name === 'public/client.js' && top.has('public')
                ? (await links(top.get('public'))).get('client.js') : top.get(name);
            if (!sameCid(actual, id)) {
                problem('static_site_asset_mismatch');
            }
        }
        const read = async name => {
            if (!top.has(name)) {
                problem('static_site_asset_missing');
            }
            let size = 0;
            const chunks = [];
            for await (const chunk of storage.node.cat(top.get(name), options)) {
                size += chunk.length;
                if (size > 32 * 1024 * 1024) {
                    problem('static_site_asset_too_large');
                }
                chunks.push(Buffer.from(chunk));
            }
            if (!size) {
                problem('static_site_asset_empty');
            }
            return Buffer.concat(chunks);
        };
        const js = await read('clientData.js');
        const html = await read('index.html');
        const text = js.toString().trim();
        if (!text.startsWith('export default ')) {
            problem('static_site_manifest_invalid');
        }
        const {contents} = JSON.parse(text.slice(15).replace(/;$/, ''));
        if (!Array.isArray(contents) || !contents.length || expected && JSON.stringify(contents) !== JSON.stringify(expected)) {
            problem('static_site_manifest_invalid');
        }
        const dirs = new Map();
        for (const [path, id] of contentPaths(contents)) {
            const [directory, name] = path.split('/');
            const dir = !expected && directory === 'preview' && !top.has('preview') ? 'content' : directory;
            if (!top.has(dir)) {
                problem('static_site_asset_missing');
            }
            if (!dirs.has(dir)) {
                dirs.set(dir, await links(top.get(dir)));
            }
            const linksByName = dirs.get(dir);
            const actual = linksByName.get(name) ?? (!expected && linksByName.get(name.replace(/^\d+_/, '')));
            if (!sameCid(actual, id)) {
                problem('static_site_asset_mismatch');
            }
        }
        const hash = bytes => createHash('sha256').update(bytes).digest('hex');
        return {contents, clientDataSha256: hash(js), htmlSha256: hash(html)};
    });
}

export async function publishedSite(models, storageId, owner = {}) {
    const cid = normalizeStorageId(storageId);
    const current = await models.StaticSite.findOne({where: {...owner, entityType: 'content-list',
        storageId: {[Op.in]: variants(cid)}}});
    if (current) {
        return current;
    }
    return historicalContentList(models, cid, owner);
}

export async function historicalContentList(models, cid, owner = {}) {
    const revisions = await models.Revision.findAll({where: {storageId: cid, retiredAt: null,
        ...(owner['userId'] ? {userId: owner['userId']} : {}), ...(owner['id'] ? {staticSiteId: owner['id']} : {})}});
    for (const revision of revisions) {
        const record = await models.Publication.findOne({where: {revisionId: revision.id, storageId: cid,
            userId: revision.userId, staticSiteId: revision.staticSiteId}});
        const retained = Number.isSafeInteger(revision.replacementId) && revision.replacementId > 0
            && revision.workPath === `/ssg-retained/${revision.replacementId}`;
        if (!record && !retained) {
            continue;
        }
        const site = await models.StaticSite.findOne({where: {id: revision.staticSiteId, userId: revision.userId,
            entityType: 'content-list'}});
        if (site) {
            return {...site.toJSON(), storageId: cid, options: record?.options || '{}'};
        }
    }
    return null;
}

export async function promote(app, models, site, revision, storageId, options, assertHeld, checkpoint?) {
    const cid = normalizeStorageId(storageId);
    if (site.storageId && !sameCid(site.storageId, cid)) {
        await provePin(app.ms.storage, site.storageId, true);
    }
    await provePin(app.ms.storage, cid, true);
    await app.ms.database.sequelize.transaction(async transaction => {
        const locked = await models.StaticSite.findOne({where: {id: site.id, userId: site.userId, entityType: 'content-list'},
            transaction, lock: transaction.LOCK.UPDATE});
        if (!locked || locked.storageId !== site.storageId || locked.options !== site.options) {
            problem('static_site_changed');
        }
        const record = async (row, root, snapshot) => {
            await models.Publication.upsert({revisionId: row.id, storageId: root, staticSiteId: site.id,
                userId: site.userId, options: snapshot || '{}'}, {transaction});
        };
        if (locked.storageId && !sameCid(locked.storageId, cid)) {
            const old = normalizeStorageId(locked.storageId);
            const identity = {userId: site.userId, staticSiteId: site.id, storageId: old};
            const records = await models.Publication.findAll({where: identity, transaction});
            const previous = await models.Revision.findAll({where: {...identity, retiredAt: null,
                id: {[Op.in]: records.map(record => record.revisionId)}}, transaction});
            if (previous.length) {
                // Capture the last live policy after owner edits. Multiple registered
                // renders of these bytes must never relax a prior indexing restriction.
                const options = previous.length === 1 ? locked.options : '{}';
                await models.Publication.update({options: options || '{}'}, {where: {...identity,
                    revisionId: {[Op.in]: previous.map(row => row.id)}}, transaction});
            } else {
                // A legacy current pointer proves only the live root, never a scratch revision.
                const legacy = await models.Revision.create({...identity, id: randomUUID(),
                    workPath: '/' + locked.staticId + '-site'}, {transaction});
                await record(legacy, old, locked.options);
            }
        }
        const [count] = await models.Revision.update({storageId: cid}, {where: {id: revision.id, userId: site.userId,
            staticSiteId: site.id, storageId: revision.storageId || null, retiredAt: null}, transaction});
        if (count !== 1) {
            problem('static_site_revision_changed');
        }
        const snapshot = JSON.stringify(options);
        await record(revision, cid, snapshot);
        await locked.update({storageId, options: snapshot}, {transaction});
        await checkpoint?.(transaction);
        await assertHeld();
    });
}
