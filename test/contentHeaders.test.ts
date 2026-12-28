import ipfsHelper from "geesome-libs/src/ipfsHelper.js";
import assert from "assert";
import {PassThrough, Readable} from "node:stream";
import contentModule, {getContentServingSecurityHeaders} from "../app/modules/content/index.js";
import {ContentMimeType} from "../app/modules/database/interface.js";
import {IGeesomeApp} from "../app/interface.js";

describe("content headers", function () {
	it("sandboxes SVG documents and disables MIME sniffing for all stored content", () => {
		assert.deepEqual(getContentServingSecurityHeaders("image/png"), {
			"X-Content-Type-Options": "nosniff"
		});
		assert.deepEqual(getContentServingSecurityHeaders("image/svg+xml; charset=utf-8"), {
			"X-Content-Type-Options": "nosniff",
			"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox"
		});
	});

	function getApiStub() {
		return {
			onGet: () => null,
			onHead: () => null,
			onUnversionGet: () => null,
			onUnversionHead: () => null,
			onAuthorizedGet: () => null,
			onAuthorizedPost: () => null,
			setDefaultHeaders: () => null,
			setStorageHeaders: () => null
		};
	}

	describe("composed site revalidation", () => {
		const fileId = 'bafybeihwiatovspuo5s3ek44u56xqcuflz5lrrrjfjlsstd3stde6gig6a';
		const policy = {
			'cache-control': 'no-cache',
			'Content-Security-Policy': 'sandbox allow-scripts',
			'X-Robots-Tag': 'noindex, nofollow'
		};

		it("uses one metadata lookup for a direct file with a matching stat CID", async () => {
			const cid = ipfsHelper.ipfsHashToCid(fileId);
			const path = ipfsHelper.cidToIpfsHash(cid);
			const queries: string[] = [];
			const content = await contentModule({
				checkModules: () => null,
				ms: {
					api: getApiStub(),
					database: {getSharedStorageMetadataByStorageId: async id => {
						queries.push(id);
						return {storageId: id, mimeType: 'text/css'};
					}},
					storage: {getFileStat: async () => ({cid, size: 12})}
				}
			} as unknown as IGeesomeApp);
			let status;
			await content.getContentHead({headers: {}} as any, {
				setHeader() {}, stream: {end() {}}, writeHead(code) { status = code; }
			} as any, path);
			assert.equal(status, 200);
			assert.deepEqual(queries, [path]);
		});

		async function request(method: string, condition: string, options = {}) {
			const {allowed, exists, managed, cid, path, range, owner, kind, registered} = {
				allowed: true, exists: true, managed: true, cid: true, owner: null, kind: null, registered: null, path: 'root/style.css', range: '', ...options
			};
			const stream = new PassThrough();
			const headers = {};
			let status = 0;
			let opened = false;
			const content = await contentModule({
				checkModules: () => null,
				callHookCheckAllowed: async () => allowed,
				callHook: async () => managed ? [policy] : [],
				ms: {
					api: {...getApiStub(), setStorageHeaders: res => res.setHeader('Cache-Control', 'public, max-age=3600')},
					database: {getSharedStorageMetadataByStorageId: async id => id === fileId ? owner : id === "root" ? registered : null},
					storage: {
						getFileStat: async () => {
							assert.ok(allowed);
							return exists ? {size: 3, cid: cid ? ipfsHelper.ipfsHashToCid(fileId) : undefined} : null;
						},
						getFileStream: async () => {
							opened = true;
							return Readable.from(['css']);
						}
					}
				}
			} as unknown as IGeesomeApp);
			const req = {headers: {'if-none-match': condition, range}};
			const res = {
				stream,
				setHeader(name, value) { headers[name.toLowerCase()] = value; },
				send(data, code) { status = code; },
				writeHead(code, values) {
					status = code;
					for (const [name, value] of Object.entries(values)) {
						this.setHeader(name, value);
					}
				}
			};
			const context = kind ? {publication: {kind, storageId: 'root', options: {}},
				siteHeaders: {storageId: 'root', headers: policy}} : undefined;
			if (method === 'GET') {
				await content.getFileStreamForApiRequest(req, res, path, context);
			} else {
				await content.getContentHead(req, res, path, context);
			}
			return {status, headers, opened, stream};
		}

		it('sandboxes registered source directories and direct HTML on the shared origin', async () => {
			for (const [path, mimeType] of [['root/index.html', 'directory'], ['root', 'text/html; charset=utf-8'], ['root', 'application/xhtml+xml']]) {
				const registered = {storageId: 'root', mimeType};
				for (const [method, range] of [['GET', ''], ['HEAD', ''], ['GET', 'bytes=0-1']]) {
					const result = await request(method, '', {path, registered, owner: path === 'root' ? registered : null, range});
					assert.equal(result.status, range ? 206 : 200);
					assert.equal(result.headers['content-security-policy'], 'sandbox');
				}
			}
		});

		for (const method of ['GET', 'HEAD']) {
			it(method + ' uses owner path MIME even if identical bytes have unrelated metadata', async () => {
				const owner = {storageId: fileId, mimeType: 'image/png'};
				for (const [file, kind, mime] of [['index.html', 'owner-page', 'text/html'],
					['app.js', 'owner-resource', 'text/javascript'], ['site.css', 'owner-resource', 'text/css']]) {
					const opts = {owner, path: 'root/' + file, kind};
					const fresh = await request(method, '"' + fileId + '"', opts);
					assert.equal(fresh.status, 200);
					assert.equal(fresh.headers['content-type'], mime);
					assert.equal(fresh.headers['etag'], '"' + fileId + '-' + kind + '"');
					assert.equal((await request(method, fresh.headers['etag'], opts)).status, 304);
				}
			});

			it(method + ' uses the preview MIME and never sends the original digest', async () => {
				const owner = {storageId: 'owner', mimeType: 'image/jpeg', sha256: 'ab'.repeat(32), mediumPreviewStorageId: fileId, previewMimeType: 'image/webp'};
				const opts = {owner, path: 'root/media/1.webp'};
				const fresh = await request(method, '', opts);
				assert.equal(fresh.status, 200);
				assert.equal(fresh.headers['content-digest'], undefined);
				const partial = await request(method, '', {...opts, range: 'bytes=0-1'});
				assert.equal(partial.status, method === 'GET' ? 206 : 200);
				assert.equal(partial.headers['content-type'], owner.previewMimeType);
				assert.equal(partial.headers['content-digest'], undefined);
				const cached = await request(method, fresh.headers['etag'], opts);
				assert.equal(cached.status, 304);
				assert.equal(cached.headers['content-digest'], undefined);
				assert.ok(!cached.opened);
				for (const {headers} of [fresh, cached]) {
					assert.equal(headers['x-geesome-storage-id'], owner.storageId);
					assert.equal(headers['etag'], '"' + fileId + '"');
					assert.equal(headers['content-type'], owner.previewMimeType);
				}
			});

			it(method + ' uses file validators and preserves policy without streaming a 304', async () => {
				const tag = `"${fileId}"`;
				const fresh = await request(method, '"root"');
				assert.equal(fresh.status, 200);
				assert.equal(fresh.opened, method === 'GET');
				assert.equal(fresh.headers['etag'], tag);
				for (const condition of [tag, 'W/' + tag, '"other", W/' + tag + ' , "last"', '*']) {
					const {status, headers, opened, stream} = await request(method, condition);
					assert.equal(status, 304);
					assert.equal(headers['etag'], tag);
					assert.equal(headers['x-geesome-storage-id'], 'root');
					assert.equal(headers['cache-control'], 'no-cache');
					assert.equal(headers['content-security-policy'], policy['Content-Security-Policy']);
					assert.equal(headers['x-robots-tag'], policy['X-Robots-Tag']);
					assert.equal(headers['cross-origin-resource-policy'], 'cross-origin');
					assert.equal(headers['content-length'], undefined);
					assert.ok(stream.writableEnded && !opened && !stream.readableLength);
				}
			});

			it(method + ' checks access and existence first and never caches errors', async () => {
				for (const range of ['', 'bytes=0-1']) {
					const locked = await request(method, '*', {allowed: false, range});
					const missing = await request(method, '*', {exists: false, range});
					assert.equal(locked.status, 423);
					assert.equal(missing.status, 404);
					for (const result of [locked, missing]) {
						assert.equal(result.headers['cache-control'], 'no-store');
						assert.ok(!result.opened);
					}
				}
			});

			it(method + ' keeps ranges and ordinary sites out of conditional delivery', async () => {
				const ordinary = await request(method, '*', {managed: false});
				assert.equal(ordinary.status, 200);
				assert.equal(ordinary.headers['etag'], '"root"');
				assert.match(ordinary.headers['cache-control'], /immutable/);
				const ranged = await request(method, '*', {range: 'bytes=0-1'});
				assert.equal(ranged.status, method === 'GET' ? 206 : 200);
			});
		}

		it('scopes missing-CID validators to the resolved root and file', async () => {
			const tag = (await request('HEAD', '', {cid: false})).headers['etag'];
			assert.match(tag, /^"[a-f0-9]{64}"$/);
			assert.equal((await request('GET', tag, {cid: false})).status, 304);
			for (const path of ['root/other.css', 'next/style.css']) {
				assert.equal((await request('GET', tag, {cid: false, path})).status, 200);
			}
		});
	});

	it("preserves content length on HEAD responses", async () => {
		const headers = {};
		let statusCode = 0;
		let ended = false;
		const contentSize = 5;
		const sha256 = 'a'.repeat(64);
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setDefaultHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "file.txt",
						sha256,
						mimeType: ContentMimeType.Text,
						size: contentSize
					})
				},
				storage: {
					getFileStat: async () => ({size: contentSize})
				}
			}
		} as unknown as IGeesomeApp);

		await content.getContentHead({} as any, {
			setHeader: (name, value) => {
				headers[name] = value;
			},
			writeHead: (status, responseHeaders) => {
				statusCode = status;
				Object.assign(headers, responseHeaders);
			},
			stream: {
				end: () => {
					ended = true;
				}
			}
		} as any, "file.txt");

		assert.equal(statusCode, 200);
		assert.equal(headers["Content-Length"], contentSize);
		assert.equal(headers["x-ipfs-datasize"], contentSize);
		assert.equal(headers["Content-Type"], ContentMimeType.Text);
		assert.equal(headers["X-Content-Type-Options"], "nosniff");
		assert.equal(headers["ETag"], '"file.txt"');
		assert.equal(headers["X-Geesome-Storage-Id"], "file.txt");
		assert.equal(headers["Content-Digest"], `sha-256=:${Buffer.from(sha256, 'hex').toString('base64')}:`);
		assert.equal(headers["cache-control"], "public, max-age=31536000, immutable");
		assert.equal(ended, true);
	});

	it("adds a restrictive CSP to stored SVG HEAD responses", async () => {
		const headers = {};
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "sticker.svg",
						mimeType: "image/svg+xml",
						size: 10
					})
				},
				storage: {
					getFileStat: async () => ({size: 10})
				}
			}
		} as unknown as IGeesomeApp);

		await content.getContentHead({} as any, {
			setHeader: (name, value) => {
				headers[name] = value;
			},
			writeHead: (status, responseHeaders) => {
				headers["status"] = status;
				Object.assign(headers, responseHeaders);
			},
			stream: {end: () => null}
		} as any, "sticker.svg");

		assert.equal(headers["status"], 200);
		assert.equal(headers["X-Content-Type-Options"], "nosniff");
		assert.equal(headers["Content-Security-Policy"], "default-src 'none'; style-src 'unsafe-inline'; sandbox");
	});

	it("returns 404 for allowed HEAD paths missing from storage", async () => {
		const writes: any = {};
		let streamRequested = false;
		let statOptions: any;
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => true,
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async (_path, options) => {
						statOptions = options;
						return null;
					},
					getFileStream: async () => {
						streamRequested = true;
						return Readable.from(["unexpected"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getContentHead({} as any, {
			setHeader: () => null,
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: {
				end: () => {
					writes.ended = true;
				}
			}
		} as any, "missing.txt");

		assert.equal(writes.status, 404);
		assert.equal(writes.headers["Cross-Origin-Resource-Policy"], "cross-origin");
		assert.equal(writes.ended, true);
		assert.equal(streamRequested, false);
		assert.equal(statOptions.attempts, 0);
	});

	it("returns 423 for forbidden unknown HEAD storage paths before stat lookup", async () => {
		const writes: any = {};
		let statRequested = false;
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => false,
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async () => {
						statRequested = true;
						return null;
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getContentHead({} as any, {
			setHeader: () => null,
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: {
				end: () => {
					writes.ended = true;
				}
			}
		} as any, "forbidden.txt");

		assert.equal(writes.status, 423);
		assert.equal(writes.headers["Cross-Origin-Resource-Policy"], "cross-origin");
		assert.equal(writes.ended, true);
		assert.equal(statRequested, false);
	});

	it("adds storage hook response headers to allowed unknown HEAD paths", async () => {
		const writes: any = {};
		const hookCalls: any[] = [];
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => true,
			callHook: async (callFromModule, name, args) => {
				hookCalls.push({callFromModule, name, args});
				return [{"X-Robots-Tag": "noindex, nofollow"}];
			},
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async () => ({size: 5})
				}
			}
		} as unknown as IGeesomeApp);

		await content.getContentHead({} as any, {
			setHeader: (name, value) => {
				writes.headers = writes.headers || {};
				writes.headers[name] = value;
			},
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = {
					...writes.headers,
					...responseHeaders
				};
			},
			stream: {
				end: () => {
					writes.ended = true;
				}
			}
		} as any, "site-root");

		assert.equal(writes.status, 200);
		assert.equal(writes.headers["X-Robots-Tag"], "noindex, nofollow");
		assert.deepEqual(hookCalls, [{
			callFromModule: "content",
			name: "getStorageResponseHeaders",
			args: ["site-root", {}]
		}]);
		assert.equal(writes.ended, true);
	});

	it("keeps preview MIME headers on HEAD preview storage paths", async () => {
		const headers = {};
		const contentSize = 3;
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "original.txt",
						mediumPreviewStorageId: "preview.jpg",
						mimeType: ContentMimeType.Text,
						previewMimeType: "image/jpeg",
						size: 9
					})
				},
				storage: {
					getFileStat: async () => ({size: contentSize})
				}
			}
		} as unknown as IGeesomeApp);

		await content.getContentHead({} as any, {
			setHeader: (name, value) => {
				headers[name] = value;
			},
			writeHead: (status, responseHeaders) => {
				headers["status"] = status;
				Object.assign(headers, responseHeaders);
			},
			stream: {
				end: () => null
			}
		} as any, "preview.jpg");

		assert.equal(headers["status"], 200);
		assert.equal(headers["Content-Type"], "image/jpeg");
		assert.equal(headers["Content-Length"], contentSize);
	});

	it("does not expose private content rows by database id through public metadata", async () => {
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getContent: async () => ({
						id: 7,
						userId: 12,
						name: "private-name.txt",
						description: "private description",
						storageId: "private-storage",
						mimeType: ContentMimeType.Text,
						isPublic: false
					})
				},
				storage: {}
			}
		} as unknown as IGeesomeApp);

		await assert.rejects(
			() => content.getPublicContentMetadata("7"),
			(error: Error & {code?: number}) => error.message === "content_not_found" && error.code === 404
		);
	});

	it("returns owner content rows by database id when optional auth user matches", async () => {
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getContent: async () => ({
						id: 7,
						userId: 12,
						name: "private-name.txt",
						description: "private description",
						storageId: "private-storage",
						mimeType: ContentMimeType.Text,
						propertiesJson: "{\"private\":true}",
						isPublic: false
					})
				},
				storage: {}
			}
		} as unknown as IGeesomeApp);

		const metadata: any = await content.getPublicContentMetadata("7", 12);

		assert.equal(metadata.id, 7);
		assert.equal(metadata.userId, 12);
		assert.equal(metadata.name, "private-name.txt");
		assert.equal(metadata.description, "private description");
		assert.equal(metadata.storageId, "private-storage");
		assert.equal(metadata.propertiesJson, "{\"private\":true}");
	});

	it("does not expose another user's private content by database id with optional auth", async () => {
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getContent: async () => ({
						id: 7,
						userId: 12,
						name: "private-name.txt",
						storageId: "private-storage",
						mimeType: ContentMimeType.Text,
						isPublic: false
					})
				},
				storage: {}
			}
		} as unknown as IGeesomeApp);

		await assert.rejects(
			() => content.getPublicContentMetadata("7", 99),
			(error: Error & {code?: number}) => error.message === "content_not_found" && error.code === 404
		);
	});

	it("returns public-safe storage metadata without private library fields", async () => {
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						id: 7,
						userId: 12,
						name: "private-name.txt",
						description: "private description",
						storageId: "shared-storage",
						mimeType: ContentMimeType.Text,
						size: 5,
						manifestStorageId: "private-manifest",
						propertiesJson: "{\"private\":true}",
						mediumPreviewStorageId: "preview-storage",
						previewMimeType: "image/png",
						isPublic: false
					})
				},
				storage: {}
			}
		} as unknown as IGeesomeApp);

		const metadata: any = await content.getPublicContentMetadata("shared-storage");

		assert.deepEqual(metadata, {
			mimeType: ContentMimeType.Text,
			size: 5,
			mediumPreviewStorageId: "preview-storage",
			previewMimeType: "image/png",
			storageId: "shared-storage"
		});
	});

	it("returns library metadata for public content database ids", async () => {
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getContent: async () => ({
						id: 7,
						userId: 12,
						name: "public-name.txt",
						description: "public description",
						storageId: "public-storage",
						mimeType: ContentMimeType.Text,
						size: 5,
						manifestStorageId: "public-manifest",
						propertiesJson: "{\"private\":true}",
						isPublic: true
					})
				},
				storage: {}
			}
		} as unknown as IGeesomeApp);

		const metadata: any = await content.getPublicContentMetadata("7");

		assert.equal(metadata.id, 7);
		assert.equal(metadata.name, "public-name.txt");
		assert.equal(metadata.description, "public description");
		assert.equal(metadata.storageId, "public-storage");
		assert.equal(metadata.manifestStorageId, "public-manifest");
		assert.equal(metadata.userId, undefined);
		assert.equal(metadata.propertiesJson, undefined);
	});

	it("rejects unsatisfiable byte ranges before opening storage streams", async () => {
		let streamRequested = false;
		const writes: any = {};
		const contentSize = 5;
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setStorageHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "file.txt",
						mimeType: ContentMimeType.Text,
						size: contentSize
					})
				},
				storage: {
					getFileStat: async () => ({size: contentSize}),
					getFileStream: async () => {
						streamRequested = true;
						return Readable.from(["unexpected"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=10-20"}
		} as any, {
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: {
				end: () => {
					writes.ended = true;
				}
			}
		} as any, "file.txt");

		assert.equal(writes.status, 416);
		assert.equal(writes.headers["Content-Range"], "bytes */5");
		assert.equal(writes.headers["Accept-Ranges"], "bytes");
		assert.equal(writes.ended, true);
		assert.equal(streamRequested, false);
	});

	it("returns 404 for allowed storage paths missing from storage", async () => {
		let streamRequested = false;
		let statOptions: any;
		const sends: any[] = [];
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => true,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setStorageHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async (_path, options) => {
						statOptions = options;
						return null;
					},
					getFileStream: async () => {
						streamRequested = true;
						return Readable.from(["unexpected"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {}
		} as any, {
			send: (...args) => sends.push(args),
			setHeader: () => null
		} as any, "missing.txt");

		assert.equal(sends[0][0].code, 'content_not_found');
		assert.equal(sends[0][1], 404);
		assert.equal(streamRequested, false);
		assert.equal(statOptions.attempts, 0);
	});

	it("allows the app published docs storage root without a database content row", async () => {
		const responseStream = new PassThrough();
		const finished = new Promise((resolve) => responseStream.on("finish", resolve));
		const writes: any = {};
		const sends: any[] = [];
		let hookCalls = 0;
		let streamPath = "";
		responseStream.resume();
		const content = await contentModule({
			checkModules: () => null,
			docsStorageId: "docs-root",
			callHookCheckAllowed: async () => {
				hookCalls += 1;
				return false;
			},
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async () => ({size: 5}),
					getFileStream: async (path) => {
						streamPath = path;
						return Readable.from(["hello"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {}
		} as any, {
			send: (...args) => sends.push(args),
			setHeader: (name, value) => {
				writes.headers = writes.headers || {};
				writes.headers[name] = value;
			},
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = {
					...writes.headers,
					...responseHeaders
				};
			},
			stream: responseStream
		} as any, "docs-root");
		await finished;

		assert.equal(writes.status, 200);
		assert.equal(writes.headers["Content-Type"], "text/html");
		assert.equal(writes.headers["Content-Length"], 5);
		assert.equal(streamPath, "docs-root/index.html");
		assert.equal(writes.headers["Content-Security-Policy"], undefined);
		assert.equal(hookCalls, 0);
		assert.deepEqual(sends, []);
	});

	it("serves allowed unknown directory roots from index html", async () => {
		const responseStream = new PassThrough();
		const finished = new Promise((resolve) => responseStream.on("finish", resolve));
		const writes: any = {};
		const sends: any[] = [];
		const hookCalls: any[] = [];
		let statPath = "";
		let streamPath = "";
		responseStream.resume();
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => true,
			callHook: async (callFromModule, name, args) => {
				hookCalls.push({callFromModule, name, args});
				return [{"X-Robots-Tag": "noindex, nofollow"}];
			},
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async (path) => {
						statPath = path;
						return {size: 21620};
					},
					getFileStream: async (path) => {
						streamPath = path;
						return Readable.from(["<html></html>"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {}
		} as any, {
			send: (...args) => sends.push(args),
			setHeader: (name, value) => {
				writes.headers = writes.headers || {};
				writes.headers[name] = value;
			},
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = {
					...writes.headers,
					...responseHeaders
				};
			},
			stream: responseStream
		} as any, "site-root/");
		await finished;

		assert.equal(writes.status, 200);
		assert.equal(writes.headers["Content-Type"], "text/html");
		assert.equal(writes.headers["Content-Length"], 21620);
		assert.equal(writes.headers["X-Robots-Tag"], "noindex, nofollow");
		assert.equal(statPath, "site-root/index.html");
		assert.equal(streamPath, "site-root/index.html");
		assert.deepEqual(hookCalls, [{
			callFromModule: "content",
			name: "getStorageResponseHeaders",
			args: ["site-root", {}]
		}]);
		assert.deepEqual(sends, []);
	});

	it("streams non-range content when storage stats do not include a CID", async () => {
		const responseStream = new PassThrough();
		const finished = new Promise((resolve) => responseStream.on("finish", resolve));
		const metadataLookups: string[] = [];
		const writes: any = {};
		let streamPath = "";
		responseStream.resume();
		const contentSize = 5;
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async (storageId) => {
						metadataLookups.push(storageId);
						return {
							storageId: "file.txt",
							mimeType: ContentMimeType.Text,
							size: contentSize
						};
					}
				},
				storage: {
					getFileStat: async () => ({size: contentSize}),
					getFileStream: async (path) => {
						streamPath = path;
						return Readable.from(["hello"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {}
		} as any, {
			setHeader: (name, value) => {
				writes.headers = writes.headers || {};
				writes.headers[name] = value;
			},
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = {
					...writes.headers,
					...responseHeaders
				};
			},
			stream: responseStream
		} as any, "file.txt");
		await finished;

		assert.equal(writes.status, 200);
		assert.equal(writes.headers["Content-Type"], ContentMimeType.Text);
		assert.equal(writes.headers["Content-Length"], contentSize);
		assert.equal(writes.headers["x-ipfs-datasize"], contentSize);
		assert.equal(streamPath, "file.txt");
		assert.deepEqual(metadataLookups, ["file.txt"]);
	});

	it("returns 404 for allowed ranged storage paths missing from storage", async () => {
		let streamRequested = false;
		let statOptions: any;
		const sends: any[] = [];
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => true,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setStorageHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async (_path, options) => {
						statOptions = options;
						return null;
					},
					getFileStream: async () => {
						streamRequested = true;
						return Readable.from(["unexpected"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=0-1"}
		} as any, {
			send: (...args) => sends.push(args),
			setHeader: () => null
		} as any, "missing.txt");

		assert.equal(sends[0][0].code, 'content_not_found');
		assert.equal(sends[0][1], 404);
		assert.equal(streamRequested, false);
		assert.equal(statOptions.attempts, 0);
	});

	it("returns 423 for forbidden unknown ranged storage paths before stat lookup", async () => {
		let statRequested = false;
		const sends: any[] = [];
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => false,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setStorageHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async () => {
						statRequested = true;
						return null;
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=0-1"}
		} as any, {
			send: (...args) => sends.push(args),
			setHeader: () => null
		} as any, "forbidden.txt");

		assert.equal(sends[0][0].code, 'content_locked');
		assert.equal(sends[0][1], 423);
		assert.equal(statRequested, false);
	});

	it("returns partial content for image byte ranges", async () => {
		let streamOptions: any;
		let sendCalled = false;
		const writes: any = {};
		const contentSize = 5;
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "image.png",
						mimeType: ContentMimeType.ImagePng,
						size: contentSize
					})
				},
				storage: {
					getFileStat: async () => ({size: contentSize}),
					getFileStream: async (_path, options) => {
						streamOptions = options;
						return Readable.from(["im"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=0-1"}
		} as any, {
			send: () => {
				sendCalled = true;
			},
			setHeader: () => null,
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: {
				write: () => null,
				on: () => null,
				once: () => null,
				emit: () => null,
				end: () => null
			}
		} as any, "image.png");

		assert.equal(writes.status, 206);
		assert.equal(writes.headers["Content-Type"], ContentMimeType.ImagePng);
		assert.equal(writes.headers["Content-Range"], "bytes 0-1/5");
		assert.equal(writes.headers["Content-Length"], 2);
		assert.deepEqual(streamOptions, {offset: 0, length: 2});
		assert.equal(sendCalled, false);
	});

	it("returns partial content for directory index byte ranges", async () => {
		let streamOptions: any;
		let streamPath = "";
		let sendCalled = false;
		const writes: any = {};
		const contentSize = 5;
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "site",
						mimeType: ContentMimeType.Directory,
						size: contentSize
					})
				},
				storage: {
					getFileStat: async () => ({size: contentSize}),
					getFileStream: async (path, options) => {
						streamPath = path;
						streamOptions = options;
						return Readable.from(["<h"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=0-1"}
		} as any, {
			send: () => {
				sendCalled = true;
			},
			setHeader: () => null,
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: {
				write: () => null,
				on: () => null,
				once: () => null,
				emit: () => null,
				end: () => null
			}
		} as any, "site");

		assert.equal(writes.status, 206);
		assert.equal(writes.headers["Content-Type"], ContentMimeType.Directory);
		assert.equal(writes.headers["Content-Range"], "bytes 0-1/5");
		assert.equal(writes.headers["Content-Length"], 2);
		assert.equal(streamPath, "site/index.html");
		assert.deepEqual(streamOptions, {offset: 0, length: 2});
		assert.equal(sendCalled, false);
	});

	it("returns partial content for allowed unknown directory index byte ranges", async () => {
		let streamOptions: any;
		let streamPath = "";
		let statPath = "";
		let sendCalled = false;
		const writes: any = {};
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => true,
			callHook: async () => {
				return [{"X-Robots-Tag": "noindex, nofollow"}];
			},
			ms: {
				api: getApiStub(),
				database: {
					getSharedStorageMetadataByStorageId: async () => null
				},
				storage: {
					getFileStat: async (path) => {
						statPath = path;
						return {size: 5};
					},
					getFileStream: async (path, options) => {
						streamPath = path;
						streamOptions = options;
						return Readable.from(["he"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=0-1"}
		} as any, {
			send: () => {
				sendCalled = true;
			},
			setHeader: () => null,
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: {
				write: () => null,
				on: () => null,
				once: () => null,
				emit: () => null,
				end: () => null
			}
		} as any, "site-root/");

		assert.equal(writes.status, 206);
		assert.equal(writes.headers["Content-Type"], "text/html");
		assert.equal(writes.headers["Content-Range"], "bytes 0-1/5");
		assert.equal(writes.headers["Content-Length"], 2);
		assert.equal(writes.headers["X-Robots-Tag"], "noindex, nofollow");
		assert.equal(statPath, "site-root/index.html");
		assert.equal(streamPath, "site-root/index.html");
		assert.deepEqual(streamOptions, {offset: 0, length: 2});
		assert.equal(sendCalled, false);
	});

	it("closes the response stream when a content stream fails after headers", async () => {
		const responseStream = new PassThrough();
		const writes: any = {};
		const consoleErrors: any[] = [];
		const originalConsoleError = console.error;
		let destroyed = false;
		responseStream.destroy = (() => {
			destroyed = true;
			return responseStream;
		}) as any;
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => true,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setStorageHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "file.txt",
						mimeType: "video/mp4",
						size: 5
					})
				},
				storage: {
					getFileStat: async () => ({size: 5}),
					getFileStream: async () => {
						const stream = new PassThrough();
						setImmediate(() => stream.emit("error", new Error("storage stream failed")));
						return stream;
					}
				}
			}
		} as unknown as IGeesomeApp);

		console.error = ((...args) => {
			consoleErrors.push(args);
		}) as any;
		try {
			await content.getFileStreamForApiRequest({
				headers: {range: "bytes=0-1"}
			} as any, {
				send: (...args) => {
					writes.send = args;
				},
				setHeader: () => null,
				writeHead: (status, responseHeaders) => {
					writes.status = status;
					writes.headers = responseHeaders;
				},
				stream: responseStream
			} as any, "file.txt");
			await new Promise((resolve) => setImmediate(resolve));
		} finally {
			console.error = originalConsoleError;
		}

		assert.equal(writes.status, 206);
		assert.equal(destroyed, true);
		assert.equal(writes.send, undefined);
		assert.deepEqual(consoleErrors, []);
	});

	it("destroys storage streams when the response closes before completion", async () => {
		const responseStream = new PassThrough();
		const storageStream = new PassThrough();
		const originalDestroy = storageStream.destroy.bind(storageStream);
		let storageDestroyed = false;
		storageStream.destroy = ((error?: Error) => {
			storageDestroyed = true;
			return originalDestroy(error);
		}) as any;
		const writes: any = {};
		const content = await contentModule({
			checkModules: () => null,
			callHookCheckAllowed: async () => true,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setStorageHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "file.txt",
						mimeType: "video/mp4",
						size: 5
					})
				},
				storage: {
					getFileStat: async () => ({size: 5}),
					getFileStream: async () => storageStream
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=0-1"}
		} as any, {
			setHeader: () => null,
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: responseStream
		} as any, "file.txt");
		responseStream.emit("close");

		assert.equal(writes.status, 206);
		assert.equal(storageDestroyed, true);
	});

	it("rejects malformed byte ranges before opening storage streams", async () => {
		let streamRequested = false;
		const writes: any = {};
		const contentSize = 5;
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setStorageHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "file.txt",
						mimeType: ContentMimeType.Text,
						size: contentSize
					})
				},
				storage: {
					getFileStat: async () => ({size: contentSize}),
					getFileStream: async () => {
						streamRequested = true;
						return Readable.from(["unexpected"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=1-2-3"}
		} as any, {
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: {
				end: () => {
					writes.ended = true;
				}
			}
		} as any, "file.txt");

		assert.equal(writes.status, 416);
		assert.equal(writes.headers["Content-Range"], "bytes */5");
		assert.equal(writes.ended, true);
		assert.equal(streamRequested, false);
	});

	it("supports suffix byte ranges", async () => {
		let streamOptions: any;
		const writes: any = {};
		const contentSize = 5;
		const content = await contentModule({
			checkModules: () => null,
			ms: {
				api: {
					onGet: () => null,
					onHead: () => null,
					onUnversionGet: () => null,
					onUnversionHead: () => null,
					onAuthorizedGet: () => null,
					onAuthorizedPost: () => null,
					setStorageHeaders: () => null
				},
				database: {
					getSharedStorageMetadataByStorageId: async () => ({
						storageId: "file.txt",
						mimeType: "video/mp4",
						size: contentSize
					})
				},
				storage: {
					getFileStat: async () => ({size: contentSize}),
					getFileStream: async (_path, options) => {
						streamOptions = options;
						return Readable.from(["de"]);
					}
				}
			}
		} as unknown as IGeesomeApp);

		await content.getFileStreamForApiRequest({
			headers: {range: "bytes=-2"}
		} as any, {
			writeHead: (status, responseHeaders) => {
				writes.status = status;
				writes.headers = responseHeaders;
			},
			stream: {
				write: () => null,
				on: () => null,
				once: () => null,
				emit: () => null,
				end: () => null
			}
		} as any, "file.txt");

		assert.equal(writes.status, 206);
		assert.equal(writes.headers["Content-Range"], "bytes 3-4/5");
		assert.equal(writes.headers["Content-Length"], 2);
		assert.deepEqual(streamOptions, {offset: 3, length: 2});
	});
});
