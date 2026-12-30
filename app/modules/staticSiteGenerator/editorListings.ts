import {createHash} from 'node:crypto';
import type {EditorDocument} from './editorPages.js';

// Keep existing small lists intact. Double hyphens cannot occur in a user slug.
export const listingSize = 100;

export function editorListings(doc: EditorDocument, homeCards = true) {
    const groups = new Map<string, EditorDocument['pages']>();
    for (const page of doc.pages) {
        if (page.include) {
            const group = groups.get(page.section) || [];
            group.push(page);
            groups.set(page.section, group);
        }
    }
    const used = doc.sections.filter(section => groups.has(section.slug));
    const listings = [undefined, ...used].flatMap(section => {
        const slug = section?.slug || '';
        const pages = !slug && !homeCards ? [] : groups.get(slug) || [];
        const base = slug ? 'section-' + slug : 'index';
        const total = Math.max(1, Math.ceil(pages.length / listingSize));
        // Leave room for --100 within the 80-character route component.
        // Long section aliases must keep working when sections are reordered.
        const prefix = base.length <= 75 ? base : 'section--' + createHash('sha256').update(slug).digest('hex');
        const file = (number: number) => number === 1 ? base + '.html' : prefix + '--' + number + '.html';
        return Array.from({length: total}, (_, index) => ({
            section, number: index + 1, total, file: file(index + 1),
            first: index > 1 ? file(1) : '', last: index < total - 2 ? file(total) : '',
            previous: index ? file(index) : '', next: index + 1 < total ? file(index + 2) : '',
            items: pages.slice(index * listingSize, (index + 1) * listingSize)
        }));
    });
    return {used, listings};
}
