# Static Site Generator Module

## Purpose

The `staticSiteGenerator` module renders GeeSome groups and content lists into static site output and stores the generated result through the storage/content stack.

## Owns

- Static-site records, render options, generated output storage IDs, and optional static ID binding.
- Render-queue entry points such as `addRenderToQueueAndProcess` and `runRenderAndWaitForFinish`.
- A single-module queue processor that uses `asyncOperation` queue rows and progress records.
- Group and content-list render flows, including sanitized text/HTML output and bundled frontend assets.
- Render option normalization: site names are validated, custom CSS is size-capped, and header/footer HTML is sanitized before generation.
- Storage ID allow checks for generated site responses.
- Search indexing policy for generated sites: `allowSearchIndexing` must be explicitly set to boolean `true`; otherwise generated HTML and gateway responses are marked `noindex, nofollow`.

## Independent hosting registry

This first stage reserves names and authorizes future publication operations.
It adds no HTTP routes, upload storage, activation, rollback command or serving.
See the [pilot decisions](../specs/decisions.json), [proposal and API schemas](../../../../docs/plans/universal-static-hosting.md)
and [registry upgrade](../../../../planning/plans/single-domain-registry.json).

### Installation and upgrade

1. Keep `GEESOME_HOSTING_REGISTRY` unset. Back up PostgreSQL. Pause domain
   changes, grant consumers and all hosting writes on every version. Save
   the final consistent backup after stopping writers. Inventory legacy
   pins, registrations, suspended and revoked sites, grant versions and
   reserved zones. Keep credentials and verifiers out of logs.
   Use the normal `npm run database:sync-models`, `npm run migrate-all-database`
   and `npm run database:migration-integrity` sequence. A model sync alone
   cannot enable the registry. Stop on any conflict or missing guard.
2. The migration extends `siteDomains` in place. Schedule downtime for
   the table lock. The first registry migration still runs on a fresh
   database. The follow-up validates the old mirror against the original
   rows, moves reservations and proofs, reconnects grants and drops the
   mirror in one transaction. A mismatch or overlapping claim aborts the
   transaction. Resolve conflicts offline before retrying. Existing rows
   retain all pins and flags. A null `site`
   UUID means a legacy publication. A non-null UUID reserves a zone and
   excludes all group publication fields. Proof and grant data live in
   `hostingSites` and `hostingGrants` keyed by UUID. Neither stores a domain.
   The foreign key prevents an old delete by hostname from releasing a
   reservation, including after revocation. A single trigger serializes
   inserts and renames by the last two labels at read committed isolation.
   The zone check after the wait allows unrelated names and legacy siblings.
3. Audit the lockfile's public suffix data before enabling or updating it.
   Recheck existing zones and reserved names on any change. Restrict DDL,
   trigger changes and TRUNCATE to trusted maintenance. Grant legacy operators
   SELECT and DELETE on `siteDomains`, INSERT on legacy columns only and UPDATE
   only on approval fields. Give them no rights on proofs or grants. Old
   versions of list can show all domains and UUIDs. Use the updated CLI for
   legacy-only output. Revoke earlier broad grants. Verify the upgraded
   pins, registration states, epochs and grant versions before resuming.
   Test bind and revoke with the intended role. The old reader requires a matching group publication, so it
   cannot serve a reservation.
4. To disable, stop enrollment and grant consumers, remove the flag from
   every process and revoke affected grants. Disabling alone does not destroy
   reservations or invalidate credentials on a later restart. Preserve the
   database, including tombstones. Never start the old registry or its model
   sync after consolidation. Its table has been retired. The migration
   refuses automatic downgrade. Before reopening writes only, restore the
   stopped-writer backup with matching binaries and verify parity. Once
   writes resume, keep hosting disabled and repair forward. An older
   snapshot could undo a revocation or release a reserved name.

### Local administrator commands

