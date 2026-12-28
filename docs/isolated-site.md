# Optional isolated delivery for one managed directory site

The standalone [nginx include](../bash/isolated-site.conf.example) is disabled by default. It requires a dedicated nginx listener and a clean, independent registrable domain with no other sites, apps, shared cookies, prior workers or secrets. Reserve that domain for this one owner and site for its lifetime. A subdomain of the shared gateway is unsuitable. Leave all shared gateway configuration and CSP unchanged.

Use only a fixed operator-approved IPNS key for an editor export with directory routes and the feed under /feed/. Check the published files, page meta CSP, viewer hash, access policy and key ownership at setup and on each change of publisher or generation code. The gateway's sandbox and no-cache markers identify compositions, including non-editor compositions. They cannot attest to the HTML body. Never offer this configuration as a self-service domain mapping or point the key at unreviewed content. If control of the key or domain changes, take the listener offline.

## Setup

1. Copy the example into the http context of a dedicated nginx instance. Replace SITE_HOST with one lowercase ASCII hostname without a port, and SITE_KEY with one literal alphanumeric managed account key. Keep the upstream on private loopback port 2052. The gateway must serve /ipns/KEY/ with anonymous access checks and validators. Never accept a key or upstream from the request.
2. The example listens on 8080 for local testing. Publish Docker test ports only on 127.0.0.1. Before exposing the site, replace the listener with `listen 443 ssl default_server;` and configure ssl_certificate and ssl_certificate_key for that domain. Do not expose the HTTP test port or gateway. Avoid inherited rewrites, caching, header overrides and alternate virtual hosts. Validate with `nginx -t` before reload.
3. Test the exact deployment with the actual export. Visit CV → Contact → CV on desktop and mobile, open and close the original in the gallery, check links including mailto, images, fonts, CSS, nested aliases and the feed. Check network response headers on cold and repeat visits, including noindex when configured. Test access revocation with a disposable site. No external deployment is part of the test below.

## Optional migration profile

For one reviewed export, generate a **replacement** for the example before setup step 1. Keep the input and the generated include in a private directory outside the checkout and web root. The command writes to stdout only. It never installs or reloads nginx.

```sh
umask 077
node bash/isolated-site.mjs "$private/theme/routes.json" > "$private/candidate.conf"
```

Use a fresh candidate filename. Only after a successful exit, substitute the two placeholders as in setup, review the diff, test on the dedicated instance and run `nginx -t`. Never overwrite a running include with redirected stdout. Enable only by explicitly installing that reviewed candidate in place of the example. Roll back by restoring the previous tested include and revalidating before reload.

* Supply a routes object with a root key and up to 1024 keys total. Only keys are used. Non-root paths omit the trailing slash and must fit the example's directory grammar. File paths and reserved namespaces are excluded.
* The old second argument `media.json` is rejected. Historical /img/ and /images/ addresses have no redirects. Normal /media/ requests still go to the gateway.
* The JSON file is limited to 4 MiB. Paths are root-relative ASCII up to 512 characters, without queries or fragments. Use literal spaces and parentheses or %20, %28 and %29. Matching is case-sensitive on the raw request path. Only listed GET and HEAD paths redirect with 308 after host checks. Directory redirects append a slash without changing escaping and retain nonempty query strings in Location. The proxy drops queries. The map is public routing information and can remain active after revocation. Access to the destination always depends on the gateway.
* The generated profile also proxies /robots.txt, /sitemap.xml and /favicon.ico as restricted resources. Flat /seo-1.jpg and similar files already match the example's image rule. Review discovery files and indexing headers independently before installation. Regenerate and retest after changing routes.

## Scope and rollback

Only GET and HEAD are accepted. Use trailing slashes for directories. Raw traversal, arbitrary escapes, gateway and API paths are rejected. The request query and credentials are discarded. The proxy has no shared cache. It forwards validators and ranges to the gateway and preserves ETag, range headers, status and X-Robots-Tag. The browser revalidates private responses on reuse. The default profile returns an empty 204 for the favicon.

Only marked 200 HTML at a page path receives same-origin sandbox privileges. The header pins the built-in viewer script and blocks workers, frames, connections, media, objects, forms and base changes. The editor meta CSP still enforces the final per-alias style hash or local stylesheet. The feed remains opaque and static with styles available and scripts disabled. Dynamic feed features requiring client.js are outside this profile. SVG, partial responses, errors, unexpected MIME and missing markers retain a restrictive sandbox. Unexpected bodies may still be returned with the upstream status. The proxy restricts their execution.

