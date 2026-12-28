# Optional isolated delivery for one managed directory site

The standalone [nginx include](../bash/isolated-site.conf.example) is disabled by default. It requires a dedicated nginx listener and a clean, independent registrable domain with no other sites, apps, shared cookies, prior workers or secrets. Reserve that domain for this one owner and site for its lifetime. A subdomain of the shared gateway is unsuitable. Leave all shared gateway configuration and CSP unchanged.

Use only a fixed operator-approved IPNS key for an editor export with directory routes and the feed under /feed/. Check the published files, page meta CSP, viewer hash, access policy and key ownership at setup and on each change of publisher or generation code. The gateway's sandbox and no-cache markers identify compositions, including non-editor compositions. They cannot attest to the HTML body. Never offer this configuration as a self-service domain mapping or point the key at unreviewed content. If control of the key or domain changes, take the listener offline.

## Setup

1. Copy the example into the http context of a dedicated nginx instance. Replace SITE_HOST with one lowercase ASCII hostname without a port, and SITE_KEY with one literal alphanumeric managed account key. Keep the upstream on private loopback port 2052. The gateway must serve /ipns/KEY/ with anonymous access checks and validators. Never accept a key or upstream from the request.
2. The example listens on 8080 for local testing. Publish Docker test ports only on 127.0.0.1. Before exposing the site, replace the listener with `listen 443 ssl default_server;` and configure ssl_certificate and ssl_certificate_key for that domain. Do not expose the HTTP test port or gateway. Avoid inherited rewrites, caching, header overrides and alternate virtual hosts. Validate with `nginx -t` before reload.
3. Test the exact deployment with the actual export. Visit CV → Contact → CV on desktop and mobile, open and close the original in the gallery, check links including mailto, images, fonts, CSS, nested aliases and the feed. Check network response headers on cold and repeat visits, including noindex when configured. Test access revocation with a disposable site. No external deployment is part of the test below.

## Optional migration profile

For one reviewed export, generate a **replacement** for the example before setup step 1. Keep both inputs and the generated include in a private directory outside the checkout and web root. The command writes to stdout only. It never installs or reloads nginx.

```sh
umask 077
node bash/isolated-site.mjs "$private/theme/routes.json" "$private/media.json" > "$private/candidate.conf"
```

Use a fresh candidate filename. Only after a successful exit, substitute the two placeholders as in setup, review the diff, test on the dedicated instance and run `nginx -t`. Never overwrite a running include with redirected stdout. Enable only by explicitly installing that reviewed candidate in place of the example. Roll back by restoring the previous tested include and revalidating before reload.

* Supply a routes object with a root key and up to 1024 keys total. Only keys are used. Non-root paths omit the trailing slash and must fit the example's directory grammar. File paths and reserved namespaces are excluded.
* Supply up to 4096 image pairs, for example `[["/images//A B.JPG","/media/12.jpeg"],["/images/social.jpg","/seo-1.jpg"],["/img/logo.svg","/logo.png"]]`. Use `[]` for none. Each file is limited to 4 MiB. Paths are root-relative ASCII up to 512 characters, without queries or fragments. Use literal spaces and parentheses or %20, %28 and %29. Image paths begin with /images/, /images// or /img/ and end in a supported image extension. Destinations must be existing managed media images, numbered SEO JPGs or flat lowercase PNGs. Verify destination availability separately. Conflicting destinations fail generation.
* Matching is case-sensitive on the raw request path. Only listed GET and HEAD paths redirect with 308 after host checks. Directory redirects append a slash without changing escaping. Image redirects use fixed local destinations. Both retain nonempty query strings in Location. The proxy still drops queries. The map is public routing information and remains active after revocation. Access to the destination always depends on the gateway.
* The generated profile also proxies /robots.txt, /sitemap.xml and /favicon.ico as restricted resources. Flat /seo-1.jpg and similar files already match the example's image rule. Review discovery files and indexing headers independently before installation. Regenerate and retest after changing routes or media.

## Scope and rollback

Only GET and HEAD are accepted. Use trailing slashes for directories. Raw traversal, arbitrary escapes, gateway and API paths are rejected. The request query and credentials are discarded. The proxy has no shared cache. It forwards validators and ranges to the gateway and preserves ETag, range headers, status and X-Robots-Tag. The browser revalidates private responses on reuse. The default profile returns an empty 204 for the favicon.

Only marked 200 HTML at a page path receives same-origin sandbox privileges. The header pins the built-in viewer script and blocks workers, frames, connections, media, objects, forms and base changes. The editor meta CSP still enforces the final per-alias style hash or local stylesheet. The feed remains opaque and static with styles available and scripts disabled. Dynamic feed features requiring client.js are outside this profile. SVG, partial responses, errors, unexpected MIME and missing markers retain a restrictive sandbox. Unexpected bodies may still be returned with the upstream status. The proxy restricts their execution.

A marked document 304 with HTML or absent Content-Type omits the replacement CSP so the browser retains the cached representation's policy. An unexpected policy or type forces the restrictive sandbox. Never reuse validators across policy changes. When tightening policy, force a fresh 200 by temporarily suppressing If-None-Match and changing the representation or validator. Check a previously warmed browser. For immediate rollback stop the dedicated listener and remove the include. Keep the independent origin reserved. The normal sandboxed gateway and original files remain available.

## Disposable local verification

Run `bash bash/test-isolated-site.sh` with Docker and Node. The script runs nginx and a synthetic gateway in a shared network namespace with only a random loopback port exposed. It checks the fixed path, wrong hosts, credentials, methods, 304 with and without MIME, changed policies, access denial, ranges, HEAD, viewer hash, feed and traversal. It tests both the default and generated profiles. Set SITE_ROUTES to a local routes.json file and optionally SITE_MEDIA to the private image pairs file for an additional generated profile run. Set SITE_CHROME=1 with Playwright and Google Chrome installed for repeat navigation, script blocking and feed stylesheet checks at 390 and 1280 pixels. These fixtures complement independent checks against a real publication.
