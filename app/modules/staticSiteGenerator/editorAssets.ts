import type {Metadata} from 'sharp';
import type {EditorDocument} from './editorPages.js';
import type {ShellNode} from './site/htmlShell.js';
import {localUrl} from './editorRoutes.js';

export type Raster = {src: string; width: number; height: number};
type Assets = {
    logos: Map<string, Raster>;
    fonts: Map<string, string>;
    first?: Raster;
    remaining: number;
};

function raster(src: string, meta: Metadata): Raster {
    const swap = meta.orientation >= 5 && meta.orientation <= 8;
    return {src, width: swap ? meta.height : meta.width, height: swap ? meta.width : meta.height};
}

// Count every occurrence in the validated shell and stylesheet before encoding.
// Keep the original URL for a resource that would exceed the per-page allowance.
export function pageAssets(input: unknown, doc: EditorDocument, nodes: ShellNode[], css: string,
    files: Map<string, Buffer>, metadata: Map<string, Metadata>) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw Error('invalid_page_assets');
    }
    const counts = new Map<string, number>();
    function count(name: string) {
        counts.set(name, (counts.get(name) || 0) + 1);
    }
    function visit(node: ShellNode) {
        if ('tag' in node) {
            if (node.tag === 'img') {
                count(node.attrs.src);
            }
            node.children.forEach(visit);
        }
    }
    nodes.forEach(visit);
    for (const match of css.matchAll(localUrl)) {
        if (match[2].endsWith('.woff2')) {
            count(match[2]);
        }
    }

    const pages = new Map<string, Assets>();
    const pending = new Map<number, Assets[]>();
    const encoded = new Map<string, string>();
    function encode(page: Assets, key: string, mime: string, bytes: Buffer, copies: number) {
        const prefix = 'data:' + mime + ';base64,';
        const cost = copies * (prefix.length + 4 * Math.ceil(bytes.length / 3));
        if (cost > page.remaining) {
            return;
        }
        page.remaining -= cost;
        if (!encoded.has(key)) {
            encoded.set(key, prefix + bytes.toString('base64'));
        }
        return encoded.get(key);
    }
    for (const [slug, names] of Object.entries(input)) {
        const page = doc.pages.find(item => item.slug === slug);
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80
            || !Array.isArray(names) || !names.length || new Set(names).size !== names.length) {
            throw Error('invalid_page_assets');
        }
        const assets: Assets = {logos: new Map(), fonts: new Map(), remaining: 256 * 1024};
        pages.set(slug, assets);
        for (const name of names) {
            if (name === 'firstImage') {
                if (!page?.include) {
                    continue;
                }
                const block = page.blocks.find(item => item.type === 'image');
                const id = block?.type === 'image' ? block.contentId : page.gallery[0]?.contentId;
                if (id) {
                    pending.set(id, [...pending.get(id) || [], assets]);
                }
                continue;
            }
            if (!counts.has(name) || !files.has(name)) {
                throw Error('invalid_page_asset');
            }
            if (!page?.include) {
                continue;
            }
            const meta = metadata.get(name);
            const url = encode(assets, name, meta ? 'image/' + meta.format : 'font/woff2', files.get(name), counts.get(name));
            if (url && meta) {
                assets.logos.set(name, raster(url, meta));
            } else if (url) {
                assets.fonts.set(name, url);
            }
        }
    }

    function add(id: number, bytes: Buffer, meta: Metadata) {
        if (!['png', 'jpeg', 'webp'].includes(meta.format)) {
            return;
        }
        for (const assets of pending.get(id) || []) {
            const url = encode(assets, String(id), 'image/' + meta.format, bytes, 1);
            if (url) {
                assets.first = raster(url, meta);
            }
        }
    }
    return {pages, add};
}
