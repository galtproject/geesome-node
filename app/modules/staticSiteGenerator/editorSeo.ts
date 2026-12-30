import _ from 'lodash';
import type {EditorDocument} from './editorPages.js';
import {editorListings} from './editorListings.js';
import {pagePaths} from './editorRoutes.js';
import {creatorSitemap, normalizeCreatorSeo, socialHeaders} from './site/creatorSeo.js';

const {escape} = _;

function check(valid: boolean) {
    if (!valid) throw Error('invalid_editor_seo');
}

// Single uncompressed 32-bit DIB with a padded AND mask. No embedded document or extra payload.
export function checkIcon(bytes: Buffer) {
    check(bytes.length >= 62 && bytes.readUInt32LE(0) === 65536 && bytes.readUInt16LE(4) === 1);
    const width = bytes[6] || 256;
    const height = bytes[7] || 256;
    check(bytes.readUInt16LE(8) === 0 && bytes.readUInt16LE(10) === 1 && bytes.readUInt16LE(12) === 32
        && bytes.readUInt32LE(14) === bytes.length - 22 && bytes.readUInt32LE(18) === 22
        && bytes.readUInt32LE(22) === 40 && bytes.readUInt32LE(26) === width && bytes.readUInt32LE(30) === 2 * height
        && bytes.readUInt16LE(34) === 1 && bytes.readUInt16LE(36) === 32 && bytes.readUInt32LE(38) === 0
        && [0, width * height * 4].includes(bytes.readUInt32LE(42)) && bytes.readUInt32LE(54) === 0
        && bytes.length === 62 + height * (width * 4 + Math.ceil(width / 32) * 4));
}

const seoImage = /^seo-[0-9]{1,6}\.jpg$/;
export const maxSeoPages = 131; // Explicit overrides only. Other pages use generated metadata.

export function editorSeo(doc: EditorDocument, files: Map<string,Buffer>, routes?: Map<string,string[]>, homeCards = true) {
    const input = JSON.parse(files.get('seo.json').toString());
    check(_.isPlainObject(input) && Object.keys(input).every(key => ['domain','pages'].includes(key)));
    const {domain, pages} = input;
    check(typeof domain === 'string' && domain.length <= 253
        && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain));
    check(_.isPlainObject(pages) && Object.keys(pages).length <= maxSeoPages);
    const images = new Set<string>();
    for (const [file, value] of Object.entries(pages)) {
        check(/^[a-z0-9-]+\.html$/.test(file) && _.isPlainObject(value)
            && Object.keys(value).every(key => ['title','description','image'].includes(key)));
        const {title, description, image} = pages[file];
        normalizeCreatorSeo({title, description});
        check(!!title && !!description);
        if (image !== undefined) {
            check(typeof image === 'string' && seoImage.test(image) && files.has(image));
            images.add(image);
        }
    }
    check(files.size - images.size <= 48);
    const visible = doc.pages.filter(page => page.include);
    const names = new Map<string,boolean>();
    for (const {file} of editorListings(doc, homeCards).listings) {
        names.set(file, false);
    }
    for (const page of visible) {
        names.set(page.slug + '.html', !!page.article);
    }
    const paths = new Map<string,string>();
    for (const name of names.keys()) {
        const aliases = routes ? pagePaths(name, routes) : [name === 'index.html' ? '' : name];
        check(aliases.every(path => !/^(?:robots\.txt|sitemap\.xml|favicon\.ico)\//i.test(path)));
        paths.set(name, encodeURI(aliases[0]));
    }
    const origin = 'https://' + domain + '/';
    files.set('sitemap.xml', Buffer.from(creatorSitemap(domain, [...paths.values()])));
    files.set('robots.txt', Buffer.from(`User-agent: *\nDisallow:\nSitemap: ${origin}sitemap.xml\n`));
    const icon = files.has('favicon.ico') ? '<link rel="icon" href="favicon.ico">' : '';
    return (file: string, site: string, heading: string) => {
        const {title = heading, description = heading, image} = pages[file] || {};
        const headers = socialHeaders(origin + paths.get(file), site, title, description, names.get(file), image ? origin + image : '', title);
        const html = headers.map(([tag, attrs]) => '<' + tag + Object.entries(attrs)
            .map(([key,value]) => ` ${key}="${escape(value)}"`).join('') + '>').join('');
        return {title, html: html + icon};
    };
}
