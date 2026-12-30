import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Sequelize} from 'sequelize';
import config from '../app/modules/database/config.js';
import {stopStorageFence} from '../app/storageLifecycle.js';
import defineOperations from '../app/modules/asyncOperation/models.js';
import {getModule as operationsModule} from '../app/modules/asyncOperation/index.js';
import defineSites from '../app/modules/staticSiteGenerator/models.js';
import {getModule as siteModule} from '../app/modules/staticSiteGenerator/index.js';
import {SiteEditor} from '../app/modules/staticSiteGenerator/editor.js';

function documentWithPages(count: number, text = 'Test') {
    return {sections: [], pages: Array.from({length: count}, (_, i) => ({
        slug: 'page-' + i, title: 'Page', section: '', include: true, blocks: [{type: 'text', text}], gallery: []
    }))};
}

const group = {isAdminInGroup: async () => true, getLocalGroup: async () => ({isPublic: true})};

describe('managed publication limits', () => {
    it('advertises and accepts 10,000 pages within independent section, UTF-8 byte and media limits', async function () {
        this.timeout(15000);
        const editor = new SiteEditor({ms: {group}} as any, {
            StaticSite: {findOne: async () => ({entityId: '5'})},
            EditorDraft: {findOne: async () => ({revision: 2}), update: async () => [1]}
        }, {} as any);
        const save = document => editor.save(1, 3, {revision: 2, document});
        assert.equal((await editor.load(1, 3)).maxPages, 10000);
        const document = documentWithPages(10000, 'a'.repeat(140));
        assert.equal((await save(document)).revision, 3);
        await assert.rejects(save(documentWithPages(10001)), {code: 'site_editor_too_many_pages', status: 413});
        await assert.rejects(save(documentWithPages(450, 'あ'.repeat(15000))), {code: 'site_editor_too_large', status: 413});
        const sections = Array.from({length: 31}, (_, i) => ({slug: 's-' + i, title: 'Section'}));
        await assert.rejects(save({...document, sections}), {code: 'invalid_editor_document'});
        const images = documentWithPages(1001);
        images.pages.forEach((page, i) => page.gallery.push({contentId: i + 1, alt: ''}));
        await assert.rejects(save(images), {code: 'site_editor_too_large', status: 413});
    });
});

