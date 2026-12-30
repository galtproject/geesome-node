import type {IGeesomeApp} from '../../interface.js';
import {ownerRoute} from './ownerSite.js';
import {managedRoute, versionedMedia, versionedTheme} from './editorRoutes.js';
import {publishedSite, validDomain} from './domains.js';

// Anonymous public read only. The literal path selects a registry entry. No
// credentials, proxy headers, DNS lookups, IPNS resolution or query parameters.
export async function serveDomain(app: IGeesomeApp, req, res) {
    const fail = status => {
        res.writeHead(status, {'Cache-Control': 'no-store'});
        res.stream.end();
    };
    try {
        const match = /^\/_sites\/([a-z0-9.-]+)(\/[^?]*)$/.exec(req.route);
        if (!match || !validDomain(match[1])) {
            return fail(421);
        }
        const raw = match[2];
        const managed = managedRoute(raw);
        const owner = ownerRoute(raw);
        if (!managed && !owner) {
            return fail(404);
        }
        if (!app.ms.staticSiteGenerator?.hasDirectoryIndex) {
            return fail(503);
        }
        const publication = await publishedSite(app.ms.database.sequelize, {domain: match[1]});
        if (!publication) {
            return fail(421);
        }
        const {storageId, options} = publication;
        const independent = publication.independentOrigin === true && !publication.managedOrigin;
        const active = independent && publication.userId === publication.creatorId
            && publication.approvedOwnerCid === storageId;
        const route = active && owner ? owner : managed;
        if (!route) {
            return fail(404);
        }
        const {kind, path} = route;
        const directory = 'directory' in route ? route.directory : kind === 'page' || kind === 'feed';
        if (directory && !raw.endsWith('/')) {
            if (!await app.ms.staticSiteGenerator.hasDirectoryIndex(storageId, path)) {
                return fail(404);
            }
            // Only nginx knows the original query and constructs Location.
            res.writeHead(418, {'Cache-Control': 'no-store', 'X-Geesome-Site-Kind': 'directory'});
            return res.stream.end();
        }
        const editorOrigin = publication.editorPublication && (independent || publication.managedOrigin);
        const sameOrigin = independent || editorOrigin;
        const verified = editorOrigin && !active;
        const theme = verified ? versionedTheme.exec(path) : undefined;
        // The existing digest field selects path-based MIME and Content-Digest.
        // Never trust a digest from an owner upload or an arbitrary directory.
        const imageSha256 = theme?.[1] || theme?.[2] || (verified ? versionedMedia.exec(path)?.[1] : undefined);
        const context = {publication: {storageId, options, imageSha256,
            kind: theme?.[1] ? 'editor-style' as const : theme?.[2] ? 'editor-font' as const
                : imageSha256 ? 'independent-image' as const : sameOrigin && kind === 'page' ? 'independent-page' as const : kind}};
        const dataPath = storageId + path + (directory ? '/' : '');
        if (req.stream.method === 'HEAD') {
            return await app.ms.content.getContentHead(req, res, dataPath, context);
        }
        return await app.ms.content.getFileStreamForApiRequest(req, res, dataPath, context);
    } catch (error) {
        if (res.stream.headersSent) {
            return res.stream.destroy();
        }
        return fail(/no link named|no such file|file not found/i.test(error.message) ? 404 : 503);
    }
}
