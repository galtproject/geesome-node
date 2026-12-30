import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {normalizeStorageId} from '../app/storageIdentity.js';
import {editorImportProof, originalPath, proveLocalDag, readCompositionSource, verifyComposition} from '../app/modules/staticSiteGenerator/composedProof.js';

const root = normalizeStorageId('QmYWQu4zcgiBCR5ztA4PYwMyCYXLRuWngxuwnjJVH929mE');
const file = normalizeStorageId('QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS');
const feed = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclqavt3bvrrzi';

describe('composed publication proof', () => {
    it('requires a single final offline aggregate for the requested root and rejects late errors and stalls', async () => {
        const stat = {Cid: root, NumBlocks: 2, Size: 100};
        const complete = {UniqueBlocks: 2, TotalSize: 100, DagStats: [stat]};
        let body = JSON.stringify(complete);
        let trailer = false;
        const server = createServer((req, res) => {
            const url = new URL(req.url, 'http://localhost');
            assert.equal(url.pathname, '/api/v0/dag/stat');
            assert.equal(url.searchParams.get('arg'), root);
            assert.equal(url.searchParams.get('offline'), 'true');
            assert.equal(url.searchParams.get('progress'), 'false');
            assert.equal(req.headers.authorization, 'fixture');
            res.writeHead(200, {Trailer: 'X-Stream-Error'});
            if (trailer) {
                res.addTrailers({'X-Stream-Error': 'missing block'});
            }
            if (body !== null) {
                res.end(body);
            }
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const node = {getEndpointConfig: () => ({protocol: 'http:', host: '127.0.0.1',
            port: (server.address() as any).port, pathname: '/api/v0'})};
        const app = {ms: {storage: {node}}, config: {storageConfig: {goNode: {headers: {authorization: 'fixture'}}}}};
        try {
            await proveLocalDag(app, root);
            trailer = true;
            await assert.rejects(proveLocalDag(app, root), /unavailable/);
            trailer = false;
            for (body of ['', root, body + '\n' + body, JSON.stringify(stat),
                JSON.stringify({...complete, UniqueBlocks: 1}), JSON.stringify({...complete, DagStats: [{...stat, Cid: file}]})]) {
                await assert.rejects(proveLocalDag(app, root));
            }
            body = null;
            await assert.rejects(proveLocalDag(app, root, {timeout: 30}), {name: 'TimeoutError'});
            await assert.rejects(proveLocalDag(app, root, {signal: AbortSignal.abort(Error('storage_fence_lost'))}), /fence_lost/);
        } finally {
            server.closeAllConnections();
            server.close();
        }
    });

    it('checks preserved subtrees, explicit index replacement, mount, client and original paths', async () => {
        const source = {'index.html': file, media: file};
        const top = {...source, blog: feed};
        const path = originalPath({storageId: file, extension: 'png'});
        const children = {'index.html': root, public: file, content: file};
        const assets = {'client.js': root, [path.split('/')[1]]: file};
        const node = {async *ls(cid, options) {
            assert.ok(options.offline && options.signal);
            const entries = cid === root ? top : cid === feed ? children : assets;
            for (const [name, id] of Object.entries(entries)) {
                yield {name, cid: id};
            }
        }, async *cat() { yield Buffer.from('index'); }};
        delete top.blog;
        const {entries} = await readCompositionSource(node, root, 'blog');
        const check = () => verifyComposition(node, root, entries, 'blog',
            new Map([['index.html', root], ['public/client.js', root], [path, file]]), file);
        await assert.rejects(check(), /mount/);
        top.blog = feed;
        await check();
        top['index.html'] = root;
        await assert.rejects(check(), /source/);
        entries.set('index.html', root);
        await check();
        top.media = root;
        await assert.rejects(check(), /source/);
        top.media = file;
        assets['client.js'] = file;
        await assert.rejects(check(), /asset_mismatch/);
        assets['client.js'] = root;
        delete assets[path.split('/')[1]];
        await assert.rejects(check(), /asset_missing/);
        assert.throws(() => originalPath({extension: 'png'}), {code: 'invalid_storage_id'});
    });

    it('requires only emitted previews and checks original fallback without rereading the image', async () => {
        const proof = editorImportProof();
        proof.expect('media/1.png', 'abc', file);
        const node = {async *ls(cid) {
            yield cid === root ? {name: 'media', cid: feed, type: 'dir'}
                : {name: '1.png', cid: file, type: 'file', size: 3};
        }};
        await proof.verify(node, root);
        proof.expect('media/1.400.webp', 'xyz');
        await assert.rejects(proof.verify(node, root), /asset_missing/);
    });
});

describe('editor import integrity', () => {
    it('isolates Kubo cancellation listeners across directory reads', async () => {
        const requests = new Set<AbortSignal>();
        const proof = editorImportProof();
        proof.expect('nested/index.html', 'abc');
        function record({signal, offline}) {
            assert.equal(offline, true);
            assert.equal(signal.aborted, false);
            assert.ok(!requests.has(signal));
            requests.add(signal);
        }
        await proof.verify({
            async *ls(cid, options) {
                record(options);
                yield cid === root ? {name: 'nested', cid: feed, type: 'dir'}
                    : {name: 'index.html', cid: file, type: 'file', size: 3};
            },
            async *cat(cid, options) {
                record(options);
                yield Buffer.from('abc');
            }
        }, root);
        assert.equal(requests.size, 3);
    });

    it('rejects empty indexes, same-size raw substitutions and incomplete or corrupt UnixFS streams', async () => {
        const {CID} = await import('multiformats/cid');
        const {sha256} = await import('multiformats/hashes/sha2');
        let cid = CID.createV1(0x55, await sha256.digest(Buffer.from('bad'))).toString();
        let data = '';
        const node = {
            async *ls() { yield {name: 'index.html', cid, type: 'file', size: 3}; },
            async *cat(_id, options) {
                assert.equal(options.offline, true);
                yield Buffer.from(data);
            }
        };
        await assert.rejects(readCompositionSource(node, root, 'blog'), /incorrect_site_composition_index/);
        const proof = editorImportProof();
        proof.expect('index.html', 'abc', feed);
        data = 'abc';
        await assert.rejects(proof.verify(node, root), /asset_mismatch/);
        cid = file;
        for (data of ['ab', 'xyz', 'abcd']) {
            await assert.rejects(proof.verify(node, root), /asset_mismatch/);
        }
        data = 'abc';
        await proof.verify(node, root);
    });
});
