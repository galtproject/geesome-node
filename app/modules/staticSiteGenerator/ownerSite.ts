// One grammar for admission and delivery. Feed paths always use managedRoute.
export function ownerRoute(raw: string) {
    if (raw.length > 240 || /^\/(?:feed|api|v1|ipfs|ipns|content-data|node_modules)(?:\/|$)/i.test(raw)) {
        return;
    }
    const path = raw.replace(/\/$/, '');
    if (path === '' || /^\/(?:[A-Za-z0-9][A-Za-z0-9_-]{0,79}\/){0,3}[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(path)) {
        return {path, directory: true, kind: 'owner-page' as const};
    }
    if (path === raw && /^\/(?:[A-Za-z0-9][A-Za-z0-9_-]{0,79}\/){0,4}[A-Za-z0-9][A-Za-z0-9_.-]{0,73}\.(?:html|css|js|png|jpe?g|gif|webp|avif|ico|woff2|ttf)$/.test(path)) {
        return {path, directory: false, kind: path.endsWith('.html') ? 'owner-page' as const : 'owner-resource' as const};
    }
}
