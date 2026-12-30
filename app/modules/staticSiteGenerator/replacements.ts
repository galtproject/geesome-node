import {postIpfsLinks} from './publicationLinks.js';
import {imageSourceSnapshot} from '../content/resave.js';
import {randomUUID} from 'node:crypto';
import {promote, provePin, publishedSite, verifyTree} from './contentListPublication.js';
import {imagePolicy, optimizationRequest} from '../drivers/convert/imageOptimize.js';
import {contentIds, problem, requestKey} from '../content/publicationInput.js';
import {storageAdmissionFenceOptions, withStorageFence, withStorageTaskLock, withStorageControlTaskLock} from '../../storageLifecycle.js';
import {digest, normalizeStorageId, sameCid} from '../../storageIdentity.js';
import {pageCid, readSiteData} from './siteData.js';
import {finalizeReplacement, assertCurrentPublication} from './replacementFinalization.js';
import {SiteReplacementJobs} from './replacementJobs.js';

export class SiteReplacements {
    jobs;
    constructor(public app, public models) {
        this.jobs = new SiteReplacementJobs(app, 'site-replacement');
    }
    finalize(userId, id, body, apiKeyId = null) {
        return withStorageControlTaskLock(this.app, `site-replacement:${id}`, () =>
            finalizeReplacement(this, userId, id, body, apiKeyId));
    }
    assertCurrentPublication(row) {
        return assertCurrentPublication(this, row);
    }
    authorize(userId, apiKeyId = null, destructive = false) {
        return this.app.ms.content.publicationImages.authorize(userId, apiKeyId, destructive);
    }
    owned(userId, id) { return this.app.ms.content.publicationImages.owned(userId, id); }
    async publication(userId, postId) {
        if (!Number.isSafeInteger(Number(postId)) || Number(postId) <= 0) {
            problem('image_replacement_post_invalid', 400);
        }
        const post = await this.app.ms.group.getPost(userId, Number(postId));
        if (!post || post.isDeleted || !await this.app.ms.group.isAdminInGroup(userId, post.groupId)) {
            problem('image_replacement_post_not_owned', 403);
        }
        return post;
    }

    membership(post) {
        return JSON.parse(post.propertiesJson || '{}').membership || {};
    }

    async requestReplacement(userId, input, apiKeyId = null) {
        const ids = contentIds(input.contentIds);
        if (input.imagePolicy !== undefined || input.optimize !== undefined) {
            problem('image_optimization_driver_required', 400);
        }
        const optimization = optimizationRequest(input.driver);
        if (!optimization) {
            problem('image_optimization_driver_required', 400);
        }
        const driver = optimization.watermark;
        const key = requestKey(input.requestKey);
        if (input.deleteReplacedFiles !== undefined && typeof input.deleteReplacedFiles !== 'boolean') {
            problem('image_replacement_cleanup_flag_invalid', 400);
        }
        const request = {contentIds: ids, ...(optimization.policy !== imagePolicy() ? {imagePolicy: optimization.policy} : {}), ...(driver ? {driver} : {}), previousSiteStorageId: input.previousSiteStorageId
            ? normalizeStorageId(input.previousSiteStorageId) : null,
            postId: input.postId ? Number(input.postId) : null, deleteReplacedFiles: input.deleteReplacedFiles === true};
        await this.authorize(userId, apiKeyId, request.deleteReplacedFiles);
        const hash = digest(request);
        const accepted = await this.jobs.byKey(userId, key);
        if (accepted) {
            if (accepted.requestHash !== hash) {
                problem('image_replacement_idempotency_conflict');
            }
            return this.status(userId, accepted.id);
        }
        return withStorageFence(this.app, 'shared', async () => {
            const sources = [];
            for (const id of ids) {
                sources.push(imageSourceSnapshot(await this.owned(userId, id)));
            }
            let previous = null;
            if (request.previousSiteStorageId) {
                const site = await publishedSite(this.models, request.previousSiteStorageId, {userId});
                if (!site) {
                    problem('image_replacement_site_not_owned', 403);
                }
                const page = await readSiteData(this.app.ms.storage, request.previousSiteStorageId);
                const sourceById = new Map(sources.map(source => [source.id, source]));
                if (JSON.stringify([...new Set(page.contents?.map(c => Number(c.id)))]) !== JSON.stringify(ids)
                    || page.contents.some(c => !sameCid(c.storageId, sourceById.get(Number(c.id))?.storageId))) {
                    problem('image_replacement_source_mismatch');
                }
                const post = await this.publication(userId, request.postId);
                const group = post.group || await this.app.ms.group.getGroup(post.groupId);
                if (request.deleteReplacedFiles && (group.isPublic || group.isEncrypted)) {
                    problem('image_retirement_requires_private_membership_group');
                }
                const metadata = this.membership(post);
                const links = await postIpfsLinks(this.app.ms.storage, post);
                const linked = links.some(link => ['', '/'].includes(link.path) && sameCid(link.cid, request.previousSiteStorageId));
                if (!(linked || metadata.pageUrl && sameCid(pageCid(metadata.pageUrl), request.previousSiteStorageId))) {
                    problem('image_replacement_publication_changed');
                }
                const archive = await this.app.ms.archive.getArchive(request.previousSiteStorageId);
                const paths = (await this.models.Revision.findAll({where: {userId, staticSiteId: site.id, storageId: request.previousSiteStorageId, retiredAt: null}}))
                    .map(row => ({path: row.workPath, cid: request.previousSiteStorageId}));
                if (request.deleteReplacedFiles && paths.some(item => item.path.startsWith('/ssg-retained/'))) {
                    problem('image_replacement_external_retention_active');
                }
                if (!paths.length) {
                    paths.push({path: `/${site.staticId}-site`, cid: request.previousSiteStorageId});
                }
                previous = {siteId: site.id, staticId: site.staticId, storageId: request.previousSiteStorageId,
                    archiveStorageId: archive?.archivedStorageId || null, paths, sourceKey: metadata.sourceKey,
                    postId: post.id, groupId: post.groupId};
            }
            const replacement = await this.jobs.create(userId, apiKeyId, key, {requestKey: key,
                requestHash: hash, status: 'preparing', input: {...request, sources, previous}, result: null, error: null});
            if (replacement.requestHash !== hash) {
                problem('image_replacement_idempotency_conflict');
            }
            return this.status(userId, replacement.id);
        }, storageAdmissionFenceOptions(this.app));
    }