A marked document 304 with HTML or absent Content-Type omits the replacement CSP so the browser retains the cached representation's policy. An unexpected policy or type forces the restrictive sandbox. Never reuse validators across policy changes. When tightening policy, force a fresh 200 by temporarily suppressing If-None-Match and changing the representation or validator. Check a previously warmed browser. For immediate rollback stop the dedicated listener and remove the include. Keep the independent origin reserved. The normal sandboxed gateway and original files remain available.

## Disposable local verification

Run `bash bash/test-isolated-site.sh` with Docker and Node. The script runs nginx and a synthetic gateway in a shared network namespace with only a random loopback port exposed. It checks the fixed path, wrong hosts, credentials, methods, 304 with and without MIME, changed policies, access denial, ranges, HEAD, viewer hash, feed and traversal. It tests both the default and generated profiles. Set SITE_ROUTES to a local routes.json file for an additional generated profile run. Set SITE_CHROME=1 with Playwright and Google Chrome installed for repeat navigation, script blocking and feed stylesheet checks at 390 and 1280 pixels. These fixtures complement independent checks against a real publication.

Run `bash bash/test-sites.sh` with Node 22, installed dependencies and Docker Desktop with Compose supporting `!override`. The unique test project runs PostgreSQL with the repository models, offline Kubo and sites nginx. A TCP bridge to host.docker.internal lets the loopback Node process use local dependencies. It runs the API, content, storage and static site handlers with fixture records and no extra file metadata. Checks cover two hosts, changing publication and ownership, revocation, failures, anonymous reads, redirect encoding, viewer policy and validation before 304. With `SITES_EXPORT=/absolute/path/to/published-root bash bash/test-sites.sh`, the script instead copies a trusted local tree with index.html to disposable storage, verifies the home page and prints the loopback URL. Use Host isolated.test or second.test and keep stdin open. Press Enter to clean up. Only use public export files, including in this offline test.

## Optional shared listener for published sites

Review domain control, site ID, site owner, group creator, managed key and the published directory before binding. Use a separate hostname for each reviewed publication. Keep the listener on loopback. The edge must validate TLS and the requested hostname together and pass Host unchanged. Reject untrusted authorities there. All bindings start with opaque sandboxing, including new bindings after revocation.

Use the same Compose project, image and environment as the intended web service. Start web with the static site generator enabled so normal model sync creates siteDomains. The local operator command uses web's DATABASE_* settings. It accepts a lowercase ASCII DNS hostname and a positive site ID. Each domain, site and key must be unique. Check the printed identity and revoke immediately on discrepancies. Listing returns pins, including entries that are currently ineligible.

```sh
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts bind one.test 1
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts list
export SITES_PORT=0
bash bash/docker-compose.sh --profile sites up -d --no-deps sites
bash bash/docker-compose.sh --profile sites exec -T sites nginx -t
curl -i -H 'Host: one.test' "http://$(bash bash/docker-compose.sh --profile sites port sites 8080)/"
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts revoke one.test
```

Every allowed GET or HEAD costs one indexed domain and publication query, plus normal storage authorization, metadata and Kubo reads. A bare directory candidate needs an index.html stat before nginx returns a local 308 with the original escaping and query. No tree walk, IPNS lookup, cross-request authorization cache or nginx reload is needed. Committed changes affect subsequent lookups. Already admitted transfers can finish. Revoke before ownership transfers, database restores or key changes and review again before rebinding. A temporary mismatch blocks delivery while it lasts. A restored matching identity can serve again unless revoked.

The domain pins the site ID, site user, group, creator and local key. Only an active matching CID on a local public, unencrypted, undeleted group with its creator's account and a published feed composition is eligible. Draft and SEO edits grant no access. Missing or ineligible hosts return 421 on valid paths, forbidden paths return 404, and dependency failures can cause 5xx. Docker DNS refreshes web every five seconds, so recreation can briefly interrupt service.

The proxy sends the validated hostname and original escaped path to fixed upstream web:2052. It drops the query, credentials, forwarding headers and any client-supplied site kind. The anonymous backend path `/_sites/DOMAIN/` ignores authority headers and checks the publication independently. No operator endpoint exists.

