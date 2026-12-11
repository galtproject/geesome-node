import assert from 'node:assert/strict';
import {chromium, expect} from '@playwright/test';
import renderer from '../app/modules/staticSiteGenerator/site/index.js';
import {buildBrowserClient} from '../app/modules/staticSiteGenerator/site/browserBundle.js';

const blog = 'http://blog.localhost/blog/';
const description = '<p>First paragraph with <strong>emphasis</strong>.</p><p>Second paragraph.</p>';
const body = description + '<ul><li>Full article detail.</li></ul>';
const post = {id: 1, date: Date.UTC(2026, 0, 1), itemTitle: 'Rich text post', itemDescription: description,
    contents: [{type: 'text', view: 'contents', text: body}]};
const options = {site: {title: 'Blog fixture'}};
const [listing, article, client] = await Promise.all([
    renderer.prepareRender({options, blogRoot: './', relativeRoot: './', currentPosts: [post]}),
    renderer.prepareRender({options, blogRoot: '../../', relativeRoot: '../../', currentPost: post}),
    buildBrowserClient(),
]);
const pages = [
    {url: blog, html: await listing.renderPage('/', []), container: '.post-intro.description', paragraphs: 2, items: 0},
    {url: blog + 'post/1/', html: await article.renderPage('/post/1', []), container: '.post-page-content', paragraphs: 2, items: 1},
];
const browser = await chromium.launch();
try {
    for (const javaScriptEnabled of [false, true]) {
        const page = await browser.newPage({javaScriptEnabled});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => {
            if (message.type() === 'error') {
                errors.push(message.text());
            }
        });
        await page.route(blog + '**', route => {
            const fixture = pages.find(({url}) => url === route.request().url());
            if (fixture) {
                return route.fulfill({contentType: 'text/html', body: fixture.html});
            }
            if (route.request().url() === blog + 'public/client.js') {
                return route.fulfill({contentType: 'text/javascript', body: client});
            }
            return route.fulfill({contentType: 'text/css', body: listing.css});
        });
        for (const fixture of pages) {
            await page.goto(fixture.url);
            if (javaScriptEnabled) {
                await page.waitForFunction(() => Boolean(document.querySelector('#app')?.__vue_app__));
            }
            const content = page.locator(fixture.container);
            await expect(content.locator('p')).toHaveCount(fixture.paragraphs, {timeout: 2000});
            await expect(content.locator('strong')).toHaveText('emphasis');
            await expect(content.locator('li')).toHaveCount(fixture.items);
        }
        assert.deepEqual(errors, []);
        await page.close();
    }
    console.log('Static blog descriptions and article bodies survive browser parsing and Vue hydration.');
} finally {
    await browser.close();
}
