import assert from 'node:assert/strict';
import {createServerPublisher} from '../app/modules/socNetPublishing/serverPublisher.js';
import {parseRetryAfterMs} from '../app/modules/socNetPublishing/providers/retryAfter.js';
import {createTransport} from '../app/modules/socNetPublishing/providers/common.js';

const job = {id: 42, userId: 1, claimToken: 'original-claim', network: 'deviantart', contentType: 'sfw', contentPolicy: 'sfw', payload: {}};
const posted = {remoteId: 'confirmed-provider-id', remoteUrl: 'https://www.deviantart.com/fixture/art/Study-123'};

describe('server publication recovery', () => {
	it('retries only the pending report after a database outage in the same process', async () => {
		let claims = 0;
		let sends = 0;
		let unavailable = true;
		const reports = [];
		const publisher = createServerPublisher({}, {claimServerJob: async () => claims++ === 0 ? {job, account: {}} : null,
			reportResult: async (...args) => {
				reports.push(args);
				if (unavailable) {
					throw new Error('Database unavailable');
				}
			}}, {providers: {publish: async () => { sends++; return posted; }}});
		await assert.rejects(publisher.process(), /Database unavailable/);
		assert.equal(claims, 1);
		unavailable = false;
		await publisher.process();
		assert.equal(sends, 1);
		assert.equal(reports.length, 2);
		assert.deepEqual(reports[0], reports[1]);
		assert.equal(reports[1][2].claimToken, job.claimToken);
	});
	it('leaves the original processing claim for manual review after restart, never republishing', async () => {
		let status = 'queued';
		let sends = 0;
		let reports = 0;
		const module = {claimServerJob: async () => {
			if (status !== 'queued') {
				return null;
			}
			status = 'processing';
			return {job, account: {}};
		}, reportResult: async () => { reports++; throw new Error('Database unavailable'); }};
		await assert.rejects(createServerPublisher({}, module, {providers: {publish: async () => { sends++; return posted; }}}).process());
		await createServerPublisher({}, module, {providers: {publish: async () => { throw new Error('Never resend'); }}}).process();
		assert.equal(status, 'processing');
		assert.equal(sends, 1);
		assert.equal(reports, 1);
	});
	it('continues past permanent report conflicts or deleted jobs without repeating a provider send', async () => {
		for (const status of [409, 404]) {
			let count = 0;
			let sends = 0;
			const reports = [];
			const publisher = createServerPublisher({}, {claimServerJob: async () => count < 2 ? {job: {...job, id: ++count}, account: {}} : null,
				reportResult: async (_user, id) => {
					reports.push(id);
					if (id === 1) {
						throw Object.assign(new Error('Unresolvable report'), {status});
					}
				}}, {providers: {publish: async () => { sends++; return posted; }}});
			await publisher.process();
			await publisher.process();
			assert.equal(sends, 2);
			assert.deepEqual(reports, [1, 2]);
		}
	});
	it('retries only a pending HTTP429 deferral after a database failure', async () => {
		let claimed = false;
		let sends = 0;
		let unavailable = true;
		const deferred = [];
		const publisher = createServerPublisher({}, {claimServerJob: async () => {
			if (claimed) {
				return null;
			}
			claimed = true;
			return {job, account: {}};
		}, deferServerJob: async (...args) => {
			deferred.push(args);
			if (unavailable) {
				throw new Error('Database unavailable');
			}
		}}, {providers: {publish: async () => {
			sends++;
			throw Object.assign(new Error('rate limit'), {ambiguous: false, httpStatus: 429, retryAfterMs: 120000});
		}}});
		await assert.rejects(publisher.process());
		unavailable = false;
		await publisher.process();
		assert.equal(sends, 1);
		assert.deepEqual(deferred[0], deferred[1]);
		assert.deepEqual(deferred[1], [1, 42, {status: 'defer', retryAfterMs: 120000, claimToken: job.claimToken}]);
	});
	it('parses Retry-After deterministically with fallback and lower/upper delay bounds', () => {
		const now = Date.UTC(2026, 11, 6, 12);
		assert.equal(parseRetryAfterMs('120', now), 120000);
		assert.equal(parseRetryAfterMs('0.25', now), 1000);
		assert.equal(parseRetryAfterMs(new Date(now + 120000).toUTCString(), now), 120000);
		assert.equal(parseRetryAfterMs('999999999', now), 7 * 86400000);
		for (const value of [null, '', 'invalid', '0', new Date(now - 1000).toUTCString()]) {
			assert.equal(parseRetryAfterMs(value, now), 60000);
		}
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
