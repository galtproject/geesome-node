import {originalPath, proveLocalDag, readCompositionSource, verifyComposition} from './composedProof.js';
import {feedDirectoryRoot, isPagePath} from './editorRoutes.js';
import fs from 'fs';
import {randomUUID} from 'node:crypto';
import {col, Op, where} from 'sequelize';
import {contentPaths, historicalContentList, publishedSite, verifyTree, provePin} from './contentListPublication.js';
import {normalizeStorageId, sameCid, variants} from '../../storageIdentity.js';
import {normalizeSitePresentation} from './site/presentation.js';
import {problem} from '../content/publicationInput.js';
import {SiteEditor} from './editor.js';
import {SiteReplacements} from './replacements.js';
import {StaticSiteRenderRecovery} from './renderRecovery.js';
import {configureSiteReplacements} from './replacementWorker.js';
import registerReplacementApi from './replacementApi.js';
import {withStorageControlTaskLock, withStorageFence} from '../../storageLifecycle.js';
import {requireIntegrationScopes} from '../api/integrationScopes.js';
import {sanitizeStaticSiteLayoutHtml} from '../../htmlSafety.js';
import _ from 'lodash';
import debug from 'debug';
import pIteration from 'p-iteration';
import commonHelper from "geesome-libs/src/common.js";
import IGeesomeStaticSiteGeneratorModule, {IStaticSite, IStaticSiteOptions, IStaticSiteRenderArgs} from "./interface.js";
import {ContentMimeType, CorePermissionName, IContentData, IContentDataProjectionOptions, IListParams, IListParamsOptions} from "../database/interface.js";
import {IGeesomeApp, type StorageReadContext} from "../../interface.js";
import helpers from '../../helpers.js';
import ssgHelpers from './helpers.js';
import site from './site/index.js';
import {buildBrowserClient} from './site/browserBundle.js';
import {findPostsSlot, normalizeSiteComposition, renderLatestPosts, type SiteComposition} from './composition.js';
import {PostStatus} from '../group/interface.js';
const {clone, uniq, merge, pick, last} = _;
const log = debug('geesome:app:staticSiteGenerator');
const {getPostTitleAndDescription, getOgHeaders, sanitizeStaticSiteContents} = ssgHelpers;
const {prepareRender} = site;
const base = '/';
let publicDirStorageId, faviconStorageId, clientScriptStorageId;
const customStylesCssMaxLength = 128 * 1024;
const generatedGroupPostsLimit = 9999;
const generatedGroupPostBatchLimit = 100;
const generatedOutputCacheLimit = helpers.parsePositiveInteger(process.env.GENERATED_OUTPUT_CACHE_LIMIT, 500);
const staticSiteNoIndexHeaderValue = 'noindex, nofollow';
const staticSiteListParams: IListParamsOptions = {
    sortBy: 'updatedAt',
    allowedSortBy: ['createdAt', 'updatedAt', 'id', 'name', 'entityType', 'entityId'],
    maxLimit: 100
};

type StaticSiteRenderCache = {
    bodyTextCache: Map<string, string>;
    postObjects: Map<number, any>;
    maxEntries: number;
};

export function createStaticSiteRenderCache(): StaticSiteRenderCache {
    return {
        bodyTextCache: new Map(),
        postObjects: new Map(),
        maxEntries: generatedOutputCacheLimit
    };
}

function getContentProjectionOptions(renderCache: StaticSiteRenderCache): IContentDataProjectionOptions {
    return {
        bodyTextCache: renderCache.bodyTextCache,
        bodyTextCacheMaxEntries: renderCache.maxEntries
    };
}

function getCachedPostObject(renderCache: StaticSiteRenderCache, postId) {
    const postObject = renderCache.postObjects.get(postId);
    if (postObject) {
        renderCache.postObjects.delete(postId);
        renderCache.postObjects.set(postId, postObject);
    }
    return postObject;
}

function setCachedPostObject(renderCache: StaticSiteRenderCache, postId, postObject) {
    if (renderCache.maxEntries <= 0) {
        return;
    }
    if (renderCache.postObjects.has(postId)) {
        renderCache.postObjects.delete(postId);
    }
    while (renderCache.postObjects.size >= renderCache.maxEntries) {
        const oldestKey = renderCache.postObjects.keys().next().value;
        if (oldestKey === undefined) {
            break;
        }
        renderCache.postObjects.delete(oldestKey);
    }
    renderCache.postObjects.set(postId, postObject);
}

function parsePositiveInteger(value, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
    const parsed = parseInt(value, 10);
    if (Number.isNaN(parsed)) {
        return fallback;
    }
    return Math.min(Math.max(parsed, min), max);
}

function validateStaticSiteName(name) {
    if (name && !helpers.validateUsername(name)) {
        throw new Error("incorrect_name");
    }
}

export function normalizeStaticSiteOptions(options: any = {}) {
    const normalized = clone(options) || {};
    if (normalized.presentation !== undefined) {
        normalized.presentation = normalizeSitePresentation(normalized.presentation);
    }
    if (normalized.composition !== undefined) {
        normalized.composition = normalizeSiteComposition(normalized.composition);
    }
    normalized.post = normalized.post || {};
    normalized.postList = normalized.postList || {};
    normalized.site = normalized.site || {};
    normalized.allowSearchIndexing = normalized.allowSearchIndexing === true;
    normalized.archive = normalized.archive === true;

    validateStaticSiteName(normalized.name);
    validateStaticSiteName(normalized.site.name);

    normalized.post.titleLength = parsePositiveInteger(normalized.post.titleLength, 0, 0, 500);
    normalized.post.descriptionLength = parsePositiveInteger(normalized.post.descriptionLength, 400, 0, 5000);
    normalized.postList.postsPerPage = parsePositiveInteger(normalized.postList.postsPerPage, 10, 1, 100);

    if (normalized.stylesCss !== undefined) {
        if (typeof normalized.stylesCss !== 'string') {
            throw new Error("incorrect_styles_css");
        }
        if (normalized.stylesCss.length > customStylesCssMaxLength) {
            throw new Error("styles_css_too_large");
        }
    }
    normalized.headerHtml = normalizeStaticSiteHtmlOption(normalized.headerHtml, 'incorrect_header_html');
    normalized.footerHtml = normalizeStaticSiteHtmlOption(normalized.footerHtml, 'incorrect_footer_html');

    return normalized;
}

function normalizeStaticSiteHtmlOption(html, errorMessage) {
    if (html === undefined || html === null) {
        return html;
    }
    if (typeof html !== 'string') {
        throw new Error(errorMessage);
    }
    return sanitizeStaticSiteLayoutHtml(html);
}

function parseStoredStaticSiteOptions(staticSite) {
    if (!staticSite?.options) {
        return {};
    }
    try {
        return JSON.parse(staticSite.options) || {};
    } catch (e) {
        return {};
    }
}

function getStaticSiteRobotsHeaders(options) {
    if (options.allowSearchIndexing === true) {
        return [];
    }
    return [['meta', {name: 'robots', content: staticSiteNoIndexHeaderValue}]];
}

function prepareStaticSiteUpdateData(updateData) {
    const prepared = clone(updateData) || {};
    validateStaticSiteName(prepared.name);
    if (prepared.options !== undefined) {
        const parsedOptions = typeof prepared.options === 'string' ? JSON.parse(prepared.options) : prepared.options;
        prepared.options = JSON.stringify(normalizeStaticSiteOptions(parsedOptions));
    }
    return prepared;
}

function getNonNegativeCount(value) {
    if (value === null || value === undefined) {
        return null;
    }
    const count = Number(value);
    if (!Number.isFinite(count)) {
        return null;
    }
    return Math.max(0, Math.floor(count));
}

