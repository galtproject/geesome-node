// Render only a dedicated listener. Never interpret deployment data as nginx syntax.
import {readFileSync, realpathSync, statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const page = /^\/(?:[A-Za-z0-9][A-Za-z0-9_(). -]*\/){0,3}[A-Za-z0-9][A-Za-z0-9_(). -]*$/;
const reserved = /^\/(?:api|v1|ipfs|ipns|content-data|feed|media|img|images)(?:\/|$)/i;
const file = /^\/(?:robots\.txt|sitemap\.xml|favicon\.ico|style\.css|[a-z0-9-]+\.(?:png|jpe?g|webp|ttf|woff2|svg))$/;
const legacy = /^\/(?:images\/?|img)\/(?:[a-z0-9_()-][a-z0-9_(). -]*\/){0,8}[a-z0-9_()-][a-z0-9_(). -]*\.(?:jpe?g|png|gif|webp|avif|svg)$/i;
const target = /^\/(?:media\/[1-9][0-9]*(?:\.(?:400|1024))?\.(?:png|jpe?g|gif|webp|avif)|seo-[1-9][0-9]*\.jpg|[a-z0-9-]+\.png)$/;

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

export function redirectMap(routes, media, variable) {
    if (!routes || Array.isArray(routes) || typeof routes !== 'object' || routes['/'] === undefined
        || Object.keys(routes).length > 1024 || !Array.isArray(media) || media.length > 4096) {
        throw new Error('Expected routes.json with root and an array of media pairs within limits');
    }
    const redirects = new Map();
    for (const key of Object.keys(routes)) {
        if (key === '/') {
            continue;
        }
        const path = decode(key);
        if (!page.test(path) || reserved.test(path) || file.test(path)) {
            throw new Error('Invalid directory route');
        }
        redirects.set(path, '$isolated_path/');
    }
    for (const pair of media) {
        if (!Array.isArray(pair) || pair.length !== 2) {
            throw new Error('Expected [source, destination]');
        }
        const source = decode(pair[0]);
        const destination = decode(pair[1]);
        if (!/^\/(images|img)\//.test(source) || !legacy.test(source) || !target.test(destination)
            || (redirects.has(source) && redirects.get(source) !== destination)) {
            throw new Error('Invalid or conflicting image redirect');
        }
        redirects.set(source, destination);
    }
    // nginx literal map keys are case insensitive. Match only approved raw spellings.
    const entries = Array.from(redirects, ([path, value]) => '    ~^' + pattern(path) + '$ ' + value + ';');
    return `map $isolated_path ${variable} {
    default "";
${entries.join('\n')}
}`;
}

export function render(routes, media) {
    return renderTemplate(redirectMap(routes, media, '$isolated_redirect'));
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
    if (process.argv.length !== 4) {
        throw new Error('Usage: node bash/isolated-site.mjs routes.json media.json');
    }
    process.stdout.write(render(readJson(process.argv[2]), readJson(process.argv[3])));
}