    async replacement(userId, id, transaction = undefined) {
        const replacement = await this.jobs.get(userId, id, transaction);
        if (!replacement) {
            problem('image_replacement_not_found', 404);
        }
        return replacement;
    }

    async status(userId, id) {
        const replacement = await this.replacement(userId, id);
        return {id: replacement.id, status: replacement.status, result: replacement.result, error: replacement.error};
    }

    async withRender(userId, replacementId, renderArgs, options, run) {
        return withStorageTaskLock(this.app, `render:${replacementId}`, async () => {
            const row = await this.replacement(userId, replacementId);
            const {asyncOperationId, ...frozenOptions} = options;
            const renderHash = digest({renderArgs, options: frozenOptions});
            if (row.result?.renderHash && row.result.renderHash !== renderHash) {
                problem('image_replacement_render_conflict');
            }
            if (row.result?.storageId || row.result?.renderRevisionId) {
                const revision = await this.models.Revision.findOne({where: {id: row.result.revisionId || row.result.renderRevisionId,
                    userId, replacementId, retiredAt: null}});
                if (revision?.storageId && row.result.renderHash === renderHash) {
                    return this.replay(row, revision, options);
                }
                if (row.result.storageId) {
                    problem('image_replacement_render_conflict');
                }
            }
            if (row.status !== 'preparing') {
                problem('image_replacement_render_conflict');
            }
            await row.update({result: {...row.result, renderHash}});
            try {
                return await run();
            } catch (error) {
                await this.discardUnfinishedRevision(userId, replacementId);
                throw error;
            }
        });
    }

    async renderIds(userId, replacementId, requestedIds) {
        const replacement = await this.replacement(userId, replacementId);
        if (replacement.status !== 'preparing'
            || JSON.stringify(replacement.input.contentIds) !== JSON.stringify(requestedIds)) {
            problem('image_optimization_render_mismatch');
        }
        const outputs = [];
        for (const source of replacement.input.sources) {
            const content = await this.app.ms.content.publicationImages.saved(userId, source.id, null, undefined, replacement.input.driver, imagePolicy(replacement.input.imagePolicy));
            if (!content) {
                problem('image_optimization_not_ready');
            }
            outputs.push({sourceContentId: source.id, sourceManifestStorageId: source.manifestStorageId,
                sourceStorageId: source.storageId, sourcePreviewStorageId: source.mediumPreviewStorageId,
                sourceSmallPreviewStorageId: source.smallPreviewStorageId, content});
        }
        await replacement.update({result: {...replacement.result, images: outputs}});
        return outputs.map(image => image.content.id);
    }

