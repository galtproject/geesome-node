import {createHash} from 'node:crypto';
import sharp, {type Metadata} from 'sharp';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {imagePreviewPolicy} from '../drivers/preview/image.js';
import {imagePreviewWork} from '../drivers/preview/imageWork.js';
import type {EditorDocument} from './editorPages.js';

export type EditorPreviews = Map<string, {src: string; width: number; height: number}>;

export function mediaSuffix(bytes: Buffer, extension: string, versioned: boolean) {
    return versioned ? createHash('sha256').update(bytes).digest('hex') + '.' + extension : extension;
}

// Plan only the sizes used by visible slots. Keep encoded buffers local to one iteration.
export function editorPreviews(document: EditorDocument, directory: string, versioned = false, expect?: (path: string, bytes: Buffer) => void) {
    const edges = new Map<number, Set<number>>();
    const files: EditorPreviews = new Map();
    let remaining = 128 * 1024 * 1024;
    function request(id: number, edge: number) {
        if (!edges.has(id)) {
            edges.set(id, new Set());
        }
        edges.get(id).add(edge);
    }
    for (const page of document.pages) {
        if (!page.include) {
            continue;
        }
        if (page.coverContentId) {
            request(page.coverContentId, 400);
        }
        for (const image of page.gallery) {
            request(image.contentId, 400);
        }
        for (const block of page.blocks) {
            if (block.type === 'image') {
                request(block.contentId, 1024);
            }
        }
    }

    async function add(id: number, bytes: Buffer, meta: Metadata) {
        if ((meta.pages || 1) !== 1 || meta.format === 'gif' || meta.width * meta.height > imagePreviewPolicy.maxInputPixels
            || (meta.format === 'png' && bytes.includes(Buffer.from('acTL')))) {
            return;
        }
        for (const edge of edges.get(id) || []) {
            if (!remaining || Math.max(meta.width, meta.height) <= edge) {
                continue;
            }
            const result = await imagePreviewWork.run(() =>
                sharp(bytes, {limitInputPixels: imagePreviewPolicy.maxInputPixels, failOn: 'error'})
                    .rotate().resize(edge, edge, {fit: 'inside', withoutEnlargement: true})
                    .webp({quality: 80, effort: 2}).timeout({seconds: imagePreviewPolicy.timeoutMs / 1000})
                    .toBuffer({resolveWithObject: true})
            ).catch(() => undefined);
            if (!result || result.data.length >= bytes.length || result.data.length > Math.min(remaining, 512 * 1024)) {
                continue;
            }
            remaining -= result.data.length;
            const key = id + '.' + edge;
            const src = 'media/' + key + '.' + mediaSuffix(result.data, 'webp', versioned);
            expect?.(src, result.data);
            await writeFile(join(directory, src), result.data);
            files.set(key, {src, width: result.info.width, height: result.info.height});
        }
    }
    return {add, files};
}
