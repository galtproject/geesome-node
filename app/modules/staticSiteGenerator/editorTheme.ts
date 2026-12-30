import {createHash} from 'node:crypto';
import {listingSize} from './editorListings.js';
import {editorLinks} from './editorLinks.js';
import {editorSeo, checkIcon, maxSeoPages} from './editorSeo.js';
import {pageAssets} from './editorAssets.js';
import {localUrl, readRoutes} from './editorRoutes.js';
import sharp, {type Metadata} from 'sharp';
import {ContentMimeType} from '../database/interface.js';
import {problem} from '../content/publicationInput.js';
import type {IGeesomeApp} from '../../interface.js';
import type {EditorDocument, ThemeRef} from './editorPages.js';
import {parsePageShells} from './editorShell.js';

const required = ['index.html', 'section.html', 'page.html', 'style.css'];
const assetPattern = /^[a-z0-9-]{1,64}\.(?:png|jpe?g|webp|ttf|woff2)$/;

// Both callers verify a size cap before reading and reject truncated or oversized streams.
export async function readEditorFile(storage: IGeesomeApp['ms']['storage'], path: string, expectedSize: number) {
    const input = await storage.getFileStream(path);
    const timeout = setTimeout(() => input.destroy(new Error('site_editor_file_timeout')), 30000);
    const chunks: Buffer[] = [];
    let size = 0;
    try {
        for await (const chunk of input) {
            size += chunk.length;
            if (size > expectedSize) {
                problem('site_editor_too_large', 413);
            }
            chunks.push(Buffer.from(chunk));
        }
    } finally {
        clearTimeout(timeout);
        input.destroy();
    }
    if (size !== expectedSize) problem('site_editor_image_unavailable', 400);
    return Buffer.concat(chunks);
}

export async function checkThemeOwner(app: IGeesomeApp, userId: number, ref: ThemeRef) {
    const source = await app.ms.database.getContent(ref.directoryContentId);
    if (!source || source.userId !== userId || source.storageId !== ref.storageId
        || source.mimeType !== ContentMimeType.Directory || source.isDeleted || source.isRemote
        || source.isPrivate || source.isPublic === false || source.encryptedManifestStorageId || source['isEncrypted']) {
        problem('site_editor_theme_unavailable', 403);
    }
}

function check(valid: boolean) {
    if (!valid) throw new Error('invalid_theme_file');
}

function performanceOptions(bytes?: Buffer): {inlineCss?: boolean; previews?: boolean; pageAssets?: unknown} {
    if (!bytes) {
        return {};
    }
    const options = JSON.parse(bytes.toString());
    check(options && typeof options === 'object' && !Array.isArray(options)
        && Object.entries(options).every(([key, value]) => key === 'pageAssets' || ['inlineCss', 'previews'].includes(key) && typeof value === 'boolean'));
    return options;
}