function composedPageOptions(renderData, options, root: string) {
    renderData.blogRoot = root;
    renderData.relativeRoot = root;
    if (options.site.avatarStorageId) {
        const site = {...options.site, avatarUrl: root + 'favicon.ico'};
        renderData.options.site = site;
        return {...options, site};
    }
    return options;
}

function getGroupSitePostsCount(group) {
    const availablePostsCount = getNonNegativeCount(group?.availablePostsCount);
    if (availablePostsCount !== null) {
        return availablePostsCount;
    }
    const localIdHighWater = getNonNegativeCount(group?.publishedPostsCount);
    if (localIdHighWater !== null) {
        return localIdHighWater;
    }

    return 0;
}

export default async (app: IGeesomeApp) => {
    // VueSSR: import JS [type: module] (by workspaces in package.json)
    app.checkModules(['asyncOperation', 'group', 'content']);
    const models = await (await import('./models.js')).default(app.ms.database.sequelize);
    const module = await getModule(app, models);
    const replacements = new SiteReplacements(app, models);
    configureSiteReplacements(app, replacements);
    Object.assign(module, {replacements, processSiteReplacementQueue: replacements.processQueue});
    app.ms.database.registerStorageIdReferenceSource({model: models.Revision, columns: ['storageId']});
    registerReplacementApi(app, replacements);
    (await import('./api.js')).default(app, module);
    return module;
}

