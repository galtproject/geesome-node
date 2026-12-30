import {createHash} from 'node:crypto';
import {maxHtmlBytes} from './editorLimits.js';
import {Buffer} from 'node:buffer';

export const localUrl = /url\(\s*(['"]?)([a-z0-9.-]+)\1\s*\)/gi;

export function styleSource(css: string) {
    return "'sha256-" + createHash('sha256').update(css).digest('base64') + "'";
}

// Keys are decoded site paths, not filesystem paths or arbitrary URLs.
export function isPagePath(path: string) {
    return path.length <= 240 && /^\/(?:[A-Za-z0-9][A-Za-z0-9_(). -]{0,79}\/){0,3}[A-Za-z0-9][A-Za-z0-9_(). -]{0,79}$/.test(path)
        && path.split('/').every(part => !/[. ]$/.test(part))
        && !/^\/(?:media|feed|ipfs|ipns|api)(?:\/|$)/i.test(path)
        && !/\.(?:html?|css|js|json|png|jpe?g|webp|woff2|ttf)(?:\/|$)/i.test(path);
}

export function feedDirectoryRoot(path: string) {
    return /^\/([a-z0-9-]+)(?:\/(?:[1-9][0-9]*|post\/[1-9][0-9]*))?$/.exec(path)?.[1];
}

export type ManagedRouteKind = 'page' | 'feed' | 'font' | 'resource' | 'editor-font' | 'editor-style';

export const versionedTheme = /^\/(?:style\.([a-f0-9]{64})\.css|font\.([a-f0-9]{64})\.(?:woff2|ttf))$/;
export const versionedMedia = /^\/media\/[1-9][0-9]*(?:\.(?:400|1024))?\.([a-f0-9]{64})\.(?:png|jpeg|gif|webp|avif)$/;

// Directory paths omit the trailing slash, including the empty root.
export function managedRoute(raw: string): {kind: ManagedRouteKind, path: string} | undefined {
    const theme = versionedTheme.exec(raw);
    if (theme) {
        return {kind: theme[1] ? 'resource' : 'font', path: raw};
    }
    if (/^\/[a-z0-9-]+\.(?:ttf|woff2)$/.test(raw)) {
        return {kind: 'font', path: raw};
    }
    if (/^\/(?:robots\.txt|sitemap\.xml|favicon\.ico|style\.css|[a-z0-9-]+\.(?:png|jpe?g|webp|svg))$/.test(raw)
        || versionedMedia.test(raw)
        || /^\/media\/[1-9][0-9]*(?:\.(?:400|1024))?\.(?:png|jpe?g|gif|webp|avif)$/.test(raw)
        || /^\/feed\/(?:[A-Za-z0-9][A-Za-z0-9_.-]*\/)*[A-Za-z0-9][A-Za-z0-9_.-]*\.[a-z0-9]+$/.test(raw)) {
        return {kind: 'resource', path: raw};
    }
    if (/%(?!2[089])/.test(raw)) {
        return;
    }
    const path = decodeURIComponent(raw.replace(/\/$/, ''));
    if (feedDirectoryRoot(path) === 'feed') {
        return {kind: 'feed', path};
    }
    if (raw === '/' || isPagePath(path)) {
        return {kind: 'page', path};
    }
}

export function readRoutes(bytes: Buffer) {
    const data = JSON.parse(bytes.toString());
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length > 256) {
        throw Error('invalid_site_routes');
    }
    const routes = new Map<string,string[]>();
    for (const [path, file] of Object.entries(data)) {
        if (path === '/' && file === 'index.html') continue;
        if (!isPagePath(path) || typeof file !== 'string' || file === 'index.html' || !/^[a-z0-9-]+\.html$/.test(file)) {
            throw Error('invalid_site_route');
        }
        const paths = routes.get(file) || [];
        paths.push(path.slice(1) + '/');
        routes.set(file, paths);
    }
    return routes;
}

export function pagePaths(file: string, routes: Map<string,string[]>) {
    if (file === 'index.html') return [''];
    const fallback = file.slice(0, -5);
    if (!routes.has(file) && !isPagePath('/' + fallback)) throw Error('invalid_site_route');
    return routes.get(file) || [fallback + '/'];
}

export function htmlBudget() {
    let remaining = maxHtmlBytes;
    return (output: string, html: string) => {
        const size = Buffer.byteLength(html);
        remaining -= size;
        if (remaining < 0 || (output === 'index.html' && size > 1024 * 1024)) {
            throw Error('site_editor_too_large');
        }
    };
}

// Resolve all destinations before emitting any bytes. Keep only the route table
// and one rewritten alias in memory while publishing a directory.
export function directoryRenderer(files: string[], routes: Map<string,string[]>) {
    const paths = new Map(files.map(file => [file, pagePaths(file, routes)]));
    const outputs = new Set<string>();
    for (const names of paths.values()) {
        for (const name of names) {
            if (outputs.has(name)) {
                throw Error('duplicate_site_route');
            }
            outputs.add(name);
        }
    }
    const check = htmlBudget();
    return function* rewrite(file: string, source: string) {
        for (const name of paths.get(file)) {
            const output = name + 'index.html';
            const root = '../'.repeat(name.split('/').length - 1);
            // Validated CSS cannot contain angle brackets. Keep the entire inline head
            // outside attribute rewriting, even when a CSS string looks like a link.
            const end = source.indexOf('</style>');
            let head = '';
            if (end >= 0) {
                const start = source.indexOf('<style>') + '<style>'.length;
                const css = source.slice(start, end).replace(localUrl, (_, quote, asset) => `url(${quote}${root}${asset}${quote})`);
                head = source.slice(0, start).replace(/style-src 'sha256-[^']+'/, 'style-src ' + styleSource(css)) + css;
            }
            const html = head + source.slice(Math.max(0, end)).replace(/ (href|src)="((?:media\/)?[a-z0-9.-]+)"/g, (original, attr, url) => {
                const target = paths.get(url)?.[0];
                if (target !== undefined) return ' ' + attr + '="' + (root + encodeURI(target) || './') + '"';
                if (url !== 'favicon.ico' && !url.startsWith('media/') && !/\.(?:css|png|jpe?g|webp)$/.test(url)) return original;
                return ' ' + attr + '="' + root + url + '"';
            });
            check(output, html);
            yield [output, html] as const;
        }
    };
}

export function directoryPages(files: Record<string,string>, routes: Map<string,string[]>) {
    const rewrite = directoryRenderer(Object.keys(files), routes);
    const result: Record<string,string> = {};
    for (const [file, source] of Object.entries(files)) {
        for (const [output, html] of rewrite(file, source)) {
            result[output] = html;
        }
    }
    return result;
}
