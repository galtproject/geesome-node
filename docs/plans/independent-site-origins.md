# Independent origins and owner-controlled static sites

[Motivation](#motivation) · [Boundaries](#boundaries) · [Work plan](#work-plan) ·
[Acceptance](#acceptance) · [Rollout](#rollout)

## Motivation

GeeSome should host an owner's static site without deciding which browser features the owner may use on
an independent domain. Protect the node, credentials, other tenants and people consuming untrusted input.
Domain isolation determines eligibility, not personal trust. JavaScript in published bytes is never a
server template language.

Original proposal and implementation record. Baseline geesome-node 624335f4, geesome-ui 6413201, [delivery
plan](sites-nginx.md) and [operator guide](../isolated-site.md). On staging, returning to CV reloaded 12
desktop and four mobile images with HTTP 200 despite working conditional GET. Contact revalidated. Stable
origin may improve reuse. Measure it separately from cache lifetime and freedom to run arbitrary JS. No
speed guarantee.

**First release proposal.** Complete A and B as inventory, implement C for managed pages only and run the
measurement part of E. F removes confirmed dead code only. Stop there for review. D, TTL changes,
automated domain verification and UI changes are separate decisions. The following policies are
proposals, not existing configuration.

## Boundaries

| Surface | Required behavior |
| --- | --- |
| API, direct /_sites, IPFS, IPNS, content-data, raw CID, retained publications, app previews | Always isolate user content from the app. No owner-controlled active document on an application origin. The same bytes must remain safe even without edge nginx. |
| Shared hosting and sibling subdomains of services | Keep existing opaque sandbox, known viewer hash, restricted feed, font CORS and strict fallback. Staging under microwavedev.io stays here. Different subdomains can share cookie scope and same-site semantics. |
| Approved dedicated hostname, independent from privileged sites and unrelated tenants | Stable origin for the sole owner. Keep managed editor defaults. Allow explicit owner-authored static output to define its own browser policy. No privileged cookies, internal endpoints or node credentials. |
| Unknown, revoked or ambiguous binding | No publication. Fail closed before redirects, metadata, conditional or range delivery. Missing policy proof never increases privileges. |

Use the same services, published CID and registry. Start with operator-reviewed exact hosts. Verify
current control, TLS and Host agreement, exclusive ownership of the site and registrable domain, absence
of persistent browser state or sensitive apps, and no overlap with node, admin, login or other tenants. Check
aliases and redirects too. Do not infer independence from DNS pointing at the server, a different
hostname, a user field or SEO. Do not implement registrable-domain matching by splitting strings. No
automated DNS, suffix database, new trust service or UI required for this first operator flow.

### Decision from review

Keep the direct backend restrictive even if a caller supplies a domain or headers. Use a single source of
approval. Extend the existing siteDomains binding with one operator-only capability, default off for
existing rows and every new bind. Use the existing operator command for explicit approval after checks.
Plan a safe schema upgrade for existing installs and rollback with the flag disabled. Do not duplicate
the registry in nginx.

Resolve eligibility in the same publishedSite query. The outer TLS nginx verifies SNI and Host. The sites
listener selects the policy from the existing trusted X-Geesome-Site-Kind response marker with a distinct
managed page value. Strip incoming and outgoing markers at the proxy. Enable same-origin only on an
eligible 200 HTML page with the expected MIME. Keep restrictive defaults on missing markers, partial
responses and errors, and preserve validated 304 policy within the same mode.

Scope approval to the pinned identity, invalidate on transfer, key change, revocation or loss of control.
A hostname alone cannot carry permission across rebinding. Never copy a user response header into the
edge policy. Keep TLS, request filtering, no upstream cookie or redirect injection, no arbitrary backend,
status, MIME and nosniff checks.

## Work plan

The coordinator owns this plan, integration evidence and release decision. A and B may run in parallel,
read-only. C follows both. D and E can be evaluated independently after C with one writer for shared
files. F depends on the selected changes. Use geesome-libs before geesome-ui before geesome-node if
contracts actually change. No dependency change by default.

### A. Inventory delivery and authority

Node reviewer traces domains.ts, domainGateway.ts, editorRoutes.ts, staticSiteGenerator/index.ts,
content/index.ts, bash/sites.ts, sites-nginx/sites.conf, isolated-site.conf.example and outer nginx.
Produce a route and header matrix for HTML, feed, fonts, media, scripts, SVG, errors, 206 and 304 on
every surface above. Check redirects, token and cookie scope, credentialed CORS, CSRF protection and
cross-origin messaging at the app boundary. Record which endpoint supplies each header. Gate on direct
gateway and shared-domain tests. Never assume a CSP in the document protects another delivery path.

### B. Inventory publication and preview

Generator and UI reviewers trace editorTheme.ts, editorShell.ts, site/htmlShell.ts, editorAssets.ts,
composition.ts, imported files, feed and layout sanitization through to the published tree. In geesome-ui
inspect src/pages/UsersSection/SiteEditor/SiteEditor.template.ts and its tests. The local preview
currently interpolates text and renders images. Retain it. For the flow edit → preview → return →
publish, preserve unsaved edits and ensure preview cannot execute owner code in the app. Simulate a
publish failure, return to editing, retry and reopen the saved version. Follow the hub UI design and
review guide if that flow changes. Deliver a list of reusable validators, file limits and paths that
could bypass them. No new preview service.

### C. Enable stable origin first

Node delivery owner changes only approved domain delivery and operator configuration. Reuse
publishedSite, the single route classifier, existing content authorization, streaming and the shared
nginx service. Use the existing standalone profile for a local control. First test managed pages with
their real origin, all other restrictions held constant. Feed and third-party data keep their existing
isolation. No change to the editor or theme format. A managed page still runs only the pinned viewer.
Preserve gallery functionality. Avoid combining a script-capable same-origin sandbox with privileged
same-origin frames. Compare Chrome network behavior with identical cache headers before discussing TTL.
Gate on the isolation and compatibility checks below. Do not require the owner-code feature for this
milestone.

### D. Owner-controlled static output

Generator owner evaluates the existing directory import and immutable asset pipeline first. Prefer
explicit publication of owner-authored bytes over weakening the managed Markdown, feed or Shell parsers.
Keep escaping for text, comments and third-party data, ownership and permission checks, path and size
limits, deterministic links, safe server-side rendering and no server fetch or execution of owner code.
Treat enabling or changing active code as a publishing privilege. If a distinct publication path is
needed, specify it before implementation. No second template engine or generic plugin system.

The current domains.ts requires a composed publication with a feed, domainGateway.ts classifies paths
before publication lookup and editorTheme.ts accepts only a bounded set of files. Do not silently relax
these checks. Specify the supported directory format, use a server-verified marker tied to the exact
publication and publisher, and require both that marker and the eligible domain binding. Keep universal
path checks early and select the format-specific file rules after resolving the publication. Never grant
code privileges to an entire domain's feed, imported posts or unreviewed content. A future raw upload
must exclude symlinks, path escapes, hidden credentials and control files. Enforce file count, depth and
byte budgets.

For that output only, allow owner HTML, CSS, JS, embeds, forms, analytics, storage and external API calls
under the owner's policy. The generated editorShell.ts meta CSP and [HTTP
CSP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy) both
apply. Loosening nginx alone cannot override the meta policy. Avoid per-request HTML rewriting or blanket
removal of sanitizers. Serve authorized files inside the selected tree with correct MIME. Never expose
drafts, manifests containing private data, arbitrary CIDs or reserved infrastructure paths. Keep owner
policy separate from transport headers. Site owners manage their own browser features within the
applicable isolation policy. No platform-specific tooling or lifecycle management is planned.
The first release preserves all existing script and worker restrictions.

### E. Cache behavior and metadata

Content owner tests existing private revalidation first. Compare repeated CV → Contact → CV on cold and
warm Chrome at 390 and 1440 px. Record actual 200/304, memory/disk reuse, transferred bytes, timing and
gallery behavior. Conditional curl alone is insufficient. Test one-hour caching separately only for
eligible public assets with versioned URLs and an accepted revocation window. Numeric media IDs alone do
not prove immutability. Keep documents, feed, aliases and mutable paths revalidating. Check original vs
preview MIME and Content-Digest against actual bytes, including the known WebP/JPEG mismatch, as separate
correctness work. Do not depend on unrelated SQL optimizations.

### F. Remove obsolete complexity

Delivery owner removes only proven redundant rules. Dedicated owner output should not need a viewer hash,
feed-specific script restrictions or same-origin font CORS. Keep these on shared paths. Keep the internal
kind marker while used for shared policy or 418 → local 308. Remove it only with equivalent tests for
both. Retire the separate standalone configuration only after feature parity, caller inventory, migration
and rollback rehearsal.

Keep one domain resolver, one route classifier and one storage path. No new container, generated
per-domain files, cron, Redis or duplicated validation.

## Acceptance

- Change origin policy with the same CID, then reverse it. A browser with the old ETag must receive a
  fresh 200 with the new CSP on each transition. Repeat with HEAD. A later unchanged conditional request
  should get 304. Test approval removal and a fresh bind without inherited privileges.
- Run focused editor, theme, content header and database tests, bash/test-sites.sh and
  bash/test-isolated-site.sh. Extend existing fixtures for one dedicated and one shared site. Use real
  local HTTPS, distinct test domains, PostgreSQL and offline Kubo. Validate header combinations, not just
  status codes.
- Publish the same controlled test content across delivery surfaces. Demonstrate only intended browser
  capabilities on the independent host, isolation of app sessions and other tenants, no server execution
  and no execution in editor preview. Check direct URLs, redirects, nested routes, active file types, bad
  Host, disabled or private site, key rotation, outdated ETags, binding removal and rebind. Keep
  authorization before 304. Verify cache separation by host, publication and policy.
- With the private Zeligen export compare 102 pages, 1,694 assets, slash redirects and queries, legacy
  image 404, CV anchors, galleries, fonts, noindex, feed and discovery files. If regeneration
  intentionally changes bytes compare rendered content and document every intended delta. Keep private
  data outside Git. Record evidence and residual risks in this plan.

## Rollout

Start locally with a disposable independent domain. Existing site and key uniqueness means a second
simultaneous binding of the same publication cannot be assumed. Use separate fixture identities. Do not
change staging, DNS or the main site under this plan. Require explicit cutover instructions and a
rollback backup.

On any policy change force a fresh document response with policy-specific validators or a new URL, verify
with an already warmed browser and purge applicable intermediary caches. Do not start a long cache
lifetime on resources that need immediate revocation. Never rely on a 304 to replace an older policy.

Stop serving and revoke on ownership loss. Browser state may outlive a rollback.
Reserve previous origins and do not assign them to another tenant.
Record restoration of the previous edge, publication and binding before retiring the fallback.

## First iteration handoff

Track [#1796](https://github.com/galtproject/geesome-node/issues/1796) against dev 624335f4.
One implementation session owns C, regression tests and operator instructions. The coordinator owns
inventory A/B, local HTTPS comparison E, integration and reporting. No changes to live deployments.
Use a default-false binding column and existing schema upgrade mechanism. Plain model sync will not
upgrade an existing table. Check the expected site identity when enabling. Only managed page responses
need a distinct kind and policy-specific validator. Keep feed and asset validators unchanged. Verify
200 → 304 → mode switch → 200 → 304 with GET and HEAD in both directions. No extra service, policy
registry, new editor flow or platform feature for managing browser applications.

## Pilot results

A/B inventory. The outer TLS edge pins the hostname. The registry verifies the local publisher and
active CID. The content module supplies the raw gateway sandbox, response kind and validator.
The sites listener drops credentials and internal markers, checks status and MIME and sets the
browser policy. Asset, font, feed, range and local redirect paths still need the existing rules.
No standalone configuration or viewer hash can be retired yet. Use a domain isolated from node
cookies, application credentials and privileged services. This pilot does not certify third-party
domains or change API authentication, CORS or CSRF handling.

The managed generator validates bounded theme files, parses Shell as data, escapes page text and
embeds a meta policy with the viewer hash. The existing editor preview uses text interpolation and
image elements. No changes to rendering, import, admin UI or stored pages were needed. Keep active
uploads, externally authored code and editor preview changes outside the pilot.

### Local comparison

Chrome over loopback HTTPS with a local test certificate, PostgreSQL, nginx and offline Kubo.
Use the same private export, CID, hostname and private revalidation policy. For each width and
mode run CV → Contact → CV → Contact in three fresh contexts. Record network statuses and encoded
transfer for visible media using Chrome DevTools Protocol. Values below are medians on return to CV.
Load means navigation start to loadEventEnd, not full gallery download.

| Width | Mode | Image 200 / 304 | Image transfer including headers | TTFB / load |
| --- | --- | --- | ---: | ---: |
| 1440 | Shared | 12 / 0 | 605,810 B | 20 / 54 ms |
| 1440 | Independent | 0 / 12 | 17,723 B | 14 / 53 ms |
| 390 | Shared | 4 / 0 | 217,046 B | 20 / 50 ms |
| 390 | Independent | 0 / 4 | 5,915 B | 16 / 38 ms |

The first CV visit fetched image bodies in both modes. Revalidation saved about 97% of repeat
image transfer and still made network requests. Timing is illustrative only. Contact requested
no external images. A warmed tab switched from opaque to stable and back on an unchanged CID,
while a second domain remained opaque. Explicit GET and HEAD with old validators returned 200,
then 304 with current validators. Existing image validators still returned 304.

The independent listener matched 102 HTML documents and 1,694 assets byte for byte. Verified
102 redirects including an alternative encoding, 906 retired image URLs, gallery dialogs, CV
fragment and About. No remote hostname, certificate or production binding changed.

## Second iteration

Track [#1798](https://github.com/galtproject/geesome-node/issues/1798) from dev 4d99c778 after #1797.
Use a single integration branch for shared response headers, route selection and the final review.
Only the operator can grant privileges to a reviewed publication. No new hosting service, template
engine, editor flow, DNS automation or production change.

| Work | Owner and scope | Completion evidence |
| --- | --- | --- |
| D | Session 01a2be05-f295-7010-b3bd-748b005ba3df in gs-next-d. Binding, publication approval and owner delivery | Browser runs owner code only on the approved independent publication. Test withdrawal, changed publication, raw gateway and feed. |
| E | Session 01a2be06-1462-74e3-bca8-37eb96b89e4c in gs-next-e. Editor media, cache and response metadata | Check original and preview bytes, headers and repeat navigation. Only verified versioned images may remain in a private browser cache for an hour after withdrawal. |
| F | Coordinator in gs-next after both commits. Integrate shared gateway, nginx and test fixtures, review fallback rules | Independent review, focused tests and local HTTPS comparison against the same Zeligen source. |

Initial review selected the existing composed directory and operator binding for D. For E, numeric IDs
and query strings cannot establish immutable content. Use a digest of generated bytes and a trusted
publication check. Preserve revalidation for mutable URLs. No changes to the deployment or public DNS.

### Integration evidence

D (45003348) and E (05552d29) were combined in one candidate because both modify the same
header and domain decisions. See the [operator guide](../isolated-site.md#approving-an-owner-authored-directory)
for the supported directory format, approval and withdrawal. Changing the composed CID, even by
updating the generated feed, requires approval of that CID. No approval is needed for routine
managed editor publication. Only the operator can grant an independent origin.

F retained the standalone fallback, shared viewer hash, font policy, feed restrictions and internal
marker. Each still has callers or isolation tests. The integration uses a single nginx cache map,
one publication query and one metadata path for GET, HEAD and range. The existing public enqueue
method cannot attest to an editor directory. No separate cache, plugin runtime or domain registry
was introduced. The CLI bounds Kubo listings before approval and rechecks identity under lock.

Chrome retained old CSS on a warm reload after owner approval was withdrawn. Owner resources
therefore use private no-store. Repeated approval and withdrawal passed the browser title and
computed style checks. Independent review identified a separate raw directory path that could skip
the site hook. Registered HTML and XHTML now get a sandbox on shared storage reads, including
partial responses. Regression tests cover registered directories and files. Built-in app and docs
roots retain their policy. The reviewer confirmed the fix.

Regenerated the private Zeligen editor export from the same published draft, theme and 795 source
entries. The baseline matched the previous export byte for byte. All 1,796 files matched after
accounting for the digest in media paths and HTML references. Verified the exact SHA-256, HTTP
Content-Digest, MIME and cache headers of 1,584 generated images and previews. Checked all 102 pages,
1,694 resources, 102 redirects, 906 retired image URLs, CV anchor, About link, article and gallery
dialogs at both widths. The synthetic owner and feed tests used separate disposable inputs.

| Return to CV | Baseline image requests and bytes | Candidate image requests and bytes | Median load before and after |
| --- | --- | --- | --- |
| 1440 px | 12 conditional, 17,723 B | 0, 0 B | 113 ms → 26 ms |
| 390 px | 4 conditional, 5,915 B | 0, 0 B | 63 ms → 25 ms |

Three fresh Chrome contexts per width and build over local HTTPS. Each navigated CV → Contact →
CV → Contact. DevTools recorded all 12 or 4 returning images served from cache in every candidate
run. The first visit still downloaded them. The fixture used the actual generator, local files,
offline Kubo, PostgreSQL and nginx with the test gateway's stub metadata and matching published
editor directory IDs. It bypassed remote upload and production TLS. Local machine load varied
between runs. Request counts are the primary result. No production latency claim.

Upgrade from a populated database preserved independent mode and left owner approval null.
Migration integrity passed 303 checks with 14 optional skips. The focused suites passed 96 tests
and 11 configuration, deployment and import checks. Standalone and dynamic nginx checks passed.
TypeScript reported the same 433 diagnostics as the baseline after normalizing line numbers.

## Automatic managed origins · P1–P6

[Issue #1801](https://github.com/galtproject/geesome-node/issues/1801), starting at dev c30ad8f6.
The shared staging hostname still downloads the same 65,546-byte About portrait on each menu return.
A local Chrome control with one hour of freshness alone did the same. Stable origin plus freshness
eliminated the request. Let an operator bind a dedicated managed host once and let subsequent verified
editor publications benefit automatically. Sibling domains have separate origins but can share cookie
scope and same-site behavior. Check the hostname, TLS, exclusive use, parent cookies and absence of
privileged endpoints or prior untrusted owners. Do not infer independence from the hostname.

1. **P1** Use one managed-publication check after publishedSite. Require matching positive published
   editor directory for this user and site, feed composition, no latestPosts and current binding.
2. **P2** Separate managed delivery from explicit independent owner privileges. Add a default-false
   managedOrigin capability to the binding. Keep independentOrigin as the explicit owner prerequisite. No implicit owner approval, including on sibling hosts.
3. **P3** Select managed at bind time with an explicit dedicated-host opt-in. Existing bind calls stay shared. Reuse existing nginx
   markers, viewer hash, page ETags and versioned image TTL. No new request query, UI or service.
4. **P4** Preserve existing shared and independent bindings and approvals. Provide explicit forced
   shared mode and rollback. Handle rebind and ownership changes without carrying over approval.
5. **P5** Implementation session owns code, migration if needed, CLI guide and tests in gs-managed-origin.
   Coordinator owns this plan, local HTTPS real export, final integration and PR. Compare About → Blog →
   About and CV → Contact → CV on desktop and mobile. Verify two sibling hosts, shared fallback,
   owner denial, feed, raw gateway, GET/HEAD, 304, range, rollback, migration and document parity.
6. **P6** Rehearse switching an existing Zeligen binding locally. Provide an operator runbook for the
   actual switch after merge, deployment, hostname review and explicit go-ahead. No live changes here.

Review decision. The old false value is also an explicit denial. A separate boolean avoids replacing
a live column, rewriting approvals or maintaining another registry. Keep CLI modes exclusive. Both
managed and disable transitions clear owner approval. Do not silently downgrade an independent host
or reassign it to another publisher. A managed-only host must fall back to opaque delivery on any
editor mismatch. Keep the existing independent contract. Test populated upgrades and downgrades.

### Local verification for #1801

Session 01a2be31-3442-7540-b4e1-0aada307e0f8 delivered d840d230 after plan review
(7da3dab0 → af5f3e58). The second review prompted a draft fixture reset.
Compared c30ad8f6 and d840d230 over local HTTPS with Docker nginx, PostgreSQL 14,
the TypeScript gateway, offline Kubo and the real revision 10 Zeligen export
`bafybeiboyonlaupxvojdpvl7gmolbbpbmj7b4sd5s73xkmf3d5fv3ind5i`.
Local fixture rows and editor metadata represented the binding. Production authentication
and deployment remain outside this rehearsal.

Chrome visited About → Blog → About → CV → Contact → CV in three fresh contexts per
viewport per build. Counts and transferred bytes include only the returning portrait
or visible CV images. Times are local median page load times.

| Width | Return | Shared requests / bytes | Managed requests / bytes | Shared → managed ms |
| --- | --- | --- | --- | --- |
| 1440 | About | 1 / 67209 | 0 / 0 | 39 → 25 |
| 1440 | CV | 12 / 607838 | 0 / 0 | 38 → 25 |
| 390 | About | 1 / 67209 | 0 / 0 | 45 → 26 |
| 390 | CV | 4 / 217722 | 0 / 0 | 50 → 25 |

- Checked 102 pages, feed, 1694 resources, 102 redirects, 906 retired paths and gallery interactions.
- Rehearsed shared → managed → disabled → managed on one CID. Verified warm navigation,
  GET/HEAD validator changes and 304 responses. Feed and a second sibling stayed isolated.
- Chrome Compose tests passed. Populated migration preserved approvals and defaults on
  upgrade and restored the old rows on downgrade. Integrity audit passed 304 with 14 skips.
- 107 targeted tests passed. Both builds reported the same 433 TypeScript diagnostics.
  The full suite was not run.

P6 remains local until deployment and explicit approval. Follow the
[operator checklist](../isolated-site.md#switching-an-existing-zeligen-binding)
after migration and host review. Cached images can remain available for up to one hour.
