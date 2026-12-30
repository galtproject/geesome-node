import {maxPages} from './editorLimits.js';
import {editorListings} from './editorListings.js';
import {directoryRenderer, htmlBudget} from './editorRoutes.js';
import type {Raster} from './editorAssets.js';
import type {EditorPreviews} from './editorPreviews.js';
import {renderPageText, renderShellPage, type PageShells} from './editorShell.js';
import _ from 'lodash';

const {escape, uniq} = _;

type Entry = {slug: string; title: string};
type Picture = {contentId: number; alt: string};
type Page = Entry & {
	section: string;
	include: boolean;
	blocks: ({type: 'text'; text: string} | ({type: 'image'} & Picture))[];
	gallery: Picture[];
	coverContentId?: number;
	article?: {date: string; summary: string; tags: string[]};
};

export type ThemeRef = {directoryContentId: number; storageId: string};
export type EditorDocument = {theme?: ThemeRef; sections: Entry[]; pages: Page[]};

export function validateEditorDocument(value: unknown): EditorDocument {
	requireValid(hasFields(value, ['sections', 'pages'], 'theme'));
	const {sections, pages, theme} = value as EditorDocument;
	if (Object.hasOwn(value as EditorDocument, 'theme')) {
		requireValid(hasFields(theme, ['directoryContentId', 'storageId']) && Number.isSafeInteger(theme.directoryContentId)
			&& theme.directoryContentId > 0 && typeof theme.storageId === 'string' && /^[a-zA-Z0-9]{1,100}$/.test(theme.storageId));
	}
	requireValid(Array.isArray(sections) && sections.length <= 30 && Array.isArray(pages) && pages.length <= maxPages);
	const sectionNames = new Set<string>();
	const pageNames = new Set<string>();
	for (const section of sections) {
		requireValid(hasFields(section, ['slug', 'title']));
		validateEntry(section, sectionNames);
	}
	for (const page of pages) {
		requireValid(hasFields(page, ['slug', 'title', 'section', 'include', 'blocks', 'gallery'], 'coverContentId', 'article'));
		if (Object.hasOwn(page, 'article')) {
			const article = page.article;
			requireValid(hasFields(article, ['date', 'summary', 'tags'])
				&& validString(article.date, 32) && validString(article.summary, 1000)
				&& Array.isArray(article.tags) && article.tags.length <= 20
				&& article.tags.every(tag => validString(tag, 60) && !!tag.trim()));
		}
		if (Object.hasOwn(page, 'coverContentId')) {
			requireValid(Number.isSafeInteger(page.coverContentId) && page.coverContentId > 0);
		}
		validateEntry(page, pageNames);
		requireValid(page.slug !== 'index' && !page.slug.startsWith('section-'));
		requireValid(page.section === '' || sectionNames.has(page.section));
		requireValid(typeof page.include === 'boolean');
		requireValid(Array.isArray(page.blocks) && page.blocks.length <= 100);
		requireValid(Array.isArray(page.gallery) && page.gallery.length <= 100);
		for (const block of page.blocks) {
			if (block?.type === 'text') {
				requireValid(hasFields(block, ['type', 'text']) && validString(block.text, 20000));
			} else {
				requireValid(block?.type === 'image' && hasFields(block, ['type', 'contentId', 'alt']) && validPicture(block));
			}
		}
		for (const image of page.gallery) {
			requireValid(hasFields(image, ['contentId', 'alt']) && validPicture(image));
		}
	}
	return theme ? {sections, pages, theme} : {sections, pages};
}

function requireValid(condition: boolean) {
	if (!condition) {
		throw new Error('invalid_editor_document');
	}
}

function hasFields(value: unknown, fields: string[], ...optional: string[]) {
	return typeof value === 'object' && value !== null && _.isPlainObject(value)
		&& Object.keys(value).every(key => fields.includes(key) || optional.includes(key))
		&& fields.every(field => Object.hasOwn(value, field));
}

function validString(value: unknown, limit: number): value is string {
	return typeof value === 'string' && value.length <= limit && !value.includes('\0');
}

function validateEntry(entry: Entry, names: Set<string>) {
	requireValid(validString(entry.title, 160) && !!entry.title.trim());
	requireValid(validString(entry.slug, 80) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug) && !names.has(entry.slug));
	names.add(entry.slug);
}

function validPicture(image: Picture) {
	return Number.isSafeInteger(image.contentId) && image.contentId > 0 && validString(image.alt, 500);
}

