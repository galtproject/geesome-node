import ipfsHelper from 'geesome-libs/src/ipfsHelper.js';
import {callHook, callHookCheckAllowed} from '../app/runtime/hooks.js';
import assert from 'node:assert/strict';
import {Op} from 'sequelize';
import {directoryPages, managedRoute, readRoutes} from '../app/modules/staticSiteGenerator/editorRoutes.js';
import {getModule} from '../app/modules/staticSiteGenerator/index.js';
import contentModule from '../app/modules/content/index.js';

const routes = (data: unknown) => readRoutes(Buffer.from(JSON.stringify(data)));

describe('managed site directory URLs', () => {
    it('links to the first alias and rebases local resources for each nested copy', () => {
        const files = {
            'index.html': '<a href="section-articles.html">Blog</a><a href="one.html">One</a>',
            'section-articles.html': '<a href="index.html">Home</a>',
            'one.html': '<link href="style.css"><img src="logo.png"><a href="media/1.jpeg"><img src="media/1.jpeg"></a>'
                + '<a href="index.html">Home</a><a href="new.html">New</a><a href="#block-1">Jump</a>'
                + '<a href="https://test.example/">External</a>'
        };
        const html = directoryPages({...files,'new.html':'new'}, routes({
            '/':'index.html','/blog':'section-articles.html','/tag/How to':'one.html','/work_(x).2':'one.html'
        }));
        assert.equal(html['index.html'], '<a href="blog/">Blog</a><a href="tag/How%20to/">One</a>');
        assert.equal(html['blog/index.html'], '<a href="../">Home</a>');
        assert.equal(html['new/index.html'], 'new');
        assert.equal(html['tag/How to/index.html'], '<link href="../../style.css"><img src="../../logo.png">'
            + '<a href="../../media/1.jpeg"><img src="../../media/1.jpeg"></a>'
            + '<a href="../../">Home</a><a href="../../new/">New</a><a href="#block-1">Jump</a>'
            + '<a href="https://test.example/">External</a>');
        assert.ok(html['work_(x).2/index.html'].includes('href="../style.css"'));
        assert.equal(html['one.html'], undefined);
    });

    it('serves generated aliases with the same reserved roots and one decoding pass', () => {
        for (const path of ['/images/gallery', '/v1/help', '/img', '/tag/How to (A)', '/work.2']) {
            const files = directoryPages({'one.html':'one'}, routes({[path]:'one.html'}));
            for (const suffix of ['', '/']) {
                const route = managedRoute(encodeURI(path) + suffix);
                assert.deepEqual(route, {kind:'page', path});
                assert.equal(files[route.path.slice(1) + '/index.html'], 'one');
            }
        }
        for (const path of ['/api/x', '/IPFS/x', '/IpNs/x', '/media/x', '/feed/0', '/img/1.png',
            '/images/1.png', '/routes.json', '/a%2fb', '/a%252fb', '/a%5Cb', '/a%00', '/a%', '//x', '/x//', '/a/../b']) {
            assert.equal(managedRoute(path), undefined, path);
        }
    });

    it('rejects unsafe paths, reserved roots, conflicting outputs and invalid targets', () => {
        for (const path of ['/', '/..', '/../a', '/a/.', '/a//b', '/a/%2F', '/a\\b', '//a', '/app.js',
            '/media/a','/style.css/x','/api/x','/feed','/feed/x','/feed/2','/feed/post/42','/tag/<a>', '/tag/q?', '/a/b/c/d/e']) {
            assert.throws(()=>routes({[path]:'one.html'}),/invalid_site_route/,path);
        }
        for(const target of ['../foo.html', 'index.html', 1, 'script.js']) {
            assert.throws(()=>routes({'/alias':target}),/invalid_site_route/);
        }
        assert.throws(()=>directoryPages({'index.html':'','a.html':'','b.html':''},routes({'/b':'a.html'})),/duplicate_site_route/);
    });
});


