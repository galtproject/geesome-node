import assert from 'node:assert/strict';
import {contentPaths, provePin, verifyTree} from '../app/modules/staticSiteGenerator/contentListPublication.js';
import {variants} from '../app/storageIdentity.js';

const root = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclqavt3bvrrzi';
const original = variants(root).find(item => item.startsWith('Qm'));
const preview = 'QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS';
const content = {id: 1, type: 'image', storageId: original, extension: 'jpg', previewStorageId: preview};

describe('content list publication proof', () => {
    it('requires numbered paths for new renders and validates older combined directories by exact CID', async () => {
        const manifest = [content, content];
        const entries = [{name: original + '.jpg', cid: root}, {name: preview + '.jpg', cid: preview}];
        const storage = {node: {
            async *ls(path) {
                if (path === root) {
                    yield* ['index.html', 'clientData.js', 'content'].map(name => ({name, cid: preview}));
                } else {
                    yield* entries;
                }
            },
            async *cat() {
                yield Buffer.from('export default ' + JSON.stringify({contents: manifest}));
            }
        }};
        await verifyTree(storage, original);
        await assert.rejects(() => verifyTree(storage, original, manifest), {code: 'static_site_asset_mismatch'});
        entries[1].cid = root;
        await assert.rejects(() => verifyTree(storage, original), {code: 'static_site_asset_mismatch'});
        assert.equal(contentPaths([{...content, previewStorageId: null}]).size, 1);
    });

    it('requires fresh proof with a bounded signal even after addPin resolves', async () => {
        await assert.rejects(() => provePin({}, root), /unsupported/);
        let calls = 0;
        const storage = {node: {pin: {ls() {}}}, addPin: async () => {},
            assertKuboRecursivePin: async (id, options) => {
                assert.equal(id, root);
                assert.ok(options.signal && options.timeout > 0);
                if (++calls > 1) {
                    throw Error('unconfirmed');
                }
            }};
        await provePin(storage, original, true);
        await assert.rejects(() => provePin(storage, original, true), /unconfirmed/);
    });
});