export function editorImageIds(doc: EditorDocument, includedOnly: boolean): number[] {
	const ids: number[] = [];
	for (const page of doc.pages) {
		if (includedOnly && !page.include) {
			continue;
		}
		if (page.coverContentId) ids.push(page.coverContentId);
		for (const block of page.blocks) {
			if (block.type === 'image') {
				ids.push(block.contentId);
			}
		}
		ids.push(...page.gallery.map(image => image.contentId));
	}
	return uniq(ids);
}

export function renderEditorPages(doc: EditorDocument, title: string, suffixes: Record<number, string>, shells?: PageShells, previews?: EditorPreviews): Record<string, string> {
	return Object.fromEntries(generatePages(doc, title, suffixes, shells, previews));
}

export async function emitEditorPages(doc: EditorDocument, title: string, suffixes: Record<number, string>,
	shells: PageShells | undefined, previews: EditorPreviews | undefined, routes: Map<string, string[]> | undefined,
	emit: (path: string, html: string) => Promise<void>) {
	for (const [path, html] of generatePages(doc, title, suffixes, shells, previews, routes)) {
		await emit(path, html);
	}
}

function* generatePages(doc: EditorDocument, title: string, suffixes: Record<number, string>,
	shells?: PageShells, previews?: EditorPreviews, routes?: Map<string, string[]>) {
	const {pages} = validateEditorDocument(doc);
	if (Boolean(doc.theme) !== Boolean(shells) || (shells && !validString(title, 500))) {
		throw new Error('site_editor_theme_invalid');
	}
	const visible = pages.filter(page => page.include);
	const {used, listings} = editorListings(doc, shells?.homeCards);
	const rewrite = routes && directoryRenderer([
		...listings.map(item => item.file), ...visible.map(page => page.slug + '.html')
	], routes);
	const check = htmlBudget();
	function* output(file: string, html: string) {
		check(file, html);
		if (rewrite) {
			yield* rewrite(file, html);
		} else {
			yield [file, html] as const;
		}
	}
	const sectionLink = (section: Entry) => `<a href="section-${section.slug}.html">${escape(section.title)}</a>`;
	const menu = `<nav><a href="index.html">Home</a>${used.map(sectionLink).join('')}<a href="blog/">Blog</a></nav>`;
	const layout = (heading: string, body: string, homePage = false) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(heading)}</title><style>${STYLES}</style></head>
