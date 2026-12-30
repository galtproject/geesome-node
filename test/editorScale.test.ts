import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {emitEditorPages, renderEditorPages, validateEditorDocument, type EditorDocument} from '../app/modules/staticSiteGenerator/editorPages.js';
import {directoryPages, htmlBudget, managedRoute, readRoutes} from '../app/modules/staticSiteGenerator/editorRoutes.js';
import {maxHtmlBytes, maxPages} from '../app/modules/staticSiteGenerator/editorLimits.js';

function document(size: number): EditorDocument {
    return {sections: [], pages: Array.from({length: size}, (_, i) => ({
        slug: 'item-' + i, title: 'Item ' + i, include: true, section: '', blocks: [], gallery: []
    }))};
}

describe('large editor publications', () => {
    it('streams 10,000 pages and 100 bounded lists with the same paths and bytes as batch rendering', async function () {
        this.timeout(15000);
        const doc = document(maxPages);
        const routes = readRoutes(Buffer.from('{"/deep/Final page":"item-9999.html","/copy":"item-9999.html"}'));
        const hash = () => createHash('sha256');
        const actual = hash();
        let count = 0;
        await emitEditorPages(doc, 'Site', {}, undefined, undefined, routes, async (path, html) => {
            actual.update(path).update(html);
            count++;
            if (path === 'index.html') {
                assert.match(html, /<div class="pagination" role="navigation"/);
                assert.match(html, /rel="next" href="index--2\/"/);
                assert.match(html, /href="index--100\/">Last/);
                assert.doesNotMatch(html, /item-100\//);
            }
            if (path === 'index--100/index.html') {
                assert.match(html, /href="\.\.\/deep\/Final%20page\/">Item 9999/);
                assert.match(html, /rel="prev" href="\.\.\/index--99\/"/);
                assert.match(html, /href="\.\.\/">First/);
                assert.doesNotMatch(html, /rel="next"/);
            }
        });
        assert.equal(count, 10101);
        const expected = hash();
        const files = directoryPages(renderEditorPages(doc, 'Site', {}), routes);
        for (const [path, html] of Object.entries(files)) {
            expected.update(path).update(html);
        }
        assert.equal(actual.digest('hex'), expected.digest('hex'));
        doc.pages.push({...doc.pages[0], slug: 'extra', include: false});
        assert.throws(() => validateEditorDocument(doc), /invalid_editor_document/);
    });

    it('preserves long section aliases and keeps continuation paths within the gateway limit', async () => {
        const doc = document(101);
        const slug = 'a'.repeat(80);
        doc.sections.push({slug, title: 'Long'});
        for (const page of doc.pages) {
            page.section = slug;
        }
        const routes = readRoutes(Buffer.from(JSON.stringify({'/long': 'section-' + slug + '.html'})));
        let next: string;
        let reached = false;
        await emitEditorPages(doc, 'Site', {}, undefined, undefined, routes, async (path, html) => {
            if (path === 'long/index.html') {
                next = /rel="next" href="\.\.\/(.+)"/.exec(html)[1];
                assert.equal(managedRoute('/' + next)?.kind, 'page');
            }
            if (path === next + 'index.html') {
                reached = true;
                assert(html.includes('rel="prev" href="../long/"'));
                assert(html.includes('href="../item-100/"'));
            }
        });
        assert.ok(reached);
    });

    it('preflights collisions and awaits a failed write before rendering later pages', async () => {
        const doc = document(101);
        doc.pages[1].gallery.push({contentId: 7, alt: ''});
        const emit = async () => {
            await Promise.resolve();
            throw Error('write_failed');
        };
        const collision = readRoutes(Buffer.from('{"/index--2":"item-0.html"}'));
        await assert.rejects(emitEditorPages(doc, 'Site', {}, undefined, undefined, collision, emit), /duplicate_site_route/);
        await assert.rejects(emitEditorPages(doc, 'Site', {}, undefined, undefined, undefined, emit), /write_failed/);
    });

    it('applies independent root and cumulative byte limits including UTF-8 expansion', () => {
        const mb = 'é'.repeat(512 * 1024);
        const check = htmlBudget();
        check('index.html', mb);
        for (let i = 1; i < maxHtmlBytes / 1024 / 1024; i++) {
            check(i + '/index.html', mb);
        }
        assert.throws(() => check('extra.html', 'x'), /site_editor_too_large/);
        assert.throws(() => htmlBudget()('index.html', mb + 'x'), /site_editor_too_large/);
    });

    it('accepts only exact generated asset paths alongside legacy theme files', () => {
        const digest = 'ab'.repeat(32);
        for (const path of ['/style.css', '/style.' + digest + '.css', '/body.woff2', '/font.' + digest + '.woff2', '/font.' + digest + '.ttf']) {
            assert.equal(managedRoute(path)?.path, path);
        }
        for (const path of ['/style.' + digest + 'a.css','/style.' + digest + '.woff2','/font.' + digest + '.css',
            '/font.' + digest.toUpperCase() + '.ttf','/folder/style.' + digest + '.css','/style%2e' + digest + '.css']) {
            assert.equal(managedRoute(path), undefined);
        }
    });
});
