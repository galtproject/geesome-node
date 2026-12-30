import {createServer} from 'node:http';
import {once} from 'node:events';
import {Op} from 'sequelize';
import {normalizeStorageId} from '../app/storageIdentity.js';
import {cleanupFailure} from '../app/modules/staticSiteGenerator/cleanupRetry.js';
import assert from 'node:assert/strict';
import {collectRetiredBlocks} from '../app/modules/storageSpace/siteRetirement.js';

describe('resumed site retirement', () => {
    it('repins newly referenced candidates and skips global GC when none remain eligible', async () => {
        const cid = 'QmYWQu4zcgiBCR5ztA4PYwMyCYXLRuWngxuwnjJVH929mE';
        const pins = [];
        const row: any = {result: {cleanup: {retained: [], candidates: [{storageId: cid, unpinned: true}]}},
            update: async patch => Object.assign(row, structuredClone(patch))};
        const service = {app: {ms: {
            storage: {addPin: async id => pins.push(id), node: {repo: {
                stat: () => { throw Error('GC must be skipped'); },
                gc: () => { throw Error('GC must be skipped'); },
            }}},
            database: {getStorageObjectDeleteSafety: async () => ({blockers: [{key: 'new-reference'}]}),
                sequelize: {model: () => ({count: async () => 0})}},
        }}};
        await collectRetiredBlocks(service, [row], async () => {});
        assert.deepEqual(pins, [cid]);
        assert.equal(row.result.cleanup.candidates[0].unpinned, false);
        assert.equal(row.result.cleanup.candidates[0].retained, true);
        assert.equal(row.status, 'complete_with_retained');
        assert.equal(row.result.cleanup.gc, undefined);
    });

    it('blocks managed GC on uncertain current roots, then retries read-only proofs once per canonical CID', async () => {
        const cid = 'QmYWQu4zcgiBCR5ztA4PYwMyCYXLRuWngxuwnjJVH929mE';
        const root = normalizeStorageId(cid);
        const row: any = {status: 'gc_pending', result: {cleanup: {retained: [], candidates: [
            {storageId: 'QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS', unpinned: true}
        ]}}, update: async patch => Object.assign(row, structuredClone(patch))};
        const calls = [];
        let failure = 'options';
        const server = createServer((req, res) => {
            calls.push('dag');
            res.statusCode = failure === 'child' ? 500 : 200;
            res.end(JSON.stringify({TotalSize: 50, UniqueBlocks: 2, DagStats: [{Cid: cid, Size: 50, NumBlocks: 2}]}));
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const node = {
            getEndpointConfig: () => ({protocol: 'http:', host: '127.0.0.1', port: (server.address() as any).port, pathname: '/api/v0'}),
            pin: {ls() {}},
            repo: {
                stat: async () => ({repoSize: 50}),
                async *gc() { calls.push('gc'); }
            },
            block: {stat: async () => { throw Error('not found'); }}
        };
        const options = JSON.stringify({composition: {feedPath: 'feed', directoryContentId: 1}});
        const service = {models: {StaticSite: {findAll: async query => {
            assert.equal(query.where.entityType, 'group');
            const after = query.where.id[Op.gt];
            if (after) {
                assert.equal(after, 100);
                return [{id: 101, storageId: root, options}];
            }
            return Array.from({length: query.limit}, (_, i) => ({id: i + 1, storageId: i ? 'ignored' : cid,
                options: i ? ['', 'null', '{}', '[]'][i % 4] : failure === 'options' ? 'PRIVATE_SENTINEL' : options}));
        }}}, app: {ms: {
            storage: {node, assertKuboRecursivePin: async (id, opts) => {
                calls.push('pin');
                assert.equal(id, root);
                assert.ok(opts.signal);
                if (failure === 'pin') {
                    throw Error('missing recursive pin PRIVATE_SENTINEL');
                }
            }},
            database: {getStorageObjectDeleteSafety: async () => ({blockers: []}),
                sequelize: {model: () => ({count: async () => 0})}}
        }}};
        const run = () => collectRetiredBlocks(service, [row], async () => {
            if (failure === 'fence' && calls.includes('dag')) {
                throw Error('storage_fence_lost');
            }
        });
        try {
            const blocked = () => assert.rejects(run(), (error: any) => {
                assert.equal(error.code, 'composed_site_gc_check_failed');
                assert.doesNotMatch(cleanupFailure(row, error).error, /PRIVATE_SENTINEL/);
                return true;
            });
            await blocked();
            failure = 'pin';
            await blocked();
            failure = 'child';
            await blocked();
            assert.deepEqual(calls, ['pin', 'pin', 'dag']);
            assert.equal(row.result.cleanup.gc, undefined);
            await row.update(cleanupFailure(row, Error('composed_dag_unavailable')));
            assert.equal(row.status, 'gc_pending');
            calls.length = 0;
            failure = 'fence';
            await assert.rejects(run(), /storage_fence_lost/);
            assert.deepEqual(calls, ['pin', 'dag']);
            calls.length = 0;
            failure = '';
            await run();
            assert.deepEqual(calls, ['pin', 'dag', 'gc']);
            assert.equal(row.status, 'complete');
        } finally {
            server.closeAllConnections();
            server.close();
        }
    });
});
