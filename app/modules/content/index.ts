import {startGatewayTimer, gatewayTiming} from './gatewayTiming.js';
import {createHash} from 'node:crypto';
import {VideoWatermark} from './videoWatermark.js';
import {DurableUploads} from './durableUploads.js';
import {imageResaveSpan} from './resaveTimings.js';
import {ImagePreviewDriver, imagePreviewEdge} from '../drivers/preview/image.js';
import fs from "fs";
import {watermarkIdentity, watermarkProperties} from '../drivers/convert/imageWatermarkHelpers.js';
import {imageFormat, optimizationRequest} from '../drivers/convert/imageOptimize.js';
import {ContentResave} from './resave.js';
import _ from 'lodash';
import mime from 'mime';
import debug from 'debug';
import axios from "axios";
import {createSafeHttpAndHttpsAgents} from "../../helpers/safeHttpsAgent.js";
import pIteration from 'p-iteration';
import uuidAPIKey from "uuid-apikey";
import { BufferListStream } from 'bl';
import {Transform, Readable} from 'stream';
import commonHelper from "geesome-libs/src/common.js";
import ipfsHelper from "geesome-libs/src/ipfsHelper.js";
import detecterHelper from "geesome-libs/src/detecter.js";
import {IGeesomeApp, type StorageReadContext} from "../../interface.js";
import {
	ContentMimeType,
	ContentStorageType,
	ContentView,
	CorePermissionName,
	IContent,
	IListParams,
	IListParamsOptions,
	UserContentActionName,
	UserLimitName
} from "../database/interface.js";
import driverHelpers from '../drivers/helpers.js';
import IGeesomeContentModule from "./interface.js";
import AbstractDriver from "../drivers/abstractDriver.js";
import {DriverInput, OutputSize} from "../drivers/interface.js";
import helpers from "../../helpers";
import {recordMemorySnapshot} from "../../memoryProfiler.js";
import {rtrim} from "telegram/Utils";
import {ApiProblemError, sendApiProblem} from '../api/problem.js';
const {pick, isArray, isNumber, isTypedArray, isString, isBuffer, isObject, isUndefined, merge, last, startsWith, trimStart} = _;
const log = debug('geesome:app');
const {getDirSize} = driverHelpers;
const adminContentListParams: IListParamsOptions = {
	sortBy: 'createdAt',
	allowedSortBy: ['createdAt', 'updatedAt', 'id', 'name', 'storageId', 'manifestStorageId', 'size'],
	maxLimit: 100
};
const deletedContentListParams: IListParamsOptions = {
	sortBy: 'deletedAt',
	allowedSortBy: ['deletedAt', 'createdAt', 'updatedAt', 'id', 'name', 'storageId', 'manifestStorageId', 'size'],
	maxLimit: 100
};
const deletedContentPurgeListParams: IListParamsOptions = {
	sortBy: 'deletedAt',
	sortDir: 'ASC',
	allowedSortBy: ['deletedAt', 'createdAt', 'updatedAt', 'id', 'name', 'storageId', 'manifestStorageId', 'size'],
	maxLimit: 100
};
const contentTombstoneRetentionDays = parseNonNegativeInteger(process.env.CONTENT_TOMBSTONE_RETENTION_DAYS, 30);
const contentManifestStorageObjectIdentityType = 'geesome-content-manifest';
const publicStorageMetadataFields = [
	'storageType',
	'mimeType',
	'isRemote',
	'extension',
	'view',
	'size',
	'largePreviewSize',
	'largePreviewStorageId',
	'mediumPreviewSize',
	'mediumPreviewStorageId',
	'smallPreviewSize',
	'smallPreviewStorageId',
	'previewMimeType',
	'previewExtension',
	'storageId'
];
const publicLibraryMetadataFields = [
	'id',
	'name',
	'description',
	'isPublic',
	'staticStorageId',
	'manifestStorageId',
	'manifestStaticStorageId'
];
const publicContentMetadataFields = [
	...publicStorageMetadataFields,
	...publicLibraryMetadataFields
];
const contentManifestStorageObjectFields = [
	'storageType',
	'mimeType',
	'extension',
	'size',
	'largePreviewStorageId',
	'largePreviewSize',
	'mediumPreviewStorageId',
	'mediumPreviewSize',
	'smallPreviewStorageId',
	'smallPreviewSize',
	'previewMimeType',
	'previewExtension'
];

export function getContentServingSecurityHeaders(mimeType?: string) {
	const headers = {
		'X-Content-Type-Options': 'nosniff'
	};
	if (String(mimeType || '').split(';', 1)[0].trim().toLowerCase() !== 'image/svg+xml') {
		return headers;
	}
	return {
		...headers,
		// SVG is an active document format. Keep stored SVG useful as an <img> source while
		// preventing scripts, network fetches, and document-level navigation when opened directly.
		'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox"
	};
}

export default async (app: IGeesomeApp) => {
	const module = getModule(app);
	const resave = new ContentResave(app);
	const videoWatermarks = new VideoWatermark(app);
	Object.assign(module, {requestVideoWatermark: videoWatermarks.request.bind(videoWatermarks), processVideoWatermarkQueue: videoWatermarks.processQueue.bind(videoWatermarks)});
	Object.assign(module, {durableUploads: new DurableUploads(app)});
	Object.assign(module, {publicationImages: resave, requestResave: resave.requestResave.bind(resave),
		processResaveQueue: resave.processQueue.bind(resave)});
	(await import('./api.js')).default(app, module);
	return module;
}

