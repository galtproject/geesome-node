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

Review domain control, site ID, site owner, group creator, managed key and the published directory before binding. Use a separate hostname for each reviewed publication. Keep the listener on loopback. The edge must validate TLS and the requested hostname together and pass Host unchanged. Reject untrusted authorities there. Plain `bind` always starts with opaque sandboxing, including after revocation. Only use `--managed` after the dedicated hostname review below.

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

[editorRoutes.ts](../app/modules/staticSiteGenerator/editorRoutes.ts) classifies managed paths. The same page rules apply to generated aliases and domain reads. Existing pages such as `/images/gallery`, `/v1/help` and `/img` can resolve inside the approved CID. These paths never dispatch to an API or another gateway. The roots `api`, `ipfs`, `ipns`, `feed` and `media` are reserved for page generation. Only supported feed and media paths, root assets and discovery files are exposed alongside pages. Old image URLs such as `/images/1.png` remain unavailable. Page escapes are limited to spaces and parentheses.

Update web and sites together. The backend sets `X-Geesome-Site-Kind` on authorized reads. nginx hides it and upstream Location. Only a directory marker with status 418 triggers a local redirect. The shared listener checks kind, status and MIME before applying the viewer hash, script-free feed policy or anonymous font access. A validated document 304 retains the cached CSP. Missing or unknown markers and unexpected responses get the restrictive sandbox. The default is private revalidation.

### Managed delivery for editor publications

Keep the edge closed during upgrade. After merge and deployment, verify that normal startup ran model sync and `npm run migrate-all-database`. Migration `20261228020000-managed-origin.cjs` adds `siteDomains.managedOrigin` with default false. Existing shared, independent and owner approvals stay unchanged. Model sync alone only handles fresh tables.

**Review before opting in.** Verify control of DNS and HTTPS, matching SNI and Host, exclusive use by this site, a trusted publisher and no previous untrusted tenant, leftover service worker or sensitive browser storage. Check all paths, aliases and redirects for privileged endpoints or other upstreams. Sibling hosts have separate origins but may be same-site. Check parent-domain cookies, credential scope and sibling trust. Keep shared mode if any check is uncertain or one hour of private image caching is unacceptable. Never grant independent owner privileges on the strength of this review.

For a **new** reviewed binding only, substitute the verified host and site ID.

```sh
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts bind one.test 1 --managed
```

The flag permits automatic delivery on subsequent editor publications. Each read checks the pinned identity and current CID, a positive composition directory matching the editor record for that site and user, `feedPath` equal to `feed` and absence of `latestPosts`. A valid binding with an editor mismatch serves opaque pages and revalidates images. A broken publication or pin fails the normal eligibility check. The managed flag alone can never authorize custom scripts or `approve-owner`.

#### Switching an existing Zeligen binding

Rehearse on the local HTTPS copy first. Use the actual deployment only after the upgrade, hostname review and explicit go-ahead. Replace both sample values below with the independently verified Zeligen identity. Record the current page ETag, CSP, published CID and a versioned portrait URL before switching.

```sh
sites_cli() {
    bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts "$@"
}
host=zeligen.test
site_id=1
sites_cli list
```

Compare the domain, site ID, user, group, creator and key with the reviewed publication. Confirm from publication history that the current directory came from this publisher’s editor for this site and matches the published composition. Stop if the source is unknown, imported or manually reassigned. Proceed only for a shared row with both flags false and a null owner CID. Stop on discrepancies or a previous independent approval. Keep the existing binding.

```sh
sites_cli manage-origin "$host" "$site_id"
sites_cli list
```

Confirm only `managedOrigin` is true and the pins are unchanged. No republish or nginx reload is needed for an eligible export. Check the headers below with the previous ETag, verify unchanged HTML bytes and compare About → Blog → About and CV → Contact → CV on desktop and mobile with browser caching enabled. Check the viewer, links and fonts. Expect no second transfer of fresh hashed images. Confirm the feed stays script-free, the direct gateway stays sandboxed and a shared sibling still revalidates.

For rollback or forced shared mode, run the following even if the publication is unavailable.

```sh
sites_cli disable-origin "$host" "$site_id"
sites_cli list
```

