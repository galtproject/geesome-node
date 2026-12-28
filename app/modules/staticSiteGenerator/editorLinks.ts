import _ from 'lodash';
import {editorImageIds, type EditorDocument} from './editorPages.js';
import {pageHttpsLinks} from './editorShell.js';

function check(valid: boolean): asserts valid {
    if (!valid) throw Error('invalid_editor_links');
}

function fields(data: unknown, allowed: string[]) {
    check(_.isPlainObject(data) && Object.keys(data).every(key => allowed.includes(key)));
}

const filename = /^[a-z0-9-]+\.html$/;
const block = /^block-[1-9][0-9]{0,2}$/;

export function editorLinks(bytes: Buffer, doc: EditorDocument) {
    const input = JSON.parse(bytes.toString());
    fields(input, ['tags','pages']);
    const {tags = {}, pages = {}} = input;
    check(_.isPlainObject(tags) && _.isPlainObject(pages));
    const visible = new Map(doc.pages.filter(page => page.include).map(page => [page.slug + '.html', page]));
    const targets = new Set(['index.html', ...visible.keys()]);
    for (const page of visible.values()) {
        if (page.section) targets.add('section-' + page.section + '.html');
    }
    const originals = new Set(editorImageIds(doc, true));
    const labels = new Map<string,string>();
    for (const [label, target] of Object.entries(tags)) {
        check(!!label.trim() && label.length <= 60 && typeof target === 'string' && filename.test(target));
        if (targets.has(target)) labels.set(label, target);
    }
    const rules = new Map<string,{images: Map<string,string|number>; anchors: Map<string,string>}>();
    for (const file of Object.keys(pages)) {
        check(filename.test(file));
        fields(pages[file], ['images','anchors']);
        const {images = {}, anchors = {}} = pages[file];
        check(_.isPlainObject(images) && _.isPlainObject(anchors));
        const page = visible.get(file);
        const rule = {images: new Map<string,string|number>(), anchors: new Map<string,string>()};
        const blockAt = (name: string) => page?.blocks[Number(name.slice(6)) - 1];
        for (const [alias, name] of Object.entries(anchors)) {
            check(/^[a-z][a-z0-9-]{0,63}$/.test(alias) && !alias.startsWith('block-')
                && typeof name === 'string' && block.test(name));
            if (blockAt(name)) {
                check(!rule.anchors.has(name));
                rule.anchors.set(name, alias);
            }
        }
        // Never introduce a new outbound destination. Match only actual Markdown links.
        let external: Set<string>;
        for (const name of Object.keys(images)) {
            check(block.test(name));
            const to = images[name];
            let available: boolean;
            if (typeof to === 'number') {
                check(Number.isSafeInteger(to) && to > 0);
                available = originals.has(to);
            } else if (typeof to === 'string' && /^https:\/\/[^\s]+$/.test(to)) {
                check(to.length <= 2048);
                external ??= new Set(page?.blocks.flatMap(item => item.type === 'text' ? pageHttpsLinks(item.text) : []));
                available = external.has(to);
            } else {
                check(typeof to === 'string' && filename.test(to));
                available = targets.has(to);
            }
            if (available && blockAt(name)?.type === 'image') rule.images.set(name, to);
        }
        if (page) rules.set(page.slug, rule);
    }
    return {labels, rules};
}
