// Render only a dedicated listener. Never interpret deployment data as nginx syntax.
import {readFileSync, realpathSync, statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const page = /^\/(?:[A-Za-z0-9][A-Za-z0-9_(). -]*\/){0,3}[A-Za-z0-9][A-Za-z0-9_(). -]*$/;
const reserved = /^\/(?:api|v1|ipfs|ipns|content-data|feed|media|img|images)(?:\/|$)/i;
const file = /^\/(?:robots\.txt|sitemap\.xml|favicon\.ico|style\.css|[a-z0-9-]+\.(?:png|jpe?g|webp|ttf|woff2|svg))$/;

function decode(path) {
    if (typeof path !== 'string' || path.length > 512 || /%(?!2[089])|[\x00-\x1f\x7f]|SITE_HOST|SITE_KEY/.test(path)) {
        throw new Error('Invalid migration path');
    }
    return decodeURIComponent(path);
}

function pattern(path) {
    const escaped = path.replaceAll('.', '\\.').replaceAll(' ', '%20')
        .replace(/[()]/g, character => character === '(' ? '(?:[(]|%28)' : '(?:[)]|%29)');
    if (escaped.length > 3000) {
        throw new Error('Migration pattern exceeds nginx token budget');
    }
    return escaped;
}

export function redirectMap(routes, variable) {
    if (!routes || Array.isArray(routes) || typeof routes !== 'object' || routes['/'] === undefined
        || Object.keys(routes).length > 1024) {
        throw new Error('Expected routes.json with root and at most 1024 paths');
    }
    const redirects = new Set();
    for (const key of Object.keys(routes)) {
        if (key === '/') {
            continue;
        }
        const path = decode(key);
        if (!page.test(path) || reserved.test(path) || file.test(path)) {
            throw new Error('Invalid directory route');
        }
        redirects.add(path);
    }
    // nginx literal map keys are case insensitive. Match only approved raw spellings.
    const entries = Array.from(redirects, path => '    ~^' + pattern(path) + '$ $isolated_path/;');
    return `map $isolated_path ${variable} {
    default "";
${entries.join('\n')}
}`;
}

export function render(routes) {
    if (arguments.length !== 1) {
        throw new Error('Image redirect files are no longer supported');
    }
    return renderTemplate(redirectMap(routes, '$isolated_redirect'));
}

export function renderTemplate(redirects) {
    const maps = `map $request_uri $isolated_path {
    default "";
    ~^([^?]+) $1;
}

${redirects}`;
    return readFileSync(new URL('./isolated-site.conf.example', import.meta.url), 'utf8')
        .replace('# MIGRATION_MAPS', () => maps)
        .replace('# MIGRATION_RESOURCES', '~^/(robots\\.txt|sitemap\\.xml|favicon\\.ico)([?]|$) resource;')
        .replace('# MIGRATION_REDIRECT', `if ($isolated_redirect != "") {
        return 308 $isolated_redirect$is_args$args;
    }`);
}

export function readJson(path) {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) {
        throw new Error('Expected regular JSON file up to 4 MiB');
    }
    return JSON.parse(readFileSync(path, 'utf8'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
    if (process.argv.length !== 3) {
        throw new Error('Usage: node bash/isolated-site.mjs routes.json (image redirects removed)');
    }
    process.stdout.write(render(readJson(process.argv[2])));
}
