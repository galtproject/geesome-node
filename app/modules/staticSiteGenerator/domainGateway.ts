import type {IGeesomeApp} from '../../interface.js';
import {isPagePath} from './editorRoutes.js';
import {publishedSite, validDomain} from './domains.js';

function classify(raw: string) {
    if (raw === '/' || /^\/(?:robots\.txt|sitemap\.xml|favicon\.ico|style\.css|[a-z0-9-]+\.(?:png|jpe?g|webp|ttf|woff2|svg))$/.test(raw)
        || /^\/media\/[1-9][0-9]*(?:\.(?:400|1024))?\.(?:png|jpe?g|gif|webp|avif)$/.test(raw)
        || /^\/feed\/(?:[A-Za-z0-9][A-Za-z0-9_.-]*\/)*[A-Za-z0-9][A-Za-z0-9_.-]*\.[a-z0-9]+$/.test(raw)) {
        return raw;
    }
    if (/%(?!2[089])|^\/(?:v1|content-data|img|images)(?:\/|$)/i.test(raw)) {
        return;
    }
    const path = decodeURIComponent(raw).replace(/\/$/, '');
    if (isPagePath(path) || /^\/feed(?:\/(?:[1-9][0-9]*|post\/[1-9][0-9]*))?$/.test(path)) {
        return path + '/';
    }
}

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
        const path = classify(raw);
        if (!path) {
            return fail(404);
        }
        if (!app.ms.staticSiteGenerator?.managedDirectoryPath) {
            return fail(503);
        }
        const publication = await publishedSite(app.ms.database.sequelize, {domain: match[1]});
        if (!publication) {
            return fail(421);
        }
        const {storageId, options} = publication;
        if (path.endsWith('/') && !raw.endsWith('/')) {
            const directory = await app.ms.staticSiteGenerator.managedDirectoryPath(storageId, raw, true);
            // Private proxy signal. nginx supplies its own validated relative Location.
            return fail(directory === path ? 418 : 404);
        }
        const context = {publication: {storageId, options}};
        if (req.stream.method === 'HEAD') {
            return await app.ms.content.getContentHead(req, res, storageId + path, context);
        }
        return await app.ms.content.getFileStreamForApiRequest(req, res, storageId + path, context);
    } catch (error) {
        if (res.stream.headersSent) {
            return res.stream.destroy();
        }
        return fail(/no link named|no such file|file not found/i.test(error.message) ? 404 : 503);
    }
}
