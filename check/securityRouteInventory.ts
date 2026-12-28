import fs from 'node:fs';
import path from 'node:path';

type RouteRow = {
  moduleName: string;
  source: string;
  method: string;
  route: string;
  auth: string;
  permissions: string[];
  notes: string[];
};

const rootDir = process.cwd();
const modulesDir = path.join(rootDir, 'app/modules');
const outputPath = path.join(rootDir, 'docs/security-route-inventory.md');
const args = new Set(process.argv.slice(2));

function walkApiFiles(dir: string): string[] {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walkApiFiles(fullPath);
    }
    return entry.isFile() && (entry.name === 'api.ts' || entry.name.endsWith('Api.ts')) ? [fullPath] : [];
  }).sort();
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function normalizeRoute(route: string): string {
  return route.replace(/^\/+/, '');
}

function methodFor(registration: string): string {
  if (registration.includes('Post')) {
    return 'POST';
  }
  if (registration.includes('Head')) {
    return 'HEAD';
  }
  return 'GET';
}

function routePrefixFor(registration: string): string {
  return registration.includes('Unversion') ? '/' : '/v1/';
}

function extractPermissions(block: string): string[] {
  const routeBlock = block.replace(/\nasync function can(?:Read|Manage)AdminStorageSpace[\s\S]*$/g, '');
  const permissions = new Set<string>();
  const permissionRegex = /app\.(?:checkUserCan|isUserCan|isAdminCan|isUserCanByUserPermissionOnly|isAdminCanByUserPermissionOnly)\([^)]*,\s*(CorePermissionName\.\w+|['"`][^'"`]+['"`])/g;
  for (const match of routeBlock.matchAll(permissionRegex)) {
    permissions.add(match[1].replace(/^CorePermissionName\./, '').replace(/^['"`]|['"`]$/g, ''));
  }
  const groupPermissionRegex = /GroupPermissionName\.(\w+)/g;
  for (const match of routeBlock.matchAll(groupPermissionRegex)) {
    permissions.add(`group:${match[1]}`);
  }
  if (routeBlock.includes('canReadAdminStorageSpace')) {
    permissions.add('AdminRead');
  }
  if (routeBlock.includes('canManageAdminStorageSpace')) {
    permissions.add('AdminAll');
  }
  return [...permissions].sort();
}

function notesFor(route: RouteRow, block: string): string[] {
  const notes = new Set<string>();
  const routeLower = route.route.toLowerCase();
  const blockLower = block.toLowerCase();

  if (route.auth === 'public') {
    notes.add('public entrypoint');
  }
  if (route.auth === 'authorized' && route.permissions.length === 0) {
    notes.add('token only; module/user ownership checks expected');
  }
  if (routeLower.includes('login') || routeLower.includes('auth') || routeLower.includes('invite')) {
    notes.add('authentication flow');
  }
  if (routeLower.includes('webhook')) {
    notes.add('webhook/token-in-path review');
  }
  if (isActivityPubFederationRoute(routeLower)) {
    notes.add('ActivityPub federation boundary');
  }
  if (routeLower.includes('inbox')) {
    notes.add('signature/digest verification boundary');
  }
  if (routeLower.includes('/pin/') || blockLower.includes('secretapikey')) {
    notes.add('external service secret boundary');
  }
  if (routeLower.includes('content') || routeLower.includes('file') || routeLower.includes('ipfs')) {
    notes.add('content/storage boundary');
  }
  if (['googleAuthorization', 'payments', 'membership'].includes(route.moduleName)) {
    if (route.auth === 'authorized') {
      notes.add(routeLower === '/v1/membership/sites'
        ? 'bearer only; AdminMembershipSites on account and active key; delegated own-group + UserGroupManagement; full AdminAll operator compatibility; immutable domain/group/owner binding; no cookie authorization'
        : routeLower === '/v1/user/payments/payout'
        ? 'bearer only; self req.user.id; UserGroupManagement and active key permission required; no browser cookie authorization'
        : 'bearer only; membership.owner checks group creator and UserGroupManagement; no browser cookie authorization');
      if (route.method === 'POST' && ['/v1/membership/sites', '/v1/membership/admin/:resource/site'].includes(routeLower)) {
        notes.add('changes to trusted bodyEndHtml require AdminMembershipSiteBodyEnd on account and active key');
      }
    } else {
      notes.add(routeLower.startsWith('/v1/membership/site/:alias')
        ? 'membership HTTPS Host allowlist; declared public subgroup paths only; verified parent public snapshot CID; no reader/session selection; safe external GET/HEAD document navigation allowed; cross-site API fetches rejected; private no-store, Vary Cookie/Host'
        : routeLower.startsWith('/v1/membership/site') && !routeLower.endsWith('/client.js')
        ? 'membership HTTPS Host allowlist; session-bound public/full CID redirect only; bounded process-local public guest cache, session/Authorization bypass; safe external GET/HEAD document navigation allowed; cross-site API fetches rejected; private no-store, Vary Cookie/Host'
        : 'membership SQL HTTPS Host allowlist; cookie accepted explicitly and bound to site; mutation requires exact Origin; no-store');
      if (block.includes('reader(req, site, true)')) {
        notes.add('requires live private reader session; no core upload permissions or API key issued');
      }
      if (route.moduleName === 'googleAuthorization' && routeLower.startsWith('/v1/login/google')) {
        notes.add('verified Google token with one-use site/browser-bound nonce; private identity; no public profile');
      }
    }
  }
  if (route.moduleName === 'archive') {
    notes.add(route.auth === 'public'
      ? 'completed archives are explicitly public by original CID'
      : 'module checks local upload/site ownership and user:save_data; scoped keys require content:write');
  }
  if (routeLower.includes('/site-replacements') || routeLower.includes('/image-optimization/capabilities')) {
    notes.add('service checks actor ownership and content:write; deletion/finalization also verifies storage:retire when selected, exact publication and consumer receipts');
    notes.add('explicit external-link retention keeps frozen policy, owner-bound old-root/MFS/archive proof and terminal no-retirement receipt');
  }
  if (routeLower.includes('/static-site-generator/recover/')) {
    notes.add('owner + user:save_data + content:write; exact node-restart operation CAS; frozen source/replacement or proven saved result; three persisted recovery attempts; original input/receipts retained');
  }
  if (route.moduleName === 'socNetPublishing' && routeLower.endsWith('/deviantart/oauth/callback')) {
    notes.add('public provider callback; random single-use hashed state and PKCE bind encrypted durable owner flow; ten-minute expiry; atomic claim; fixed configured HTTPS redirect; no browser login/API key required; no-store/no-referrer fixed HTML; no URL access logging; never publishes');
  } else if (route.moduleName === 'socNetPublishing' && routeLower.includes('/deviantart/oauth/')) {
    notes.add('owner + UserGroupManagement; explicit publishing:manage scope or owner password session; encrypted app credentials/PKCE verifier; owner-only flow status; no token projection; bounded pending flows; fixed configured callback; no publication');
  } else if (route.moduleName === 'socNetPublishing' && (routeLower.includes('/server-destinations') || routeLower.endsWith('/server-result'))) {
    notes.add('owner + UserGroupManagement; explicit publishing:manage scope or owner password session; write-only app-pass encrypted credentials; provider identity checked before setup; manual result also requires original claim token and never sends');
  } else if (route.moduleName === 'socNetPublishing' && routeLower.endsWith('/:jobid/edit')) {
    notes.add('publishing:local + assets:write and UserGroupManagement; owned private source and v6 queued job; exact payload/target snapshot checked under claim row lock; owned media preparation and provider limits; only selected payload and native tags change; routing/schedule/source/request receipts preserved');
  } else if (route.moduleName === 'socNetPublishing' && routeLower.endsWith('/queue-shuffle')) {
    notes.add('publishing:local and UserGroupManagement; owned private source plus 1–20 enabled owned source-compatible destinations; bounded 10000 future queued jobs; row locks, atomic time-slot permutation per destination; durable owner/key replay prevents repeated shuffle; no due/processing/foreign mutation');
  } else if (route.moduleName === 'socNetPublishing' && routeLower.includes('/destination-groups')) {
    notes.add('publishing:local and UserGroupManagement; owner-only non-credential selection metadata; 1–20 distinct owned destination IDs; idempotent creation and optimistic revision replacement; no nested groups or job mutation');
  } else if (route.moduleName === 'socNetPublishing' && routeLower.includes('/operations/')) {
    notes.add('read-only owner-scoped durable request status; publishing:local + assets:write and group management; no replay or raw error projection');
  } else if (route.moduleName === 'socNetPublishing') {
    notes.add('publishing:local and UserGroupManagement; compose also requires assets:write; owner-scoped jobs; public-source edit permission or owned ordinary closed source at create/claim; bounded owner-only source selection; authoritative group/network/account routes; opt-in media preparation validates owned originals and uses server-only completed cache; original claim token for results; destination registration and claim bind executor to dedicated non-password API key ID; legacy claim excludes destination jobs; destination results require original client key');
  }
  if (routeLower.startsWith('/_sites/')) {
    notes.add('anonymous managed paths only, operator-pinned domain and current local public group binding checked before revalidation');
  }
  if (route.moduleName === 'staticSiteGenerator' && routeLower.includes('/editor/')) {
    notes.add('site owner and local public group admin with assets:read-private');
    if (!routeLower.endsWith('/load')) {
      notes.add('content:write with saved revision and owned image checks');
    }
    if (routeLower.endsWith('/publish')) {
      notes.add('publishing:local with active directory and revision recheck at cutover');
    }
  }
  if (route.moduleName === 'socNetStatistics') {
    if (routeLower.includes('/telegram-login/') || routeLower.endsWith('/telegram-account')) {
      notes.add('explicit publishing:manage or owner password session; opaque login challenges bind owner and API key, expire after ten minutes and limit corrections; sessions/API credentials never projected; destination reader must be an owned usable Telegram user account');
    }
    notes.add('publishing:local and UserGroupManagement; owner-scoped bounded summary/history; dedicated client key binds local observations to client-mode entities; atomic monotonic UTC-day upserts; server refresh delegates to socNetAccount with encrypted owned credentials and fixed provider hosts; no secret projection');
  }
  if (route.moduleName === 'imageComposition' && routeLower.includes('/image-composition-operations/')) {
    notes.add('read-only owner-scoped durable request status; existing content-save permission; no replay or raw error projection');
  } else if (route.moduleName === 'imageComposition') {
    notes.add('module enforces actor-owned catalog Content and dependency authorization');
    if (routeLower.endsWith('/image-compositions') && route.method === 'GET') {
      notes.add('baked-only list projection; original/SVG dependency URLs omitted');
    }
    if (routeLower.includes('/image-compositions/:contentmanifestid')) {
      notes.add('recipe detail restricted to the catalog owner');
    }
  }
  if (blockLower.includes('assertgroupreadable')) {
    notes.add('public groups anonymous; private group member/creator/admin check with optional bearer auth');
  }
  if (route.moduleName === 'groupCategory' && (blockLower.includes('getcategorygroups') || blockLower.includes('getgroupsectionitems'))) {
    notes.add('module requires category access and actor-scoped private group/section visibility');
  }
  if (route.moduleName === 'groupCategory' && blockLower.includes('getcategoryposts')) {
    notes.add('public feed excludes private/deleted groups from page and total');
  }
  if (route.moduleName === 'privateGroup') {
    notes.add('encryption/key boundary');
    notes.add('module enforces private-group membership or administrator authorization');
  }
  if (routeLower === '/v1/content/:contentid' && blockLower.includes('getpubliccontentmetadata')) {
    notes.add('public-safe metadata projection; private DB ids and exclusively private-group attachments hidden');
  }
  if (routeLower.includes('telegram') || routeLower.includes('twitter') || routeLower.includes('soc-net')) {
    notes.add('social account credential boundary');
  }
  if (blockLower.includes('encrypt') || blockLower.includes('encrypted') || blockLower.includes('privatekey')) {
    notes.add('encryption/key boundary');
  }
  return [...notes].sort();
}

function isActivityPubFederationRoute(routeLower: string): boolean {
  return routeLower.startsWith('/ap/') ||
    routeLower === '/.well-known/webfinger' ||
    routeLower === '/.well-known/nodeinfo' ||
    routeLower === '/nodeinfo/2.1';
}

function parseFile(filePath: string): RouteRow[] {
  const source = fs.readFileSync(filePath, 'utf8');
  const relPath = path.relative(rootDir, filePath);
  const moduleName = path.relative(modulesDir, path.dirname(filePath)).split(path.sep)[0];
  const aliases = new Map<string, string>();
  const localApiRegistrars = new Set<string>();
  const routes: Array<RouteRow & {index: number}> = [];

  if (moduleName === 'socNetPublishing') {
    localApiRegistrars.add('api');
  }
  if (relPath === 'app/modules/api/api.ts') {
    localApiRegistrars.add('module');
  }

  const prefixRegex = /(?:const|let|var)\s+(\w+)\s*=\s*app\.ms\.api\.prefix\(\s*['"`]([^'"`]+)['"`]\s*\)/g;
  for (const match of source.matchAll(prefixRegex)) {
    aliases.set(match[1], match[2]);
  }

  const routeRegex = /(?:(app\.ms\.api)|(\w+))\.(onAuthorizedGet|onAuthorizedPost|onUnversionGet|onUnversionPost|onUnversionHead|onGet|onPost|onHead)\(\s*['"`]([^'"`]+)['"`]/g;
  for (const match of source.matchAll(routeRegex)) {
    const alias = match[2];
    if (alias && !aliases.has(alias) && !localApiRegistrars.has(alias)) {
      continue;
    }
    const registration = match[3];
    const localRoute = normalizeRoute(match[4]);
    const routePrefix = routePrefixFor(registration);
    const aliasPrefix = alias ? aliases.get(alias) || '' : '';
    const fullRoute = `${routePrefix}${normalizeRoute(`${aliasPrefix}${localRoute}`)}`.replace(/\/$/, '');
    routes.push({
      moduleName,
      source: relPath,
      method: methodFor(registration),
      route: fullRoute,
      auth: registration.includes('Authorized') ? 'authorized' : 'public',
      permissions: [],
      notes: [],
      index: match.index || 0,
    });
  }

  const canonical = routes.map((route, index) => {
    const blockEnd = routes[index + 1]?.index ?? source.length;
    const block = source.slice(route.index, blockEnd);
    const cleanRoute = {...route};
    delete (cleanRoute as any).index;
    cleanRoute.permissions = extractPermissions(block);
    cleanRoute.notes = notesFor(cleanRoute, block);
    return cleanRoute;
  });
  const aliasesRows = moduleName === 'socNetPublishing' ? canonical.filter(route => !route.route.endsWith('/deviantart/oauth/callback')).map(route => ({...route, route: route.route.replace('/user/social-publications', '/user/local-publications'), notes: [...route.notes, 'legacy URL alias; same handler and authorization']})) : [];
  return canonical.concat(aliasesRows).sort((a, b) => `${a.moduleName}:${a.route}:${a.method}`.localeCompare(`${b.moduleName}:${b.route}:${b.method}`));
}

function render(rows: RouteRow[]): string {
  const publicRoutes = rows.filter((row) => row.auth === 'public').length;
  const authorizedRoutes = rows.filter((row) => row.auth === 'authorized').length;
  const tokenOnlyRoutes = rows.filter((row) => row.auth === 'authorized' && row.permissions.length === 0).length;

  const lines = [
    '# Security Route Inventory',
    '',
    '## Source Of Truth',
    '',
    'Original request for this slice: continue the GeeSome Node TODO by starting the API and encryption security review tracked in [#782](https://github.com/galtproject/geesome-node/issues/782).',
    '',
    'This file is generated by `npm run security:route-inventory:update`. Do not hand-edit the route table; update route code or the inventory script, then regenerate.',
    '',
    '## Summary',
    '',
    `- API route registrations: ${rows.length}`,
    `- Public registrations: ${publicRoutes}`,
    `- Authorized registrations: ${authorizedRoutes}`,
    `- Authorized registrations without nearby core-permission checks: ${tokenOnlyRoutes}`,
    '',
    'Interpretation notes:',
    '',
    '- `authorized` means the route requires a valid API token through `onAuthorizedGet` or `onAuthorizedPost`.',
    '- `token only` routes can still be safe when the called module enforces user ownership, group membership, or object ownership internally. They need manual review because the core-permission check is not visible at the route layer.',
    '- Public authentication, webhook, content, and gateway routes need abuse-case review even when they are intentionally public.',
    '',
    '## Route Matrix',
    '',
    '| Module | Method | Route | Auth | Nearby Permission Checks | Security Notes | Source |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ];

  for (const row of rows) {
    lines.push(`| ${escapeCell(row.moduleName)} | ${row.method} | \`${escapeCell(row.route)}\` | ${row.auth} | ${escapeCell(row.permissions.join(', ') || '-')} | ${escapeCell(row.notes.join('; ') || '-')} | \`${escapeCell(row.source)}\` |`);
  }

  lines.push('');
  return `${lines.join('\n')}\n`;
}

const rows = walkApiFiles(modulesDir).flatMap(parseFile);
const generated = render(rows);

if (args.has('--write')) {
  fs.writeFileSync(outputPath, generated);
  console.log(`wrote ${path.relative(rootDir, outputPath)}`);
} else if (args.has('--check')) {
  const existing = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, 'utf8') : '';
  if (existing !== generated) {
    console.error(`${path.relative(rootDir, outputPath)} is out of date. Run npm run security:route-inventory:update.`);
    process.exit(1);
  }
  console.log(`${path.relative(rootDir, outputPath)} is up to date`);
} else {
  process.stdout.write(generated);
}