Use a restricted local shell. Point `DATABASE_HOST`, `DATABASE_PORT` and
`DATABASE_NAME` at the service database. Supply dedicated administrator
credentials in `DATABASE_USER` and `DATABASE_PASSWORD`. Never reuse the web
service credentials. The role needs registry and grant DML, user row locks
and permission to lock siteDomains in ROW EXCLUSIVE mode. Database access
is the administrator boundary. Never expose this CLI as a remote command. Use the
following synthetic arguments only in a disposable environment. Only an
administrator sets `GEESOME_HOSTING_REGISTRY=1`, a comma-separated
`GEESOME_HOSTING_RESERVED_ZONES` list (include the operator's own domains)
and `GEESOME_HOSTING_DNS_SERVER` to a trusted resolver IP. The flag enables
registry operations only. No public traffic is authorized.

| Command after `npm run --silent hosting --` | Result |
| --- | --- |
| `request www.alpha.test 1` | Reserve the entire fresh zone for local user 1. Return site UUID, TXT name and random value once. Pending proof expires after 15 minutes. A new request may reclaim an expired, never verified reservation. |
| `verify SITE VALID_UNTIL --fresh-history --cloudflare-tls --closed-origin` | Check exactly one TXT answer against the stored digest and consume the challenge once. Set the verified control expiry. |
| `status SITE` | Show state, epoch and expiry without credentials. |
| `grant SITE 1 publisher read,stage EXPIRES` | Issue one verifier-backed grant per site and publisher. The expiry cannot exceed the verified control expiry. |
| `rotate SITE 1 publisher read,stage EXPIRES` | Replace that publisher's grant atomically. The old token stops working immediately. |
| `revoke-grant SITE publisher` | Stop that publisher without revoking the site. |
| `suspend SITE` | Invalidate all grants and pending proofs for a verified site. |
| `renew SITE` | Suspend, fence old grants and return a fresh challenge. Verify again before reissuing grants. |
| `revoke SITE` | Permanently reserve the name and zone against reuse. |

Use absolute UTC timestamps for VALID_UNTIL and EXPIRES. Set the first no
later than the next ownership review or domain expiry. Remove the TXT record
after verification. DNS failure, extra answers or late proof never grant
authority. The CLI flags attest to **separate manual checks**. Examine prior
use, sensitive routes, cookies and workers across the entire zone. Verify
Cloudflare TLS, exact SNI and Host, blocked direct ingress and the shared
listener without any per-site Docker changes. Reject ambiguous history.
Monitor ownership outside the publication path. On transfer, loss of control
or policy change suspend immediately. Expired control denies authorization
even if the stored state still says verified. Never transfer an existing
binding to another owner. Status, suspension and revocation work when disabled.

### Publication boundary

Only the local administrator manages registrations, grants and incidents.
The publisher gets at most `read` for state and own receipts, `stage` for
reserve/upload/cancel and `activate` for a verified switch. No user login,
general uploads, arbitrary pinning, rollback, domain or configuration rights.
A scope does not create an endpoint. Only the authorization primitive exists
in this stage. Future workers must authorize again at each durable transition
under the site lock with the original version and epoch. Never hold the
transaction across network I/O.

Read the secret once from protected stdout and write it directly to the
deployment secret store. Do not retain output in logs, shell history,
arguments, artifacts or a checkout. Only a protected post-merge deployment
job can receive a token. Isolate that job from PRs and builds. The issuer
must enforce this CI policy. A bearer token alone cannot attest to job
provenance. Rotate immediately on uncertain disclosure.

For isolated verification run `npm run test:hosting-registry` against a
disposable PostgreSQL database and `bash bash/test-sites.sh` for the
existing sites stack. Never use live credentials or domains in tests.

## Queue Boundaries

- Queue module name is `static-site-generator`.
- Each queued render creates a linked async operation before generation starts.
- The processor handles one waiting queue row at a time and recursively continues until no waiting work remains.
- Group renders require group-admin rights; content-list renders require a bounded `entityIds` list.
- Errors must close or mark the async operation so queue rows do not remain stuck.

## Generated HTML on shared gateways

The gateway checks access and file existence before applying a document policy.
Only resolved `text/html` under an exact SSG publication root can receive
`sandbox allow-scripts allow-downloads`. Scripts run with an opaque origin.
A registered storage object can independently authorize a read. For an HTML
candidate the same SSG check still applies. Never derive privileges from Host,
an index filename, the child file CID, or user-editable settings.

- Content-list renders write the root index. Uploads are copied under content
  and preview paths. Replacements commit the rendered directory CID. An older
  root remains eligible while its matching owner and active retained revision
  resolve through the existing publication lookup. Retirement removes that
  authority, even when a separate registration keeps the directory readable.
- Ordinary groups render the root index and positive numeric page and post
  directories. Groups can also publish uploaded trees, so the ordinary renderer's
  MFS directory must still match the requested root CID. If that directory is
  missing, unavailable or changing during a render, shared HTML falls back
  to strict sandbox with `no-store` and no ETag, including range responses.
  The next request checks the directory again, even for the same CID.
  Compositions and dedicated domains keep their separate policies.
- New renderers must establish which code writes the immutable root, including
  recovery and replacement, and enumerate only their own output routes in
  `generatedDocumentHeaders`. Test uploaded siblings and stale revisions before
  enabling scripts. Keep asset reads independent of this check.

Generated HTML uses `no-cache` with a validator covering the resolved path,
file CID and policy including indexing. Deploy before purging affected HTML
entries at the edge. For a browser holding an old immutable page, force a reload
or use a fresh query string. Check current and retained URLs and a repeat
conditional request. On rollback restore the previous server, purge affected
HTML again and expect the former script restriction. Assets need no purge.

Run `npm run test:ssg-gateway` with disposable, migrated test PostgreSQL,
Kubo and Playwright Chromium (or set `CHROME_PATH`). The test resets its database.
It uses the offline archive fixture, real IPFS and archive HTTP routes, and a
loopback proxy for the public API prefix. Browser evidence goes to
`GEESOME_TEST_OUTPUT` or `test/output`.

## Composed public group sites

Upload a prepared static directory using the archive content driver and keep the
returned Content ID. Include only files intended for public release. Use
`entityType: "group"`, the public local group ID, and
`options.composition: { directoryContentId, feedPath: "blog", latestPosts: { limit: 5 } }`
in the normal render request. Omit `latestPosts` to skip the carousel, or put
one empty `<geesome-slot name="posts"></geesome-slot>` in the root `index.html`.
The blog mount must be unused in the source directory.

The generator preserves the supplied static files and emits the feed at
`/blog/`, subsequent pages at `/blog/2/` and later, and articles at
`/blog/post/<localId>/`. The public GeeSome gateway redirects requests for
these directory paths to their trailing-slash URLs. The home carousel and
articles use the same published posts from the build.

For a composed site, the render operation publishes the complete pinned tree
to the existing stable site ID in the same SQL transaction that updates the
active CID. The result includes `storageId` and `staticSiteId`. Serve the site
from a public gateway origin separate from the authenticated GeeSome UI.
GeeSome additionally sends an opaque-origin sandbox policy and cache
revalidation headers for composed content. GET and HEAD with a matching
`If-None-Match` return 304 only after access and file existence checks.
The ETag identifies the file CID, falling back to a hash of the resolved
root CID and path. Responses keep `Cache-Control: no-cache` so a browser
must revalidate before reuse. Locked and missing files use `no-store`.

## Managed pages for group sites

Open **My sites → Edit pages** for an existing public local group site.
The caller must own the site and administer its unencrypted group. Existing
custom directory compositions are refused. Create a section, add a page,
insert an image at the cursor or upload a batch into the trailing gallery.
Use **Save draft** before publishing. The preview shows the local page content.

Each site has one private versioned document in PostgreSQL. Uploaded files
are ordinary Content records and keep their own access and retention rules.
Do not upload sensitive images as draft protection. The owner API uses
POST requests under `/v1/render/static-site-generator/editor/:id/`, where
`:id` is the numeric site ID from `get-list`.

- `load` returns the document and revision, starting at zero. It also returns
  `maxPages`. Clients should use 100 when an older node omits the field. The separate
  `allowSearchIndexing` boolean reflects the published site. Only a stored
  boolean `true` enables indexing.
- `save` accepts that pair and checks ownership and revision. A stale write
  returns 409. Reopen the site before retrying and keep a copy of local edits.
- `publish` takes the saved revision. It returns a queue ID. The worker prepares
  the selected pages and copies original images including their metadata
  to a directory. Poll `/v1/user/get-operation-queue/:id`. A successful render
  switches the existing stable site ID to the new tree. An optional boolean
  `allowSearchIndexing` applies in that same transaction. Omission preserves
  the policy at render time. Strings, numbers and null return HTTP 400.
  Repeating an active request with the same API key, revision and indexing
  choice returns the same ID. A conflicting request receives HTTP 409.
  After a failed job, reload the current revision and publish again.
  Saving a draft never changes this setting. Disabling indexing requests
  `noindex, nofollow` and leaves the public link accessible.

The public tree contains a new home page, `section-<slug>.html` for each
nonempty section, `<slug>.html` for included pages, and the group's public
posts under `blog/`. Moving a page preserves its slug. Publishing with no
selected pages removes managed pages from the next build. Older CIDs may
remain accessible. Changes to ordinary blog posts still use group tooling.

A draft can contain up to 30 sections and 10,000 pages within 16 MiB of JSON.
Draft pages count toward both limits even when excluded from publication.
Each page supports 100 ordered text or picture blocks and 100 gallery items.
Use up to 1,000 distinct JPEG, PNG, GIF, WebP or AVIF images per site, at
most 32 MiB each and 1 GiB total. A site can reach these limits before it reaches
the page limit. Reusing the same image counts only once per site.

Long listings show up to 100 cards per page. Follow the previous and next
links to browse the rest. The first page keeps its address. Each publication
must fit both HTML budgets and the 1 MiB home page limit. See the
[scale plan](../../../../docs/managed-sites-10k.md) for rollout checks.

### Optional managed theme

Select an owned local Directory Content ID in My sites. The saved document
pins `theme: {directoryContentId, storageId}`. Remove this property to return
to the default layout. A theme is a separate input from the generated
composition directory. Only upload resources intended for public access.
The admin preview shows content only. Review the rendered result on an
isolated public gateway origin.

Use one flat directory with four required UTF-8 files.

| File | Content |
| --- | --- |
| `index.html` | Home fragment. Use the optional cards slot for standalone pages. |
| `section.html` | Section fragment with one cards slot. |
| `page.html` | Work fragment with one blocks slot and one gallery slot. |
| `style.css` | Local styles. Use simple relative asset URLs. Avoid comments, escapes and imports. Only media and font-face at-rules are accepted. |

Every fragment can include one navigation slot. The generator provides
the HTML document, a restricted browser policy and the built-in image viewer.
Use plain text, `{{site.title}}` and `{{page.title}}` in text, title or alt.
The managed profile shares [the shell parser](../site/htmlShell.ts) with
Creator. Attributes are limited to class, title, alt, local image src and
links to generated pages or #. All referenced routes must exist on publication.
No owner code runs during rendering.

In themed page text blocks, use `[caption](destination)` for links to HTTP(S)
URLs without credentials, simple mailto addresses, flat local HTML filenames
or anchors like `#block-2`. Block numbers start at one and follow the current
order, including inline images. Check these content links after renaming or
reordering pages and blocks. Unlike shell links, they are not checked for
existence. Raw HTML is escaped. Unthemed text stays literal. Standalone
themed pages have a `page-<slug>` body class and the index keeps `site-home`.

```html
<nav><geesome-slot name="navigation"></geesome-slot></nav>
<main class="portfolio"><geesome-slot name="cards"></geesome-slot></main>
```

Add local PNG, JPEG, WebP, TTF and WOFF2 assets with lowercase alphanumeric
or hyphenated base names up to 64 characters. Limit the directory to 48 ordinary files (see social images below)
and 8 MiB, each fragment to 32 KiB and CSS to 128 KiB. HTML output is limited
to 128 MiB total. Cards use optional page.coverContentId, then the first
gallery image. Page order follows the document array within each section.
Set optional page.article to `{date, summary, tags}` for article cards with a
display date (32 characters), a summary (1,000 characters) and up to 20 text
labels of 60 characters each. These fields do not create social posts.

### Embedding a menu font

Name a local WOFF2 file with the prefix `critical-` and reference it in
`style.css`, for example `@font-face { font-family: Menu; src: url(critical-menu.woff2) format("woff2"); }`.
After validation the generator embeds the font in the stylesheet so the
browser can render the menu without another request. Each reference counts
toward a combined 96 KiB limit before Base64 encoding, including repeated
uses of the same file. If the total exceeds the limit, all URLs stay local
and the original stylesheet is published unchanged.

Only pages with embedded fonts allow `data:` in `font-src`. Theme authors
must still use local file names. External URLs and supplied data URLs are
rejected. The original font files remain available in the published tree.

### Faster managed pages

Add an optional `performance.json` (up to 1 KiB) to the theme root and
republish. Both keys are optional booleans and default to false. Unknown
keys are rejected. The file stays in the theme input.

```json
{"inlineCss": true, "previews": true}
```

For up to 100 included pages, `inlineCss: true` embeds the validated
stylesheet, including eligible menu fonts. Each directory alias resolves
local URLs at its own depth and authorizes the resulting LF-normalized
style by SHA-256. Repeated CSS counts toward both 128 MiB HTML limits
(flat pages and expanded aliases).

Above 100 included pages the generator automatically shares one stylesheet.
A smaller theme using `routes.json` can opt in with `inlineCss: false`.
Explicit per-page font bundles can still embed styles on selected pages.
Critical fonts travel inside the CSS. Other referenced fonts get
`font.<sha256>.woff2` or `font.<sha256>.ttf` names. The stylesheet uses
`style.<sha256>.css` calculated after rewriting font references. Existing
asset names remain available. On a verified editor publication with a
managed or independent origin, sites nginx permits one hour of private
caching for the new CSS and fonts. Update the deployed sites nginx config
or standalone isolated gateway before publishing new paths.

With `previews`, cards and galleries use WebP previews up to 400 px on the
long edge and image blocks up to 1024 px. The first generated content
image in slot order has high priority. Others load lazily. Use
`img { height: auto }` before more specific rules when setting responsive
widths so intrinsic width and height attributes preserve proportions.
Check custom selectors against `media/ID.400.webp` and `media/ID.1024.webp`.
Viewer links still open the original files.

Preview encoding runs in the worker, one requested size per
image and role size, sharing the bounded Sharp worker pool. Small images,
GIFs, detected animation, inputs above 40 megapixels and failed encodes
keep their original URLs. Previews must save bytes, fit 512 KiB each
and stay within 128 MiB total. Original ownership, size, read and format
checks still apply. Compare publication time, peak RSS and directory bytes
on the same draft before enabling this on a large collection.

### Optional article details and links

Place `<geesome-slot name="article"></geesome-slot>` in `page.html`, for
example after the heading. Only pages with article data render
`.article-meta` with the date in `small`, labels in `.tags` and an optional
`a.article-cover` opening the original in the standard viewer. It uses
the existing 400px preview when available. Blocks and galleries retain
every image even when a cover appears there too.

Optional `links.json` (64 KiB, omitted from output) can link article tags
on cards and detail pages, add fragment aliases and override image links.

```json
{
  "tags": {"#Ink": "ink.html"},
  "pages": {
    "bio.html": {
      "anchors": {"work": "block-2"},
      "images": {"block-3": "ink.html", "block-5": 123}
    }
  }
}
```

Use a visible editor filename for tag destinations. An image block can
also link to a numeric original ID already included in the publication
or an exact HTTPS destination already linked in Markdown on that page.
These overrides use ordinary navigation. They never add media to the
publication. An alias starts with a lowercase letter, uses lowercase
letters, digits and hyphens, and cannot start with `block-`. Use one per
block. The existing numbered anchor remains available. Missing targets
or changed block types fall back to the usual rendering. Check positional
rules when reordering blocks.

### Directory URLs for a managed theme

Add an optional `routes.json` to the theme directory. A missing file keeps
the flat HTML layout and the feed at `blog/`. An empty JSON object opts in
to directory URLs using the generated filenames without the extension.
In this mode the group feed lives at `feed/`, leaving `blog/` available
for a section. The stored document and shell fragments keep their relative
HTML references. Publishing writes each page as a folder containing
`index.html` and adjusts links and assets relative to the folder depth.

```json
{
  "/": "index.html",
  "/blog": "section-articles.html",
  "/tag/1": "tag-1.html",
  "/tag/Illustration": "tag-1.html"
}
```

The first entry for a filename is the link target. Other entries create
aliases with the same content. Only included pages generate files. Update the
map and shell links when renaming slugs. Keep keys decoded, with one leading
slash and up to four safe ASCII segments. Do not use the feed, media or API
roots or asset names. The map is limited to 64 KiB and 256 entries. Its
contents stay out of public output. The HTML limit also applies to aliases.
A domain serves original slashless paths directly. CID and IPNS gateways
redirect a slashless request to the folder URL to retain the mount prefix.
Reverting to a flat theme moves the feed back to `blog/` on publication.

### Managed social images and discovery

Optional `seo.json` (256 KiB) uses a lowercase DNS domain and flat editor
filenames, including `index.html` and section files. For example

```json
{"domain":"site.example","pages":{"first.html":{"title":"First work","description":"Ink on paper","image":"seo-1.jpg"}}}
```

Each entry needs a plain title (200 characters) and description (500).
The optional JPEG must be present in the flat theme as `seo-<1–6 digits>.jpg`.
Only distinct JPEGs linked from the map are exempt from the 48-file limit.
At most 131 entries fit the editor limits. The entire input still shares
8 MiB. A theme with SEO can also include `favicon.ico` with one uncompressed
32-bit DIB and AND mask. The map itself is omitted from output.

Rendered headings stay unchanged. Missing entries use the heading for title
and description. The first directory alias determines the HTTPS canonical,
Open Graph URL and sole sitemap entry for each included page. The generator
also writes Twitter cards, `sitemap.xml` and a domain-root `robots.txt`
pointing at the HTTPS sitemap. Keep robots, sitemap and favicon paths free
of route collisions. The theme does not change gateway indexing headers,
site indexing options or domain bindings.


Saving checks all referenced images. Publication checks included media and
resolves slots before Composition. A stale non-editor composition conflicts
with the editor's last published directory. A feed refresh without an explicit
composition reuses that directory. The Content deletion check counts current
draft references and the published directory when the site module is loaded.

## Restart-interrupted content-list renders (#1554)

An operation marked `node-restart` retains its original receipt. An owner with
save permission and `content:write` can submit
`POST /v1/render/static-site-generator/recover/:queueId` with the exact numeric
`expectedOperationId`. Replacement renders are supported, including queues
already closed by an older node. New content-list admissions, including rebuilds
without optimization, atomically save owned source IDs, immutable CIDs,
preview CIDs and render-metadata fingerprints. Sources are checked before
rendering and before the result checkpoint. Changed or missing sources stop.
Group renders and legacy content-list renders without a saved source snapshot
are refused unless an already-created result is exactly correlated to the
original operation ID, entity IDs and render options; that result is adopted
without rereading mutable sources or rerendering.

Recovery keeps the queue ID, input, replacement ID and interrupted operation;
it creates a new operation and an immutable interrupted-receipt snapshot in the
new model-synced `staticSiteRenderRecoveries` table. New admissions also use
`staticSiteRenderReceipts` for the original source fingerprint and queue-bound
result. A queue row lock and unique
queue/interrupted-operation key make concurrent calls and lost responses
idempotent. Repeating the original expected ID reads the accepted attempt; it
does not retry a failed attempt. Three recovery admissions per queue are the
fixed maximum, including attempts interrupted by another restart. Other errors,+cancellation, foreign ownership and changed operation IDs are refused.

Only the requested queue is processed. The existing storage worker picks up
already-admitted pending recoveries if the immediate processor is busy. It does
not automatically admit other interrupted renders. Poll the original queue to
observe the current operation. The owner queue projection includes
`renderRecoveryPolicy: {contract: 1, supported, mode, limit: 3}`; modes are
`replacement`, `frozen-content-list`, `legacy-result-only` and `unsupported`.
Check this capability before preparing a new recovery intent. A saved replacement result or completed immutable
revision is adopted before any rendering, and archive admission is reconciled
before the new operation finishes. Archive **readiness**, public proof and
publication cutover remain the consumer's barriers; recovery never performs
publication cleanup or edits external links.

Deploy the backend before the consumer calls this new endpoint. No existing
table alteration or migration is required; startup sync creates the new tables.
Old readers continue to poll the same queue shape. Rollback preserves the new
table and receipt snapshots, but older nodes cannot execute pending recoveries;
drain admitted attempts before rollback or redeploy this version before resuming.
An owner may recover Iris queue `13488`, interrupted operation `70372`, only
after rereading its live state and confirming replacement `13486` and the
consumer's original source/version fence. Do not create a replacement queue or
reset its old operation. The consumer must verify the recovered site and archive
before replacing its published URL; Patreon is outside this operation.

## Boundaries

- Keep render inputs bounded; do not render unbounded group timelines or content lists inline.
- Render only sanitized/escaped post and content data; generated HTML is a public output surface.
- Storage references created by generated output must stay visible to storage-space and delete-safety checks.
- Static ID binding is separate from rendering and should remain explicit.

## Retaining originals for external links (#1557)

When Patreon or another external reference still uses the previous gallery,
explicitly pass `retainOriginalForExternalLinks: true` to the guarded recovery
and finalization requests. Check the queue policy and optimization capabilities
for that exact capability first; older runtimes must not silently ignore it.
Recovery currently requires the original owned replacement/previous-site receipt
for this hold. It pins the old Page and completed archive, verifies the owned
source identities, and saves a dedicated `/ssg-retained/REPLACEMENT_ID` MFS link
and Revision **before** accepting a new render attempt. The current queue and
deletion policy are unchanged. Repeats reuse the same hold and attempt; changing
the flag for the same recovery identity conflicts.

Normal publication, consumer mapping, Page and archive proof still apply to
finalization. An explicit hold finishes as `complete_with_retained`, records
`external_links_pending`, original deletion policy, previous Page/archive and
source references, and never queues retirement or GC. False/absent keep the
previous finalization hash; true is part of the frozen finalization identity.
Changing the flag after finalization conflicts. Cleanup retries do not release
this terminal hold. No release endpoint exists; releasing these originals needs
a separately authorized future workflow.

Terminal external-link receipts remain in the same bounded storage-hold
projection as active work, including original files, manifests, all previews,
Page and archive. Another replacement cannot release this receipt's holds.
Malformed matching receipts and more than 1,000 projected jobs block deletion.
Only an explicit future `holdsReleased: true` checkpoint could release them;
ordinary cleanup retries do not write one for this terminal result.

Recovery/finalization control locks use a separate pool capped at two SQL
connections per process, with same-replacement reentrancy. They never reserve
application-pool connections across storage I/O. Include these two auxiliary
connections when configuring database connection budgets. The static-site queue
retains its original advisory identity on that pool; other task-lock semantics
are unchanged. MFS mkdir/copy/stat use cancellation-aware 30-second RPC bounds.
The deterministic retained path is checked and reused after partial outcomes.

Public old-root lookup permits only unretired retained revisions whose reserved
path matches their replacement ID and whose StaticSite still belongs to the
same owner. Ordinary scratch cleanup only handles unfinished render revisions;
the reserved retained path cannot be removed by ordinary site retirement. The
existing Revision model stores this hold; no column or migration is added.

Once a retained root has been established and the binding switched, keep a
retention-aware runtime deployed. Rolling back to the older restart-only fix
can return `423 content_locked` for the old external URL even though its blocks
remain pinned. Before admitting Iris, the old runtime backup is a safe rollback;
after admission, rollback requires retaining this public-read behavior.

## Downloaded sites

Generated HTML uses a standalone classic `public/client.js` bundle (Vue with its
template compiler and router included). Escaped per-page JSON is embedded in
`#site-data`, so opening an extracted archive's `index.html` through `file://`
requires no module loader, API call, local server or browser security override.
The existing `clientData.js` export stays available for publication verification.
Nested group pages preserve their server-rendered route during hydration.

Content-list galleries request previews only for cards intersecting the viewport.
After all currently visible previews load or fail, originals for those cards warm
in document order with at most two concurrent requests. Scrolling immediately
starts the new visible previews and stops scheduling old offscreen originals;
at most two already active originals may finish. A preview failure does not block
warming. Opening the viewer uses the same original URL so the browser can reuse
its warmed cache. Unmounting disconnects visibility tracking and cancels warming.
Videos use `preload="none"`. Visibility scheduling starts after the browser client
hydrates; SSR no longer starts hidden original or offscreen preview downloads.

Run `npm run test:ssg-gallery-loading` for standalone browser verification without
Postgres/IPFS: delayed responses verify preview priority, two original slots,
scroll ordering, failures, cleanup, modal cache reuse, and offline narrow layouts.
Screenshots and their manifest stay under the ignored test output directory.

The image viewer supports clicking a thumbnail, switching images with the arrows
or keyboard, and closing with its button or backdrop. The transparent 32px close
icon overlays the image’s top-right corner with a 48px hit area; keyboard focus
remains visible. The archive download control
is hidden in local copies; HTTP/IPFS pages retain their relative archive API.
Previously generated CIDs/archives are immutable and need rebuilding to receive
the new browser client. No database migration is required.

The `archives a standalone gallery` case in `test/staticSiteGenerator.test.ts`
exports real gallery/group archives to `test/output` (the Docker host mount is
`test/.geesome-test-output`). After generating those fixtures, install the test
browser once with `npx playwright install chromium --only-shell`, then run
`npm run test:ssg-offline`. `GEESOME_TEST_OUTPUT` can select another fixture/output
directory. It opens the extracted archives directly via `file://` with networking
disabled, verifies modal/keyboard/close behavior, safe JSON and nested routes,
and checks the same gallery over HTTP. Screenshots stay in the ignored output.

## Related Docs

- [Group module overview](../../group/docs/overview.md)
- [Entity JSON Manifest module overview](../../entityJsonManifest/docs/overview.md)
- [Storage Space module overview](../../storageSpace/docs/overview.md)

### TLS delivery for existing installations

The installer copies `bash/nginx.conf` or `bash/cf-nginx.conf` at setup.
Updating the node leaves existing nginx configuration in place. Back up
the active vhosts outside enabled directories, inspect `nginx -T`, and
merge the TLS listen and compression changes from the matching template.
Preserve domain names, certificates, custom locations and upstream ports.
Check `nginx -V` for HTTP/2 support. Templates use `listen ... ssl http2`
for older distribution packages. On nginx 1.25.1+ this emits a deprecation
warning and can be replaced by `listen ... ssl` plus `http2 on;` per TLS
server. Keep options consistent on shared sockets.

Compression covers HTML (implicit) and CSS from 1024 bytes on gateway
and storage routes, including requests with Via. Keep Vary and revalidation
through any CDN. Do not cache revocable roots as immutable. Client HTTP/2
can reuse a connection even when Node sends upstream `Connection: close`.
An upstream keepalive pool alone cannot override that behavior.

Run `bash check/managedSiteNginx.sh` with local nginx:1.27-alpine, Docker,
OpenSSL and HTTP/2 curl to test both templates against a disposable upstream.
After reviewing and validating the merged config with `sudo nginx -t`,
reload nginx during the deployment window. For rollback restore the backup,
test and reload. Verify a real CSS asset and HTML page both directly and
through the public proxy using GET (replace URL and TAG).

```sh
curl --http2 --compressed -H 'Accept-Encoding: gzip' -sS -D - -o /dev/null "$URL"
curl --http2 -H "If-None-Match: $TAG" -sS -D - -o /dev/null "$URL"
curl --http2 -H 'Range: bytes=0-9' -sS -D - -o /dev/null "$URL"
```

Expect HTTP/2, gzip for eligible responses, Vary on Accept-Encoding,
no-cache, the original sandbox and indexing policy, then 304 with the
returned ETag (possibly weak) and 206 for the byte range.

### Measuring gateway work

For an isolated diagnostic run set `DEBUG=geesome:gateway:timing` on
the node. Request the same file serially by CID and by IPNS, separating
cold, warm and conditional requests. The namespace logs only phase names
and milliseconds. `name` measures static ID resolution, `metadata` the
path and root lookups, `access` the authorization and header hooks,
`stat` the gateway file stat, `fileMetadata` a distinct file lookup and
`firstByte` the interval from stream open request to first data. Missing
phases are expected for HEAD, 304 and other short paths. These are server
samples, excluding client network time. Disable the namespace after use.

The access check passes site headers to the header hook for that request
only. Subsequent requests recheck the current publication. Kubo files/stat
supplies Hash and Size by default. Locality information is unnecessary for
delivery. The static ID resolution strategy is unchanged.