function getModule(app: IGeesomeApp) {
	app.checkModules(['database', 'drivers', 'storage']);

	function closeStream(stream) {
		if (!stream) {
			return;
		}
		if (stream.destroy) {
			stream.destroy();
		} else if (stream.end) {
			stream.end();
		}
	}

	function removeStreamListener(stream, eventName, listener) {
		if (!stream) {
			return;
		}
		if (stream.off) {
			stream.off(eventName, listener);
			return;
		}
		if (stream.removeListener) {
			stream.removeListener(eventName, listener);
		}
	}

	function pipeStorageStream(stream, res) {
		const onResponseClose = () => {
			closeStream(stream);
		};
		const cleanup = () => {
			removeStreamListener(res.stream, 'close', onResponseClose);
		};

		if (res.stream?.once) {
			res.stream.once('close', onResponseClose);
		}
		stream.once('end', cleanup);
		stream.once('close', cleanup);
		stream.on('error', (error) => {
			helpers.logDebug(log, () => ['content stream error', error]);
			cleanup();
			closeStream(res.stream);
		});
		stream.pipe(res.stream);
	}

	function isUserStorageUniqueError(error, contentData) {
		return error?.name === 'SequelizeUniqueConstraintError'
			&& contentData?.userId
			&& contentData?.storageId;
	}

	function isDatabaseContentId(contentId) {
		return /^\d+$/.test(String(contentId));
	}

	function createContentNotFoundError() {
		const error = new Error('content_not_found') as Error & {code?: number};
		error.code = 404;
		return error;
	}

	function createContentRestoreStorageMissingError(content) {
		const error = new Error('content_restore_storage_missing') as Error & {code?: number; contentId?: number; storageId?: string};
		error.code = 409;
		error.contentId = content?.id;
		error.storageId = content?.storageId;
		return error;
	}

	async function authorizedStorageHeaders(storageId, context: StorageReadContext = {}) {
		const done = startGatewayTimer('access');
		try {
			if ((context.publication || !isPublishedAppStorageId(storageId))
				&& !await app.callHookCheckAllowed('content', 'isStorageIdAllowed', [storageId, context])) {
				return null;
			}
			if (context.publication && context.siteHeaders?.storageId !== storageId) {
				return null;
			}
			if (!storageId || typeof app.callHook !== 'function') {
				return {};
			}
			const headers = mergeStorageResponseHeaders(await app.callHook('content', 'getStorageResponseHeaders', [storageId, context]));
			if (context.publication) {
				headers['X-Geesome-Site-Kind'] = context.publication.kind;
			}
			return headers;
		} finally {
			done();
		}
	}

	function mergeStorageResponseHeaders(responseList = []) {
		const headers = {};
		if (!isArray(responseList)) {
			return headers;
		}
		responseList.forEach((responseHeaders) => {
			if (!responseHeaders || !isObject(responseHeaders) || isArray(responseHeaders)) {
				return;
			}
			Object.keys(responseHeaders).forEach((name) => {
				const value = responseHeaders[name];
				if (name.toLowerCase() === 'x-geesome-site-kind' || isUndefined(value) || value === null) {
					return;
				}
				headers[name] = value;
			});
		});
		return headers;
	}

	function isPublishedAppStorageId(storageId) {
		return storageId && (storageId === app.docsStorageId || storageId === app.frontendStorageId);
	}

	function isPublishedAppStorageRootPath(dataPath) {
		return isPublishedAppStorageId(String(dataPath || '').replace(/\/+$/, ''));
	}

	function gatewaySecurityHeaders(mimeType: string, dataPath: string, storageHeaders) {
		const headers = getContentServingSecurityHeaders(mimeType);
		// Registered directories can bypass the site hook. Only the built-in
		// frontend and docs may serve unsandboxed HTML on the app origin.
		if (/^(text\/html|application\/xhtml\+xml)$/i.test(String(mimeType).split(';', 1)[0].trim())
			&& !storageHeaders['Content-Security-Policy'] && !isPublishedAppStorageId(dataPath.split('/')[0])) {
			return {...headers, 'Content-Security-Policy': 'sandbox'};
		}
		return headers;
	}

	function getGatewayFileStat(dataPath) {
		// Default Kubo files/stat includes CID and logical size. Locality is unused.
		const done = startGatewayTimer('stat');
		return app.ms.storage.getFileStat(dataPath, {attempts: 0, attemptTimeout: 0}).finally(done);
	}

	function pickPublicContentMetadata(content) {
		const contentData = toContentPlainObject(content);
		if (!contentData) {
			return null;
		}

		let fields = publicStorageMetadataFields;
		if (contentData.isPublic) {
			fields = publicContentMetadataFields;
		}
		return pick(contentData, fields);
	}

	function parseContentPropertiesJson(propertiesJson) {
		if (!propertiesJson) {
			return {};
		}
		try {
			return JSON.parse(propertiesJson);
		} catch (e) {
			return {};
		}
	}

	function parseByteRange(rangeHeader: string, dataSize: number, defaultChunkSize: number): {start: number, end: number} | null {
		if (!rangeHeader || !rangeHeader.startsWith('bytes=') || rangeHeader.includes(',')) {
			return null;
		}

		const rangeParts = rangeHeader.replace(/bytes=/, "").split("-");
		if (rangeParts.length !== 2) {
			return null;
		}
		const [rawStart, rawEnd] = rangeParts;
		if ((rawStart === '' && rawEnd === '') || (rawStart && !/^\d+$/.test(rawStart)) || (rawEnd && !/^\d+$/.test(rawEnd))) {
			return null;
		}

		let start: number;
		let end: number;
		if (rawStart === '') {
			const suffixLength = parseInt(rawEnd, 10);
			if (!suffixLength) {
				return null;
			}
			start = Math.max(dataSize - suffixLength, 0);
			end = dataSize - 1;
		} else {
			start = parseInt(rawStart, 10);
			end = rawEnd ? parseInt(rawEnd, 10) : start + defaultChunkSize;
		}

		if (dataSize <= 0 || start >= dataSize || end < start) {
			return null;
		}
		if (end > dataSize - 1) {
			end = dataSize - 1;
		}
		return {start, end};
	}

	class ContentModule implements IGeesomeContentModule {

		async getAllContentList(adminId, searchString?, listParams?: IListParams) {
			listParams = helpers.prepareListParams(listParams, adminContentListParams);
			await app.checkUserCan(adminId, CorePermissionName.AdminRead);
			return {
				list: await app.ms.database.getAllContentList(searchString, listParams),
				total: await app.ms.database.getAllContentCount(searchString)
			}
		}

		async getDeletedContentList(adminId, searchString?, listParams?: IListParams) {
			listParams = helpers.prepareListParams(listParams, deletedContentListParams);
			await app.checkUserCan(adminId, CorePermissionName.AdminRead);
			return {
				list: await app.ms.database.getDeletedContentList(searchString, listParams),
				total: await app.ms.database.getDeletedContentCount(searchString)
			}
		}

		async getDeletedContentPurgeCandidates(adminId, options: any = {}) {
			const retention = getContentTombstoneRetentionOptions(options);
			const listParams = helpers.prepareListParams(options, deletedContentPurgeListParams);
			await app.checkUserCan(adminId, CorePermissionName.AdminRead);
			const list = await app.ms.database.getDeletedContentPurgeCandidateList(retention.cutoff, listParams);
			return {
				list: await getContentTombstonePurgeCandidateRows(app, list, retention.cutoff),
				total: await app.ms.database.getDeletedContentPurgeCandidateCount(retention.cutoff),
				retentionDays: retention.retentionDays,
				cutoff: retention.cutoff,
			};
		}

		async purgeDeletedContentTombstones(adminId, options: any = {}) {
			const retention = getContentTombstoneRetentionOptions(options);
			const listParams = helpers.prepareListParams(options, deletedContentPurgeListParams);
			await app.checkUserCan(adminId, CorePermissionName.AdminAll);
			const candidates = await app.ms.database.getDeletedContentPurgeCandidateList(retention.cutoff, listParams);
			const list = [];
			let purged = 0;
			let skipped = 0;

			for (const content of candidates) {
				const candidate = await getContentTombstonePurgeCandidateRow(app, content, retention.cutoff);
				if (!candidate.safeToPurge) {
					list.push({...candidate, purged: false});
					skipped += 1;
					continue;
				}

				const purgeCount = await app.ms.database.purgeDeletedContent(content.id);
				if (purgeCount <= 0) {
					list.push({...candidate, purged: false, purgeBlockers: ['already_restored_or_purged']});
					skipped += 1;
					continue;
				}

				list.push({...candidate, purged: true});
				purged += 1;
			}

			return {
				list,
				purged,
				skipped,
				retentionDays: retention.retentionDays,
				cutoff: retention.cutoff,
			};
		}

		async restoreDeletedContent(adminId, contentId) {
			await app.checkUserCan(adminId, CorePermissionName.AdminAll);
			const content = await app.ms.database.getContent(contentId, {includeDeleted: true});
			if (!content) {
				throw createContentNotFoundError();
			}
			if (JSON.parse(content.propertiesJson || '{}').publicationRetirement) {
				throw new ApiProblemError(409, 'content_retired', 'This Content was intentionally retired');
			}
			if (content.isDeleted === true) {
				await this.ensureRestoreStorageExists(content);
			}
			return app.ms.database.restoreContent(contentId);
		}

		async ensureRestoreStorageExists(content) {
			if (!content?.storageId) {
				return;
			}
			try {
				await app.ms.storage.getFileStat(content.storageId);
			} catch (_e) {
				throw createContentRestoreStorageMissingError(content);
			}
		}

		getFileStream(filePath, options = {}) {
			return app.ms.storage.getFileStream(filePath, options)
		}

		getContent(contentId) {
			return app.ms.database.getContent(contentId);
		}

		async getPublicContentMetadata(contentId, userId?) {
			if (isDatabaseContentId(contentId)) {
				const content = await app.ms.database.getContent(contentId);
				if (!content) {
					throw createContentNotFoundError();
				}
				const contentData = toContentPlainObject(content);
				if (typeof content.getPosts === 'function' && Number(contentData.userId) !== Number(userId)) {
					const publicPosts = await content.getPosts({
						where: {isDeleted: false}, attributes: ['id'], joinTableAttributes: [], limit: 1,
						include: [{association: 'group', attributes: [], where: {isPublic: true, isDeleted: false}, required: true}]
					});
					const posts = publicPosts.length ? [] : await content.getPosts({
						where: {isDeleted: false}, attributes: ['groupId'], joinTableAttributes: [],
						group: ['post.groupId'],
						...(!userId ? {limit: 1} : {})
					});
					if (posts.length) {
						let allowed = false;
						for (const post of posts) {
							try {
								await app.ms.group.assertGroupReadable(userId, post.groupId);
								allowed = true;
								break;
							} catch (e) {
								if (e.message !== 'not_permitted' && e.message !== 'group_not_found') {
									throw e;
								}
							}
						}
						if (!allowed) {
							throw createContentNotFoundError();
						}
					}
				}
				if (contentData.isPublic) {
					return pickPublicContentMetadata(contentData);
				}
				if (helpers.hasId(userId) && Number(contentData.userId) === Number(userId)) {
					return contentData;
				}
				throw createContentNotFoundError();
			}

			const content = await app.ms.database.getSharedStorageMetadataByStorageId(contentId, {includePreviews: true});
			if (!content) {
				throw createContentNotFoundError();
			}
			return pickPublicContentMetadata(content);
		}

		getContentByStorageId(storageId) {
			return app.ms.database.getContentByStorageId(storageId);
		}

		getContentByStorageAndUserId(storageId, userId) {
			return app.ms.database.getContentByStorageAndUserId(storageId, userId);
		}

		getContentByStorageIdListAndUserId(storageIdList, userId) {
			if (storageIdList.length > 1000) {
				throw new Error('storageIdList.length too long');
			}
			return app.ms.database.getContentByStorageIdListAndUserId(storageIdList, userId);
		}

		getContentByManifestId(storageId) {
			return app.ms.database.getContentByManifestId(storageId);
		}

		async updateContentManifest(content) {
			content.description = content.description || '';
			const manifestStorageId = await app.generateAndSaveManifest('content', content);
			content.manifestStorageId = manifestStorageId;
			await app.ms.database.updateContent(content.id, {manifestStorageId});
			return content;
		}

		async regenerateUserContentPreviews(userId: number) {
			await app.checkUserCan(userId, CorePermissionName.UserFileCatalogManagement);
			const previousIpldToNewIpld = [];
			let userContents = [];

			let offset = 0;
			let limit = 100;
			do {
				userContents = await app.ms.database.getContentList(userId, {
					offset,
					limit
				});

				await pIteration.forEach(userContents, async (content: IContent) => {
					const previousIpldToNewIpldItem = [content.manifestStorageId];
					let previewData = await this.getPreview({id: content.storageId, size: content.size}, content.extension, content.mimeType);
					await app.ms.database.updateContent(content.id, previewData);
					const updatedContent = await this.updateContentManifest({
						...content.toJSON() as any,
						...previewData
					});

					previousIpldToNewIpldItem.push(updatedContent.manifestStorageId);

					previousIpldToNewIpld.push(previousIpldToNewIpldItem);
				});

				offset += limit;
			} while (userContents.length === limit);

			helpers.logDebug(log, () => ['previousIpldToNewIpld', previousIpldToNewIpld]);
		}

		async getPreview(storageFile: IStorageFile, extension, fullType, source?) {
			let storageId = storageFile.id;

			let previewDriverName;
			if (source) {
				if (detecterHelper.isYoutubeUrl(source)) {
					previewDriverName = 'youtubeThumbnail';
				}
			}
			if (!fullType) {
				fullType = '';
			}
			if (!previewDriverName) {
				const splitType = fullType.split('/');
				previewDriverName = app.ms.drivers.preview[splitType[1]] ? splitType[1] : splitType[0];
			}
			if (previewDriverName === 'gif') {
				extension = 'png';
			}
			log('previewDriverName', previewDriverName);
			let previewDriver = app.ms.drivers.preview[previewDriverName] as AbstractDriver;
			if (!previewDriver) {
				return {};
			}

			try {
				if (previewDriver.isInputSupported(DriverInput.Stream)) {
					// Width-only variants used to encode the same small image three
					// times. Reuse each effective bounding size within this set.
					let sourceEdge = 0;
					if (previewDriverName === 'image' && previewDriver instanceof ImagePreviewDriver) {
						const input = storageFile.tempPath ? fs.createReadStream(storageFile.tempPath)
							: await imageResaveSpan('preview_source_open', () => this.getFileStream(storageFile.id));
						try {
							sourceEdge = await previewDriver.getSourceEdge(input);
						} finally {
							input.destroy();
						}
					}
					const renditions = new Map();
					const renderPreview = async (size: OutputSize) => {
						const key = sourceEdge ? Math.min(sourceEdge, imagePreviewEdge(size)) : size;
						if (!renditions.has(key)) {
							renditions.set(key, await this.getContentPreviewStorageFile(storageFile, previewDriver, {extension, size}));
						}
						return renditions.get(key);
					};
					const {storageFile: mediumFile, type, extension: resultExtension} = await renderPreview(OutputSize.Medium);

					let smallFile;
					if (previewDriver.isOutputSizeSupported(OutputSize.Small)) {
						smallFile = await renderPreview(OutputSize.Small);
						smallFile = smallFile.storageFile;
					}

					let largeFile;
					if (previewDriver.isOutputSizeSupported(OutputSize.Large)) {
						largeFile = await renderPreview(OutputSize.Large);
						largeFile = largeFile.storageFile;
					}

					return {
						smallPreviewStorageId: smallFile ? smallFile.id : null,
						smallPreviewSize: smallFile ? smallFile.size : null,
						largePreviewStorageId: largeFile ? largeFile.id : null,
						largePreviewSize: largeFile ? largeFile.size : null,
						mediumPreviewStorageId: mediumFile.id,
						mediumPreviewSize: mediumFile.size,
						previewMimeType: type,
						previewExtension: resultExtension
					};
				} else if (previewDriver.isInputSupported(DriverInput.Content)) {
					log('preview DriverInput.Content');
					const data = await app.ms.storage.getFileData(storageId);
					log('getFileData');

					const {content: mediumData, type, extension: resultExtension, notChanged: mediumNotChanged} = await previewDriver.processByContent(data, {
						extension,
						size: OutputSize.Medium
					});
					log('processByContent');
					const mediumFile = mediumNotChanged ? storageFile : await app.ms.storage.saveFileByData(mediumData);
					log('mediumFile saveFileByData');

					let smallFile;
					if (previewDriver.isOutputSizeSupported(OutputSize.Small)) {
						const {content: smallData, notChanged: smallNotChanged} = await previewDriver.processByContent(data, {extension, size: OutputSize.Small});
						smallFile = smallNotChanged ? storageFile : await app.ms.storage.saveFileByData(smallData);
					}
					log('smallFile saveFileByData');

					let largeFile;
					if (previewDriver.isOutputSizeSupported(OutputSize.Large)) {
						const {content: largeData, notChanged: largeNotChanged} = await previewDriver.processByContent(data, {extension, size: OutputSize.Large});
						largeFile = largeNotChanged ? storageFile : await app.ms.storage.saveFileByData(largeData);
					}
					log('largeFile saveFileByData');

					return {
						smallPreviewStorageId: smallFile ? smallFile.id : null,
						smallPreviewSize: smallFile ? smallFile.size : null,
						largePreviewStorageId: largeFile ? largeFile.id : null,
						largePreviewSize: largeFile ? largeFile.size : null,
						mediumPreviewStorageId: mediumFile.id,
						mediumPreviewSize: mediumFile.size,
						previewMimeType: type,
						previewExtension: resultExtension
					};
				} else if (previewDriver.isInputSupported(DriverInput.Source)) {
					const {content: resultData, path, extension: resultExtension, type} = await previewDriver.processBySource(source, {});
					let storageFile;
					if (path) {
						storageFile = await app.ms.storage.saveFileByPath(path);
					} else {
						storageFile = await app.ms.storage.saveFileByData(resultData);
					}

					//TODO: other sizes?
					return {
						smallPreviewStorageId: null,
						smallPreviewSize: null,
						largePreviewStorageId: null,
						largePreviewSize: null,
						mediumPreviewStorageId: storageFile.id,
						mediumPreviewSize: storageFile.size,
						previewMimeType: type,
						previewExtension: resultExtension
					};
				}
			} catch (e) {
				console.error('getContentPreviewStorageFile error', e);
				return {};
			}
			throw new Error(previewDriver + "_preview_driver_input_not_found");
		}

		async getContentPreviewStorageFile(storageFile: IStorageFile, previewDriver, options): Promise<any> {
			if (app.ms.storage.isStreamAddSupport()) {
				const inputStream = await imageResaveSpan('preview_source_open', () => this.getFileStream(storageFile.id));
				options.onError = (err) => {
					throw err;
				};
				log('getContentPreviewStorageFile stream', options);
				const {stream: resultStream, type, extension} = await previewDriver.processByStream(inputStream, options);

				const previewFile = await imageResaveSpan('storage_write', () => app.ms.storage.saveFileByData(resultStream));
				log('getContentPreviewStorageFile stream storageFile', previewFile);

				let properties;
				if (options.getProperties && app.ms.drivers.metadata[type.split('/')[0]]) {
					const propertiesStream = await this.getFileStream(previewFile.id);
					log('getContentPreviewStorageFile stream propertiesStream');
					properties = await app.ms.drivers.metadata[type.split('/')[0]].processByStream(propertiesStream);
				}
				log('getContentPreviewStorageFile stream properties', properties);

				return {storageFile: previewFile, type, extension, properties};
			} else {
				if (!storageFile.tempPath) {
					storageFile.tempPath = `/tmp/` + (await commonHelper.random()) + '-' + new Date().getTime() + (options.extension ? '.' + options.extension : '');
					const data: any = new BufferListStream(await app.ms.storage.getFileData(storageFile.id));
					//TODO: find more efficient way to store content from IPFS to fs
					await new Promise((resolve, reject) => {
						data.pipe(fs.createWriteStream(storageFile.tempPath)).on('close', () => resolve(true)).on('error', reject);
					})
					storageFile.emitFinish = () => {
						fs.unlinkSync(storageFile.tempPath);
					};
				}
				log('fs.existsSync(storageFile.tempPath)', fs.existsSync(storageFile.tempPath));
				log('getContentPreviewStorageFile: path', options);
				const {path: previewPath, type, extension} = await previewDriver.processByPathWrapByPath(storageFile.tempPath, options);

				log('previewPath', previewPath);
				const previewFile = await app.ms.storage.saveFileByPath(previewPath);
				const storageContentStat = await app.ms.storage.getFileStat(previewFile.id);
				previewFile.size = storageContentStat.size;
				log('previewFile.size', previewFile.size);
				log('getContentPreviewStorageFile path storageFile', previewFile);

				let properties;
				if (options.getProperties && app.ms.drivers.metadata[type.split('/')[0]]) {
					log('getContentPreviewStorageFile path propertiesStream');
					properties = await app.ms.drivers.metadata[type.split('/')[0]].processByStream(fs.createReadStream(previewPath));
				}
				log('getContentPreviewStorageFile path properties', properties);

				fs.unlinkSync(previewPath);

				return {storageFile: previewFile, type, extension, properties};
			}
		}

		async prepareStorageFileAndGetPreview(storageFile: IStorageFile, extension, fullType) {
			log('prepareStorageFileAndGetPreview');
			if (commonHelper.isVideoType(fullType)) {
				const videoThumbnailDriver = app.ms.drivers.preview['videoThumbnail'];
				const {storageFile: imageFile, extension: imageExtension, type: imageType, properties} = await this.getContentPreviewStorageFile(storageFile, videoThumbnailDriver, {
					extension,
					getProperties: true
				});

				return {
					storageFile: imageFile,
					extension: imageExtension,
					fullType: imageType,
					properties: pick(properties, ['width', 'height'])
				}
			} else {
				return {storageFile, extension, fullType};
			}
		}

		async updateExistsContentMetadata(userId: number, content: IContent, options) {
			const propsToUpdate = ['view'];
			const isRaw = !!this.getDriverNameAndParams(options).raw;
			if (isRaw || (content.mediumPreviewStorageId && content.previewMimeType)) {
				if (propsToUpdate.some(prop => options[prop] && content[prop] !== options[prop])) {
					await app.ms.database.updateContent(content.id, pick(options, propsToUpdate));
					await this.updateContentManifest({
						...content.toJSON() as any,
						...pick(options, propsToUpdate),
					});
				}
				return;
			}
			let updateData = await this.getPreview({id: content.storageId, size: content.size}, content.extension, content.mimeType);
			if (content.userId === userId) {
				updateData = {
					...pick(options, propsToUpdate),
					...updateData,
				}
			}
			await app.ms.database.updateContent(content.id, updateData);
			return this.updateContentManifest({
				...content.toJSON() as any,
				...updateData,
			});
		}

		private async addContent(userId: number, contentData: IContent, options: { userApiKeyId? } = {}): Promise<IContent> {
			log('addContent');
			if (!contentData.userId) {
				contentData.userId = userId;
			}
			await app.callHook('content', 'beforeContentAdding', [userId, contentData, options]);

			if (!contentData.size) {
				const storageContentStat = await app.ms.storage.getFileStat(contentData.storageId);
				log('storageContentStat');

				contentData.size = storageContentStat.size;
			}

			contentData.userId = userId;
			let content;
			try {
				content = await imageResaveSpan('db_add', () => app.ms.database.addContentWithUserContentAction(contentData, {
					name: UserContentActionName.Upload,
					userId: contentData.userId,
					size: contentData.size,
					userApiKeyId: options.userApiKeyId
				}, UserLimitName.SaveContentSize));
			} catch (e) {
				if (!isUserStorageUniqueError(e, contentData)) {
					throw e;
				}
				const existsContent = await app.ms.database.getContentByStorageAndUserId(contentData.storageId, contentData.userId);
				if (!existsContent) {
					throw e;
				}
				await this.updateExistsContentMetadata(userId, existsContent, options);
				await app.callHook('content', 'existsContentAdding', [userId, existsContent, options]);
				return existsContent;
			}
			log('content');

			await app.callHook('content', 'afterContentAdding', [userId, content, options]);
			log('addUserContentAction');
			if (!contentData.manifestStorageId) {
				log('updateContentManifest');
				return imageResaveSpan('manifest', () => this.updateContentManifest(content));
			} else {
				return content;
			}
		}

		async isAutoActionAllowed(userId, funcName, funcArgs) {
			return ['saveDataAndGetStorageId'].includes(funcName);
		}

		async saveDataAndGetStorageId(userId: number, dataToSave, fileName?, options = {}) {
			return this.saveData(userId, dataToSave, fileName, options).then(c => c.storageId);
		}

		async saveData(userId: number, dataToSave, fileName, options: { view?, driver?, previews?: {content, mimeType, previewSize, driver?}[], apiKey?, userApiKeyId?, folderId?, mimeType?, path?, onProgress?, waitForPin?, properties?, forceNewContentEntity?: boolean, requirePreview?: boolean, skipFileCatalog?: boolean, chatAttachmentReservationId?: string } = {}) {
			log('saveData');
			const optimization = optimizationRequest(options.driver);
			if (optimization) {
				const watermark = optimization.watermark;
				const watermarkApplied = Boolean(watermark && options.properties?.imageWatermark?.identity === watermarkIdentity(watermark));
				options = {...options,
					driver: {name: 'imageOptimize', module: 'convert', params: {watermark, watermarkApplied, policy: optimization.policy}},
					properties: {...options.properties, ...watermarkProperties(watermark)}, requirePreview: true};
			}

			const selectedDriver = this.getDriverNameAndParams(options);
			if (selectedDriver.name === 'imageWatermark' && selectedDriver.module === 'convert') {
				options = {...options, properties: {...options.properties, ...watermarkProperties(selectedDriver)}};
			}

			await app.checkUserCan(userId, CorePermissionName.UserSaveData);

			log('checkUserCan');
			if (options.path) {
				fileName = commonHelper.getFilenameFromPath(options.path);
			}
			if (optimization) {
				fileName = String(fileName || 'image').replace(/\.[^.]+$/, '') + '.' + imageFormat(optimization.policy).extension;
			}
			//TODO: use for streams https://github.com/mscdex/busboy/issues/212
			const extensionFromName = commonHelper.getExtensionFromName(fileName);

			if (options.apiKey && !options.userApiKeyId) {
				const apiKey = await app.ms.database.getApiKeyByHash(uuidAPIKey.toUUID(options.apiKey));
				log('apiKey');
				if(!apiKey) {
					throw new Error("not_authorized");
				}
				options.userApiKeyId = apiKey.id;
			}

			if (dataToSave._bufs) {
				dataToSave = dataToSave._bufs[0];
			}

			if (dataToSave.type === "Buffer") {
				dataToSave = Buffer.from(dataToSave.data);
			}

			if (isArray(dataToSave) || isTypedArray(dataToSave)) {
				dataToSave = Buffer.from(dataToSave);
			}

			if (isNumber(dataToSave)) {
				dataToSave = dataToSave.toString(10);
			}

			let fileStream;
			if (isString(dataToSave) || isBuffer(dataToSave)) {
				fileStream = new Readable();
				fileStream._read = () => {};
				fileStream.push(dataToSave);
				fileStream.push(null);
			} else {
				fileStream = dataToSave;
			}

			let storageFile: IStorageFile;
			try {
				const {
					resultFile,
					resultMimeType: mimeType,
					resultExtension: extension,
					resultProperties
				} = await this.checkFileSizeAndSaveByStream(userId, fileStream, options.mimeType || mime.lookup(fileName) || extensionFromName, {
					extension: extensionFromName,
					driver: options.driver,
					onProgress: options.onProgress,
					waitForPin: options.waitForPin
				}).catch(e => {
					logContentStreamSaveFailure(e);
					dataToSave.emit && dataToSave.emit('end');
					dataToSave.destroy && dataToSave.destroy();
					throw e;
				});
				storageFile = resultFile;
				log('checkFileSizeAndSaveByStream extension', extension, 'mimeType', mimeType);

				let existsContent = options.forceNewContentEntity
					? null
					: await app.ms.database.getContentByStorageAndUserId(storageFile.id, userId);
				log('existsContent', !!existsContent);
				if (existsContent) {
					log(`Content ${storageFile.id} already exists in database, check preview and folder placement`);
					await this.updateExistsContentMetadata(userId, existsContent, options);
					await app.callHook('content', 'existsContentAdding', [userId, existsContent, options]);
					if (options.properties?.imageWatermark) {
						const propertiesJson = JSON.stringify({...JSON.parse(existsContent.propertiesJson || '{}'), imageWatermark: options.properties.imageWatermark});
						await app.ms.database.updateContent(existsContent.id, {propertiesJson});
						existsContent.propertiesJson = propertiesJson;
					}
					if (optimization) {
						if (existsContent.previewExtension !== 'webp') {
							const previews = await this.getPreview({id: existsContent.storageId, size: existsContent.size}, existsContent.extension, existsContent.mimeType);
							await app.ms.database.updateContent(existsContent.id, previews);
							existsContent = await this.updateContentManifest({...existsContent.toJSON(), ...previews});
						}
						await app.ms.content['publicationImages'].recordOptimizedContent(userId, existsContent, optimization.policy);
					}
					return existsContent;
				}

				log('this.addContentWithPreview(storageFile, {resultProperties', resultProperties);
				const saved = await this.addContentWithPreview(userId, storageFile, {
					extension,
					mimeType,
					storageType: ContentStorageType.IPFS,
					view: options.view || ContentView.Contents,
					storageId: storageFile.id,
					size: storageFile.size,
					name: fileName,
					propertiesJson: JSON.stringify(merge(resultProperties || {}, options.properties || {}))
				}, options);
				if (optimization) {
					await app.ms.content['publicationImages'].recordOptimizedContent(userId, saved, optimization.policy);
				}
				return saved;
			} finally {
				finishStorageFileTemp(storageFile);
				finishStorageFileTemp(fileStream);
			}
		}

		getDriverNameAndParams(options: {driver}) {
			if (!options.driver) {
				return {}
			}
			if (isObject(options.driver)) {
				return options.driver;
			}
			try {
				return JSON.parse(options.driver);
			} catch (e) {}
			return {name: options.driver}
		}

		async saveDataByUrl(userId: number, url, options: { driver?, apiKey?, userApiKeyId?, folderId?, mimeType?, name?, description?, view?, path?, onProgress?, properties? } = {}) {
			await app.checkUserCan(userId, CorePermissionName.UserSaveData);
			let {name, description, view} = options;
			if (!name) {
				if (options.path) {
					name = commonHelper.getFilenameFromPath(options.path);
				} else {
					name = last(url.split('/'))
				}
			}
			let extension = commonHelper.getExtensionFromName(options.path || url);
			let type, properties;

			if (options.apiKey && !options.userApiKeyId) {
				const apiKey = await app.ms.database.getApiKeyByHash(uuidAPIKey.toUUID(options.apiKey));
				if(!apiKey) {
					throw new Error("not_authorized");
				}
				options.userApiKeyId = apiKey.id;
			}

			let storageFile;
			const {name: driverName, params: driverParams} = this.getDriverNameAndParams(options);
			const uploadDriver = driverName && app.ms.drivers.upload[driverName] as AbstractDriver;
			if (uploadDriver && uploadDriver.isInputSupported(DriverInput.Source)) {
				const dataToSave = await this.handleSourceByUploadDriver(url, driverName, driverParams);
				type = dataToSave.type;
				const {resultFile, resultMimeType, resultExtension, resultProperties} = await this.checkFileSizeAndSaveByStream(userId, dataToSave.stream, type, {
					extension,
					driver: options.driver,
					onProgress: options.onProgress
				});
				type = resultMimeType;
				storageFile = resultFile;
				extension = resultExtension;
				properties = resultProperties;
			} else {
				const parsedSourceUrl = new URL(url);
				if (parsedSourceUrl.protocol !== 'http:' && parsedSourceUrl.protocol !== 'https:') {
					throw new Error('save_by_url_scheme_not_allowed');
				}
				const {httpAgent: sourceHttpAgent, httpsAgent: sourceHttpsAgent} = await createSafeHttpAndHttpsAgents(parsedSourceUrl.hostname, {errorPrefix: 'save_by_url'});
				const {resultFile, resultMimeType, resultExtension, resultProperties} = await axios({
					url,
					method: 'get',
					responseType: 'stream',
					proxy: false,
					maxRedirects: 0,
					httpAgent: sourceHttpAgent,
					httpsAgent: sourceHttpsAgent
				}).then((response) => {
					const {status, statusText, data, headers} = response;
					if (status !== 200) {
						throw statusText;
					}
					return this.checkFileSizeAndSaveByStream(userId, data, headers['content-type'] || mime.lookup(name) || extension, {extension, driver: options.driver});
				});
				type = resultMimeType;
				storageFile = resultFile;
				extension = resultExtension;
				properties = resultProperties;
			}

			const existsContent = await imageResaveSpan('db_lookup', () => app.ms.database.getContentByStorageAndUserId(storageFile.id, userId));
			if (existsContent) {
				await this.updateExistsContentMetadata(userId, existsContent, options);
				await app.callHook('content', 'existsContentAdding', [userId, existsContent, options]);
				return existsContent;
			}

			return this.addContentWithPreview(userId, storageFile, {
				name,
				description,
				extension,
				storageType: ContentStorageType.IPFS,
				mimeType: type,
				view: view || ContentView.Attachment,
				storageId: storageFile.id,
				size: storageFile.size,
				propertiesJson: JSON.stringify(merge(properties || {}, options.properties || {}))
			}, options, url);
		}

		async addContentWithPreview(userId: number, storageFile: IStorageFile, contentData, options, source?) {
			log('addContentWithPreview');
			try {
				let previewData = {};
				log('options.previews', options.previews);
				const isRaw = !!this.getDriverNameAndParams(options).raw;
				if (isRaw) {
					// Raw driver: store original bytes only, skip preview generation.
					log('driver raw, skip previews');
				} else if (options.previews) {
					await pIteration.forEachSeries(options.previews, async (p: any) => {
						const previewStream = isString(p.content) || isBuffer(p.content)
							? Readable.from([p.content])
							: p.content;
						const result = await this.checkFileSizeAndSaveByStream(userId, previewStream, p.mimeType, {
							waitForPin: options.waitForPin,
							driver: p.driver,
						});
						log('result', result);
						previewData[p.previewSize + 'PreviewStorageId'] = result.resultFile.id;
						previewData[p.previewSize + 'PreviewSize'] = result.resultFile.size;
						//TODO: separate previews types
						previewData['previewMimeType'] = result.resultMimeType;
						previewData['previewExtension'] = result.resultExtension;
					});
					log('previewData', previewData);
				} else {
					const {
						storageFile: forPreviewStorageFile,
						extension: forPreviewExtension,
						fullType: forPreviewFullType,
						properties
					} = await this.prepareStorageFileAndGetPreview(storageFile, contentData.extension, contentData.mimeType);
					log('getPreview');
					previewData = await imageResaveSpan('preview_total', () => this.getPreview(forPreviewStorageFile, forPreviewExtension, forPreviewFullType, source));
					if (properties) {
						contentData.propertiesJson = JSON.stringify(merge(
							{},
							parseContentPropertiesJson(contentData.propertiesJson),
							properties
						));
					}
				}

				if (options.requirePreview && (!previewData['mediumPreviewStorageId'] || !String(previewData['previewMimeType'] || '').startsWith('image/'))) {
					throw new Error('content_required_preview_failed');
				}
				return await this.addContent(userId, {
					...contentData,
					...previewData
				}, options);
			} finally {
				finishStorageFileTemp(storageFile);
			}
		}

		async saveDirectoryToStorage(userId: number, dirPath, options: { userApiKeyId? } = {}) {
			const resultFile = await app.ms.storage.saveDirectory(dirPath);
			return this.addContentWithPreview(userId, resultFile, {
				extension: 'none',
				mimeType: 'directory',
				storageType: ContentStorageType.IPFS,
				view: ContentView.Contents,
				storageId: resultFile.id,
				size: getDirSize(dirPath),
			}, options);
		}

		private async checkFileSizeAndSaveByStream(userId: number, stream, mimeType, options: any = {}): Promise<any> {
			let properties, extension = (options.extension || last(mimeType.split('/')) || '').toLowerCase();
			const isRaw = !!this.getDriverNameAndParams(options).raw;

			return new Promise(async (resolve, reject) => {
				if (commonHelper.isVideoType(mimeType) && !isRaw) {
					log('videoToStreamable processByStream');
					// Snapshot memory around video transcoding to measure its cost.
					// ffmpeg runs as a child process, so its footprint shows up in
					// systemFreeMb rather than this process's rss/heap.
					recordMemorySnapshot('video:transcode:before', {mimeType, extension});
					const convertResult = await app.ms.drivers.convert['videoToStreamable'].processByStream(stream, {
						extension: extension,
						onProgress: options.onProgress,
						onError: reject
					});
					stream = convertResult.stream;
					extension = convertResult.extension;
					mimeType = convertResult.type;
					properties = {duration: convertResult['duration']};
					recordMemorySnapshot('video:transcode:after', {mimeType, extension, processed: convertResult['processed']});
				}

				const sizeRemained = await imageResaveSpan('quota_lookup', () => app.getUserLimitRemained(userId, UserLimitName.SaveContentSize));

				if (sizeRemained !== null) {
					log('sizeRemained', sizeRemained);
					if (sizeRemained < 0) {
						return reject("limit_reached");
					}
					log('sizeRemained', sizeRemained);
					let streamSize = 0;
					const sizeCheckStream = new Transform({
						transform: function (chunk, encoding, callback) {
							streamSize += chunk.length;
							log('streamSize', streamSize);
							if (streamSize >= sizeRemained) {
								logContentLimitReached(userId, streamSize, sizeRemained);
								try {
									stream.destroy(new Error('limit_reached'));
									sizeCheckStream.destroy(new Error('limit_reached'));
								} catch (e) {log('error', e);}
								reject("limit_reached");
								return callback(new Error('limit_reached'), null);
							} else {
								callback(null, chunk);
							}
						}
					});
					sizeCheckStream.on('error', reject);

					stream = stream.pipe(sizeCheckStream);
				}
				stream.on('error', reject);
				this.saveFileByStream(stream, mimeType, options, properties, extension, reject, resolve).catch(reject);
			});
		}
		
		private async saveFileByStream(stream, mimeType, options, properties, extension, onError, onSuccess) {
			const {name: driverName, params: driverParams, module: driverModule} = this.getDriverNameAndParams(options);
			const isConvertDriver = !!(driverName && driverModule === 'convert');

			const storageOptions = {
				waitForPin: options.waitForPin
			};
			log('saveFileByStream driverName', driverName);

			const propertiesPromise = new Promise(async (resolve) => {
				log('mimeType', mimeType);
				if (startsWith(mimeType, 'image') && !isConvertDriver) {
					properties = await app.ms.drivers.metadata['image'].processByStream(stream, {onError});
					// log('metadata processByStream', properties);
				}
				resolve();
			});

			if (isConvertDriver) {
				const convertResult = await app.ms.drivers.convert[driverName].processByStream(stream, {
					...driverParams,
					inputExtension: extension,
					inputMimeType: mimeType,
					onError
				});
				stream = convertResult.stream;
				if (convertResult.type) {
					mimeType = convertResult.type;
				}
				if (convertResult.extension) {
					extension = convertResult.extension;
				}
			}

			let resultFile: IStorageFile;
			if (driverName === 'archive') {
				log('upload archive processByStream');
				const uploadResult = await app.ms.drivers.upload['archive'].processByStream(stream, {
					...driverParams,
					onProgress: options.onProgress,
					extension,
					onError
				});
				if (!uploadResult) {
					return; // onError handled
				}
				try {
					log('saveDirectory', uploadResult['tempPath'] + '/');
					resultFile = await app.ms.storage.saveDirectory(uploadResult['tempPath'] + '/', storageOptions);
				} finally {
					if (uploadResult['emitFinish']) {
						uploadResult['emitFinish']();
					}
				}
				mimeType = 'directory';
				extension = 'none';
				log('uploadResult', uploadResult);
				resultFile.size = uploadResult['size'];
			} else {
				log('app.ms.storage.isStreamAddSupport()', app.ms.storage.isStreamAddSupport());
				if (app.ms.storage.isStreamAddSupport()) {
					resultFile = await imageResaveSpan('storage_write', () => app.ms.storage.saveFileByData(stream, storageOptions));
				} else {
					const uploadResult = await app.ms.drivers.upload['file'].processByStream(stream, {
						extension,
						onProgress: options.onProgress,
						onError
					});
					log('saveFileByPath(uploadResult.tempPath)', uploadResult['tempPath']);
					try {
						resultFile = await imageResaveSpan('storage_write', () => app.ms.storage.saveFileByPath(uploadResult['tempPath'], storageOptions));
					} catch (e) {
						if (uploadResult['emitFinish']) {
							uploadResult['emitFinish']();
						}
						throw e;
					}
					resultFile.tempPath = uploadResult['tempPath'];
					resultFile.emitFinish = uploadResult['emitFinish'];
				}
				// get actual size from fileStat. Sometimes resultFile.size is bigger than fileStat size
				delete resultFile.size;
			}

			if (!resultFile.size) {
				resultFile.size = await imageResaveSpan('storage_stat', () => this.getFileSize(resultFile.id));
				log('resultFile.size', resultFile.size);
			}

			await propertiesPromise;
			if (isConvertDriver && startsWith(mimeType, 'image')) {
				let propertiesStream;
				if (resultFile.tempPath) {
					propertiesStream = fs.createReadStream(resultFile.tempPath);
				} else {
					propertiesStream = await this.getFileStream(resultFile.id);
				}
				properties = await app.ms.drivers.metadata['image'].processByStream(propertiesStream, {onError});
			}

			onSuccess({
				resultFile: resultFile,
				resultMimeType: mimeType,
				resultExtension: extension,
				resultProperties: properties
			});
		}

		async handleSourceByUploadDriver(sourceLink, driver, params = {}) {
			const uploadDriver = app.ms.drivers.upload[driver] as AbstractDriver;
			if (!uploadDriver) {
				throw new Error(driver + "_upload_driver_not_found");
			}
			if (!uploadDriver.supportedInputs.includes(DriverInput.Source)) {
				throw new Error(driver + "_upload_driver_input_not_correct");
			}
			return uploadDriver.processBySource(sourceLink, params);
		}

		async getActorContentByObject(userId, contentObject) {
			if (!helpers.hasId(userId)) {
				return null;
			}
			if (contentObject.manifestStorageId) {
				const dbContent = await app.ms.database.getContentByManifestAndUserId(contentObject.manifestStorageId, userId);
				if (dbContent) {
					return dbContent;
				}
			}
			if (contentObject.storageId) {
				const dbContent = await app.ms.database.getContentByStorageAndUserId(contentObject.storageId, userId);
				if (dbContent) {
					return dbContent;
				}
			}
			return null;
		}

		async getSharedContentByObject(contentObject) {
			if (contentObject.manifestStorageId) {
				const dbContent = await app.ms.database.getSharedContentByManifestId(contentObject.manifestStorageId);
				if (dbContent) {
					return dbContent;
				}
			}
			if (contentObject.storageId) {
				const dbContent = await app.ms.database.getSharedContentByStorageId(contentObject.storageId);
				if (dbContent) {
					return dbContent;
				}
			}
			return null;
		}

		async createContentByRemoteStorageId(userId, manifestStorageId, options: { groupId?, userApiKeyId? } = {}) {
			const dbContent = helpers.hasId(userId)
				? await app.ms.database.getContentByManifestAndUserId(manifestStorageId, userId)
				: await app.ms.database.getSharedContentByManifestId(manifestStorageId);
			if (dbContent) {
				await syncContentManifestStorageObject(app, dbContent);
				return dbContent;
			}

			const contentObject: IContent = await app.ms.entityJsonManifest.manifestIdToDbObject(manifestStorageId, 'content');
			contentObject.isRemote = true;
			contentObject.manifestStorageId = contentObject.manifestStorageId || manifestStorageId;
			await syncContentManifestStorageObject(app, contentObject);
			return this.createContentByObject(userId, contentObject, options);
		}

		async createContentByObject(userId, contentObject, options?: { groupId?, userApiKeyId? }) {
			const dbContent = helpers.hasId(userId)
				? await this.getActorContentByObject(userId, contentObject)
				: await this.getSharedContentByObject(contentObject);
			if (dbContent) {
				return dbContent;
			}
			if (!helpers.hasId(userId)) {
				throw new Error('content_actor_required');
			}
			return this.addContent(userId, contentObject, options);
		}

		async getFileSize(dataPath, content) {
			let dataSize = content ? content.size : null;
			// if (!dataSize) {
			//   log('dataSize is null', dataPath, dataSize);
			//TODO: check if some size not correct
			const stat = await app.ms.storage.getFileStat(dataPath);
			if (!stat) {
				return null;
			}
			dataSize = stat.size;
			return dataSize;
		}

		async getDataPath(dataPath, req, res) {
			dataPath = trimStart(dataPath, '/')
			log('dataPath', dataPath);

			let splitPath = dataPath.split('.');
			log('isFileCidHash', splitPath[0], ipfsHelper.isFileCidHash(splitPath[0]));
			if (ipfsHelper.isFileCidHash(splitPath[0])) {
				// cut extension, TODO: use regex
				dataPath = splitPath[0];
			}

			const cid = dataPath.split('/')[0];
			if (ipfsHelper.isAccountCidHash(cid)) {
				dataPath = dataPath.replace(cid, await app.ms.staticId.resolveStaticId(cid));
			}
			const separator = dataPath.indexOf('/');
			if (separator > 0) {
				const root = dataPath.slice(0, separator);
				const directory = await app.ms.staticSiteGenerator?.managedDirectoryPath?.(root, dataPath.slice(separator));
				if (directory) {
					// Under a gateway prefix the browser must resolve ../ relative to a folder.
					// At a domain root the same paths work at the original slashless URL.
					if (!dataPath.endsWith('/') && /^\/?(?:ipfs|ipns|content-data)\//.test(req.route)) {
						const queryAt = req.route.indexOf('?');
						const query = queryAt < 0 ? '' : req.route.slice(queryAt);
						const name = directory.split('/').at(-2);
						res.writeHead(308, {Location: './' + encodeURIComponent(name) + '/' + query, 'Cache-Control': 'no-cache'});
						res.stream.end();
						return null;
					}
					return root + directory;
				}
			}
			return dataPath;
		}

		async getFileStreamForApiRequest(req, res, dataPath, context: StorageReadContext = {}) {
			app.ms.api.setStorageHeaders(res);

			dataPath = context?.publication ? dataPath : await this.getDataPath(dataPath, req, res);
			if (dataPath === null) return;
			let range = req.headers['range'];
			const {storageId, content} = await this.getSharedStorageMetadataForPath(dataPath, context);
			const storageResponseHeaders = content ? {} : await authorizedStorageHeaders(storageId, context);
			if (!storageResponseHeaders) {
				res.setHeader('Cache-Control', 'no-store');
				return sendApiProblem(res, new ApiProblemError(423, 'content_locked', 'Content locked', 'The supplied storage ID is not publicly readable.'), req.requestId);
			}

			if (!range) {
				dataPath = this.prepareContentStoragePathResponse(res, dataPath, content);
				const fileStat = await getGatewayFileStat(dataPath);
				log('getFileStat', fileStat);
				if (!fileStat) {
					res.setHeader('Cache-Control', 'no-store');
					return sendApiProblem(res, new ApiProblemError(404, 'content_not_found', 'Content not found', 'No readable content exists for the supplied storage ID.'), req.requestId);
				}
				const status = await this.writeGatewayFileHeaders(req, res, dataPath, content, fileStat, storageResponseHeaders, context);
				if (status === 304) {
					return res.stream.end();
				}
				const firstByte = startGatewayTimer('firstByte');
				return this.getFileStream(dataPath).then((stream) => {
					if (gatewayTiming.enabled) {
						stream.once('data', firstByte);
					}
					pipeStorageStream(stream, res);
				});
			}

			dataPath = this.prepareContentStorageDataPath(dataPath, content);
			const fileStat = await getGatewayFileStat(dataPath);
			if (!fileStat) {
				res.setHeader('Cache-Control', 'no-store');
				return sendApiProblem(res, new ApiProblemError(404, 'content_not_found', 'Content not found', 'No readable content exists for the supplied storage ID.'), req.requestId);
			}
			const dataSize = fileStat.size;
			log('dataSize', dataSize);

			let chunkSize = 1024 * 1024;
			if(dataSize > chunkSize * 2) {
				chunkSize = Math.ceil(dataSize * 0.25);
			}

			range = parseByteRange(range, dataSize, chunkSize);
			if (!range) {
				res.writeHead(416, {
					'Content-Range': `bytes */${dataSize}`,
					'Accept-Ranges': 'bytes',
					'Cross-Origin-Resource-Policy': 'cross-origin'
				});
				return res.stream.end();
			}

			const contentLength = range.end - range.start + 1;

			const fileStreamOptions = {
				offset: range.start,
				length: contentLength
			};

			const {mimeType} = await this.gatewayFileMetadata(dataPath, content, fileStat, storageResponseHeaders, context);
			const firstByte = startGatewayTimer('firstByte');
			return this.getFileStream(dataPath, fileStreamOptions).then((stream) => {
				if (gatewayTiming.enabled) {
					stream.once('data', firstByte);
				}
				if (log.enabled) {
					let resultLength = 0;
					stream.on('data', (data) => {
						resultLength += data.length;
					});
					stream.on('end', () => {
						log('range.start', range.start, 'contentLength', contentLength, 'resultLength ', resultLength, 'dataSize', dataSize);
					});
				}

				res.writeHead(206, {
					// 'Cache-Control': 'no-cache, no-store, must-revalidate',
					// 'Pragma': 'no-cache',
					// 'Expires': 0,
					...storageResponseHeaders,
					...gatewaySecurityHeaders(mimeType, dataPath, storageResponseHeaders),
					'Cross-Origin-Resource-Policy': 'cross-origin',
					'Content-Type': mimeType,
					'Accept-Ranges': 'bytes',
					'Content-Range': 'bytes ' + range.start + '-' + range.end + '/' + dataSize,
					'Content-Length': contentLength
				});
				pipeStorageStream(stream, res);
			});
		}

		async getContentHead(req, res, hash, context: StorageReadContext = {}) {
			app.ms.api.setDefaultHeaders(res);
			let dataPath = context?.publication ? hash : await this.getDataPath(hash, req, res);
			if (dataPath === null) return;
			const {storageId, content} = await this.getSharedStorageMetadataForPath(dataPath, context);
			const storageResponseHeaders = content ? {} : await authorizedStorageHeaders(storageId, context);
			if (!storageResponseHeaders) {
				res.writeHead(423, {'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'cross-origin'});
				return res.stream.end();
			}

			dataPath = this.prepareContentStoragePathResponse(res, dataPath, content);
			const fileStat = await getGatewayFileStat(dataPath);
			if (!fileStat) {
				res.writeHead(404, {'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'cross-origin'});
				return res.stream.end();
			}
			await this.writeGatewayFileHeaders(req, res, dataPath, content, fileStat, storageResponseHeaders, context);
			res.stream.end();
		}

		async gatewayFileMetadata(dataPath, content, fileStat, storageHeaders, context: StorageReadContext) {
			const imageSha256 = context.publication?.imageSha256;
			const fileId = fileStat.cid && ipfsHelper.cidToIpfsHash(fileStat.cid);
			// Use the publication path for owner files and verified editor images.
			// Identical bytes in unrelated uploads must not determine their MIME.
			const kind = storageHeaders['X-Geesome-Site-Kind'];
			if (imageSha256 || kind === 'owner-page' || kind === 'owner-resource') {
				return {fileId, content: null, mimeType: this.getContentStorageMimeType(dataPath, null), sha256: imageSha256};
			}
			if (fileId && fileId !== content?.storageId && !this.isContentPreviewStoragePath(content, fileId)) {
				const done = startGatewayTimer('fileMetadata');
				content = await app.ms.database.getSharedStorageMetadataByStorageId(fileId, {includePreviews: true});
				done();
			}
			const resolved = fileId || dataPath;
			const preview = this.isContentPreviewStoragePath(content, resolved);
			const mimeType = (preview ? content.previewMimeType : content?.mimeType) || this.getContentStorageMimeType(dataPath, null);
			const sha256 = content?.storageId === resolved ? content.sha256 : undefined;
			// A registered root bypasses authorization hooks. Resolve overlaps only
			// for HTML documents, after determining the actual file MIME.
			if (mimeType.split(';', 1)[0].trim().toLowerCase() === 'text/html'
				&& !context.publication && !storageHeaders['Content-Security-Policy']
				&& !isPublishedAppStorageId(dataPath.split('/')[0])) {
				const policy = await app.ms.staticSiteGenerator?.generatedDocumentHeaders?.(dataPath, context);
				if (policy) {
					Object.assign(storageHeaders, policy);
					if (policy['cache-control'] === 'no-cache') {
						const validator = createHash('sha256').update(JSON.stringify([dataPath, fileId, policy])).digest('hex');
						storageHeaders.ETag = `"${validator}"`;
					}
				}
			}
			return {fileId, content, mimeType, sha256};
		}

		async writeGatewayFileHeaders(req, res, dataPath, content, fileStat, storageHeaders, context: StorageReadContext) {
			const metadata = await this.gatewayFileMetadata(dataPath, content, fileStat, storageHeaders, context);
			const {fileId} = metadata;
			const headers = this.getIpfsHashHeadersObj(metadata, dataPath, fileStat.size, storageHeaders);
			// Generated documents already carry a validator bound to their delivery policy.
			if (storageHeaders['cache-control'] === 'no-store') {
				delete headers.ETag;
			} else if (storageHeaders['cache-control'] === 'no-cache') {
				// The resolved path includes the immutable root CID and distinguishes sibling files.
				const validator = fileId || createHash('sha256').update(dataPath).digest('hex');
				// A 304 retains the cached CSP. Force a new document on either policy transition.
				const kind = storageHeaders['X-Geesome-Site-Kind'];
				const suffix = kind === 'independent-page' ? '-independent'
					: kind === 'owner-page' || kind === 'owner-resource' ? '-' + kind : '';
				headers.ETag = storageHeaders.ETag || `"${validator}${suffix}"`;
				const condition = req.headers?.['if-none-match'];
				if (!req.headers?.range && typeof condition === 'string' && (condition.trim() === '*'
					|| condition.split(',').some(tag => tag.trim().replace(/^W\//, '') === headers.ETag))) {
					delete headers['Content-Length'];
					delete headers['Content-Digest'];
					res.writeHead(304, headers);
					return 304;
				}
			}
			log('headers', headers);
			res.writeHead(200, headers);
			return 200;
		}

		getIpfsHashHeadersObj({content, mimeType, sha256}, dataPath, dataSize, extraHeaders) {
			const contentData = {};
			if (mimeType) {
				contentData['Content-Type'] = mimeType;
			}
			if (dataSize || dataSize === 0) {
				contentData['Content-Length'] = dataSize;
				contentData['x-ipfs-datasize'] = dataSize;
			}
			const storageId = content?.storageId || dataPath.split('/')[0];
			if (sha256 && /^[a-f0-9]{64}$/i.test(sha256)) {
				contentData['Content-Digest'] = `sha-256=:${Buffer.from(sha256, 'hex').toString('base64')}:`;
			}
			return {
				...contentData,
				'cache-control': 'public, max-age=31536000, immutable',
				...extraHeaders,
				...gatewaySecurityHeaders(mimeType, dataPath, extraHeaders),
				'Accept-Ranges': 'bytes',
				'Cross-Origin-Resource-Policy': 'cross-origin',
				'ETag': `"${storageId}"`,
				'X-Geesome-Storage-Id': storageId,
				'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
				'x-ipfs-path': dataPath,
				'x-ipfs-roots': last(dataPath.split('/')),
				'x-ipfs-gateway-host': 'ipfs-bank12-am6', // TODO: get this values from ipfs node
				'x-ipfs-pop': 'ipfs-bank12-am6',
				'x-ipfs-lb-pop': 'gateway-bank2-am6',
				'x-proxy-cache': 'MISS',
				'timing-allow-origin': '*'
			}
		}

		async getSharedStorageMetadataForPath(dataPath, context?: StorageReadContext) {
			// A published directory must go through its own access and header hooks
			// even when another content record happens to share its CID.
			if (context?.publication) {
				const storageId = context.publication.storageId;
				if (!dataPath.startsWith(storageId + '/')) {
					throw Error('site_publication_mismatch');
				}
				return {storageId, content: null};
			}
			const done = startGatewayTimer('metadata');
			let storageId = dataPath;
			let content = await app.ms.database.getSharedStorageMetadataByStorageId(storageId, {includePreviews: true});
			if (!content && dataPath.split('/').length > 1) {
				storageId = dataPath.split('/')[0];
				content = await app.ms.database.getSharedStorageMetadataByStorageId(storageId, {includePreviews: true});
			}
			done();
			return {storageId, content};
		}

		prepareContentStoragePathResponse(res, dataPath, content) {
			const preparedDataPath = this.prepareContentStorageDataPath(dataPath, content);
			const contentType = this.getContentStorageMimeType(content ? dataPath : preparedDataPath, content);
			log('contentType', contentType);
			if (contentType) {
				res.setHeader('Content-Type', contentType);
			}
			for (const [name, value] of Object.entries(getContentServingSecurityHeaders(contentType))) {
				res.setHeader(name, value);
			}
			return preparedDataPath;
		}

		prepareContentStorageDataPath(dataPath, content) {
			if (!content) {
				const storagePath = String(dataPath);
				if (isPublishedAppStorageRootPath(storagePath) || storagePath.endsWith('/')) {
					return storagePath.replace(/\/+$/, '') + '/index.html';
				}
			}
			if (content?.mimeType === ContentMimeType.Directory && !(last(dataPath.split('/')) as string).includes('.')) {
				return dataPath.replace(/\/+$/, '') + '/index.html';
			}
			return dataPath;
		}

		getContentStorageMimeType(dataPath, content) {
			if (content) {
				return content.storageId === dataPath ? content.mimeType : content.previewMimeType;
			}
			if (dataPath.endsWith('.js')) {
				return 'text/javascript';
			}
			const mimeType = mime.lookup(dataPath);
			if (mimeType) {
				return mimeType;
			}
			return '';
		}

		isContentPreviewStoragePath(content, dataPath) {
			if (!content || content.storageId === dataPath) {
				return false;
			}
			return [
				content.largePreviewStorageId,
				content.mediumPreviewStorageId,
				content.smallPreviewStorageId,
				content.previewStorageId
			].includes(dataPath);
		}
	}

	return new ContentModule();
}

function logContentStreamSaveFailure(error) {
	helpers.logDebug(log, () => ['checkFileSizeAndSaveByStream', getContentErrorMessage(error)]);
}

function logContentLimitReached(userId, streamSize, sizeRemained) {
	helpers.logDebug(log, () => [
		'limit_reached',
		{
			userId,
			streamSize,
			sizeRemained
		}
	]);
}

function getContentErrorMessage(error) {
	if (!error) {
		return null;
	}
	if (error.message) {
		return error.message;
	}
	return String(error);
}

function finishStorageFileTemp(storageFile) {
	if (!storageFile || !storageFile.emitFinish) {
		return;
	}
	const emitFinish = storageFile.emitFinish;
	storageFile.emitFinish = null;
	try {
		emitFinish();
	} catch (e) {
		log('storage temp cleanup failed', e);
	}
}

function getContentTombstoneRetentionOptions(options: any = {}) {
	const retentionDays = parseNonNegativeInteger(options.retentionDays, contentTombstoneRetentionDays);
	const cutoff = getContentTombstoneRetentionCutoff(retentionDays);
	return {retentionDays, cutoff};
}

function parseNonNegativeInteger(value, fallback) {
	const parsed = Number.parseInt(value as any, 10);
	if (!Number.isFinite(parsed) || parsed < 0) {
		return fallback;
	}
	return parsed;
}

function getContentTombstoneRetentionCutoff(retentionDays, now = new Date()) {
	const nowDate = getDateOrNow(now);
	return new Date(nowDate.getTime() - retentionDays * 24 * 60 * 60 * 1000);
}

function getDateOrNow(value) {
	const date = new Date(value || Date.now());
	if (!Number.isFinite(date.getTime())) {
		return new Date();
	}
	return date;
}

async function getContentTombstonePurgeCandidateRows(app: IGeesomeApp, contents, cutoff) {
	const rows = [];
	for (const content of contents) {
		rows.push(await getContentTombstonePurgeCandidateRow(app, content, cutoff));
	}
	return rows;
}

async function getContentTombstonePurgeCandidateRow(app: IGeesomeApp, content, cutoff) {
	const [safety, storageState] = await Promise.all([
		app.ms.database.getContentDeleteSafety(content),
		getContentTombstoneStorageState(app, content),
	]);
	const retentionExpired = isContentTombstoneRetentionExpired(content, cutoff);
	const purgeBlockers = getContentTombstonePurgeBlockers(safety, storageState, retentionExpired);
	return {
		content,
		safety,
		retentionExpired,
		storageExists: storageState.exists,
		storageCheckError: storageState.errorMessage,
		safeToPurge: purgeBlockers.length === 0,
		purgeBlockers,
	};
}

async function getContentTombstoneStorageState(app: IGeesomeApp, content) {
	if (!content?.storageId) {
		return {exists: false, errorMessage: null};
	}
	try {
		await app.ms.storage.getFileStat(content.storageId);
		return {exists: true, errorMessage: null};
	} catch (e) {
		if (isMissingStorageObjectError(e)) {
			return {exists: false, errorMessage: getContentErrorMessage(e)};
		}
		return {exists: undefined, errorMessage: getContentErrorMessage(e)};
	}
}

function isContentTombstoneRetentionExpired(content, cutoff) {
	const deletedAt = getValidDate(content?.deletedAt);
	if (!deletedAt) {
		return false;
	}
	return deletedAt.getTime() <= cutoff.getTime();
}

function getValidDate(value) {
	const date = new Date(value);
	if (!Number.isFinite(date.getTime())) {
		return null;
	}
	return date;
}

function getContentTombstonePurgeBlockers(safety, storageState, retentionExpired) {
	const blockers = safety.contentBlockers.map((blocker) => `content:${blocker.key}`);
	if (!retentionExpired) {
		blockers.push('retention_active');
	}
	if (storageState.exists === true) {
		blockers.push('storage_exists');
	}
	if (storageState.exists === undefined) {
		blockers.push('storage_check_failed');
	}
	return blockers;
}

function isMissingStorageObjectError(e) {
	const message = getContentErrorMessage(e)?.toLowerCase() || '';
	return message.includes('not found') ||
		message.includes('not exist') ||
		message.includes('no such') ||
		message.includes('missing');
}

async function syncContentManifestStorageObject(app: IGeesomeApp, contentObject) {
	const storageObjectData = getContentManifestStorageObjectData(contentObject);
	if (!storageObjectData) {
		return null;
	}
	return app.ms.database.syncStorageObjectForContent(storageObjectData);
}

function getContentManifestStorageObjectData(contentObject) {
	const contentData = toContentPlainObject(contentObject);
	if (!contentData?.storageId || !contentData?.manifestStorageId) {
		return null;
	}

	const storageObjectData: Record<string, any> = {
		storageId: contentData.storageId,
		identityType: contentManifestStorageObjectIdentityType,
		identityId: contentData.manifestStorageId,
		identityUrl: getStorageObjectIdentityUrl(contentData.manifestStorageId)
	};
	contentManifestStorageObjectFields.forEach((field) => {
		if (!isUndefined(contentData[field])) {
			storageObjectData[field] = contentData[field];
		}
	});
	if (contentData.isPinned === true) {
		storageObjectData.isPinned = true;
	}

	const identityUpdatedAt = getContentManifestStorageObjectIdentityUpdatedAt(contentData);
	if (identityUpdatedAt) {
		storageObjectData.identityUpdatedAt = identityUpdatedAt;
	}
	return storageObjectData;
}

function getContentManifestStorageObjectIdentityUpdatedAt(contentData) {
	const date = getValidDate(contentData.updatedAt || contentData.createdAt);
	if (!date) {
		return undefined;
	}
	return date;
}

function getStorageObjectIdentityUrl(manifestStorageId) {
	return `ipfs://${manifestStorageId}`;
}

function toContentPlainObject(content) {
	if (!content) {
		return null;
	}
	if (typeof content.toJSON === 'function') {
		return content.toJSON();
	}
	return content;
}

interface IStorageFile {
	size,
	id,
	tempPath?,
	emitFinish?
}
