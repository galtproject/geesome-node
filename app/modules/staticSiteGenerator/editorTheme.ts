import {readRoutes} from './editorRoutes.js';
import sharp from 'sharp';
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

// Stylesheets are copied verbatim, never run through Sass. The page CSP independently
// restricts browser loads. Accept only simple local URLs in this first profile.
function checkCss(css: string, files: Map<string, Buffer>) {
    check(css.length > 0 && !/[\\\x00<>]|@(?!(?:media|font-face)\b)|image-set\s*\(|\/\*/i.test(css));
    const remaining = css.replace(/url\(\s*(['"]?)([a-z0-9.-]+)\1\s*\)/gi, (_, quote, name) => {
        check(assetPattern.test(name) && files.has(name));
        return '';
    });
    check(!/url\s*\(/i.test(remaining));
}

async function checkAsset(name: string, bytes: Buffer) {
    if (name.endsWith('.woff2')) return check(bytes.subarray(0,4).toString() === 'wOF2');
    if (name.endsWith('.ttf')) return check(bytes.readUInt32BE(0) === 0x10000);
    const meta = await sharp(bytes).metadata();
    check(meta.format === name.split('.').pop().replace(/^jpg$/, 'jpeg'));
}

export async function loadEditorTheme(app: IGeesomeApp, userId: number, doc: EditorDocument, draft = false) {
    if (!doc.theme) return;
    await checkThemeOwner(app, userId, doc.theme);
    const storage = app.ms.storage;
    const root = doc.theme.storageId;
    const files = new Map<string, Buffer>();
    try {
        const entries = await storage.nodeLs(root);
        check(entries.length <= 48);
        let budget = 8 * 1024 * 1024;
        for (const {name} of entries) {
            check(typeof name === 'string' && !files.has(name) && (required.includes(name) || name === 'routes.json' || assetPattern.test(name)));
            const path = root + '/' + name;
            const stat = await storage.getFileStat(path, {attempts: 0});
            const size = Number(stat.size);
            budget -= size;
            check(['file','raw'].includes(stat.type) && Number.isSafeInteger(size) && size > 0 && budget >= 0);
            check(name !== 'routes.json' || size <= 65536);
            check(!required.includes(name) || size <= (name === 'style.css' ? 131072 : 32768));
            const bytes = await readEditorFile(storage, path, size);
            if (assetPattern.test(name)) await checkAsset(name, bytes);
            files.set(name, bytes);
        }
        check(required.every(name => files.has(name)));
        checkCss(files.get('style.css').toString(), files);
        const shells = parsePageShells(doc, files, draft);
        for (const name of required) if (name.endsWith('.html')) files.delete(name);
        const routes = files.has('routes.json') ? readRoutes(files.get('routes.json')) : undefined;
        files.delete('routes.json');
        return {shells, files, routes};
    } catch {
        problem('site_editor_theme_invalid', 400);
    }
}
