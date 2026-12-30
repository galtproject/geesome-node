import {noteStorageActivity} from '../app/modules/staticSiteGenerator/cleanupActivity.js';
import {countStorageHolds} from '../app/modules/asyncOperation/storageHolds.js';
import {DurableUploads} from '../app/modules/content/durableUploads.js';
import {prepareImageBundle, savePreparedImage} from '../app/modules/content/preparedImage.js';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {watermarkDriver} from '../app/modules/drivers/convert/imageWatermarkHelpers.js';
import {QueryTypes} from 'sequelize';
import {withStorageFence, withStorageTaskLock, withStorageWorker} from '../app/storageLifecycle.js';
import {collectRetiredBlocks} from '../app/modules/storageSpace/siteRetirement.js';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import {digest, sameCid} from '../app/storageIdentity.js';
import {pageCid, readSiteData} from '../app/modules/staticSiteGenerator/siteData.js';
import {readArchive} from './helpers/archive.js';
import {StaticSiteRenderRecovery} from '../app/modules/staticSiteGenerator/renderRecovery.js';
import {SiteReplacements} from '../app/modules/staticSiteGenerator/replacements.js';
import {configureSiteReplacements} from '../app/modules/staticSiteGenerator/replacementWorker.js';
import {getModule as staticSiteModule} from '../app/modules/staticSiteGenerator/index.js';

const imageDriver = (watermark = null, policy = 'publication-webp-v1') => ({name: 'imageOptimize', module: 'convert',
    params: {policy, ...(watermark ? {watermark} : {})}});

async function processCleanupNow(service) {
    for (const row of await service.jobs.list(['retiring', 'gc_pending'], 100)) {
        await row.update({result: {...row.result, cleanupQueuedAt: new Date(1).toISOString()}});
    }
    noteStorageActivity(service.app, Date.now() - 61000);
    await service.processQueue();
}