[editorRoutes.ts](../app/modules/staticSiteGenerator/editorRoutes.ts) classifies the path once. The same page rules apply to generated aliases and domain reads. Existing pages such as `/images/gallery`, `/v1/help` and `/img` can resolve inside the approved CID. These paths never dispatch to an API or another gateway. The roots `api`, `ipfs`, `ipns`, `feed` and `media` are reserved for page generation. Only supported feed and media paths, root assets and discovery files are exposed alongside pages. Old image URLs such as `/images/1.png` remain unavailable. Page escapes are limited to spaces and parentheses.

Update web and sites together. The backend sets `X-Geesome-Site-Kind` on authorized reads. nginx hides it and upstream Location. Only a directory marker with status 418 triggers a local redirect. The shared listener checks kind, status and MIME before applying the viewer hash, script-free feed policy or anonymous font access. A validated document 304 retains the cached CSP. Missing or unknown markers and unexpected responses get the restrictive sandbox. The default is private revalidation.

### Independent origin for managed pages

Upgrade web and sites together with the edge closed. Normal startup runs model sync and `npm run migrate-all-database`. The static site generator migration adds `siteDomains.independentOrigin` with default false to existing tables. Model sync alone only handles fresh tables. Verify the pins and flag with `list` before opening traffic.

Leave shared hosts and sibling subdomains of services in the default mode. Before enabling, verify current domain control, exclusive ownership of the entire registrable domain and site, and that no privileged app, shared cookie, previous browser storage or service worker can affect it. Check aliases and redirects. Require HTTPS with matching SNI and Host at the outer edge, no credentials or internal endpoints and no alternative upstream on that origin. Review the published editor files, meta CSP, viewer and publisher as for the standalone profile. DNS, SEO fields and a valid binding cannot establish independence.

For an existing reviewed binding, compare the listed site ID, user, group, creator and key with the expected identity. Substitute the reviewed hostname and expected numeric site ID below. The operator performs the external checks. Enabling locks and rechecks the current eligible publication and pin in one transaction.

```sh
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts enable-origin one.test 1
```

Only an authorized managed page marked `independent-page` with 200 and HTML MIME at the sites listener gains `allow-same-origin`. The pinned viewer and all other sandbox restrictions remain. The feed, assets and direct backend keep their existing browser isolation policies. Test GET and HEAD with the previous page ETag after each switch, even on an unchanged CID. Expect 200 with a new ETag and CSP, then 304 with the new validator. Check a warmed browser and purge intermediary caches. Feed and asset ETags stay unchanged.

The sites listener sends `Cache-Control: private, max-age=3600` only for full 200 raster responses and matching 304 revalidations marked `independent-image`. **Allow one hour for previously fetched images to expire after removal, revocation or rollback.** Do not enable this mode when immediate revocation is required. Shared sites, standalone nginx, documents, feed, owner output, theme assets, numeric media URLs, errors and partial responses keep revalidating. Queries cannot opt in.

Republish through the editor with directory routes to generate `media/ID.SHA256.ext` and `media/ID.EDGE.SHA256.webp`. Each lowercase hex digest covers the exact original or encoded preview bytes. Update standalone includes before serving a new export. Existing trees keep their original paths. The current composition must match the published editor directory for this site and user. A directory upload with similar names is insufficient. Never manually assign a draft directory ID to an uploaded tree.

Check a generated image with GET and HEAD. Compare its Content-Digest against the file, check that a byte range returns 206 without a digest or freshness lifetime, and repeat after disabling independent mode. Expect `private, no-cache` on new requests in shared mode. A legacy preview without its own verified digest omits Content-Digest.

To return to shared mode, disable before downgrading either service. This works even if the publication is unavailable and requires the expected site ID.

```sh
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts disable-origin one.test 1
```

On loss of control, block traffic and revoke immediately. Browser state can survive withdrawal. Reserve the origin and never reassign it to another tenant.

### Migration and rollback

Stop the old sites listener and remove its refresh cron before upgrading. Keep the old approvals outside the web root for review. Remove SITES_CONFIG_DIR from the environment. The new read-only policy in bash/sites-nginx replaces the generated configuration. Start with an empty registry, explicitly approve each reviewed identity and recreate the optional service. Old fingerprints, keys, route files and generated includes are never imported.

For immediate withdrawal block the domain at the edge and revoke its row. To disable the listener run `bash bash/docker-compose.sh --profile sites stop sites`. Revoke all pins to also disable direct backend reads. If rolling back the image, leave sites stopped until ownership and the older configuration have been rechecked. The default stack and standalone profile need no sites configuration.
