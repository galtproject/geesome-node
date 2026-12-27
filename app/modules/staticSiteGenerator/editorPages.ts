import _ from 'lodash';

const {escape, uniq} = _;

type Entry = {slug: string; title: string};
type Picture = {contentId: number; alt: string};
type Page = Entry & {
	section: string;
	include: boolean;
	blocks: ({type: 'text'; text: string} | ({type: 'image'} & Picture))[];
	gallery: Picture[];
};

export type EditorDocument = {sections: Entry[]; pages: Page[]};

export function validateEditorDocument(value: unknown): EditorDocument {
	requireValid(hasFields(value, ['sections', 'pages']));
	const {sections, pages} = value as EditorDocument;
	requireValid(Array.isArray(sections) && sections.length <= 30 && Array.isArray(pages) && pages.length <= 100);
	const sectionNames = new Set<string>();
	const pageNames = new Set<string>();
	for (const section of sections) {
		requireValid(hasFields(section, ['slug', 'title']));
		validateEntry(section, sectionNames);
	}
	for (const page of pages) {
		requireValid(hasFields(page, ['slug', 'title', 'section', 'include', 'blocks', 'gallery']));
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
	return {sections, pages};
}

function requireValid(condition: boolean) {
	if (!condition) {
		throw new Error('invalid_editor_document');
	}
}

function hasFields(value: unknown, fields: string[]) {
	return typeof value === 'object' && value !== null && _.isPlainObject(value) && Object.keys(value).length === fields.length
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
		for (const block of page.blocks) {
			if (block.type === 'image') {
				ids.push(block.contentId);
			}
		}
		ids.push(...page.gallery.map(image => image.contentId));
	}
	return uniq(ids);
}

export function renderEditorPages(doc: EditorDocument, title: string, extensions: Record<number, string>): Record<string, string> {
	const {pages, sections} = validateEditorDocument(doc);
	const visible = pages.filter(page => page.include);
	const used = sections.filter(section => visible.some(page => page.section === section.slug));
	const sectionLink = (section: Entry) => `<a href="section-${section.slug}.html">${escape(section.title)}</a>`;
	const menu = `<nav><a href="index.html">Home</a>${used.map(sectionLink).join('')}<a href="blog/">Blog</a></nav>`;
	const layout = (heading: string, body: string, homePage = false) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(heading)}</title><style>${STYLES}</style></head>
<body>${homePage ? '' : menu}<main><h1 dir="auto">${escape(heading)}</h1>${body}</main></body></html>`;

	function picture({contentId, alt}: Picture) {
		const ext = extensions[contentId];
		if (!['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif'].includes(ext)) {
			throw new Error('invalid_editor_image_extension');
		}
		const src = `media/${contentId}.${ext}`;
		return `<a href="${src}" aria-label="${escape(alt || 'View full image')}"><img loading="lazy" src="${src}" alt="${escape(alt)}"></a>`;
	}

	const list = (items: Entry[]) => items.map(item => `<a href="${item.slug}.html">${escape(item.title)}</a>`).join('');
	const files: Record<string, string> = {};
	const home = used.map(sectionLink).join('') + list(visible.filter(page => !page.section));
	files['index.html'] = layout(title, `<div class="list">${home}<a href="blog/">Blog</a></div>`, true);
	for (const section of used) {
		const children = visible.filter(page => page.section === section.slug);
		files[`section-${section.slug}.html`] = layout(section.title, `<div class="list">${list(children)}</div>`);
	}
	for (const page of visible) {
		const body = page.blocks.map(block => block.type === 'text'
			? `<p dir="auto">${escape(block.text)}</p>` : picture(block)).join('');
		const gallery = page.gallery.length ? `<div class="gallery">${page.gallery.map(picture).join('')}</div>` : '';
		const section = used.find(item => item.slug === page.section);
		files[`${page.slug}.html`] = layout(page.title, body + gallery + (section ? `<footer>${sectionLink(section)}</footer>` : ''));
	}
	return files;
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
