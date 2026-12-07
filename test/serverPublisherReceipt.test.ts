import assert from 'node:assert/strict';
import {createServerPublisher} from '../app/modules/socNetPublishing/serverPublisher.js';

describe('server publication receipt diagnostics', () => {
	it('preserves ambiguous receipt failures with a safe explanation and original claim without resending', async () => {
		for (const reason of ['deviantart_receipt_url_invalid', 'private-provider-body']) {
			let claims = 0;
			let sends = 0;
			const reports = [];
			const publisher = createServerPublisher({}, {
				claimServerJob: async () => claims++ === 0 ? {job: {id: 42, userId: 1, claimToken: 'original', network: 'deviantart', contentType: 'nsfw', contentPolicy: 'nsfw', payload: {}}, account: {}} : null,
				reportResult: async (...args) => {reports.push(args);}
			}, {providers: {publish: async () => {
				sends++;
				throw Object.assign(new Error('private-provider-body'), {ambiguous: true, publicationReason: reason});
			}}});
			await publisher.process();
			await publisher.process();
			assert.equal(sends, 1);
			assert.equal(reports.length, 1);
			const result = reports[0][2];
			assert.equal(result.status, 'needs_review');
			assert.equal(result.claimToken, 'original');
			assert(!result.error.includes('private-provider-body'));
			assert.equal(result.error.includes('receipt'), reason === 'deviantart_receipt_url_invalid');
		}
	});
});