// Validate the entire source before generating any data URLs.
function checkCss(css: string, files: Map<string, Buffer>) {
    const fonts = new Set<string>();
    let budget = 96 * 1024;
    check(css.length > 0 && !/[\\\x00<>]|@(?!(?:media|font-face)\b)|image-set\s*\(|\/\*/i.test(css));
    const remaining = css.replace(localUrl, (_, quote, name) => {
        check(assetPattern.test(name) && files.has(name));
        if (name.startsWith('critical-') && name.endsWith('.woff2')) {
            fonts.add(name);
            budget -= files.get(name).length;
        }
        return '';
    });
    check(!/url\s*\(/i.test(remaining));
    return budget >= 0 && fonts.size ? fonts : undefined;
}

async function checkAsset(name: string, bytes: Buffer, metadata: Map<string, Metadata>) {
    if (name.endsWith('.woff2')) return check(bytes.subarray(0,4).toString() === 'wOF2');
    if (name.endsWith('.ttf')) return check(bytes.readUInt32BE(0) === 0x10000);
    const meta = await sharp(bytes).metadata();
    metadata.set(name, meta);
    check(meta.format === name.split('.').pop().replace(/^jpg$/, 'jpeg'));
}

// Only run on validated, bundled CSS. A font change also changes the
// stylesheet URL. Relative URLs resolve beside the CSS even under a CID.
function sharedStylesheet(files: Map<string, Buffer>) {
    const names = new Map<string, string>();
    function add(prefix: string, bytes: Buffer, extension: string) {
        const name = prefix + '.' + createHash('sha256').update(bytes).digest('hex') + '.' + extension;
        files.set(name, bytes);
        return name;
    }
    const css = files.get('style.css').toString().replace(localUrl, (url, quote, name) => {
        if (!/\.(?:woff2|ttf)$/.test(name)) {
            return url;
        }
        if (!names.has(name)) {
            names.set(name, add('font', files.get(name), name.split('.').pop()));
        }
        return `url("${names.get(name)}")`;
    });
    const pager = '\n.pagination[role=navigation]{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:1rem;grid-column:1/-1;width:100%;padding-block:1rem}';
    return add('style', Buffer.from(css + pager), 'css');
}

export async function loadEditorTheme(app: IGeesomeApp, userId: number, doc: EditorDocument, draft = false) {
    if (!doc.theme) return;
    await checkThemeOwner(app, userId, doc.theme);
    const storage = app.ms.storage;
    const root = doc.theme.storageId;
    const metadata = new Map<string, Metadata>();
    const files = new Map<string, Buffer>();
    try {
        const entries = await storage.nodeLs(root);
        const seo = entries.some(entry => entry.name === 'seo.json');
        check(entries.length <= 48 + (seo ? maxSeoPages : 0));
        const allowed = new Set([...required, 'performance.json', 'routes.json', 'links.json']);
        if (seo) {
            allowed.add('seo.json');
            allowed.add('favicon.ico');
        }
        let budget = 8 * 1024 * 1024;
        for (const {name} of entries) {
            check(typeof name === 'string' && !files.has(name) && (allowed.has(name) || assetPattern.test(name)));
            const path = root + '/' + name;
            const stat = await storage.getFileStat(path, {attempts: 0});
            const size = Number(stat.size);
            budget -= size;
            check(['file','raw'].includes(stat.type) && Number.isSafeInteger(size) && size > 0 && budget >= 0);
            check(name !== 'performance.json' || size <= 1024);
            check(name !== 'seo.json' || size <= 256 * 1024);
            check(!['routes.json','links.json'].includes(name) || size <= 65536);
            check(!required.includes(name) || size <= (name === 'style.css' ? 131072 : 32768));
            const bytes = await readEditorFile(storage, path, size);
            if (name === 'favicon.ico') checkIcon(bytes);
            if (assetPattern.test(name)) await checkAsset(name, bytes, metadata);
            files.set(name, bytes);
        }
        check(required.every(name => files.has(name)));
        const css = files.get('style.css').toString();
        const fonts = checkCss(css, files);
        const shells = parsePageShells(doc, files, draft);
        const routes = files.has('routes.json') ? readRoutes(files.get('routes.json')) : undefined;
        if (seo) shells.seo = editorSeo(doc, files, routes, shells.homeCards);
        if (files.has('links.json')) shells.links = editorLinks(files.get('links.json'), doc);
        files.delete('links.json');
        files.delete('seo.json');
        for (const name of required) if (name.endsWith('.html')) files.delete(name);
        files.delete('routes.json');
        if (fonts) {
            const bundled = css.replace(localUrl, (url, quote, name) => fonts.has(name)
                ? `url("data:font/woff2;base64,${files.get(name).toString('base64')}")` : url);
            files.set('style.css', Buffer.from(bundled));
            shells.inlineFonts = true;
        }
        const options = performanceOptions(files.get('performance.json'));
        files.delete('performance.json');
        if (options.pageAssets !== undefined) {
            shells.assets = pageAssets(options.pageAssets, doc, shells.page, css, files, metadata);
            shells.assetCss = files.get('style.css').toString().replace(/\r\n?/g, '\n');
        }
        // Keep explicit page-specific font bundles, but never multiply a
        // site-wide inline stylesheet across thousands of pages.
        const large = doc.pages.filter(page => page.include).length > listingSize;
        if ((routes && options.inlineCss === false) || large) {
            shells.stylesheet = sharedStylesheet(files);
        } else if (options.inlineCss) {
            shells.css = files.get('style.css').toString().replace(/\r\n?/g, '\n');
        }
        return {shells, files, routes, previews: options.previews};
    } catch {
        problem('site_editor_theme_invalid', 400);
    }
}
