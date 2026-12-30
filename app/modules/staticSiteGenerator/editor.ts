import {editorImportProof} from './composedProof.js';
import type {pageAssets} from './editorAssets.js';
import {editorPreviews, mediaSuffix} from './editorPreviews.js';
import {directoryPages} from './editorRoutes.js';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {checkThemeOwner, loadEditorTheme, readEditorFile} from './editorTheme.js';
import sharp from 'sharp';
import {normalizeStorageId} from '../../storageIdentity.js';
import {maxImagesPerSite, problem} from '../content/publicationInput.js';
import {editorImageIds, renderEditorPages, validateEditorDocument, type EditorDocument} from './editorPages.js';
import type {IGeesomeApp} from '../../interface.js';
import type IGeesomeStaticSiteGeneratorModule from './interface.js';

const formats = new Map([
    ['image/jpeg', 'jpeg'], ['image/png', 'png'], ['image/webp', 'webp'], ['image/gif', 'gif'], ['image/avif', 'avif']
]);
const maxImageBytes = 32 * 1024 * 1024;

function checkRevision(draft, revision) {
    if (revision !== (draft?.revision ?? 0)) {
        problem('site_editor_revision_changed');
    }
}

function checkComposition(site, draft) {
    const source = JSON.parse(site.options || '{}')?.composition;
    if (source && (!draft?.directoryContentId || draft.directoryContentId !== source.directoryContentId
        || !['blog', 'feed'].includes(source.feedPath) || source.latestPosts)) {
        problem('site_editor_unmanaged_composition');
    }
}

// Read one bounded original at a time. Never use a supplied filename or trust MIME alone.
async function copyImage(storage, image, directory: string, versioned: boolean, expect: ReturnType<typeof editorImportProof>['expect'],
    previews?: ReturnType<typeof editorPreviews>,
    addAsset?: ReturnType<typeof pageAssets>['add']) {
    const bytes = await readEditorFile(storage, image.storageId, Number(image.size));
    const metadata = await sharp(bytes).metadata().catch(() => null);
    const expected = image.mimeType === 'image/avif' ? 'heif' : formats.get(image.mimeType);
    if (!metadata || metadata.format !== expected || !metadata.width || !metadata.height) {
        problem('site_editor_image_unavailable', 400);
    }
    const suffix = mediaSuffix(bytes, formats.get(image.mimeType), versioned);
    const path = `media/${image.id}.${suffix}`;
    expect(path, bytes, image.storageId);
    await writeFile(join(directory, path), bytes);
    addAsset?.(image.id, bytes, metadata);
    await previews?.add(image.id, bytes, metadata);
    return suffix;
}

export class SiteEditor {
    constructor(private app: IGeesomeApp, private models, private generator: Pick<IGeesomeStaticSiteGeneratorModule, 'addRenderToQueueAndProcess'>) {}

    private async owned(userId: number, siteId: number) {
        if (!Number.isSafeInteger(siteId) || siteId <= 0) {
            problem('site_editor_site_unavailable', 403);
        }
        const site = await this.models.StaticSite.findOne({where: {id: siteId, userId, entityType: 'group'}});
        const groupId = Number(site?.entityId);
        if (!site || !Number.isSafeInteger(groupId) || groupId <= 0 || !await this.app.ms.group.isAdminInGroup(userId, groupId)) {
            problem('site_editor_site_unavailable', 403);
        }
        const group = await this.app.ms.group.getLocalGroup(userId, groupId);
        if (!group || group.isPublic !== true || group['isDeleted'] || group.isEncrypted || group.isRemote) {
            problem('site_editor_site_unavailable', 403);
        }
        const draft = await this.models.EditorDraft.findOne({where: {userId, staticSiteId: siteId}});
        checkComposition(site, draft);
        return {site, draft, groupId};
    }

    async load(userId: number, siteId: number) {
        const {site, draft} = await this.owned(userId, siteId);
        return {
            revision: draft?.revision ?? 0,
            document: draft?.document ?? {sections: [], pages: []},
            allowSearchIndexing: JSON.parse(site.options || '{}')?.allowSearchIndexing === true
        };
    }

    private async images(userId: number, document: EditorDocument, includedOnly: boolean) {
        const ids = editorImageIds(document, includedOnly);
        if (!ids.length) {
            return [];
        }
        if (ids.length > maxImagesPerSite) {
            problem('site_editor_too_large', 413);
        }
        const db = this.app.ms.database;
        const rows = await db.getUserContentListByIds(userId, ids);
        if (rows.length !== ids.length || await db.sequelize.model('postsContents').findOne({
            attributes: ['contentId'], where: {contentId: ids, isPrivate: true}
        })) {
            problem('site_editor_image_unavailable', 400);
        }
        let total = 0;
        for (const row of rows) {
            // Ordinary owner uploads have nullable isPublic. Explicitly private files cannot be included.
            if (row.userId !== userId || row.isDeleted || row.isRemote || row.isPrivate || row.isPublic === false
                || row['isEncrypted'] || row.encryptedManifestStorageId || !formats.has(row.mimeType)
                || !Number.isSafeInteger(Number(row.size)) || Number(row.size) <= 0) {
                problem('site_editor_image_unavailable', 400);
            }
            normalizeStorageId(row.storageId);
            total += Number(row.size);
            if (Number(row.size) > maxImageBytes || total > 1024 ** 3) {
                problem('site_editor_too_large', 413);
            }
        }
        return rows;
    }