Verify both flags are false and the owner CID is null. Repeat the checks using the managed ETag and expect a fresh opaque page and private image revalidation. Allow up to one hour for cached images. Block traffic and revoke on loss of control. Switching between managed and independent modes requires an explicit disable and a fresh review.

#### Downgrading the deployment

1. Close the edge. Use **only the new CLI** for these checks and changes. The old CLI cannot see or clear `managedOrigin`.
2. Save a `list` snapshot, run `disable-origin` for every managed binding and compare a second snapshot against the first. Verify all managed flags are false, affected approvals are empty and unrelated pins and independent approvals are unchanged.
3. Switch back to the previous code and roll back the managed migration using its retained down script. Keep the edge closed until you have verified the pins and shared policy again.

### Independent origin for managed pages

Upgrade web and sites together with the edge closed. Normal startup runs model sync and `npm run migrate-all-database`. The static site generator migration adds `siteDomains.independentOrigin` with default false to existing tables. Model sync alone only handles fresh tables. Verify the pins and flag with `list` before opening traffic.

Leave shared hosts and sibling subdomains of services in the default mode. Before enabling, verify current domain control, exclusive ownership of the entire registrable domain and site, and that no privileged app, shared cookie, previous browser storage or service worker can affect it. Check aliases and redirects. Require HTTPS with matching SNI and Host at the outer edge, no credentials or internal endpoints and no alternative upstream on that origin. Review the published editor files, meta CSP, viewer and publisher as for the standalone profile. DNS, SEO fields and a valid binding cannot establish independence.

For an existing reviewed binding, compare the listed site ID, user, group, creator and key with the expected identity. Substitute the reviewed hostname and expected numeric site ID below. The operator performs the external checks. Enabling locks and rechecks the current eligible publication and pin in one transaction.

```sh
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts enable-origin one.test 1
```

### Checking delivery in either mode

Only an authorized page marked `independent-page` with 200 and HTML MIME at the sites listener gains `allow-same-origin`. The pinned viewer and all other sandbox restrictions remain. The feed, assets and direct backend keep their existing browser isolation policies. Test GET and HEAD with the previous page ETag after each switch, even on an unchanged CID. Expect 200 with a new ETag and CSP, then 304 with the new validator. Check a warmed browser and purge intermediary caches. Feed and asset ETags stay unchanged.

The sites listener sends `Cache-Control: private, max-age=3600` only for full 200 raster responses and matching 304 revalidations marked `independent-image`. **Allow one hour for previously fetched images to expire after removal, revocation or rollback.** Do not enable this mode when immediate revocation is required. Shared sites, standalone nginx, documents, feed, theme assets, numeric media URLs, errors and partial responses keep revalidating. Owner resources use no-store. Queries cannot opt in.

Republish through the editor with directory routes to generate `media/ID.SHA256.ext` and `media/ID.EDGE.SHA256.webp`. Each lowercase hex digest covers the exact original or encoded preview bytes. Update standalone includes before serving a new export. Existing trees keep their original paths. The current composition must match the published editor directory for this site and user. A directory upload with similar names is insufficient. Never manually assign a draft directory ID to an uploaded tree.

Check a generated image with GET and HEAD. Compare its Content-Digest against the file, check that a byte range returns 206 without a digest or freshness lifetime, and repeat after disabling either mode. Expect `private, no-cache` on new requests in shared mode. A legacy preview without its own verified digest omits Content-Digest.

To return to shared mode, disable before downgrading either service. This works even if the publication is unavailable and requires the expected site ID.

```sh
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts disable-origin one.test 1
```

On loss of control, block traffic and revoke immediately. Browser state can survive withdrawal. Reserve the origin and never reassign it to another tenant.

### Approving an owner-authored directory

Use a dedicated site owned by the public group's creator, with exclusive control of its independent origin as above. Keep the editor and its preview separate. Use the existing directory import and group composition workflow. The migration adds nullable `siteDomains.approvedOwnerCid`. New and upgraded rows start without approval.

