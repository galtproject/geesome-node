import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {membershipRenderData} from '../app/modules/staticSiteGenerator/membershipRenderData.js';
import siteRenderer from '../app/modules/staticSiteGenerator/site/index.js';
import {buildBrowserClient} from '../app/modules/staticSiteGenerator/site/browserBundle.js';

const origin = 'https://creator.example.test';
const brand = {bodyEndHtml: '</script><script async src="/analytics.js"></script>'
    + '<script>window.analyticsQueue = ["ready"]</script><span data-tag-marker>Widget</span>'};
async function render(canonicalPath: string, full = false) {
    const {renderPage} = await siteRenderer.prepareRender(membershipRenderData({
        title: 'Example Creator', domain: new URL(origin).host, canonicalPath, brand
    }, [], full));
    return renderPage('/', []);
}
const [publicPage, accountPage, fullPage, bundle] = await Promise.all([
    render('/'), render('/account/'), render('/', true), buildBrowserClient()
]);
assert(!accountPage.includes('site-body-end'));
assert(!fullPage.includes('site-body-end'));
assert(!publicPage.includes('<script async src="/analytics.js">'));

const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    let analyticsRequests = 0;
    await page.route('**/*', async route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/public/client.js')) {
            return route.fulfill({contentType: 'application/javascript', body: bundle});
        }
        if (path === '/analytics.js') {
            analyticsRequests++;
            return route.fulfill({contentType: 'application/javascript',
                body: 'document.body.dataset.analytics = window.analyticsQueue?.[0]'});
        }
        if (route.request().isNavigationRequest()) {
            return route.fulfill({contentType: 'text/html', body: path === '/account/' ? accountPage : publicPage});
        }
        return route.fulfill({status: 404});
    });

    for (const url of ['https://gateway.example.test/', origin + '/ipfs/example/', origin + '/account/']) {
        await page.goto(url);
        await page.waitForFunction(() => Boolean(document.querySelector('#app')?.['__vue_app__']));
        assert.equal(await page.locator('[data-tag-marker]').count(), 0, url);
        assert.equal(analyticsRequests, 0, url);
    }
    await page.goto(origin + '/?utm_source=example');
    await page.waitForSelector('[data-analytics="ready"]');
    assert.equal(await page.locator('body > [data-tag-marker]').textContent(), 'Widget');
    assert.equal(analyticsRequests, 1);
    console.log('Creator body-end HTML runs only on the bound public page');
} finally {
    await browser.close();
}
