import assert from 'node:assert/strict';
import {mkdtemp, readdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createServerPublisher} from '../app/modules/socNetPublishing/serverPublisher.js';
import {createFileReceiptJournal} from '../app/modules/socNetPublishing/receiptJournal.js';
import {createTransport} from '../app/modules/socNetPublishing/providers/common.js';

const job = {id: 42, userId: 1, claimToken: 'original-claim', network: 'deviantart', contentType: 'sfw', contentPolicy: 'sfw', payload: {}};
const posted = {remoteId: 'confirmed-provider-id', remoteUrl: 'https://www.deviantart.com/fixture/art/Study-123'};

describe('server publication recovery', () => {
	let directory;
	beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), 'publication-recovery-')); });
	afterEach(async () => { await rm(directory, {recursive: true, force: true}); });
	it('replays a durable confirmed receipt after database outage and process restart without invoking a provider', async () => {
		let claimed = false;
		let sends = 0;
		const module = {claimServerJob: async () => {
			if (claimed) {
				return null;
			}
			claimed = true;
			return {job, account: {}};
		}, reportResult: async () => { throw new Error('Database unavailable'); }};
		const first = createServerPublisher({}, module, {receiptJournal: createFileReceiptJournal(directory), providers: {publish: async () => { sends++; return posted; }}});
		await assert.rejects(first.process(), /Database unavailable/);
		const files = await readdir(directory);
		assert.equal(files.length, 1);
		assert.equal((await stat(path.join(directory, files[0]))).mode & 0o777, 0o600);
		const persisted = JSON.parse(await readFile(path.join(directory, files[0]), 'utf8'));
		assert.equal(persisted.result.remoteId, posted.remoteId);
		const reports = [];
		const restarted = createServerPublisher({}, {...module, reportResult: async (...args) => { reports.push(args); }}, {
			receiptJournal: createFileReceiptJournal(directory), providers: {publish: async () => { throw new Error('Never resend'); }}
		});
		await restarted.process();
		assert.equal(sends, 1);
		assert.deepEqual(reports, [[1, 42, {...posted, status: 'posted', claimToken: job.claimToken}, 'server']]);
		assert.deepEqual(await readdir(directory), []);
	});
	it('quarantines permanent result conflicts and continues to the next job', async () => {
		let count = 0;
		let sends = 0;
		const reports = [];
		const publisher = createServerPublisher({}, {claimServerJob: async () => count < 2 ? {job: {...job, id: ++count}, account: {}} : null,
			reportResult: async (_user, id) => {
				reports.push(id);
				if (id === 1) {
					throw Object.assign(new Error('terminal conflict'), {status: 409});
				}
			}}, {receiptJournal: createFileReceiptJournal(directory), providers: {publish: async () => { sends++; return posted; }}});
		await publisher.process();
		await publisher.process();
		assert.equal(sends, 2);
		assert.deepEqual(reports, [1, 2]);
		assert.equal((await readdir(path.join(directory, 'conflicts'))).length, 1);
	});
	it('quarantines receipts for jobs deleted while their report was pending', async () => {
		const journal = createFileReceiptJournal(directory);
		await journal.put({userId: 1, id: 42, result: {...posted, status: 'posted', claimToken: job.claimToken}});
		let claims = 0;
		await createServerPublisher({}, {reportResult: async () => { throw Object.assign(new Error('Job deleted'), {status: 404}); }, claimServerJob: async () => { claims++; return null; }}, {receiptJournal: journal}).process();
		assert.equal(claims, 1);
		assert.deepEqual(await journal.list(), []);
		assert.equal((await readdir(path.join(directory, 'conflicts'))).length, 1);
	});
	it('does not claim or send further jobs when its receipt cannot be persisted', async () => {
		let claims = 0;
		let sends = 0;
		const publisher = createServerPublisher({}, {claimServerJob: async () => { claims++; return {job, account: {}}; }, reportResult: async () => { throw new Error('No acknowledgement expected'); }}, {
			receiptJournal: {list: async () => [], put: async () => { throw new Error('Disk unavailable'); }},
			providers: {publish: async () => { sends++; return posted; }}
		});
		await assert.rejects(publisher.process(), /Disk unavailable/);
		await assert.rejects(publisher.process(), /Disk unavailable/);
		assert.equal(claims, 1);
		assert.equal(sends, 1);
	});
	it('fails before claiming if the private journal directory cannot be prepared', async () => {
		let claims = 0;
		const publisher = createServerPublisher({}, {claimServerJob: async () => { claims++; }}, {
			receiptJournal: {prepare: async () => { throw new Error('Unwritable volume'); }}
		});
		await assert.rejects(publisher.process(), /Unwritable volume/);
		assert.equal(claims, 0);
	});
	it('preserves corrupt receipts for manual inspection without poisoning the queue', async () => {
		await writeFile(path.join(directory, '1-42-original-claim.json'), '{broken');
		const journal = createFileReceiptJournal(directory);
		assert.deepEqual(await journal.list(), []);
		assert.equal((await readdir(path.join(directory, 'invalid'))).length, 1);
	});
	it('defers an explicit HTTP429 and replays only the deferral after database failure', async () => {
		let claimed = false;
		let sends = 0;
		const module = {claimServerJob: async () => {
			if (claimed) {
				return null;
			}
			claimed = true;
			return {job, account: {}};
		}, deferServerJob: async () => { throw new Error('Database unavailable'); }};
		const publisher = createServerPublisher({}, module, {receiptJournal: createFileReceiptJournal(directory), providers: {publish: async () => {
			sends++;
			throw Object.assign(new Error('rate limit'), {ambiguous: false, httpStatus: 429, retryAfterMs: 120000});
		}}});
		await assert.rejects(publisher.process());
		const deferred = [];
		await createServerPublisher({}, {...module, deferServerJob: async (...args) => { deferred.push(args); }}, {receiptJournal: createFileReceiptJournal(directory)}).process();
		assert.equal(sends, 1);
		assert.deepEqual(deferred, [[1, 42, {status: 'defer', retryAfterMs: 120000, claimToken: job.claimToken}]]);
	});
	it('keeps rate limits distinct from ambiguous publish failures and parses provider Retry-After', async () => {
		for (const header of ['120', new Date(Date.now() + 120000).toUTCString(), 'invalid']) {
			const transport = createTransport(async () => new Response('{}', {status: 429, headers: {'retry-after': header}}));
			await assert.rejects(transport('https://provider.example', {}, true), (error: any) => error.ambiguous === false && error.httpStatus === 429 && error.retryAfterMs >= 60000);
		}
		const transport = createTransport(async () => new Response('{}', {status: 503}));
		await assert.rejects(transport('https://provider.example', {}, true), (error: any) => error.ambiguous === true && !error.retryAfterMs);
	});
});