describe('managed directory delivery', () => {
    const cid = 'bafybeihwiatovspuo5s3ek44u56xqcuflz5lrrrjfjlsstd3stde6gig6a';
    async function setup() {
        const site = {id: 5, options: JSON.stringify({composition: {feedPath:'feed',directoryContentId:7}})};
        const draft = {directoryContentId:7};
        const directories = ['/tag/How to', '/about', '/feed', '/feed/2', '/feed/post/42', '/feed/0', '/feed/assets', '/work.2'];
        const app:any = {checkModules() {},ms: {
            api:new Proxy({}, {get:()=>()=>null}),
            storage:{getFileStat:async path=> {
                if (['robots.txt','sitemap.xml','favicon.ico'].some(name => path === cid + '/' + name + '/index.html')) {
                    throw Error('cannot traverse a file');
                }
                if (directories.some(dir => path === cid + dir + '/index.html')) {
                    return {size:42};
                }
                throw Error('not found');
            }}
        }};
        app.ms.staticSiteGenerator = await getModule(app, {
            StaticSite:{findOne:async()=>site}, EditorDraft:{findByPk:async()=>draft}
        });
        return {content:await contentModule(app) as any,site,draft,ssg:app.ms.staticSiteGenerator};
    }
    it('rejects editor attestations through the public render queue used by auto actions', async () => {
        const {ssg} = await setup();
        await assert.rejects(ssg.addRenderToQueueAndProcess(1, null, {
            entityType:'group', entityId:5, editor:{siteId:5,revision:1}
        }, {composition:{directoryContentId:7,feedPath:'feed'}}), /incorrect_site_composition_source/);
    });

    it('reuses authorized site headers via the hook dispatcher only within one request', async () => {
        let reads = 0;
        let stats = 0;
        let active = true;
        const app:any = {
            config:{modules:['content', 'staticSiteGenerator']}, msSupportHookList:{}, checkModules() {},
            ms:{
                api:new Proxy({}, {get:()=>()=>null}),
                database:{getSharedStorageMetadataByStorageId:async()=>null},
                storage:{getFileStat:async(path, options)=>{
                    assert.equal(path, cid + '/style.css');
                    assert.deepEqual(options, {attempts:0, attemptTimeout:0});
                    stats++;
                    return {size:42};
                }}
            }
        };
        app.callHook = callHook.bind(null, app);
        app.callHookCheckAllowed = callHookCheckAllowed.bind(null, app);
        app.ms.staticSiteGenerator = await getModule(app, {
            StaticSite:{findOne:async()=>{
                reads++;
                return active ? {id:5, entityType:'group', options:JSON.stringify({composition:{feedPath:'feed',directoryContentId:7}})} : null;
            }},
            Revision:{findAll:async()=>[]}
        });
        const ssg = app.ms.staticSiteGenerator;
        const headers = ssg.getStorageResponseHeaders.bind(ssg);
        ssg.getStorageResponseHeaders = async (...args) => ({...await headers(...args), 'x-geesome-Site-Kind':'page'});
        const content = await contentModule(app) as any;
        const head = async () => {
            let result;
            await content.getContentHead({headers:{}}, {
                setHeader() {}, stream:{end() {}}, writeHead(status, headers) { result = {status, headers}; }
            }, cid + '/style.css');
            return result;
        };
        const first = await head();
        assert.equal(first.status, 200);
        assert.equal(first.headers['cache-control'], 'no-cache');
        assert.match(first.headers['Content-Security-Policy'], /^sandbox /);
        assert.equal(first.headers['x-geesome-Site-Kind'], undefined);
        assert.match(first.headers['X-Robots-Tag'], /noindex/);
        assert.equal(reads, 1);
        active = false;
        assert.equal((await head()).status, 423);
        assert.equal(reads, 2);
        assert.equal(stats, 1);
    });

    it('limits alternate live CID encodings to content lists in the same lookup', async () => {
        const v0 = ipfsHelper.ipfsHashToCid(cid).toV0().toString();
        let reads = 0;
        const app: any = {checkModules() {}, ms: {api: new Proxy({}, {get: () => () => null})}};
        const ssg = await getModule(app, {
            StaticSite: {findOne: async ({where}) => {
                const [exact, alternate] = where[Op.or];
                assert.deepEqual(exact, {storageId: reads++ ? v0 : cid});
                assert.equal(alternate.entityType, 'content-list');
                assert.deepEqual(new Set(alternate.storageId[Op.in]), new Set([cid, v0]));
                return {entityType: 'content-list', storageId: exact.storageId === cid ? v0 : cid};
            }}
        });
        assert.equal((await ssg.getStaticSiteByStorageId(cid)).storageId, v0);
        assert.equal((await ssg.getStaticSiteByStorageId(v0)).storageId, cid);
        assert.equal(reads, 2);
    });

    it('restricts generated policies to renderer paths and leaves media off the publication lookup path', async () => {
        let reads = 0;
        let stats = 0;
        const site = {id: 5, storageId: cid, staticId: 'siteKey', entityId: '12', entityType: 'group', options: '{}'};
        let workingRoot = cid;
        const app: any = {checkModules() {}, ms: {
            api: new Proxy({}, {get: () => () => null}),
            database: {getSharedStorageMetadataByStorageId: async id => id === cid
                ? {storageId: cid, mimeType: 'directory'} : null},
            storage: {
                getFileStat: async () => ({size: 42, cid: ipfsHelper.ipfsHashToCid('QmRDbPjp8MdPG3A7b2iCxFweM5DBVnqnpGB4Z1F4DCvSTG')}),
                getDirectoryId: async path => {
                    stats++;
                    assert.equal(path, '/siteKey-site');
                    return workingRoot;
                }
            }
        }};
        const ssg = app.ms.staticSiteGenerator = await getModule(app, {
            StaticSite: {findOne: async () => {
                reads++;
                return site;
            }}
        });
        const content = await contentModule(app) as any;
        const head = async path => {
            let result;
            await content.getContentHead({headers: {host: 'foreign.example', 'x-geesome-site-kind': 'owner-page'}}, {
                setHeader() {}, stream: {end() {}}, writeHead(status, headers) { result = headers; }
            }, cid + '/' + path);
            assert.equal(result['X-Geesome-Site-Kind'], undefined);
            return result;
        };
        for (const asset of ['public/client.js', 'style.css', 'content/sample.webp', 'preview/sample.jpg']) {
            assert.match((await head(asset))['cache-control'], /immutable/);
        }
        assert.equal(reads, 0);
        assert.equal(stats, 0);
        for (const path of ['page/3/', 'post/9/index.html']) {
            assert.equal((await head(path))['Content-Security-Policy'], 'sandbox allow-scripts allow-downloads');
        }
        assert.equal(reads, 2);
        assert.equal(stats, 2);
        workingRoot = null;
        assert.equal((await head('index.html'))['Content-Security-Policy'], 'sandbox');
        site.entityType = 'content-list';
        for (const path of ['page/3/', 'post/9/', 'content/index.html', 'preview/index.html', 'public/other.html']) {
            assert.equal((await head(path))['Content-Security-Policy'], 'sandbox');
        }
        for (const options of ['null', '{', '{"composition":{"directoryContentId":1,"feedPath":"feed"}}']) {
            site.options = options;
            assert.equal((await head('index.html'))['Content-Security-Policy'], 'sandbox');
            assert.equal((await ssg.getStorageResponseHeaders(cid))['Content-Security-Policy'], undefined);
        }
        site.options = '{}';
        site.entityType = 'unknown';
        assert.equal((await head('index.html'))['Content-Security-Policy'], 'sandbox');
        site.entityType = 'content-list';
        content.getContentStorageMimeType = () => 'application/xhtml+xml';
        assert.equal((await head('index.html'))['Content-Security-Policy'], 'sandbox');
        content.getContentStorageMimeType = () => 'text/html';
        app.frontendStorageId = cid;
        assert.equal((await head('index.html'))['Content-Security-Policy'], undefined);
    });

    it('uses the authorized publication options only for the matching root', async () => {
        const {ssg} = await setup();
        const options = {allowSearchIndexing: true, composition: {feedPath: 'feed', directoryContentId: 7}};
        const context = {publication: {storageId: cid, options, kind: 'page' as const}};
        assert.equal(await ssg.isStorageIdAllowed('other', context), false);
        assert.equal(await ssg.isStorageIdAllowed(cid, context), true);
        const headers = await ssg.getStorageResponseHeaders(cid, context);
        assert.equal(headers['cache-control'], 'no-cache');
        assert.equal(headers['X-Robots-Tag'], undefined);
        assert.match((await ssg.getStorageResponseHeaders(cid))['X-Robots-Tag'], /noindex/);
    });

    it('passes discovery files straight to storage while resolving dotted page directories', async () => {
        const {content} = await setup();
        for (const name of ['robots.txt', 'sitemap.xml', 'favicon.ico']) {
            const path = cid + '/' + name;
            assert.equal(await content.getDataPath(path, {route:'/ipns/' + path}), path);
        }
        assert.equal(await content.getDataPath(cid + '/work.2', {route:'/work.2'}), cid + '/work.2/');
    });

    it('serves slashless domain paths and decodes aliases only for the published managed source', async()=>{
        const {content,ssg,draft,site} = await setup();
        assert.equal(await content.getDataPath(cid+'/about',{route:'/about'}),cid+'/about/');
        assert.equal(await content.getDataPath(cid+'/tag/How%20to/',{route:'/tag/How%20to/'}),cid+'/tag/How to/');
        for (const path of ['/tag%2FHow%20to','/about%2f','/bad%','/../about','/missing','/media/1.jpeg']) {
            assert.equal(await ssg.managedDirectoryPath(cid,path),undefined);
        }
        draft.directoryContentId = 8;
        assert.equal(await ssg.managedDirectoryPath(cid,'/about'),undefined);
        draft.directoryContentId = 7;
        site.options = JSON.stringify({composition:{feedPath:'blog',directoryContentId:7}});
        assert.equal(await ssg.managedDirectoryPath(cid,'/about'),undefined);
    });
    it('only resolves existing feed directories for the configured composition', async () => {
        const {ssg, site, content} = await setup();
        assert.equal(await ssg.managedDirectoryPath(cid, '/feed'), '/feed/');
        for (const path of ['/feed/', '/feed/3', '/feed/post/43', '/feed/0', '/feed/assets',
            '/feed/index.html', '/feed%2F2', '/feed/post%2f42', '/feed/../about']) {
            assert.equal(await content.getDataPath(cid + path, {route: '/ipfs/' + cid + path}), cid + path, path);
        }
        site.options = JSON.stringify({composition: {feedPath: 'blog', directoryContentId: 7}});
        assert.equal(await ssg.managedDirectoryPath(cid, '/feed'), undefined);
    });

    it('redirects GET and HEAD within the current mount and preserves queries', async () => {
        const {content} = await setup();
        for (const method of ['getFileStreamForApiRequest', 'getContentHead']) {
            for (const mount of ['/ipns/example', '/ipfs/' + cid, '/content-data/' + cid]) {
                for (const [path, location, query = '?ref=one&next=a%2Fb'] of [
                    ['/tag/How%20to', './How%20to/'], ['/feed', './feed/', ''], ['/feed', './feed/'],
                    ['/feed/2', './2/'], ['/feed/post/42', './42/']
                ]) {
                    const route = mount + path + query;
                    let redirect;
                    let ended = false;
                    await content[method]({route, headers: {}}, {
                        writeHead(status, headers) {
                            redirect = [status, headers.Location];
                        },
                        stream: {end() { ended = true; }}
                    }, cid + path);
                    assert.deepEqual(redirect, [308, location + query], route);
                    assert(ended, route);
                }
            }
        }
    });
});
