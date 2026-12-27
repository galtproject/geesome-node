import assert from 'node:assert/strict';
import {SiteEditor} from '../app/modules/staticSiteGenerator/editor.js';
import registerApi from '../app/modules/staticSiteGenerator/api.js';

function fixture() {
    const site = {id: 4, userId: 7, entityId: '5', options: '{}'};
    const group = {isPublic: true, isEncrypted: false, isRemote: false};
    const image: any = {id: 9, userId: 7, size: 20, mimeType: 'image/png'};
    const draft = {revision: 2, directoryContentId: 15, update: async () => assert.fail('unexpected publication')};
    const app = {ms: {
        group: {isAdminInGroup: async () => true, getLocalGroup: async () => group},
        database: {
            getUserContentListByIds: async () => [image],
            sequelize: {model: () => ({findOne: async () => null})}
        }
    }};
    const editor = new SiteEditor(app as any, {
        StaticSite: {findOne: async () => site},
        EditorDraft: {findOne: async () => draft}
    }, {addRenderToQueueAndProcess: async () => assert.fail('unexpected render')});
    return {editor, group, site, image};
}

describe('site editor boundaries', () => {
    it('refuses private, remote or encrypted groups', async () => {
        for (const flags of [{isRemote: true}, {isPublic: false}, {isEncrypted: true}]) {
            const {editor, group} = fixture();
            Object.assign(group, flags);
            await assert.rejects(editor.load(7, 4), {code: 'site_editor_site_unavailable'});
        }
    });

    it('rechecks the active composition and saved revision in the cutover transaction', async () => {
        const {editor, site} = fixture();
        const transaction = {LOCK: {UPDATE: 'UPDATE'}};
        const publish = (revision: number) => editor.markPublished(7, site, {siteId: 4, revision}, 22, transaction);
        await assert.rejects(publish(1), {code: 'site_editor_revision_changed'});
        site.options = JSON.stringify({composition: {directoryContentId: 16, feedPath: 'blog'}});
        await assert.rejects(editor.load(7, 4), {code: 'site_editor_unmanaged_composition'});
        await assert.rejects(publish(2), {code: 'site_editor_unmanaged_composition'});
        site.options = JSON.stringify({composition: {directoryContentId: 15, feedPath: 'blog'}});
        assert.equal((await editor.load(7, 4)).revision, 2);
    });

    it('checks private, deleted, encrypted, remote and unsupported images even on excluded pages', async () => {
        const document = {sections: [], pages: [{section: '', slug: 'about', title: 'About', include: false,
            gallery: [{contentId: 9, alt: ''}], blocks: []}]};
        for (const flags of [{isPublic: false}, {isDeleted: true}, {isEncrypted: true}, {isRemote: true},
            {mimeType: 'image/svg+xml'}, {encryptedManifestStorageId: 'encrypted'}]) {
            const {editor, image} = fixture();
            Object.assign(image, flags);
            await assert.rejects(editor.save(7, 4, {revision: 2, document}), {code: 'site_editor_image_unavailable'});
        }
    });

    it('refuses write-only access to drafts and requires explicit publication scope', async () => {
        const routes = {};
        const api = {prefix: () => ({onAuthorizedPost: (path, handler) => { routes[path] = handler; }})};
        registerApi({ms: {api}, checkUserCan: async () => {}} as any, {} as any);
        for (const [action, scopes] of [['load', ['content:write']], ['save', ['assets:read-private']],
            ['publish', ['content:write', 'assets:read-private']]]) {
            const request = {user: {id: 7}, apiKey: {scopes}};
            await assert.rejects(routes[`editor/:id/${action}`](request, {}), {code: 'insufficient_scope'});
        }
    });
});
