import {CID} from 'multiformats/cid';
import {sha256} from 'multiformats/hashes/sha2';
import {SiteEditor} from '../app/modules/staticSiteGenerator/editor.js';
import {mkdir, mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {editorPreviews} from '../app/modules/staticSiteGenerator/editorPreviews.js';
import {createHash} from 'node:crypto';
import {directoryPages} from '../app/modules/staticSiteGenerator/editorRoutes.js';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {emitEditorPages, editorImageIds, renderEditorPages, validateEditorDocument, type EditorDocument} from '../app/modules/staticSiteGenerator/editorPages.js';
import {loadEditorTheme} from '../app/modules/staticSiteGenerator/editorTheme.js';

function setup() {
    const doc: EditorDocument = {
        theme: {directoryContentId: 5, storageId: 'snapshot'},
        sections: [{slug: 'art', title: 'Art'}],
        pages: [
            {slug: 'first', section:'art', title: '<Cloud>', include:true, coverContentId: 9,
                blocks:[{type:'text', text:'one & two'}], gallery:[{contentId: 2,alt:'Sea'}]},
            {slug:'hidden', section:'art', title:'private', include:false, coverContentId: 7, blocks:[], gallery:[]}
        ]
    };
    const source = {userId:1, storageId:'snapshot', mimeType:'directory'};
    const files: Record<string,string> = {
        'index.html':'<nav><geesome-slot name="navigation"></geesome-slot></nav><h1>{{site.title}}</h1>',
        'section.html':'<main class="row"><geesome-slot name="cards"></geesome-slot></main>',
        'page.html':'<h1>{{page.title}}</h1><geesome-slot name="blocks"></geesome-slot><geesome-slot name="gallery"></geesome-slot>',
        'style.css':'body { color: blue }'
    };
    const file = (path: string) => Buffer.from(files[path.split('/')[1]]);
    const app = {ms:{database:{getContent:async()=>source},storage:{
        nodeLs: async()=>Object.keys(files).map(name=>({name})),
        getFileStat: async path=>({type:'file',size:file(path).length}),
        getFileStream: async path=>Readable.from([file(path)])
    }}};
    return {app,doc,files,source,load:(draft = false)=>loadEditorTheme(app as any,1,doc,draft)};
}

describe('managed page themes', () => {
    it('hashes the original and each encoded preview separately in routed editor publications', async () => {
        const {doc,files,app} = setup();
        const page = doc.pages[0];
        page.blocks.push({type:'image', contentId:9, alt:'Sky'});
        page.gallery = [{contentId:9, alt:'Sky'}];
        files['routes.json'] = '{"/nested/page":"first.html"}';
        files['performance.json'] = '{"previews":true}';
        const bytes = await sharp({create:{width:1600,height:800,channels:4,background:'#abcd'}}).png().toBuffer();
        const storageId = 'bafybeihwiatovspuo5s3ek44u56xqcuflz5lrrrjfjlsstd3stde6gig6a';
        const themeStream = app.ms.storage.getFileStream;
        app.ms.storage.getFileStream = async path => path === storageId ? Readable.from([bytes]) : themeStream(path);
        Object.assign(app.ms.database, {
            getUserContentListByIds: async () => [{id:9,userId:1,mimeType:'image/png',size:bytes.length,storageId}],
            sequelize:{model:()=>({findOne:async()=>null})}
        });
        Object.assign(app.ms, {
            group:{isAdminInGroup:async()=>true, getLocalGroup:async()=>({isPublic:true})},
            content:{saveDirectoryToStorage:async (userId, directory) => {
                const html = await readFile(join(directory,'nested/page/index.html'),'utf8');
                const names = await readdir(join(directory,'media'));
                assert.equal(names.length, 3);
                for (const prefix of ['9.', '9.400.', '9.1024.']) {
                    const ext = prefix === '9.' ? 'png' : 'webp';
                    const name = names.find(name => name.startsWith(prefix) && name.endsWith(ext));
                    const data = await readFile(join(directory,'media',name));
                    assert.equal(name, prefix + createHash('sha256').update(data).digest('hex') + '.' + ext);
                    assert(html.includes('../../media/' + name));
                    if (ext === 'png') {
                        assert.deepEqual(data, bytes);
                    }
                }
                const dirs = new Map([[storageId, directory]]);
                Object.assign(app.ms.storage, {node: {async *ls(cid, options) {
                    assert.equal(options.offline, true);
                    for (const entry of await readdir(dirs.get(cid), {withFileTypes: true})) {
                        const path = join(dirs.get(cid), entry.name);
                        const data = entry.isDirectory() ? Buffer.from(path) : await readFile(path);
                        const id = CID.createV1(0x55, await sha256.digest(data)).toString();
                        dirs.set(id, path);
                        yield {name: entry.name, cid: id, size: data.length, type: entry.isDirectory() ? 'dir' : 'file'};
                    }
                }}});
                return {id: 20, storageId};
            }}
        });
        const editor = new SiteEditor(app as any, {
            StaticSite:{findOne:async()=>({entityId:'5',title:'Test'})},
            EditorDraft:{findOne:async()=>({revision:2,document:doc})}
        }, {addRenderToQueueAndProcess:async()=>({id:42} as any)});
        const result = await editor.preparePublication(1, null, {
            entityType: 'group', entityId: 5, editor: {siteId: 1, revision: 2}
        }, {});
        assert.equal(result.compositionSourceCid, storageId);
        assert.equal(result.composition.directoryContentId, 20);
    });

    it('opts into article covers and linked tags without nesting links or dropping gallery images', async () => {
        const {doc,files,load} = setup();
        const first = doc.pages[0];
        first.article = {date:'<today>',summary:'Summary',tags:['#A&B','#unknown']};
        first.gallery.push({contentId:9,alt:'Another view'});
        const render = async () => {
            const theme = await load();
            assert(!theme.files.has('links.json'));
            const flat = renderEditorPages(doc,'Site',{2:'png',9:'jpeg'},theme.shells,
                new Map([['9.400',{src:'media/9.400.webp',width:400,height:300}]]));
            return directoryPages(flat,theme.routes);
        };
        files['routes.json'] = '{"/journal/one":"first.html","/tag/art":"section-art.html"}';
        const before = await render();
        assert.doesNotMatch(before['journal/one/index.html'],/article-meta|today/);
        assert(before['tag/art/index.html'].includes('<span>#A&amp;B</span>'));
        files['page.html'] = '<main><geesome-slot name="article"></geesome-slot></main>' + files['page.html'];
        assert((await render())['journal/one/index.html'].includes('<span>#A&amp;B</span>'));
        files['links.json'] = JSON.stringify({tags:{'#A&B':'section-art.html','#unknown':'hidden.html'}});
        const result = await render();
        for (const html of [result['tag/art/index.html'],result['journal/one/index.html']]) {
            assert(html.includes('<div class="tags"><a href="../../tag/art/">#A&amp;B</a><span>#unknown</span></div>'));
            assert.doesNotMatch(html,/<a [^>]+>(?:(?!<\/a>)[\s\S])*?<a /);
        }
        const article = result['journal/one/index.html'];
        assert(article.includes('<div class="article-meta"><small>&lt;today&gt;</small>'));
        assert(article.includes('<a class="article-cover" href="../../media/9.jpeg" aria-label="&lt;Cloud&gt;"><img loading="eager" fetchpriority="high" src="../../media/9.400.webp"'));
        assert.equal(article.match(/href="..\/..\/media\/9.jpeg"/g).length,2);
        first.gallery = [];
        assert((await render())['journal/one/index.html'].includes('<dialog aria-label="Image viewer">'));
        delete first.article;
        assert.doesNotMatch((await render())['journal/one/index.html'],/article-meta|<dialog/);
    });

    it('restricts image destinations to visible content or existing HTTPS links and skips stale rules', async () => {
        const {doc,files,load} = setup();
        const url = 'https://site.example/work?a=1&b=2';
        const first = doc.pages[0];
        first.blocks = [{type:'text',text:'[visit](' + url + ')'}, ...Array.from({length:3}, () => ({type:'image' as const,contentId:2,alt:'Sea'}))];
        const rule = {anchors:{work:'block-1',art:'block-3'},images:{'block-2':'section-art.html','block-3':9,'block-4':url}};
        files['links.json'] = JSON.stringify({pages:{'first.html':rule}});
        const render = async () => renderEditorPages(doc,'Site',{2:'png',9:'jpeg'},(await load()).shells)['first.html'];
        const html = await render();
        assert(html.includes('<p id="block-1" dir="auto"><span id="work"></span>'));
        assert(html.includes('id="block-2" href="section-art.html"><img'));
        assert(html.includes('id="block-3" href="media/9.jpeg"><span id="art"></span><img'));
        assert(html.includes('id="block-4" href="https://site.example/work?a=1&amp;b=2"><img'));
        first.blocks[0] = {type:'text',text:url};
        first.blocks[1] = {type:'text',text:'Updated'};
        delete first.coverContentId;
        await load(true);
        const stale = await render();
        assert(stale.includes('<p id="block-2" dir="auto">Updated</p>'));
        assert(stale.includes('id="block-3" href="media/2.png" aria-label="Sea"><span id="art"></span><img'));
        assert(stale.includes('id="block-4" href="media/2.png" aria-label="Sea"'));
        for (const invalid of [{images:{'block-2':'javascript:alert(1)'}},{images:{'block-2':'../file.html'}},
            {anchors:{'block-1':'block-2'}},{anchors:{'"><script>':'block-1'}},{html:'bad'}]) {
            files['links.json'] = JSON.stringify({pages:{'first.html':invalid}});
            await assert.rejects(load(), {code:'site_editor_theme_invalid'});
        }
    });

    it('uses the first alias for social cards and sitemap, leaving the page heading and index policy alone', async () => {
        const {doc, files, load} = setup();
        const icon = Buffer.alloc(70);
        icon.writeUInt32LE(65536);
        icon.writeUInt16LE(1,4);
        icon[6] = icon[7] = 1;
        for (const [offset, value] of [[10,1],[12,32],[14,48],[18,22],[22,40],[26,1],[30,2],[34,1],[36,32]]) {
            icon.writeUInt16LE(value, offset);
        }
        Object.assign(files, {
            'favicon.ico':icon,
            'seo-1.jpg':await sharp({create:{width:8,height:8,channels:3,background:'red'}}).jpeg().toBuffer(),
            'routes.json':JSON.stringify({'/tag/How to':'first.html','/alias':'first.html'}),
            'performance.json':'{"inlineCss":true}',
            'seo.json':JSON.stringify({domain:'site.example',pages:{
                'first.html':{title:'A & "B"',description:'"><script>evil</script>',image:'seo-1.jpg'},
                'hidden.html':{title:'private',description:'private'}
            }})
        });
        const theme = await load();
        const html = directoryPages(renderEditorPages(doc,'Site',{2:'png',9:'jpeg'},theme.shells),theme.routes);
        assert.equal(Object.keys(html).length,4);
        for (const path of ['tag/How to/', 'alias/']) {
            const page = html[path + 'index.html'];
            assert(page.includes('<title>A &amp; &quot;B&quot;</title>'));
            assert(page.includes('<h1>&lt;Cloud&gt;</h1>'));
            assert(page.includes('<link rel="canonical" href="https://site.example/tag/How%20to/">'));
            assert(page.includes('<meta property="og:url" content="https://site.example/tag/How%20to/">'));
            assert(page.includes('name="description" content="&quot;&gt;&lt;script&gt;evil&lt;/script&gt;"'));
            assert(page.includes('property="og:image" content="https://site.example/seo-1.jpg"'));
            assert(page.includes('name="twitter:image" content="https://site.example/seo-1.jpg"'));
            assert(page.includes('rel="icon" href="' + '../'.repeat(path.split('/').length - 1) + 'favicon.ico"'));
            assert.doesNotMatch(page,/private|<script>evil|name="robots"/);
        }
        assert(!theme.files.has('seo.json'));
        const xml = theme.files.get('sitemap.xml').toString();
        assert.equal(xml.match(/<loc>/g).length,3);
        assert(xml.includes('<loc>https://site.example/tag/How%20to/</loc>'));
        assert.doesNotMatch(xml,/alias|hidden/);
        assert(theme.files.get('robots.txt').toString().includes('Sitemap: https://site.example/sitemap.xml'));
        icon[30] = 1;
        await assert.rejects(load(), {code:'site_editor_theme_invalid'});
    });

    it('rejects unsafe SEO and charges ordinary assets separately within the shared byte cap', async () => {
        const {files, load} = setup();
        const page = {title:'Title',description:'Description'};
        const seo = (entry = {}, domain = 'site.example') => JSON.stringify({domain,pages:{'index.html':{...page,...entry}}});
        for (const input of [seo({},'a@site.example'),seo({},'site.example/b'),seo({title:''}),seo({description:5}),
            seo({canonical:'https://remote.example'}),seo({image:'seo-2.jpg'}),seo({image:'../test.jpg'})]) {
            files['seo.json'] = input;
            await assert.rejects(load(), {code:'site_editor_theme_invalid'});
        }
        for (let i=0; i<43; i++) files[i+'.woff2'] = 'wOF2';
        Object.assign(files, {'seo-1.jpg':await sharp({create:{width:8,height:8,channels:3,background:'red'}}).jpeg().toBuffer()});
        files['seo.json'] = seo({image:'seo-1.jpg'});
        await load();
        files['seo.json'] = seo();
        await assert.rejects(load(), {code:'site_editor_theme_invalid'});
        files['seo.json'] = seo({image:'seo-1.jpg'});
        files['0.woff2'] = 'wOF2'.padEnd(8*1024*1024);
        await assert.rejects(load(), {code:'site_editor_theme_invalid'});
    });

    it('bundles Contact only, retaining the original viewer target, dimensions and alias CSP', async () => {
        const {doc, files, load} = setup();
        const page = doc.pages[0];
        page.slug = 'contact';
        page.blocks.push({type:'image', contentId:90567, alt:'Portrait'});
        page.gallery.push({contentId:90567, alt:'Again'});
        doc.pages.push({...page, slug:'cv'});
        const png = await sharp({create:{width:12,height:8,channels:3,background:'red'}}).png().toBuffer();
        const logo = Buffer.alloc(13253);
        const image = Buffer.alloc(56373);
        png.copy(logo);
        png.copy(image);
        Object.assign(files, {'logo.png':logo, 'contact.woff2':'wOF2'.padEnd(6528)});
        files['page.html'] = '<img src="logo.png" alt="Site">' + files['page.html'];
        files['style.css'] = '@font-face{src:url(contact.woff2)}';
        files['performance.json'] = '{"inlineCss":true}';
        const extensions = {2:'png',9:'jpeg',90567:'png'};
        const before = renderEditorPages(doc, 'Site', extensions, (await load()).shells);
        files['performance.json'] = '{"inlineCss":true,"pageAssets":{"contact":["contact.woff2","logo.png","firstImage"]}}';
        const {shells} = await load();
        shells.assets.add(90567, image, await sharp(image).metadata());
        const flat = renderEditorPages(doc, 'Site', extensions, shells);
        for (const name of ['index.html','section-art.html','cv.html']) {
            assert.equal(flat[name], before[name]);
        }
        const aliases = directoryPages(flat, new Map([['contact.html',['Contact/', 'en/Contact/']]]));
        for (const path of ['Contact/', 'en/Contact/']) {
            const html = aliases[path + 'index.html'];
            assert.match(html, /img-src 'self' data:; font-src 'self' data:/);
            assert.equal(html.match(/data:image\/png/g).length, 2);
            assert.equal(html.match(/width="12" height="8"/g).length, 2);
            assert.equal(html.match(/loading="eager"/g).length, 2);
            assert(html.includes('data-asset="logo.png"'));
            assert(html.includes('href="' + '../'.repeat(path.split('/').length-1) + 'media/90567.png" aria-label="Portrait"><img loading="eager" src="data:image/png;base64,' + image.toString('base64')));
            assert(html.includes('image.src = link.href'));
            const css = html.match(/<style>([^<]+)<\/style>/)[1];
            assert(css.includes('data:font/woff2;base64,'));
            assert(html.includes("style-src 'sha256-" + createHash('sha256').update(css).digest('base64') + "'"));
        }
    });

    it('rejects invalid slugs, unreferenced assets, paths and malformed selections', async () => {
        const {files, load} = setup();
        files['unused.woff2'] = 'wOF2';
        for (const pageAssets of [null, [], false, {'../other':['firstImage']}, {first:[]}, {first:'firstImage'},
            {first:['firstImage','firstImage']}, ...[9,'unused.woff2','data:image/png;base64,AA','media/9.png','style.css'].map(name => ({first:[name]}))]) {
            files['performance.json'] = JSON.stringify({pageAssets});
            await assert.rejects(load(), {code:'site_editor_theme_invalid'});
        }
    });

    it('ignores stale slugs during editing and publication', async () => {
        const {doc, files, load} = setup();
        files['performance.json'] = '{"pageAssets":{"removed":["firstImage"]}}';
        await load(true);
        const {shells} = await load();
        assert.doesNotMatch(renderEditorPages(doc,'Site',{2:'png',9:'png'},shells)['first.html'], /data:/);
    });

    it('charges repeated references and falls back externally without widening CSP', async () => {
        const {doc, files, load} = setup();
        const png = await sharp({create:{width:12,height:8,channels:3,background:'red'}}).png().toBuffer();
        const logo = Buffer.alloc(110000);
        png.copy(logo);
        Object.assign(files, {'logo.png':logo, 'body.woff2':'wOF2'.padEnd(110000)});
        files['page.html'] = '<img src="logo.png" alt="Logo">'.repeat(2) + files['page.html'];
        files['style.css'] = '@font-face{src:url(body.woff2)}'.repeat(2);
        files['performance.json'] = '{"pageAssets":{"first":["body.woff2","logo.png","firstImage"]}}';
        const {shells} = await load();
        const meta = await sharp(png).metadata();
        shells.assets.add(9, png, meta);
        shells.assets.add(2, Buffer.alloc(210000), meta);
        const render = () => renderEditorPages(doc,'Site',{2:'png',9:'png'},shells)['first.html'];
        assert.doesNotMatch(render(), /data:|loading="eager"/);
        shells.assets.add(2, png, meta);
        assert.match(render(), /img-src 'self' data:; font-src 'self';/);
        assert.match(render(), /href="media\/2.png" aria-label="Sea"><img loading="eager" src="data:image/);
    });

    it('hashes the final LF style per directory without rewriting CSS strings or viewer scripts', async () => {
        const {doc, files, load} = setup();
        files['performance.json'] = '{"inlineCss":true}';
        files['critical-menu.woff2'] = 'wOF2menu';
        files['body.woff2'] = 'wOF2body';
        files['style.css'] = `@font-face{src:url(critical-menu.woff2),url("body.woff2")}\r\n.foo:after{content:' href="first.html" src="x.png" $$ $&'}\r`;
        const theme = await load();
        assert(!theme.files.has('performance.json'));
        const flat = renderEditorPages(doc, 'Site', {2:'png',9:'jpeg'}, theme.shells);
        const pages = directoryPages(flat, new Map([['first.html', ['a/', 'b/c/']]]));
        for (const [path, html] of Object.entries({...flat, ...pages})) {
            const css = html.match(/<style>([^<]+)<\/style>/)[1];
            assert.equal(css, theme.files.get('style.css').toString().replace(/\r\n?/g, '\n')
                .replace('body.woff2', '../'.repeat(path.split('/').length - 1) + 'body.woff2'));
            assert(html.includes("style-src 'sha256-" + createHash('sha256').update(css).digest('base64') + "'"));
            assert.doesNotMatch(html, /unsafe-inline|rel="stylesheet"/);
            const js = html.match(/<script>([^]+)<\/script>/)?.[1];
            if (js) {
                assert(html.includes("script-src 'sha256-" + createHash('sha256').update(js).digest('base64') + "'"));
            }
        }
    });

    it('shares bundled CSS and versioned fonts across nested lists, pages and aliases', async () => {
        const {doc, files, load} = setup();
        files['performance.json'] = '{"inlineCss":true}';
        files['routes.json'] = '{"/nested/Art":"section-art.html","/a/b/c":"first.html"}';
        files['seo.json'] = '{"domain":"site.example","pages":{}}';
        files['critical-menu.woff2'] = 'wOF2menu';
        files['body.woff2'] = 'wOF2body';
        files['style.css'] = '@font-face{src:url(critical-menu.woff2),url("body.woff2")}';
        const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
        for (let i = 1; i < 100; i++) {
            doc.pages.push({...doc.pages[0], slug: 'item-' + i});
        }
        assert.ok((await load()).shells.css);
        files['performance.json'] = '{"inlineCss":false}';
        const explicit = await load();
        assert.ok(explicit.shells.stylesheet);
        files['performance.json'] = '{"inlineCss":true}';
        doc.pages.push({...doc.pages[0], slug: 'last'});
        const theme = await load();
        const style = theme.shells.stylesheet;
        assert.equal(style, explicit.shells.stylesheet);
        const css = theme.files.get(style);
        assert.equal(style, 'style.' + digest(css) + '.css');
        assert.ok(css.toString().includes('.pagination[role=navigation]'));
        const font = 'font.' + digest(Buffer.from(files['body.woff2'])) + '.woff2';
        assert.match(css.toString(), /data:font\/woff2;base64,/);
        assert(css.toString().includes('url("' + font + '")'));
        assert.equal(theme.files.get(font).toString(), files['body.woff2']);
        assert(theme.files.get('sitemap.xml').toString().includes('https://site.example/section-art--2/'));
        const output = new Map<string,string>();
        await emitEditorPages(doc, 'Site', {2:'png',9:'jpeg'}, theme.shells, undefined, theme.routes, async (path, html) => {
            output.set(path, html);
            assert(html.includes('href="' + '../'.repeat(path.split('/').length - 1) + style + '"'));
            assert(html.includes("style-src 'self'; img-src 'self'; font-src 'self' data:;"));
            assert.doesNotMatch(html, /<style>|unsafe-inline/);
        });
        assert(output.get('nested/Art/index.html').includes('rel="next" href="../../section-art--2/"'));
        const last = output.get('section-art--2/index.html');
        assert(last.includes('rel="prev" href="../nested/Art/"'));
        assert(last.includes('href="../last/"'));
        assert(last.includes('href="https://site.example/section-art--2/"'));
        assert.equal((await load()).shells.stylesheet, style);
        files['performance.json'] = '{"inlineCss":true,"pageAssets":{"first":["body.woff2"]}}';
        const selected = await load();
        const pages = renderEditorPages(doc, 'Site', {2:'png',9:'jpeg'}, selected.shells);
        assert.match(pages['first.html'], /<style>.*data:font\/woff2/);
        assert(pages['last.html'].includes(style));
        files['body.woff2'] += 'changed';
        const changed = await load();
        assert.notEqual(changed.shells.stylesheet, style);
        assert(!changed.files.has(font));
        files['style.css'] += 'body{color:red}';
        assert.notEqual((await load()).shells.stylesheet, changed.shells.stylesheet);
    });

    it('validates options, closing tags and alias expansion limits', async () => {
        const {doc, files, load} = setup();
        for (const input of ['null', '[]', '{', '{"inlineCss":1}', '{"previews":"false"}', '{"x":true}', '{}'.padEnd(1025)]) {
            files['performance.json'] = input;
            await assert.rejects(load(), {code:'site_editor_theme_invalid'});
        }
        files['performance.json'] = '{"inlineCss":true}';
        files['style.css'] = 'body{content:"</StYle><img src=x>"}';
        await assert.rejects(load(), {code:'site_editor_theme_invalid'});
        files['style.css'] = 'body{}'.padEnd(131072);
        // 256 aliases expand the rendered page beyond the 128 MiB HTML budget.
        doc.pages[0].blocks = Array(21).fill({type:'text', text:'x'.repeat(20000)});
        const theme = await load();
        const flat = renderEditorPages(doc, 'Site', {2:'png',9:'jpeg'}, theme.shells);
        assert.throws(() => directoryPages(flat, new Map([['first.html', Array.from({length:256}, (_, i) => i + '/')]])),
            /site_editor_too_large/);
    });

    it('encodes only needed roles once, rotates, preserves alpha and falls back without upscaling', async () => {
        const {doc, files, load} = setup();
        files['performance.json'] = '{"previews":true}';
        const theme = await load();
        assert(theme.previews);
        const page = doc.pages[0];
        page.blocks.push({type:'image', contentId:9, alt:'Sky'});
        page.gallery.push({contentId:9, alt:'Sky'}, {contentId:3, alt:'Small'});
        const directory = await mkdtemp(join(tmpdir(), 'editor-test-'));
        try {
            await mkdir(join(directory, 'media'));
            const previews = editorPreviews(doc, directory);
            const bytes = await sharp({create:{width:1600,height:800,channels:4,background:'#abcd'}})
                .png().withMetadata({orientation:6}).toBuffer();
            const meta = await sharp(bytes).metadata();
            await previews.add(9, bytes, meta);
            await previews.add(7, bytes, meta);
            await previews.add(3, bytes, {...meta, width:320, height:160});
            await previews.add(2, bytes, {...meta, pages:2});
            await previews.add(2, bytes, {...meta, width:50000, height:50000});
            await previews.add(2, Buffer.from('broken'), meta);
            assert.deepEqual([...previews.files.keys()].sort(), ['9.1024','9.400']);
            const preview = await sharp(join(directory, 'media/9.400.webp')).metadata();
            assert.deepEqual([preview.width, preview.height, preview.hasAlpha], [200,400,true]);
            const flat = renderEditorPages(doc, 'Site', {2:'gif',3:'png',9:'png'}, theme.shells, previews.files);
            const pages = directoryPages(flat, new Map([['first.html',['x/y/']]]));
            const html = pages['x/y/index.html'];
            assert.match(pages['section-art/index.html'], /src="\.\.\/media\/9.400.webp"/);
            assert.equal(html.split('fetchpriority="high"').length, 2);
            assert(html.includes('href="../../media/9.png" aria-label="Sky"><img loading="eager" fetchpriority="high" src="../../media/9.1024.webp" width="512" height="1024"'));
            assert(html.includes('loading="lazy" src="../../media/9.400.webp"'));
            assert(html.includes('src="../../media/2.gif"'));
            assert(html.includes('src="../../media/3.png"'));
            assert(html.includes('image.src = link.href'));
        } finally {
            await rm(directory, {recursive:true, force:true});
        }
    });

    it('bundles only selected WOFF2 references and enables data only for fonts on each page', async () => {
        const {doc, files, load} = setup();
        files['critical-menu.woff2'] = 'wOF2menu';
        files['body.woff2'] = 'wOF2body';
        files['style.css'] = '@font-face{src:URL( "critical-menu.woff2" ) format("woff2"),url(body.woff2)}';
        const theme = await load();
        const data = Buffer.from(files['critical-menu.woff2']).toString('base64');
        assert.equal(theme.files.get('style.css').toString(),
            `@font-face{src:url("data:font/woff2;base64,${data}") format("woff2"),url(body.woff2)}`);
        for (const html of Object.values(renderEditorPages(doc, 'Site', {2:'png',9:'jpeg'}, theme.shells))) {
            assert.match(html, /img-src 'self'; font-src 'self' data:; script-src 'sha256-/);
            assert.equal(html.split('data:').length, 2);
        }
    });

    it('counts each reference before encoding and preserves unselected or oversized styles', async () => {
        const {doc, files, load} = setup();
        files['critical-menu.woff2'] = 'wOF2'.padEnd(48 * 1024);
        const rule = "@font-face{src:url('critical-menu.woff2')}";
        files['style.css'] = rule.repeat(2);
        assert.equal((await load()).files.get('style.css').toString().split('data:').length, 3);
        for (const [css, size] of [[rule.repeat(3), 48 * 1024], ['body{}', 8], [rule, 96 * 1024 + 1]] as const) {
            files['critical-menu.woff2'] = 'wOF2'.padEnd(size);
            files['style.css'] = css;
            const theme = await load();
            assert.equal(theme.files.get('style.css').toString(), css);
            assert.doesNotMatch(renderEditorPages(doc, 'Site', {2:'png',9:'jpeg'}, theme.shells)['index.html'], /data:/);
        }
    });

    it('rejects user data, remote URLs and invalid font bytes even with opt-in', async () => {
        const {files, load} = setup();
        files['critical-menu.woff2'] = 'wOF2menu';
        for (const url of ['data:font/woff2;base64,d09GMg==', 'https://example.org/font.woff2', '//example.org/x']) {
            files['style.css'] = `@font-face{src:url(critical-menu.woff2),url("${url}")}`;
            await assert.rejects(load(), {code:'site_editor_theme_invalid'});
        }
        files['style.css'] = '@font-face{src:url(critical-menu.woff2)}';
        files['critical-menu.woff2'] = 'bad';
        await assert.rejects(load(), {code:'site_editor_theme_invalid'});
    });

    it('includes author-selected covers, omits hidden pages and keeps fragments out of output assets', async()=>{
        const {doc,load} = setup();
        assert.deepEqual(validateEditorDocument(doc), doc);
        assert.deepEqual(editorImageIds(doc,true),[9,2]);
        assert.deepEqual(editorImageIds(doc,false),[9,2,7]);
        const theme = await load();
        assert.deepEqual([...theme.files.keys()],['style.css']);
        const html = renderEditorPages(doc,'<Site>',{2:'jpeg',9:'png'},theme.shells);
        assert.match(html['index.html'], /&lt;Site&gt;/);
        assert.match(html['section-art.html'],/media\/9.png.*&lt;Cloud&gt;/);
        assert.match(html['first.html'],/one &amp; two.*media\/2.jpeg/);
        assert.doesNotMatch(Object.values(html).join(''),/private|geesome-slot|<Cloud>|hidden.html/);
    });

    it('renders only inline links in themed text, with anchors for text and images', async()=>{
        const {doc,load} = setup();
        const page = doc.pages[0];
        page.section = '';
        page.blocks = [
            {type:'text',text:'[site](https://example.org/a?x=1&y=2) [contact](mailto:a@example.org) [next](first.html) [photo](#block-2)'},
            {type:'image',contentId:2,alt:'Sea'},
            {type:'text',text:'<img> **bold** [bad](javascript:alert(1)) [data](data:text/html,test) [rel](//example.org) [up](../a.html) [auth](https://a@example.org)'}
        ];
        const html = renderEditorPages(doc,'Site',{2:'png',9:'jpeg'},(await load()).shells)['first.html'];
        assert.ok(html.includes('<body class="page-first">'));
        assert.ok(html.includes('<p id="block-1"'));
        assert.ok(html.includes('<a id="block-2"'));
        assert.ok(html.includes('&lt;img&gt; **bold**'));
        assert.deepEqual([...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(m=>m[1]), [
            'https://example.org/a?x=1&amp;y=2','mailto:a@example.org','first.html','#block-2','media/2.png','media/2.png'
        ]);
        delete doc.theme;
        assert.ok(renderEditorPages(doc,'Site',{2:'png',9:'jpeg'})['first.html'].includes('[next](first.html)'));
    });

    it('opts into directory links through a validated private theme map',async()=>{
        const {files,load} = setup();
        assert.equal((await load()).routes, undefined);
        files['routes.json'] = '{"/art":"section-art.html","/art/one":"first.html"}';
        const theme = await load();
        assert.deepEqual(theme.routes.get('first.html'), ['art/one/']);
        assert(!theme.files.has('routes.json'));
        files['routes.json'] = '{"/../escape":"first.html"}';
        await assert.rejects(load(), {code:'site_editor_theme_invalid'});
    });

    it('escapes optional article metadata and limits its size',async()=>{
        const {doc,load}=setup();
        doc.pages[0].article={date:'2026',summary:'<summary>',tags:['A & B']};
        const html=renderEditorPages(doc,'Site',{2:'png',9:'jpeg'},(await load()).shells);
        assert.match(html['section-art.html'], /<small>2026<\/small><p>&lt;summary&gt;<\/p>.*<span>A &amp; B<\/span>/);
        doc.pages[0].article.tags.push(' ');
        assert.throws(()=>validateEditorDocument(doc));
    });

    it('rejects unknown fields, invalid cover references and changed owner or CID',async()=>{
        for (const change of [{coverContentId:0},{coverContentId:'1'},{extra:1}]) {
            const {doc} = setup();
            Object.assign(doc.pages[0],change);
            assert.throws(()=>validateEditorDocument(doc),/invalid_editor_document/);
        }
        for(const change of [{storageId:'changed'},{userId:2},{isPrivate:true},{isDeleted:true},{mimeType:'image/png'}]) {
            const {load,source}=setup();
            Object.assign(source,change);
            await assert.rejects(load());
        }
    });

    it('accepts known draft links but refuses to publish a dangling link', async()=>{
        const {doc,files,load} = setup();
        doc.sections.push({title:'Empty',slug:'empty'});
        files['index.html']='<a href="section-empty.html">Empty</a>';
        await load(true);
        await assert.rejects(load());
    });

    it('rejects invalid fragments and unlisted resources before publication',async()=>{
        for(const change of [
            {'section.html':'<h1>missing cards</h1>'},
            {'index.html':'<geesome-slot name="posts"></geesome-slot>'},
            {'index.html':'<a href="hidden.html">private</a>'},
            {'index.html':'<img src="absent.png" alt="">'},
            {'index.html':'<h1>{{other}}</h1>'},
            {'index.html':'<script></script>'},
            {'style.css':'@import "theme.css";'},
            {'style.css':'body{background:url(missing.png)}'},
            {'other.js':'file'}, {'style.css':'x'.repeat(131073)}
        ]) {
            const {load,files}=setup();
            Object.assign(files,change);
            await assert.rejects(load());
        }
    });
});