    async save(userId: number, siteId: number, input) {
        const {draft} = await this.owned(userId, siteId);
        checkRevision(draft, input.revision);
        let document: EditorDocument;
        try {
            document = validateEditorDocument(input.document);
        } catch {
            problem('invalid_editor_document', 400);
        }
        if (Buffer.byteLength(JSON.stringify(document)) > 2 * 1024 * 1024) {
            problem('site_editor_too_large', 413);
        }
        await loadEditorTheme(this.app, userId, document, true);
        await this.images(userId, document, false);
        const update = {revision: input.revision + 1, document};
        const where = {staticSiteId: siteId, userId};
        if (draft) {
            const [affected] = await this.models.EditorDraft.update(update, {where: {...where, revision: input.revision}});
            if (!affected) {
                problem('site_editor_revision_changed');
            }
        } else {
            const [, created] = await this.models.EditorDraft.findOrCreate({where, defaults: {...where, ...update}});
            if (!created) {
                problem('site_editor_revision_changed');
            }
        }
        return update;
    }

    async publish(userId: number, siteId: number, input, apiKeyId = null) {
        const {site, draft, groupId} = await this.owned(userId, siteId);
        checkRevision(draft, input.revision);
        if (!draft) {
            problem('site_editor_draft_required', 400);
        }
        const preserveSearchIndexing = !Object.prototype.hasOwnProperty.call(input, 'allowSearchIndexing');
        if (!preserveSearchIndexing && typeof input.allowSearchIndexing !== 'boolean') {
            problem('invalid_editor_search_indexing', 400);
        }
        const document = validateEditorDocument(draft.document);
        const theme = await loadEditorTheme(this.app, userId, document);
        const images = await this.images(userId, document, true);
        const directory = await mkdtemp(join(tmpdir(), 'geesome-editor-'));
        try {
            const proof = editorImportProof();
            const suffixes = {};
            const versioned = !!theme?.routes;
            const previews = theme?.previews ? editorPreviews(document, directory, versioned, proof.expect) : undefined;
            if (images.length) {
                await mkdir(join(directory, 'media'));
            }
            for (const image of images) {
                suffixes[image.id] = await copyImage(this.app.ms.storage, image, directory, versioned, proof.expect, previews, theme?.shells.assets?.add);
            }
            const flat = renderEditorPages(document, site.title || site.name, suffixes, theme?.shells, previews?.files);
            const files = theme?.routes ? directoryPages(flat, theme.routes) : flat;
            if (theme) {
                for (const [name, bytes] of theme.files) {
                    proof.expect(name, bytes);
                    await writeFile(join(directory, name), bytes);
                }
            }
            for (const [name, html] of Object.entries(files)) {
                if (theme?.routes) await mkdir(dirname(join(directory, name)), {recursive: true});
                proof.expect(name, html);
                await writeFile(join(directory, name), html);
            }
            const source = await this.app.ms.content.saveDirectoryToStorage(userId, directory, {userApiKeyId: apiKeyId});
            await proof.verify(this.app.ms.storage.node, source.storageId);
            const options = JSON.parse(site.options || '{}');
            const job = await this.generator.addRenderToQueueAndProcess(userId, apiKeyId, {
                entityType: 'group', entityId: groupId, editor: {siteId, revision: draft.revision, preserveSearchIndexing}
            }, {
                site: options.site, post: options.post, postList: options.postList,
                allowSearchIndexing: preserveSearchIndexing ? options.allowSearchIndexing === true : input.allowSearchIndexing,
                composition: {directoryContentId: source.id, feedPath: theme?.routes ? 'feed' : 'blog'}
            });
            return {id: job.id};
        } finally {
            await rm(directory, {recursive: true, force: true});
        }
    }

    // Only the composition cutover transaction may advance the managed source.
    async markPublished(userId, site, editor, directoryContentId, transaction) {
        if (site.id !== editor.siteId || site.userId !== userId || !editor.revision) {
            problem('site_editor_site_unavailable', 403);
        }
        const draft = await this.models.EditorDraft.findOne({where: {userId, staticSiteId: site.id},
            transaction, lock: transaction.LOCK.UPDATE});
        checkRevision(draft, editor.revision);
        if (draft.document?.theme) await checkThemeOwner(this.app, userId, draft.document.theme);
        checkComposition(site, draft);
        await draft.update({directoryContentId}, {transaction});
    }
}
