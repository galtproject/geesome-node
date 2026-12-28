import assert from 'node:assert/strict';
import {ownerRoute} from '../app/modules/staticSiteGenerator/ownerSite.js';
import {verifyOwnerSite} from '../bash/verifyOwnerSite.js';

describe('owner site admission', () => {
    it('never promotes feed, control, infrastructure or ambiguous paths', () => {
        for (const path of ['/feed/', '/Feed/index.html', '/api/app.js', '/ipfs/x', '/ipns/x', '/v1/x',
            '/content-data/x', '/_sites/x', '/.env.js', '/a/.git/x.js', '/routes.json', '/a//b.js',
            '/a/../b.js', '/%66eed/index.html', '/a/b/c/d/e/app.js', '/app.js/']) {
            assert.equal(ownerRoute(path), undefined, path);
        }
        assert.equal(ownerRoute('/a/b/c/d/app.js')?.kind, 'owner-resource');
        assert.equal(ownerRoute('/a/b/c/d/')?.kind, 'owner-page');
    });

    it('requires an unchanged source and bounds both individual files and the entire tree', async () => {
        const cid = 'bafybeihwiatovspuo5s3ek44u56xqcuflz5lrrrjfjlsstd3stde6gig6a';
        const index = {Name: 'index.html', Type: 2, Size: 1, Hash: 'index'};
        const asset = {Name: 'app.js', Type: 2, Size: 8 * 1024 * 1024, Hash: 'script'};
        const feed = {Name: 'feed', Type: 1, Size: 0, Hash: 'feed'};
        const original = global.fetch;
        const storage = process.env.STORAGE_URL;
        process.env.STORAGE_URL = 'http://localhost:5001';
        function check(entries, published = entries) {
            const lists = [[...published, feed], entries];
            global.fetch = async () => Response.json({Objects: [{Links: lists.shift()}]});
            return verifyOwnerSite(cid, cid);
        }
        try {
            await check([index, asset]);
            await assert.rejects(check([index], [{...index, Hash: 'changed'}]), /unchanged/);
            await assert.rejects(check([index, {...asset, Size: asset.Size + 1}]), /size/);
            await assert.rejects(check([index, ...Array.from({length: 16}, (_, i) => ({...asset, Name: i + '.js'}))]), /size/);
            await assert.rejects(check([index, ...Array.from({length: 4096}, (_, i) => ({...asset, Name: i + '.js', Size: 1}))]), /too many/);
        } finally {
            global.fetch = original;
            if (storage === undefined) {
                delete process.env.STORAGE_URL;
            } else {
                process.env.STORAGE_URL = storage;
            }
        }
    });
});
