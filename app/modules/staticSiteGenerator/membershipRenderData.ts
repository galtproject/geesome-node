import {creatorMetadata} from './site/creatorSeo.js';
import {normalizeSitePresentation} from './site/presentation.js';
import {safeCreatorUrl, creatorLinks} from './site/public/creator/links.js';
export const membershipBase = '/api/v1/membership/site';

type SnapshotMedia = {url?: string; mime: string; name?: string; text?: string; view?: string};
type SnapshotPost = {
	id?: string | number; date?: number; title?: string; teaser?: string; fullText?: string;
	socialImageUrl?: string; free?: boolean; postUrl?: string; media: SnapshotMedia[];
};
type SnapshotSite = {brand?: any; domain?: string; description?: string; resourceId?: string; options?: any[]; title: string; homeUrl?: string; entryPath?: string; postsCount?: number; pageUrls?: string[]; relativeRoot?: string; navigation?: {newer?: string; older?: string; home: string}; canonicalPath?: string};

// The shared renderer receives only the selected variant. Never serialize the
// original snapshot object with both public and full content into site-data.
export function membershipRenderData(site: SnapshotSite, posts: SnapshotPost[], full: boolean, single = false, page = 1, pageCount = 1) {
	const brand = site.brand || {};
    const presentation = normalizeSitePresentation(brand.presentation);
    // Deprecated external URL stays readable; new manifests own its label and styling.
    if (!brand.presentation && safeCreatorUrl(brand.patreonUrl)) {
        presentation.membership.external = {label:'External membership',url:safeCreatorUrl(brand.patreonUrl),accent:'#e3e3e3'};
    }
	const branding = {description: String(brand.displayDescription ?? (site.description || brand.seo?.description || '')).slice(0, 10000), coverUrl: safeCreatorUrl(brand.coverUrl), avatarUrl: safeCreatorUrl(brand.avatarUrl),
		links: creatorLinks(brand.links), legalLinks: creatorLinks(brand.legalLinks), patreonUrl: safeCreatorUrl(brand.patreonUrl)};
	const options = (site.options || []).map(option => ({id: option.id, label: option.label, amountCents: option.amountCents, currency: option.currency, period: option.period}));
	const nextPage = !single && !site.navigation ? site.pageUrls?.[page] || null : null;
	const relativeRoot = site.relativeRoot || (single ? '../' : './');
	const creator = {
		resource: {id: site.resourceId || 'wave', domain: site.domain, title: site.brand?.displayTitle || site.title, postsEnabled: true, ...branding, presentation, options},
		posts: posts.map(post => ({id: post.id, title: post.title, description: full || post.free ? post.fullText : post.teaser,
			publishedAt: post.date ? new Date(post.date).toISOString() : null, free: post.free === true, locked: !full && !post.free,
			previews: post.media.filter(media => media.mime.startsWith('image/')).map((media, index) => ({url: media.url, alt: `${post.title || 'Post ' + post.id} — preview ${index + 1}`})),
			attachments: post.media.filter(media => !media.mime.startsWith('image/')).map(media => ({url: media.url, mime: media.mime, name: media.name, view: media.view, ...(media.text !== undefined ? {text: media.text} : {})})),
			postPath: post.postUrl ? './' + post.postUrl : '#post-full-content', ...((full || post.free) && !post.media.some(media => media.mime === 'text/uri-list') ? {pageUrl: post.postUrl ? './' + post.postUrl : '#post-full-content'} : {})})),
		path: single ? `/posts/${posts[0]?.id}` : '/', nextOffset: nextPage ? page * 20 : null,
		snapshot: {full, entryPath: site.entryPath || membershipBase + '/', homePath: site.homeUrl || membershipBase + '/',
			...(site.canonicalPath ? {canonicalPath: site.canonicalPath} : {}), accountPath: site.relativeRoot ? relativeRoot + 'account/' : single ? '../account.html' : 'account.html', nextPage, ...(site.navigation ? {navigation: site.navigation} : {})}
	};
	const bodyEnd = !full && site.domain && site.canonicalPath && site.canonicalPath !== '/account/' && brand.bodyEndHtml
		? {origin: `https://${site.domain}`, path: site.canonicalPath, html: brand.bodyEndHtml}
		: undefined;
	return {
		creator,
		bodyEnd,
		creatorMetadata: creatorMetadata(site, posts, single),
		options: {view: 'blog', site: {title: site.title, base: site.homeUrl || membershipBase + '/', postsCount: site.postsCount ?? posts.length}},
		membership: {entryPath: site.entryPath || membershipBase + '/', scriptUrl: membershipBase + '/client.js'},
		favicon: false,
		relativeRoot,
		pageUrls: site.pageUrls,
		currentPage: page,
		pagesCount: pageCount, postsPerPage: 20,
		currentPosts: [], currentPost: null,
		posts: [], indexById: {}
	};
}
