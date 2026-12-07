import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import forge from 'node-forge';
import protobuf from 'protobufjs';
import peerIdHelper from 'geesome-libs/src/peerIdHelper.js';
import pgpHelper from 'geesome-libs/src/pgpHelper.js';

const require = createRequire(import.meta.url);
const fixture = JSON.parse(readFileSync(new URL('./fixtures/dependencyCryptoCompatibility.json', import.meta.url), 'utf8'));

describe('dependency crypto and wire compatibility', function () {
	this.timeout(30000);

	it('preserves the identity and signature of a key serialized before the upgrade', async () => {
		const peer = await peerIdHelper.createPeerIdFromPrivateBase64(fixture.privateKey);
		assert.equal(peerIdHelper.peerIdToPublicBase58(peer), fixture.peerId);
		assert.equal(peerIdHelper.peerIdToPublicBase64(peer), fixture.publicKey);
		const signature = Buffer.from(fixture.signature, 'base64');
		assert.equal(await peerIdHelper.verifyWithPublicKeyBase64(fixture.publicKey, fixture.message, signature), true);
		assert.equal(await peerIdHelper.verifyWithPublicKeyBase64(fixture.publicKey, fixture.message + 'tampered', signature), false);
	});

	it('decrypts a password-protected key and ciphertext produced before the upgrade', async () => {
		const restored = await peerIdHelper.decryptPrivateBase64WithPass(fixture.encryptedPrivateKey, fixture.password);
		assert.equal(restored, fixture.privateKey);
		const plaintext = await peerIdHelper.decryptWithPrivateKeyBase64(restored, Buffer.from(fixture.encryptedMessage, 'base64'));
		assert.equal(plaintext.toString(), fixture.message);
	});

	it('converts an existing RSA identity to OpenPGP and encrypts, signs and decrypts', async () => {
		const peer = await peerIdHelper.createPeerIdFromPrivateBase64(fixture.privateKey);
		const privateKey = await pgpHelper.transformKey(peer.privKey.marshal());
		const publicKey = await pgpHelper.transformKey(peer.pubKey.marshal(), true);
		const encrypted = await pgpHelper.encrypt([privateKey], [publicKey], fixture.message);
		assert.equal(await pgpHelper.decrypt([privateKey], [publicKey], encrypted), fixture.message);
	});

	it('rejects an RSA key claiming unsupported multi-prime encoding', async () => {
		const peer = await peerIdHelper.createPeerIdFromPrivateBase64(fixture.privateKey);
		const key = forge.asn1.fromDer(forge.util.createBuffer(peer.privKey.marshal()));
		(key.value as any[])[0].value = '\x01';
		assert.throws(() => forge.pki.privateKeyFromAsn1(key));
	});

	it('preserves protobuf bytes, 64-bit counters and serialized public keys', () => {
		const Type = protobuf.parse(fixture.schema).root.lookupType('CompatibilityEnvelope');
		const bytes = Buffer.from(fixture.encodedEnvelope, 'base64');
		assert.deepEqual(Type.toObject(Type.decode(bytes), {longs: String, bytes: String}), fixture.value);
		assert.equal(Buffer.from(Type.encode(Type.fromObject(fixture.value)).finish()).toString('base64'), fixture.encodedEnvelope);
	});

	const consumers = [
		['legacy Web3 provider', require.resolve('web3-provider-engine')],
		['legacy ethers provider', require.resolve('@ethersproject/providers')],
		['ethers v6', require.resolve('ethers-v6')],
		['libp2p', import.meta.resolve('@libp2p/websockets')]
	];
	for (const [name, entry] of consumers) {
		it(`exchanges fragmented text, binary frames and automatic pong through ${name}'s ws`, async () => {
			const WebSocket = createRequire(entry)('ws');
			const server = new WebSocket.Server({host: '127.0.0.1', port: 0, perMessageDeflate: false});
			await once(server, 'listening');
			server.on('connection', socket => socket.on('message', data => socket.send(data)));
			const client = new WebSocket(`ws://127.0.0.1:${server.address().port}`, {perMessageDeflate: false});
			try {
				await once(client, 'open');
				const text = once(client, 'message');
				client.send('first ', {fin: false});
				client.send('second', {fin: true});
				assert.equal(Buffer.from((await text)[0]).toString(), 'first second');
				const binary = once(client, 'message');
				client.send(Buffer.from([0, 1, 255]));
				assert.deepEqual(Buffer.from((await binary)[0]), Buffer.from([0, 1, 255]));
				const pong = once(client, 'pong');
				client.ping(Buffer.from('health'));
				assert.equal(Buffer.from((await pong)[0]).toString(), 'health');
			} finally {
				client.terminate();
				server.clients.forEach(socket => socket.terminate());
				await new Promise<void>(resolve => server.close(() => resolve()));
			}
		});
	}
});
