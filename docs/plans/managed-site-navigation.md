# Managed site navigation

Visitors should see the new page immediately after choosing a menu item, then open a full-size work without downloading the whole collection first. Preserve existing publications, routes, editable content, gallery originals, CSP sandbox, noindex, access revocation and no-cache revalidation.

## Baseline and scope

Start at geesome-node dev 97a7c465. In Chrome, seven live Zeligen revision 5 IPNS transitions had median HTML response end 118 ms, CSS duration 500 ms, first contentful paint 632 ms and observed largest contentful paint 1340 ms. Each CSS request was HTTP/1.1 200, 118967 bytes before headers, no compression. Direct IPFS FCP was 652 ms. Art links 24 covers totaling 26.2 MB. Target FCP below 250 ms, LCP below 600 ms and Art previews below 2 MB. These are goals to measure, not promises. Compare identical inputs and network profiles.

## Delivery plan

One implementation session owns P1–P4 code, module documentation and automated tests in /private/tmp/gee-navigation. Coordinator owns this plan, independent HTTP/browser verification, the external test theme and PR delivery. Keep options off for current themes. No SPA, new service, migration, production mutation or vendor-specific theme code.

1. P1. Opt in to bundling the validated stylesheet in HTML, including existing critical fonts. Use exact CSP hashes, no unsafe-inline. Preserve local URL resolution and hashes at each directory depth, protect against closing tags, cap output and preserve external CSS by default. Check home, nested aliases and gallery scripts.
2. P2. Reuse the image pipeline and existing bounded publication pass. Supply small responsive previews for covers and galleries (about 400 px) and larger inline images (800–1200 px) via srcset where useful. Avoid upscaling, preserve orientation, animated originals, transparency, aspect ratio, authorization and full-size viewer. Prioritize a likely above-fold image and defer the rest. Bound work and bytes, deduplicate variants, test nested paths and failure cases.
3. P3. Check shipped nginx templates for HTTP/2, gzip CSS, keepalive, direct and proxied access and cache safety. Provide tested compatible settings and a deployment check for existing installations. No shared long-lived cache for revocable URLs. Avoid changing unrelated proxy routes or live servers.
4. P4. Instrument name resolution, metadata, access, stat and stream startup without sensitive data. Compare direct CID and IPNS. Eliminate proven redundant lookups within a request where safe. Check Kubo stat options against actual usage. Keep access before file reads, 304, Range and HEAD. No speculative DHT bypass or cross-request cache.

Run targeted suites, compare TypeScript diagnostics to baseline, render all 102 routes from the real export, inspect actual requests, sizes and navigation at desktop and mobile widths, and verify gallery next, back, contacts and feed. Record local results separately from production checks after user merge, node upgrade and republication. Roll back via the old theme and backed-up nginx configuration.

## Review decisions for [issue 1780](https://github.com/galtproject/geesome-node/issues/1780)

- P1. Use normalized LF bytes and compute the hash on the final style text after resolving local assets per directory depth. Keep HTML attribute rewriting out of CSS, including strings. Respect both 32 MiB output budgets. Compare gzip alone against embedded output. One explicit opt-in theme file can enable P1 and P2 separately. No editor schema changes.
- P2. Start with one appropriate preview per role in src and original href. Retain the media/ID. prefix for aspect ratio selectors. Avoid multiple variants of every image. Only add srcset when useful and tested at nested depths. Measure pre-queue processing time, output bytes and peak memory because 793 originals and a prior HTTP 504 make render cost important.
- P3. Limit proxy changes to appropriate static responses. Test Vary, validators and TLS HTTP/2. Keep client connections distinct from upstream close behavior. Do not edit the live host.
- P4. Use local measurements or opt-in instrumentation. Preserve the existing DHT path given similar IPNS and CID timings. Prove any reduction in duplicate work with focused checks. Avoid global logging and per-request data retention.