    async discardUnfinishedRevision(userId, replacementId) {
        const row = await this.replacement(userId, replacementId);
        const id = row.result?.renderRevisionId;
        if (!id) {
            return;
        }
        await this.discardScratch(userId, replacementId, id);
    }

    async discardScratch(userId, replacementId, id) {
        const revision = await this.models.Revision.findOne({where: {id, userId, replacementId, storageId: null}});
        if (!revision) {
            return; // A published immutable root must never be discarded as scratch.
        }
        const path = `/ssg-revisions/${id}`;
        if (revision.workPath !== path || !/^[a-f0-9-]{36}$/.test(id)) {
            problem('image_retirement_path_invalid');
        }
        try {
            await this.app.ms.storage.node.files.rm(path, {recursive: true});
        } catch (error) {
            if (!/not found|not exist|no link named|no such file/i.test(error.message)) {
                throw error;
            }
        }
        await revision.destroy();
    }

    async beginRevision(userId, staticSiteId, replacementId = null) {
        if (replacementId) {
            await this.discardUnfinishedRevision(userId, replacementId);
        }
        const id = randomUUID();
        const workPath = `/ssg-revisions/${id}`;
        await this.models.Revision.create({id, userId, staticSiteId, replacementId, workPath});
        if (replacementId) {
            const row = await this.replacement(userId, replacementId);
            if (row.status !== 'preparing') {
                problem('image_replacement_render_conflict');
            }
            await row.update({result: {...row.result, renderRevisionId: id}});
        }
        await this.app.ms.storage.makeDir(workPath);
        return workPath;
    }

    async replay(row, revision, options) {
        const {userId, result} = row;
        const id = revision.staticSiteId;
        const storageId = result.storageId || revision.storageId;
        if (!sameCid(revision.storageId, storageId) || result.storageId && result.staticSiteId !== id
            || revision.workPath !== '/ssg-revisions/' + revision.id) {
            problem('image_replacement_render_conflict');
        }
        return withStorageFence(this.app, 'shared', async assertHeld => {
            const {contents} = await verifyTree(this.app.ms.storage, storageId);
            if (contents.length !== result.images?.length || contents.some((item, index) =>
                Number(item.id) !== Number(result.images[index].content.id)
                || !sameCid(item.storageId, result.images[index].content.storageId))) {
                problem('image_replacement_render_mismatch');
            }
            if (result.storageId && await publishedSite(this.models, storageId, {userId, id})) {
                await provePin(this.app.ms.storage, storageId, true);
                await assertHeld();
            } else {
                // Older workers could persist the revision before switching the site.
                const site = await this.models.StaticSite.findOne({where: {userId, id, entityType: 'content-list'}});
                if (!site || !['preparing', 'rendered'].includes(row.status)
                    || site.storageId && !sameCid(site.storageId, row.input.previous?.storageId)
                    && !sameCid(site.storageId, storageId)) {
                    problem('image_replacement_render_conflict');
                }
                await this.finishRevision(revision.workPath, storageId, site, options, true);
            }
            return {storageId, staticSiteId: id};
        });
    }

    async finishRevision(workPath, storageId, site, options, recovery = false, checkpoint = null) {
        const revision = await this.models.Revision.findOne({where: {workPath, retiredAt: null,
            userId: site.userId, staticSiteId: site.id, replacementId: options.replacementId || null}});
        if (!revision || revision.storageId && (!recovery || !sameCid(revision.storageId, storageId))) {
            problem('image_replacement_render_conflict');
        }
        const row = revision.replacementId ? await this.replacement(revision.userId, revision.replacementId) : null;
        if (row && (row.status !== 'preparing' && !(recovery && row.status === 'rendered')
            || row.result?.renderRevisionId !== revision.id)) {
            problem('image_replacement_render_conflict');
        }
        await withStorageFence(this.app, 'shared', assertHeld => promote(this.app, this.models,
            site, revision, storageId, options, assertHeld, async transaction => {
                await checkpoint?.(transaction);
                if (row) {
                    await row.update({status: 'rendered', result: {...row.result, storageId: normalizeStorageId(storageId),
                        staticSiteId: revision.staticSiteId, revisionId: revision.id}}, transaction);
                }
            }));
    }
}
