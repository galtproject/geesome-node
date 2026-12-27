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
