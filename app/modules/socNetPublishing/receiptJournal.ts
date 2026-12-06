import {mkdir, open, readdir, rename, unlink} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes} from 'node:crypto';

function key(receipt) {
	if (!Number.isSafeInteger(receipt?.userId) || receipt.userId < 1 || !Number.isSafeInteger(receipt.id) || receipt.id < 1 ||
		typeof receipt.result?.claimToken !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(receipt.result.claimToken) ||
		!['posted', 'failed', 'needs_review', 'defer'].includes(receipt.result.status)) {
		throw new Error('Invalid publication receipt record');
	}
	for (const [field, limit] of [['remoteId', 500], ['remoteUrl', 2000], ['error', 500]] as const) {
		const value = receipt.result[field];
		if (value !== undefined && (typeof value !== 'string' || value.length > limit || /[\x00-\x1f\x7f]/.test(value))) {
			throw new Error('Invalid publication receipt field');
		}
	}
	if ((receipt.result.status === 'posted' && !receipt.result.remoteId) || (receipt.result.status === 'defer' && (!Number.isFinite(receipt.result.retryAfterMs) || receipt.result.retryAfterMs <= 0))) {
		throw new Error('Incomplete publication receipt');
	}
	return `${receipt.userId}-${receipt.id}-${receipt.result.claimToken}.json`;
}

export function createMemoryReceiptJournal() {
	const records = new Map();
	return {
		async put(receipt) { records.set(key(receipt), structuredClone(receipt)); },
		async list() { return [...records.values()].slice(0, 100); },
		async remove(receipt) { records.delete(key(receipt)); },
		async conflict(receipt) { records.delete(key(receipt)); }
	};
}

// Receipts contain claim tokens, never provider credentials. Keep this directory
// on the persistent private data volume, independent of database availability.
export function createFileReceiptJournal(directory: string) {
	async function syncDirectory(target = directory) {
		const handle = await open(target, 'r');
		try {
			await handle.sync();
		} finally {
			await handle.close();
		}
	}
	async function archive(name, category) {
		const destination = path.join(directory, category);
		await mkdir(destination, {recursive: true, mode: 0o700});
		try {
			await rename(path.join(directory, name), path.join(destination, name));
			await syncDirectory(destination);
			await syncDirectory();
		} catch (error) {
			if (error.code !== 'ENOENT') {
				throw error;
			}
		}
	}
	return {
		async prepare() {
			await mkdir(directory, {recursive: true, mode: 0o700});
			const probe = path.join(directory, `ready-${randomBytes(8).toString('hex')}.tmp`);
			const handle = await open(probe, 'wx', 0o600);
			try {
				await handle.sync();
			} finally {
				await handle.close();
			}
			await unlink(probe);
			await syncDirectory();
		},
		async put(receipt) {
			const name = key(receipt);
			const body = JSON.stringify(receipt);
			if (Buffer.byteLength(body) > 16384) {
				throw new Error('Publication receipt exceeds journal limit');
			}
			await mkdir(directory, {recursive: true, mode: 0o700});
			const temporary = path.join(directory, `${name}.${randomBytes(8).toString('hex')}.tmp`);
			const handle = await open(temporary, 'wx', 0o600);
			try {
				await handle.writeFile(body);
				await handle.sync();
			} finally {
				await handle.close();
			}
			await rename(temporary, path.join(directory, name));
			await syncDirectory();
		},
		async list() {
			let names;
			try {
				names = await readdir(directory);
			} catch (error) {
				if (error.code === 'ENOENT') {
					return [];
				}
				throw error;
			}
			const receipts = [];
			for (const name of names.filter(name => /^[0-9]+-[0-9]+-[A-Za-z0-9_-]+\.json$/.test(name)).sort().slice(0, 100)) {
				try {
					const handle = await open(path.join(directory, name), 'r');
					let body;
					try {
						if ((await handle.stat()).size > 16384) {
							throw new Error('Oversized receipt');
						}
						body = await handle.readFile('utf8');
					} finally {
						await handle.close();
					}
					const receipt = JSON.parse(body);
					if (key(receipt) !== name) {
						throw new Error('Receipt identity mismatch');
					}
					receipts.push(receipt);
				} catch (error) {
					if (error.code !== 'ENOENT') {
						if (error.code) {
							throw error;
						}
						await archive(name, 'invalid');
						console.error('Invalid publication receipt quarantined; inspect processing jobs manually.');
					}
				}
			}
			return receipts;
		},
		async remove(receipt) {
			try {
				await unlink(path.join(directory, key(receipt)));
				await syncDirectory();
			} catch (error) {
				if (error.code !== 'ENOENT') {
					throw error;
				}
			}
		},
		async conflict(receipt) { await archive(key(receipt), 'conflicts'); }
	};
}