export async function getModule(app: IGeesomeApp, models) {
    let finishCallbacks = {

    };
    const renderRecovery = new StaticSiteRenderRecovery(app, models);

    class StaticSiteGenerator implements IGeesomeStaticSiteGeneratorModule {
        moduleName = 'static-site-generator';
        editor = new SiteEditor(app, models, {addRenderToQueueAndProcess: this.enqueueRender.bind(this)});

        renderRecoveryPolicy(queue) {
            return renderRecovery.policy(queue);
        }

        async recoverRenderQueue(userId, queueId, expectedOperationId, apiKeyId = null, options = {}) {
            const receipt = await renderRecovery.recover(userId, queueId, expectedOperationId, apiKeyId, options);
            this.processQueue({userId, queueId}).catch(error => console.error('static_site_recovery_worker_error', error));
            return receipt;
        }

        async processPendingRenderRecoveries() {
            const pending = await models.RenderRecovery.findAll({where: {state: 'pending'}, order: [['id', 'ASC']], limit: 5});
            for (const attempt of pending) {
                const queue = await app.ms.asyncOperation.getUserOperationQueue(attempt.userId, attempt.queueId);
                if (queue.asyncOperationId !== attempt.asyncOperationId || !queue.isWaiting || !queue.asyncOperation?.inProcess
                    || queue.asyncOperation.errorType || queue.asyncOperation.cancel) {
                    await attempt.update({state: 'interrupted'});
                    continue;
                }
                await this.processQueue({userId: attempt.userId, queueId: attempt.queueId});
            }
        }

        // A restart or a busy worker can leave an accepted job without an operation.
        // Never replay an interrupted operation. The owner submits a new publication.
        async processPendingEditorPublication() {
            const waiting = await app.ms.database.sequelize.model('userOperationQueue').findOne({
                attributes: ['id'],
                where: {module: this.moduleName, isWaiting: true, asyncOperationId: null,
                    inputJson: {[Op.like]: '{"editorSiteId":%'}}
            });
            if (waiting) {
                // Drain the shared FIFO, including other jobs submitted while this worker holds the lock.
                await this.processQueue();
            }
        }

        private async admitEditor(userId, userApiKeyId, renderArgs: IStaticSiteRenderArgs, options) {
            const {siteId, revision} = renderArgs.editor;
            const db = app.ms.database.sequelize;
            return db.transaction(async transaction => {
                const site = await models.StaticSite.findOne({where: {id: siteId, userId, entityType: 'group'},
                    transaction, lock: transaction.LOCK.UPDATE});
                if (!site || Number(site.entityId) !== renderArgs.entityId) {
                    problem('site_editor_site_unavailable', 403);
                }
                const draft = await models.EditorDraft.findOne({where: {staticSiteId: siteId, userId},
                    attributes: ['revision'], transaction});
                if (draft?.revision !== revision) {
                    problem('site_editor_revision_changed');
                }
                // The leading site ID lets us match only this site's small queue inputs
                // without decoding unrelated jobs or matching a site ID prefix.
                const input = {editorSiteId: siteId, renderArgs, options};
                const active = await db.model('userOperationQueue').findOne({
                    where: {module: this.moduleName, userId, isWaiting: true,
                        inputJson: {[Op.like]: '{"editorSiteId":' + siteId + ',%'},
                        [Op.or]: [{asyncOperationId: null}, {'$asyncOperation.inProcess$': true}]},
                    include: [{association: 'asyncOperation', attributes: []}], transaction
                });
                if (active) {
                    if (active.inputJson !== JSON.stringify(input) || active.userApiKeyId !== userApiKeyId) {
                        problem('site_editor_publication_in_progress');
                    }
                    return active;
                }
                return app.ms.asyncOperation.addUserOperationQueue(userId, this.moduleName, userApiKeyId, input, {transaction});
            });
        }

        async addRenderToQueueAndProcess(userId: number, userApiKeyId: number, renderArgs: IStaticSiteRenderArgs, options: any) {
            // Auto actions can supply render arguments. Only SiteEditor may attest a directory.
            if (renderArgs.editor) {
                throw Error('incorrect_site_composition_source');
            }
            return this.enqueueRender(userId, userApiKeyId, renderArgs, options);
        }

        private async enqueueRender(userId: number, userApiKeyId: number, renderArgs: IStaticSiteRenderArgs, options: any) {
            const {entityType, entityId, entityIds} = renderArgs;
            if (entityType === 'group') {
                const isAdmin = await app.ms.group.isAdminInGroup(userId, entityId);
                if (!isAdmin) {
                    throw Error('not_enough_rights');
                }
            } else if (entityType === 'content-list') {
                if (!entityIds || !entityIds.length || entityIds.length > 9999) {
                    throw Error('invalid_entity_ids');
                }
            } else {
                throw Error('unknown_type');
            }
            if (renderArgs.editor) {
                const queue = await this.admitEditor(userId, userApiKeyId, renderArgs, options);
                this.processQueue().catch(error => console.error('site_editor_worker_error', error));
                return queue;
            }
            options = normalizeStaticSiteOptions(options);
            if (options.composition) {
                if (entityType !== 'group' || typeof app.ms.storage.node?.files?.rm !== 'function') {
                    throw new Error('incorrect_site_composition_source');
                }
                const source = await this.getCompositionSource(userId, options.composition);
                options.compositionSourceCid = source.storageId;
            } else {
                delete options.compositionSourceCid;
            }
            if (options.archive) {
                app.checkModules(['archive']);
                const archiveKey = userApiKeyId ? await app.ms.database.getApiKey(userApiKeyId) : undefined;
                if (userApiKeyId && !archiveKey) {
                    throw new Error('not_permitted');
                }
                await app.checkUserCan(userId, CorePermissionName.UserSaveData, archiveKey);
                if (archiveKey) {
                    requireIntegrationScopes(archiveKey, ['content:write']);
                }
            }

            const operationQueue = await renderRecovery.admit(userId, userApiKeyId, renderArgs, options);
            this.processQueue();
            return operationQueue;
        }

        async runRenderAndWaitForFinish(userId, apiKeyId, entityType, entityId, options) {
            const operationQueue = await this.addRenderToQueueAndProcess(userId, apiKeyId, {entityType, entityId}, options);
            const finishedOperation = await new Promise((resolve) => {
                finishCallbacks[operationQueue.id] = resolve;
            });
            delete finishCallbacks[operationQueue.id];
            return finishedOperation;
        }

        entityIdsToKey(entityIds) {
            return helpers.keccak(JSON.stringify(entityIds));
        }

        async processQueue(target = null) {
            if (app.ms.database.sequelize?.getDialect?.() !== 'postgres') {
                return this.processClaimedQueue(target);
            }
            try {
                return await withStorageControlTaskLock(app, 'static-site-generator-queue',
                    () => this.processClaimedQueue(target), {taskLockNamespace: true});
            } catch (error) {
                if (error.message !== 'image_render_in_process') {
                    throw error;
                }
            }
        }

        async processClaimedQueue(target = null) {
            const waitingQueue = target
                ? await app.ms.asyncOperation.getUserOperationQueue(target.userId, target.queueId)
                : await app.ms.asyncOperation.getWaitingOperationByModule(this.moduleName);
            log('waitingQueue', waitingQueue);
            if (!waitingQueue || !waitingQueue.isWaiting) {
                return;
            }
            log('waitingQueue.asyncOperation', waitingQueue.asyncOperation);
            const recovery = waitingQueue.asyncOperation ? await renderRecovery.pending(waitingQueue) : null;
            if (waitingQueue.asyncOperation && !(recovery && waitingQueue.asyncOperation.inProcess
                && !waitingQueue.asyncOperation.errorType && !waitingQueue.asyncOperation.cancel)) {
                if (waitingQueue.asyncOperation.inProcess) {
                    log('return');
                    return;
                } else {
                    await app.ms.asyncOperation.closeUserOperationQueueByAsyncOperationId(waitingQueue.asyncOperation.id);
                    return target ? undefined : this.processClaimedQueue();
                }
            }

            const {userId, userApiKeyId} = waitingQueue;
            let asyncOperation;
            try {
                const {renderArgs, options} = JSON.parse(waitingQueue.inputJson);
                const {entityType, entityId, entityIds} = renderArgs;
                let operationPrefix;
                if (entityType === 'content-list') {
                    operationPrefix = 'type:' + entityType + ';id:' + this.entityIdsToKey(entityIds);
                } else {
                    operationPrefix = 'type:' + entityType + ';id:' + entityId;
                }
                asyncOperation = recovery ? waitingQueue.asyncOperation : await app.ms.asyncOperation.addAsyncOperation(userId, {
                    userApiKeyId,
                    module: this.moduleName,
                    name: 'run-' + this.moduleName + '-' + entityType,
                    channel: operationPrefix + ';op:' + await commonHelper.random()
                });

                await app.ms.asyncOperation.setAsyncOperationToUserOperationQueue(waitingQueue.id, asyncOperation.id);
                if (recovery) {
                    await recovery.update({state: 'running'});
                }

                options.asyncOperationId = asyncOperation.id;
                const saved = await renderRecovery.prepare(waitingQueue, asyncOperation);
                const generateSite = renderArgs.editor
                    ? this.generateEditorSite(userId, userApiKeyId, renderArgs, options)
                    : saved ? this.replaySite(userId, saved, renderArgs, options, waitingQueue) : options.composition
                    ? this.generateComposedGroupSite(userId, renderArgs, options)
                    : entityType === 'content-list'
                        ? this.generateContentListSite(userId, renderArgs, options, waitingQueue)
                        : this.generateGroupSite(userId, renderArgs, options).then(storageId => ({storageId, staticSiteId: null}));
                await generateSite.then(async ({storageId, staticSiteId}) => {
                    await renderRecovery.checkpoint(waitingQueue, asyncOperation, {storageId, staticSiteId});
                    if (options.archive === true) {
                        await app.ms.archive.requestArchive(userId, storageId, userApiKeyId);
                    }
                    await app.ms.asyncOperation.closeUserOperationQueueByAsyncOperationId(asyncOperation.id);
                    await app.ms.asyncOperation.finishAsyncOperation(userId, asyncOperation.id, null, JSON.stringify({storageId, staticSiteId}));
                    if (recovery) {
                        await recovery.update({state: 'complete'});
                    }
                    if (finishCallbacks[waitingQueue.id]) {
                        finishCallbacks[waitingQueue.id](await app.ms.asyncOperation.getAsyncOperation(asyncOperation.userId, asyncOperation.id));
                    }
                })
            } catch (e) {
                console.error('processQueue', e);
                if (asyncOperation) {
                    await app.ms.asyncOperation.errorAsyncOperation(userId, asyncOperation.id, e.message);
                    if (target && !recovery) {
                        await app.ms.asyncOperation.closeUserOperationQueue(waitingQueue.id);
                    }
                    if (recovery) {
                        await recovery.update({state: 'failed'});
                    }
                    if (finishCallbacks[waitingQueue.id]) {
                        finishCallbacks[waitingQueue.id](await app.ms.asyncOperation.getAsyncOperation(asyncOperation.userId, asyncOperation.id));
                    }
                } else {
                    await app.ms.asyncOperation.closeUserOperationQueue(waitingQueue.id);
                }
                delete finishCallbacks[waitingQueue.id];
            }
            if (!target) {
                await this.processClaimedQueue();
            }

            return waitingQueue;
        }

        async isStorageIdAllowed(storageId: string, context?: StorageReadContext): Promise<boolean> {
            if (context?.publication) {
                if (context.publication.storageId !== storageId) {
                    return false;
                }
                context.siteHeaders = {storageId, headers: this.siteHeaders(context.publication.options, 'group')};
                return true;
            }
            const site = await this.getStaticSiteByStorageId(storageId);
            if (context) {
                context.siteHeaders = {storageId, site, headers: this.storedSiteHeaders(site)};
            }
            return !!site;
        }

        async getStaticSiteByStorageId(storageId: string): Promise<IStaticSite> {
            let cid;
            try {
                cid = normalizeStorageId(storageId);
            } catch {
                return models.StaticSite.findOne({where: {storageId}});
            }
            // Only content lists accept alternate CID encodings. Prefer the exact site's policy.
            const current = await models.StaticSite.findOne({
                where: {[Op.or]: [{storageId}, {entityType: 'content-list', storageId: {[Op.in]: variants(cid)}}]},
                order: [[where(col('storageId'), storageId), 'DESC']]
            });
            return current ?? historicalContentList(models, cid);
        }

        async contentListProof(userId, storageId, nonce) {
            if (typeof nonce !== 'string' || !/^[a-f0-9]{32}$/.test(nonce)) {
                throw Error('static_site_nonce_invalid');
            }
            return withStorageFence(app, 'shared', async assertHeld => {
                const site = await publishedSite(models, storageId, {userId});
                if (!site) {
                    throw Error('static_site_not_found');
                }
                const {clientDataSha256, htmlSha256} = await verifyTree(app.ms.storage, storageId);
                await provePin(app.ms.storage, storageId);
                await assertHeld();
                return {contract: 1, storageId: normalizeStorageId(storageId), nonce, pin: 'recursive',
                    staticSiteId: site.id, clientDataSha256, htmlSha256};
            });
        }

        async replaySite(userId, saved, args, options, queue) {
            return withStorageFence(app, 'shared', async assertHeld => {
                const site = await publishedSite(models, saved.storageId, {userId, id: saved.staticSiteId});
                if (!site) {
                    throw Error('static_site_recovery_output_conflict');
                }
                const {contents} = await verifyTree(app.ms.storage, saved.storageId);
                const receipt = await renderRecovery.savedReceipt(queue);
                const sources = JSON.parse(receipt.sources);
                const replacement = options.replacementId
                    ? await this['replacements'].replacement(userId, options.replacementId) : null;
                const expected = replacement ? replacement.result.images.map(image => image.content)
                    : sources.length ? sources : args.entityIds.map(id => ({id}));
                if (replacement && !sameCid(replacement.result.storageId, saved.storageId)
                    || contents.length !== expected.length || contents.some((item, i) =>
                        Number(item.id) !== Number(expected[i].id) || expected[i].storageId
                        && !sameCid(item.storageId, expected[i].storageId))) {
                    throw Error('static_site_recovery_output_conflict');
                }
                await provePin(app.ms.storage, saved.storageId, true);
                await assertHeld();
                return saved;
            });
        }

        async getStorageResponseHeaders(storageId: string, context?: StorageReadContext): Promise<Record<string, string>> {
            if (context?.siteHeaders?.storageId === storageId) {
                return context.siteHeaders.headers;
            }
            return this.storedSiteHeaders(await this.getStaticSiteByStorageId(storageId));
        }

        private storedSiteHeaders(site: IStaticSite) {
            return site ? this.siteHeaders(parseStoredStaticSiteOptions(site), site.entityType) : {};
        }

        // Only the renderer writes content-list roots (including replacement revisions).
        // Group rows also publish uploaded trees, so require the ordinary renderer's
        // working directory to attest this exact immutable root, even after option edits.
        async generatedDocumentHeaders(dataPath: string, context: StorageReadContext): Promise<Record<string, string> | undefined> {
            const [root, ...parts] = dataPath.split('/');
            const path = parts.join('/');
            if (context.publication || !/^(?:(?:page|post)\/[1-9]\d*\/)?index\.html$/.test(path)) {
                return;
            }
            const site = context.siteHeaders?.storageId === root ? context.siteHeaders.site
                : await this.getStaticSiteByStorageId(root);
            if (!site?.id || !site.staticId || !site.entityId) {
                return;
            }
            let options: Partial<IStaticSiteOptions>;
            try {
                options = JSON.parse(site.options);
                if (!options || typeof options !== 'object' || Array.isArray(options) || options.composition !== undefined
                    || !sameCid(root, site.storageId)) {
                    return;
                }
            } catch {
                return;
            }
            if (site.entityType === 'group') {
                // A render can temporarily move the working tree away from the
                // published CID. Never cache the restricted response across recovery.
                const restricted = {...this.siteHeaders(options, site.entityType), 'cache-control': 'no-store'};
                try {
                    if (!/^[a-zA-Z0-9]+$/.test(site.staticId)
                        || !sameCid(root, await app.ms.storage.getDirectoryId(`/${site.staticId}-site`))) {
                        return restricted;
                    }
                } catch {
                    return restricted;
                }
            } else if (site.entityType !== 'content-list' || path !== 'index.html') {
                return;
            }
            return {...this.siteHeaders(options, site.entityType), 'cache-control': 'no-cache',
                'Content-Security-Policy': 'sandbox allow-scripts allow-downloads'};
        }

        private siteHeaders(options: Partial<IStaticSiteOptions>, entityType: string): Record<string, string> {
            const headers: Record<string, string> = {};
            if (options.allowSearchIndexing !== true) {
                headers['X-Robots-Tag'] = staticSiteNoIndexHeaderValue;
            }
            if (entityType === 'group' && options.composition) {
                headers['cache-control'] = 'no-cache';
                headers['Content-Security-Policy'] = 'sandbox allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox';
            }
            return headers;
        }

        // A domain may request /art without the slash. IPFS links include the slash
        // so relative assets also resolve below an arbitrary gateway prefix.
        async managedDirectoryPath(storageId: string, raw: string) {
            if (raw.endsWith('/') && !raw.includes('%')) return;
            let path: string;
            try { path = decodeURIComponent(raw.replace(/\/$/, '')); } catch { return; }
            if (/%2f/i.test(raw)) {
                return;
            }
            if (path === '/feed' || path.startsWith('/feed/')) {
                return await this.isComposedDirectoryPath(storageId, path) ? path + '/' : undefined;
            }
            // Generated root files cannot contain a directory index. Keep dotted page slugs valid.
            if (path === '/robots.txt' || path === '/sitemap.xml' || path === '/favicon.ico' || !isPagePath(path)) {
                return;
            }
            const site = await this.getStaticSiteByStorageId(storageId);
            const composition = parseStoredStaticSiteOptions(site).composition;
            if (composition?.feedPath !== 'feed') return;
            const draft = await models.EditorDraft.findByPk(site.id, {attributes: ['directoryContentId']});
            if (!draft?.directoryContentId || draft.directoryContentId !== composition.directoryContentId) return;
            if (await this.hasDirectoryIndex(storageId, path)) return path + '/';
        }

        async isComposedDirectoryPath(storageId: string, path: string) {
            const root = feedDirectoryRoot(path);
            if (!root) {
                return false;
            }
            const feedPath = parseStoredStaticSiteOptions(await this.getStaticSiteByStorageId(storageId)).composition?.feedPath;
            if (feedPath !== root) {
                return false;
            }
            return this.hasDirectoryIndex(storageId, path);
        }

        hasDirectoryIndex(storageId: string, path: string) {
            // A missing alias is normal. The default storage retry timer can
            // launch another rejected stat after the first rejection was handled.
            return app.ms.storage.getFileStat(`${storageId}${path}/index.html`, {attempts: 0, attemptTimeout: 0}).then(Boolean).catch(error => {
                if (/not found|not exist|no link named|no such file/i.test(error.message)) {
                    return false;
                }
                throw error;
            });
        }

        async getDefaultOptionsByGroupId(userId: number, groupId: number) {
            return this.getEntityDefaultOptions('group', await app.ms.group.getLocalGroup(userId, groupId));
        }

        async getDefaultOptionsByRenderArgs(userId: number, renderArgs: IStaticSiteRenderArgs) {
            const {entityType, entityId} = renderArgs;
            let entity;
            if (entityType === 'group') {
                entity = await app.ms.group.getLocalGroup(userId, entityId);
            }
            return this.getEntityDefaultOptions(renderArgs.entityType, entity);
        }

        async getEntityDefaultOptions(entityType, entity) {
            const staticSite = await models.StaticSite.findOne({where: {entityType, entityId: entity.id.toString()}});
            let staticSiteOptions = {};
            try {
                staticSiteOptions = JSON.parse(staticSite.options)
            } catch (e) {}
            return normalizeStaticSiteOptions({
                lang: 'en',
                dateFormat: 'DD.MM.YYYY hh:mm:ss',
                post: {
                    titleLength: 0,
                    descriptionLength: 400,
                },
                postList: {
                    postsPerPage: 10,
                },
                site: {
                    title: staticSite ? staticSite.title : entity.title,
                    name: staticSite ? staticSite.name : entity.name + '_site',
                    description: staticSite ? staticSite.description : entity.description,
                    username: entity.name,
                    base
                },
                ...staticSiteOptions
            });
        }

        async getGroupResultOptions(group, options) {
            options = clone(options) || {};
            options.view = options.view || group.view;
            const defaultOptions = await this.getEntityDefaultOptions('group', group);
            const merged = merge(defaultOptions, options, {
                site: {
                    avatarStorageId: group.avatarImage ? group.avatarImage.storageId : null,
                    postsCount: getGroupSitePostsCount(group),
                }
            });
            if (options.composition) {
                merged.composition = options.composition;
            } else {
                delete merged.composition;
            }
            const normalized = normalizeStaticSiteOptions(merged);
            normalized.archiveApiBase = normalized.archive ? '/api/v1' : undefined;
            if (normalized.composition && normalized.site.avatarStorageId) {
                delete normalized.site.avatarUrl;
            } else if (!normalized.site.avatarUrl && normalized.site.avatarStorageId) {
                normalized.site.avatarUrl = options.baseStorageUri + normalized.site.avatarStorageId;
            }
            return normalized;
        }

        async prepareContentListForRender(userId, entityType, entityIds, options: any = {}) {
            let staticSite = await this.getOrCreateStaticSite(userId, entityType, this.entityIdsToKey(entityIds), options);

            const renderCache = createStaticSiteRenderCache();
            let contents = await app.ms.database
                .getUserContentListByIds(userId, uniq(entityIds))
                .then(list => Promise.all(list.map(c => {
                    return app.ms.group.prepareContentDataWithUrl(c, '', getContentProjectionOptions(renderCache));
                })));
            contents = sanitizeStaticSiteContents(contents);
            const contentById = {};
            contents.forEach(c => contentById[c.id] = c);
            contents = entityIds.map(entityId => contentById[entityId]);
            const paths = contentPaths(contents);
            const siteStorageDir = await this['replacements'].beginRevision(userId, staticSite.id, options.replacementId);
            return {
                paths,
                staticSite,
                siteStorageDir,
                renderData: {
                    contents,
                    options //TODO: vulnerability?
                }
            }
        }

        async preparePostObjectsForRender(userId, options, siteStorageDir, groupPosts, renderedCount, renderProgressTotal, renderCache: StaticSiteRenderCache) {
            return pIteration.mapSeries(groupPosts, async (post) => {
                renderedCount.count += 1;
                if (options.asyncOperationId && renderedCount.count % 10 === 0) {
                    await app.ms.asyncOperation.updateAsyncOperation(
                        userId,
                        options.asyncOperationId,
                        Math.min(50, renderedCount.count * 50 / renderProgressTotal)
                    );
                }
                return this.postToObj(options, siteStorageDir, post, renderCache);
            });
        }

        async prepareGroupSiteRenderContext(userId, entityType, entityId, options: any = {}, composedStorageDir?: string) {
            const group = await app.ms.group.getLocalGroup(userId, entityId);
            if (composedStorageDir && (group.isPublic !== true || group.isEncrypted || group.isRemote)) {
                throw new Error('incorrect_site_composition_group');
            }
            options = await this.getGroupResultOptions(group, options);
            let staticSite = await this.getOrCreateStaticSite(userId, entityType, entityId, options);

            const siteStorageDir = composedStorageDir || `/${staticSite.staticId}-site`;
            if (composedStorageDir) {
                await app.ms.storage.makeDir(siteStorageDir);
            } else {
                await app.ms.storage.makeDir(siteStorageDir).catch(() => {/* already made */});
            }

            const postsPerPage = options.postList.postsPerPage;
            const filters = composedStorageDir ? {status: PostStatus.Published} : {};
            const renderPostCount = Math.min(await app.ms.group.getGroupPostsCount(entityId, filters), generatedGroupPostsLimit);

            return {
                staticSite,
                siteStorageDir,
                manifestStorageId: group.manifestStorageId,
                renderPostCount,
                renderData: {
                    options, //TODO: vulnerability?
                    posts: [],
                    currentPosts: [],
                    currentPost: null,
                    pagesCount: Math.ceil(renderPostCount / postsPerPage),
                    postsPerPage,
                    indexById: {}
                }
            }
        }

        async renderGroupPostListPage(renderPage, renderOptions, siteStorageDir, renderData, pagePosts, pageIndex) {
            renderData.currentPosts = pagePosts;
            renderData.currentPost = null;
            if (renderOptions.composition) {
                const page = pageIndex + 1;
                const outputPath = pageIndex === 0 ? '' : `/${page}`;
                renderData.currentPage = page;
                renderOptions = composedPageOptions(renderData, renderOptions, pageIndex === 0 ? './' : '../');
                const route = pageIndex === 0 ? '/' : `/page/${page}`;
                return this.renderAndSave(renderPage, renderOptions, siteStorageDir, outputPath, pageIndex === 0 ? 'main' : 'page', null, route);
            }
            const pageNumber = renderData.pagesCount - pageIndex;
            const routePath = pageIndex === 0 ? `` : `/page/${pageNumber}`;
            const type = pageIndex === 0 ? 'main' : 'page';
            await this.renderAndSave(renderPage, renderOptions, siteStorageDir, routePath, type);
        }

        async renderGroupPostPage(renderPage, renderOptions, siteStorageDir, renderData, postObject) {
            renderData.currentPosts = [];
            renderData.currentPost = postObject;
            if (renderOptions.composition) {
                renderOptions = composedPageOptions(renderData, renderOptions, '../../');
            }
            return this.renderAndSave(renderPage, renderOptions, siteStorageDir, `/post/${postObject.id}`, 'post', postObject);
        }

        async renderGroupPostBatchPages(userId, entityId, renderPage, renderOptions, siteStorageDir, renderData, renderPostCount, files?: Map<string, string>) {
            if (renderPostCount === 0) {
                const id = await this.renderGroupPostListPage(renderPage, renderOptions, siteStorageDir, renderData, [], 0);
                files?.set('index.html', id);
                return [];
            }

            const renderedCount = {count: 0};
            const renderProgressTotal = Math.max(1, renderPostCount);
            const renderCache = createStaticSiteRenderCache();
            let pagePosts = [];
            let pageIndex = 0;
            let latest = [];

            const flushPage = async () => {
                if (pageIndex === 0 && renderOptions.composition?.latestPosts) {
                    latest = pagePosts.slice(0, renderOptions.composition.latestPosts.limit);
                }
                const id = await this.renderGroupPostListPage(renderPage, renderOptions, siteStorageDir, renderData, pagePosts, pageIndex);
                files?.set(pageIndex ? `${pageIndex + 1}/index.html` : 'index.html', id);
                pagePosts = [];
                pageIndex += 1;
            };

            await app.ms.group.forEachHydratedGroupPostBatch(entityId, {
                ...(renderOptions.composition ? {filters: {status: PostStatus.Published}} : {}),
                maxRefs: renderPostCount,
                batchLimit: generatedGroupPostBatchLimit,
                listParams: {
                    sortBy: 'publishedAt',
                    sortDir: 'desc'
                },
                hydrateOptions: {
                    includeRepostOf: true
                }
            }, async ({groupPosts}) => {
                if (renderOptions.composition && groupPosts.some(post => post.status !== PostStatus.Published
                    || post.isDeleted || !Number.isSafeInteger(Number(post.localId)) || Number(post.localId) < 1)) {
                    throw new Error('site_composition_posts_changed');
                }
                const postObjects = await this.preparePostObjectsForRender(userId, renderOptions, siteStorageDir, groupPosts, renderedCount, renderProgressTotal, renderCache);
                await pIteration.forEachSeries(postObjects, async (postObject) => {
                    const id = await this.renderGroupPostPage(renderPage, renderOptions, siteStorageDir, renderData, postObject);
                    if (files) {
                        files.set(`post/${postObject.id}/index.html`, id);
                        for (const content of postObject.contents) {
                            if (content.type !== 'text') {
                                files.set(originalPath(content), content.storageId);
                            }
                        }
                    }
                    pagePosts.push(postObject);
                    if (pagePosts.length >= renderData.postsPerPage) {
                        await flushPage();
                    }
                });
            });

            if (pagePosts.length) {
                await flushPage();
            }
            if (renderOptions.composition && renderedCount.count !== renderPostCount) {
                throw new Error('site_composition_posts_changed');
            }
            return latest;
        }

        async getOrCreateStaticSite(userId, entityType, entityId, options) {
            const {site} = options;
            if (!site || !site.name || !site.title) {
                throw new Error("incorrect_static_site_options");
            }
            let staticSite = await models.StaticSite.findOne({where: {userId, entityType, entityId: entityId.toString()}});
            if (!staticSite) {
                staticSite = await this.createDbStaticSite({userId, entityType, entityId, title: site.title, name: site.name, options: JSON.stringify(options)});
                await this.bindSiteToStaticId(userId, staticSite.id);
                staticSite = await models.StaticSite.findOne({where: {id: staticSite.id}});
            }
            return staticSite;
        }

        // Old manager tabs and saved import actions may omit composition or still
        // point at an earlier publication. Never render from an unpublished draft.
        private async publishedComposition(site: IStaticSite, requested?: SiteComposition, preserveDirectImport = false) {
            const draft = await models.EditorDraft.findByPk(site.id, {attributes: ['directoryContentId']});
            // A draft without a published directory must not revive stale options.
            if (preserveDirectImport && !draft && site.storageId && !requested) {
                return parseStoredStaticSiteOptions(site).composition;
            }
            if (!draft?.directoryContentId) {
                return;
            }
            const feedPath = parseStoredStaticSiteOptions(site).composition?.feedPath === 'feed' ? 'feed' : 'blog';
            if (requested && (requested.directoryContentId !== draft.directoryContentId
                || requested.feedPath !== feedPath || requested.latestPosts)) {
                throw new Error('site_composition_publication_changed');
            }
            return {directoryContentId: draft.directoryContentId, feedPath};
        }

        // A first editor publication can also arrive during a legacy render.
        private async updateUnchangedSite(site: IStaticSite, data) {
            const {id, storageId, options} = site;
            const result = await models.StaticSite.update(data, {where: {id, storageId, options}});
            if (!result[0]) {
                throw new Error('site_composition_publication_changed');
            }
            return result;
        }

        async generateGroupSite(userId, renderArgs: IStaticSiteRenderArgs, options: any = {}): Promise<string> {
            if (options.composition) {
                return (await this.generateComposedGroupSite(userId, renderArgs, options)).storageId;
            }
            // log('generateGroupSite', {userId, entityType, entityId, options});
            const {entityType, entityId} = renderArgs;
            const {
                staticSite,
                siteStorageDir,
                renderData,
                manifestStorageId,
                renderPostCount
            } = await this.prepareGroupSiteRenderContext(userId, entityType, entityId, options);
            const composition = await this.publishedComposition(staticSite);
            if (composition) {
                return (await this.generateComposedGroupSite(userId, renderArgs, {...options, composition})).storageId;
            }
            const renderOptions = renderData.options;

            // VueSSR: initialize app
            const {renderPage, css} = await prepareRender(renderData);
            const {id: cssStorageId} = await app.ms.storage.saveFileByData(css + (renderOptions.stylesCss || ''));
            await app.ms.storage.copyFileFromId(cssStorageId, `${siteStorageDir}/style.css`);

            // VueSSR: render main page
            /*  Example for file write:
                async renderAndWrite(renderPage, routePath) {
                    const htmlContent = await renderPage(routePath);
                    fs.writeFileSync(routePath + '/index.html', htmlContent);
                }
             */
            await this.copySiteAssets(siteStorageDir, renderData.options.site.avatarStorageId);

            await this.renderGroupPostBatchPages(userId, entityId, renderPage, renderOptions, siteStorageDir, renderData, renderPostCount);

            const storageId = await app.ms.storage.getDirectoryId(siteStorageDir);
            const baseData = {storageId, lastEntityManifestStorageId: manifestStorageId, options: JSON.stringify(renderOptions)};
            await this.updateUnchangedSite(staticSite, baseData);
            return storageId;
        }

        async getCompositionSource(userId: number, composition: SiteComposition) {
            const source = await app.ms.database.getContent(composition.directoryContentId);
            if (!source || source.userId !== userId || source.mimeType !== ContentMimeType.Directory
                || source.isDeleted || source.isRemote || source.encryptedManifestStorageId || !source.storageId) {
                throw new Error('incorrect_site_composition_directory');
            }
            return source;
        }

        private async generateEditorSite(userId, apiKeyId, renderArgs, options) {
            const key = await this.editor.publicationKey(userId, apiKeyId);
            return app.runWithApiKey(key, () => withStorageFence(app, 'shared', async assertHeld => {
                if (typeof app.ms.storage.node?.files?.rm !== 'function') {
                    throw Error('incorrect_site_composition_source');
                }
                const prepared = await this.editor.preparePublication(userId, apiKeyId, renderArgs, options);
                const normalized = normalizeStaticSiteOptions({...prepared, asyncOperationId: options.asyncOperationId});
                return this.publishComposedGroupSite(userId, renderArgs, normalized, assertHeld, apiKeyId);
            }));
        }

        async generateComposedGroupSite(userId: number, renderArgs: IStaticSiteRenderArgs, options: any) {
            if (renderArgs.editor) {
                throw Error('incorrect_site_composition_source');
            }
            return withStorageFence(app, 'shared', assertHeld =>
                this.publishComposedGroupSite(userId, renderArgs, options, assertHeld));
        }

        private async publishComposedGroupSite(userId, renderArgs: IStaticSiteRenderArgs, options, assertHeld, apiKeyId = null) {
            const composition = normalizeSiteComposition(options.composition);
            const {entityType, entityId} = renderArgs;
            if (entityType !== 'group' || !await app.ms.group.isAdminInGroup(userId, entityId)
                || typeof app.ms.storage.node?.files?.rm !== 'function') {
                throw new Error('incorrect_site_composition_source');
            }
            const storage = app.ms.storage;
            const source = await this.getCompositionSource(userId, composition);
            if (options.compositionSourceCid && options.compositionSourceCid !== source.storageId) {
                throw new Error('site_composition_source_changed');
            }
            const {entries, html} = await readCompositionSource(storage.node, source.storageId, composition.feedPath);
            const slot = composition.latestPosts && findPostsSlot(html);
            const directory = `/ssg-composed-${randomUUID()}`;
            const blog = `${directory}/${composition.feedPath}`;
            try {
                await storage.copyFileFromId(source.storageId, directory);
                const {staticSite, renderData, manifestStorageId, renderPostCount} =
                    await this.prepareGroupSiteRenderContext(userId, entityType, entityId, options, blog);
                if (!renderArgs.editor) {
                    await this.publishedComposition(staticSite, composition);
                }
                const renderOptions = renderData.options;
                // An unchanged review may have waited behind a newer indexing choice.
                // Use the same site snapshot checked again under lock at cutover.
                if (renderArgs.editor?.preserveSearchIndexing) {
                    renderOptions.allowSearchIndexing = parseStoredStaticSiteOptions(staticSite)?.allowSearchIndexing === true;
                }
                delete renderOptions.compositionSourceCid;
                const {composition: _composition, asyncOperationId: _operationId, ...publicOptions} = renderOptions;
                renderData.options = publicOptions;
                const {renderPage, css} = await prepareRender(renderData);
                const cssFile = await storage.saveFileByData(css + (renderOptions.stylesCss || ''));
                await storage.copyFileFromId(cssFile.id, `${blog}/style.css`);
                const favicon = await this.copySiteAssets(blog, renderOptions.site.avatarStorageId);
                const files = new Map<string, string>([
                    ['style.css', cssFile.id], ['public/client.js', clientScriptStorageId], ['favicon.ico', favicon]
                ]);
                const latest = await this.renderGroupPostBatchPages(userId, entityId, renderPage, renderOptions, blog, renderData, renderPostCount, files);
                if (slot) {
                    const index = html.slice(0, slot.start) + renderLatestPosts(latest, composition.feedPath) + html.slice(slot.end);
                    const file = await storage.saveFileByData(index);
                    await storage.copyFileFromId(file.id, `${directory}/index.html`);
                    entries.set('index.html', file.id);
                    if (latest.length) {
                        for (const name of ['latest-posts.css', 'latest-posts.js']) {
                            const asset = await storage.saveFileByData(fs.readFileSync(new URL(`./site/${name}`, import.meta.url)));
                            await storage.copyFileFromId(asset.id, `${blog}/${name}`);
                            files.set(name, asset.id);
                        }
                    }
                }
                const storageId = await storage.getDirectoryId(directory);
                await proveLocalDag(app, storageId);
                await verifyComposition(storage.node, storageId, entries, composition.feedPath, files, publicDirStorageId);
                await provePin(storage, storageId, true);
                await assertHeld();
                const group = await app.ms.group.getLocalGroup(userId, entityId);
                if (group.isPublic !== true || group.isEncrypted || group.isRemote) {
                    throw new Error('incorrect_site_composition_group');
                }
                await app.ms.database.sequelize.transaction(async transaction => {
                    const current = await models.StaticSite.findByPk(staticSite.id, {transaction, lock: transaction.LOCK.UPDATE});
                    if (!current || current.storageId !== staticSite.storageId || current.staticId !== staticSite.staticId
                        || current.options !== staticSite.options) {
                        throw new Error('site_composition_publication_changed');
                    }
                    await assertHeld();
                    if (renderArgs.editor) {
                        await this.editor.markPublished(userId, current, renderArgs.editor, composition.directoryContentId,
                            transaction, apiKeyId, Number(entityId));
                    }
                    await app.ms.staticId.bindToStaticIdByGroup(userId, entityId, storageId, current.staticId, transaction);
                    await current.update({storageId, lastEntityManifestStorageId: manifestStorageId, options: JSON.stringify(renderOptions)}, {transaction});
                    await assertHeld();
                });
                await app.ms.staticId.compactStaticIdHistory({staticId: staticSite.staticId}).catch(error => log('static ID history compaction failed', error));
                return {storageId, staticSiteId: staticSite.id};
            } finally {
                await storage.node.files.rm(directory, {recursive: true}).catch(error => log('composed site staging cleanup failed', error));
            }
        }

        async saveSiteAssets() {
            if (!publicDirStorageId) {
                ({id: publicDirStorageId} = await app.ms.storage.saveDirectory(`${helpers.getCurDir()}/modules/staticSiteGenerator/site/public`));
            }
            if (!faviconStorageId) {
                const uiPath = `${helpers.getCurDir()}/../node_modules/@geesome/ui`;
                let faviconPath;
                try {
                    fs.readdirSync(uiPath).some(name => {
                        if (name.startsWith('favicon.')) {
                            faviconPath = `${uiPath}/${name}`;
                            return true;
                        }
                    });
                    if (!faviconPath) {
                        faviconPath = `${uiPath}/assets/favicon.ico`;
                    }
                    ({id: faviconStorageId} = await app.ms.storage.saveFileByPath(faviconPath));
                } catch (e) {
                    console.warn('ssg favicon', e);
                }
            }
            if (!clientScriptStorageId) {
                ({id: clientScriptStorageId} = await app.ms.storage.saveFileByData(await buildBrowserClient()));
            }
        }

        async copySiteAssets(siteStorageDir: string, faviconSourceStorageId?: string) {
            await this.saveSiteAssets();
            await app.ms.storage.copyFileFromId(publicDirStorageId, `${siteStorageDir}/public`);
            await app.ms.storage.copyFileFromId(clientScriptStorageId, `${siteStorageDir}/public/client.js`);
            const faviconId = faviconSourceStorageId || faviconStorageId;
            if (faviconId) {
                await app.ms.storage.copyFileFromId(faviconId, `${siteStorageDir}/favicon.ico`);
            }
            return faviconId;
        }

        async generateContentListSite(userId, renderArgs: IStaticSiteRenderArgs, options: any = {}, queue = null): Promise<{storageId, staticSiteId}> {
            options = normalizeStaticSiteOptions(options);
            options.archiveApiBase = options.archive ? '/api/v1' : undefined;
            if (options.replacementId) {
                return this['replacements'].withRender(userId, options.replacementId, renderArgs, options,
                    () => this.generateContentListSiteRevision(userId, renderArgs, options, queue));
            }
            return this.generateContentListSiteRevision(userId, renderArgs, options, queue);
        }

        async generateContentListSiteRevision(userId, renderArgs, options, queue) {
            const {entityType} = renderArgs;
            const entityIds = options.replacementId
                ? await this['replacements'].renderIds(userId, options.replacementId, renderArgs.entityIds)
                : renderArgs.entityIds;
            const prepared = await this.prepareContentListForRender(userId, entityType, entityIds, options);
            try {
                return await this.saveContentListRevision(prepared, options, queue);
            } catch (error) {
                if (!options.replacementId) {
                    await this['replacements'].discardScratch(userId, null, prepared.siteStorageDir.split('/').pop());
                }
                throw error;
            }
        }

        private async saveContentListRevision({paths, staticSite, siteStorageDir, renderData}, options, queue) {
            for (const [path, cid] of paths) {
                await app.ms.storage.copyFileFromId(cid, siteStorageDir + '/' + path);
            }
            const {renderPage, css} = await prepareRender(renderData);
            const {id: cssStorageId} = await app.ms.storage.saveFileByData(css + (options.stylesCss || ''));
            await app.ms.storage.copyFileFromId(cssStorageId, `${siteStorageDir}/style.css`);

            await this.copySiteAssets(siteStorageDir);

            renderData.defaultRoute = 'content-list';

            const {id: clientDataStorageId} = await app.ms.storage.saveFileByData('export default ' + JSON.stringify(renderData));
            await app.ms.storage.copyFileFromId(clientDataStorageId, `${siteStorageDir}/clientData.js`);

            const indexId = await this.renderAndSave(renderPage, options, siteStorageDir, `/${renderData.defaultRoute}`, 'simple');
            log('renderAndSave done');
            const storageId = await app.ms.storage.getDirectoryId(siteStorageDir);
            await verifyTree(app.ms.storage, storageId, renderData.contents,
                {'clientData.js': clientDataStorageId, 'index.html': indexId, 'style.css': cssStorageId,
                    'public/client.js': clientScriptStorageId});
            const checkpoint = queue ? transaction => renderRecovery.checkpoint(queue, {id: options.asyncOperationId},
                {storageId, staticSiteId: staticSite.id}, transaction) : null;
            await this['replacements'].finishRevision(siteStorageDir, storageId, staticSite, options, false, checkpoint);
            return {storageId, staticSiteId: staticSite.id};
        }

        async postToObj(options, siteStorageDir, gp, renderCache: StaticSiteRenderCache = createStaticSiteRenderCache()) {
            if (!gp) {
                return null;
            }
            if (gp.id) {
                const cachedPostObject = getCachedPostObject(renderCache, gp.id);
                if (cachedPostObject) {
                    return cachedPostObject;
                }
            }

            const sourcePost = options.composition ? {
                ...gp,
                contents: gp.contents.filter(content => !content.isDeleted && !content.encryptedManifestStorageId
                    && !content.isEncrypted && content.isPrivate !== true && content.postsContents?.isPrivate !== true)
            } : gp;
            const contents = sanitizeStaticSiteContents(
                await app.ms.group.getPostContentDataWithUrl(sourcePost, '', getContentProjectionOptions(renderCache))
            );
            if (options.composition) {
                for (const content of contents) {
                    if (content.type !== 'text') {
                        await app.ms.storage.copyFileFromId(content.storageId, `${siteStorageDir}/${originalPath(content)}`);
                    }
                }
            } else {
                await this.copyContentsToSite(siteStorageDir, contents);
            }
            const postObject = {
                id: gp.localId,
                lang: options.lang,
                contents,
                group: gp.group ? pick(gp.group, ['name', 'title', 'manifestStorageId', 'manifestStaticStorageId', 'propertiesJson']) : null,
                replyTo: null,
                repostOf: null,
                date: gp.publishedAt.getTime(),
                ...getPostTitleAndDescription(gp, contents, options.post)
            };
            if (gp.id) {
                setCachedPostObject(renderCache, gp.id, postObject);
            }
            if (!options.composition) {
                postObject.replyTo = await this.postToObj(options, siteStorageDir, gp.replyTo, renderCache);
                postObject.repostOf = await this.postToObj(options, siteStorageDir, gp.repostOf, renderCache);
            }
            return postObject;
        }

        async copyContentsToSite(siteStorageDir, contents: IContentData[], numericNames = false) {
            const copied = {};
            await pIteration.forEach(contents, async (c: IContentData, index) => {
                if (copied[c.storageId]) {
                    return;
                }
                await app.ms.storage.nodeLs(c.storageId).then(r => {
                    // log('res fileLs', c.name, c.storageId, r);
                }).catch(e => {
                    console.error('err fileLs', c.storageId, e);
                });
                const contentPath = `${siteStorageDir}/content`;
                if(c.type !== 'text') {
                    const prefix = numericNames ? `${index + 1}_` : ``;
                    await app.ms.storage.copyFileFromId(c.storageId, `${contentPath}/${prefix}${c.storageId}.${c.extension}`).catch(e => console.warn('copyContentsToSite', e.message));
                    await app.ms.storage.copyFileFromId(c.previewStorageId, `${siteStorageDir}/preview/${prefix}${c.previewStorageId}.${c.previewExtension}`).catch(e => console.warn('copyContentsToSite', e.message));
                }
                copied[c.storageId] = true;
            });
        }

        async renderAndSave(renderPage, options, storageDir, path, type, p = null, route = path || '/') {
            let pageTitle = '';
            if (type === 'simple') {
                pageTitle = `${options.site.title}`;
            } else if (type === 'main') {
                pageTitle = `${options.site.title} - Main page`;
            } else if (type === 'page') {
                pageTitle = `${options.site.title} - Page #${last(path.split('/'))}`;
            } else if (type === 'post') {
                pageTitle = `${options.site.title} - ${p && p.pageTitle ? p.pageTitle : 'Post #' + p.id}`;
            }
            const pageDescription = type === 'post' && p && p.pageDescription ? p.pageDescription : options.site.description;
            const postImages = type === 'post' && p ? p.contents.filter(c => c.type === 'image') : [];
            const imageUrl = postImages.length && !options.composition ? postImages[0].url : options.site.avatarUrl;

            const headers = getOgHeaders(options.site.title, options.lang, pageTitle, pageDescription, imageUrl)
                .concat(getStaticSiteRobotsHeaders(options));
            const htmlContent = await renderPage(route, headers);
            const {id: storageId} = await app.ms.storage.saveFile(htmlContent);
            if (type !== 'simple') {
                storageDir += path;
            }
            await app.ms.storage.copyFileFromId(storageId, `${storageDir}/index.html`);
            return storageId;
        }

        async updateDbStaticSite(id, data) {
            return models.StaticSite.update(data, {where: {id}});
        }

        async createDbStaticSite(data) {
            return models.StaticSite.create(data);
        }

        async bindSiteToStaticId(userId, staticSiteId) {
            const staticSite = await models.StaticSite.findOne({where: {id: staticSiteId}});
            if (!staticSite) {
                throw new Error("static_site_not_found");
            }
            const {entityType, entityId, name} = staticSite;
            log('entityType', entityType, 'entityId', entityId, 'name', name);
            let staticId;
            if (entityType === 'group') {
                staticId = await app.ms.staticId.getOrCreateStaticGroupAccountId(userId, entityId, name);
                const result = await app.ms.database.sequelize.transaction(async transaction => {
                    const current = await models.StaticSite.findByPk(staticSiteId, {transaction, lock: transaction.LOCK.UPDATE});
                    if (!current || current.name !== name) {
                        throw new Error('static_site_changed');
                    }
                    if (current.storageId) {
                        await app.ms.staticId.bindToStaticIdByGroup(userId, entityId, current.storageId, staticId, transaction);
                    }
                    return models.StaticSite.update({staticId}, {where: {id: staticSiteId}, transaction});
                });
                await app.ms.staticId.compactStaticIdHistory({staticId}).catch(error => log('static ID history compaction failed', error));
                return result;
            } else {
                staticId = await app.ms.staticId.getOrCreateStaticAccountId(userId, name);
                if (staticSite.storageId) {
                    await app.ms.staticId.bindToStaticId(userId, staticSite.storageId, staticId);
                }
            }
            return this.updateDbStaticSite(staticSite.id, {staticId, name});
        }

        async getStaticSiteInfo(userId, renderArgs: IStaticSiteRenderArgs) {
            let {entityType, entityId, entityIds} = renderArgs;
            if (entityIds) {
                entityId = this.entityIdsToKey(entityIds);
            }
            const where: any = {entityType, entityId: entityId.toString()};
            if (entityType === 'group') {
                if(!(await app.ms.group.canEditGroup(userId, entityId))) {
                    throw new Error("not_permitted");
                }
            } else {
                where.userId = userId;
            }

            return models.StaticSite.findOne({ where }) as IStaticSite;
        }

        async getStaticSiteList(userId: number, entityType?: string, listParams: IListParams = {}) {
            app.ms.database.setDefaultListParamsValues(listParams, staticSiteListParams);

            const where: any = {userId};
            if (entityType) {
                where['entityType'] = entityType;
            }
            const {sortBy, sortDir, limit, offset} = listParams;
            return models.StaticSite.findAll({ where, limit, offset, order: [[sortBy, sortDir.toUpperCase()]]}) as IStaticSite[];
        }

        async getStaticSiteCount(userId: number, entityType?: string, listParams: IListParams = {}) {
            const where: any = {userId};
            if (entityType) {
                where['entityType'] = entityType;
            }
            return models.StaticSite.count({ where });
        }

        async getStaticSiteResponse(userId: number, entityType?: string, listParams: IListParams = {}) {
            listParams = helpers.prepareListParams(listParams, staticSiteListParams);

            return {
                list: await this.getStaticSiteList(userId, entityType, listParams),
                total: await this.getStaticSiteCount(userId, entityType)
            }
        }

        isAutoActionAllowed(userId, funcName, funcArgs) {
            return ['addRenderToQueueAndProcess', 'runRenderAndWaitForFinish', 'bindSiteToStaticId'].includes(funcName);
        }

        async updateStaticSiteInfo(userId, staticSiteId, updateData) {
            const staticSiteInfo = await models.StaticSite.findOne({where: {id: staticSiteId, userId}}) as IStaticSite;
            if (!staticSiteInfo) {
                throw new Error("static_site_not_found");
            }
            updateData = prepareStaticSiteUpdateData(pick(updateData, ['name', 'title', 'options']));
            const {entityType, entityId, name} = staticSiteInfo;
            if (entityType === 'group' && updateData.options !== undefined) {
                const options = JSON.parse(updateData.options);
                // Editing metadata alone cannot turn the published DAG into a legacy MFS site.
                const composition = await this.publishedComposition(staticSiteInfo, options.composition, true);
                if (composition) {
                    updateData.options = JSON.stringify({...options, composition});
                }
            }
            if (name && updateData['name'] && updateData['name'] !== name) {
                if (entityType === 'group') {
                    await app.ms.staticId.renameGroupStaticAccountId(userId, entityId, name, updateData['name']);
                } else {
                    await app.ms.staticId.renameStaticAccountId(userId, name, updateData['name']);
                }
            }
            return this.updateUnchangedSite(staticSiteInfo, updateData);
        }

        async flushDatabase() {
            await pIteration.forEachSeries(['EditorDraft', 'RenderReceipt', 'RenderRecovery', 'Publication', 'Revision', 'StaticSite'], (modelName) => {
                return models[modelName].destroy({where: {}});
            });
        }
    }

    return new StaticSiteGenerator();
}
