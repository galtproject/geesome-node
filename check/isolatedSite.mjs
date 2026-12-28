import http from 'node:http';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const marker = 'sandbox allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox';
const shared = process.argv.includes('--sites');
const host = 'isolated.test';

if (process.argv[2] === 'fixture') {
    const locked = new Set();
    http.createServer((req, res) => {
        const prefix = shared && req.url.startsWith('/ipns/k51second/') ? '/ipns/k51second/' : '/ipns/k51fixture/';
        const path = req.url.slice(prefix.length);
        const headers = req.headers;
        if (!req.url.startsWith(prefix) || req.url.includes('?') || headers.host !== 'localhost'
            || headers.cookie || headers.authorization || headers['proxy-authorization'] || headers['x-forwarded-host']) {
            res.writeHead(400).end();
            return;
        }
        res.setHeader('Set-Cookie', 'secret=value');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('WWW-Authenticate', 'Basic');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.setHeader('Cache-Control', path === 'immutable/' ? 'public, immutable' : 'no-cache');
        if (path !== 'unmarked/') {
            res.setHeader('Content-Security-Policy', path === 'changed/' ? marker + ' allow-forms' : marker);
        }
        if (locked.has(req.url)) {
            res.writeHead(423).end();
            return;
        }
        if (path === 'locked/' || path === 'robots.txt') {
            locked.add(req.url);
        }
        const type = path.endsWith('.woff2') ? 'font/woff2' : path.endsWith('.ttf') ? 'font/ttf'
            : path.endsWith('.css') ? 'text/css' : path.endsWith('.svg') || path === 'svg/' ? 'image/svg+xml'
            : path.endsWith('.png') ? 'image/png' : path === 'wrong/' ? 'text/htmlx' : 'text/html';
        res.setHeader('ETag', '"v1"');
        const cached = headers['if-none-match'] === '"v1"';
        if (!cached || path !== 'bare/') {
            res.setHeader('Content-Type', type);
        }
        if (cached) {
            res.writeHead(304).end();
        } else if (headers.range === 'bytes=1-2') {
            res.writeHead(206, {'Content-Range':'bytes 1-2/4'}).end('bc');
        } else if (path === 'identity/') {
            res.end(prefix);
        } else if (path === 'feed/style.css') {
            res.end('body{color:rgb(10,20,30)}');
        } else if (['bare/', 'feed/', 'CV/'].includes(path)) {
            const css = path === 'feed/' ? '<link rel="stylesheet" href="style.css">' : '';
            res.end('<!doctype html><meta name="viewport" content="width=device-width">' + css
                + '<a href="/CV/">CV</a> <a href="/bare/">Contact</a> <a href="/feed/">Feed</a>'
                + '<script>document.title="unexpected"</script>');
        } else if (path === 'redirect/') {
            res.writeHead(302, {Location:'https://example.invalid/'}).end();
        } else {
            res.writeHead(path === 'error/' ? 500 : 200).end(path || 'home');
        }
    }).listen(2052, shared ? '0.0.0.0' : '127.0.0.1');
} else {
    const {render} = await import('../bash/isolated-site.mjs');
    const root = {'/':'index.html'};
    for (const path of ['/api','/IpNs/site','/v1','/feed','/media','/content-data','/ipfs','/img/logo.svg',
        '/favicon.ico','/robots.txt','/sitemap.xml','/seo-1.jpg','/page/','/a//b','/a/../b','//host','/a%2fb',
        '/a?x','/a#x','/a$host','/a;','/a\\b','/a"','/a*','/a\n','/a%0d','/SITE_KEY','/a' + '('.repeat(500)]) {
        assert.throws(() => render({...root, [path]:'page.html'}, []), /Invalid|budget/, path);
    }
    for (const source of ['/api/x.png','/images/../a.jpg','/images/a%2Fb.jpg','/images/%252e.png',
        '/images/a.*.jpg','/images/".jpg','/img/a;return.jpg','/img/a\n.jpg','/img/$host.jpg','/img/a.js']) {
        assert.throws(() => render(root, [[source,'/a.png']]), /Invalid/, source);
    }
    for (const target of ['//host/a.png','https://host/a.png','/a.png?x','/a.png#x','/api/x','/img/a.png',
        '/media/0.png','/media/1.svg','/media/1.png\n','/a.png;','/$host.png','/a.js']) {
        assert.throws(() => render(root, [['/img/a.png',target]]), /Invalid/, target);
    }
    assert.throws(() => render(root, [['/img/a b.png','/a.png'],['/img/a%20b.png','/b.png']]), /conflicting/);
    assert.throws(() => render(root, Array(4097)), /limits/);
    const port = Number(process.argv[2]);
    const [, , , routesFile, mediaFile] = process.argv;
    const shell = readFileSync(new URL('../app/modules/staticSiteGenerator/editorShell.ts', import.meta.url), 'utf8');
    const viewer = shell.split('const viewer = `')[1].split('`;')[0];
    const hash = createHash('sha256').update(viewer).digest('base64');
    const conditional = {'If-None-Match':'"v1"'};
    const range = {Range:'bytes=1-2'};
    async function check(path, status, mode = 'strict', headers = {}, method = 'GET', location) {
        const response = await new Promise((resolve, reject) => {
            http.request({host:'127.0.0.1', port, path, method, headers:{Host:host, ...headers}}, resolve)
                .on('error', reject).end();
        });
        let body = '';
        for await (const chunk of response) {
            body += chunk;
        }
        const h = response.headers;
        const csp = h['content-security-policy'];
        assert.equal(response.statusCode, status, path + ' ' + body);
        for (const name of ['set-cookie','www-authenticate','access-control-allow-credentials']) {
            assert.equal(h[name], undefined, name);
        }
        assert.equal(h['access-control-allow-origin'], mode === 'font' ? '*' : undefined, path);
        assert.equal(h.location, location, path);
        assert.equal(h['cache-control'], 'private, no-cache');
        if (mode === 'keep') {
            assert.equal(csp, undefined, path);
        } else {
            assert(!csp.includes('unsafe-inline'));
            assert.match(csp, /^sandbox/, path);
            assert.equal(csp.includes('allow-same-origin'), !shared && mode === 'page', path + ' ' + csp);
            assert.equal(csp.includes('allow-scripts'), mode === 'page', path);
            for (const directive of ['worker-src','frame-ancestors','object-src','form-action','base-uri']) {
                assert(csp.includes(directive + " 'none'"));
            }
            if (mode === 'page') {
                assert(csp.includes("script-src 'sha256-" + hash + "';"));
            }
        }
        if (status === 304 || method === 'HEAD') {
            assert.equal(body, '');
        }
        return {body,h};
    }
    const home = await check('/?target=other',200,'page',{Cookie:'x=y', Authorization:'test',
        'Proxy-Authorization':'test','X-Forwarded-Host':'other.test', Host:host + ':' + port});
    assert.equal(home.body, 'home');
    assert.equal(home.h['x-robots-tag'],'noindex, nofollow');
    assert.equal(home.h.etag,'"v1"');
    if (shared) {
        const second = {Host:'second.test'};
        assert.equal((await check('/identity/',200,'page')).body, '/ipns/k51fixture/');
        assert.equal((await check('/identity/',200,'page',second)).body, '/ipns/k51second/');
        await check('/img/logo.svg?x',308,'strict',second,'GET','/second.png?x');
        await check('/locked',404,'strict',second);
        await check('/only-second',404);
        await check('/only-second',308,'strict',second,'GET','/only-second/');
        for (const font of ['/site.woff2?x','/site.ttf']) {
            await check(font,200,'font',{Origin:'null'});
            await check(font,304,'font',conditional);
        }
    }
    await check('/../',400);
    if (!routesFile) {
        await check('/favicon.ico',204);
        await check('/robots.txt',404);
        await check('/sitemap.xml',404);
        await check('/img/logo.svg',404);
        await check('/locked',404);
    } else {
        for (const path of ['/seo-1.jpg','/seo-92.jpg','/favicon.ico','/robots.txt','/sitemap.xml']) {
            const response = await check(path + '?x',200,'strict',{Cookie:'x',Authorization:'test'});
            assert.equal(response.body,path.slice(1));
            assert.equal(response.h['x-robots-tag'],'noindex, nofollow');
            await check(path,path === '/robots.txt' ? 423 : 304,'strict',conditional);
        }
    }
    if (routesFile && routesFile !== process.env.SITE_ROUTES) {
        for (const path of ['/images//_a.JPG','/images/_A.JPG','/Test-(A)x2','/tag/How%20to']) {
            await check(path,404);
        }
    }
    for (const path of ['/images/%2f_A.JPG','/images/../img/logo.svg','/img/logo.svg/../logo.svg']) {
        await check(path,404);
    }
    await check('/img/logo.svg%00',400);
    await check('/blog/',200,'page');
    await check('/macrocosm-%28bjd-project%29/',200,'page');
    await check('/macrocosm-(bjd-project)/',200,'page');
    await check('/CV/',200,'page',{},'HEAD');
    await check('/en/Contact/',200,'page');
    await check('/tag/How%20to/',200,'page');
    await check('/CV/',304,'keep',conditional);
    await check('/bare/',304,'keep',conditional);
    await check('/changed/',304,'strict',conditional);
    await check('/wrong/',304,'strict',conditional);
    await check('/logo.png',304,'strict',conditional);
    await check('/locked/',200,'page');
    await check('/locked/',423,'strict',conditional);
    const partial = await check('/media/90567.png',206,'strict',range);
    assert.equal(partial.body,'bc');
    assert.equal(partial.h['content-range'],'bytes 1-2/4');
    await check('/CV/',206,'strict',range);
    await check('/error/',500);
    await check('/redirect/',302);
    for (const path of ['feed/', 'feed/post/1/', 'foo.svg','svg/','wrong/','unmarked/','changed/','immutable/','style.css']) {
        await check('/' + path,200);
    }
    await check('/',421,'strict',{Host:'other.test'});
    await check('/',405,'strict',{},'POST');
    for (const path of ['api/', 'ipfs/other/', 'IPNS/other/', 'v1/', 'content-data/', 'CV/../', 'CV/%2e%2e/',
        '%2fapi/', 'CV%5c/', 'a//b/', '/api/', 'app.js', 'feed/../CV/','%252e%252e/']) {
        await check('/' + path,404);
    }
    if (routesFile) {
        const routes = Object.keys(JSON.parse(readFileSync(routesFile, 'utf8')));
        const media = JSON.parse(readFileSync(mediaFile, 'utf8'));
        const query = '?a=%20%2B+&a=b?x=1';
        function spellings(path) {
            const raw = decodeURIComponent(path).replaceAll(' ', '%20');
            return new Set([raw, raw.replaceAll('(', '%28').replaceAll(')', '%29')]);
        }
        for (const route of routes) {
            if (route === '/') {
                continue;
            }
            for (const path of spellings(route)) {
                await check(path + query,308,'strict',{},'GET',path + '/' + query);
                await check(path,308,'strict',{},'HEAD',path + '/');
                if (path === '/locked') {
                    await check(path + '/',423,'strict',conditional);
                } else {
                    await check(path + '/',200,'page');
                }
            }
        }
        for (const [source, target] of media) {
            for (const path of spellings(source)) {
                await check(path + query,308,'strict',{},'GET',target + query);
                await check(path,308,'strict',{},'HEAD',target);
                await check(target,200);
            }
        }
        for (const path of [routes.find(path => path !== '/'), media[0]?.[0]].filter(Boolean)) {
            const [encoded] = spellings(path);
            await check(encoded,421,'strict',{Host:'other.test'});
            await check(encoded,405,'strict',{},'POST');
        }
        console.log(routes.length + ' directory routes and ' + media.length + ' media pairs passed');
    }
    if (process.env.SITE_CHROME) {
        const {chromium} = await import('playwright');
        const browser = await chromium.launch({channel:'chrome', args:['--no-proxy-server', '--host-resolver-rules=MAP isolated.test 127.0.0.1']});
        try {
            for (const width of [390, 1280]) {
                const page = await browser.newPage({viewport:{width,height:800}});
                const session = await page.context().newCDPSession(page);
                const statuses = [];
                session.on('Network.responseReceivedExtraInfo', event => statuses.push(event.statusCode));
                await session.send('Network.enable');
                const origin = 'http://' + host + ':' + port;
                await page.goto(origin + '/CV/');
                for (const label of ['Contact','CV','Contact','Feed']) {
                    await page.getByText(label,{exact:true}).click();
                    await page.waitForLoadState('load');
                    assert.equal(await page.title(), '');
                    assert.equal(await page.evaluate(() => self.origin), shared || label === 'Feed' ? 'null' : origin);
                }
                assert.equal(await page.locator('body').evaluate(body => getComputedStyle(body).color), 'rgb(10, 20, 30)');
                assert(statuses.filter(status => status === 304).length >= 2, JSON.stringify(statuses));
                console.log('Chrome', width, statuses);
                await page.close();
            }
        } finally {
            await browser.close();
        }
    }
    console.log('Isolated site policy, viewer hash, headers, access, revalidation, range and routing passed');
}
