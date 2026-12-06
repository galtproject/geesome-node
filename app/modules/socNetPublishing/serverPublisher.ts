import {createMemoryReceiptJournal} from './receiptJournal.js';
import {createServerProviders} from './providers/index.js';
import {assertContentPolicy} from './contentPolicy.js';

export function createServerPublisher(app, module, options: any = {}) {
	const native = options.native;
	const providers = options.providers || createServerProviders({fetch: options.fetch});
	const journal = options.receiptJournal || createMemoryReceiptJournal();
	let pending = null;
	let running = false;
	let nativeFirst = true;
	async function report() {
		await journal.put(pending);
		try {
			if (pending.result.status === 'defer') {
				await module.deferServerJob(pending.userId, pending.id, pending.result);
			} else {
				await module.reportResult(pending.userId, pending.id, pending.result, 'server');
			}
		} catch (error) {
			if (![404, 409].includes(error.status)) {
				throw error;
			}
			await journal.conflict(pending);
			console.error('Unavailable or conflicting publication result quarantined; provider was not called again.');
			pending = null;
			return;
		}
		await journal.remove(pending);
		pending = null;
	}
	return {
		async process(options: any = {}) {
			if (running) {
				return {processed: 0};
			}
			running = true;
			let processed = 0;
			try {
				if (pending) {
					await report();
				}
				await journal.prepare?.();
				for (const receipt of await journal.list()) {
					pending = receipt;
					await report();
				}
				if ((await journal.list()).length) {
					return {processed: 0};
				}
				const limit = Math.max(1, Math.min(20, Number(options.limit) || 3));
				for (let index = 0; index < limit; index++) {
					if (nativeFirst && await native?.processNext()) {
						nativeFirst = false;
						processed++;
						continue;
					}
					const claimed = await module.claimServerJob();
					if (!claimed) {
						if (await native?.processNext()) {
							nativeFirst = false;
							processed++;
							continue;
						}
						break;
					}
					nativeFirst = true;
					const {job, account} = claimed;
					let result;
					try {
						try {
							assertContentPolicy(job.contentType, job.contentPolicy);
						} catch (error) {
							throw Object.assign(error, {ambiguous: false});
						}
						const published = await providers.publish(job.network, account, {...job.payload, target: job.target, contentType: job.contentType},
							(attachment, maxBytes) => loadOwnedMedia(app, job.userId, attachment, maxBytes));
						if (!published?.remoteId) {
							throw Object.assign(new Error(), {ambiguous: true});
						}
						result = {status: 'posted', remoteId: String(published.remoteId), remoteUrl: published.remoteUrl || ''};
					} catch (error) {
						if (error.httpStatus === 429 && error.ambiguous === false && module.deferServerJob) {
							result = {status: 'defer', retryAfterMs: error.retryAfterMs || 60000};
						} else {
							result = {status: error.ambiguous === false ? 'failed' : 'needs_review', error: error.ambiguous === false
								? 'Server publication validation or provider request was rejected.' : error.publicationReason === 'deviantart_receipt_url_invalid'
									? 'DeviantArt returned a publication receipt, but its URL was not accepted. Check the published work before confirming; do not resend.'
									: 'Server publication outcome is unknown. Check the provider before retrying.'};
						}
					}
					pending = {userId: job.userId, id: job.id, result: {...result, claimToken: job.claimToken}};
					await report();
					processed++;
				}
				return {processed};
			} finally {
				running = false;
			}
		}
	};
}

export async function loadOwnedMedia(app, userId, attachment, maxBytes) {
	if (!attachment || !/^[A-Za-z0-9]{1,256}$/.test(attachment.storageId || '') || !['image/jpeg', 'image/png'].includes(attachment.mimeType)) {
		throw Object.assign(new Error('Server media reference is invalid'), {ambiguous: false});
	}
	const content = await app.ms.database.getContentByStorageAndUserId(attachment.storageId, userId);
	if (!content || Number(content.userId) !== Number(userId) || content.isDeleted || content.isRemote || content.isEncrypted || content.mimeType !== attachment.mimeType ||
		!Number.isSafeInteger(Number(content.size)) || Number(content.size) < 1 || Number(content.size) > maxBytes) {
		throw Object.assign(new Error('Server media is unavailable'), {ambiguous: false});
	}
	const chunks = [];
	let size = 0;
	const stream = await app.ms.storage.getFileStream(content.storageId);
	try {
		for await (const chunk of stream) {
			const bytes = Buffer.from(chunk);
			size += bytes.length;
			if (size > maxBytes) {
				throw new Error('Server media exceeds byte limit');
			}
			chunks.push(bytes);
		}
	} finally {
		stream.destroy?.();
	}
	if (size !== Number(content.size)) {
		throw Object.assign(new Error('Server media size mismatch'), {ambiguous: false});
	}
	return {bytes: Buffer.concat(chunks), mimeType: content.mimeType};
}
