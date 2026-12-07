import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import axios from 'axios';

const require = createRequire(import.meta.url);
const legacyRequire = createRequire(require.resolve('@types/request/package.json'));

describe('dependency HTTP security compatibility', function () {
	this.timeout(10000);

	it('uploads multipart bytes and strips authorization on cross-host redirects', async () => {
		const destination = createServer(async (request, response) => {
			const chunks = [];
			for await (const chunk of request) {
				chunks.push(chunk);
			}
			response.setHeader('content-type', 'application/json');
			response.end(JSON.stringify({headers: request.headers, body: Buffer.concat(chunks).toString()}));
		});
		const source = createServer((request, response) => {
			response.writeHead(302, {location: `http://127.0.0.1:${(destination.address() as any).port}/upload`});
			response.end();
		});
		destination.listen(0);
		await once(destination, 'listening');
		source.listen(0);
		await once(source, 'listening');
		try {
			const result = await axios.get(`http://localhost:${(source.address() as any).port}/redirect`, {
				proxy: false, headers: {Authorization: 'Bearer fixture-secret', Cookie: 'session=fixture-secret'}
			});
			assert.equal(result.data.headers.authorization, undefined);
			assert.equal(result.data.headers.cookie, undefined);
			const form = new FormData();
			form.append('file', new Blob(['fixture-image-bytes'], {type: 'image/png'}), 'fixture.png');
			const uploaded = await axios.post(`http://127.0.0.1:${(destination.address() as any).port}/upload`, form, {proxy: false});
			assert.match(uploaded.data.headers['content-type'], /^multipart\/form-data; boundary=/);
			assert.match(uploaded.data.body, /fixture-image-bytes/);
			assert.match(uploaded.data.body, /filename="fixture.png"/);
		} finally {
			await Promise.all([new Promise<void>(resolve => source.close(() => resolve())), new Promise<void>(resolve => destination.close(() => resolve()))]);
		}
	});

	for (const [name, Form] of [['current', require('form-data')], ['legacy', legacyRequire('form-data')]] as const) {
		it(`escapes multipart field and filename header injection in ${name} form-data`, () => {
			const form = new Form();
			form.append('file\r\nX-Injected: yes', Buffer.from('fixture'), {filename: 'photo"\r\nX-Injected: yes.png'});
			const body = form.getBuffer().toString();
			assert.equal(body.includes('\r\nX-Injected: yes'), false);
			assert.match(body, /fixture/);
		});
	}
});
