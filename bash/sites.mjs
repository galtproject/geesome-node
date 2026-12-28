// Operator-owned manifest. Only the shared opaque policy is available here.
import {readFileSync, realpathSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {publications, publishedRoutes} from './site-publications.mjs';
import {readJson, redirectMap, renderTemplate} from './isolated-site.mjs';

const hostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function checkDomain(domain, hosts) {
    if (typeof domain !== 'string' || domain.length > 253 || !hostname.test(domain) || hosts.has(domain)) {
        throw new Error('Invalid or duplicate domain');
    }
    hosts.add(domain);
}

export function renderSites(sites) {
    if (!sites.length) {
        return 'server { listen 8080 default_server; return 421; }\n';
    }
    const hosts = new Set();
    const keys = new Set();
    const maps = [];
    const servers = [];

    // Share request classification and response policy. Only redirect maps and
    // server blocks vary. The first server rejects unmatched authorities with 421.
    const template = renderTemplate('# REDIRECTS').replace(' allow-same-origin ', ' ');
    const [common, server, extra] = template.split('\nserver {');
    if (/allow-same-origin/i.test(template) || !server || extra !== undefined || !common.includes('# REDIRECTS')
        || !server.includes('server_name SITE_HOST;') || !server.includes('/ipns/SITE_KEY/;')) {
        throw new Error('Unexpected isolated site template');
    }
    for (const [index, site] of sites.entries()) {
        const {domain: host, key, routes} = site;
        checkDomain(host, hosts);
        if (Object.keys(site).some(name => !['domain','key','routes'].includes(name))
            || typeof key !== 'string' || !/^[a-zA-Z0-9]{1,128}$/.test(key) || keys.has(key)) {
            throw new Error('Invalid or duplicate site at index ' + index);
        }
        keys.add(key);
        const variable = '$isolated_redirect_' + index;
        maps.push(redirectMap(routes, variable));
        servers.push('server {' + server.replace(' default_server', index ? '' : ' default_server')
            .replaceAll('$isolated_redirect', variable)
            .replaceAll('SITE_HOST', host).replaceAll('SITE_KEY', key)
            .replace('    absolute_redirect off;', `    absolute_redirect off;
    add_header Access-Control-Allow-Origin $isolated_font_origin;`));
    }
    const policy = common.slice(common.indexOf('upstream isolated_gateway'))
        .replace('server 127.0.0.1:2052;', `zone isolated_gateway 64k;
    resolver 127.0.0.11 valid=5s ipv6=off;
    server web:2052 resolve;`);
    const config = policy + String.raw`
# Sandboxed documents fetch fonts anonymously with Origin: null.
map "$request_uri|$isolated_managed|$upstream_http_content_type" $isolated_font_origin {
    default "";
    "~^/[a-z0-9-]+\.(ttf|woff2)([?].*)?\|1\|font/(ttf|woff2)$" "*";
}

` + servers.join('\n');
    // Check the template before inserting validated routes (which may contain policy words).
    if (/SITE_HOST|SITE_KEY|# MIGRATION_/.test(config)
        || !config.includes('server web:2052 resolve;') || !config.includes('add_header Access-Control-Allow-Origin')) {
        throw new Error('Incomplete or unsafe sites template');
    }
    return config.replace('# REDIRECTS', () => maps.join('\n\n'));
}

async function generate(approvals) {
    const ids = new Set();
    const hosts = new Set();
    if (!Array.isArray(approvals) || approvals.length > 256) {
        throw new Error('Expected up to 256 approvals');
    }
    for (const approval of approvals) {
        const {domain, staticSiteId} = approval || {};
        if (!Number.isInteger(staticSiteId) || staticSiteId < 1 || staticSiteId > 2147483647
            || ids.has(staticSiteId) || Object.keys(approval).some(k => !['domain','staticSiteId'].includes(k))) {
            throw new Error('Expected unique {domain, staticSiteId} only. Manual keys, routes and media are unsupported');
        }
        checkDomain(domain, hosts);
        ids.add(staticSiteId);
    }

    // Scheduled refresh can only retain previously enrolled identities.
    const enrolled = process.env.SITES_ENROLLED?.split(' ');
    const previous = enrolled?.shift();
    const pins = [];
    const sites = [];
    const rows = await publications([...ids]);
    for (const {domain, staticSiteId} of approvals) {
        const row = rows.get(staticSiteId);
        if (!row) {
            console.error('Skipping unavailable publication', domain);
            continue;
        }
        const {key, storageId, userId, groupId, creatorId} = row;
        const identity = [domain, staticSiteId, key, userId, groupId, creatorId];
        const pin = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
        if (enrolled && !enrolled.includes(pin)) {
            console.error('Skipping unenrolled identity', domain);
            continue;
        }
        pins.push(pin);
        sites.push({domain, key, storageId});
    }
    // Immutable trees only need walking again when a publication or generator changes.
    const snapshot = createHash('sha256').update(JSON.stringify([pins, sites]));
    for (const file of ['sites.mjs','site-publications.mjs','isolated-site.mjs','isolated-site.conf.example']) {
        snapshot.update(readFileSync(new URL(file, import.meta.url)));
    }
    const version = snapshot.digest('hex');
    if (previous === version) {
        return '# unchanged\n';
    }
    const resolved = [];
    for (const {domain, key, storageId} of sites) {
        resolved.push({domain, key, routes: await publishedRoutes(storageId)});
    }
    return '# enrolled ' + [version, ...pins].join(' ') + '\n' + renderSites(resolved);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
    if (process.argv.length !== 3) {
        throw new Error('Usage: node bash/sites.mjs approvals.json');
    }
    const input = process.argv[2];
    process.stdout.write(await generate(input === '-' ? JSON.parse(readFileSync(0, 'utf8')) : readJson(input)));
}