<body>${homePage ? '' : menu}<main><h1 dir="auto">${escape(heading)}</h1>${body}</main></body></html>`;

	function media(contentId: number) {
		const suffix = suffixes[contentId];
		if (typeof suffix !== 'string' || !/^(?:[a-f0-9]{64}\.)?(?:jpe?g|png|gif|webp|avif)$/.test(suffix)) {
			throw new Error('invalid_editor_image_extension');
		}
		return `media/${contentId}.${suffix}`;
	}

	function image(id: number, alt: string, edge: number, first?: Raster) {
		const loading = first ? 'eager' : 'lazy';
		const preview = first || previews?.get(id + '.' + edge);
		const dimensions = preview ? ` width="${preview.width}" height="${preview.height}"` : '';
		return `<img loading="${loading}" src="${preview?.src || media(id)}"${dimensions} alt="${escape(alt)}">`;
	}

	function picture({contentId, alt}: Picture, edge: number, anchor = '', first?: Raster, alias = '') {
		const src = media(contentId);
		return `<a${anchor} href="${src}" aria-label="${escape(alt || 'View full image')}">${alias}${image(contentId, alt, edge, first)}</a>`;
	}

	const list = (items: Entry[]) => items.map(item => `<a href="${item.slug}.html">${escape(item.title)}</a>`).join('');
	const labels = (tags: string[]) => tags.map(tag => {
		const href = shells?.links?.labels.get(tag);
		return href ? `<a href="${href}">${escape(tag)}</a>` : `<span>${escape(tag)}</span>`;
	}).join('');
	const cards = (items: Page[]) => items.map(page => {
		const id = page.coverContentId || page.gallery[0]?.contentId;
		const cover = id ? image(id, '', 400) : '';
		const href = page.slug + '.html';
		if (page.article) {
			const {date, summary, tags} = page.article;
			return `<section class="article"><h3><a href="${href}">${escape(page.title)}</a></h3>`
				+ `<small>${escape(date)}</small><p>${escape(summary)}</p>`
				+ (cover ? `<a href="${href}">${cover}</a>` : '')
				+ `<div class="tags">${labels(tags)}</div></section>`;
		}
		return `<a class="card" href="${href}">${cover}<span>${escape(page.title)}</span></a>`;
	}).join('');
	const navigation = '<a class="home-link" href="index.html">Home</a>' + used.map(section =>
		`<a class="section-link ${section.slug}" href="section-${section.slug}.html">${escape(section.title)}</a>`
	).join('');
	for (const {file, items, section, first, previous, next, last, number, total} of listings) {
		const heading = section?.title || title;
		const pager = total > 1 ? '<div class="pagination" role="navigation" aria-label="Pagination">'
			+ (first ? `<a href="${first}">First</a> ` : '')
			+ (previous ? `<a rel="prev" href="${previous}">Previous</a> ` : '')
			+ `<span aria-current="page">${number} / ${total}</span>`
			+ (next ? ` <a rel="next" href="${next}">Next</a>` : '')
			+ (last ? ` <a href="${last}">Last</a>` : '') + '</div>' : '';
		if (shells) {
			yield* output(file, renderShellPage(shells, section ? 'section' : 'index', title, heading,
				{navigation, cards: cards(items) + pager}, section?.slug, '', !!previews, file));
		} else {
			const links = section ? list(items) : used.map(sectionLink).join('') + list(items) + '<a href="blog/">Blog</a>';
			yield* output(file, layout(heading, `<div class="list">${links}</div>` + pager, !section));
		}
	}
	for (const page of visible) {
		const rule = shells?.links?.rules.get(page.slug);
		const first = shells?.assets?.pages.get(page.slug)?.first;
		const lead = first ? page.blocks.findIndex(block => block.type === 'image') : -1;
		const body = page.blocks.map((block, index) => {
			const name = 'block-' + (index + 1);
			const anchor = shells ? ` id="${name}"` : '';
			const alias = rule?.anchors.get(name);
			const prefix = alias ? `<span id="${alias}"></span>` : '';
			if (block.type === 'text') {
				return `<p${anchor} dir="auto">${prefix}${shells ? renderPageText(block.text) : escape(block.text)}</p>`;
			}
			const raster = index === lead ? first : undefined;
			const target = rule?.images.get(name);
			if (!target) return picture(block, 1024, anchor, raster, prefix);
			const href = typeof target === 'number' ? media(target) : target;
			return `<a${anchor} href="${escape(href)}">${prefix}${image(block.contentId, block.alt || page.title, 1024, raster)}</a>`;
		}).join('');
		const gallery = page.gallery.map((item, index) => picture(item, 400, '', lead < 0 && !index ? first : undefined)).join('');
		let article = '';
		if (shells?.article && page.article) {
			const {date, tags} = page.article;
			const cover = page.coverContentId ? picture({contentId: page.coverContentId, alt: page.title}, 400, ' class="article-cover"') : '';
			article = `<div class="article-meta"><small>${escape(date)}</small><div class="tags">${labels(tags)}</div>${cover}</div>`;
		}
		const section = used.find(item => item.slug === page.section);
		yield* output(`${page.slug}.html`, shells
			? renderShellPage(shells, 'page', title, page.title, {navigation, blocks: body, gallery, article}, page.section, page.slug, !!previews)
			: layout(page.title, body + (gallery ? `<div class="gallery">${gallery}</div>` : '') + (section ? `<footer>${sectionLink(section)}</footer>` : '')));
	}
}

const STYLES = `
body{margin:auto;padding:0 6vw 4rem;max-width:62rem;background:#faf9f6;color:#242420;font:1rem/1.6 system-ui;overflow-wrap:anywhere}
nav,footer{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;padding:1rem 0;border-bottom:1px solid #d5d4cb}
a{color:inherit;text-underline-offset:.25em}
nav a,footer a{padding:.5rem 0}
a:hover,a:focus-visible{color:#8e3718}
a:focus-visible{outline:2px solid;outline-offset:3px}
h1{font:normal clamp(2.4rem,7vw,5rem)/1.12 Georgia,serif;letter-spacing:-.03em}
p{white-space:pre-wrap;max-width:65ch;font-size:1.125rem;margin:1.5rem 0}
img{display:block;max-width:100%;margin:auto}
main>a{display:block;margin:1.5rem auto}
.list a{display:block;padding:1rem 0;font-size:1.4rem;border-top:1px solid #d5d4cb}
.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1rem;margin:2rem 0}
.gallery img{width:100%;aspect-ratio:1;object-fit:cover}
`;
