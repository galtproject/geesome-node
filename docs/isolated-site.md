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

Run `bash bash/test-sites.sh` with installed dependencies and Docker Compose supporting `!override`. A unique disposable project uses PostgreSQL with the repository models, offline Kubo, a synthetic web gateway and the optional sites listener on a random loopback port. It exercises publication changes, aliases, host isolation, gateway replacement, failures and deactivation. A brief 502 during gateway replacement is expected. Both scripts remove their containers on exit.

## Optional shared listener for published sites

Use a private operator-owned approvals file outside the checkout, web root and nginx mount. Review ownership of every domain, site, group and managed key against the intended database before enrollment. Up to 256 unique lowercase ASCII DNS names and distinct positive integer site IDs are allowed. The old host/key/routes/media manifest is rejected. Example `approvals.json`:

```json
[
  {"domain":"one.test","staticSiteId":1},
  {"domain":"two.test","staticSiteId":2}
]
```

Use the same Compose project and environment as the trusted running web, PostgreSQL and Kubo services. The web image must contain these scripts. Choose an empty dedicated directory with an absolute path, writable only by the operator. Persist this path and the project name for subsequent commands. The read-only mount replaces nginx's entire conf.d directory. A missing directory prevents startup and an empty one has no listener. Start only the optional listener:

```sh
export COMPOSE_PROJECT_NAME=myproject SITES_CONFIG_DIR=/private/path/sites-conf SITES_PORT=0
mkdir -m 700 "$SITES_CONFIG_DIR"
bash bash/docker-compose.sh --profile sites up -d --no-deps sites
bash bash/refresh-sites.sh /private/path/approvals.json --enroll
curl -i -H 'Host: one.test' "http://$(bash bash/docker-compose.sh --profile sites port sites 8080)/"
```

The wrapper runs `node bash/sites.mjs -` inside web with approvals on stdin. For a preview only, use `bash bash/docker-compose.sh exec -T web node bash/sites.mjs - < /private/path/approvals.json` or `node bash/sites.mjs approvals.json` inside that trusted environment. Never redirect stdout to the live include. The generator uses web's DATABASE_* settings and STORAGE_URL (default http://ipfs:5001). No DB or Kubo credentials enter nginx.

A single SQL read checks the local public unencrypted group, local group account owned by its creator, active static ID binding matching the published CID and stored composition with a directory content ID and feedPath=feed. Neither draft data nor SEO grants hosting. Kubo lists the immutable publication, including every directory with index.html and each alias, skipping the root feed and media trees. The same directory grammar and limits apply. Duplicate keys fail generation. Only fixed IPNS keys reach the gateway, which still enforces anonymous access on each request.

### Refresh and withdrawal

After checking all hosts, schedule the following from the same trusted environment, for example in the operator's crontab with Docker on PATH. Never schedule `--enroll`. That flag approves **all** current eligible identities, including any changed owners or keys.

```cron
*/5 * * * * cd /path/to/geesome-node && COMPOSE_PROJECT_NAME=myproject SITES_CONFIG_DIR=/private/path/sites-conf bash bash/refresh-sites.sh /private/path/approvals.json
```

* The first line of sites.conf stores fingerprints of the approved domain, site ID, key, site user, group and creator. A scheduled run can only retain those identities. A reused ID with a different key or owner cannot take over a domain. A new or previously removed identity requires a fresh review and enrollment. Keep the file intact. Stop the listener before switching databases or transferring ownership.
* Remove an entry and run refresh immediately to withdraw a domain. Missing sites, inactive or mismatched bindings and ineligible groups are skipped with a warning and withdrawn on successful refresh. An empty array withdraws all hosts without querying PostgreSQL or Kubo and leaves a 421 listener. IPNS content can change before redirects refresh. Probe after each change.
* Unchanged publication fingerprints and generator files skip Kubo and reload. A change rechecks all eligible trees. If the nginx body is unchanged only the fingerprint line changes. Otherwise the command tests the mounted candidate, replaces sites.conf atomically, tests the full config and signals reload. A failed full test or signal restores the previous file. A pending .reload forces a retry. Reload is asynchronous, so monitor nginx logs and check the served hosts.
* Invalid input, database errors or a failed directory walk can block the whole update, including other withdrawals. The previous config can remain active. Monitor stderr and exit status. For urgent revocation block the domain at the edge or stop the whole listener with `bash bash/docker-compose.sh --profile sites stop sites`. Resolve failures before restarting. Concurrent refreshes are excluded by the .refresh directory. After an interrupted run inspect the live file and clear a stale lock only after confirming the job has exited.

This HTTP listener is for loopback only. The edge must terminate TLS, validate the requested hostname against the TLS name and pass the original Host unchanged. nginx checks both authorities, selects a fixed key and uses Docker DNS to refresh web:2052 every five seconds. Gateway requests retain the standalone header filtering and fixed upstream Host. All sites use opaque sandboxing. Managed TTF and WOFF2 responses with matching font MIME types allow anonymous cross-origin reads so sandboxed pages can load fonts. There is no per-host trust setting. Stable origin requires the separate reviewed single-owner deployment above.