1. Prepare just the reviewed public output in a fresh directory. Include a root `index.html` up to 1 MiB. Use plain HTML, CSS and JavaScript with relative links. Nested directories can have their own `index.html`. Use lowercase extensions `html css js png jpg jpeg gif webp avif ico woff2 ttf`. Start names with an ASCII letter or digit and use letters, digits, underscores and hyphens, plus dots in filenames. See [the path rules](../app/modules/staticSiteGenerator/ownerSite.ts) for exact lengths and reserved roots. Leave `feed` absent. Allow up to four directory levels, 4,096 entries including directories, 8 MiB per file and 128 MiB total outside the generated feed.
2. Keep the staging tree read-only and inaccessible to other writers through import. Inspect all bytes, including scripts, embeds and external requests. Exclude credentials, private data, hidden files, control files, hard links, symlinks, devices and sockets **before** import. Check the real directory and its parents for links. For example, on a trusted local snapshot the following command must succeed with no output. Storage may follow links or omit hidden files before approval can inspect them. Never pass an untrusted server path, working checkout or unreviewed archive to the importer. IPFS bytes can remain public after withdrawal.

   ```sh
   find -P "$STAGE" \( -name '.*' -o ! \( -type d -o -type f \) -o \( -type f -links +1 \) \) -print
   ```

3. With the owner's authenticated session on the trusted node, POST `{"path":"/reviewed/read-only/site"}` to `/v1/user/save-directory` using the absolute path visible inside web. Use the returned directory Content ID in a POST to `/v1/render/static-site-generator/run`, for example `{"entityType":"group","entityId":"11","options":{"composition":{"directoryContentId":9,"feedPath":"feed"}}}`. Omit `latestPosts` to keep the owner files unchanged. Poll `POST /v1/user/get-operation-queue/:operationId` with the returned queue ID. On success check the site ID, key and final `storageId` via `POST /v1/render/static-site-generator/get-info` with the same entity type and ID. Review the final immutable tree and record its CID.
4. Bind and enable the independent origin as above after the domain checks. Use the **composed** CID, including the generated feed, for approval. The command uses web's trusted Kubo `STORAGE_URL`, compares the source and published links, checks the owner tree and rechecks the publication under lock. It never evaluates scripts. This checks structure and ownership, so the operator still needs to review what the code does.

```sh
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts approve-owner one.test 1 "$CID"
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts list
curl -si https://one.test/
curl -sI https://one.test/assets/app.js
curl -sI https://one.test/feed/
```

Only approved 200 HTML pages receive `worker-src 'none'; frame-ancestors 'none'` at the sites listener. Owner meta policies still apply. Owner resources use `private, no-store` to avoid reusing custom styles after withdrawal. Expect `text/html`, `text/javascript` and `text/css` for the corresponding files. Verify a warmed tab runs the reviewed code, the feed retains `script-src 'none'` and direct gateway reads remain sandboxed. Repeat the GET and HEAD validator checks above on approval and withdrawal. Run `SITES_BROWSER=chrome bash bash/test-sites.sh` locally for a synthetic browser check with installed Chrome.

```sh
bash bash/docker-compose.sh exec -T web node --import tsx bash/sites.ts withdraw-owner one.test 1
```

Withdrawal leaves the independent managed policy enabled. Check that the viewer hash returns and custom script paths fail. Disabling the origin also clears approval. Changing any published bytes, including a feed update, changes the CID and requires fresh approval for that CID. Restoring an approved CID under the same pins can restore its policy, so withdraw before replacing it. Close the edge and revoke for immediate shutdown. Existing tabs, browser state and stored bytes can outlive a policy change.

### Migration and rollback

Stop the old sites listener and remove its refresh cron before upgrading. Keep the old approvals outside the web root for review. Remove SITES_CONFIG_DIR from the environment. The new read-only policy in bash/sites-nginx replaces the generated configuration. Start with an empty registry, explicitly approve each reviewed identity and recreate the optional service. Old fingerprints, keys, route files and generated includes are never imported.

For immediate withdrawal block the domain at the edge and revoke its row. To disable the listener run `bash bash/docker-compose.sh --profile sites stop sites`. Revoke all pins to also disable direct backend reads. If rolling back the image, leave sites stopped until ownership and the older configuration have been rechecked. The default stack and standalone profile need no sites configuration.
