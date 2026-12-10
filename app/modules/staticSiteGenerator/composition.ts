import lodash from 'lodash';
import {parse, type DefaultTreeAdapterMap} from 'parse5';
import {normalizeSubgroupAlias} from '../group/subgroupConfig.js';
const {escape} = lodash;

export type SiteComposition = {
    directoryContentId: number;
    feedPath: string;
    latestPosts?: {limit: number};
};

export function normalizeSiteComposition(value: unknown): SiteComposition {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).some(key => !['directoryContentId', 'feedPath', 'latestPosts'].includes(key))) {
        throw new Error('incorrect_site_composition');
    }
    const {directoryContentId, feedPath, latestPosts} = value as SiteComposition;
    if (!Number.isSafeInteger(directoryContentId) || directoryContentId < 1) {
        throw new Error('incorrect_site_composition_directory');
    }
    const result: SiteComposition = {directoryContentId, feedPath: normalizeSubgroupAlias(feedPath)};
    if (latestPosts !== undefined) {
        if (!latestPosts || Object.keys(latestPosts).length !== 1 || !Number.isSafeInteger(latestPosts.limit)
            || latestPosts.limit < 1 || latestPosts.limit > 20) {
            throw new Error('incorrect_site_composition_latest_posts');
        }
        result.latestPosts = {limit: latestPosts.limit};
    }
    return result;
}

export function findPostsSlot(html: string) {
    type Node = DefaultTreeAdapterMap['node'];
    const slots: DefaultTreeAdapterMap['element'][] = [];
    function visit(node: Node) {
        if ('tagName' in node && node.tagName === 'geesome-slot') {
            slots.push(node);
        }
        if ('childNodes' in node) {
            node.childNodes.forEach(visit);
        }
    }
    visit(parse(html, {sourceCodeLocationInfo: true}));
    const [slot] = slots;
    const location = slot?.sourceCodeLocation;
    if (slots.length !== 1 || slot.attrs.length !== 1 || slot.attrs[0].name !== 'name'
        || slot.attrs[0].value !== 'posts' || slot.namespaceURI !== 'http://www.w3.org/1999/xhtml'
        || slot.childNodes.length || !location?.endTag) {
        throw new Error('incorrect_site_composition_posts_slot');
    }
    return {start: location.startOffset, end: location.endOffset};
}

export function renderLatestPosts(posts, feedPath: string) {
    const allPosts = `<a class="geesome-all-posts" href="${feedPath}/">All posts</a>`;
    if (!posts.length) {
        return allPosts;
    }
    const cards = posts.map(post => {
        const image = post.contents.find(content => content.type === 'image');
        const imagePath = mediaPath(image);
        const href = `${feedPath}/post/${post.id}/`;
        const title = post.pageTitle || `Post ${post.id}`;
        const description = post.pageDescription === title ? '' : escape(post.pageDescription || '');
        return `<article class="geesome-latest-card"><a href="${href}">${imagePath ? `<img src="${feedPath}/${imagePath}" alt="" loading="lazy">` : ''}<h3>${escape(title)}</h3>${description ? `<p>${description}</p>` : ''}</a></article>`;
    }).join('');
    return `<link rel="stylesheet" href="${feedPath}/latest-posts.css"><div class="geesome-latest-posts"><div class="geesome-latest-controls" hidden><button type="button" data-direction="-1" aria-label="Previous post">←</button><button type="button" data-direction="1" aria-label="Next post">→</button></div><div class="geesome-latest-track" tabindex="0" role="region" aria-label="Latest posts">${cards}</div>${allPosts}</div><script src="${feedPath}/latest-posts.js" defer></script>`;
}

function mediaPath(image) {
    if (!image || !/^[a-zA-Z0-9]+$/.test(image.storageId) || !/^[a-zA-Z0-9]+$/.test(image.extension)) {
        return null;
    }
    return `content/${image.storageId}.${image.extension}`;
}
