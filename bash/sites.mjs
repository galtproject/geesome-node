// Operator-owned manifest. Only the shared opaque policy is available here.
import {dirname, resolve} from 'node:path';
import {readJson, redirectMap, renderTemplate} from './isolated-site.mjs';

const hostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
if (process.argv.length !== 3) {
    throw new Error('Usage: node bash/sites.mjs sites.json');
}
const manifest = process.argv[2];
const sites = readJson(manifest);
if (!Array.isArray(sites) || !sites.length) {
    throw new Error('Expected a nonempty array of sites');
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
    const {host, key, routes, media} = site;
    if (Object.keys(site).some(name => !['host','key','routes','media'].includes(name))
        || typeof host !== 'string' || host.length > 253 || !hostname.test(host) || hosts.has(host)
        || typeof key !== 'string' || !/^[a-zA-Z0-9]{1,128}$/.test(key) || keys.has(key)) {
        throw new Error('Invalid or duplicate site at index ' + index);
    }
    hosts.add(host);
    keys.add(key);
    const variable = '$isolated_redirect_' + index;
    maps.push(redirectMap(readJson(resolve(dirname(manifest), routes)),
        media === undefined ? [] : readJson(resolve(dirname(manifest), media)), variable));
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
process.stdout.write(config.replace('# REDIRECTS', () => maps.join('\n\n')));
