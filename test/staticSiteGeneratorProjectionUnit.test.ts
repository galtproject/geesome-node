import assert from 'assert';
import {ContentView} from '../app/modules/database/interface.js';
import {createStaticSiteRenderCache, getModule} from '../app/modules/staticSiteGenerator/index.js';

describe('staticSiteGenerator projection cache', () => {
	it('reuses converted referenced post objects within one render', async () => {
		const hydratedPostIds = [];
		const app: any = {
			ms: {
				group: {
					async getPostContentDataWithUrl(post, baseStorageUri, options) {
						hydratedPostIds.push(post.id);
						if (!post.contents?.length) {
							return [];
						}
						return post.contents.map(content => ({
							id: content.id,
							type: 'text',
							text: content.text,
							view: ContentView.Contents,
							storageId: content.storageId,
							url: baseStorageUri + content.storageId
						}));
					}
				},
				storage: {
					async nodeLs() {
						return [];
					},
					async copyFileFromId() {
						return null;
					}
				}
			}
		};
		const staticSiteGenerator: any = await getModule(app, {});
		const renderCache = createStaticSiteRenderCache();
		const options = {
			lang: 'en',
			post: {
				titleLength: 100,
				descriptionLength: 400
			}
		};
		const referencedPost = {
			id: 10,
			localId: 10,
			publishedAt: new Date('2026-05-13T10:00:00Z'),
			contents: [{
				id: 100,
				text: 'referenced post body',
				storageId: 'referenced-text'
			}]
		};
		const firstPost = {
			id: 1,
			localId: 1,
			publishedAt: new Date('2026-05-13T11:00:00Z'),
			contents: [],
			repostOf: referencedPost
		};
		const secondPost = {
			id: 2,
			localId: 2,
			publishedAt: new Date('2026-05-13T12:00:00Z'),
			contents: [],
			repostOf: referencedPost
		};

		const firstObject = await staticSiteGenerator.postToObj(options, '/site', firstPost, renderCache);
		const secondObject = await staticSiteGenerator.postToObj(options, '/site', secondPost, renderCache);

		assert.deepEqual(hydratedPostIds, [1, 10, 2]);
		assert.equal(firstObject.repostOf, secondObject.repostOf);
		assert.equal(secondObject.repostOf.contents[0].text, 'referenced post body');
	});
});

describe('composed group options', () => {
    const composition = {directoryContentId: 7, feedPath: 'blog'};

    it('keeps the active direct import on metadata edits without an editor draft', async () => {
        const current = {id: 1, storageId: 'live', entityType: 'group', options: JSON.stringify({composition})};
        const generator = await getModule({} as any, {
            StaticSite: {findOne: async () => current, update: async patch => {
                assert.deepEqual(JSON.parse(patch.options).composition, composition);
                return [1];
            }},
            EditorDraft: {findByPk: async () => null}
        });
        await generator.updateStaticSiteInfo(1, 1, {options: {}});
    });

    it('renders the current avatar via the local favicon on every feed page and post', async () => {
        const site = (await import('../app/modules/staticSiteGenerator/site/index.js')).default;
        let html;
        const storage = {saveFile: async body => {
            html = body;
            return {id: 'page'};
        }, copyFileFromId: async () => {}};
        const generator = await getModule({ms: {storage}} as any, {StaticSite: {findOne: async () => null}});
        const group = {id: 1, name: 'sample', title: 'Sample', avatarImage: {storageId: 'current'}};
        const options = await generator.getGroupResultOptions(group, {composition, site: {avatarUrl: 'stale.png'}});
        const data = {options: {...options}, posts: [], pagesCount: 2, postsPerPage: 1, indexById: {}};
        const {renderPage} = await site.prepareRender(data);
        const check = root => {
            assert.ok(html.includes(`<img src="${root}favicon.ico"`));
            assert.ok(html.includes(`name="og:image" content="${root}favicon.ico"`));
            assert.ok(!html.includes('stale.png') && !html.includes('undefinedcurrent'));
        };
        await generator.renderGroupPostListPage(renderPage, options, '/feed', data, [], 0);
        check('./');
        await generator.renderGroupPostListPage(renderPage, options, '/feed', data, [], 1);
        check('../');
        await generator.renderGroupPostPage(renderPage, options, '/feed', data, {id: 1, contents: [], date: 1});
        check('../../');
        assert.equal(options.site.avatarUrl, undefined);
        assert.equal((await generator.getGroupResultOptions(group, {baseStorageUri: '/ipfs/'})).site.avatarUrl, '/ipfs/current');
    });
});
