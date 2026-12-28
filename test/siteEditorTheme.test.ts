import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {editorImageIds, renderEditorPages, validateEditorDocument, type EditorDocument} from '../app/modules/staticSiteGenerator/editorPages.js';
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
    return {doc,files,source,load:(draft = false)=>loadEditorTheme(app as any,1,doc,draft)};
}

describe('managed page themes', () => {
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
