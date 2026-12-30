/*
 * Copyright ©️ 2018-2020 Galt•Project Society Construction and Terraforming Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka)
 *
 * Copyright ©️ 2018-2020 Galt•Core Blockchain Company
 * (Founded by [Nikolai Popeka](https://github.com/npopeka) by
 * [Basic Agreement](ipfs/QmaCiXUmSrP16Gz8Jdzq6AJESY1EAANmmwha15uR3c1bsS)).
 */

import {assertArchiveMatchesStorage, readArchive} from './helpers/archive.js';
import fs from "fs";
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {normalizeStorageId} from '../app/storageIdentity.js';
import {Script} from 'node:vm';
import assert from "assert";
import IGeesomeStaticSiteGeneratorModule from "../app/modules/staticSiteGenerator/interface.js";
import {ContentView, CorePermissionName, IUser} from "../app/modules/database/interface.js";
import ssgHelpers from '../app/modules/staticSiteGenerator/helpers.js';
import {IGroup, PostStatus} from "../app/modules/group/interface.js";
import resourcesHelper from './helpers/resources.js';
import {IGeesomeApp} from "../app/interface.js";
import type IGeesomeGatewayModule from '../app/modules/gateway/interface.js';
const {getTitleAndDescription} = ssgHelpers;

describe("staticSiteGenerator", function () {
	this.timeout(60000);

	let app: IGeesomeApp, staticSiteGenerator: IGeesomeStaticSiteGeneratorModule, testUser: IUser, testGroup: IGroup;

	beforeEach(async function () {
		this.timeout(180000);
		const appConfig = (await import('../app/config.js')).default;
		appConfig.storageConfig.jsNode.pass = 'test test test test test test test test test test';

		try {
			app = await (await import('../app/index.js')).default({storageConfig: appConfig.storageConfig, port: 7771});
			await app.flushDatabase();

			await app.setup({email: 'admin@admin.com', name: 'admin', password: 'admin'});
			testUser = await app.registerUser({
				email: 'user@user.com',
				name: 'user',
				password: 'user',
				permissions: [CorePermissionName.UserAll]
			});
			testGroup = await app.ms.group.createGroup(testUser.id, {
				name: 'test',
				title: 'Test',
				isPublic: true
			});
			staticSiteGenerator = app.ms['staticSiteGenerator'];
		} catch (e) {
			console.error('error', e);
			assert.equal(true, false);
		}
	});

	afterEach(async () => {
		await app.stop();
	});

    it('edits an owner-only site draft and publishes selected pages without adding blog posts', async function () {
        this.timeout(120000);
        const args = {entityType: 'group', entityId: testGroup.id};
        await staticSiteGenerator.generateGroupSite(testUser.id, args, {site: {name: 'editor_trial', title: 'Studio'}});
        const site = await staticSiteGenerator.getStaticSiteInfo(testUser.id, args);
        const token = await app.generateUserApiKey(testUser.id, {});
        const other = await app.registerUser({email: 'other@example.com', name: 'other', password: 'pass',
            permissions: [CorePermissionName.UserAll]});
        const foreign = await app.generateUserApiKey(other.id, {});
        const request = (action, data = {}, key = token) => fetch(
            `http://127.0.0.1:${process.env.PORT || 7771}/v1/render/static-site-generator/editor/${site.id}/${action}`, {
                method: 'POST', headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'}, body: JSON.stringify(data)
            });
        const post = async (action, data = {}) => {
            const response = await request(action, data);
            const body = await response.text();
            assert(response.ok, action + ': ' + body);
            return JSON.parse(body);
        };
        const empty = await post('load');
        assert.equal(empty.revision, 0);
        assert.strictEqual(empty.allowSearchIndexing, false);
        assert.equal((await request('load', {}, foreign)).ok, false);
        const createImage = async (id, background) => {
            const bytes = await sharp({create: {width: 80, height: 60, channels: 3, background}}).png().toBuffer();
            return app.ms.content.saveData(id, bytes, 'sample.png', {waitForPin: true, driver: {raw: true}});
        };
        const upload = new FormData();
        const png = await sharp({create: {width: 80, height: 60, channels: 3, background: '#448899'}}).png().toBuffer();
        upload.append('file', new Blob([new Uint8Array(png)], {type: 'image/png'}), 'coast.png');
        const uploaded = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/user/save-file`, {
            method: 'POST', headers: {authorization: 'Bearer ' + token}, body: upload
        });
        assert.equal(uploaded.status, 200);
        const photo = await uploaded.json() as {id: number};
        assert.ok(photo.id);
        const cover = await createImage(testUser.id, '#aa5522');
        const otherImage = await createImage(other.id, '#55cc33');
        const page = {slug: 'coast', title: 'The coast', include: true, section: 'art',
            blocks: [{type: 'text', text: 'First paragraph'}, {type: 'image', contentId: photo.id, alt: 'Waves'},
                {type: 'text', text: 'Last paragraph'}], gallery: [{contentId: cover.id, alt: 'Harbour'}]};
        const document = {sections: [{slug: 'art', title: 'Art'}, {slug: 'photo', title: 'Photo'}],
            pages: [page, {...page, slug: 'hidden', title: 'DRAFT-CANARY', include: false}]};
        const initial = {revision: 0, document};
        assert.equal((await request('save', initial, foreign)).ok, false);
        const unsafe = structuredClone(initial);
        unsafe.document.pages[0].gallery[0].contentId = otherImage.id;
        assert.equal((await request('save', unsafe)).ok, false);
        const saved = await post('save', initial);
        assert.deepEqual((await post('load')).document, document);
        assert.equal((await request('save', initial)).ok, false);
        assert.equal((await request('publish', {revision: 0})).ok, false);
        assert.equal((await staticSiteGenerator.getStaticSiteInfo(testUser.id, args)).storageId, site.storageId);
        for (const allowSearchIndexing of ['true', 'false', 0, 1, null, {}, []]) {
            const response = await request('publish', {revision: saved.revision, allowSearchIndexing});
            assert.equal(response.status, 400);
            assert.match(await response.text(), /invalid_editor_search_indexing/);
        }
        const waitForRender = async (job, failure = false) => {
            for (let i = 0; i < 300; i++) {
                const queue = await app.ms.asyncOperation.getUserOperationQueue(testUser.id, job.id);
                if (queue.asyncOperation && !queue.asyncOperation.inProcess) {
                    if (failure) {
                        assert.equal(queue.asyncOperation.errorMessage, 'site editor revision changed');
                        return;
                    }
                    assert.equal(queue.asyncOperation.errorMessage, null);
                    const {storageId} = JSON.parse(queue.asyncOperation.output);
                    const current = await staticSiteGenerator.getStaticSiteInfo(testUser.id, args);
                    assert.equal(await app.ms.staticId.resolveStaticId(current.staticId), storageId);
                    return storageId;
                }
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            assert.fail('Editor publication timed out');
        };
        const publish = async (revision, changes = {}) => waitForRender(await post('publish', {revision, ...changes}));
        // Hold the worker to exercise changes between admission and render deterministically.
        const worker = staticSiteGenerator as IGeesomeStaticSiteGeneratorModule & {processQueue(): Promise<void>};
        const enqueue = async data => {
            const processQueue = worker.processQueue;
            worker.processQueue = async () => {};
            try {
                return await post('publish', data);
            } finally {
                worker.processQueue = processQueue;
            }
        };
        const read = async (cid, path) => Buffer.from((await app.ms.storage.getFileData(cid + '/' + path)).slice()).toString();
        const first = await publish(saved.revision, {allowSearchIndexing: true});
        assert.strictEqual((await post('load')).allowSearchIndexing, true);
        assert.doesNotMatch(await read(first, 'blog/index.html'), /name="robots"/);
        assert.match(await read(first, 'section-art.html'), /coast.html/);
        assert.match(await read(first, 'coast.html'), /First paragraph[\s\S]*Waves[\s\S]*Last paragraph[\s\S]*Harbour/);
        assert.doesNotMatch(await read(first, 'index.html'), /DRAFT-CANARY|hidden.html/);
        assert.doesNotMatch(await read(first, 'blog\/index.html'), /DRAFT-CANARY|First paragraph/);
        assert((await app.ms.storage.getFileData(first + '/media/' + photo.id + '.png')).length);
        saved.document.pages[0].section = 'photo';
        const moved = await post('save', {...saved, allowSearchIndexing: false});
        assert.strictEqual((await post('load')).allowSearchIndexing, true);
        assert.equal('allowSearchIndexing' in moved.document, false);
        const second = await publish(moved.revision);
        assert.notEqual(first, second);
        assert.strictEqual((await post('load')).allowSearchIndexing, true);
        assert.doesNotMatch(await read(second, 'blog/index.html'), /name="robots"/);
        assert.match(await read(second, 'section-photo.html'), /coast.html/);
        assert.match(await read(second, 'coast.html'), /First paragraph/);
        const gateway: IGeesomeGatewayModule = app.ms['gateway'];
        const original = gateway.getDnsLinkPathFromRequest;
        gateway.getDnsLinkPathFromRequest = async () => '/ipns/' + site.staticId;
        try {
            const url = 'http://127.0.0.1:' + gateway.port;
            const pageResponse = await fetch(url + '/coast.html');
            assert.equal(pageResponse.status, 200);
            assert.equal(pageResponse.headers.get('x-robots-tag'), null);
            assert.match(await pageResponse.text(), /section-photo.html/);
            const fileResponse = await fetch(url + '/media/' + photo.id + '.png');
            assert.equal(fileResponse.status, 200);
            assert.deepEqual(Buffer.from(await fileResponse.arrayBuffer()), png);

            // A newer save between queue admission and cutover must roll back the opt-out.
            const stale = await enqueue({revision: moved.revision, allowSearchIndexing: false});
            const latest = await post('save', moved);
            await worker.processQueue();
            await waitForRender(stale, true);
            assert.strictEqual((await post('load')).allowSearchIndexing, true);
            assert.equal((await staticSiteGenerator.getStaticSiteInfo(testUser.id, args)).storageId, second);
            const third = await publish(latest.revision, {allowSearchIndexing: false});
            assert.strictEqual((await post('load')).allowSearchIndexing, false);
            assert.match(await read(third, 'blog/index.html'), /name="robots" content="noindex, nofollow"/);
            for (const path of ['/coast.html', '/blog/index.html']) {
                const response = await fetch(url + path);
                assert.equal(response.status, 200);
                assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
                await response.arrayBuffer();
            }

            const legacy = await enqueue({revision: latest.revision});
            const current = await staticSiteGenerator.getStaticSiteInfo(testUser.id, args);
            await staticSiteGenerator.updateStaticSiteInfo(testUser.id, site.id, {
                options: JSON.stringify({...JSON.parse(current.options), allowSearchIndexing: true})
            });
            await worker.processQueue();
            const fourth = await waitForRender(legacy);
            assert.strictEqual((await post('load')).allowSearchIndexing, true);
            assert.doesNotMatch(await read(fourth, 'blog/index.html'), /name="robots"/);
        } finally {
            gateway.getDnsLinkPathFromRequest = original;
        }
    });

    it('composes a static directory with an ascending blog and publishes the exact ready CID', async () => {
        const directory = fs.mkdtempSync(join(tmpdir(), 'geesome-composed-site-'));
        let source;
        try {
            fs.writeFileSync(join(directory, 'index.html'), '<!doctype html><link rel="stylesheet" href="local.css?v=1"><h1>Owner HTML</h1><geesome-slot name="posts"></geesome-slot>');
            fs.writeFileSync(join(directory, 'local.css'), 'h1{color:blue}');
            fs.mkdirSync(join(directory, 'articles'));
            fs.writeFileSync(join(directory, 'articles', 'info.txt'), 'Existing directory');
            source = await app.ms.content.saveDirectoryToStorage(testUser.id, directory);
        } finally {
            fs.rmSync(directory, {recursive: true, force: true});
        }
        const privateContent = await app.ms.content.saveData(testUser.id, 'PRIVATE-ATTACHMENT-CANARY', 'private.txt');
        const imageBytes = await sharp({create: {width: 480, height: 270, channels: 3, background: '#555599'}}).png().toBuffer();
        const image = await app.ms.content.saveData(testUser.id, imageBytes, 'cover.png', {waitForPin: true});
        const posts = [];
        for (const title of ['Oldest post', 'Middle post', 'Newest post']) {
            const publicContent = await app.ms.content.saveData(testUser.id, title, 'post.md', {mimeType: 'text/markdown'});
            posts.push(await app.ms.group.createPost(testUser.id, {
                groupId: testGroup.id,
                status: PostStatus.Published,
                contents: [{id: publicContent.id, view: ContentView.Contents}, ...(title === 'Newest post' ? [{id: image.id, view: ContentView.Media}] : []),
                    {id: privateContent.id, view: ContentView.Contents, isPrivate: true}]
            }));
        }
        await app.ms.group.createPost(testUser.id, {groupId: testGroup.id, status: PostStatus.Draft, contents: [{id: privateContent.id}]});
        const renderArgs = {entityType: 'group', entityId: testGroup.id};
        const options = {site: {name: 'composed_blog', title: 'Composed'},
            post: {titleLength: 70}, postList: {postsPerPage: 1},
            composition: {directoryContentId: source.id, feedPath: 'blog', latestPosts: {limit: 4}}};
        const job = await staticSiteGenerator.addRenderToQueueAndProcess(testUser.id, null, renderArgs, options);
        let queue = await app.ms.asyncOperation.getUserOperationQueue(testUser.id, job.id);
        for (let attempt = 0; attempt < 200 && (!queue.asyncOperation || queue.asyncOperation.inProcess); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
            queue = await app.ms.asyncOperation.getUserOperationQueue(testUser.id, job.id);
        }
        assert.equal(queue.asyncOperation?.errorMessage, null);
        const {storageId: cid, staticSiteId} = JSON.parse(queue.asyncOperation.output);
        const read = async (path: string, root = cid) => Buffer.from((await app.ms.storage.getFileData(`${root}/${path}`)).slice()).toString('utf8');
        const home = await read('index.html');
        assert.match(home, /<h1>Owner HTML<\/h1>/);
        assert(home.includes(`href="blog/post/${posts[2].localId}/"`));
        assert(!home.includes('Middle post'));
        assert(!home.includes('<geesome-slot'));
        const imagePath = `blog/content/${image.storageId}.png`;
        assert(home.includes(`src="${imagePath}"`));
        assert.deepEqual((await app.ms.storage.getFileData(`${cid}/${imagePath}`)).slice(),
            (await app.ms.storage.getFileData(image.storageId)).slice());
        assert.equal(await read('local.css'), 'h1{color:blue}');
        const firstPage = await read('blog/index.html');
        const secondPage = await read('blog/2/index.html');
        const post = await read(`blog/post/${posts[1].localId}/index.html`);
        assert(firstPage.includes('href="./2/"'));
        assert(secondPage.includes('href="../3/"'));
        assert(secondPage.includes('href="../style.css"'));
        assert(secondPage.includes(`href="../post/${posts[1].localId}/"`));
        assert(post.includes('src="../../public/client.js"'));
        assert(post.includes('Middle post'));
        assert(!post.includes('PRIVATE-ATTACHMENT-CANARY'));
        assert.equal(await staticSiteGenerator.isComposedDirectoryPath(cid, '/blog/2'), true);
        assert.equal(await staticSiteGenerator.isComposedDirectoryPath(cid, '/blog/22'), false);
        const site = await staticSiteGenerator.getStaticSiteInfo(testUser.id, renderArgs);
        assert.equal(staticSiteId, site.id);
        assert.equal(await app.ms.staticId.resolveStaticId(site.staticId), cid);
        assert.equal(await staticSiteGenerator.isStorageIdAllowed(cid), true);
        assert.equal((await staticSiteGenerator.getStorageResponseHeaders(cid))['cache-control'], 'no-cache');

        const gateway: IGeesomeGatewayModule = app.ms['gateway'];
        const getDnsLinkPathFromRequest = gateway.getDnsLinkPathFromRequest;
        gateway.getDnsLinkPathFromRequest = async () => `/ipns/${site.staticId}`;
        try {
            const url = `http://127.0.0.1:${gateway.port}/blog/2`;
            for (const method of ['GET', 'HEAD']) {
                const response = await fetch(url + '?view=list', {method, redirect: 'manual'});
                assert.equal(response.status, 308);
                assert.equal(response.headers.get('location'), '/blog/2/?view=list');
            }
            const response = await fetch(url + '/');
            assert.equal(response.status, 200);
            assert.equal(response.headers.get('cache-control'), 'no-cache');
            assert.equal(await response.text(), secondPage);
            const stylesheet = await fetch(`http://127.0.0.1:${gateway.port}/local.css?v=1`);
            assert.equal(stylesheet.status, 200);
            assert.match(stylesheet.headers.get('content-type'), /^text\/css/);
            assert.equal(await stylesheet.text(), 'h1{color:blue}');
        } finally {
            gateway.getDnsLinkPathFromRequest = getDnsLinkPathFromRequest;
        }
        const prefixed = `http://127.0.0.1:${process.env.PORT || 7771}/ipfs/${cid}`;
        assert.equal(await (await fetch(prefixed + '/local.css?v=1')).text(), 'h1{color:blue}');
        assert.equal(await (await fetch(prefixed + '/blog/2/')).text(), secondPage);

        await assert.rejects(() => staticSiteGenerator.generateGroupSite(testUser.id, renderArgs, {
            ...options,
            composition: {...options.composition, feedPath: 'articles'},
        }), /site_composition_mount_exists/);
        assert.equal(await app.ms.staticId.resolveStaticId(site.staticId), cid);
        assert.equal(await staticSiteGenerator.isStorageIdAllowed(cid), true);
        await app.ms.group.deletePosts(testUser.id, [posts[0].id]);
        const storage = app.ms.storage as any;
        const proof = storage.assertKuboRecursivePin;
        storage.assertKuboRecursivePin = async function (root, options) {
            if (options.recursive || typeof root !== 'string') {
                return proof.call(this, root, options);
            }
            throw new Error('composed pin missing');
        };
        try {
            await assert.rejects(() => staticSiteGenerator.generateGroupSite(testUser.id, renderArgs, options), /composed pin missing/);
            assert.equal(await app.ms.staticId.resolveStaticId(site.staticId), cid);
            assert.equal((await staticSiteGenerator.getStaticSiteInfo(testUser.id, renderArgs)).storageId, cid);
        } finally {
            storage.assertKuboRecursivePin = proof;
        }
        const bind = app.ms.staticId.bindToStaticIdByGroup;
        app.ms.staticId.bindToStaticIdByGroup = async (...args) => {
            await bind.apply(app.ms.staticId, args);
            throw new Error('publication transaction interrupted');
        };
        try {
            await assert.rejects(() => staticSiteGenerator.generateGroupSite(testUser.id, renderArgs, options), /publication transaction interrupted/);
            assert.equal(await app.ms.staticId.resolveStaticId(site.staticId), cid);
            assert.equal(await staticSiteGenerator.isStorageIdAllowed(cid), true);
        } finally {
            app.ms.staticId.bindToStaticIdByGroup = bind;
        }
        const nextCid = await staticSiteGenerator.generateGroupSite(testUser.id, renderArgs, {
            ...options,
            composition: {directoryContentId: source.id, feedPath: 'blog'}
        });
        assert.notEqual(nextCid, cid);
        assert.equal(await app.ms.staticId.resolveStaticId(site.staticId), nextCid);
        assert.equal(await staticSiteGenerator.isComposedDirectoryPath(nextCid, '/blog/3'), false);
        assert(!(await read('index.html', nextCid)).includes('geesome-latest-card'));
    });

	it('archives a standalone gallery client and inline data for offline browsers', async () => {
        const contents = [];
        for (const color of ['#bd5566', '#5599bb']) {
            const image = await sharp({create: {width: 1200, height: 1600, channels: 3, background: color}}).webp().toBuffer();
            contents.push(await app.ms.content.saveData(testUser.id, image, 'offline.webp', {waitForPin: true}));
        }
        const title = 'Offline </script><script>window.injected=true</script> {{clientData}} $&';
        const gallery = await staticSiteGenerator.generateContentListSite(testUser.id,
            {entityType: 'content-list', entityIds: contents.map(c => c.id)}, {archive: true, site: {name: 'offline_gallery', title}});
        const html = Buffer.from((await app.ms.storage.getFileData(`${gallery.storageId}/index.html`)).slice()).toString();
        assert.equal(html.includes('type="module"'), false);
        assert.equal(html.includes('type="importmap"'), false);
        assert.equal(html.includes('<script>window.injected'), false);
        const data = JSON.parse(html.match(/<script id="site-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
        assert.equal(data.options.site.title, title);
        assert.equal(data.contents.length, 2);
        const bundle = Buffer.from((await app.ms.storage.getFileData(`${gallery.storageId}/public/client.js`)).slice()).toString();
        new Script(bundle); // Classic-script syntax, with no module loader required.
        const manifest = Buffer.from((await app.ms.storage.getFileData(`${gallery.storageId}/clientData.js`)).slice()).toString();
        assert.equal(JSON.parse(manifest.slice('export default '.length)).contents.length, 2, 'existing metadata API remains compatible');
        const post = await app.ms.group.createPost(testUser.id, {groupId: testGroup.id, status: PostStatus.Published,
            contents: [{id: contents[0].id, view: ContentView.Contents}]});
        const groupCid = await staticSiteGenerator.generateGroupSite(testUser.id, {entityType: 'group', entityId: testGroup.id},
            {site: {name: 'offline_group', title: 'Offline posts'}});
        for (const path of ['', `post/${post.localId}/index.html`]) {
            const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/ipfs/${groupCid}/${path}`, {method: 'HEAD'});
            assert.equal(response.headers.get('content-security-policy'), 'sandbox allow-scripts allow-downloads');
        }
        const groupUrl = `http://127.0.0.1:${process.env.PORT || 7771}/ipfs/${groupCid}/`;
        const validator = (await fetch(groupUrl, {method: 'HEAD'})).headers.get('etag');
        const getDirectoryId = app.ms.storage.getDirectoryId;
        try {
            for (const fail of [async () => { throw Error('unavailable'); }, async () => gallery.storageId]) {
                app.ms.storage.getDirectoryId = fail;
                for (const method of ['GET', 'HEAD', 'range']) {
                    const headers = {'if-none-match': validator};
                    if (method === 'range') {
                        headers['range'] = 'bytes=0-9';
                    }
                    const response = await fetch(groupUrl, {method: method === 'HEAD' ? 'HEAD' : 'GET', headers});
                    assert.equal(response.status, method === 'range' ? 206 : 200);
                    assert.equal(response.headers.get('content-security-policy'), 'sandbox');
                    assert.equal(response.headers.get('cache-control'), 'no-store');
                    assert.equal(response.headers.get('etag'), null);
                    assert.match(response.headers.get('x-robots-tag'), /noindex/);
                    await response.arrayBuffer();
                }
            }
        } finally {
            app.ms.storage.getDirectoryId = getDirectoryId;
        }
        const recovered = await fetch(groupUrl, {method: 'HEAD'});
        assert.equal(recovered.headers.get('content-security-policy'), 'sandbox allow-scripts allow-downloads');
        assert.equal(recovered.headers.get('etag'), validator);
        assert.equal(recovered.headers.get('cache-control'), 'no-cache');
        fs.mkdirSync('test/output', {recursive: true});
        for (const [name, cid] of [['offline-gallery', gallery.storageId], ['offline-group', groupCid]]) {
            await app.ms.archive.requestArchive(testUser.id, cid);
            await app.ms.archive.processQueue();
            const archive = await app.ms.archive.getArchive(cid);
            const bytes = Buffer.from((await app.ms.storage.getFileData(archive.archivedStorageId)).slice());
            const entries = await readArchive(bytes);
            assert.ok(entries.has(`${archive.originalStorageId}/public/client.js`));
            if (name === 'offline-group') {
                assert.ok(entries.has(`${archive.originalStorageId}/post/${post.localId}/index.html`));
            }
            fs.writeFileSync(`test/output/${name}.tar.gz`, bytes);
            if (name === 'offline-gallery' && process.env.SSG_GATEWAY_BROWSER === '1') {
                const {checkGeneratedGallery} = await import('./helpers/generatedSiteBrowser.js');
                await checkGeneratedGallery('http://127.0.0.1:' + (process.env.PORT || 7771), cid, bytes);
            }
        }
    });

    it('protects prior content lists across failed, repeated and legacy promotions', async () => {
        const image = await sharp({create: {width: 80, height: 110, channels: 3, background: '#7faaba'}}).png().toBuffer();
        const item = await app.ms.content.saveData(testUser.id, image, 'preview.png', {waitForPin: true});
        const args = {entityType: 'content-list', entityIds: [item.id, item.id]};
        const render = title => staticSiteGenerator.generateContentListSite(testUser.id, args,
            {site: {name: 'content_history', title}, allowSearchIndexing: title !== 'Legacy'});
        const storage: any = app.ms.storage;
        const db = app.ms.database.sequelize;
        const revisions = db.model('staticSiteRevision');
        const publications = db.model('staticSitePublication');
        const legacy = await render('Legacy');
        const staticSiteId = legacy.staticSiteId;
        await publications.destroy({where: {staticSiteId}});
        await revisions.destroy({where: {staticSiteId}});
        const copy = storage.copyFileFromId;
        const prove = storage.assertKuboRecursivePin;
        try {
            storage.copyFileFromId = (id, path) => path.includes('/content/2_') ? undefined : copy.call(storage, id, path);
            await assert.rejects(() => render('Incomplete'), {code: 'static_site_asset_mismatch'});
            storage.copyFileFromId = (id, path) => path.endsWith('/public/client.js') ? undefined : copy.call(storage, id, path);
            await assert.rejects(() => render('Missing script'), {code: 'static_site_asset_mismatch'});
            storage.copyFileFromId = copy;
            storage.assertKuboRecursivePin = async cid => {
                if (typeof cid === 'string' && normalizeStorageId(cid) !== normalizeStorageId(legacy.storageId)) {
                    throw Error('pin_unconfirmed');
                }
                return prove.call(storage, cid);
            };
            await assert.rejects(() => render('Unconfirmed'), /pin_unconfirmed/);
        } finally {
            storage.copyFileFromId = copy;
            storage.assertKuboRecursivePin = prove;
        }
        assert.equal((await staticSiteGenerator.getStaticSiteInfo(testUser.id, args)).storageId, legacy.storageId);
        assert.equal(await publications.count({where: {staticSiteId}}), 0);
        const first = await render('First');
        const scratchId = randomUUID();
        const cid = normalizeStorageId(first.storageId);
        await revisions.create({id: scratchId, userId: testUser.id, staticSiteId, storageId: cid,
            workPath: '/ssg-revisions/' + scratchId});
        await staticSiteGenerator.updateStaticSiteInfo(testUser.id, staticSiteId, {options: {allowSearchIndexing: false}});
        const second = await render('Second');
        assert.equal(second.staticSiteId, staticSiteId);
        assert.notEqual(first.storageId, second.storageId);
        const origin = 'http://127.0.0.1:' + (process.env.PORT || 7771);
        const token = await app.generateUserApiKey(testUser.id, {});
        const nonce = randomUUID().replaceAll('-', '');
        for (const root of [legacy.storageId, first.storageId, second.storageId]) {
            const response = await fetch(origin + '/ipfs/' + root + '/');
            assert.equal(response.status, 200);
            assert.equal(response.headers.has('x-robots-tag'), root !== second.storageId);
            await response.arrayBuffer();
            const check = await fetch(origin + '/v1/render/static-site-generator/content-list-proof', {
                method: 'POST', headers: {authorization: 'Bearer ' + token, 'content-type': 'application/json'},
                body: JSON.stringify({storageId: root, nonce})
            });
            assert.equal(check.status, 200);
            const proof = await check.json();
            assert.equal(proof.storageId, normalizeStorageId(root));
            assert.equal(proof.nonce, nonce);
            assert.equal(proof.pin, 'recursive');
            await assert.rejects(() => staticSiteGenerator.contentListProof(testUser.id + 100, root, nonce));
        }
        const record: any = await publications.findOne({where: {storageId: cid, staticSiteId}});
        assert.notEqual(record.revisionId, scratchId);
        await revisions.update({retiredAt: new Date()}, {where: {id: record.revisionId}});
        assert.equal(await staticSiteGenerator.getStaticSiteByStorageId(cid), null);
        assert.equal((await fetch(origin + '/ipfs/' + first.storageId + '/')).status, 423);
    });

    it('revalidates generated documents through registration, indexing, retention and retirement', async () => {
        const image = await sharp({create: {width: 120, height: 160, channels: 3, background: '#448899'}}).png().toBuffer();
        const item = await app.ms.content.saveData(testUser.id, image, 'preview.png', {waitForPin: true});
        const {storageId, staticSiteId} = await staticSiteGenerator.generateContentListSite(testUser.id,
            {entityType: 'content-list', entityIds: [item.id]}, {site: {name: 'public_gallery', title: 'Gallery'}});
        const db = app.ms.database.sequelize;
        const url = `http://127.0.0.1:${process.env.PORT || 7771}/ipfs/${storageId}/`;
        const policy = 'sandbox allow-scripts allow-downloads';
        const first = await fetch(url);
        assert.equal(first.status, 200);
        const etag = first.headers.get('etag');
        assert.ok(etag && etag !== `"${storageId}"`);
        await first.arrayBuffer();
        const registered = await db.model('storageObject').create({storageId, mimeType: 'directory'});
        for (const [method, suffix, status, headers] of [
            ['GET', '', 200, {'if-none-match': `"${storageId}"`}],
            ['HEAD', 'index.html', 200, {}],
            ['GET', 'index.html', 206, {range: 'bytes=0-9'}],
            ['GET', '', 304, {'if-none-match': etag}],
            ['HEAD', 'index.html', 304, {'if-none-match': 'W/' + etag}]
        ] as const) {
            const response = await fetch(url + suffix, {method, headers});
            assert.equal(response.status, status);
            assert.equal(response.headers.get('content-security-policy'), policy);
            assert.equal(response.headers.get('cache-control'), 'no-cache');
            assert.equal(response.headers.get('etag'), etag);
            assert.match(response.headers.get('x-robots-tag'), /noindex/);
            const bytes = await response.arrayBuffer();
            if (status === 206) {
                assert.equal(bytes.byteLength, 10);
            }
        }
        await staticSiteGenerator.updateStaticSiteInfo(testUser.id, staticSiteId, {options: {allowSearchIndexing: true}});
        const indexed = await fetch(url, {method: 'HEAD', headers: {'if-none-match': etag}});
        assert.equal(indexed.status, 200);
        assert.equal(indexed.headers.get('x-robots-tag'), null);
        assert.notEqual(indexed.headers.get('etag'), etag);
        await db.model('staticSite').update({storageId: null}, {where: {id: staticSiteId}});
        await db.model('staticSiteRevision').update({retiredAt: new Date()}, {where: {staticSiteId}});
        const revision = await db.model('staticSiteRevision').create({id: randomUUID(), userId: testUser.id,
            staticSiteId, storageId: normalizeStorageId(storageId), replacementId: 7, workPath: '/ssg-retained/7'});
        const head = (validator = etag) => fetch(url, {method: 'HEAD', headers: {'if-none-match': validator}});
        const retained = await head();
        assert.equal(retained.headers.get('content-security-policy'), policy);
        await revision.update({retiredAt: new Date()});
        const revoked = await head(retained.headers.get('etag'));
        assert.equal(revoked.status, 200);
        assert.equal(revoked.headers.get('content-security-policy'), 'sandbox');
        await registered.destroy();
        assert.equal((await head()).status, 423);
    });

	it('title and description should working properly', async () => {
		const text = 'Кто плюсист?<br><a href="https://en.wikipedia.org/wiki/C%2B%2B20">https://en.wikipedia.org/wiki/C%2B%2B20</a><br><br><i>Language<br>concepts[6], with terse syntax.[7]<br>modules[8]<br><br>Library<br>ranges (The One Ranges Proposal)[35]</i>';
		const {title, description} = getTitleAndDescription([{view: 'contents', text}], {
			titleLength: 66,
			descriptionLength: 156
		})
		assert.equal(title, 'Кто плюсист? https://en.wikipedia.org/wiki/C%2B%2B20');
		assert.equal(description, '<i>Language<br/>concepts[6], with terse syntax.[7]<br/>modules[8]<br/>Library<br/>ranges (The One Ranges Proposal)[35]</i>');
	});

	it('zero title and description should working properly', async () => {
		const text = 'Кто плюсист?<br><a href="https://en.wikipedia.org/wiki/C%2B%2B20">https://en.wikipedia.org/wiki/C%2B%2B20</a><br><br><i>Language<br>concepts[6], with terse syntax.[7]<br>modules[8]<br><br>Library<br>ranges (The One Ranges Proposal)[35]</i>';
		const {title, description} = getTitleAndDescription([{view: 'contents', text}], {
			titleLength: 0,
			descriptionLength: 156
		})
		assert.equal(title, '');
		assert.equal(description, 'Кто плюсист?<br/><a href="https://en.wikipedia.org/wiki/C%2B%2B20">https://en.wikipedia.org/wiki/C%2B%2B20</a><br/><i>Language<br/>concepts[6], with terse syntax.[7]...</i>');
	});

	it('should generate site correctly from group', async () => {
		const posts = [];
		for(let i = 0; i < 30; i++) {
			const post1Content = await app.ms.content.saveData(testUser.id, 'Hello world' + i, null, { mimeType: 'text/markdown' });

			console.log('post1Content ls', await app.ms.storage.nodeLs(post1Content.storageId));
			const pngImagePath = await resourcesHelper.prepare('input-image.png');
			console.log('imageContent', i);
			const imageContent = await app.ms.content.saveData(testUser.id, fs.createReadStream(pngImagePath), 'input-image.png', {
				groupId: testGroup.id,
				waitForPin: true
			});
			console.log('imageContent ls', await app.ms.storage.nodeLs(imageContent.storageId));
			console.log('postData', i);
			const postData = {
				contents: [{manifestStorageId: post1Content.manifestStorageId, view: ContentView.Contents},{manifestStorageId: imageContent.manifestStorageId, view: ContentView.Media}],
				groupId: testGroup.id,
				status: PostStatus.Published
			};
			console.log('createPost', i);
			posts.push(await app.ms.group.createPost(testUser.id, postData));
		}

		console.log('generateGroupSite 1');
		const site = {
			title: 'MySite',
			name: 'my_site',
			description: 'My About',
			username: 'myusername',
			base: '/'
		};
		const directoryStorageId = await staticSiteGenerator.generateGroupSite(testUser.id, {entityType: 'group', entityId: testGroup.id}, {
			lang: 'en',
			dateFormat: 'DD.MM.YYYY hh:mm:ss',
			baseStorageUri: 'http://localhost:2052/ipfs/',
			post: {
				titleLength: 0,
				descriptionLength: 400,
			},
			postList: {
				postsPerPage: 5,
			},
			site
		});
		console.log('generateGroupSite 2');

		const indexHtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/index.html`).then(b => b.toString('utf8'));
		assert.match(indexHtmlContent, /Powered by.+https:\/\/github.com\/galtproject\/geesome-node/);
		assert.match(indexHtmlContent, /post-intro.+Hello world25/);
		assert.match(indexHtmlContent, /MySite/);
		assert.match(indexHtmlContent, /My About/);
		assert.match(indexHtmlContent, /Posts: 30/);
		assert.match(indexHtmlContent, /<link rel="stylesheet" href="\.\/style\.css"\/?>/);
		assert.equal(indexHtmlContent.includes('<a href="./post/26/"'), true);
		const page3HtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/page/5/index.html`).then(b => b.toString('utf8'));
		assert.match(page3HtmlContent, /Powered by.+https:\/\/github.com\/galtproject\/geesome-node/);
		assert.match(page3HtmlContent, /post-intro.+Hello world24/);
		assert.match(page3HtmlContent, /<link rel="stylesheet" href="\.\.\/\.\.\/style\.css"\/?>/);
		assert.equal(page3HtmlContent.includes('<a href="../../page/5/"'), true);
		assert.equal(page3HtmlContent.includes('<a href="../../post/24/"'), true);
		const postHtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/post/${posts[0].localId}/index.html`).then(b => b.toString('utf8'));
		assert.match(postHtmlContent, /Powered by.+https:\/\/github.com\/galtproject\/geesome-node/);
		assert.match(postHtmlContent, /post-page-content.+Hello world0/);
		assert.match(postHtmlContent, /<link rel="stylesheet" href="\.\.\/\.\.\/style\.css"\/?>/);
		console.log('postHtmlContent', postHtmlContent);

		const [gotStaticSiteInfo] = await staticSiteGenerator.getStaticSiteList(testUser.id, 'group', {limit: 10, sortBy: 'createdAt', sortDir: 'DESC'});
		assert.equal(gotStaticSiteInfo.title, site.title);
		assert.equal(gotStaticSiteInfo.name, site.name);

		await assert.rejects(() => app.ms.archive.requestArchive(testUser.id + 100000, directoryStorageId), /not_permitted/);
		const requestedArchive = await app.ms.archive.requestArchive(testUser.id, directoryStorageId);
		assert.equal(requestedArchive.status, 'queued');
		await app.ms.archive.processQueue();
		const archive = await app.ms.archive.getArchive(directoryStorageId);
		assert.ok(archive, 'generated site archive has been persisted');
		const archiveResponse = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/archive/${directoryStorageId}/download`);
		assert.equal(archiveResponse.status, 200);
		const entries = await readArchive(Buffer.from(await archiveResponse.arrayBuffer()));
		const archivedEntryCount = await assertArchiveMatchesStorage(app.ms.storage, archive.originalStorageId, entries);
		assert.ok(archivedEntryCount > 30, 'site includes pages and bundled assets');
		fs.mkdirSync('test/output', {recursive: true});
		fs.writeFileSync('test/output/archive-static-site.json', JSON.stringify({originalStorageId: archive.originalStorageId, archivedStorageId: archive.archivedStorageId, entriesCompared: archivedEntryCount, filesCompared: [...entries.values()].filter(value => value !== null).length, allBytesMatch: true}, null, 2));
		assert.equal(entries.get(archive.originalStorageId + '/index.html').toString(), indexHtmlContent);
		assert.equal(entries.get(archive.originalStorageId + '/page/5/index.html').toString(), page3HtmlContent);
		assert.equal(entries.get(archive.originalStorageId + `/post/${posts[0].localId}/index.html`).toString(), postHtmlContent);

		assert.equal(await staticSiteGenerator.isStorageIdAllowed(directoryStorageId), true);
		assert.equal(await app.callHookCheckAllowed('content', 'isStorageIdAllowed', [directoryStorageId]), true);
	});

	it('should list recently refreshed static sites first by default', async () => {
		const StaticSite = app.ms.database.sequelize.model('staticSite') as any;
		const refreshedSite = await (staticSiteGenerator as any).createDbStaticSite({
			userId: testUser.id,
			entityType: 'content-list',
			entityId: 'refreshed-list',
			name: 'refreshed_site',
			title: 'Refreshed site',
			storageId: 'refreshed-storage'
		});
		const newerCreatedSite = await (staticSiteGenerator as any).createDbStaticSite({
			userId: testUser.id,
			entityType: 'content-list',
			entityId: 'newer-created-list',
			name: 'newer_created_site',
			title: 'Newer created site',
			storageId: 'newer-created-storage'
		});

		await StaticSite.update({
			createdAt: new Date('2026-07-01T10:00:00.000Z'),
			updatedAt: new Date('2026-07-08T10:00:00.000Z')
		}, {where: {id: refreshedSite.id}, silent: true});
		await StaticSite.update({
			createdAt: new Date('2026-07-07T10:00:00.000Z'),
			updatedAt: new Date('2026-07-07T10:00:00.000Z')
		}, {where: {id: newerCreatedSite.id}, silent: true});

		const response = await staticSiteGenerator.getStaticSiteResponse(testUser.id, 'content-list', {limit: 10});
		assert.deepEqual(response.list.map(site => site.storageId), [
			'refreshed-storage',
			'newer-created-storage'
		]);

		(app as any).msSupportHookList.isStorageIdAllowed = [];
		assert.equal(await app.callHookCheckAllowed('content', 'isStorageIdAllowed', ['refreshed-storage']), true);
	});

	it('should make static site search indexing opt-in', async () => {
		await (staticSiteGenerator as any).createDbStaticSite({
			userId: testUser.id,
			entityType: 'content-list',
			entityId: 'private-list',
			name: 'private_site',
			title: 'Private site',
			storageId: 'private-storage'
		});
		await (staticSiteGenerator as any).createDbStaticSite({
			userId: testUser.id,
			entityType: 'content-list',
			entityId: 'string-true-list',
			name: 'string_true_site',
			title: 'String true site',
			storageId: 'string-true-storage',
			options: JSON.stringify({allowSearchIndexing: 'true'})
		});
		await (staticSiteGenerator as any).createDbStaticSite({
			userId: testUser.id,
			entityType: 'content-list',
			entityId: 'public-list',
			name: 'public_site',
			title: 'Public site',
			storageId: 'public-storage',
			options: JSON.stringify({allowSearchIndexing: true})
		});

		assert.deepEqual(await staticSiteGenerator.getStorageResponseHeaders('private-storage'), {
			'X-Robots-Tag': 'noindex, nofollow'
		});
		assert.deepEqual(await staticSiteGenerator.getStorageResponseHeaders('string-true-storage'), {
			'X-Robots-Tag': 'noindex, nofollow'
		});
		assert.deepEqual(await staticSiteGenerator.getStorageResponseHeaders('public-storage'), {});
		assert.deepEqual(await staticSiteGenerator.getStorageResponseHeaders('missing-storage'), {});
	});

	it('should use group avatar as generated site favicon', async () => {
		const pngImagePath = await resourcesHelper.prepare('input-image.png');
		const avatarContent = await app.ms.content.saveData(testUser.id, fs.createReadStream(pngImagePath), 'input-image.png', {
			groupId: testGroup.id,
			waitForPin: true
		});
		await app.ms.group.updateGroup(testUser.id, testGroup.id, {avatarImageId: avatarContent.id});

		const directoryStorageId = await staticSiteGenerator.generateGroupSite(testUser.id, {entityType: 'group', entityId: testGroup.id}, {
			lang: 'en',
			dateFormat: 'DD.MM.YYYY hh:mm:ss',
			baseStorageUri: 'http://localhost:2052/ipfs/',
			post: {
				titleLength: 0,
				descriptionLength: 400,
			},
			postList: {
				postsPerPage: 5,
			},
			site: {
				title: 'MySite',
				name: 'my_site',
				description: 'My About',
				username: 'myusername',
				base: '/'
			}
		});

		const faviconContent = await app.ms.storage.getFileData(`${directoryStorageId}/favicon.ico`);
		const avatarStorageContent = await app.ms.storage.getFileData(avatarContent.storageId);
		assert.equal(faviconContent.toString('hex'), avatarStorageContent.toString('hex'));
	});

	it('should render the available post count instead of the local id high-water mark', async () => {
		const firstContent = await app.ms.content.saveData(testUser.id, 'visible static post', null, {
			mimeType: 'text/markdown'
		});
		const secondContent = await app.ms.content.saveData(testUser.id, 'deleted static post', null, {
			mimeType: 'text/markdown'
		});
		const firstPost = await app.ms.group.createPost(testUser.id, {
			contents: [{id: firstContent.id, view: ContentView.Contents}],
			groupId: testGroup.id,
			status: PostStatus.Published
		});
		const secondPost = await app.ms.group.createPost(testUser.id, {
			contents: [{id: secondContent.id, view: ContentView.Contents}],
			groupId: testGroup.id,
			status: PostStatus.Published
		});
		await app.ms.group.deletePosts(testUser.id, [secondPost.id]);

		const groupAfterDelete = await app.ms.group.getGroup(testGroup.id);
		assert.equal(Number(groupAfterDelete.availablePostsCount), 1);
		assert.equal(Number(groupAfterDelete.publishedPostsCount), Number(secondPost.localId));

		const directoryStorageId = await staticSiteGenerator.generateGroupSite(testUser.id, {entityType: 'group', entityId: testGroup.id}, {
			baseStorageUri: 'http://localhost:2052/ipfs/',
			postList: {
				postsPerPage: 5,
			},
			site: {
				title: 'MySite',
				name: 'my_site',
				description: 'My About',
				username: 'myusername',
				base: '/'
			}
		});

		const indexHtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/index.html`).then(b => b.toString('utf8'));
		assert.match(indexHtmlContent, /Posts: 1/);
		assert.match(indexHtmlContent, /visible static post/);
		assert.equal(indexHtmlContent.includes(`./post/${firstPost.localId}/`), true);
		assert.equal(indexHtmlContent.includes('deleted static post'), false);
	});

	it('should normalize static site settings before render', async () => {
		const stylesCss = '\n.static-site-settings-marker { color: rgb(1, 2, 3); }\n';
		const directoryStorageId = await staticSiteGenerator.generateGroupSite(testUser.id, {entityType: 'group', entityId: testGroup.id}, {
			lang: 'en',
			dateFormat: 'DD.MM.YYYY hh:mm:ss',
			baseStorageUri: 'http://localhost:2052/ipfs/',
			stylesCss,
			post: {
				titleLength: '5.8',
				descriptionLength: 'bad-value',
			},
			postList: {
				postsPerPage: '0',
			},
			site: {
				title: 'MySite',
				name: 'my_site',
				description: 'My About',
				username: 'myusername',
				base: '/'
			}
		});

		const staticSiteInfo = await staticSiteGenerator.getStaticSiteInfo(testUser.id, {entityType: 'group', entityId: testGroup.id});
		const storedOptions = JSON.parse(staticSiteInfo.options);
		assert.equal(storedOptions.post.titleLength, 5);
		assert.equal(storedOptions.post.descriptionLength, 400);
		assert.equal(storedOptions.postList.postsPerPage, 1);
		assert.equal(storedOptions.allowSearchIndexing, false);
		assert.equal(storedOptions.stylesCss, stylesCss);

		const indexHtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/index.html`).then(b => b.toString('utf8'));
		assert.equal(indexHtmlContent.includes('<meta name="robots" content="noindex, nofollow"/>'), true);
		const styleCssContent = await app.ms.storage.getFileData(`${directoryStorageId}/style.css`).then(b => b.toString('utf8'));
		assert.equal(styleCssContent.includes('.static-site-settings-marker'), true);
	});

	it('should omit robots meta when static site search indexing is explicitly allowed', async () => {
		const directoryStorageId = await staticSiteGenerator.generateGroupSite(testUser.id, {entityType: 'group', entityId: testGroup.id}, {
			baseStorageUri: 'http://localhost:2052/ipfs/',
			allowSearchIndexing: true,
			postList: {
				postsPerPage: 5,
			},
			site: {
				title: 'PublicSite',
				name: 'public_site',
				description: 'Public About',
				username: 'myusername',
				base: '/'
			}
		});

		const indexHtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/index.html`).then(b => b.toString('utf8'));
		const staticSiteInfo = await staticSiteGenerator.getStaticSiteInfo(testUser.id, {entityType: 'group', entityId: testGroup.id});
		const storedOptions = JSON.parse(staticSiteInfo.options);
		assert.equal(indexHtmlContent.includes('name="robots"'), false);
		assert.equal(storedOptions.allowSearchIndexing, true);
		assert.deepEqual(await staticSiteGenerator.getStorageResponseHeaders(directoryStorageId), {});
	});

	it('should sanitize generated post html before render', async () => {
		const maliciousText = [
			'<p onclick="alert(1)">Hello <strong>safe post</strong></p>',
			'<script>window.__geesomeXss = true</script>',
			'<a href="javascript:alert(2)">bad link</a>',
			'<a href="https://example.com/safe" target="_blank">safe link</a>',
			'<a href="ipns://example-key/path">ipns link</a>',
			'<iframe src="https://example.com/embed"></iframe>',
			'<span style="color:red">unstyled text</span>'
		].join('');
		const textContent = await app.ms.content.saveData(testUser.id, maliciousText, null, {
			mimeType: 'text/markdown'
		});
		const post = await app.ms.group.createPost(testUser.id, {
			contents: [{id: textContent.id, view: ContentView.Contents}],
			groupId: testGroup.id,
			status: PostStatus.Published
		});
		const directoryStorageId = await staticSiteGenerator.generateGroupSite(testUser.id, {entityType: 'group', entityId: testGroup.id}, {
			baseStorageUri: 'http://localhost:2052/ipfs/',
			post: {
				titleLength: 0,
				descriptionLength: 400,
			},
			postList: {
				postsPerPage: 5,
			},
			headerHtml: '<p onclick="alert(3)">Safe header<script>alert(4)</script></p>',
			site: {
				title: 'MySite "quoted"',
				name: 'my_site',
				description: 'My <site> About',
				username: 'myusername',
				base: '/'
			}
		});

		const indexHtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/index.html`).then(b => b.toString('utf8'));
		const postHtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/post/${post.localId}/index.html`).then(b => b.toString('utf8'));
		const staticSiteInfo = await staticSiteGenerator.getStaticSiteInfo(testUser.id, {entityType: 'group', entityId: testGroup.id});
		const storedOptions = JSON.parse(staticSiteInfo.options);

		[indexHtmlContent, postHtmlContent].forEach((htmlContent) => {
			assert.equal(htmlContent.includes('<script>window.__geesomeXss'), false);
			assert.equal(htmlContent.includes('onclick='), false);
			assert.equal(htmlContent.includes('javascript:'), false);
			assert.equal(htmlContent.includes('<iframe'), false);
			assert.equal(htmlContent.includes('style="color:red"'), false);
			assert.equal(htmlContent.includes('<strong>safe post</strong>'), true);
			assert.match(htmlContent, /<a[^>]+href="https:\/\/example\.com\/safe"[^>]*>safe link<\/a>/);
			assert.match(htmlContent, /<a[^>]+href="ipns:\/\/example-key\/path"[^>]*>ipns link<\/a>/);
			assert.match(htmlContent, /<span>unstyled text<\/span>/);
		});
		assert.equal(postHtmlContent.includes('<title>MySite "quoted"'), true);
		assert.equal(postHtmlContent.includes('My &lt;site&gt; About'), true);
		assert.equal(postHtmlContent.includes('My <site> About'), false);
		assert.equal(postHtmlContent.includes('content="Hello safe postbad linksafe linkipns linkunstyled text"'), true);
		assert.equal(storedOptions.headerHtml, '<p>Safe header</p>');
	});

	it('should reject invalid static site settings', async () => {
		await assert.rejects(
			() => staticSiteGenerator.generateGroupSite(testUser.id, {entityType: 'group', entityId: testGroup.id}, {
				site: {
					title: 'MySite',
					name: 'bad site name',
					description: 'My About',
					username: 'myusername',
					base: '/'
				}
			}),
			/incorrect_name/
		);

		await assert.rejects(
			() => staticSiteGenerator.updateStaticSiteInfo(testUser.id, 999999, {name: 'missing_site'}),
			/static_site_not_found/
		);
	});

	it('queues an archive for a published content gallery', async () => {
		const readToken = await app.generateUserApiKey(testUser.id, {scopes: ['operations:read']});
		const {apiKey: readKey} = await app.getUserByApiToken(readToken);
		await assert.rejects(() => staticSiteGenerator.addRenderToQueueAndProcess(testUser.id, readKey.id, {entityType: 'content-list', entityIds: [1]}, {archive: true}), error => error['code'] === 'insufficient_scope');
		const image = await app.ms.content.saveData(testUser.id, fs.createReadStream(await resourcesHelper.prepare('input-image.png')), 'gallery.png', {waitForPin: true});
		const job = await staticSiteGenerator.addRenderToQueueAndProcess(testUser.id, null, {entityType: 'content-list', entityIds: [image.id]}, {
			archive: true, headerHtml: '<a href="https://eraofwave.com" class="header-title">Published Gallery</a>',
			stylesCss: '.page-header {display:flex; padding:16px; gap:16px; background:#f8fafe; color:#183b69} .page-header-content {padding:12px} .page-header-content a {color:#183b69} @media(max-width:450px){.page-header{flex-wrap:wrap}}',
			site: {title: 'Published Gallery', name: 'archive_gallery', base: '/'},
		});
		let queue: any;
		for (let attempt = 0; attempt < 1000; attempt++) {
			queue = await app.ms.asyncOperation.getUserOperationQueue(testUser.id, job.id);
			if (queue.asyncOperation && !queue.asyncOperation.inProcess) {
				break;
			}
			await new Promise(resolve => setTimeout(resolve, 20));
		}
		assert.equal(queue.asyncOperation.errorMessage, null);
		const {storageId} = JSON.parse(queue.asyncOperation.output);
		await app.ms.archive.processQueue();
		const archive = await app.ms.archive.getArchive(storageId);
		assert.ok(archive, 'rendering enqueued an archive without a separate manual request');
		const response = await fetch(`http://127.0.0.1:${process.env.PORT || 7771}/v1/archive/${storageId}/download`);
		assert.equal(response.status, 200);
		const bytes = Buffer.from(await response.arrayBuffer());
		const entries = await readArchive(bytes);
		await assertArchiveMatchesStorage(app.ms.storage, archive.originalStorageId, entries);
		const output = 'test/output/archive-browser';
		fs.mkdirSync(output, {recursive: true});
		fs.writeFileSync(output + '/archive.tar.gz', bytes);
		fs.writeFileSync(output + '/site.json', JSON.stringify({storageId: archive.originalStorageId, archivedStorageId: archive.archivedStorageId}));
		for (const [name, content] of entries) {
			if (content === null) {
				fs.mkdirSync(output + '/site/' + name, {recursive: true});
			} else {
				fs.mkdirSync(output + '/site/' + name.slice(0, name.lastIndexOf('/')), {recursive: true});
				fs.writeFileSync(output + '/site/' + name, content);
			}
		}
	});

	it('should generate site correctly from content list', async () => {
		const contentIds = [];
		for (let i = 0; i < 30; i++) {
			const pngImagePath = await resourcesHelper.prepare('input-image.png');
			const imageContent = await app.ms.content.saveData(testUser.id, fs.createReadStream(pngImagePath), 'input-image.png', {
				groupId: testGroup.id,
				waitForPin: true
			});
			contentIds.push(imageContent.id);
		}

		console.log('generateContentsSite 1');
		const {storageId: directoryStorageId} = await staticSiteGenerator.generateContentListSite(testUser.id, {entityType: 'content-list', entityIds: contentIds}, {
			lang: 'en',
			dateFormat: 'DD.MM.YYYY hh:mm:ss',
			baseStorageUri: 'http://localhost:2052/ipfs/',
			post: {
				titleLength: 0,
				descriptionLength: 400,
			},
			postList: {
				postsPerPage: 5,
			},
			site: {
				title: 'MySite',
				name: 'my_content_site',
				description: 'My About',
				username: 'myusername',
				base: '/'
			}
		});
		console.log('generateContentsSite 2', directoryStorageId);
		console.log('ls', await app.ms.storage.nodeLs(directoryStorageId));
		console.log('ls content', await app.ms.storage.nodeLs(directoryStorageId + '/content'));

		const indexHtmlContent = await app.ms.storage.getFileData(`${directoryStorageId}/index.html`).then(b => b.toString('utf8'));
		assert.match(indexHtmlContent, /Powered by.+https:\/\/github.com\/galtproject\/geesome-node/);
		assert.equal(indexHtmlContent.includes('class="content-item'), true);
		assert.match(indexHtmlContent, /<link rel="stylesheet" href="\.\/style\.css"\/?>/);
		// The gallery assigns image URLs only after mounting and visibility detection.
		assert.equal((indexHtmlContent.match(/<img\b/g) || []).length, contentIds.length);
		assert.equal(/<img[^>]+src=|background-image:url/.test(indexHtmlContent), false,
			'SSR must not start eager gallery downloads');
		const siteData = JSON.parse(indexHtmlContent.match(/<script id="site-data" type="application\/json">([\s\S]*?)<\/script>/)[1]);
		assert.deepEqual(siteData.contents.map(content => content.id), contentIds,
			'all requested images remain available to the mounted gallery');
		const firstContent = siteData.contents[0];
		const firstImage = await app.ms.storage.getFileData(`${directoryStorageId}/content/1_${firstContent.storageId}.${firstContent.extension}`);
		assert(firstImage.length > 0, 'the lazy gallery original is included in the generated site');
		console.log('indexHtmlContent', indexHtmlContent);
	});
});
