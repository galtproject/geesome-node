import assert from 'node:assert/strict';
import {directoryPages, readRoutes} from '../app/modules/staticSiteGenerator/editorRoutes.js';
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

    it('rejects unsafe paths, reserved roots, conflicting outputs and invalid targets', () => {
        for (const path of ['/', '/..', '/../a', '/a/.', '/a//b', '/a/%2F', '/a\\b', '//a', '/app.js',
            '/media/a','/style.css/x','/api/x','/feed','/feed/x','/tag/<a>', '/tag/q?', '/a/b/c/d/e']) {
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
        const app:any = {checkModules() {},ms: {
            api:new Proxy({}, {get:()=>()=>null}),
            storage:{getFileStat:async path=> {
                if (path === cid + '/tag/How to/index.html' || path === cid + '/about/index.html') return {size:42};
                throw Error('not found');
            }}
        }};
        app.ms.staticSiteGenerator = await getModule(app, {
            StaticSite:{findOne:async()=>site}, EditorDraft:{findByPk:async()=>draft}
        });
        return {content:await contentModule(app) as any,site,draft,ssg:app.ms.staticSiteGenerator};
    }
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
    it('redirects GET and HEAD within the current mount and preserves queries', async()=>{
        const {content} = await setup();
        for (const method of ['getFileStreamForApiRequest','getContentHead']) {
            let ended=false;
            await content[method]({route:'/ipns/example/tag/How%20to?ref=one',headers:{}},{
                writeHead(status,headers) {
                    assert.equal(status,308);
                    assert.equal(headers.Location,'./How%20to/?ref=one');
                },
                stream:{end(){ended=true;}}
            },cid+'/tag/How%20to');
            assert(ended);
        }
    });
});