describe('persisted image saving and local site retirement', function () {
    this.timeout(120000);
    let app: any, user: any, group: any, admin: any;
    const resave = (userId, id, apiKeyId = null, watermark = null, policy = 'publication-webp-v1') =>
        app.ms.content.requestResave(userId, id, apiKeyId, watermark?.name === 'imageOptimize' ? watermark : imageDriver(watermark, policy));
    before(async () => {
        const config = (await import('../app/config.js')).default;
        config.storageConfig.jsNode.pass = 'test test test test test test test test test test';
        app = await (await import('../app/index.js')).default({storageConfig: config.storageConfig, port: 7771});
        await app.flushDatabase();
        admin = (await app.setup({email: 'admin@admin.com', name: 'admin', password: 'admin'})).user;
        user = await app.registerUser({email: 'optimize@test.com', name: 'optimize', password: 'pass', permissions: ['user:all']});
        group = await app.ms.group.createGroup(user.id, {name: 'optimize_private', title: 'Private', isPublic: false});
    });
    after(async () => { await app?.stop(); });

    it('records opt-in first-use resave stages and distinguishes a later cached receipt', async () => {
        const previous = process.env.GEESOME_IMAGE_RESAVE_TIMINGS;
        try {
            process.env.GEESOME_IMAGE_RESAVE_TIMINGS = '1';
            const bytes = await sharp({create: {width: 47, height: 73, channels: 3, background: '#a76291'}}).png().toBuffer();
            const source = await app.ms.content.saveData(user.id, bytes, 'timing-source.png', {driver: {raw: true}, waitForPin: true});
            const accepted = await resave(user.id, source.id, null, null, 'publication-jpeg95-v1');
            assert.equal(accepted.status, 'queued');
            assert.equal(accepted.timings, undefined);
            await app.ms.content.processResaveQueue();
            const queue = await app.ms.asyncOperation.getUserOperationQueue(user.id, accepted.id);
            const output = JSON.parse(queue.asyncOperation.output);
            assert.equal(output.timings.reused, false);
            assert.equal(output.timings.counters.inputBytes, bytes.length);
            for (const name of ['source_open', 'input_read', 'encode', 'preview_total', 'storage_write', 'db_add', 'manifest', 'provenance_write']) {
                assert.ok(output.timings.spans.some(span => span.name === name && span.outcome === 'ok'), name);
            }
            const repeat = await resave(user.id, source.id, null, null, 'publication-jpeg95-v1');
            assert.equal(repeat.status, 'completed');
            assert.equal(repeat.timings.reused, true);
            assert.equal(repeat.content.id, output.content.id);
            assert.ok(!repeat.timings.spans.some(span => span.name === 'encode'));
        } finally {
            if (previous === undefined) {
                delete process.env.GEESOME_IMAGE_RESAVE_TIMINGS;
            } else {
                process.env.GEESOME_IMAGE_RESAVE_TIMINGS = previous;
            }
        }
    });

    it('accepts durable browser uploads for two owners during GC and imports once per owner afterward', async () => {
        const bytes = await sharp({create: {width: 19, height: 23, channels: 3, background: '#5c39a2'}}).png().toBuffer();
        let enter, release;
        const entered = new Promise<void>(resolve => { enter = resolve; });
        const held = new Promise<void>(resolve => { release = resolve; });
        const gc = withStorageFence(app, 'exclusive', async () => {
            for await (const _item of app.ms.storage.node.repo.gc()) { /* real Kubo GC */ }
            enter();
            await held;
        });
        await entered;
        const receipts = [];
        try {
            for (const owner of [user, admin]) {
                const token = await app.generateUserApiKey(owner.id, {scopes: ['assets:write']});
                const form = new FormData();
                form.append('file', new Blob([bytes]), 'maintenance.png');
                form.append('async', 'true');
                form.append('path', `/uploads/${randomUUID()}.png`);
                form.append('driver[raw]', 'true');
                const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-file`,
                    {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
                assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
                const receipt = await response.json();
                assert.ok(receipt.asyncOperationId);
                const operation = await app.ms.asyncOperation.getAsyncOperation(owner.id, receipt.asyncOperationId);
                assert.equal(operation.inProcess, true);
                assert.equal(JSON.parse(operation.output).upload.phase, 'staged');
                receipts.push({owner, receipt});
            }
        } finally { release(); await gc; }
        for (let attempt = 0; attempt < 30; attempt++) {
            await app.ms.content.durableUploads.processQueue();
            const rows = await Promise.all(receipts.map(({owner, receipt}) => app.ms.asyncOperation.getAsyncOperation(owner.id, receipt.asyncOperationId)));
            if (rows.every(row => !row.inProcess)) {
                break;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        const contents = [];
        for (const {owner, receipt} of receipts) {
            const operation = await app.ms.asyncOperation.getAsyncOperation(owner.id, receipt.asyncOperationId);
            assert.equal(operation.errorMessage, null);
            assert.equal(operation.inProcess, false);
            assert.ok(operation.contentId);
            const content = await app.ms.database.getContent(operation.contentId);
            assert.equal(content.userId, owner.id);
            assert.deepEqual(Buffer.from((await app.ms.storage.getFileData(content.storageId)).slice()), bytes);
            contents.push(content);
        }
        assert.equal(contents[0].storageId, contents[1].storageId);
        assert.notEqual(contents[0].id, contents[1].id);
    });

    it('stages prepared bundles during maintenance, deduplicates lost receipts and recovers the same queued operation', async () => {
        const bytes = await sharp({create: {width: 37, height: 49, channels: 3, background: '#7342ae'}}).png().toBuffer();
        const source = await app.ms.content.saveData(user.id, bytes, 'async-prepared-source.png', {driver: {raw: true}, waitForPin: true});
        const bundle = await prepareImageBundle(bytes, source);
        const token = await app.generateUserApiKey(user.id, {scopes: ['content:write']});
        const foreignToken = await app.generateUserApiKey(admin.id, {scopes: ['content:write']});
        const url = `http://127.0.0.1:${process.env.PORT || 7771}/v1/user/`;
        const send = async (key = token) => {
            const form = new FormData();
            form.append('manifest', JSON.stringify(bundle.manifest));
            form.append('async', 'true');
            for (const [slot, value] of Object.entries(bundle.files)) {
                form.append(slot, new Blob([value as Buffer]), slot);
            }
            return fetch(url + 'save-prepared-image', {method: 'POST', headers: {Authorization: `Bearer ${key}`,
                'X-Geesome-Storage-Admission-Ms': '1'}, body: form});
        };
        let enter, release;
        const entered = new Promise<void>(resolve => {enter = resolve;});
        const held = new Promise<void>(resolve => {release = resolve;});
        const maintenance = withStorageFence(app, 'exclusive', async () => {enter(); await held;});
        await entered;
        let accepted;
        try {
            const response = await send();
            assert.equal(response.status, 200, await response.clone().text());
            accepted = await response.json() as any;
            assert.ok(accepted.asyncOperationId);
            assert.equal(accepted.bundleHash, digest(bundle.manifest));
            assert.equal(accepted.sourceContentId, source.id);
            const lookup = async key => (await (await fetch(url + 'prepared-image-operations/' + accepted.bundleHash,
                {headers: {Authorization: `Bearer ${key}`}})).json()) as any;
            assert.equal((await lookup(token)).operation.asyncOperationId, accepted.asyncOperationId);
            assert.equal((await lookup(foreignToken)).operation, null);
            assert.equal((await (await send()).json() as any).asyncOperationId, accepted.asyncOperationId);
            assert.equal((await send(foreignToken)).status, 403);
            const uploads = app.ms.content.durableUploads;
            await uploads.processQueue();
            const operation = await uploads.Operation.findByPk(accepted.asyncOperationId);
            assert.equal(operation.finishedAt, null);
            assert.equal(operation.module, 'prepared-image-upload');
            await app.ms.asyncOperation.closeAllAsyncOperation();
            await operation.reload();
            assert.equal(operation.errorType, null);
            assert.equal(await countStorageHolds(app, source.storageId) > 0, true);
            // Startup can resume staged bytes without creating another operation.
            await new DurableUploads(app, uploads.policy).recover();
        } finally {release(); await maintenance;}
        await app.ms.content.durableUploads.processQueue();
        const operation = await app.ms.content.durableUploads.Operation.findByPk(accepted.asyncOperationId);
        const result = JSON.parse(operation.output);
        assert.equal(operation.errorMessage, null);
        assert.equal(result.bundleHash, accepted.bundleHash);
        assert.ok(result.content.id);
        assert.equal((await app.ms.content.requestResave(user.id, source.id, null, imageDriver(null, 'publication-jpeg95-v1'))).content.id, result.content.id);
        const duplicate = await (await send()).json() as any;
        assert.equal(duplicate.asyncOperationId, accepted.asyncOperationId);
    });

    it('retains an interrupted prepared import as unknown and refuses implicit replay of that bundle', async () => {
        const bytes = await sharp({create: {width: 17, height: 29, channels: 3, background: '#9e5b7a'}}).png().toBuffer();
        const source = await app.ms.content.saveData(user.id, bytes, 'unknown-prepared-source.png', {driver: {raw: true}, waitForPin: true});
        const bundle = await prepareImageBundle(bytes, source);
        const token = await app.generateUserApiKey(user.id, {scopes: ['content:write']});
        const form = new FormData();
        form.append('manifest', JSON.stringify(bundle.manifest));
        form.append('async', 'true');
        for (const [slot, value] of Object.entries(bundle.files)) {
            form.append(slot, new Blob([value as Buffer]), slot);
        }
        // Hold the existing worker mutex while staging and simulating the crash.
        let entered = false;
        await withStorageWorker(app, async () => {
            const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-prepared-image`,
                {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
            assert.equal(response.status, 200, await response.clone().text());
            const receipt = await response.json() as any;
            const uploads = app.ms.content.durableUploads;
            const operation = await uploads.Operation.findByPk(receipt.asyncOperationId);
            entered = true;
            await operation.update({output: JSON.stringify({upload: {phase: 'importing'}})});
            await new DurableUploads(app, uploads.policy).recover();
            await operation.reload();
            assert.equal(operation.errorType, 'upload_outcome_unknown');
            assert.equal((await uploads.findPrepared(user.id, (await app.getUserByApiToken(token)).apiKey.id, digest(bundle.manifest))).asyncOperationId,
                receipt.asyncOperationId);
            const queue = await uploads.Queue.findOne({where: {asyncOperationId: operation.id}});
            assert.equal(queue.isWaiting, false);
            assert.ok(JSON.parse(queue.inputJson).reservedBytes > 0);
            assert.ok(await countStorageHolds(app, source.storageId) > 0);
            await operation.update({updatedAt: new Date(1)}, {silent: true});
            await app.ms.asyncOperation.cleanupFinishedAsyncOperations();
            assert.ok(await uploads.Operation.findByPk(operation.id));
            assert.equal(((await app.ms.database.getContent(source.id)).propertiesJson || '{}').includes('publication-jpeg95-v1'), false);
        });
        assert.equal(entered, true);
    });

    it('rechecks prepared-upload key permissions and staged file integrity before storage execution', async () => {
        for (const mode of ['revoked', 'corrupt']) {
            const bytes = await sharp({create: {width: 23, height: 31, channels: 3, background: mode === 'revoked' ? '#6179b2' : '#5267aa'}}).png().toBuffer();
            const source = await app.ms.content.saveData(user.id, bytes, `guarded-prepared-${mode}.png`, {driver: {raw: true}, waitForPin: true});
            const bundle = await prepareImageBundle(bytes, source);
            const token = await app.generateUserApiKey(user.id, {scopes: ['content:write']});
            const uploads = app.ms.content.durableUploads;
            let receipt;
            await withStorageWorker(app, async () => {
                const form = new FormData();
                form.append('manifest', JSON.stringify(bundle.manifest));
                form.append('async', 'true');
                for (const [slot, value] of Object.entries(bundle.files)) {
                    form.append(slot, new Blob([value as Buffer]), slot);
                }
                const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-prepared-image`,
                    {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
                assert.equal(response.status, 200, await response.clone().text());
                receipt = await response.json() as any;
                if (mode === 'revoked') {
                    const identity = await app.getUserByApiToken(token);
                    await app.ms.database.updateApiKey(identity.apiKey.id, {isDisabled: true});
                } else {
                    const queue = await uploads.Queue.findOne({where: {asyncOperationId: receipt.asyncOperationId}});
                    const input = JSON.parse(queue.inputJson);
                    const {promises: fs} = await import('node:fs');
                    const path = await import('node:path');
                    await fs.writeFile(path.join(path.dirname(uploads.file(input.fileId)), 'small'), 'corrupt');
                }
            });
            await uploads.processQueue();
            const operation = await uploads.Operation.findByPk(receipt.asyncOperationId);
            assert.equal(operation.inProcess, false);
            assert.ok(operation.errorMessage);
            const queue = await uploads.Queue.findOne({where: {asyncOperationId: receipt.asyncOperationId}});
            assert.equal(JSON.parse(queue.inputJson).reservedBytes, 0);
            assert.equal(((await app.ms.database.getContent(source.id)).propertiesJson || '{}').includes('publication-jpeg95-v1'), false);
        }
    });

    it('uploads prepared JPEG and previews without encoding, reuses on retry and supplies ordinary resave receipts', async () => {
        const bytes = await sharp({create: {width: 113, height: 197, channels: 3, background: '#573b8c'}}).png().toBuffer();
        const source = await app.ms.content.saveData(user.id, bytes, 'prepared-source.png', {driver: {raw: true}, waitForPin: true});
        const bundle = await prepareImageBundle(bytes, source);
        const token = await app.generateUserApiKey(user.id, {});
        const upload = async (manifest = bundle.manifest) => {
            const form = new FormData();
            form.append('manifest', JSON.stringify(manifest));
            for (const [slot, data] of Object.entries(bundle.files)) {
                form.append(slot, new Blob([data]), `${slot}.bin`);
            }
            return fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-prepared-image`,
                {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
        };
        const preview = app.ms.drivers.preview.image.processByStream;
        const encode = app.ms.drivers.convert.imageOptimize.processByStream;
        app.ms.drivers.preview.image.processByStream = async () => {throw Error('prepared preview must not encode');};
        app.ms.drivers.convert.imageOptimize.processByStream = async () => {throw Error('prepared main must not encode');};
        try {
            const response = await upload();
            assert.equal(response.status, 200, JSON.stringify(await response.clone().json()));
            const first = await response.json();
            assert.equal(first.reused, false);
            assert.equal(first.content.previewExtension, 'webp');
            assert.equal(first.content.mimeType, 'image/jpeg');
            const stored = Buffer.from((await app.ms.storage.getFileData(first.content.storageId)).slice());
            assert.deepEqual(stored, bundle.files.file);
            for (const slot of ['small', 'medium', 'large']) {
                assert.deepEqual(Buffer.from((await app.ms.storage.getFileData(first.content[slot + 'PreviewStorageId'])).slice()), bundle.files[slot]);
            }
            const repeat = await (await upload()).json();
            assert.equal(repeat.reused, true);
            assert.equal(repeat.content.id, first.content.id);
            const ordinary = await resave(user.id, source.id, null, null, 'publication-jpeg95-v1');
            assert.equal(ordinary.status, 'completed');
            assert.equal(ordinary.content.id, first.content.id);
            const changed = await upload({...bundle.manifest, sourceStorageId: first.content.storageId});
            assert.equal(changed.status, 409);
            const other = await app.ms.content.saveData(admin.id, bytes, 'other.png', {driver: {raw: true}});
            const denied = await upload({...bundle.manifest, sourceContentId: other.id, sourceStorageId: other.storageId});
            assert.equal(denied.status, 403);
            const capabilities = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/image-optimization/capabilities`,
                {headers: {Authorization: `Bearer ${token}`}}).then(r => r.json());
            assert.equal(capabilities.preparedImage.contract, 1);
            const badMark = await upload({...bundle.manifest, watermarkIdentity: 'unexpected'});
            assert.equal(badMark.status, 400);
            const oldQuota = app.getUserLimitRemained;
            app.getUserLimitRemained = async () => 1;
            try {
                assert.equal((await upload()).status, 413);
            } finally {
                app.getUserLimitRemained = oldQuota;
            }
        } finally {
            app.ms.drivers.preview.image.processByStream = preview;
            app.ms.drivers.convert.imageOptimize.processByStream = encode;
        }
    });

    it('uploads raw site icons without previews and reuses the existing content on retry', async () => {
        const bytes = await sharp({create: {width: 24, height: 24, channels: 4, background: {r: 91, g: 20, b: 163, alpha: 0.4}}}).png().toBuffer();
        const render = app.ms.drivers.preview.image.processByStream;
        app.ms.drivers.preview.image.processByStream = async () => {throw Error('raw icons must not create previews');};
        try {
            const form = new FormData();
            form.append('driver', JSON.stringify({raw: true}));
            form.append('file', new Blob([bytes], {type: 'image/png'}), 'site-icon.png');
            const token = await app.generateUserApiKey(user.id, {});
            const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-file`,
                {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
            assert.equal(response.status, 200);
            const uploaded = await response.json();
            assert.equal(uploaded.mimeType, 'image/png');
            assert.equal(uploaded.mediumPreviewStorageId, null);
            const saved = Buffer.from((await app.ms.storage.getFileData(uploaded.storageId)).slice());
            assert.deepEqual(saved, bytes);
            const retry = await app.ms.content.saveData(user.id, bytes, 'site-icon.png', {driver: JSON.stringify({raw: true}), waitForPin: true});
            assert.equal(retry.id, uploaded.id);
            assert.equal(retry.mediumPreviewStorageId, null);
        } finally {
            app.ms.drivers.preview.image.processByStream = render;
        }
    });

    it('saves gallery URI Content through the raw JSON API and projects its text', async () => {
        const gallery = await app.ms.storage.saveFileByData('gallery fixture');
        const target = `ipfs://${gallery.id}/manual.pdf#page=3\r\n`;
        const token = await app.generateUserApiKey(user.id, {});
        const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-data`, {
            method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
            body: JSON.stringify({content: target, fileName: 'gallery.uri', mimeType: 'text/uri-list', driver: {raw: true}, async: false})});
        assert.equal(response.status, 200);
        const link = await response.json();
        assert.equal(link.mimeType, 'text/uri-list');
        assert.equal((await app.ms.group.prepareContentData(link)).text, target);
        assert.equal(link.mediumPreviewStorageId, null);
    });

    it('rebuild repairs already optimized unmarked images, preserves one watermark and renders marked mappings', async () => {
        const driver = watermarkDriver({name: 'imageWatermark', module: 'convert', params: {
            text: 'eraofwave.com', color: '#874ee6', background: 'black', font: 'monospace', spacing: 50, sizeRatio: 1 / 50}});
        const bytes = await sharp({create: {width: 1200, height: 1600, channels: 3, background: '#abc789'}}).png().toBuffer();
        const unmarked = await app.ms.content.saveData(user.id, bytes, 'legacy-unmarked.png', {driver: imageDriver(), waitForPin: true});
        const service = app.ms.staticSiteGenerator.replacements;
        const request = {requestKey: randomUUID(), contentIds: [unmarked.id], driver: imageDriver(driver)};
        const receipt = await service.requestReplacement(user.id, request);
        await assert.rejects(() => service.renderIds(user.id, receipt.id, [unmarked.id]), /image optimization not ready/);
        await assert.rejects(() => service.requestReplacement(user.id, {...request, driver: imageDriver({...driver, params: {...driver.params, text: 'other.test'}})}),
            /image replacement idempotency conflict/);
        const accepted = await resave(user.id, unmarked.id, null, driver);
        assert.equal(accepted.status, 'queued', 'unmarked optimization receipt cannot satisfy a marked rebuild');
        await app.ms.content.processResaveQueue();
        const queue = await app.ms.asyncOperation.getUserOperationQueue(user.id, accepted.id);
        assert.equal(queue.asyncOperation.errorMessage, null);
        const marked = JSON.parse(queue.asyncOperation.output).content;
        assert.notEqual(marked.id, unmarked.id);
        for (const cid of [marked.storageId, marked.mediumPreviewStorageId]) {
            const data = Buffer.from((await app.ms.storage.getFileData(cid)).slice());
            const metadata = await sharp(data).metadata();
            assert.equal(metadata.format, 'webp');
            assert.deepEqual([metadata.width, metadata.height], cid === marked.storageId ? [1200, 1664] : [738, 1024]);
            if (cid === marked.storageId) {
                assert.ok(JSON.parse(marked.propertiesJson).imageWatermark?.identity);
            } else {
                const height = Math.floor(metadata.height * 64 / 1664);
                const pixels = await sharp(data).extract({left: 0, top: metadata.height - height, width: metadata.width, height})
                    .removeAlpha().raw().toBuffer();
                let dark = 0, purple = 0;
                for (let index = 0; index < pixels.length; index += 3) {
                    if (pixels[index] < 30 && pixels[index + 1] < 30 && pixels[index + 2] < 30) {
                        dark++;
                    }
                    if (pixels[index + 2] > pixels[index + 1] + 30 && pixels[index] > pixels[index + 1] + 20) {
                        purple++;
                    }
                }
                assert.ok(dark / (pixels.length / 3) > 0.8, 'preview retains the black strip');
                assert.ok(purple > 30, 'preview retains purple domain text');
            }
        }
        for (const id of [unmarked.id, marked.id]) {
            const repeat = await resave(user.id, id, null, driver);
            assert.equal(repeat.status, 'completed');
            assert.equal(repeat.content.storageId, marked.storageId, 'later rebuilds preserve CID and avoid cumulative compression');
        }
        const site = await app.ms.staticSiteGenerator.generateContentListSite(user.id,
            {entityType: 'content-list', entityIds: [unmarked.id]}, {replacementId: receipt.id, archive: true,
                site: {name: `watermark_${randomUUID().replace(/-/g, '')}`, title: 'Marked'}});
        assert.deepEqual((await readSiteData(app.ms.storage, site.storageId)).contents.map(c => c.storageId), [marked.storageId]);
        const form = new FormData();
        form.append('file', new Blob([bytes], {type: 'image/png'}), 'generation-import.png');
        form.append('driver', JSON.stringify(imageDriver(driver)));
        const token = await app.generateUserApiKey(user.id, {});
        const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-file`,
            {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
        assert.equal(response.status, 200, await response.clone().text());
        const upload = await response.json();
        assert.equal((await sharp(Buffer.from((await app.ms.storage.getFileData(upload.storageId)).slice())).metadata()).height, 1664,
            'Generation multipart import stores one strip with optimization enabled');
        assert.equal((await resave(user.id, upload.id, null, driver)).status, 'completed');
    });

    it('resaves a legacy marked Upload without a driver or provenance without adding another strip', async () => {
        const driver = watermarkDriver({name: 'imageWatermark', module: 'convert', params: {text: 'eraofwave.com'}});
        const bytes = await sharp({create: {width: 1200, height: 1600, channels: 3, background: '#abcdef'}}).png().toBuffer();
        const source = await app.ms.content.saveData(user.id, bytes, 'legacy-marked.jpg', {driver, waitForPin: true});
        await app.ms.database.updateContent(source.id, {propertiesJson: '{}'});
        const accepted = await resave(user.id, source.id, null, null, 'publication-jpeg95-v1');
        assert.equal(accepted.status, 'queued');
        await app.ms.content.processResaveQueue();
        const result = await resave(user.id, source.id, null, null, 'publication-jpeg95-v1');
        assert.equal(result.status, 'completed');
        const image = Buffer.from((await app.ms.storage.getFileData(result.content.storageId)).slice());
        assert.equal((await sharp(image).metadata()).height, 1664);
        assert.equal(JSON.parse(result.content.propertiesJson).imageWatermark, undefined, 'no invented provenance');
        assert.equal((await resave(user.id, result.content.id, null, null, 'publication-jpeg95-v1')).content.storageId,
            result.content.storageId, 'ordinary later rebuild reuses the rendition');
    });

    it('publishes JPEG quality 95 originals with WebP previews while preserving legacy receipts', async () => {
        const jpegPolicy = 'publication-jpeg95-v1';
        const driver = watermarkDriver({name: 'imageWatermark', module: 'convert', params: {
            text: 'eraofwave.com', color: '#874ee6', background: 'black', font: 'monospace', spacing: 50, sizeRatio: 1 / 50}});
        const optimizeDriver = {name: 'imageOptimize', module: 'convert', params: {policy: jpegPolicy, watermark: driver}};
        const bytes = await sharp({create: {width: 1200, height: 1600, channels: 3, background: '#789abc'}}).png().toBuffer();
        const source = await app.ms.content.saveData(user.id, bytes, 'source.png', {waitForPin: true});
        const legacy = await resave(user.id, source.id, null, driver);
        await app.ms.content.processResaveQueue();
        const webp = (await resave(user.id, source.id, null, driver)).content;
        assert.equal(webp.extension, 'webp');
        const accepted = await resave(user.id, source.id, null, optimizeDriver);
        assert.equal(accepted.status, 'queued', 'a cached WebP cannot satisfy JPEG');
        assert.notEqual(accepted.id, legacy.id);
        await app.ms.content.processResaveQueue();
        const jpeg = (await resave(user.id, source.id, null, optimizeDriver)).content;
        assert.equal(jpeg.extension, 'jpg');
        assert.equal(jpeg.mimeType, 'image/jpeg');
        assert.equal(jpeg.previewExtension, 'webp');
        assert.ok(jpeg.name.endsWith('.jpg'));
        const full = Buffer.from((await app.ms.storage.getFileData(jpeg.storageId)).slice());
        const metadata = await sharp(full).metadata();
        assert.equal(metadata.format, 'jpeg');
        assert.equal(metadata.chromaSubsampling, '4:4:4');
        assert.equal(metadata.height, 1664);
        assert.ok(JSON.parse(jpeg.propertiesJson).imageWatermark?.identity);
        assert.equal((await sharp(Buffer.from((await app.ms.storage.getFileData(jpeg.mediumPreviewStorageId)).slice())).metadata()).format, 'webp');
        for (const id of [source.id, jpeg.id]) {
            assert.equal((await resave(user.id, id, null, driver, jpegPolicy)).content.storageId, jpeg.storageId);
        }
        assert.equal((await resave(user.id, source.id, null, driver)).content.storageId, webp.storageId,
            'legacy receipt is still usable after JPEG conversion');
        const service = app.ms.staticSiteGenerator.replacements;
        const replacementRequest = {requestKey: randomUUID(), contentIds: [source.id], driver: optimizeDriver};
        const receipt = await service.requestReplacement(user.id, replacementRequest);
        await assert.rejects(() => service.requestReplacement(user.id, {...replacementRequest, imagePolicy: jpegPolicy}),
            /driver required/, 'top-level imagePolicy is not accepted');
        const site = await app.ms.staticSiteGenerator.generateContentListSite(user.id,
            {entityType: 'content-list', entityIds: [source.id]}, {replacementId: receipt.id, archive: true,
                site: {name: `jpeg_${randomUUID().replace(/-/g, '')}`, title: 'JPEG'}});
        assert.deepEqual((await readSiteData(app.ms.storage, site.storageId)).contents.map(c => c.storageId), [jpeg.storageId]);
        await app.ms.archive.requestArchive(user.id, site.storageId);
        await app.ms.archive.processQueue();
        const archive = await app.ms.archive.getArchive(site.storageId);
        const archived = await readArchive(Buffer.from((await app.ms.storage.getFileData(archive.archivedStorageId)).slice()));
        assert.ok([...archived.keys()].some(name => /\/content\/1_.*\.jpg$/.test(name)), 'originals live in content/');
        assert.ok([...archived.keys()].some(name => /\/preview\/1_.*\.webp$/.test(name)), 'previews live in preview/');
        assert.equal([...archived.keys()].some(name => /\/content\/.*\.webp$/.test(name)), false, 'previews are not mixed with originals');
        const form = new FormData();
        form.append('file', new Blob([bytes], {type: 'image/png'}), 'generation.png');
        form.append('driver', JSON.stringify(optimizeDriver));
        const token = await app.generateUserApiKey(user.id, {});
        const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-file`,
            {method: 'POST', headers: {Authorization: `Bearer ${token}`}, body: form});
        assert.equal(response.status, 200);
        const uploaded = await response.json();
        assert.equal(uploaded.extension, 'jpg');
        assert.equal(uploaded.mimeType, 'image/jpeg');
        assert.equal(uploaded.previewExtension, 'webp');
        const resaved = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-data`, {method: 'POST',
            headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
            body: JSON.stringify({sourceContentId: uploaded.id, driver: optimizeDriver})});
        assert.equal(resaved.status, 202);
        assert.equal((await resaved.json()).content.storageId, uploaded.storageId, 'driver-only API resave reuses Content');
        const obsolete = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-data`, {method: 'POST',
            headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
            body: JSON.stringify({sourceContentId: uploaded.id, driver: optimizeDriver, imagePolicy: jpegPolicy})});
        assert.equal(obsolete.status, 400, 'top-level imagePolicy is explicitly rejected');
    });

    for (const mode of ['remove', 'keep', 'shared', 'external']) {
    it(`${mode}: resaves through the normal queue, publishes WebP, and collects the old archive/site/images locally`, async () => {
        const png = await sharp({create: {width: 1200, height: 1600, channels: 3, background: `#${randomUUID().replace(/-/g, '').slice(0, 6)}`}}).png().toBuffer();
        let source = await app.ms.content.saveData(user.id, png, 'source.png', {waitForPin: true});
        // Reproduce legacy PNG previews, rather than using today's WebP driver.
        const previewBytes = await sharp(png).resize({width: 1024}).png().toBuffer();
        const preview = await app.ms.storage.saveFileByData(previewBytes);
        await app.ms.database.updateContent(source.id, {mediumPreviewStorageId: preview.id, previewExtension: 'png', previewMimeType: 'image/png'});
        source = await app.ms.content.updateContentManifest((await app.ms.database.getContent(source.id)).toJSON());
        const originalBytes = Buffer.from((await app.ms.storage.getFileData(source.storageId)).slice());
        const old = await app.ms.staticSiteGenerator.generateContentListSite(user.id,
            {entityType: 'content-list', entityIds: [source.id, source.id]}, {archive: true, site: {name: `old_optimized_site_${mode}`, title: 'Original'}});
        assert.deepEqual((await readSiteData(app.ms.storage, old.storageId)).contents.map(c => c.id), [source.id, source.id]);
        await app.ms.archive.requestArchive(user.id, old.storageId);
        await app.ms.archive.processQueue();
        const oldArchive = await app.ms.archive.getArchive(old.storageId);
        assert.ok(oldArchive);
        const sourceKey = randomUUID();
        const compact = mode === 'keep';
        const oldLink = compact ? await app.ms.content.saveData(user.id, `# Links\r\nipfs://${old.storageId}/manual.pdf#page=2\r\nipfs://${old.storageId}/#/\r\n`, 'gallery.uri', {mimeType:'text/uri-list', driver:{raw:true}}) : null;
        const post = await app.ms.group.createPost(user.id, {groupId: group.id, status: 'published', name: `post-${sourceKey}`,
            contents: [{id: source.id, view: 'attachment', isPrivate:false}, ...(compact ? [{id:oldLink.id,view:'attachment',isPrivate:true}] : [])], propertiesJson: JSON.stringify({membership: {sourceKey,
                ...(!compact ? {pageUrl: `https://eraofwave.com/ipfs/${old.storageId}/#/`} : {}), title: 'Original', free: false}})});
        const service = app.ms.staticSiteGenerator.replacements;
        if (mode === 'keep') {
            await app.ms.staticSiteGenerator.generateContentListSite(user.id,
                {entityType: 'content-list', entityIds: [source.id, source.id]},
                {archive: true, site: {name: 'old_optimized_site_keep', title: 'Later'}});
        }
        const receipt = await service.requestReplacement(user.id, {requestKey: randomUUID(), driver: imageDriver(), contentIds: [source.id],
            previousSiteStorageId: old.storageId, postId: post.id, deleteReplacedFiles: mode !== 'keep'});
        const admissions = await Promise.all(Array.from({length: 3}, () => resave(user.id, source.id)));
        assert.equal(new Set(admissions.map(value => value.id)).size, 1, 'concurrent resaves share one queue receipt');
        const accepted = admissions[0];
        assert.equal(accepted.status, 'queued');
        await app.ms.content.processResaveQueue();
        const queue = await app.ms.asyncOperation.getUserOperationQueue(user.id, accepted.id);
        assert.equal(queue.asyncOperation.errorMessage, null);
        const output = JSON.parse(queue.asyncOperation.output);
        assert.equal(output.content.extension, 'webp');
        assert.equal(output.content.previewExtension, 'webp');
        assert.notEqual(output.content.id, source.id);
        assert.deepEqual(Buffer.from((await app.ms.storage.getFileData(source.storageId)).slice()), originalBytes);
        const beforeQueues = await app.ms.database.sequelize.model('userOperationQueue').count({where: {module: 'content-resave'}});
        for (let index = 0; index < 3; index++) {
            const reused = await resave(user.id, output.content.id);
            assert.equal(reused.status, 'completed');
            assert.equal(reused.content.storageId, output.content.storageId);
        }
        assert.equal(await app.ms.database.sequelize.model('userOperationQueue').count({where: {module: 'content-resave'}}), beforeQueues);
        const replacement = await app.ms.staticSiteGenerator.generateContentListSite(user.id,
            {entityType: 'content-list', entityIds: [source.id]}, {archive: true, replacementId: receipt.id,
                site: {name: `new_optimized_site_${mode}`, title: 'Original'}});
        assert.deepEqual((await readSiteData(app.ms.storage, replacement.storageId)).contents.map(c => c.id), [output.content.id],
            'the rebuilt site contains each source image once');
        const replay = await app.ms.staticSiteGenerator.generateContentListSite(user.id,
            {entityType: 'content-list', entityIds: [source.id]}, {archive: true, replacementId: receipt.id,
                asyncOperationId: 999999, site: {name: `new_optimized_site_${mode}`, title: 'Original'}});
        assert.ok(sameCid(replay.storageId, replacement.storageId), 'lost render response reuses the frozen revision');
        if (mode === 'external') {
            const sequelize = app.ms.database.sequelize;
            const recovery = new StaticSiteRenderRecovery(app, {Revision: service.models.Revision,
                RenderRecovery: sequelize.model('staticSiteRenderRecovery'), RenderReceipt: sequelize.model('staticSiteRenderReceipt')});
            const queue = await app.ms.asyncOperation.addUserOperationQueue(user.id, 'static-site-generator', null,
                {renderArgs: {entityType: 'content-list', entityIds: [source.id]}, options: {archive: true,
                    replacementId: receipt.id, site: {name: `new_optimized_site_${mode}`, title: 'Original'}}});
            const operation = await app.ms.asyncOperation.addAsyncOperation(user.id,
                {module: 'static-site-generator', name: 'render', channel: randomUUID()});
            await app.ms.asyncOperation.setAsyncOperationToUserOperationQueue(queue.id, operation.id);
            await sequelize.model('userAsyncOperation').update({inProcess: false, errorType: 'node-restart'}, {where: {id: operation.id}});
            await app.ms.asyncOperation.closeUserOperationQueue(queue.id);
            const accepted = await recovery.recover(user.id, queue.id, operation.id, null, {retainOriginalForExternalLinks: true});
            const repeated = await recovery.recover(user.id, queue.id, operation.id, null, {retainOriginalForExternalLinks: true});
            assert.equal(repeated.asyncOperationId, accepted.asyncOperationId);
            await assert.rejects(() => recovery.recover(user.id, queue.id, operation.id), {code: 'static_site_recovery_retention_conflict'});
            const retained = (await service.replacement(user.id, receipt.id)).result.externalLinksRetention;
            assert.equal(await service.models.Revision.count({where: {workPath: retained.workPath}}), 1);
            await sequelize.model('staticSite').update({storageId: replacement.storageId}, {where: {id: old.staticSiteId}});
            assert.ok(sameCid((await app.ms.staticSiteGenerator.getStaticSiteByStorageId(old.storageId)).storageId, old.storageId),
                'old public root is retained before the recovery render can switch a binding');
            await assert.rejects(() => service.requestReplacement(user.id, {requestKey: randomUUID(),
                driver: imageDriver(), contentIds: [source.id], previousSiteStorageId: old.storageId,
                postId: post.id, deleteReplacedFiles: true}), {code: 'image_replacement_external_retention_active'});
            const publicPage = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/ipfs/${old.storageId}/index.html`,
                {signal: AbortSignal.timeout(5000)});
            assert.equal(publicPage.status, 200);
            assert.ok((await publicPage.text()).includes('Original'));
            await app.ms.staticSiteGenerator.processPendingRenderRecoveries();
        }
        if (mode === 'shared') {
            const site = await app.ms.database.sequelize.model('staticSite').findByPk(old.staticSiteId);
            await app.ms.database.sequelize.model('staticSite').create({...site.toJSON(), id: undefined,
                userId: user.id + 100, name: `shared_${mode}`});
            // Legacy roots can be reachable only from MFS, without a direct pin.
            const {variants} = await import('../app/storageIdentity.js');
            for (const cid of variants(old.storageId)) {
                try { await app.ms.storage.unPin(cid); } catch { /* no pin in this encoding */ }
            }
        }
        await app.ms.archive.requestArchive(user.id, replacement.storageId);
        await app.ms.archive.processQueue();
        const archive = await app.ms.archive.getArchive(replacement.storageId);
        const tar = await readArchive(Buffer.from((await app.ms.storage.getFileData(archive.archivedStorageId)).slice()));
        const files = [...tar.keys()];
        assert.ok(files.some(name => name.endsWith('.webp')));
        assert.equal(files.some(name => name.endsWith('.png')), false, 'new archive contains no source PNG');
        const mapping = [[String(source.id), String(output.content.id), source.manifestStorageId, output.content.manifestStorageId]];
        const consumer = {kind: 'microwave-girls', receiptId: randomUUID(), mappingsHash: digest(mapping)};
        const nextLink = compact ? await app.ms.content.saveData(user.id, `ipfs://${replacement.storageId}/manual.pdf\r\nipfs://${replacement.storageId}/#/\r\n`, 'gallery.uri', {mimeType:'text/uri-list', driver:{raw:true}}) : null;
        await app.ms.group.updatePost(user.id, post.id, {contents: [{id: output.content.id, view: 'attachment'}, ...(compact ? [{id:nextLink.id,view:'attachment',isPrivate:true}] : [])],
            propertiesJson: JSON.stringify({membership: {sourceKey, ...(!compact ? {pageUrl: `https://eraofwave.com/ipfs/${replacement.storageId}/#/`} : {}),
                title: 'Original', free: false, imageReplacement: {id: receipt.id, receiptId: consumer.receiptId, mappingsHash: consumer.mappingsHash}}})});
        const finalBody = {postId: post.id, storageId: replacement.storageId, consumer,
            ...(mode === 'external' ? {retainOriginalForExternalLinks: true} : {})};
        if (mode === 'external') {
            await assert.rejects(() => service.finalize(user.id, receipt.id, {...finalBody, retainOriginalForExternalLinks: false}),
                {code: 'image_replacement_finalize_conflict'});
        }
        await service.finalize(user.id, receipt.id, finalBody);
        await processCleanupNow(service);
        let finished = await service.status(user.id, receipt.id);
        for (let attempt = 0; ['retiring', 'gc_pending'].includes(finished.status) && attempt < 30; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 250));
            await processCleanupNow(service);
            finished = await service.status(user.id, receipt.id);
        }
        assert.ok(['complete', 'complete_with_retained'].includes(finished.status), JSON.stringify(finished));
        const revision = await service.models.Revision.findOne({where: {id: finished.result.revisionId}});
        await assert.rejects(() => service.finishRevision(revision.workPath, replacement.storageId, {id: revision.staticSiteId, userId: user.id}, {replacementId: receipt.id}), {code: 'image_replacement_render_conflict'});
        assert.equal((await service.status(user.id, receipt.id)).status, finished.status, 'late renderer cannot undo finalization');
        if (mode !== 'remove') {
            assert.ok(await app.ms.archive.getArchive(old.storageId), 'old archive retained');
            assert.ok(await app.ms.storage.node.block.stat(pageCid(`https://x/ipfs/${old.storageId}`), {offline: true}));
            assert.ok(await app.ms.storage.node.block.stat(pageCid(`https://x/ipfs/${oldArchive.archivedStorageId}`), {offline: true}));
            if (mode === 'keep') {
                assert.equal(finished.result.cleanup, undefined);
            } else {
                assert.equal(finished.status, 'complete_with_retained');
                const site = await app.ms.database.sequelize.model('staticSite').findByPk(old.staticSiteId);
                const previous = await service.models.Revision.findOne({where: {staticSiteId: site.id, replacementId: null}});
                assert.ok(await app.ms.storage.node.files.stat(previous.workPath));
            }
            if (mode === 'external') {
                assert.equal((await service.replacement(user.id, receipt.id)).input.deleteReplacedFiles, true);
                assert.equal(finished.result.cleanup.retention.reason, 'external_links_pending');
                assert.equal(finished.result.cleanupQueuedAt, undefined);
                assert.equal(finished.result.cleanup.detached, false);
                assert.deepEqual(Buffer.from((await app.ms.storage.getFileData(source.storageId)).slice()), originalBytes);
                assert.equal((await app.ms.database.getContent(source.id)).isDeleted, false);
                const count = await service.models.Revision.count();
                await service.finalize(user.id, receipt.id, finalBody);
                assert.equal(await service.models.Revision.count(), count);
                await assert.rejects(() => service.finalize(user.id, receipt.id, {...finalBody, retainOriginalForExternalLinks: false}),
                    {code: 'image_replacement_finalize_conflict'});
                const reloaded = new SiteReplacements(app, service.models);
                configureSiteReplacements(app, reloaded);
                await reloaded.processQueue();
                await reloaded.discardUnfinishedRevision(user.id, receipt.id);
                await reloaded.retryCleanup(user.id, receipt.id, null);
                assert.equal((await reloaded.status(user.id, receipt.id)).status, 'complete_with_retained');
                const fresh = await staticSiteModule(app, {StaticSite: app.ms.database.sequelize.model('staticSite'),
                    Revision: service.models.Revision, Publication: service.models.Publication});
                assert.ok(await fresh.getStaticSiteByStorageId(old.storageId));
                assert.ok(await app.ms.storage.node.files.stat(finished.result.cleanup.retention.workPath));
                const oldArchiveResponse = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/archive/${old.storageId}`);
                assert.equal(oldArchiveResponse.status, 200);
                const publicRoot = `http://127.0.0.1:${process.env.PORT || 7771}/ipfs/${old.storageId}`;
                const oldClientData = await fetch(publicRoot + '/clientData.js', {signal: AbortSignal.timeout(5000)});
                assert.equal(oldClientData.status, 200);
                assert.ok((await oldClientData.text()).includes(source.storageId));
                for (const [path, bytes] of [
                    [`/content/1_${source.storageId}.${source.extension}`, originalBytes],
                    [`/preview/1_${source.mediumPreviewStorageId}.png`, previewBytes],
                ]) {
                    const response = await fetch(publicRoot + path, {signal: AbortSignal.timeout(5000)});
                    assert.equal(response.status, 200, path as string);
                    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
                }
            }
            return;
        }
        assert.ok(finished.result.cleanup.gc.completedAt);
        assert.equal(await app.ms.archive.getArchive(old.storageId), null, 'old archive mapping retired');
        await assert.rejects(() => app.ms.database.restoreContent(source.id), {code: 'content_retired'});
        await assert.rejects(() => app.ms.content.restoreDeletedContent(admin.id, source.id), {code: 'content_retired'});
        assert.equal(finished.result.cleanup.candidates.find(c => c.role === 'archive').localStatus, 'absent', JSON.stringify(finished.result.cleanup));
        assert.equal(finished.result.cleanup.candidates.find(c => c.role === 'site').localStatus, 'absent');
        for (const cid of [source.storageId, source.mediumPreviewStorageId]) {
            assert.ok(finished.result.cleanup.candidates.some(item => sameCid(item.storageId, cid) && item.localStatus === 'absent'), 'old image/PNG preview removed');
        }
        await assert.rejects(() => app.ms.storage.node.block.stat(pageCid(`https://x/ipfs/${oldArchive.archivedStorageId}`), {offline: true}));
        assert.ok(await app.ms.storage.node.block.stat(pageCid(`https://x/ipfs/${archive.archivedStorageId}`), {offline: true}));
        assert.equal((await resave(user.id, source.id)).content.storageId, output.content.storageId,
            'idempotent source replay still works after source retirement');
        const reused = await resave(user.id, output.content.id);
        assert.deepEqual(Buffer.from((await app.ms.storage.getFileData(reused.content.storageId)).slice()),
            Buffer.from((await app.ms.storage.getFileData(output.content.storageId)).slice()));
        const thirdReceipt = await service.requestReplacement(user.id, {requestKey: randomUUID(), driver: imageDriver(), contentIds: [output.content.id],
            previousSiteStorageId: replacement.storageId, postId: post.id, deleteReplacedFiles: true});
        const third = await app.ms.staticSiteGenerator.generateContentListSite(user.id,
            {entityType: 'content-list', entityIds: [output.content.id]}, {archive: true, replacementId: thirdReceipt.id,
                site: {name: 'third_optimized_site', title: 'Original'}});
        // A restart after render must recover missing archive admission.
        await processCleanupNow(service);
        await app.ms.archive.processQueue();
        const thirdConsumer = {kind: 'microwave-girls', receiptId: randomUUID(), mappingsHash: digest([
            [String(output.content.id), String(output.content.id), output.content.manifestStorageId, output.content.manifestStorageId]])};
        await app.ms.group.updatePost(user.id, post.id, {contents: [{id: output.content.id, view: 'attachment'}],
            propertiesJson: JSON.stringify({membership: {sourceKey, pageUrl: `https://eraofwave.com/ipfs/${third.storageId}/#/`,
                title: 'Original', free: false, imageReplacement: {id: thirdReceipt.id, receiptId: thirdConsumer.receiptId, mappingsHash: thirdConsumer.mappingsHash}}})});
        await service.finalize(user.id, thirdReceipt.id, {postId: post.id, storageId: third.storageId, consumer: thirdConsumer});
        let thirdResult;
        for (let attempt = 0; attempt < 60; attempt++) {
            await processCleanupNow(service);
            thirdResult = await service.status(user.id, thirdReceipt.id);
            if (!['retiring', 'gc_pending'].includes(thirdResult.status)) {
                break;
            }
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        assert.ok(['complete', 'complete_with_retained'].includes(thirdResult.status), JSON.stringify(thirdResult));
        assert.equal(await app.ms.archive.getArchive(replacement.storageId), null, 'repeated rebuild retires its previous archive');
        assert.equal(thirdResult.result.images[0].content.storageId, output.content.storageId, 'third generation reuses identical optimized bytes');
        assert.ok(await app.ms.storage.node.block.stat(output.content.storageId, {offline: true}));
        const uploadedAgain = await app.ms.content.saveData(user.id, originalBytes, 'uploaded-again.png', {waitForPin: true});
        assert.notEqual(uploadedAgain.id, source.id, 'retired Content stays a tombstone');
        assert.ok(sameCid(uploadedAgain.storageId, source.storageId), 'same bytes can be uploaded again after cleanup');
        assert.deepEqual(Buffer.from((await app.ms.storage.getFileData(uploadedAgain.storageId)).slice()), originalBytes);
        await assert.rejects(() => app.ms.database.restoreContent(source.id), {code: 'content_retired'});
        await assert.rejects(() => app.ms.content.restoreDeletedContent(admin.id, source.id), {code: 'content_retired'});
    });

    }

    it('batches twenty receipts until foreground finishes and the quiet period passes, including after restart', async () => {
        const {cleanupIdleWaitMs, cleanupMaxWaitMs} = await import('../app/modules/staticSiteGenerator/cleanupBatch.js');
        const {SiteReplacements} = await import('../app/modules/staticSiteGenerator/replacements.js');
        const {configureSiteReplacements} = await import('../app/modules/staticSiteGenerator/replacementWorker.js');
        const service = app.ms.staticSiteGenerator.replacements;
        const queuedAt = new Date(Date.now() - cleanupIdleWaitMs - 1000).toISOString();
        const receipts = [];
        for (let index = 0; index < 20; index++) {
            const key = randomUUID();
            receipts.push(await service.jobs.create(user.id, null, key, {requestKey: key, requestHash: key,
                input: {}, status: 'gc_pending', result: {...(index ? {cleanupQueuedAt: queuedAt} : {}), cleanup: {candidates: [], retained: []}}, error: null}));
        }
        const foreground = await app.ms.asyncOperation.addUserOperationQueue(user.id, 'content-resave', null, {fixture: randomUUID()});
        const active = await app.ms.asyncOperation.addAsyncOperation(user.id, {module: 'content-resave', name: 'batch-test-blocker'});
        await app.ms.asyncOperation.setAsyncOperationToUserOperationQueue(foreground.id, active.id);
        const original = app.ms.storageSpace.collectRetiredSiteBlocks;
        let calls = 0;
        app.ms.storageSpace.collectRetiredSiteBlocks = async (_service, rows) => {
            calls++;
            assert.deepEqual(rows.map(row => row.id).sort((a, b) => a - b), receipts.map(row => row.id).sort((a, b) => a - b));
            for (const row of rows) {
                await row.update({status: 'complete', error: null});
            }
        };
        try {
            await service.processQueue();
            assert.equal(calls, 0, 'idle accumulation window is insufficient while foreground work waits');
            const scheduled = (await service.replacement(user.id, receipts[0].id)).result.cleanupQueuedAt;
            assert.ok(scheduled, 'legacy pending receipts persist their initial scheduling time');
            await service.processQueue();
            assert.equal((await service.replacement(user.id, receipts[0].id)).result.cleanupQueuedAt, scheduled, 'polling never renews the batch wait');
            await withStorageFence(app, 'shared', async () => {}, {wait: false});
            const first = await service.replacement(user.id, receipts[0].id);
            await first.update({result: {...first.result, cleanupQueuedAt: new Date(Date.now() - cleanupMaxWaitMs - 1000).toISOString()}});
            const restarted = new SiteReplacements(app, service.models);
            configureSiteReplacements(app, restarted);
            await restarted.processQueue();
            assert.equal(calls, 0, 'age alone cannot force GC despite continuous foreground backlog');
            assert.equal((await restarted.status(user.id, first.id)).status, 'gc_pending');
            await app.ms.asyncOperation.closeUserOperationQueue(foreground.id);
            noteStorageActivity(app, Date.now() - cleanupIdleWaitMs - 1000);
            await restarted.processQueue();
            assert.equal(calls, 1, 'one GC pass handles the batch after foreground and quiet time');
            assert.equal((await restarted.status(user.id, first.id)).status, 'complete');
        } finally {
            app.ms.storageSpace.collectRetiredSiteBlocks = original;
            await app.ms.asyncOperation.closeUserOperationQueue(foreground.id);
            await app.ms.asyncOperation.finishAsyncOperation(user.id, active.id, null, '{}');
            for (const receipt of receipts) {
                const row = await service.replacement(user.id, receipt.id);
                if (row.status !== 'complete') {
                    await row.update({status: 'complete'});
                }
            }
        }
    });

    it('backs off failed cleanup, releases writers and resumes only after explicit retry', async () => {
        const service = app.ms.staticSiteGenerator.replacements;
        const key = randomUUID();
        const receipt = await service.jobs.create(user.id, null, key, {requestKey: key, requestHash: key,
            input: {}, status: 'gc_pending', result: {cleanup: {candidates: [], retained: []}}, error: null});
        const peerKey = randomUUID();
        const peer = await service.jobs.create(user.id, null, peerKey, {requestKey: peerKey, requestHash: peerKey,
            input: {}, status: 'gc_pending', result: {cleanup: {candidates: [], retained: []}}, error: null});
        const original = app.ms.storageSpace.collectRetiredSiteBlocks;
        let calls = 0;
        app.ms.storageSpace.collectRetiredSiteBlocks = async (_service, rows) => {
            calls++;
            if (calls === 1) {
                await rows.find(row => row.id === peer.id).update({status: 'complete', error: null});
            }
            if (calls <= 3) {
                throw Object.assign(new Error('test RPC unavailable'), {code: 'storage_gc_failed'});
            }
            for (const row of rows) {
                await row.update({status: 'complete', error: null});
            }
        };
        try {
            for (let attempt = 1; attempt <= 3; attempt++) {
                await processCleanupNow(service);
                let row = await service.replacement(user.id, receipt.id);
                assert.equal(row.result.cleanupRetry.failures, attempt);
                const finishedPeer = await service.status(user.id, peer.id);
                assert.equal(finishedPeer.status, 'complete', 'later failure cannot undo a completed cleanup');
                assert.equal(finishedPeer.error, null);
                assert.equal(row.status, attempt === 3 ? 'cleanup_failed' : 'gc_pending');
                await withStorageFence(app, 'shared', async () => {}, {wait: false});
                await processCleanupNow(service);
                assert.equal(calls, attempt, 'automatic retries respect persisted backoff');
                if (attempt < 3) {
                    await row.update({result: {...row.result, cleanupRetry: {...row.result.cleanupRetry,
                        nextAttemptAt: new Date(0).toISOString()}}});
                }
            }
            const resumed = await service.retryCleanup(user.id, receipt.id, null);
            assert.equal(resumed.status, 'gc_pending');
            await processCleanupNow(service);
            assert.equal(calls, 4);
            assert.equal((await service.status(user.id, receipt.id)).status, 'complete');
        } finally {
            app.ms.storageSpace.collectRetiredSiteBlocks = original;
        }
    });

    it('rejects concurrent render claims and aborts GC if the PostgreSQL fence is lost', async () => {
        let unlock, started;
        const held = new Promise<void>(resolve => { started = resolve; });
        const release = new Promise<void>(resolve => { unlock = resolve; });
        const claim = withStorageTaskLock(app, 'test-render-claim', async () => { started(); await release; });
        await held;
        await assert.rejects(() => withStorageTaskLock(app, 'test-render-claim', async () => null), /image_render_in_process/);
        unlock();
        await claim;
        const node = app.ms.storage.node;
        const original = node.repo.gc;
        let gcStarted;
        const running = new Promise<void>(resolve => { gcStarted = resolve; });
        node.repo.gc = async function* ({signal}) {
            gcStarted();
            await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), {once: true}));
        };
        try {
            const file = await app.ms.storage.saveFileByData(Buffer.from(randomUUID()));
            const pending: any = {result: {cleanup: {candidates: [{storageId: file.id, unpinned: true}], retained: []}},
                update: async patch => Object.assign(pending, patch)};
            const result = withStorageFence(app, 'exclusive', assertHeld => collectRetiredBlocks(app.ms.staticSiteGenerator.replacements, [pending], assertHeld));
            const rejected = assert.rejects(result, /storage_fence_lost|terminat/i);
            await running;
            const locks = await app.ms.database.sequelize.query(`SELECT pid FROM pg_locks WHERE locktype='advisory'
                AND classid=17419 AND objid=9301 AND mode='ExclusiveLock' AND granted`, {type: QueryTypes.SELECT});
            assert.equal(locks.length, 1);
            await app.ms.database.sequelize.query('SELECT pg_terminate_backend(:pid)', {replacements: {pid: locks[0].pid}});
            await rejected;
        } finally {
            node.repo.gc = original;
        }
    });

    it('queues two clients with ten multipart uploads each behind shared writers', async () => {
        const origin = `http://127.0.0.1:${process.env.PORT || 7771}/v1`;
        const token = await app.generateUserApiKey(user.id, {});
        const clientTokens = [token, await app.generateUserApiKey(user.id, {})];
        let unlock;
        const release = new Promise<void>(resolve => { unlock = resolve; });
        let held = 0, started;
        const ready = new Promise<void>(resolve => { started = resolve; });
        const writers = Array.from({length: 10}, () => withStorageFence(app, 'shared', async () => {
            if (++held === 10) {
                started();
            }
            await release;
        }));
        await ready;
        const uploads = Array.from({length: 20}, async (_unused, index) => {
            const png = await sharp({create: {width: 40, height: 60, channels: 3,
                background: `#${randomUUID().replace(/-/g, '').slice(0, 6)}`}}).png().toBuffer();
            const form = new FormData();
            form.append('file', new Blob([png], {type: 'image/png'}), `parallel-${index}.png`);
            form.append('async', 'true');
            form.append('path', `/parallel-${randomUUID()}/${index}.png`);
            return fetch(`${origin}/user/save-file`, {method: 'POST', headers: {Authorization: `Bearer ${clientTokens[Math.floor(index / 10)]}`},
                body: form, signal: AbortSignal.timeout(15000)});
        });
        let responses;
        try {
            responses = await Promise.all(uploads);
            assert.equal(responses.length, 20, 'durable acceptance does not need a writer slot');
            for (const response of responses) {
                assert.equal(response.status, 200, await response.clone().text());
                const receipt = await response.clone().json();
                const operation = await app.ms.asyncOperation.getUserAsyncOperation(receipt.asyncOperationId);
                assert.equal(operation.inProcess, true);
                assert.equal(JSON.parse(operation.output).upload.phase, 'staged');
            }
        } finally {
            unlock();
            await Promise.all(writers);
        }
        const receipts = await Promise.all(responses.map(async response => {
            assert.equal(response.status, 200, await response.clone().text());
            const receipt = await response.json();
            assert.ok(receipt.asyncOperationId);
            return receipt;
        }));
        assert.equal(new Set(receipts.map(receipt => receipt.asyncOperationId)).size, 20);
        for (const receipt of receipts) {
            let operation;
            for (let attempt = 0; attempt < 100; attempt++) {
                operation = await app.ms.asyncOperation.getUserAsyncOperation(receipt.asyncOperationId);
                if (!operation.inProcess) {
                    break;
                }
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            assert.equal(operation.errorMessage, null);
            assert.ok(operation.contentId, 'each accepted upload persisted content');
        }
    });

    it('releases ten aborted multipart requests and accepts ten subsequent uploads', async () => {
        const origin = `http://127.0.0.1:${process.env.PORT || 7771}/v1`;
        const token = await app.generateUserApiKey(user.id, {});
        let releaseWorker, workerStarted;
        const workerReady = new Promise<void>(resolve => { workerStarted = resolve; });
        const workerRelease = new Promise<void>(resolve => { releaseWorker = resolve; });
        const claimDeadline = Date.now() + 5000;
        const worker = (async () => {
            for (let attempt = 0; attempt < 250 && Date.now() < claimDeadline; attempt++) {
                let claimed = false;
                const work = withStorageWorker(app, async () => {
                    claimed = true;
                    workerStarted();
                    await workerRelease;
                });
                // A busy background worker returns without invoking the callback.
                // Do not wait forever for a readiness signal from that attempt.
                await Promise.race([workerReady, work]);
                if (claimed) {
                    await work;
                    return;
                }
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            assert.fail('multipart fixture could not acquire the storage worker lock within five seconds');
        })();
        const partial = [];
        const receivingCount = async () => Number((await app.ms.database.sequelize.query(
            `SELECT count(*) AS count FROM "userOperationQueues" q JOIN "userAsyncOperations" o ON o.id=q."asyncOperationId"
                WHERE q.module='durable-upload' AND o."inProcess"=true AND o.output::jsonb->'upload'->>'phase'='receiving'`,
            {type: QueryTypes.SELECT}))[0].count);
        const sharedCount = async () => Number((await app.ms.database.sequelize.query(
            "SELECT count(*) AS count FROM pg_locks WHERE locktype='advisory' AND classid=17419 AND objid=9301 AND mode='ShareLock' AND granted",
            {type: QueryTypes.SELECT}))[0].count);
        try {
            // Observe both readiness and a failed claim; cleanup also covers startup.
            await Promise.race([workerReady, worker]);
            for (let index = 0; index < 10; index++) {
                const request = http.request(`${origin}/user/save-file`, {method: 'POST', headers: {
                    Authorization: `Bearer ${token}`, 'Content-Type': 'multipart/form-data; boundary=partial',
                    'Content-Length': 100000,
                }});
                request.on('error', () => {});
                request.write('--partial\r\nContent-Disposition: form-data; name="file"; filename="partial.png"\r\nContent-Type: image/png\r\n\r\npartial');
                partial.push(request);
            }
            for (let attempt = 0; attempt < 100 && await receivingCount() < 10; attempt++) {
                await new Promise(resolve => setTimeout(resolve, 20));
            }
            assert.equal(await receivingCount(), 10, 'ten bodies can be received concurrently');
            assert.equal(await sharedCount(), 0, 'receiving multipart bodies does not occupy storage fences');
        } finally {
            for (const request of partial) {
                request.destroy();
            }
            releaseWorker();
            await worker;
        }
        for (let attempt = 0; attempt < 100 && await receivingCount() !== 0; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.equal(await receivingCount(), 0, 'disconnects release reservations without a body terminator');
        assert.equal(await sharedCount(), 0);
        const uploaded = await Promise.all(Array.from({length: 10}, async (_unused, index) => {
            const form = new FormData();
            form.append('file', new Blob([`recovered-${randomUUID()}`], {type: 'text/plain'}), `recovered-${index}.txt`);
            const response = await fetch(`${origin}/user/save-file`, {method: 'POST',
                headers: {Authorization: `Bearer ${token}`}, body: form, signal: AbortSignal.timeout(15000)});
            assert.equal(response.status, 200, await response.clone().text());
            const content = await response.json();
            assert.ok(content.id);
            return content.id;
        }));
        assert.equal(new Set(uploaded).size, 10, 'all complete uploads persist after aborted requests');
    });

    it('serves three owners uploading ten files each while saturated-pool polling stays available', async () => {
        const origin = `http://127.0.0.1:${process.env.PORT || 7771}/v1`;
        const owners = [user];
        for (let index = 0; index < 2; index++) {
            owners.push(await app.registerUser({name: `parallel_${randomUUID().slice(0, 8)}`,
                password: 'pass', permissions: ['user:all']}));
        }
        const clients = await Promise.all(owners.map(async owner => ({owner,
            token: await app.generateUserApiKey(owner.id, {}),
            operation: await app.ms.asyncOperation.addAsyncOperation(owner.id, {name: 'multi-client-wait', channel: randomUUID()}),
        })));
        const Operation = app.ms.database.sequelize.model('userAsyncOperation');
        const operationCounts = await Promise.all(clients.map(client => Operation.count({
            where: {userId: client.owner.id, name: 'save-data'},
        })));
        const work = await Promise.all(clients.flatMap((client, clientIndex) =>
            Array.from({length: 10}, async (_unused, index) => ({client, clientIndex, index,
                png: await sharp({create: {width: 40, height: 60, channels: 3,
                    background: `#${(clientIndex * 10 + index + 1).toString(16).padStart(6, '0')}`}}).png().toBuffer(),
            }))));
        let unlock, started, held = 0;
        const ready = new Promise<void>(resolve => { started = resolve; });
        const release = new Promise<void>(resolve => { unlock = resolve; });
        const holders = Array.from({length: 10}, () => withStorageFence(app, 'shared', async () => {
            if (++held === 10) {
                started();
            }
            await release;
        }));
        await ready;
        const upload = async item => {
            // Rebuild multipart framing, but preserve exactly the same owned work.
            const form = new FormData();
            form.append('file', new Blob([item.png], {type: 'image/png'}), `${item.index}.png`);
            form.append('async', 'true');
            form.append('path', `/multi-client/${item.index}.png`);
            const response = await fetch(`${origin}/user/save-file`, {method: 'POST',
                headers: {Authorization: `Bearer ${item.client.token}`, 'X-Geesome-Storage-Admission-Ms': '3000'}, body: form, signal: AbortSignal.timeout(5000)});
            return {status: response.status, retryAfter: response.headers.get('retry-after'), body: await response.json()};
        };
        // Attach rejection handlers immediately: a known admission refusal can arrive
        // while the polling assertions are still running and all writer slots are held.
        const firstAttempts = Promise.allSettled(work.map(upload));
        let firstResults;
        try {
            const anonymous = await fetch(`${origin}/user/get-async-operations`, {method: 'POST',
                headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ids: [clients[0].operation.id]}),
                signal: AbortSignal.timeout(3000)});
            assert.equal(anonymous.status, 401, 'read-only polling still requires authorization');
            await anonymous.arrayBuffer();
            for (const client of clients) {
                const batch = await fetch(`${origin}/user/get-async-operations`, {method: 'POST',
                    headers: {Authorization: `Bearer ${client.token}`, 'Content-Type': 'application/json'},
                    body: JSON.stringify({ids: clients.map(value => value.operation.id)}), signal: AbortSignal.timeout(3000)});
                assert.equal(batch.status, 200, 'status polling does not need a storage writer slot');
                assert.deepEqual((await batch.json()).list.map(value => value.id), [client.operation.id], 'status ownership remains isolated');
                const catalog = await fetch(`${origin}/user/file-catalog/get-item-by-path`, {method: 'POST',
                    headers: {Authorization: `Bearer ${client.token}`, 'Content-Type': 'application/json'},
                    body: JSON.stringify({path: '/multi-client', type: 'folder'}), signal: AbortSignal.timeout(3000)});
                assert.equal(catalog.status, 200, 'owned catalog lookup remains available');
                await catalog.arrayBuffer();
            }
            firstResults = await firstAttempts;
            for (let index = 0; index < clients.length; index++) {
                assert.equal(await Operation.count({where: {userId: clients[index].owner.id, name: 'save-data'}}),
                    operationCounts[index] + 10, 'each staged request creates exactly one durable operation');
            }
        } finally {
            unlock();
            await Promise.all(holders);
            // Drain every request even when a polling assertion fails.
            await firstAttempts;
        }
        const accepted = firstResults.map(result => {
            assert.equal(result.status, 'fulfilled', 'each request must return its durable receipt');
            if (result.status === 'fulfilled') {
                assert.equal(result.value.status, 200, JSON.stringify(result.value.body));
                assert.ok(result.value.body.asyncOperationId);
                return {status: 'fulfilled' as const, value: result.value.body};
            }
            return result;
        });
        const receipts = clients.map(() => []);
        for (let index = 0; index < accepted.length; index++) {
            const result = accepted[index];
            assert.equal(result.status, 'fulfilled', 'each owned upload must finish within its retry budget');
            if (result.status === 'fulfilled') {
                receipts[work[index].clientIndex].push(result.value);
            }
        }
        assert.equal(new Set(receipts.flat().map(receipt => receipt.asyncOperationId)).size, 30);
        for (let index = 0; index < clients.length; index++) {
            assert.equal(await Operation.count({where: {userId: clients[index].owner.id, name: 'save-data'}}),
                operationCounts[index] + 10, 'staging and import reuse one operation per file');
        }
        for (let clientIndex = 0; clientIndex < clients.length; clientIndex++) {
            for (const receipt of receipts[clientIndex]) {
                let operation;
                for (let attempt = 0; attempt < 100; attempt++) {
                    operation = await app.ms.asyncOperation.getUserAsyncOperation(receipt.asyncOperationId);
                    if (!operation.inProcess) {
                        break;
                    }
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                assert.equal(operation.errorMessage, null);
                assert.ok(operation.contentId);
                const content = await app.ms.database.getContent(operation.contentId);
                assert.equal(content.userId, clients[clientIndex].owner.id, 'completed uploads stay with their submitting owner');
            }
        }
    });

    it('reports a bounded pool acquisition timeout separately from storage maintenance', async () => {
        const origin = `http://127.0.0.1:${process.env.PORT || 7771}/v1`;
        const token = await app.generateUserApiKey(user.id, {});
        const png = await sharp({create: {width: 40, height: 60, channels: 3, background: '#345678'}}).png().toBuffer();
        const content = await app.ms.content.saveData(user.id, png, 'pool-wait.png', {driver: imageDriver(), waitForPin: true});
        const requestKey = randomUUID();
        const body = JSON.stringify({requestKey, driver: imageDriver(), contentIds: [content.id]});
        const service = app.ms.staticSiteGenerator.replacements;
        const Queue = app.ms.database.sequelize.model('userOperationQueue');
        const before = await Queue.count({where: {module: 'site-replacement', userId: user.id}});
        let unlock, started, held = 0;
        const ready = new Promise<void>(resolve => { started = resolve; });
        const release = new Promise<void>(resolve => { unlock = resolve; });
        const writers = Array.from({length: 10}, () => withStorageFence(app, 'shared', async () => {
            if (++held === 10) {
                started();
            }
            await release;
        }));
        await ready;
        try {
            const startedAt = Date.now();
            const response = await fetch(`${origin}/user/site-replacements`, {method: 'POST',
                headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Geesome-Storage-Admission-Ms': '3000'},
                body, signal: AbortSignal.timeout(5000)});
            assert.equal(response.status, 503);
            assert.equal(response.headers.get('retry-after'), '2');
            assert.equal((await response.json()).code, 'storage_busy', 'capacity timeout does not claim GC is running');
            assert.ok(Date.now() - startedAt < 5000, 'server admission fails before the client deadline');
            assert.equal(await Queue.count({where: {module: 'site-replacement', userId: user.id}}), before);
            assert.equal(await service.jobs.byKey(user.id, requestKey), null, 'no replacement was admitted');
        } finally {
            unlock();
            await Promise.all(writers);
        }
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.equal(await service.jobs.byKey(user.id, requestKey), null, 'released capacity must not start the abandoned admission');
        assert.equal(await Queue.count({where: {module: 'site-replacement', userId: user.id}}), before);
    });

    it('rejects concurrent HTTP producers promptly during cleanup and accepts the same request after release', async () => {
        const origin = `http://127.0.0.1:${process.env.PORT || 7771}/v1`;
        const token = await app.generateUserApiKey(user.id, {scopes: ['content:write', 'operations:read']});
        const headers = {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Geesome-Storage-Admission-Ms': '3000'};
        const png = await sharp({create: {width: 40, height: 60, channels: 3, background: '#789abc'}}).png().toBuffer();
        const content = await app.ms.content.saveData(user.id, png, 'storage-wait.png', {driver: imageDriver(), waitForPin: true});
        const body = JSON.stringify({requestKey: randomUUID(), driver: imageDriver(), contentIds: [content.id]});
        const Queue = app.ms.database.sequelize.model('userOperationQueue');
        const before = await Queue.count({where: {module: 'site-replacement'}});
        const polling = await app.ms.asyncOperation.addAsyncOperation(user.id, {name: 'gc-poll', channel: randomUUID()});
        let unlock, started;
        const held = new Promise<void>(resolve => { started = resolve; });
        const release = new Promise<void>(resolve => { unlock = resolve; });
        const cleanup = withStorageFence(app, 'exclusive', async () => { started(); await release; });
        await held;
        try {
            const responses = await Promise.allSettled(Array.from({length: 20}, async () => {
                const response = await fetch(`${origin}/user/site-replacements`,
                    {method: 'POST', headers, body, signal: AbortSignal.timeout(5000)});
                return {status: response.status, retryAfter: response.headers.get('retry-after'), body: await response.json()};
            }));
            for (const response of responses) {
                assert.equal(response.status, 'fulfilled', 'every concurrent request must receive an explicit admission response');
                if (response.status === 'fulfilled') {
                    assert.equal(response.value.status, 503);
                    assert.equal(response.value.retryAfter, '2');
                    assert.ok(['storage_busy', 'storage_maintenance_busy'].includes(response.value.body.code),
                        'both pool checkout saturation and exclusive maintenance are typed admission refusals');
                }
            }
            assert.equal(await Queue.count({where: {module: 'site-replacement'}}), before, 'rejected callbacks never ran');
            const caps = await fetch(`${origin}/user/image-optimization/capabilities`, {headers, signal: AbortSignal.timeout(5000)});
            assert.equal(caps.status, 200, 'GET polling remains available');
            const batch = await fetch(`${origin}/user/get-async-operations`, {method: 'POST', headers,
                body: JSON.stringify({ids: [polling.id]}), signal: AbortSignal.timeout(3000)});
            assert.equal(batch.status, 200, 'read-only POST polling remains available during exclusive GC');
            assert.equal((await batch.json()).list[0].id, polling.id);
        } finally {
            unlock();
            await cleanup;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.equal(await app.ms.staticSiteGenerator.replacements.jobs.byKey(user.id, JSON.parse(body).requestKey), null,
            'requests rejected during cleanup must not begin after release');
        const response = await fetch(`${origin}/user/site-replacements`, {method: 'POST', headers, body});
        assert.equal(response.status, 202, await response.clone().text());
        const replay = await fetch(`${origin}/user/site-replacements`, {method: 'POST', headers, body});
        assert.equal(replay.status, 202, await replay.clone().text());
        assert.equal((await replay.json()).id, (await response.json()).id);
        assert.equal(await Queue.count({where: {module: 'site-replacement'}}), before + 1);
    });

    it('preserves publisher HTTP routes and enforces owner/scoped-key boundaries', async () => {
        const origin = `http://127.0.0.1:${process.env.PORT || 7771}/v1`;
        const token = await app.generateUserApiKey(user.id, {scopes: ['content:write', 'operations:read']});
        const headers = {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'};
        const caps = await fetch(`${origin}/user/image-optimization/capabilities`, {headers});
        assert.equal(caps.status, 200);
        assert.deepEqual(await caps.json(), {contract: 1, policy: 'publication-jpeg95-v1', imagePolicies: ['publication-webp-v1', 'publication-jpeg95-v1'], resave: true, watermark: true, imageOptimizeDriver: true, retirement: true,
            retainOriginalForExternalLinks: true,
            preparedImage: {contract: 1, policy: 'publication-jpeg95-v1', producer: 'trusted-client', maxBytes: 64 * 1024 * 1024,
                async: true, operationLookup: '/v1/user/prepared-image-operations/:bundleHash',
                slots: ['file', 'small', 'medium', 'large'], previewEdges: {small: 512, medium: 1024, large: 2048},
                previewDimensionPolicy: 'inside-integer-v1'}});
        const png = await sharp({create: {width: 40, height: 60, channels: 3, background: '#123abc'}}).png().toBuffer();
        const content = await app.ms.content.saveData(user.id, png, 'http-contract.png', {driver: imageDriver(), waitForPin: true});
        const body = {requestKey: randomUUID(), driver: imageDriver(), contentIds: [content.id], deleteReplacedFiles: false};
        const create = await fetch(`${origin}/user/site-replacements`, {method: 'POST', headers, body: JSON.stringify(body)});
        assert.equal(create.status, 202, await create.clone().text());
        const receipt = await create.json();
        assert.equal(typeof receipt.id, 'number');
        const replay = await fetch(`${origin}/user/site-replacements`, {method: 'POST', headers, body: JSON.stringify(body)});
        assert.equal((await replay.json()).id, receipt.id);
        const status = await fetch(`${origin}/user/site-replacements/${receipt.id}`, {headers});
        assert.equal((await status.json()).status, 'preparing');
        const conflict = await fetch(`${origin}/user/site-replacements`, {method: 'POST', headers,
            body: JSON.stringify({...body, deleteReplacedFiles: true})});
        assert.equal(conflict.status, 403, 'retirement requires storage:retire even on replay');
        const changed = await fetch(`${origin}/user/site-replacements`, {method: 'POST', headers,
            body: JSON.stringify({...body, postId: 123})});
        assert.equal(changed.status, 409);
        const reused = await fetch(`${origin}/user/save-data`, {method: 'POST', headers,
            body: JSON.stringify({sourceContentId: content.id, driver: imageDriver()})});
        assert.equal(reused.status, 202, await reused.clone().text());
        assert.equal((await reused.json()).content.storageId, content.storageId);
        const other = await app.registerUser({name: `reader_${randomUUID().slice(0, 8)}`, password: 'pass', permissions: ['user:all']});
        const otherToken = await app.generateUserApiKey(other.id, {scopes: ['content:write']});
        const denied = await fetch(`${origin}/user/site-replacements/${receipt.id}`, {headers: {Authorization: `Bearer ${otherToken}`}});
        assert.equal(denied.status, 404);
    });

    it('uses existing operation persistence with CAS and protects recovery receipts from retention', async () => {
        const service = app.ms.staticSiteGenerator.replacements;
        const sequelize = app.ms.database.sequelize;
        for (const obsolete of ['imageRendition', 'imageReplacement', 'imageOptimizationReference', 'imageSiteRevision', 'retiredStorage']) {
            assert.equal(sequelize.models[obsolete], undefined, `${obsolete} is not registered`);
        }
        assert.ok(sequelize.models.staticSiteRevision);
        const key = randomUUID();
        const state = {requestKey: key, requestHash: 'test', status: 'preparing',
            input: {sources: [], contentIds: []}, result: null, error: null};
        const receipts = await Promise.all(Array.from({length: 3}, () => service.jobs.create(user.id, null, key, state)));
        assert.equal(new Set(receipts.map(row => row.id)).size, 1);
        const row = receipts[0];
        const stale = await service.replacement(user.id, row.id);
        const frozenInput = (await sequelize.model('userOperationQueue').findByPk(row.id)).inputJson;
        await row.update({result: {checkpoint: 1}});
        assert.equal(row.result.checkpoint, 1, 'checkpoint updates the live receipt snapshot');
        await row.update({result: {checkpoint: 2}});
        assert.equal(row.result.checkpoint, 2, 'successive checkpoints keep updating the same receipt');
        await assert.rejects(() => stale.update({result: {checkpoint: 0}}), {code: 'site_replacement_checkpoint_conflict'});
        await row.update({status: 'complete'});
        assert.equal(row.status, 'complete');
        const Queue = sequelize.model('userOperationQueue');
        const Operation = sequelize.model('userAsyncOperation');
        const queue = await Queue.findByPk(row.id);
        assert.equal(queue.inputJson, frozenInput, 'checkpoints never rewrite accepted input');
        assert.equal(JSON.parse(queue.inputJson).status, undefined);
        assert.equal(JSON.parse((await Operation.findByPk(queue.asyncOperationId)).output).input, undefined);
        const legacyKey = randomUUID();
        const legacyState = {requestKey: legacyKey, requestHash: 'legacy', input: {sources: []},
            status: 'preparing', result: null, error: null};
        const legacyOperation = await Operation.create({userId: user.id, module: 'site-replacement',
            inProcess: false, output: JSON.stringify(legacyState)});
        const legacyQueue = await Queue.create({userId: user.id, module: 'site-replacement', isWaiting: true,
            asyncOperationId: legacyOperation.id, inputHash: digest({userId: user.id, key: legacyKey}),
            inputJson: JSON.stringify(legacyState)});
        const legacy = await service.jobs.byKey(user.id, legacyKey);
        assert.equal(legacy.id, legacyQueue.id, 'earlier mirrored receipts remain readable');
        await legacy.update({status: 'complete', result: {checkpoint: 'legacy-recovered'}});
        assert.equal((await service.status(user.id, legacy.id)).result.checkpoint, 'legacy-recovered');
        await legacyQueue.reload();
        await legacyOperation.reload();
        assert.equal(legacyQueue.inputJson, JSON.stringify(legacyState), 'legacy input remains untouched');
        assert.equal(JSON.parse(legacyOperation.output).input, undefined, 'legacy checkpoint drops the duplicate input');
        const pending = await Operation.create({userId: user.id, module: 'content-resave', inProcess: false});
        const waiting = await Queue.create({userId: user.id, module: 'content-resave', isWaiting: true,
            inputJson: JSON.stringify({source: {}}), asyncOperationId: pending.id});
        const disposable = await Operation.create({userId: user.id, module: 'content-resave', inProcess: false});
        await sequelize.query(`UPDATE "userAsyncOperations" SET "updatedAt" = '2000-01-01' WHERE id IN (:ids)`,
            {replacements: {ids: [pending.id, disposable.id, queue.asyncOperationId]}});
        await app.ms.asyncOperation.cleanupFinishedAsyncOperations();
        assert.ok(await Operation.findByPk(queue.asyncOperationId), 'completed workflow replay receipt survives retention');
        assert.ok(await Operation.findByPk(pending.id), 'waiting resave survives retention after restart');
        assert.equal(await Operation.findByPk(disposable.id), null, 'ordinary finished operations still expire');
        assert.equal((await service.status(user.id, row.id)).result.checkpoint, 2);
        await waiting.destroy();
        await pending.destroy();
    });

    it('keeps ordinary writes working with more than 1000 queued resaves and gates only pending cleanup CIDs', async () => {
        const sequelize = app.ms.database.sequelize;
        const Queue = sequelize.model('userOperationQueue');
        const rows = await Queue.bulkCreate(Array.from({length: 2000}, () => ({userId: user.id,
            module: 'content-resave', isWaiting: true, inputJson: JSON.stringify({source: {}})})));
        const service = app.ms.staticSiteGenerator.replacements;
        let gate;
        try {
            const bytes = await sharp({create: {width: 40, height: 60, channels: 3, background: '#998877'}}).png().toBuffer();
            const saved = await app.ms.content.saveData(user.id, bytes, 'backlog.png', {driver: imageDriver(), waitForPin: true});
            assert.ok(saved.id);
            gate = await service.jobs.create(user.id, null, randomUUID(), {status: 'cleanup_failed', requestHash: 'gate',
                input: {sources: []}, result: {cleanup: {candidates: [{storageId: pageCid(`https://x/ipfs/${saved.storageId}`)}]}}});
            await assert.rejects(() => app.ms.database.updateContent(saved.id, {storageId: saved.storageId}), {code: 'storage_cleanup_in_progress'});
            await gate.update({status: 'complete'});
            await app.ms.database.updateContent(saved.id, {storageId: saved.storageId});
        } finally {
            if (gate) {
                await gate.update({status: 'complete'});
            }
            await Queue.destroy({where: {id: rows.map(row => row.id)}});
        }
    });

    it('cleans failed revision attempts and keeps separate revisions even for equal ordinary roots', async () => {
        const service = app.ms.staticSiteGenerator.replacements;
        const content = await app.ms.content.saveData(user.id, await sharp({create: {width: 20, height: 30,
            channels: 3, background: '#ccddee'}}).png().toBuffer(), 'revision.png', {driver: imageDriver(), waitForPin: true});
        const before = await service.models.Revision.count();
        const renderArgs = {entityType: 'content-list', entityIds: [content.id]};
        await app.ms.staticSiteGenerator.generateContentListSite(user.id, renderArgs, {site: {name: 'ordinary_revision_test', title: 'Ordinary revision'}});
        await app.ms.staticSiteGenerator.generateContentListSite(user.id, renderArgs, {site: {name: 'ordinary_revision_test', title: 'Ordinary revision'}});
        assert.equal(await service.models.Revision.count(), before + 2);
        const render = async title => {
            const receipt = await service.requestReplacement(user.id, {requestKey: randomUUID(), driver: imageDriver(), contentIds: [content.id]});
            const options = {site: {name: 'ordinary_revision_test', title}, replacementId: receipt.id};
            return app.ms.staticSiteGenerator.generateContentListSite(user.id, renderArgs, options);
        };
        const first = await render('First');
        const second = await render('Second');
        assert.equal(first.staticSiteId, second.staticSiteId);
        assert.ok(!sameCid(first.storageId, second.storageId));
        for (const result of [first, second]) {
            assert.equal((await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/ipfs/${result.storageId}/`)).status, 200);
            await app.ms.storage.assertKuboRecursivePin(result.storageId);
        }
        const receipt = await service.requestReplacement(user.id, {requestKey: randomUUID(), driver: imageDriver(), contentIds: [content.id]});
        let failedPath;
        await assert.rejects(() => service.withRender(user.id, receipt.id, {}, {}, async () => {
            failedPath = await service.beginRevision(user.id, 1, receipt.id);
            const file = await app.ms.storage.saveFileByData(Buffer.from('scratch'));
            await app.ms.storage.copyFileFromId(file.id, `${failedPath}/scratch`);
            throw Error('injected render failure');
        }), /injected render failure/);
        await assert.rejects(() => app.ms.storage.node.files.stat(failedPath));
        assert.equal(await service.models.Revision.count({where: {replacementId: receipt.id}}), 0);
        const crashed = await service.beginRevision(user.id, 1, receipt.id);
        const retry = await service.beginRevision(user.id, 1, receipt.id);
        assert.notEqual(crashed, retry);
        await assert.rejects(() => app.ms.storage.node.files.stat(crashed));
        await service.discardUnfinishedRevision(user.id, receipt.id);
    });

    it('rejects foreign IDs and changed replacement keys', async () => {
        const service = app.ms.staticSiteGenerator.replacements;
        await assert.rejects(() => resave(user.id + 100000, 1));
        await assert.rejects(() => service.requestReplacement(user.id, {requestKey: randomUUID(), driver: imageDriver(), contentIds: [999999]}));
    });
    it('admits and processes concurrent resaves with a one-connection SQL pool', async () => {
        const sources = [];
        for (const color of ['#772244', '#449922']) {
            const png = await sharp({create: {width: 80, height: 120, channels: 3, background: color}}).png().toBuffer();
            sources.push(await app.ms.content.saveData(user.id, png, 'pool.png', {waitForPin: true}));
        }
        const storageConfig = app.config.storageConfig;
        await app.stop();
        app = await (await import('../app/index.js')).default({storageConfig, port: 7771,
            databaseConfig: {pool: {max: 1, min: 0, acquire: 3000}}});
        const original = Buffer.from((await app.ms.storage.getFileData(sources[0].storageId)).slice());
        const prepared = await prepareImageBundle(original, sources[0]);
        const uploads = await Promise.all([1, 2].map(() => savePreparedImage(app, user.id, null, prepared.manifest, prepared.files)));
        assert.equal(uploads[0].content.id, uploads[1].content.id);
        assert.equal(uploads.filter(value => !value.reused).length, 1);
        const admitted = await Promise.all([sources[0], sources[0], sources[1]].map(source => resave(user.id, source.id)));
        assert.equal(admitted[0].id, admitted[1].id);
        for (let attempt = 0; attempt < 30; attempt++) {
            await app.ms.content.processResaveQueue();
            const queues = await Promise.all([admitted[0], admitted[2]].map(row => app.ms.asyncOperation.getUserOperationQueue(user.id, row.id)));
            if (queues.every(row => !row.isWaiting)) {
                assert.ok(queues.every(row => row.asyncOperation?.output && !row.asyncOperation.errorMessage));
                return;
            }
            await new Promise(resolve => setTimeout(resolve, 200));
        }
        assert.fail('small-pool resaves did not complete');
    });

});
