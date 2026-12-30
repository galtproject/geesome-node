import type {editorLinks} from './editorLinks.js';
import type {editorSeo} from './editorSeo.js';
import type {pageAssets} from './editorAssets.js';
import {localUrl, styleSource} from './editorRoutes.js';
import {createHash} from 'node:crypto';
import _ from 'lodash';
import MarkdownIt from 'markdown-it';
import {parseHtmlShell, type ShellNode} from './site/htmlShell.js';
import type {EditorDocument} from './editorPages.js';

const {escape} = _;

// No owner HTML, plugins, embeds or automatic URL detection. Keep plain text intact.
const linksOnly = new MarkdownIt('zero').enable(['link']);
linksOnly.validateLink = (url: string) => {
    if (/^(?:[a-z0-9-]+\.html|#block-[1-9][0-9]*)$/.test(url)) return true;
    if (/^mailto:[^\s?@]+@[^\s?@]+$/i.test(url)) return true;
    if (!/^https?:\/\//i.test(url)) return false;
    try {
        const link = new URL(url);
        return Boolean(link.hostname && !link.username && !link.password);
    } catch {
        return false;
    }
};
export function renderPageText(text: string) {
    return text.includes('](') ? linksOnly.renderInline(text) : escape(text);
}

export function pageHttpsLinks(text: string): string[] {
    if (!text.includes('](')) return [];
    return linksOnly.parseInline(text, {}).flatMap(token => token.children || [])
        .filter(token => token.type === 'link_open')
        .map(token => token.attrGet('href')).filter(url => url?.startsWith('https://'));
}

type PageKind = 'index' | 'section' | 'page';
export type PageShells = Record<PageKind, ShellNode[]> & {
    article?: boolean;
    homeCards?: boolean;
    stylesheet?: string;
    links?: ReturnType<typeof editorLinks>;
    seo?: ReturnType<typeof editorSeo>;
    inlineFonts?: boolean;
    css?: string;
    assets?: ReturnType<typeof pageAssets>;
    assetCss?: string;
};

export function parsePageShells(doc: EditorDocument, files: Map<string, Buffer>, draft = false): PageShells {
    const visible = doc.pages.filter(p => p.include);
    const links = new Set(['index.html', '#']);
    for (const page of visible) {
        links.add(page.slug + '.html');
        if (page.section) links.add('section-' + page.section + '.html');
    }
    if (draft) {
        for (const section of doc.sections) links.add('section-' + section.slug + '.html');
        for (const page of doc.pages) links.add(page.slug + '.html');
    }
    const images = new Set([...files.keys()].filter(name => /\.(png|jpe?g|webp)$/.test(name)));
    function parse(name: string, required: string[], optional: string[] = []) {
        return parseHtmlShell(files.get(name)?.toString(), {
            links, images, required, slots: [...required, ...optional, 'navigation']
        });
    }
    const page = parse('page.html', ['blocks', 'gallery'], ['article']);
    function hasSlot(nodes: ShellNode[], slot: string): boolean {
        return nodes.some(node => 'slot' in node ? node.slot === slot : 'tag' in node && hasSlot(node.children, slot));
    }
    const index = parse('index.html', [], ['cards']);
    return {
        index, homeCards: hasSlot(index, 'cards'),
        section: parse('section.html', ['cards']),
        page, article: hasSlot(page, 'article')
    };
}

// Fixed browser behavior. Never compile theme markup or interpolate owner data into JS.
const viewer = `const links = [...document.querySelectorAll('a[aria-label][href]')];
const dialog = document.querySelector('dialog');
let index;
function show(i) {
    index = (i + links.length) % links.length;
    const link = links[index];
    const image = dialog.querySelector('img');
    image.src = link.href;
    image.alt = link.querySelector('img').alt;
    if (!dialog.open) dialog.showModal();
}
links.forEach((link,i) => link.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    show(i);
});
dialog.onclick = e => {
    if (e.target.dataset.step) show(index + Number(e.target.dataset.step));
    else dialog.close();
};
dialog.onkeydown = e => {
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
};`;
const hash = createHash('sha256').update(viewer).digest('base64');

export function renderShellPage(shells: PageShells, kind: PageKind, site: string, title: string, slots: Record<string,string>, section = '', slug = '', prioritize = false,
    filename = kind === 'index' ? 'index.html' : (kind === 'section' ? 'section-' + section : slug) + '.html') {
    const seo = shells.seo?.(filename, site, title);
    const assets = shells.assets?.pages.get(slug);
    const css = assets?.fonts.size ? shells.assetCss.replace(localUrl, (url, quote, name) =>
        assets.fonts.has(name) ? `url("${assets.fonts.get(name)}")` : url) : shells.css;
    const text = (value: string) => escape(value.replace(/\{\{(site|page)\.title}}/g, (_, key) => key === 'site' ? site : title));
    function render(node: ShellNode): string {
        if ('text' in node) return text(node.text);
        if ('slot' in node) {
            const html = slots[node.slot];
            if (prioritize && html.includes('<img loading="lazy"')) {
                prioritize = false;
                return html.replace('<img loading="lazy"', '<img loading="eager" fetchpriority="high"');
            }
            return html;
        }
        const logo = node.tag === 'img' && assets?.logos.get(node.attrs.src);
        const attributes = logo ? {...node.attrs, 'data-asset': node.attrs.src, loading: 'eager',
            src: logo.src, width: String(logo.width), height: String(logo.height)} : node.attrs;
        const attrs = Object.entries(attributes).map(([key,value]) => ` ${key}="${text(value)}"`).join('');
        const start = `<${node.tag}${attrs}>`;
        if (node.tag === 'img' || node.tag === 'br') return start;
        return start + node.children.map(render).join('') + `</${node.tag}>`;
    }
    const lightbox = slots.gallery || slots.blocks?.includes('<img ') || slots.article?.includes('<img ') ? `<dialog aria-label="Image viewer">
<button aria-label="Close">×</button><button data-step="-1" aria-label="Previous">‹</button>
<img alt=""><button data-step="1" aria-label="Next">›</button></dialog><script>${viewer}</script>` : '';
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; style-src ${css ? styleSource(css) : "'self'"}; img-src 'self'${assets?.logos.size || assets?.first ? ' data:' : ''}; font-src 'self'${shells.inlineFonts || assets?.fonts.size ? ' data:' : ''}; script-src 'sha256-${hash}'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(seo?.title ?? title)}</title>${css ? `<style>${css}</style>` : `<link rel="stylesheet" href="${shells.stylesheet || 'style.css'}">`}${seo?.html || ''}</head>
<body class="${section ? 'section-' + escape(section) : slug ? 'page-' + escape(slug) : 'site-home'}">${shells[kind].map(render).join('')}${lightbox}</body></html>`;
}
