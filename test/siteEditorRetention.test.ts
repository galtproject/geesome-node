import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Sequelize} from 'sequelize';
import config from '../app/modules/database/config.js';
import {countSiteEditorDraftReferences} from '../app/modules/database/index.js';
import {getModule} from '../app/modules/staticSiteGenerator/index.js';
import defineSites from '../app/modules/staticSiteGenerator/models.js';

describe('managed site retention', function () {
    this.timeout(15000);
    const schema = 'editor_' + randomUUID().replaceAll('-', '');
    let db, models, generator, site;
    const args = {entityType: 'group', entityId: 2};
    const published = {directoryContentId: 9, feedPath: 'blog'};
    before(async () => {
        db = new Sequelize({...config, define: {schema}, logging: false} as any);
        await db.createSchema(schema, {});
        assert.equal(await countSiteEditorDraftReferences(db, 9), 0);
        models = await defineSites(db);
    });
    beforeEach(async () => {
        site = await models.StaticSite.create({userId: 1, ...args, options: JSON.stringify({composition: published}), storageId: 'original'});
        const document = {theme: {directoryContentId: 10}, pages: [{include: false, coverContentId: 11,
            blocks: [{type: 'text', text: '14'}, {type: 'image', contentId: 12}], gallery: [{contentId: 13}, {contentId: 11}]}]};
        await models.EditorDraft.create({userId: 1, staticSiteId: site.id, revision: 3, document, directoryContentId: 9});
        generator = await getModule({ms: {database: {sequelize: db}}} as any, models);
    });
    afterEach(async () => {
        await models.EditorDraft.destroy({where: {staticSiteId: site.id}});
    });
    after(async () => {
        await db?.dropSchema(schema, {cascade: true});
        await db?.close();
    });

    it('loads only an explicit boolean opt-in from published options', async () => {
        const group = {isAdminInGroup: async () => true, getLocalGroup: async () => ({isPublic: true})};
        const {editor} = await getModule({ms: {group}} as any, models);
        for (const allowSearchIndexing of [undefined, 'true', 1, null, false, true]) {
            await site.update({options: JSON.stringify({composition: published, allowSearchIndexing})});
            const loaded = await editor.load(1, site.id);
            assert.equal(loaded.allowSearchIndexing, allowSearchIndexing === true);
            assert.equal(loaded.revision, 3);
            assert.equal('allowSearchIndexing' in loaded.document, false);
        }
    });

    it('counts drafts once per content, including hidden images, theme and active directory until released', async () => {
        const count = id => countSiteEditorDraftReferences(db, id);
        for (const id of [9, 10, 11, 12, 13]) {
            assert.equal(await count(id), 1);
        }
        assert.equal(await count(14), 0);
        await models.EditorDraft.update({document: {pages: []}}, {where: {staticSiteId: site.id}});
        assert.equal(await count(9), 1);
        for (const id of [10, 11, 12, 13]) {
            assert.equal(await count(id), 0);
        }
    });

    it('uses the last published directory for legacy feed refresh and manager updates', async () => {
        generator.prepareGroupSiteRenderContext = async () => ({staticSite: site});
        generator.generateComposedGroupSite = async (_user, _args, options) => {
            assert.deepEqual(options.composition, published);
            return {storageId: 'refreshed'};
        };
        assert.equal(await generator.generateGroupSite(1, args), 'refreshed');
        await generator.updateStaticSiteInfo(1, site.id, {options: '{}'});
        assert.deepEqual(JSON.parse((await site.reload()).options).composition, published);
        for (const patch of [{directoryContentId: 8}, {feedPath: 'news'}, {latestPosts: {limit: 1}}]) {
            await assert.rejects(generator.updateStaticSiteInfo(1, site.id, {options: {composition: {...published, ...patch}}}),
                /site_composition_publication_changed/);
        }
        await assert.rejects(generator.updateStaticSiteInfo(2, site.id, {options: '{}'}), /static_site_not_found/);
    });

    it('refuses a stale explicit composition selected by an older automatic action', async () => {
        const cid = 'QmYWQu4zcgiBCR5ztA4PYwMyCYXLRuWngxuwnjJVH929mE';
        let cleaned = false;
        const storage = {
            node: {
                files: {rm: async () => { cleaned = true; }},
                async *ls() { yield {name: 'index.html', cid}; },
                async *cat() { yield Buffer.from('stale'); }
            },
            copyFileFromId: async () => {},
        };
        generator = await getModule({ms: {storage, group: {isAdminInGroup: async () => true}}} as any, models);
        generator.getCompositionSource = async () => ({storageId: cid});
        generator.prepareGroupSiteRenderContext = async () => ({staticSite: site});
        await assert.rejects(generator.generateGroupSite(1, args, {composition: {...published, directoryContentId: 8}}),
            /site_composition_publication_changed/);
        assert.equal(cleaned, true);
        assert.equal((await site.reload()).storageId, 'original');
    });

    it('leaves unpublished sites alone and aborts a legacy update racing with first publication', async () => {
        await models.EditorDraft.update({directoryContentId: null}, {where: {staticSiteId: site.id}});
        await generator.updateStaticSiteInfo(1, site.id, {options: '{}'});
        assert.equal(JSON.parse((await site.reload()).options).composition, undefined);
        await models.StaticSite.update({options: JSON.stringify({composition: published})}, {where: {id: site.id}});
        await assert.rejects(generator.updateUnchangedSite(site, {storageId: 'stale'}), /site_composition_publication_changed/);
        assert.equal((await site.reload()).storageId, 'original');
    });
});
