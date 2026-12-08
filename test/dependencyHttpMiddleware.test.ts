import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createServer, Server} from 'node:http';
import {once} from 'node:events';
import express from 'express';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import session from 'express-session';
import bearerToken from 'express-bearer-token';

const require = createRequire(import.meta.url);
const qs = createRequire(require.resolve('express'))('qs');
const onHeaders = createRequire(require.resolve('express-session'))('on-headers');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/dependencySessionCompatibility.json', import.meta.url), 'utf8'));

describe('dependency HTTP middleware compatibility', function () {
	this.timeout(15000);
	let servers: Server[] = [];
	afterEach(async () => {
		await Promise.all(servers.map(server => new Promise<void>(resolve => server.close(() => resolve()))));
		servers = [];
	});

	async function listen(handler) {
		const server = createServer(handler);
		servers.push(server);
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		return `http://127.0.0.1:${(server.address() as any).port}`;
	}

	it('bounds comma arrays even when bracket keys wrap the array', () => {
		assert.throws(() => qs.parse('a[]=1,2,3,4', {comma: true, arrayLimit: 3, throwOnLimitExceeded: true}), RangeError);
		assert.deepEqual(qs.parse('a[]=1,2,3', {comma: true, arrayLimit: 3, throwOnLimitExceeded: true}), {a: [['1', '2', '3']]});
	});

	it('serializes comma arrays with null entries and non-callable toString safely', () => {
		assert.equal(qs.stringify({a: [null, undefined, 'ok']}, {arrayFormat: 'comma', encodeValuesOnly: true}), 'a=,,ok');
		assert.equal(qs.stringify({a: [{toString: 0}]}, {arrayFormat: 'comma'}), 'a=%5Bobject%20Object%5D');
	});

	it('does not call an attacker-controlled non-function isBuffer', () => {
		assert.equal(qs.stringify({item: {constructor: {isBuffer: true}, value: 'safe'}}),
			'item%5Bconstructor%5D%5BisBuffer%5D=true&item%5Bvalue%5D=safe');
	});

	it('keeps prototype keys out of parsed input', () => {
		assert.deepEqual(qs.parse('safe=ok&__proto__[isAdmin]=1&constructor[prototype][isAdmin]=1'), {safe: 'ok'});
		assert.equal(({} as any).isAdmin, undefined);
	});

	function formApp() {
		const app = express();
		app.set('query parser', 'extended');
		app.use(bodyParser.urlencoded({extended: true, parameterLimit: 8, limit: '8kb'}));
		app.post('/echo', (req, res) => res.json({query: req.query, body: req.body}));
		app.use((error, req, res, next) => res.status(error.status || 500).json({error: error.type}));
		return app;
	}

	it('preserves actual Express nested query and form decoding, including malformed percent input', async () => {
		const base = await listen(formApp());
		const response = await fetch(`${base}/echo?filter[tags][]=a&filter[tags][]=b&bad=%E0%A4%A`, {
			method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
			body: 'user[name]=Alice&items[0][id]=1&items[1][id]=2&empty='
		});
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), {
			query: {filter: {tags: ['a', 'b']}, bad: '%E0%A4%A'},
			body: {user: {name: 'Alice'}, items: [{id: '1'}, {id: '2'}], empty: ''}
		});
	});

	it('keeps the URL-encoded body parameter limit enforced over HTTP', async () => {
		const base = await listen(formApp());
		const response = await fetch(`${base}/echo`, {
			method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'},
			body: Array.from({length: 9}, (_, index) => `p${index}=x`).join('&')
		});
		assert.equal(response.status, 413);
		assert.equal((await response.json()).error, 'parameters.too.many');
	});

	for (const name of ['cookie-parser', 'express-session', 'express-bearer-token']) {
		it(`preserves cookie parsing and rejects invalid header attributes through ${name}'s copy`, () => {
			const cookie = createRequire(require.resolve(name))('cookie');
			const value = 'Привет 🍄';
			const serialized = cookie.serialize('sid', value, {path: '/', httpOnly: true, secure: true, sameSite: 'lax'});
			assert.equal(cookie.parse(serialized).sid, value);
			assert.match(serialized, /HttpOnly; Secure; SameSite=Lax/);
			assert.throws(() => cookie.serialize('bad name', 'value'), TypeError);
			assert.throws(() => cookie.serialize('sid', 'value', {path: '/\r\nX-Injected: yes'}), TypeError);
			assert.throws(() => cookie.serialize('sid', 'value', {domain: 'example.test; evil=yes'}), TypeError);
		});
	}

	async function sessionApp() {
		const store = new session.MemoryStore();
		await new Promise<void>((resolve, reject) => store.set(fixture.id, fixture.session, error => error ? reject(error) : resolve()));
		const app = express();
		app.use(cookieParser(fixture.secret));
		app.use(session({name: fixture.name, secret: fixture.secret, store, resave: false, saveUninitialized: false,
			cookie: {path: '/', httpOnly: true, sameSite: 'lax', secure: false}}));
		app.get('/me', (req, res) => {
			const current = req.session as any;
			if (!current.userId) {
				return res.status(401).json({error: 'login_required'});
			}
			current.visits = (current.visits || 0) + 1;
			res.json({userId: current.userId, visits: current.visits, sessionId: req.sessionID,
				signedCookie: req.signedCookies[fixture.name]});
		});
		app.post('/login', (req, res, next) => req.session.regenerate(error => {
			if (error) {
				return next(error);
			}
			(req.session as any).userId = 7;
			res.json({sessionId: req.sessionID});
		}));
		app.post('/logout', (req, res, next) => req.session.destroy(error => {
			if (error) {
				return next(error);
			}
			res.clearCookie(fixture.name, {path: '/'}).end();
		}));
		return app;
	}

	it('restores a pre-upgrade signed session across requests and destroys it on logout', async () => {
		const base = await listen(await sessionApp());
		const headers = {Cookie: fixture.cookieHeader};
		for (const visits of [1, 2]) {
			const response = await fetch(`${base}/me`, {headers});
			assert.equal(response.status, 200);
			assert.deepEqual(await response.json(), {userId: 42, visits, sessionId: fixture.id, signedCookie: fixture.id});
		}
		assert.equal((await fetch(`${base}/logout`, {method: 'POST', headers})).status, 200);
		assert.equal((await fetch(`${base}/me`, {headers})).status, 401);
	});

	it('rejects a tampered signed cookie and rotates the old session id on login', async () => {
		const base = await listen(await sessionApp());
		assert.equal((await fetch(`${base}/me`, {headers: {Cookie: fixture.cookieHeader + 'tampered'}})).status, 401);
		const login = await fetch(`${base}/login`, {method: 'POST', headers: {Cookie: fixture.cookieHeader}});
		assert.equal(login.status, 200);
		assert.notEqual((await login.json()).sessionId, fixture.id);
		const cookie = login.headers.get('set-cookie');
		assert.match(cookie, /HttpOnly; SameSite=Lax/);
		assert.equal((await fetch(`${base}/me`, {headers: {Cookie: fixture.cookieHeader}})).status, 401);
		assert.equal((await (await fetch(`${base}/me`, {headers: {Cookie: cookie.split(';')[0]}})).json()).userId, 7);
	});

	it('keeps bearer header authentication, duplicate-source rejection and cookie-disabled defaults', async () => {
		const app = express();
		app.use(bearerToken());
		app.get('/token', (req: any, res) => res.status(req.token ? 200 : 401).json({token: req.token || null}));
		const base = await listen(app);
		assert.deepEqual(await (await fetch(`${base}/token`, {headers: {Authorization: 'Bearer fixture'}})).json(), {token: 'fixture'});
		assert.equal((await fetch(`${base}/token?access_token=other`, {headers: {Authorization: 'Bearer fixture'}})).status, 400);
		assert.equal((await fetch(`${base}/token`, {headers: {Cookie: 'access_token=fixture'}})).status, 401);
	});

	for (const shape of ['object', 'flat-array']) {
		it(`preserves ${shape} response headers and listener status changes`, async () => {
			const base = await listen((req, res) => {
				onHeaders(res, function () {
					this.statusCode = 202;
					this.setHeader('Cache-Control', 'no-store');
				});
				res.writeHead(201, shape === 'object' ? {'X-One': 'first', 'X-Two': 'second'} : ['X-One', 'first', 'X-Two', 'second']);
				res.end('ok');
			});
			const response = await fetch(base);
			assert.equal(response.status, 202);
			assert.equal(response.headers.get('x-one'), 'first');
			assert.equal(response.headers.get('x-two'), 'second');
			assert.equal(response.headers.get('cache-control'), 'no-store');
			assert.equal(await response.text(), 'ok');
		});
	}
});
