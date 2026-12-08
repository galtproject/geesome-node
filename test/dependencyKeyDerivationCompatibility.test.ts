import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {pbkdf2Sync as nativePbkdf2} from 'node:crypto';
import {promisify} from 'node:util';
import {spawnSync} from 'node:child_process';

const require = createRequire(import.meta.url);
const jsPbkdf2 = require('pbkdf2/lib/sync');
const asyncPbkdf2 = promisify(require('pbkdf2').pbkdf2);
const fixture = JSON.parse(readFileSync(new URL('./fixtures/dependencyKeyDerivationCompatibility.json', import.meta.url), 'utf8'));

describe('dependency key derivation and BN compatibility', function () {
	this.timeout(15000);

	for (const [index, vector] of fixture.pbkdf2.entries()) {
		it(`preserves pre-upgrade PBKDF2 vector ${index + 1} through native, async and pure-JS paths`, async () => {
			const args = [vector.password, vector.salt, vector.iterations, vector.keylen, vector.digest] as const;
			assert.equal(nativePbkdf2(...args).toString('hex'), vector.hex);
			assert.equal(jsPbkdf2(...args).toString('hex'), vector.hex);
			assert.equal((await asyncPbkdf2(...args)).toString('hex'), vector.hex);
		});
	}

	it('bounds HMAC key processing for long passwords in the pure-JS fallback', () => {
		const script = `
			const assert = require('node:assert/strict');
			const syncPath = ${JSON.stringify(require.resolve('pbkdf2/lib/sync'))};
			const hmacPath = require.resolve('create-hmac', {paths: [require('node:path').dirname(syncPath)]});
			const original = require(hmacPath);
			let keyBytes = 0;
			require.cache[hmacPath].exports = function (...args) {
				keyBytes += Buffer.byteLength(args[1]);
				return original.apply(this, args);
			};
			const password = Buffer.alloc(1024 * 1024, 120);
			const derived = require(syncPath)(password, 'public-long-password-fixture', 1000, 32, 'sha256');
			const expected = require('node:crypto').pbkdf2Sync(password, 'public-long-password-fixture', 1000, 32, 'sha256');
			assert.deepEqual(derived, expected);
			// Accept pre-hashing or HMAC caching; reject reprocessing the full key on every iteration.
			assert.ok(keyBytes <= password.length * 4, 'HMAC key processing scales with password size, not size times iterations');
			process.stdout.write(JSON.stringify({hex: derived.toString('hex'), keyBytes}));
		`;
		const result = spawnSync(process.execPath, ['-e', script], {encoding: 'utf8', timeout: 8000});
		assert.equal(result.error, undefined, result.error?.message);
		assert.equal(result.status, 0, result.stderr);
		assert.equal(JSON.parse(result.stdout).hex.length, 64);
	});

	const consumers = ['ethereumjs-util', '@ethersproject/bignumber', 'geesome-libs', 'ethjs-unit', 'number-to-bn'];
	for (const name of consumers) {
		it(`preserves pre-upgrade integer arithmetic and bytes through ${name}'s BN`, () => {
			const BN = createRequire(require.resolve(`${name}/package.json`))('bn.js');
			for (const row of fixture.arithmetic) {
				const a = new BN(row.a, 10), b = new BN(row.b, 10);
				assert.equal(a.add(b).toString(10), row.sum);
				assert.equal(a.mul(b).toString(10), row.product);
				assert.equal(a.div(b).toString(10), row.quotient);
				assert.equal(a.mod(b).toString(10), row.remainder);
				assert.equal(a.toString(16), row.hex);
				assert.equal(a.toArrayLike(Buffer, 'be', 32).toString('hex'), row.bytes);
			}
		});
	}

	for (const name of ['ethereumjs-util', '@ethersproject/bignumber']) {
		it(`keeps zero-bit masks canonical and non-blocking in ${name}'s BN major`, () => {
			const bnPath = createRequire(require.resolve(`${name}/package.json`)).resolve('bn.js');
			const script = `
				const assert = require('node:assert/strict'), BN = require(${JSON.stringify(bnPath)});
				for (const input of ['1', '42', '123456789012345678901234567890']) {
					const original = new BN(input, 10), zero = original.maskn(0);
					assert.equal(original.toString(10), input);
					assert.equal(zero.toString(10), '0');
					assert.equal(zero.divmod(new BN(7)).div.toString(10), '0');
					assert.equal(zero.divmod(new BN(7)).mod.toString(10), '0');
					assert.equal(new BN(input, 10).imaskn(0).addn(1).toString(10), '1');
				}
			`;
			const result = spawnSync(process.execPath, ['-e', script], {encoding: 'utf8', timeout: 3000});
			assert.equal(result.error, undefined, result.error?.message);
			assert.equal(result.status, 0, result.stderr);
		});
	}

	it('preserves legacy decimal unit conversion across mixed BN consumers', () => {
		const utils = require('web3-utils');
		assert.equal(utils.toWei('1.234567890123456789', 'ether'), '1234567890123456789');
		assert.equal(utils.fromWei('1234567890123456789', 'ether'), '1.234567890123456789');
		assert.equal(utils.toWei('-0.5', 'ether'), '-500000000000000000');
		assert.equal(utils.toBN('0xffff').toString(10), '65535');
	});

	for (const name of ['legacy node ethers', 'wallet-client ethers']) {
		it(`preserves a public wallet/address/signature vector through ${name}`, async () => {
			const ethers = name === 'legacy node ethers' ? require('ethers')
				: createRequire(require.resolve('geesome-wallet-client/package.json'))('ethers');
			const wallet = ethers.Wallet.fromMnemonic('test test test test test test test test test test test junk');
			const address = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
			assert.equal(wallet.address.toLowerCase(), address);
			assert.equal(ethers.utils.verifyMessage('public compatibility vector', await wallet.signMessage('public compatibility vector')).toLowerCase(), address);
		});
	}
});
