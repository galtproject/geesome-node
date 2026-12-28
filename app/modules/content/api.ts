import {serveDomain} from '../staticSiteGenerator/domainGateway.js';
import {videoWatermarkRequest} from '../drivers/convert/videoWatermark.js';
import {ContentResave} from './resave.js';
import {optimizationRequest} from '../drivers/convert/imageOptimize.js';
import _ from 'lodash';
import debug from 'debug';
import {CorePermissionName, UserLimitName} from "../database/interface.js";
import IGeesomeContentModule from "./interface.js";
import {IGeesomeApp} from "../../interface.js";
import asyncBusboy from "./asyncBusboy.js";
import {sendBadRequestOnContentRouteError} from "../api/routeErrorHelpers.js";
import {ApiProblemError} from '../api/problem.js';
const {pick} = _;
const log = debug('geesome:content:api');

export default (app: IGeesomeApp, contentModule: IGeesomeContentModule) => {
    async function getOptionalAuthenticatedUserId(req) {
        if (!req.token) {
            return null;
        }
        try {
            const {user} = await app.getUserByApiToken(req.token);
            return user?.id || null;
        } catch (e) {
            log('optional content metadata auth failed', e?.message || e);
            return null;
        }
    }


    /**
     * @api {post} /v1/user/save-file Save file
     * @apiDescription Accept one file into bounded durable local staging even during IPFS maintenance. async=true returns the ordinary asyncOperationId receipt after file and queue persistence; poll existing operation endpoints. Queued files resume after restart; interrupted imports report upload_outcome_unknown without automatic replay. Synchronous callers wait for the same queued execution. Owner/API key permissions and destination are rechecked during execution.
     * @apiSuccess {Number} [asyncOperationId] Durable accepted upload receipt when async=true.
     * @apiError (413) upload_staging_full Local staging or owner quota exhausted; file was not accepted.
     * @apiName UserSaveFile
     * @apiBody {Object} [driver] Use {name:"imageOptimize",module:"convert",params:{policy:"publication-jpeg95-v1",watermark:optionalImageWatermarkDriver}}. Saves JPEG quality 95 plus WebP previews without separate flags.
     * @apiGroup UserContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse UploadErrors
     * @apiUse AsyncResponse
     *
     * @apiInterface (../../interface.ts) {IFileContentInput} apiBody
     * @apiBody {String} [chatAttachmentReservationId] Opaque chat upload reservation. When present, the upload is excluded from the normal file catalog and bound to the reservation after persistence.
     *
     * @apiInterface (../database/interface.ts) {IContent} apiSuccess
     *
     * @apiExample {curl} Example usage
     *   curl -X POST http://localhost:2052/v1/user/save-file \
     *     -H "Authorization: Bearer geesome-api-key" \
     *     -F "file=@./avatar.png" \
     *     -F "path=/avatars/avatar.png"
     */
    app.ms.api.onAuthorizedPost('user/save-file', async (req, res) => {
        const uploads = contentModule['durableUploads'];
        const accepted = await uploads.accept(req);
        if (accepted.async) {
            return res.send(accepted.receipt);
        }
        res.send(await uploads.wait(accepted.receipt, req, res));
    }, {storageFence: 'handler'});

    /**
     * @api {post} /v1/user/save-prepared-image Upload prepared image and previews
     * @apiName UserSavePreparedImage
     * @apiGroup UserContent
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse UploadErrors
     * @apiDescription Trusted owner-side encoder upload, bound to an owned source CID. Does not encode or publish. Decodes and checks dimensions/hashes before storing. JPEG quality and watermark pixels are client declarations, not independently verified. Reuses ordinary source policy receipts. async=true returns a durable operation after bounded local staging; poll the ordinary operation endpoint. Interrupted imports remain unknown and are not automatically replayed.
     * @apiBody {Boolean} [async=false] Return a durable operation receipt after staging.
     * @apiSuccess {Number} [asyncOperationId] Accepted durable operation when async=true.
     * @apiSuccess {String} [bundleHash] Stable prepared bundle identity.
     * @apiBody {String} manifest JSON contract 1, producer trusted-client, sourceContentId, sourceStorageId, imageOptimize JPEG95 driver, watermarkIdentity, codec and files SHA-256 map (file/small/medium/large).
     * @apiBody {File} file Prepared JPEG95 image.
     * @apiBody {File} small WebP85 preview, 512px bounding edge without enlargement.
     * @apiBody {File} medium WebP85 preview, 1024px bounding edge without enlargement.
     * @apiBody {File} large WebP85 preview, 2048px bounding edge without enlargement.
     * @apiSuccess {String} status completed
     * @apiSuccess {Boolean} reused True when the source already has a matching policy result.
     * @apiSuccess {Object} content Saved owned Content with attached previews.
     * @apiError prepared_image_manifest_invalid Invalid contract or policy.
     * @apiError prepared_image_decode_failed Corrupt or unsupported image.
     * @apiError image_optimization_source_changed Source CID no longer matches.
     */
    app.ms.api.onAuthorizedPost('user/save-prepared-image', async (req, res) => {
        const uploads = (contentModule as any).durableUploads;
        const accepted = await uploads.acceptPrepared(req);
        if (accepted.async) {
            return res.send(accepted.receipt);
        }
        const result = await uploads.wait(accepted.receipt, req, res, true);
        res.send({...result, reused: accepted.reused || result.reused, status: 'completed', sourceContentId: accepted.receipt.sourceContentId});
    }, {storageFence: 'handler'});

    /**
     * @api {get} /v1/user/prepared-image-operations/:bundleHash Find accepted prepared upload
     * @apiName UserPreparedImageOperation
     * @apiGroup UserContent
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiParam {String} bundleHash SHA-256 of JSON.stringify(manifest), preserving property order.
     * @apiSuccess {Object|null} operation Owned durable receipt, or null when not accepted.
     * @apiDescription Requires source-resave authorization. Read-only receipt lookup after a lost upload reply; monitor the returned asyncOperationId through the ordinary owner operation endpoint.
     */
    app.ms.api.onAuthorizedGet('user/prepared-image-operations/:bundleHash', async (req, res) => {
        res.send({operation: await (contentModule as any).durableUploads.findPrepared(req.user.id, req.apiKey.id, req.params.bundleHash)});
    });

    /**
     * @api {post} /v1/user/save-data Save data
     * @apiDescription Store data (string or buffer), or transform owned media by sourceContentId with an imageOptimize or videoWatermark driver. Video watermark requests always use the durable queue; async=true is recommended. Completed video recipes reuse cached output without another overlay. Resaves reuse the existing operation queue and return its receipt, or a completed saved Content. Poll ordinary operation endpoints. Requires content:write for resaving.
     * @apiName UserSaveData
     * @apiBody {Boolean} [async] Request asynchronous processing.
     * @apiError video_watermark_driver_invalid Invalid videoWatermark convert driver or missing SVG.
     * @apiError video_watermark_svg_invalid Invalid or unsafe SVG.
     * @apiError video_watermark_content_unavailable Source is unavailable or not owned, local and unencrypted.
     * @apiError video_watermark_format_unsupported Source must be MP4, QuickTime or WebM.
     * @apiError video_watermark_render_limit Video exceeds the bounded rendering limits.
     * @apiBody {Object} [driver] Use {name:"imageOptimize",module:"convert",params:{policy:"publication-jpeg95-v1",watermark:optionalImageWatermarkDriver}}. Saves JPEG quality 95 plus WebP previews. For owned video use {name:"videoWatermark",module:"convert",params:{svg:"<svg>...</svg>"}}; validates a self-contained 400:88 SVG and queues bounded H.264 MP4 encoding. See docs/video-watermarks.md for limits and cache semantics.
     * @apiBody {Number} [sourceContentId] Existing owned media to resave, instead of content; requires an imageOptimize or videoWatermark driver. Optional driver watermark is frozen in the queue; marked renditions are reused only when they satisfy that watermark.
     * @apiSuccess {String} [status] queued or completed for sourceContentId resaves.
     * @apiSuccess {Number} [id] Existing operation-queue ID when queued.
     * @apiSuccess {Number} [asyncOperationId] Existing operation ID when assigned.
     * @apiSuccess {Object} [content] Saved optimized Content when already completed.
     * @apiSuccess {Object} [timings] Opt-in GEESOME_IMAGE_RESAVE_TIMINGS=1 diagnostics for completed resaves; queued results expose execution timings in the ordinary operation output. Numeric elapsed spans with parent IDs, byte counters and explicit reuse, never CPU attribution.
     * @apiSuccess {Number} [timings.totalMs] Elapsed operation time; nested/overlapping spans are not additive.
     * @apiSuccess {Number} [timings.queueAgeMs] Queue age before this execution, including earlier attempts on resume; null for a direct cache hit.
     * @apiError content_resave_input_invalid Conflicting content/sourceContentId or missing supported conversion driver.
     * @apiGroup UserContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse UploadErrors
     * @apiUse AsyncResponse
     *
     * @apiInterface (../../interface.ts) {IDataContentInput} apiBody
     *
     * @apiInterface (../database/interface.ts) {IContent} apiSuccess
     *
     * @apiExample {curl} Example usage
     *   curl -X POST http://localhost:2052/v1/user/save-data \
     *     -H "Authorization: Bearer geesome-api-key" \
     *     -H "Content-Type: application/json" \
     *     -d '{"content":"hello","fileName":"hello.txt","mimeType":"text/plain"}'
     */
    app.ms.api.onAuthorizedPost('user/save-data', async (req, res) => {
        if (req.body.imagePolicy !== undefined || req.body.optimize !== undefined) {
            throw new ApiProblemError(400, 'image_optimization_driver_required', 'Use the imageOptimize driver');
        }
        const options = {
            userId: req.user.id,
            userApiKeyId: req.apiKey.id,
            ...pick(req.body, ['groupId', 'folderId', 'mimeType', 'path', 'async', 'driver'])
        };

        const video = videoWatermarkRequest(req.body.driver);
        if (video && req.body.sourceContentId === undefined) {
            throw new ApiProblemError(400, 'content_resave_input_invalid', 'videoWatermark requires sourceContentId');
        }
        if (req.body.sourceContentId !== undefined) {
            if (req.body.content !== undefined || !video && !optimizationRequest(req.body.driver)) {
                throw new ApiProblemError(400, 'content_resave_input_invalid', 'Supply sourceContentId and an imageOptimize or videoWatermark driver without content');
            }
            app.checkModules(['content']);
            if (video) {
                const result = await app.ms.content['requestVideoWatermark'](req.user.id, req.apiKey.id, {sourceContentId: req.body.sourceContentId, ...video});
                return res.send(result, result.status === 'queued' ? 202 : 200);
            }
            return res.send(await app.ms.content['requestResave'](req.user.id, req.body.sourceContentId, req.apiKey.id, req.body.driver), 202);
        }

        res.send(await app.ms.asyncOperation.asyncOperationWrapper('content', 'saveData', [req.user.id, req.body['content'], req.body['fileName'] || req.body['name'], options], options));
    });

    /**
     * @api {post} /v1/user/save-data-by-url Save data by url
     * @apiDescription Download and store data from public HTTP(S) addresses without following redirects or using environment proxies. The youtubeVideo driver accepts YouTube video links only and requires a direct HTTP(S) MP4 format. Metadata requests use a public-address-only HTTPS proxy; media and thumbnails use pinned public addresses without redirects. Local yt-dlp config files and plugins are disabled.
     * @apiError youtube_source_not_allowed The youtubeVideo source is not a supported YouTube video link.
     * @apiError youtube_direct_format_required No direct HTTP(S) MP4 format is available; manifest/external downloader fallback is disabled.
     * @apiName UserSaveDataByUrl
     * @apiGroup UserContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse UploadErrors
     * @apiUse AsyncResponse
     *
     * @apiInterface (../../interface.ts) {IUrlContentInput} apiBody
     *
     * @apiInterface (../database/interface.ts) {IContent} apiSuccess
     */
    app.ms.api.onAuthorizedPost('user/save-data-by-url', async (req, res) => {
        const options = {
            userId: req.user.id,
            userApiKeyId: req.apiKey.id,
            ...pick(req.body, ['groupId', 'driver', 'folderId', 'mimeType', 'path', 'async'])
        };

        res.send(await app.ms.asyncOperation.asyncOperationWrapper('content', 'saveDataByUrl', [req.user.id, req.body['url'], options], options));
    });

    /**
     * @api {post} /v1/user/save-directory Save directory
     * @apiDescription Store directory content
     * @apiName UserSaveDirectory
     * @apiGroup UserContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse UploadErrors
     *
     * @apiInterface (../../interface.ts) {IDataContentInput} apiBody
     *
     * @apiInterface (../database/interface.ts) {IContent} apiSuccess
     */
    app.ms.api.onAuthorizedPost('user/save-directory', async (req, res) => {
        const options = {
            userId: req.user.id,
            userApiKeyId: req.apiKey.id,
            ...pick(req.body, ['groupId', 'async', 'driver'])
        };

        res.send(await app.ms.asyncOperation.asyncOperationWrapper('content', 'saveDirectoryToStorage', [req.user.id, req.body['path'], options], options));
    });

    /**
     * @api {get} /v1/admin/all-content List all content
     * @apiName AdminAllContent
     * @apiGroup AdminContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse AdminErrors
     *
     * @apiInterface (../../interface.ts) {IListQueryInput} apiQuery
     * @apiInterface (../../interface.ts) {IContentListResponse} apiSuccess
     */
    app.ms.api.onAuthorizedGet('admin/all-content', async (req, res) => {
        res.send(await contentModule.getAllContentList(req.user.id, req.query.search, req.query));
    });

    /**
     * @api {get} /v1/admin/deleted-content List deleted content tombstones
     * @apiName AdminDeletedContent
     * @apiGroup AdminContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse AdminErrors
     *
     * @apiInterface (../../interface.ts) {IListQueryInput} apiQuery
     * @apiInterface (../../interface.ts) {IContentListResponse} apiSuccess
     */
    app.ms.api.onAuthorizedGet('admin/deleted-content', async (req, res) => {
        await app.checkUserCan(req.user.id, CorePermissionName.AdminRead);
        res.send(await contentModule.getDeletedContentList(req.user.id, req.query.search, req.query));
    });

    /**
     * @api {get} /v1/admin/deleted-content/purge-candidates List deleted content purge candidates
     * @apiName AdminDeletedContentPurgeCandidates
     * @apiGroup AdminContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse AdminErrors
     *
     * @apiInterface (../../interface.ts) {IListQueryInput} apiQuery
     * @apiQuery {Number} [retentionDays=30] Minimum tombstone age before a row can be purged.
     * @apiSuccess {Object[]} list Candidate rows.
     * @apiSuccess {Number} total Number of expired tombstones found by the retention cutoff before live storage/reference checks.
     * @apiSuccess {Number} retentionDays Retention window used for the cutoff.
     * @apiSuccess {Date} cutoff Tombstones deleted at or before this time are eligible for live purge checks.
     * @apiDescription Lists expired soft-deleted content rows and explains whether each row can be hard-purged. Purge remains blocked while physical storage still exists, storage status cannot be checked safely, or database references still point at the content row.
     */
    app.ms.api.onAuthorizedGet('admin/deleted-content/purge-candidates', async (req, res) => {
        await app.checkUserCan(req.user.id, CorePermissionName.AdminRead);
        res.send(await contentModule.getDeletedContentPurgeCandidates(req.user.id, req.query));
    });

    /**
     * @api {post} /v1/admin/deleted-content/purge Purge expired deleted content tombstones
     * @apiName AdminDeletedContentPurge
     * @apiGroup AdminContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse AdminErrors
     *
     * @apiInterface (../../interface.ts) {IListQueryInput} apiBody
     * @apiBody {Number} [retentionDays=30] Minimum tombstone age before a row can be purged.
     * @apiSuccess {Object[]} list Processed candidate rows with purge result and blocker details.
     * @apiSuccess {Number} purged Number of tombstones hard-deleted.
     * @apiSuccess {Number} skipped Number of candidates preserved because a purge blocker remained.
     * @apiSuccess {Number} retentionDays Retention window used for the cutoff.
     * @apiSuccess {Date} cutoff Tombstones deleted at or before this time are eligible for live purge checks.
     * @apiDescription Hard-deletes only expired soft-deleted content rows whose physical storage is already missing and whose content row has no active database references. Upload accounting rows are preserved with their content link detached.
     */
    app.ms.api.onAuthorizedPost('admin/deleted-content/purge', async (req, res) => {
        await app.checkUserCan(req.user.id, CorePermissionName.AdminAll);
        res.send(await contentModule.purgeDeletedContentTombstones(req.user.id, req.body));
    });

    /**
     * @api {post} /v1/admin/content/:contentId/restore Restore deleted content
     * @apiDescription Restores a soft-deleted content library row only while its physical storage still exists and the same user does not already have an active row with the same storage id.
     * @apiName AdminContentRestore
     * @apiGroup AdminContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiUse AdminErrors
     *
     * @apiParam {Number} contentId Content database id.
     * @apiInterface (../database/interface.ts) {IContent} apiSuccess
     *
     * @apiError content_restore_storage_conflict The user already has an active row with the same storage id.
     * @apiError content_retired The old Content was intentionally retired; upload bytes as a new file instead of restoring it.
     * @apiError content_restore_storage_missing The physical storage object has already been removed.
     */
    app.ms.api.onAuthorizedPost('admin/content/:contentId/restore', async (req, res) => {
        await app.checkUserCan(req.user.id, CorePermissionName.AdminAll);
        res.send(await contentModule.restoreDeletedContent(req.user.id, req.params.contentId));
    });

    /**
     * @api {get} /v1/content/:contentId Get public-safe content metadata
     * @apiDescription Numeric database ids are visible only for public content rows unless the request includes a valid bearer token for the content owner. Storage ids resolve through deterministic shared metadata and omit owner/library-only fields unless the selected row is public.
     * @apiName ContentGet
     * @apiGroup Content
     *
     * @apiParam {String} contentId Content database id or storage id.
     * @apiSuccess {String} storageId Physical storage id.
     * @apiSuccess {String} [mimeType] MIME type.
     * @apiSuccess {String} [extension] File extension.
     * @apiSuccess {Number} [size] Content size in bytes.
     * @apiSuccess {String} [previewMimeType] Preview MIME type.
     * @apiSuccess {String} [largePreviewStorageId] Large preview storage id.
     * @apiSuccess {String} [mediumPreviewStorageId] Medium preview storage id.
     * @apiSuccess {String} [smallPreviewStorageId] Small preview storage id.
     * @apiDescription Numeric ids attached exclusively to private groups require group membership (or content ownership). Shared storage-id metadata and public Page/media bytes remain public.
     * @apiHeader {String} [Authorization] Optional bearer API key. When present and valid for the content owner, private numeric database ids resolve to the owner's full content metadata for backward compatibility.
     * @apiSuccess {Number} [id] Public content database id, or owner content database id when authorized.
     * @apiSuccess {String} [name] Public content name, or owner content name when authorized.
     * @apiSuccess {String} [description] Public content description, or owner content description when authorized.
     * @apiSuccess {String} [manifestStorageId] Public content manifest id, or owner content manifest id when authorized.
     * @apiUse ValidationErrors
     */
    app.ms.api.onGet('content/:contentId', async (req, res) => {
        const userId = await getOptionalAuthenticatedUserId(req);
        res.send(await contentModule.getPublicContentMetadata(req.params.contentId, userId));
    });

    /**
     * @api {get} /v1/content-by-storage-id/:contentStorageId Get user content by storage id
     * @apiName UserContentByStorageId
     * @apiGroup UserContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     *
     * @apiParam {String} contentStorageId Content storage id.
     * @apiInterface (../database/interface.ts) {IContent} apiSuccess
     */
    app.ms.api.onAuthorizedGet('content-by-storage-id/:contentStorageId', async (req, res) => {
        res.send(await contentModule.getContentByStorageAndUserId(req.params.contentStorageId, req.user.id));
    });

    /**
     * @api {post} /v1/content-list-by-storage-id Get user content list by storage ids
     * @apiDescription Owned SQL metadata lookup; does not wait for storage writer capacity or GC.
     * @apiName UserContentListByStorageId
     * @apiGroup UserContent
     *
     * @apiUse ApiKey
     * @apiUse AuthErrors
     *
     * @apiInterface (../../interface.ts) {IStorageIdListInput} apiBody
     * @apiSuccess {Object[]} list Content items.
     */
    app.ms.api.onAuthorizedPost('content-list-by-storage-id', async (req, res) => {
        res.send(await contentModule.getContentByStorageIdListAndUserId(req.body.idList, req.user.id));
    }, {storageReadOnly: true});

    /**
     * @api {get} /v1/content-stats/* Get stored content stats
     * @apiName ContentStats
     * @apiGroup ContentData
     *
     * @apiDescription The wildcard path is the storage path inside content storage.
     * @apiInterface (../../interface.ts) {IContentStatResponse} apiSuccess
     * @apiUse StorageErrors
     */
    app.ms.api.onGet('content-stats/*', async (req, res) => {
        const dataPath = req.route.replace('content-stats/', '');
        return app.ms.storage.getFileStat(dataPath).then(d => res.send(d));
    });

    /**
     * @api {get} /v1/content-data/* Stream stored content data
     * @apiName ContentData
     * @apiGroup ContentData
     *
     * @apiDescription Streams bytes for the wildcard storage path.
     * @apiUse StorageErrors
     */
    app.ms.api.onGet('content-data/*', async (req, res) => {
        const dataPath = req.route.replace('content-data/', '').split('?')[0];
        contentModule.getFileStreamForApiRequest(req, res, dataPath).catch(
            sendBadRequestOnContentRouteError(log, res, () => ({route: 'content-data', dataPath}))
        );
    });

    /**
     * @api {head} /v1/content-data/* Head stored content data
     * @apiName ContentDataHead
     * @apiGroup ContentData
     *
     * @apiDescription Returns content headers for the wildcard storage path.
     * @apiUse StorageErrors
     */
    app.ms.api.onHead('content-data/*', async (req, res) => {
        const dataPath = req.route.replace('content-data/', '').split('?')[0];
        contentModule.getContentHead(req, res, dataPath).catch(
            sendBadRequestOnContentRouteError(log, res, () => ({route: 'content-data:head', dataPath}))
        );
    });

    // Register HEAD first because Express can dispatch HEAD to GET.
    /**
     * @api {head} /_sites/:domain/* Inspect a managed publication
     * @apiName ManagedSiteHead
     * @apiGroup ContentData
     * @apiParam {String} domain Approved lowercase hostname.
     * @apiDescription Anonymous gateway headers for a published path, with the same checks and internal X-Geesome-Site-Kind response marker as GET.
     * @apiSuccessExample {String} Response
     *     HTTP/1.1 200 OK
     *     Cache-Control: no-cache
     * @apiError (4xx) Unavailable Unknown or inactive domain (421), missing path (404), locked content (423), or directory signal (418).
     * @apiError (5xx) UnavailableDependency Publication lookup or storage failed (503).
     */
    app.ms.api.onUnversionHead('/_sites/:domain/*', (req, res) => serveDomain(app, req, res));

    /**
     * @api {get} /_sites/:domain/* Stream a managed publication
     * @apiName ManagedSiteContent
     * @apiGroup ContentData
     * @apiParam {String} domain Approved lowercase hostname.
     * @apiDescription Anonymous read of the current public site. The sites proxy hides the internal X-Geesome-Site-Kind response header and converts only confirmed directory signals (418 with kind directory) to local redirects.
     * @apiHeader {String} [If-None-Match] Revalidate the published file (304).
     * @apiHeader {String} [Range] Request a byte range (206).
     * @apiSuccessExample {String} Response
     *     HTTP/1.1 200 OK
     *     Content-Type: text/html
     * @apiError (4xx) Unavailable Unknown or inactive domain (421), missing path (404), locked content (423), invalid range (416), or directory signal (418).
     * @apiError (5xx) UnavailableDependency Publication lookup or storage failed (503).
     */
    app.ms.api.onUnversionGet('/_sites/:domain/*', (req, res) => serveDomain(app, req, res));

    /**
     * @api {get} /ipfs/* Stream IPFS content
     * @apiName IpfsContent
     * @apiGroup ContentData
     *
     * @apiDescription Unversioned IPFS gateway-compatible content stream. Generated static-site roots include `X-Robots-Tag: noindex, nofollow` unless the static-site render options explicitly set `allowSearchIndexing` to boolean `true`.
     * @apiUse StorageErrors
    */
    app.ms.api.onUnversionGet('/ipfs/*', async (req, res) => {
        const ipfsPath = req.route.replace('/ipfs/', '').split('?')[0];
        contentModule.getFileStreamForApiRequest(req, res, ipfsPath).catch(
            sendBadRequestOnContentRouteError(log, res, () => ({route: 'ipfs', dataPath: ipfsPath}))
        );
    });

    /**
     * @api {head} /ipfs/* Head IPFS content
     * @apiName IpfsContentHead
     * @apiGroup ContentData
     *
     * @apiDescription Unversioned IPFS gateway-compatible HEAD request. Generated static-site roots include `X-Robots-Tag: noindex, nofollow` unless the static-site render options explicitly set `allowSearchIndexing` to boolean `true`.
     * @apiUse StorageErrors
     */
    app.ms.api.onUnversionHead('/ipfs/*', async (req, res) => {
        const ipfsPath = req.route.replace('/ipfs/', '').split('?')[0];
        contentModule.getContentHead(req, res, ipfsPath).catch(
            sendBadRequestOnContentRouteError(log, res, () => ({route: 'ipfs:head', dataPath: ipfsPath}))
        );
    });


    if (app.frontendStorageId) {
        /**
         * @api {get} /v1/node* Stream configured frontend storage path
         * @apiName FrontendStorageNode
         * @apiGroup ContentData
         *
         * @apiDescription Streams files from the configured frontend storage id when frontend storage is enabled.
         * @apiUse StorageErrors
         */
        app.ms.api.onGet('/node*', async (req, res) => {
            if (req.route === '/node') {
                return res.redirect('/node/');
            }
            let path = req.route.replace('/node', '');
            if (!path || path === '/') {
                path = '/index.html';
            }
            const dataPath = app.frontendStorageId + path;
            contentModule.getFileStreamForApiRequest(req, res, dataPath).catch(
                sendBadRequestOnContentRouteError(log, res, () => ({route: 'frontend-node', dataPath}))
            );
        });
    }
};