describe('managed site publication queue', function () {
    this.timeout(15000);
    const schema = 'publication_' + randomUUID().replaceAll('-', '');
    let db, models, generator, app, site, operations, processQueue;
    const publish = (revision = 1, options = {}) => generator.editor.publish(1, site.id, {revision, ...options}, 5);
    const read = job => operations.getUserOperationQueue(1, job.id);

    before(async () => {
        db = new Sequelize({...config, define: {schema}, logging: false} as any);
        await db.createSchema(schema, {});
        models = {...await defineOperations(db), ...await defineSites(db)};
    });
    beforeEach(async () => {
        site = await models.StaticSite.create({entityType: 'group', entityId: '8', userId: 1, storageId: 'original'});
        await models.EditorDraft.create({staticSiteId: site.id, userId: 1, revision: 1, document: documentWithPages(1)});
        app = {ms: {
            database: {sequelize: db, getApiKey: async id => ({id, userId: 1,
                scopes: ['content:write', 'assets:read-private', 'publishing:local']})},
            group: {...group}, storage: {node: {files: {rm() {}}}}
        }, checkUserCan: async () => {}, runWithApiKey: (key, run) => run()};
        operations = app.ms.asyncOperation = operationsModule(app, models);
        generator = app.ms.staticSiteGenerator = await siteModule(app, models);
        processQueue = generator.processQueue.bind(generator);
        generator.processQueue = async () => {};
    });
    afterEach(async () => {
        await stopStorageFence(app);
        await models.UserOperationQueue.destroy({where: {}});
        await site.destroy();
    });
    after(async () => {
        await db.dropSchema(schema, {cascade: true});
        await db.close();
    });

    it('serializes competing submissions, rejects forged jobs and detects stale drafts before building', async () => {
        await assert.rejects(generator.addRenderToQueueAndProcess(1, 5, {
            entityType: 'group', entityId: 8, editor: {siteId: site.id, revision: 1}
        }, {}), /incorrect_site_composition_source/);
        const jobs = await Promise.all(Array.from({length: 6}, () => publish()));
        assert.equal(new Set(jobs.map(job => job.id)).size, 1);
        assert.equal(await models.UserOperationQueue.count(), 1);
        const queued = await read(jobs[0]);
        assert.equal(queued.renderRecoveryPolicy.supported, false);
        assert.doesNotMatch(queued.inputJson, /document|composition|pages/);
        await assert.rejects(publish(1, {allowSearchIndexing: false}), {code: 'site_editor_publication_in_progress'});
        await generator.editor.save(1, site.id, {revision: 1, document: documentWithPages(2)});
        generator.processQueue = processQueue;
        await generator.processPendingEditorPublication();
        assert.equal((await read(jobs[0])).isWaiting, false);
        assert.equal((await read(jobs[0])).asyncOperation.errorMessage, 'site editor revision changed');
        assert.equal((await site.reload()).storageId, 'original');
    });

    it('drains ordinary renders submitted while a pending editor publication runs', async () => {
        const job = await publish();
        let other;
        generator.generateEditorSite = async () => {
            other = await operations.addUserOperationQueue(1, generator.moduleName, 5, {
                renderArgs: {entityType: 'group', entityId: 9}, options: {}
            });
            return {storageId: 'published', staticSiteId: site.id};
        };
        generator.generateGroupSite = async () => 'second';
        generator.processQueue = processQueue;
        await generator.processPendingEditorPublication();
        assert.equal((await read(job)).isWaiting, false);
        assert.equal((await read(other)).isWaiting, false);
        assert.equal(JSON.parse((await read(other)).asyncOperation.output).storageId, 'second');
    });

    it('requires explicit retry after interruption and rechecks key access in the worker', async () => {
        const job = await publish();
        const operation = await operations.addAsyncOperation(1, {module: generator.moduleName});
        await operations.setAsyncOperationToUserOperationQueue(job.id, operation.id);
        assert.equal((await publish()).id, job.id);
        await operations.closeAllAsyncOperation();
        const retry = await publish();
        assert.notEqual(retry.id, job.id);
        app.ms.database.getApiKey = async () => null;
        await processQueue();
        assert.equal((await read(job)).asyncOperation.errorType, 'node-restart');
        assert.equal((await read(retry)).asyncOperation.errorMessage, 'not permitted');
        assert.equal((await site.reload()).storageId, 'original');
    });

    it('blocks loss of group access or key scope during cutover', async () => {
        const commit = () => db.transaction(transaction =>
            generator.editor.markPublished(1, site, {siteId: site.id, revision: 1}, 18, transaction, 5, 8));
        app.ms.group.isAdminInGroup = async () => false;
        await assert.rejects(commit(), {code: 'site_editor_site_unavailable'});
        app.ms.group = group;
        const key = app.ms.database.getApiKey;
        app.ms.database.getApiKey = async () => ({scopes: ['content:write']});
        await assert.rejects(commit(), {code: 'insufficient_scope'});
        app.ms.database.getApiKey = key;
        app.ms.database.getContent = async () => null;
        const draft = await models.EditorDraft.findByPk(site.id);
        await draft.update({document: {...draft.document, theme: {directoryContentId: 7, storageId: 'old'}}});
        await assert.rejects(commit(), {code: 'site_editor_theme_unavailable'});
        assert.equal((await draft.reload()).directoryContentId, null);
        await draft.update({document: documentWithPages(1)});
        await commit();
        assert.equal((await draft.reload()).directoryContentId, 18);
    });
});
