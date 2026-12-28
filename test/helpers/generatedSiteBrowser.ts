import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer, get} from 'node:http';
import {join} from 'node:path';
import {chromium, expect} from '@playwright/test';

export async function checkGeneratedGallery(backend: string, cid: string, archive: Buffer) {
    const browser = await chromium.launch({executablePath: process.env.CHROME_PATH});
    const output = process.env.GEESOME_TEST_OUTPUT || 'test/output';
    // Mirror the public /api prefix, forwarding response status, headers and bytes.
    const proxy = createServer((req, res) => {
        get(backend + req.url.replace(/^\/api\//, '/'), {headers: req.headers}, upstream => {
            res.writeHead(upstream.statusCode, upstream.headers);
            upstream.pipe(res);
        }).on('error', () => res.destroy());
    });
    try {
        await fs.mkdir(output, {recursive: true});
        await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
        const origin = 'http://127.0.0.1:' + proxy.address()['port'];
        const page = await browser.newPage({acceptDownloads: true});
        page.setDefaultTimeout(10000);
        const lookup = origin + '/api/v1/archive/' + cid;
        const errors = [];
        page.on('console', message => {
            if (message.type() === 'error') {
                errors.push(message.text());
            }
        });
        const requests = [];
        page.on('response', response => requests.push([response.url(), response.status()]));
        const response = await page.goto(origin + '/ipfs/' + cid + '/');
        const headers = response.headers();
        try {
            assert.equal(response.status(), 200);
            assert.equal(headers['content-security-policy'], 'sandbox allow-scripts allow-downloads');
            assert.equal(await page.evaluate(() => self.origin), 'null');
            const cards = page.getByTestId('gallery-card');
            await expect(cards).toHaveCount(2);
            for (const card of await cards.all()) {
                await expect(card).toHaveAttribute('style', /preview\//);
                await card.locator('img').evaluate((img: HTMLImageElement) => img.decode());
            }
            const link = page.getByTestId('site-archive-download');
            await link.waitFor();
            assert.ok(requests.some(([url, code]) => url === lookup && code === 200));
            await page.screenshot({path: join(output, 'gallery.png')});
            await cards.first().click();
            const image = page.locator('.image-modal img');
            await expect(image).toHaveAttribute('src', /content\//);
            assert.equal(await image.evaluate(async (img: HTMLImageElement) => {
                await img.decode();
                return img.naturalWidth;
            }), 1200);
            await page.screenshot({path: join(output, 'original.png')});
            await page.getByRole('button', {name: 'Close image'}).click();
            const download = page.waitForEvent('download');
            await link.click();
            assert.ok((await fs.readFile(await (await download).path())).equals(archive));
            assert.deepEqual(errors, []);
        } finally {
            await fs.writeFile(join(output, 'gateway.json'), JSON.stringify({headers, requests, errors}, null, 2));
        }
    } finally {
        proxy.close();
        await browser.close();
    }
}
