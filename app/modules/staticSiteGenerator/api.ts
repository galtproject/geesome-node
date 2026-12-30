import _ from 'lodash';
import {CorePermissionName} from '../database/interface.js';
import {requireIntegrationScopes} from '../api/integrationScopes.js';
import IGeesomeStaticSiteGeneratorModule from "./interface.js";
import {IGeesomeApp} from "../../interface.js";
import helpers from "../../helpers.js";
const {pick} = _;


export default (app: IGeesomeApp, ssgModule: IGeesomeStaticSiteGeneratorModule) => {
	const api = app.ms.api.prefix('render/static-site-generator/');

    /**
     * @api {post} /v1/render/static-site-generator/content-list-proof Verify an owned live content list
     * @apiName ContentListProof
     * @apiGroup StaticSiteGenerator
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiDescription Requires save permission and content:write. Read-only check of live registration, manifest paths and recursive pin.
     * @apiBody {String} storageId Exact UnixFS root CID.
     * @apiBody {String} nonce Fresh 32-character lowercase hex challenge.
     * @apiSuccess {Number} contract Version 1.
     * @apiSuccess {String} nonce Unchanged challenge.
     * @apiSuccess {String} storageId CIDv1 of the root.
     * @apiSuccess {Number} staticSiteId Owned site.
     * @apiSuccess {String} pin Recursive coverage ("recursive").
     * @apiSuccess {String} clientDataSha256 SHA-256 of clientData.js in lowercase hex.
     * @apiSuccess {String} htmlSha256 SHA-256 of index.html in lowercase hex.
     * @apiError static_site_not_found No live owned publication.
     * @apiError static_site_pin_proof_unsupported Storage cannot confirm recursive pins.
     */
    api.onAuthorizedPost('content-list-proof', async (req, res) => {
        await app.checkUserCan(req.user.id, CorePermissionName.UserSaveData, req.apiKey);
        requireIntegrationScopes(req.apiKey, ['content:write']);
        return res.send(await ssgModule.contentListProof(req.user.id, req.body.storageId, req.body.nonce), 200);
    }, {storageReadOnly: true});

    /**
     * @api {post} /v1/render/static-site-generator/editor/:id/load Read private site draft
     * @apiName StaticSiteEditorLoad
     * @apiGroup StaticSiteGenerator
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiParam {Number} id Owned static site ID for a public local group administered by the caller.
     * @apiDescription Requires save permission and assets:read-private. Returns an empty draft until first save.
     * @apiSuccess {Number} revision Current draft revision, initially zero.
     * @apiSuccess {Number} maxPages Maximum page count for this editor. Older nodes omit this field and accept 100 pages.
     * @apiSuccess {Object} document Sections and ordered pages.
     * @apiSuccess {Boolean} allowSearchIndexing Published site setting, true only for an explicit boolean opt-in.
     * @apiSuccessExample {json} Before first save:
     *   {"revision":0,"maxPages":10000,"document":{"sections":[],"pages":[]},"allowSearchIndexing":false}
     * @apiError site_editor_site_unavailable Unsupported site or missing access.
     * @apiError site_editor_unmanaged_composition Site uses a custom directory.
     */
    api.onAuthorizedPost('editor/:id/load', async (req, res) => {
        await app.checkUserCan(req.user.id, CorePermissionName.UserSaveData, req.apiKey);
        requireIntegrationScopes(req.apiKey, ['assets:read-private']);
        return res.send(await ssgModule.editor.load(req.user.id, Number(req.params.id)), 200);
    }, {storageReadOnly: true});

    /**
     * @api {post} /v1/render/static-site-generator/editor/:id/save Save private site draft
     * @apiName StaticSiteEditorSave
     * @apiGroup StaticSiteGenerator
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiParam {Number} id Owned group site ID.
     * @apiDescription Requires save permission, assets:read-private and content:write. Saving does not publish.
     * @apiBody {Number} revision Last loaded revision.
     * @apiBody {Object} document Up to 30 sections and 10,000 pages within 16 MiB. References at most 1000 distinct owned images.
     * @apiExample {json} Example:
     *   {"revision":0,"document":{"sections":[],"pages":[{"title":"About","slug":"about","section":"","include":true,"blocks":[{"type":"text","text":"Hello"}],"gallery":[]}]}}
     * @apiSuccess {Number} revision New draft revision.
     * @apiSuccess {Object} document Saved draft.
     * @apiError invalid_editor_document Invalid page or section data.
     * @apiError (413) site_editor_too_many_pages Document exceeds maxPages.
     * @apiError (413) site_editor_too_large Document or image quota exceeded.
     * @apiError site_editor_revision_changed Reload before saving.
     * @apiError site_editor_image_unavailable An image is unavailable for publication.
     */
    api.onAuthorizedPost('editor/:id/save', async (req, res) => {
        await app.checkUserCan(req.user.id, CorePermissionName.UserSaveData, req.apiKey);
        requireIntegrationScopes(req.apiKey, ['assets:read-private', 'content:write']);
        return res.send(await ssgModule.editor.save(req.user.id, Number(req.params.id), req.body), 200);
    });

    /**
     * @api {post} /v1/render/static-site-generator/editor/:id/publish Publish included pages and blog
     * @apiName StaticSiteEditorPublish
     * @apiGroup StaticSiteGenerator
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiParam {Number} id Owned group site ID.
     * @apiDescription Requires save and group management permissions plus assets:read-private, content:write and publishing:local. Poll the returned operation queue ID for preparation, import and publication errors.
     * @apiBody {Number} revision Saved draft revision.
     * @apiBody {Boolean} [allowSearchIndexing] Apply at successful publication. Omit to keep the current setting.
     * @apiExample {json} Disable indexing:
     *   {"revision":1,"allowSearchIndexing":false}
     * @apiError invalid_editor_search_indexing Expected a boolean when supplied.
     * @apiError (409) site_editor_publication_in_progress A different publication is active for this site.
     * @apiSuccess (202) {Number} id Render queue ID.
     * @apiError site_editor_revision_changed Reload before publishing.
     * @apiError site_editor_unmanaged_composition Existing custom directory cannot be overwritten.
     */
    api.onAuthorizedPost('editor/:id/publish', async (req, res) => {
        await app.checkUserCan(req.user.id, CorePermissionName.UserSaveData, req.apiKey);
        await app.checkUserCan(req.user.id, CorePermissionName.UserGroupManagement, req.apiKey);
        requireIntegrationScopes(req.apiKey, ['assets:read-private', 'content:write', 'publishing:local']);
        return res.send(await ssgModule.editor.publish(req.user.id, Number(req.params.id), req.body, req.apiKey.id), 202);
    });

	api.onAuthorizedPost('get-default-options', async (req, res) => {
		return res.send(await ssgModule.getDefaultOptionsByRenderArgs(req.user.id, pickRenderArgs(req.body)), 200);
	});
	api.onAuthorizedPost('update-info/:id', async (req, res) => {
		return res.send(await ssgModule.updateStaticSiteInfo(req.user.id, req.params.id, req.body), 200);
	});
	api.onAuthorizedPost('get-info', async (req, res) => {
		return res.send(await ssgModule.getStaticSiteInfo(req.user.id, pickRenderArgs(req.body)), 200);
	});
	/**
	 * @api {post} /v1/render/static-site-generator/get-list List owned static sites
	 * @apiName StaticSiteGetList
	 * @apiGroup StaticSiteGenerator
	 * @apiUse ApiKey
	 * @apiUse AuthErrors
	 * @apiDescription SQL metadata lookup scoped to the authenticated owner; does not wait for storage writer capacity or GC.
	 * @apiBody {String} [entityType] Optional source type filter.
	 * @apiBody {Number} [limit] Page size.
	 * @apiBody {Number} [offset] Page offset.
	 * @apiSuccess {Object[]} list Owned static sites.
	 * @apiSuccess {Number} total Owned site count.
	 */
	api.onAuthorizedPost('get-list', async (req, res) => {
		return res.send(await ssgModule.getStaticSiteResponse(req.user.id, req.body.entityType, helpers.prepareListParams(req.body)), 200);
	}, {storageReadOnly: true});
	/**
	 * @api {post} /v1/render/static-site-generator/run Generate a static site
	 * @apiName StaticSiteGenerate
	 * @apiGroup StaticSiteGenerator
	 * @apiUse ApiKey
	 * @apiUse AuthErrors
	 * @apiBody {String="group","content-list"} entityType Source type.
	 * @apiBody {String} [entityId] Group id for group rendering.
	 * @apiBody {Number[]} [entityIds] Ordered content ids for content-list rendering.
	 * @apiBody {Object} [options] Render options.
	 * @apiBody {Object} [options.composition] Compose an owned static directory with a public local group. The successful operation publishes the exact new CID to the site's stable ID and returns storageId and staticSiteId.
	 * @apiBody {Number} options.composition.directoryContentId Owned directory Content ID, for example from an archive upload.
	 * @apiBody {String} options.composition.feedPath Unused lowercase path segment for the feed. Older pages use /SEGMENT/2/ and articles use /SEGMENT/post/LOCAL_ID/.
	 * @apiBody {Number{1-20}} [options.composition.latestPosts.limit] Populate one empty posts slot in the supplied index.html from the first feed page.
	 * @apiBody {Boolean} [options.archive=false] Queue a public tar.gz archive after rendering and show its top-right download control. Requires archive module and save permission. Rendering does not wait for compression. Generated controls use /api/v1/archive on the current page origin; gateway hosts must proxy that API path.
	 * @apiSuccess {Number} id Render queue id; poll the existing user operation-queue endpoint.
	 */
	api.onAuthorizedPost('run', async (req, res) => {
		return res.send(await ssgModule.addRenderToQueueAndProcess(req.user.id, req.apiKey.id, pickRenderArgs(req.body), req.body.options), 200);
	});
    /**
     * @api {post} /v1/render/static-site-generator/recover/:id Recover a restart-interrupted content-list render
     * @apiName StaticSiteRecover
     * @apiGroup StaticSiteGenerator
     * @apiUse ApiKey
     * @apiUse AuthErrors
     * @apiParam {Number} id Original owned render queue id.
     * @apiBody {Number} expectedOperationId Exact interrupted operation id from the original receipt.
     * @apiBody {Boolean} [retainOriginalForExternalLinks=false] Establish an owned retained Page/archive/MFS reference before admitting a replacement recovery while external links still use the old URL. Requires the queue policy's retention capability. The same recovery identity must retain the same flag. Generic unproven previous roots are refused.
     * @apiDescription Requires content:write and save permission. Content-list renders stopped by node-restart are eligible when they have a replacement receipt, frozen owned-source snapshot, or exactly correlated legacy saved result. Poll the original queue's renderRecoveryPolicy before recovery; unproven legacy input and group renders require review. The original queue/input and interrupted operation remain unchanged; a new attempt is attached to the same queue. At most three recovery attempts are accepted per queue. Repeating the same expectedOperationId returns the accepted attempt without replaying it. Saved output is adopted instead of rerendering; archive admission is reconciled before completion. Other errors, cancellation, changed sources/operation or exhausted budget require review.
     * @apiSuccess {Number} id Original render queue id.
     * @apiSuccess {Number} asyncOperationId Current render operation id.
     * @apiSuccess {Object} asyncOperation Current operation receipt.
     * @apiSuccess {Object} recovery Accepted attempt id, interrupted/current operation ids, state and limit.
     * @apiError static_site_recovery_not_interrupted Operation is active, complete, cancelled or failed for another reason.
     * @apiError static_site_recovery_operation_changed Queue no longer points to the expected interrupted operation.
     * @apiError static_site_recovery_exhausted Three recovery attempts were already accepted.
     * @apiError static_site_recovery_retention_conflict The same recovery identity was used with another external-link retention choice.
     * @apiError static_site_recovery_retention_requires_replacement No owned frozen previous-site replacement receipt exists for the requested hold.
     */
    api.onAuthorizedPost('recover/:id', async (req, res) => {
        return res.send(await ssgModule.recoverRenderQueue(req.user.id, Number(req.params.id),
            req.body.expectedOperationId, req.apiKey.id, {retainOriginalForExternalLinks: req.body.retainOriginalForExternalLinks}), 202);
    });
	api.onAuthorizedPost('bind-to-static-id/:id', async (req, res) => {
		return res.send(await ssgModule.bindSiteToStaticId(req.user.id, req.params.id), 200);
	});
}

function pickRenderArgs(data) {
	return pick(data, ['entityType', 'entityId', 'entityIds'])
}
