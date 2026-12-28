# Managed site navigation

Visitors should see the new page immediately after choosing a menu item, then open a full-size work without downloading the whole collection first. Preserve existing publications, routes, editable content, gallery originals, CSP sandbox, noindex, access revocation and no-cache revalidation.

## Baseline and scope

Start at geesome-node dev 97a7c465. In Chrome, seven live Zeligen revision 5 IPNS transitions had median HTML response end 118 ms, CSS duration 500 ms, first contentful paint 632 ms and observed largest contentful paint 1340 ms. Each CSS request was HTTP/1.1 200, 118967 bytes before headers, no compression. Direct IPFS FCP was 652 ms. Art links 24 covers totaling 26.2 MB. Target FCP below 250 ms, LCP below 600 ms and Art previews below 2 MB. These are goals to measure, not promises. Compare identical inputs and network profiles.

## Delivery plan

One implementation session owns P1–P4 code, module documentation and automated tests. Coordinator owns this plan, independent HTTP/browser verification, the external test theme and PR delivery. Keep options off for current themes. No SPA, new service, migration, production mutation or vendor-specific theme code.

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

## Local verification

Chrome on loopback under a sandboxed IPNS-style prefix, 110 ms emulated latency and 2 MB/s download, compressed HTML. Each row gives medians in milliseconds for seven menu clicks after opening About at each width. LCP is the last candidate observed 200 ms after visible images completed. The external theme candidate also reserves image and CV hero geometry.

| Configuration | FCP 1440 | LCP 1440 | FCP 390 | LCP 390 |
| --- | ---: | ---: | ---: | ---: |
| Revision 5 | 304 | 1276 | 300 | 1272 |
| Gzip external CSS | 284 | 1256 | 284 | 1256 |
| Inline CSS only | 168 | 1124 | 168 | 1124 |
| Inline CSS and previews, adjusted theme | 168 | 372 | 164 | 368 |

The final run made no stylesheet requests and had maximum CLS below 0.001. Checked image dimensions on 12 routes at both widths, mobile and desktop menus, viewer originals, keyboard navigation, back and CV contact. The 24 Art previews total 406792 bytes. Checked 102 routes, 3991 internal links, style hashes and 793 byte-identical originals. The unmodified theme produced an identical output tree on both versions.

The trade-off is publish cost. A local render to disk before storage took 16.1 s with 477 MiB process peak RSS versus 2.35 s and 343 MiB on the baseline. The candidate contains 12.64 MB of HTML and 787 derivatives totaling 11.47 MB. The harness used local source media and stubbed the queue. It verified the feed mount option only. Actual storage, feed generation, gateway latency and live page timings require a deployment check.

Both TLS templates passed local nginx 1.27 checks with HTTP/2, gzip, Vary, validators and 304. Back up the installed proxy configuration and apply its relevant changes separately. After upgrade, back up the latest draft, verify the revision, update only the theme and publish once. On HTTP timeout inspect the queue and published revision before retrying. Check the original IPNS name, feed, page paths, full-size images, headers and the same seven transitions. Leave DNS unchanged.

For the gateway comparison a local HTTP server used the real content handlers, hook dispatcher and static site provider with instrumented storage and database doubles. Across the same 14 GET and HEAD requests, StaticSite lookup count fell from 26 to 14. The check included revalidation, a changed CID, missing files and revoked access. Both versions opened three streams. An isolated Kubo 0.42.0 returned CID and logical size 124544 for the generated Art HTML with default files stat. These checks measure request work, not an end-to-end production speedup.
