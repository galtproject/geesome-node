# GeeSome Node Implemented Work

## Independent hosting registry (#1831)

The [local registry](../app/modules/staticSiteGenerator/docs/overview.md#independent-hosting-registry)
adds disabled-by-default enrollment, legacy zone exclusion and scoped grant
checks. See the [PostgreSQL and review evidence](../planning/plans/hosting-registry.json).
The [single-domain upgrade](../planning/plans/single-domain-registry.json)
keeps one row per name and moves private state by UUID (#1833).
Publication, activation and site delivery remain future work.

## TODO audit and roadmap transfer (#1823)

The [audit](../planning/plans/backlog-audit.json) reconciled the 16 sections
from d313f6f0. The [source index](todo.md) retains pinned criteria and decisions
for each section. The [roadmap](../planning/roadmap.json) received 32 unplanned
tasks across nine sections. Seven sections supplied only gates, decisions or
deferrals. The transfer records no product delivery, live verification or issue
closure. Older references to active TODO sections below describe their time.

## Publication recovery and provider cooldowns (#1708)

Server social workers retain an unacknowledged result only in process memory and
retry that report before claiming more work. A database outage never triggers a
second provider call. Permanent claim/result conflicts and deleted jobs are logged
with safe job/owner IDs and stop blocking the queue; operators reconcile the original
claim manually. There is no filesystem fallback, journal directory or extra storage
configuration.

If the process restarts before acknowledgement, the result in memory is lost and the
claimed job remains processing. Owners must stop/settle the original execution,
verify the provider and confirm the original claim. Client recovery controls support
claims older than fifteen minutes; age alone never proves completion or permits
resending. This is an intentional manual recovery boundary.

Explicit HTTP429 rejection defers the original job, preserving its due date, under
an account-scoped persistent PostgreSQL cooldown. Retry-After seconds/dates and bounded
exponential backoff are honored; other accounts remain eligible. Ambiguous mutations,
including publish connection loss or 5xx, are not requeued. The new
`publicationAccountCooldowns` table is created through model sync; no existing job
column or schema migration is required. Stop workers and reconcile outstanding
processing claims before rollback; an older worker does not honor cooldown rows.

Verification covers in-process acknowledgement retry without resending, restart
leaving the original processing claim for manual review, permanent report conflicts,
safe Retry-After parsing and PostgreSQL cooldown across workers, account isolation
and preserved scheduling order. Server candidate selection is isolated in
`serverCandidate.ts`, using Sequelize joins to filter eligibility and cooldowns
before selecting one job. Account credentials are not selected by these joins;
claim locks and transactional rechecks remain in the worker module. PostgreSQL
regressions cover healthy work behind more than twenty ineligible candidates and
owner/network isolation of cooldowns. The unrelated full repository suite was not run.

## Encoded DeviantArt receipts (#1706)

Successful DeviantArt receipts accept percent-encoded parentheses and Unicode in
canonical art slugs. Fixed HTTPS origin, UUID receipt, credential/query/fragment
and decoded path restrictions remain enforced. Receipt URL rejection now has a
specific bounded explanation without logging provider bodies or credentials.

Production diagnosis: 30 needs_review rows shared a title containing parentheses;
public gallery RSS showed matching published works with `%28Aladin%29` in their
URLs. All 30 rows had one matching RSS work by exact title and publication time
within 15 seconds of the stored result time (120 RSS entries inspected, read-only).
The former ASCII-only receipt validator rejected them after publication.
Existing rows are not resent or automatically marked posted: reconcile each work
against its provider URL and original claim through owner server-result.

Verification: provider regression fixtures cover encoded punctuation/Unicode,
unsafe encoded separators, malformed encoding, and no retry after receipt errors.


## Publication queue provenance (#1703)

Owned private source metadata now includes `isPublicationQueue`, derived only
from the persisted source-creation intent. Local clients can distinguish a
publication queue from ordinary private channels without guessing from names or
receiving the intent hash. Existing source permissions and pagination are unchanged;
no migration or new endpoint is required. Deploy Node before clients that use
the flag for single-account onboarding. Older clients ignore the additive field.

Verification: source metadata tests cover valid, absent, malformed and misleading
name cases; API documentation generation and security route inventory pass.

## Per-connection DeviantArt OAuth callback (#1697)

Owners can supply an exact validated HTTPS redirectUri on OAuth start/reconnect.
Node freezes it in encrypted flow state, uses it unchanged for token exchange and
retains it with encrypted account credentials for future reconnects. The public
API capability advertises support before clients send custom settings. Omitted
values use the saved account callback or public Node API callback; no consuming
site is built into the default. Existing pending flows keep their frozen URI.
No schema migration or frontend package change is required in Node. Deploy Node
before the updated Client; each custom host must proxy the callback and owners
must whitelist the exact URI in their provider application.

Verification: PostgreSQL-backed OAuth lifecycle/server publishing regressions,
including default API prefix, invalid callbacks, exact exchange binding and
reconnect reuse/override. Provider calls are mocked; no live consent/publication.

## Unrestricted manual API key publishing scopes (#1695)

New `user_manual` keys created without permissions/scopes inherit the owner's
core permissions and receive corresponding explicit integration scopes. Owners
with group management permission can connect server publishing accounts immediately
because these keys include `publishing:all`, which expands to `publishing:local`
and `publishing:manage` in authorization and credential discovery. The umbrella
scope can also be requested explicitly; it does not include asset upload rights. Explicitly restricted keys, other
key types and legacy keys retain their existing behavior. No database migration
or automatic expansion of existing credentials is performed.

Verification: application key-creation tests cover successful DeviantArt OAuth
route authorization, legacy-key rejection, limited owner permissions, explicit
permissions/scopes and non-manual keys; application bootstrap regressions pass.

## Native client installation discovery (#1693)

The pinned frontend adds public home/menu links and a desktop download page using
unauthenticated signed-release discovery. Root HTML also exposes native-install
and discovery guidance for readers without JavaScript. All setup copy is English.
The installation guide explicitly rejects Firefox/PWA substitution and requires the
local health identity/version, local UI, enabled per-user login task and Installed
Apps entry before reporting success. Unsupported, unpublished and invalid releases
are not replaced with a website shortcut. This changes no installer bytes or API
schema; deploy the updated frontend and node guide together after merging the UI
and node PRs.

Verification: UI Node 18 production build and desktop/mobile screenshot/browser
coverage; node client-release HTTP tests; frontend publication and Docker cache
checks. Windows installation is not established by these web/discovery checks.

## Client installation guide: local MCP connection (#1691)

The public installer guide explains opt-in **Settings → AI agent** setup in MCP-capable
client releases, generated project-root `.env` variables, host configuration, browser
capabilities and safe publication retries. It explicitly excludes the early 0.1.1/0.1.2
installers. MCP credentials stay on the user's computer; no node API or database change
is involved. Verification: guide-source review against the client tool/variable names
and whitespace validation. Runtime tests were not run for this documentation-only change.

## DeviantArt reconnect with saved application credentials (#1686)

Owner-authorized OAuth start accepts an existing server destination ID and loads
its encrypted application credentials. Consent stays bound to the original
account identity; callback updates only the shared account credentials and
preserves current destination settings. Missing/rejected application credentials
produce a safe repair signal. Existing new-destination OAuth remains supported.
Outbox advertises `deviantartOAuthReconnect:true`; deploy Node before Client.

Statistics distinguishes missing consent, unusable authorization, access denial,
rate limits and temporary failures. A metadata token rejection gets one serialized
refresh and read retry, with rotation committed before reuse. Publication sends
are never retried by this path. Existing daily observations remain readable.

Verification: targeted PostgreSQL OAuth, statistics and publication regression
suites; API documentation generation and security route inventory checks. No
schema migration is required.

## Official client release import without manual keys (#1682)

Node defaults to the same public publisher key as the official client. Owners can mirror a signed
release with `npm run client:releases:import -- --source SOURCE --node TARGET`, using only their
destination administrator API key. The original signed descriptor/CID is preserved and existing
IPFS verification/pinning precedes stable promotion. Explicit disable/custom-key options remain.
See [module operations](../app/modules/clientReleases/docs/overview.md).

## Signed client release distribution (#1677)

Optional `clientReleases` reuses existing uploads/IPFS serving and adds signed stable metadata,
administrator-key promotion, public installation instructions and additive discovery links.
Artifacts are streamed and verified before pin/promotion under the existing storage fence; durable
release references block ordinary cleanup. See [module overview](../app/modules/clientReleases/docs/overview.md)
and [implementation evidence](client-releases-implementation.md). Windows installer execution is
client-side verification and is not established by these node tests.

## Queued video watermarks (#1647)

Owned videos can be branded with an allowlisted SVG through a bounded FFmpeg
queue selected by the `videoWatermark` convert driver on `save-data`, with
source/style/profile reuse, immutable originals, storage holds and
matching-provenance reuse without duplicate overlays. See [video watermarks](video-watermarks.md)
for the API, limits, deployment order and focused verification.

## Purpose

This document records delivered foundations that were previously mixed into the
active TODO plan. It is an implementation index, not a claim that every product
area is permanently finished.

Current unfinished work lives in [todo.md](./todo.md). Detailed design and
operational notes remain in their dedicated documents and module-local `docs`
directories.

Last consolidated: 2026-07-31.

## Scheduled IPFS restarts under the storage fence (#1634)

The systemd restart unit and installer/upgrader use a bounded host wrapper that
drains shared storage writers, holds the existing exclusive PostgreSQL fence
across Docker restart and readiness, and refuses an unfenced fallback. The helper
uses the web container's existing database configuration through a private
stdin/stdout session. No new API, queue, migration or upload replay is introduced.
See [rollout and failure boundaries](ipfs-scheduled-restart.md).

Verification: nine host-wrapper scenarios, fourteen PostgreSQL maintenance and
admission tests, a real disposable Kubo restart preserving pinned bytes, and two
Docker deployment helper tests passed. Production services were not restarted
to test this change. Full crash recovery remains separate.

## Feed links to source image sets (#1629)

Native compose accepts an optional numeric source reference and binds it to the
existing immutable request and producer digest. Delivery stores the reference in
post properties. Feed rendering resolves it against the same publication's
visible parent collection snapshot and reuses the existing link action:
`Image set (103 pics)`, or `Image set` when the source total is unknown. Counts
come from collection metadata rather than the selected Feed images. No schema,
private gallery URL, new worker or URL parser expansion is involved.

Hidden/deleted or foreign-parent sources produce no link. Old publications
preserve their existing hashes and are not automatically backfilled. See the
[queue contract](../app/modules/socNetPublishing/README.md#delivery-and-recovery).

Verification: 9 focused reference/digest/renderer tests and 18 PostgreSQL native
delivery/shuffle tests passed. Docker browser validation exercised the actual
collection-link click at desktop and narrow widths, producing 16 captures with
no broken images or horizontal overflow; source and destination states were
visually reviewed. Creator typecheck, apiDoc generation, route inventory and
database scalability inventory checks passed.

## Telegram publications without spoilers (#1626)

Server Telegram photo and text sends omit automatic spoilers for both content
types, matching the local adapter. Frozen content policy, destination, bot identity,
permissions and receipt checks remain enforced. Existing messages are untouched;
server destinations require a Node deployment update.

Verification: 21 isolated provider tests, 12 PostgreSQL server/account tests and
four publishing-worker configuration tests passed. The HTTP integration test could
not complete initialization because the host test environment lacks a reachable
IPFS API. No live publication or production deployment was performed.

## Managed DeviantArt OAuth connection (#1623)

Owner-authorized start/status endpoints and a public single-use-state/S256-PKCE
callback connect a confidential application without manually copying user tokens.
Pending owner/setup/application state is encrypted in a new model-sync table,
expires after ten minutes and survives restarts before callback. Claims prevent
concurrent code exchanges; callback HTML and optional access logging avoid
credential-bearing URL reflection. Configurable exact HTTPS callback routing
supports a separate public reverse proxy. Existing encrypted account refresh,
frozen destination policy and publication semantics remain unchanged.

Verification: eight PostgreSQL OAuth lifecycle/API cases, 62 related provider,
server-account and statistics cases, 39 local publication cases; API-doc
compilation and security route inventory. No live consent/token exchange or
publication was performed. An interrupted callback after atomic claim requires
fresh authorization after expiry and never automatically repeats code exchange.

## DeviantArt server publishing (#1621)

Server destinations support DeviantArt with verified stable account UUIDs,
app-pass-encrypted confidential OAuth credentials, serialized refresh-token
rotation and frozen one-image publication targets. Setup and the desktop client's
connection catalog are capability-gated through `deviantartPublishing`; the
separate `geesome-client` owns provider badges, OAuth fields and queue display.
Explicit AI disclosure, noAI, bounded titles/tags and contentType-derived mature
settings accompany Sta.sh upload/publish. Unknown publication outcomes retain
manual review. Statistics filtering includes DeviantArt, while metrics collection
reports unsupported. No migration is required.

Focused provider, encrypted PostgreSQL lifecycle and existing social
publishing/statistics coverage passed. apiDoc generation and security route
inventory checks passed. The expanded canonical HTTP suite cannot initialize
host js-ipfs because installed `@peculiar/webcrypto` lacks the named `Crypto`
export; its provider/SQL tests pass independently. No live DeviantArt publication
was attempted without account credentials. See the
[setup and delivery contract](../app/modules/socNetPublishing/README.md#deviantart-server-publishing).

## Public subgroup feeds and template tabs (#1613)

Owned channels can link public child channels through a model-sync
`GroupSubgroup` table with separate alias, bounded JSON display settings and
revision checks. Creator publications render one public child level beneath its
alias, mount the same immutable subtree in both snapshots, and expose optional
template tabs above posts. Existing transactional source invalidation refreshes
parents after child or relation changes; no additional worker is introduced.
Private children are omitted and subgroup selectors always use the verified
public parent root. See [API, templates and rollout](../app/modules/group/SUBGROUPS.md).

## Publication queue shuffle (#1603)

Owner-authorized, idempotent per-destination permutation of future queued
publication time slots is implemented with transactional replay and claim locks.
See [contract, rollout and verification](publication-queue-shuffle.md).

## Reddit destination content policy (#1579)

Reddit now accepts optional boolean `target.sensitive`; explicit SFW destinations
require false. Distinct subreddit destinations can share one local account while
freezing their separate endpoints, policies and jobs. Legacy omitted sensitivity,
digests and accepted retries remain unchanged. Credentials stay on Client.
See [Reddit setup](../app/modules/socNetPublishing/docs/reddit-destinations.md).

## Explicit publication content policy (#1575)

Destinations now expose nullable `contentPolicy`: `sfw` accepts only explicitly
safe authored content; `nsfw` allows both. Each explicit-policy destination uses
one endpoint. Alternate SFW channel/chat fields remain only for legacy nullable
settings. Compose rejects unsafe SFW submissions before source/media/job writes,
rechecks policy under the transaction lock and freezes it on the accepted job.
Existing digests, accepted replay, jobs and unknown outcomes are unchanged.

The additive migration preserves old settings and refuses rollback while explicit
policy data exists. The worker validates the frozen policy before sending.
See [contract and upgrade notes](../app/modules/socNetPublishing/docs/content-policy.md).

## Server social publishing and canonical API (#1572)

`socNetPublishing` now owns the existing queue for both local and server
execution. The canonical HTTP path is `/user/social-publications`; old paths,
module configuration and client/legacy receipts remain compatible. Bluesky,
Discord and Telegram server adapters use frozen payloads and owned byte loading.
Read-only setup verifies provider identity and stores an app-pass encrypted
credential field in socNetAccount. Explicit management scope is separate from
producer enqueue permission. The existing background-worker lifecycle starts
paused unless configured; unknown outcomes never automatically resend.

Setup, rollover and rollback: [module guide](../app/modules/socNetPublishing/docs/overview.md).
Verification: 77 targeted bootstrap/queue/provider/account tests, released-schema
upgrade test and 25 actual Node/PostgreSQL/Kubo HTTP cases pass; a final eight-case
config/redaction/upgrade subset passes. The HTTP test boots the worker enabled
with default module order and mocks only provider transport, confirming private
JPEG byte delivery, frozen SFW route, client/legacy isolation, unknown outcomes
and management-only manual settlement. apiDoc/security/scalability checks pass.
Migration audit: 297 pass, two unrelated missing file-catalog indexes in the
model-sync test fixture, one skip; all new columns and server unique index pass.
Full suite was not run; repository-wide type checking retains unrelated existing
errors, while targeted publishing/account source checks add none. No live send
or production deployment was performed.

## Explicit client publication destinations (#1570)

Node now keeps a bounded owner-only safe destination catalog, with executor
identity derived from a dedicated API key and optional source-group binding.
Compose freezes endpoint/account/client and verifies the v4 producer digest;
legacy claims cannot take destination jobs. Disabled destinations block claims
but still accept the original client's result. Owners can retire a lost client's
metadata without transferring credentials. Server execution remains disabled.

See [the contract and upgrade rules](plans/local-social-publishing.md#explicit-destinations-1570).
Verified with 36 PostgreSQL-backed queue/API/migration tests, 23 actual-node
HTTP outbox cases using disposable PostgreSQL and Kubo, and a final two-case HTTP
rerun after the source-group guard. The isolated released-job migration audit
passes its four applicable checks; generated apiDoc and security inventory pass.
No real social publication or production update is part of this change.

## Reuse owned publication images (#1546)

Private group compose now accepts owned local Content references as well as
Assets and advertises `capabilities.ownedImageReferences` through outbox reads.
Foreign, deleted, encrypted and remote image references remain forbidden.
Existing publication JPEGs with self-bound provenance are fully decoded and
checked against byte/dimension/orientation/color/metadata constraints before
passthrough; otherwise the existing encoder is used. Passthrough registers the
existing Content in the existing social rendition cache, without another encode
or Content row. Legacy null/malformed metadata safely uses normal preparation.

Verified: 29 focused image/outbox cases in Docker with isolated PostgreSQL and
Kubo, eight local image-preparation tests, generated apiDoc and route inventory.
See [the contract](plans/local-social-publishing.md#owned-image-reuse-1546).

## Active-member archive prompts (#1543)

Creator post cards use the same active membership state as the sidebar. Active
members no longer see a join/renew button or the membership-unlock hint on posts
without link attachments. Guest join prompts, expired-member renewal prompts,
full-set links and private post content retain their existing behavior.

Verification: `npm run test:ssg-creator-types` and
`npm run test:ssg-membership-browser -- --pagination` cover guest, active and
expired membership on desktop/mobile, including archive and single-post access.

## Subscription activation celebration (#1534)

Newly paid invoices observed for the current signed-in reader show a compact
“Subscription activated” dialog with the access deadline and three short confetti
bursts in the payment dialog's purple style. Public-to-full snapshot navigation
carries a five-minute, resource/reader/payment-bound session notice; the full page
verifies active access and paid history before consuming it once. Renewals celebrate
in place. Ordinary sign-in, initial page load and reload do not replay the notice.

The existing dialog supplies focus trapping, Escape/backdrop dismissal and scroll
restoration; Continue receives focus. Confetti is decorative, stops after 2.8 seconds,
cancels on close and respects reduced-motion changes. Storage restrictions do not
block the access transition. No payment ledger, API or money-worker changes.

Verification: creator Vue types and focused unit/session checks passed. Docker
`test:ssg-membership-browser -- --activation` covers the real selector redirect,
once-only display, same-page renewal, dismissal cleanup and reduced motion with
8 mapped desktop/narrow screenshots; all rendered states were visually inspected.
Deploy the node and regenerate creator snapshots to deliver the new browser bundle.

## Reusable managed-address deposits (#1530)

Managed EVM gross deposits and invoice consumption now have independent accounting.
Reopening checkout applies unused confirmed funds from earlier paid/expired quotes,
with partial remainder, affordable longer tariffs and proportional excess time.
Already used funds cannot be granted again, including after collection or restart.
Paid collection amounts stay frozen; a later subscription gets its own job.

The generated checkout selects a known asset with retained funds, refreshes stale
method availability and automatically applies unused funds through a fresh quote.
Expiry labels/manual apply controls are removed, and the remainder uses the
quoted amount's bordered copy row. Reconciliation is bounded and site-authenticated.
Historical paid/refunded amounts bootstrap consumed credit; ambiguous historical
records back off without blocking other payments. Independent review identified
and fixed an old in-flight scan/bootstrap race; deterministic SQL covers it.

Validation: 89 membership/controller/HTTP tests and 70 payment tests passed with
disposable PostgreSQL/Kubo and fake chains. The focused browser flow passed with
26 mapped desktop/narrow captures; changed states were visually inspected.
See [architecture and final verification](plans/crypto-address-credit.md).

## Verified crypto excess and receipt visibility (#1530)

Invoices freeze eligible tariff prices; verified settlement awards the best
affordable duration and proportional excess time in the same transaction as
access. Calendar anchors remain correct for renewal after a fractional period.
The generated checkout distinguishes unfinalized funds, explains partial/excess
payments, displays credited time and retries a failed account refresh after paid.
Paid receipts remain immutable; managed EVM addresses retain unused deposits for a fresh quote, including after paid/expiry.

Validation: 82 creator membership tests and 61 payments tests with disposable
PostgreSQL/test Kubo/fake chain passed, including HTTP settlement, concurrent late
approval, old snapshots and fractional renewal. Creator Vue types, route inventory
and apiDoc generation passed. Focused Docker checkout browser passed with 20 mapped
desktop/narrow captures; changed partial/confirming/credit states were inspected.
The broader legacy-reference browser parity path stops on a crypto-help control
order mismatch outside these changes. See the [audit and verification
procedure](plans/crypto-checkout-verification.md) for limits and deployment.

## Verified watermark-band removal in compositions (#1519)

Content-only compositions accept `render.removeWatermark`, a normalized
`imageWatermark` convert driver. The server requires matching version-1
`imageWatermark.identity` on the permitted original Content, recovers the unique
pre-band height from the driver formula, and crops only that appended strip
before output sizing and SVG sticker placement. Unknown identities, unsupported
metadata and impossible geometry fail without modifying the original.

The render option is persisted in the hashed recipe and retry identity, returned
in receipts, and reused on revisions. Existing compositions without the option
retain their previous behavior. This is not general crop or inpainting: old
files without trustworthy metadata need an independently reviewed crop. The
consumer must be updated after the server; older servers reject the new render
field instead of silently ignoring removal.

Verification: focused contract/raster tests, including exact source-pixel
preservation and identity mismatch; real Content persistence/replay/revision
coverage runs against disposable PostgreSQL/IPFS. Consumer UI download/publish
coverage lives in Microwave Girls #809.

## Gallery image failure recovery (#1508)

Visible gallery previews now get up to three attempts with short delays. A
15-second request timeout releases hung loads. If the preview remains unavailable,
the gallery displays the successfully loaded original using the existing
two-request original warming limit. If both renditions fail, the card shows an
error and a Retry image button that starts a new bounded attempt sequence.
Offscreen cards wait until visible; unmount cancels requests and retry timers.

Verification: `npm run test:ssg-gallery-loading` passed three deterministic loader
tests and the Chromium desktop/narrow/offline gallery regression. Failure cases
cover transient errors, original fallback, permanent errors, manual recovery,
timeouts, offscreen retry deferral and disposal. All nine screenshot captures and
their manifest descriptions were reviewed, including desktop/narrow error and
recovered states. The test command now loads TypeScript dependencies through tsx.
No API, database, publisher receipt or source media changes are required. Existing
immutable site snapshots need rebuilding after deployment to receive this client;
no production deployment or publication was performed here.

## Owner payment context for the publishing cabinet (#1502)

Owner invoice/refund arrays provide bounded, stable pages with allowlisted tariff,
provider/network, reader display name and matching period context. All related
financial reads stay resource-scoped; missing historical relations return null.
Google subjects/emails, request keys, checkout URLs and wallet/signing snapshots
are excluded. The retained MicrowaveGirls owner screens can adapt these arrays
without continuing a second writable payment ledger. Existing authorization,
seeds, ledger and worker configuration are unchanged; deployment/cutover remains
an operational gate.

Verification: `npm run test:creator-membership:docker` passed 80 Mocha cases and
57 payment regression cases with zero skipped cases, using disposable PostgreSQL,
Kubo and fake payment adapters. API documentation generation, security route
inventory update/check and diff hygiene passed. No live transfer, seed access or
production deployment was performed.

## Anonymous creator snapshot selection (#1495)

Cookie-free selections now share bounded, one-second process-local public
redirects with concurrent miss deduplication and commit-aware invalidation.
Origin/Fetch Metadata checks still run on hits; session/Authorization requests
keep live identity and entitlement checks and all HTTP responses remain no-store.
Cold requests reuse the loaded resource and fetch only JSONB routing fields,
without large publication inventories. No schema or domain configuration changes.

Validation: 77 creator membership tests and 57 payment tests passed using isolated
PostgreSQL/Kubo; API docs and security route inventory passed. Warm guest HTTP
requests produced zero SQL queries in the integration fixture. The test wrapper
now waits for real IPFS RPC and host-port readiness instead of offline `ipfs id`.

See [selector behavior and verification](./creator-selector-performance.md).

## Creator website SEO and social previews (#1492)

Creator publications render per-page canonical titles, bounded public descriptions,
Open Graph/Twitter cards, public JSON-LD and configured image favicons. Optional
validated SEO branding persists across legacy settings updates and invalidates
publication inputs. Public sitemap/robots files live in the IPFS directory with the site. The
redundant `membership/site/view` file proxy is removed; only session-bound CID
selectors remain. Access changes use these selectors even on a static domain
mount. Accounts/full HTML/IPFS copies retain noindex policy. Preview alt text no longer exposes uploaded filenames.

Validation: 72 creator membership tests and 57 payment tests passed with isolated
PostgreSQL/Kubo; creator type checks, API doc generation and route inventory passed.
Pagination browser checks passed with 80 captures; selected mobile/home and
desktop/archive screenshots were inspected. The full reference-parity browser
suite stops on differing crypto-help provider links in the existing MicrowaveGirls
reference and unchanged Geesome component; it is not reported as passing.

See [configuration and rollout](./creator-site-seo.md) for owner settings,
regeneration, static domain cutover and outstanding production checks.

## Incremental IPFS snapshot publication (#1475)

The paired membership publisher now records complete, independently bound public
and full inventories in additive v2 manifest capabilities. Eligible Kubo roots
are cloned into token-scoped staging and patched only at changed paths. Legacy
or unsupported roots use the full writer, preserving archive layout and render
caches; `GEESOME_PUBLICATION_ASSEMBLY=full` or `repair` provides operator bypass.
Old snapshots, paid/public projection, linked galleries, artifact references,
source fencing and atomic pair selection are preserved.

Lease renewal has one request in flight and bounded periodic/critical updates.
A model-sync staging journal recovers late remote RPC orphans with bounded indexed
batches after restart; failed-token tombstones intentionally persist. Content-free
versioned debug metrics distinguish projection, preparation, render/cache work,
assembly, committed-ready and cleanup. No API or shared storage-adapter change.

A naming audit follow-up separates the site inventory, tree assembly, CID/input
identity, metadata adapter, typed metrics and staging journal into focused modules.
Metric debug schema v2 uses explicit generated-byte/cache-hit/build-to-ready names;
manifest/schema/storage compatibility is preserved.

The [execution plan and measurements](plans/incremental-ipfs-publication.md)
record the real PostgreSQL/Kubo correctness/failure tests, five matched warm runs
for 46/146 posts, and browser verification. A newest-title edit uses two root
copies plus four changed paths, zero unchanged-media stat/mkdir/copy calls,
and four lease UPDATEs for short builds. Production rollout is a separate step.

## Available checkout methods and USDT Ethereum default (#1459)

New generated-site checkout prefers available USDT on Ethereum, falling back to
the first available method if needed. Currency tabs and network options contain
only enabled/available methods; unavailable selections cannot start a quote.
Existing invoices retain their asset, QR and network even if no longer offered
for new purchases. If none are available, checkout shows a clear empty state.

This changes generated client assets: deploy the node version and rebuild the
website snapshots to update their UI; existing immutable CIDs keep the previous
client. No payment ledger, schema, tariff or live payment settings change.

Verification: strict Vue types, 37 creator HTTP/SQL/controller cases and 56
payment regressions passed. Generated-site Playwright passed with 54 mapped
captures; desktop/narrow default and resumed-invoice screenshots were visually
reviewed. Existing reference parity is unchanged; the new method-selection
states have separate assertions/captures because they intentionally differ.
The parity rerun resolved an unrelated gallery raster-rounding flake; thresholds
were not changed. Production was not modified.

## Working payment RPC preference (#1456)

Automatic EVM calls now try up to ten eligible nodes. A per-network memory-only
working list puts successful nodes first, removes failures, and learns working
replacements. Shared adapters retain a common preference; discovery refresh
prunes withdrawn URLs. File cache format and explicit RPC overrides remain
unchanged. No schema or environment additions are required.

Verification: focused mocked RPC coverage checks the tenth candidate, attempt
limit, priority after cooldown expiry, failure eviction, learned replacements,
shared state, no working-list persistence, fresh-state behavior and network/
discovery isolation. All 34 creator HTTP/SQL cases and 56 payment regressions
passed, zero skipped. Production was not changed. See the [module notes](../app/modules/payments/docs/overview.md#working-rpc-preference-1456).

## Permanent reader/resource payment addresses (#1453)

Managed addresses are now stable per wallet/reader/resource. Wave and Meat get
separate addresses for one Google reader, while renewals and EVM networks reuse
the resource address. The global index allocator and service index zero remain;
pending invoice exclusion now permits simultaneous invoices for different
resources. Existing invoices, receipt ownership, payout snapshots and journals
are preserved.

The upgrade migration backfills only unambiguous historical resource assignments
and retains all other old indexes as reserved. Rollback refuses incompatible
multi-resource assignments. See the [plan](plans/resource-payment-addresses.md)
and [operator notes](../app/modules/payments/docs/overview.md#permanent-addresses-per-resource-1453).
Verification: 34 creator HTTP/SQL cases, 53 payment cases and a migrated SQL
integrity audit passed; scalability inventory is current. Production was not
modified.

## Owner default payout (#1429)

Private owner payout defaults apply to creator groups without an explicit
address. Existing group overrides remain; an explicit versioned inherit action
restores the default. Seed, reader wallets, content and membership rights remain
unchanged. Self-only bearer APIs require core/key group-management permission;
Google reader sessions do not authorize financial settings.

New managed invoices freeze effective payout/source/version and collection jobs
preserve that destination through edits/restart. Legacy jobs retain their explicit
group fallback, and permanent payout reservations prevent future deposit-address
reuse. The [plan/audit](plans/owner-default-payout.md) and
[module overview](../app/modules/payments/docs/overview.md) record rollout and
legacy reconciliation boundaries. New tables use model sync; production was not
modified. Verification: creator/worker HTTP/SQL 13 cases and payment 51 cases,
including two new real SQL scenarios, pass without live transfers. UI is pending.

## Creator Google login, payments and membership backend (#1425)

Opt-in `googleAuthorization`, `payments` and `membership` modules provide private
reader identities linked to core users, explicit site-bound cookie sessions,
direct cryptocurrency invoices/observation/collection recovery and group-scoped
access periods. Buyers receive no API key, core permissions, public profile or
group member pivot. Existing password/Ethereum bearer auth and group ACLs are
unchanged. Observer/collection workers require separate explicit flags.

The audited [migration plan](plans/creator-membership-migration.md) records scope,
constraints, workstreams and remaining client/import/cutover/SSG work. Current
full-set CID links retain legacy link-gating semantics; protected original bytes
are a separate phase. Production and microwave-girls billing are unchanged.

Verification: isolated Docker PostgreSQL/HTTP flow and worker lifecycle **12
passed**; crypto vectors and managed-ledger SQL recovery **49 passed**, zero
skipped in the Docker wrapper; existing auth/API/private-group/bootstrap focused
regression **20 passed**. API docs, security/scalability inventories and diff
hygiene passed. Full product suite and browser flows were not run for this
backend-only stage. Module-local overviews document exact configuration/APIs.

## Static-Site Media Folders (#1410)

Newly generated galleries and group sites put originals in root `content/` and
previews in root `preview/`. Gallery backgrounds use preview paths while full
images, video sources and the image viewer keep original paths. Numeric names
and content identifiers are unchanged. Published IPFS roots are immutable;
existing sites need rebuilding to receive the new layout.

Verification covers rendered mixed-format URLs, real JPEG/WebP archive entries,
and extracted gallery navigation on desktop/mobile `file://` and HTTP.

## Image Saving And Local IPFS Retirement

The [implementation contract](./image-optimization-retirement-plan.md) uses the
existing save-file/save-data pipeline with `optimize=true` and ordinary per-file
operation receipts. Full-resolution WebP and smaller WebP previews are persisted
and reused by policy in existing Content metadata; no separate optimization batch
or imageOptimization module is added. Replacement state and CAS checkpoints live
in existing operation queues/receipts; staticSiteGenerator owns the single new
revision model, and storageSpace owns physical retirement. Site replacement
receipts verify immutable revision, archive and consumer/Post cutover before
optional retirement of eligible old images, previews, MFS site roots and archive.
Shared references retain actual pins; Kubo GC/offline checks report physical local
removal. PostgreSQL writer/cleanup fences, render claims and CAS protect recovery.
Accepted queue inputs remain immutable; only operation.output contains the mutable
checkpoint. Source snapshots contain only cleanup/replay identities. The common
queue processor has an opt-in same-operation restart mode used by resaves, with
finished-result replay and cancellation preserved. Active queue inputs provide
temporary holds, indexed once per exclusive cleanup pass and refreshed before GC.
Ordinary writes query only exact pending cleanup CIDs, independent of backlog size.
Resave admission uses one transaction/connection, including provenance lookups.
Durable revision pins are limited to replacement renders; ordinary sites keep
existing current MFS paths. Failed/retried unfinished revision directories are
removed without touching published roots. SSG owns publication finalization;
fileCatalog owns transactional catalog remapping. Workflow receipts and waiting jobs
survive ordinary history cleanup. Pending CID gates release after cleanup; retired
Content records cannot be restored, while identical bytes can be uploaded as a new
file. Resumed cleanup repins new references and skips GC when no candidates remain.
Microwave Girls integrates the card action, automatic cleanup default, independent
GeeSome queue tracking and owner-scoped Generation import aliases.

Verification includes codec/preview/SSR tests and real PostgreSQL/Kubo replacement,
cleanup on/off, MFS-only shared roots, replay and concurrency checks. Deployment
must follow the contract's backend-first order and consumer alias migration.
Tracking: [#1382](https://github.com/galtproject/geesome-node/issues/1382).

## Runtime And Test Foundation

- Node.js 22 is the supported runtime baseline in package metadata, Docker, and
  developer version files.
- Docker-backed testing provides PostgreSQL, Kubo/IPFS, ffmpeg, deterministic
  fixtures, warm dependency/service caches, and source-snapshot rebuilding.
- Runtime logs are quiet by default with explicit debug flags for SQL, access,
  dependency, test, and module diagnostics.
- Application shutdown closes ingress first, drains module-owned workers and
  active durable queue processors, then closes Sequelize last.
- Reusable interval-worker lifecycle handles prevent overlapping ticks and make
  shutdown await active callbacks.
- `SIGTERM` and `SIGINT` use a bounded, idempotent shutdown controller.
- PostgreSQL connection diagnostics and deployment pool-budget checks are
  opt-in, bounded, and avoid per-query logging.
- Configured module bootstrap is all-or-nothing and preserves the original
  annotated startup error while cleaning up initialized resources.

## Dependency Security

- The December 2026 key-derivation/BN batch (#1721) resolves every `pbkdf2`
  copy to 3.1.7 and preserves both `bn.js` major lines at 4.12.5 and 5.2.5.
  Scoped overrides cover the exact legacy BN pins in `ethjs-unit` and
  `number-to-bn`; there is no global BN major override. This covers the three
  reviewed PBKDF2/BN alerts (#656, #455 and #454).
- Pre-upgrade public fixtures preserve PBKDF2 key bytes across native, async
  and pure-JS paths, plus integer arithmetic and byte encodings through five
  actual BN consumers. A bounded child process verifies that long-password
  HMAC key processing does not grow with the iteration count. Separate children
  verify canonical, non-blocking zero-bit masks in both BN majors. Existing
  RSA/PGP, transport, wallet, address and exact wei-conversion vectors remain
  valid; no key rotation, database migration or API contract change is required.
- Verification for #1721: frozen Yarn install, an all-copy version audit,
  33 focused crypto/transport checks and 17 wallet/RPC checks passed on macOS.
  Linux Node 22 passed 42 crypto/transport/integration checks and 17 wallet/RPC
  checks against disposable PostgreSQL/Kubo services. This reused the existing
  test image with a fresh frozen install of the current manifests and mounted
  new tests; all 564 tracked application source hashes matched. A fresh image
  was not built. On the original image, all three security regression controls
  failed as expected (PBKDF2 key-processing budget and both BN mask timeouts).
  The unrelated full general suite was not repeated; its previously recorded
  baseline limitations remain open.
- The December 2026 HTTP middleware batch (#1718) resolves every `qs` copy to
  6.16.1 and `on-headers` to 1.1.0. Compatible owner updates move
  `cookie-parser` to 1.4.7 and `express-session` to 1.19.0. Scoped overrides
  patch the old bearer middleware's cookie/parser dependencies; every legacy
  cookie copy is now 0.7.2 while libp2p's separate cookie 1.1.1 remains intact.
  These floors cover the six reviewed query/cookie/header alerts.
- Public test-only fixtures captured with express-session 1.17.3 preserve an
  existing signed cookie and session record. HTTP regressions verify restoration
  across requests, logout, session-ID rotation and tamper rejection; actual
  middleware defaults keep cookie-based bearer authentication disabled. Query
  regressions cover comma-array bounds, hostile `toString`/`isBuffer`, null
  entries, prototype keys, malformed percent input and body parameter limits.
  Cookie attribute validation and flat-array/object response headers are tested
  through the actual consumer dependencies.
- Verification for #1718: frozen Yarn installation, an all-copy patched-floor
  audit and 26 focused checks passed on macOS Node 22. The standard Docker test
  image built; all 26 checks plus three actual application login/API-key checks
  passed against disposable PostgreSQL/Kubo services. Three additional real
  PostgreSQL/HTTP creator-auth checks passed for Google credential login,
  cross-site session/origin isolation and nonce/JWT rejection. No database or
  API migration is required. The unrelated general-suite limitations documented
  under #1711 remain open; the full general suite was not repeated.
- The December 2026 Markdown batch (#1715) replaces apiDoc's legacy
  `markdown-it` 12.3.2 / `linkify-it` 3.0.3 chain with 14.3.3 / 5.0.2. The
  direct Markdown minimum is also 14.3.3. A scoped `apidoc/markdown-it`
  resolution covers the latest published apiDoc 1.2.0 while preserving the
  existing fuzzy-link behavior instead of adopting the breaking 15.x/6.x
  defaults. These packages serve API documentation generation; application
  routes and shared-repo API contracts are unchanged.
- Eight pre-upgrade renderer fixtures preserve headings, Unicode, links,
  entities, tables, code examples, trusted inline HTML, lists and references.
  Explicit linkify/typographer options retain their existing behavior. Six
  pathological URL/email/quote/HTML inputs finish in a child process with an
  eight-second kill bound, so a synchronous parser regression cannot hang the
  main test process. apiDoc's trusted-HTML and linkify-disabled defaults remain
  intact.
- Verification for #1715: frozen Yarn install and all-copy patched-floor audit;
  ten compatibility/DoS checks on macOS and Linux Node 22; standard Docker image
  build; successful `npm run generate-docs` on both platforms. Parsed API data
  for all 338 endpoints matches the pre-upgrade JSON byte-for-byte on the host
  and structurally in Docker. A local Chromium smoke renders all 338 articles
  with no JavaScript errors. The full database/Kubo/application suite was not
  repeated for this documentation-generator dependency change.
- The December 2026 crypto/protobuf/WebSocket batch (#1713) resolves every
  `node-forge` copy to 1.4.4, `protobufjs` to 7.6.5, and `ws` to 5.2.8, 7.5.14
  or 8.23.0 within its existing major line. The selected floors cover 22 Forge,
  11 protobuf and seven WebSocket advisories in the reviewed Dependabot list,
  including Forge #679. Protobuf's required helper-package updates stay in the
  same dependency subtree.
- Public test-only fixtures generated before this batch preserve an RSA peer
  identity, signatures, password-protected key, encrypted message and protobuf
  bytes including an above-safe-integer 64-bit counter. The patched libraries
  read these fixtures and convert the RSA key to OpenPGP without key rotation.
  Unsupported multi-prime RSA encoding is rejected. Actual legacy Web3,
  ethers v5/v6 and libp2p WebSocket copies exchange fragmented text, binary
  messages and automatic pong responses.
- Verification for #1713: frozen Yarn install, all-copy version-floor audit,
  43 focused Mocha checks and 17 wallet/RPC/address vectors passed on macOS.
  The standard Docker test image built; the same focused checks plus PostgreSQL/
  Kubo chat persistence, restart delivery and static-ID binding checks passed
  in an isolated Docker project (52 Mocha checks plus 17 wallet/RPC vectors).
  The node-local dependency overrides preserve shared-library API contracts;
  no database migration or separate shared-package release is required.
  The unrelated full-suite limitations recorded under #1711 remain open; the
  complete general suite was not repeated for this batch.
- The December 2026 HTTP/process/browser batch (#1711) updates direct Axios to
  a `^1.20.0` floor (locked at 1.22.0) and the legacy wallet-client override to
  1.20.0. All `follow-redirects` copies resolve to 1.16.3; legacy `form-data`
  stays on compatible 2.x at 2.5.6 while 4.x stays at 4.0.6. `cross-spawn` is
  pinned at 7.1.1 and the Playwright test/driver packages at 1.55.1.
- HTTP regression coverage exercises actual multipart uploads and cross-host
  credential stripping, and rejects multipart field/filename CRLF injection in
  both installed `form-data` major versions. No database or API migration,
  shared-repo commit, or deployment-order change is required for this batch.
- Verification: frozen Yarn install, all-copy lockfile version floors, 38
  focused HTTP/provider checks, wallet-client import and a macOS process
  argument round trip passed. The standard Docker test image built successfully.
  The Docker suite logged 1,012 passing checks before OrbStack stopped; its
  remaining 35 files were resumed on fresh disposable services and finished
  with 195 passing, eight pending and six failures. This was an interrupted
  and resumed verification, not one uninterrupted green suite.
- Baseline validation limitations for #1711: two chat attachment cases are
  tracked in #1616. Four other failures/hook errors reproduce with the original
  `dev` lockfile: hard-coded HTTP port 7782 versus runner `PORT=7772`, missing
  publication `contentType`, and an absent hard-coded `geesome_test` database.
  Five stale positional storage-query mock assertions also reproduce with the
  original lockfile; the sixth resumed failure is the same hard-coded port in
  video watermark integration. Fresh offline
  archives time out at nested-post hydration with both Playwright 1.55.0 and
  1.55.1; gallery/modal steps complete first. Windows-specific injection
  exploits were not executed locally.
- Direct unused/deprecated dependencies and stale tooling were removed across
  the API, storage, Telegram, docs, and build paths.
- Runtime-sensitive packages and shared `geesome-libs` dependency resolutions
  were updated in focused batches.
- Earlier cleanup cleared the then-current production and development
  high/critical audit findings through patched tooling and bounded Yarn
  resolutions. This is historical evidence, not a claim that the current
  entire graph is free of newly reported advisories.

Moderate legacy chains and Node 24 compatibility remain in the active plan.

## Content Serving Foundation

- API and gateway `HEAD` requests use the same metadata and access decisions as
  `GET`, preserving content headers and correct missing/forbidden responses.
- Malformed and unsatisfiable byte ranges return `416` before opening streams.
- File, image, and directory range requests return bounded partial responses.
- Missing storage paths return `404`.
- Client disconnects and post-header storage failures close upstream streams.
- Non-range serving works with size/path metadata even when a storage stat lacks
  a CID.
- Access logs and range byte-count diagnostics are opt-in.
- A bounded performance harness and privacy-preserving runtime profiler exist for
  incident attribution.

Production CPU incident attribution remains evidence-driven active work.

## Pinning And Pinata

- User and group Pinata accounts support encrypted write-only credentials,
  ownership/permission checks, explicit automatic policies, and bounded provider
  behavior.
- Automatic pin jobs are persistently deduplicated by stable account/storage
  identity and revalidate current policy before provider access.
- Policy caches expire across processes and remain discovery hints rather than
  authorization state.
- Provider requests use bounded timeouts, redirect/SSRF protection, safe error
  classification, and shutdown cancellation.
- `PinStorageObject` records per-account attempt and reconciliation state without
  treating provider acceptance as confirmed availability.
- Durable reconciliation supports bounded claims, retries, account health,
  history, credential tests, and operator-triggered recovery.
- The frontend exposes personal/group pin configuration and operator health and
  reconciliation controls with mobile/desktop coverage.

Additional providers and release-bound schema preparation remain optional
follow-ups in the active production-tuning section.

## API Keys, Documentation, And Discovery

- Disabled and expired API keys no longer authenticate.
- API-key permissions constrain request-scoped authorization beneath the user's
  own permission ceiling.
- API documentation uses maintained apiDoc template/parser submodules and covers
  the practical annotated route surface.
- Shared error documentation, examples, and sensitive-endpoint notes are
  generated.
- `docs/README.md` and `docs/agent-map.md` provide human/agent entry points.
- `/v1`, conventional OpenAPI paths, documentation headers, and IPFS-published
  links expose API and module documentation from a running node.

## Agent-Friendly Public Asset API

- `GET /.well-known/geesome` advertises absolute, trusted public URLs,
  capabilities, limits, storage behavior, compatibility links, OpenAPI, and
  health without trusting the inbound Host header.
- Request IDs and RFC 9457-style problem documents standardize new route,
  authentication, parser, content, and storage errors without returning secret
  or internal exception details.
- Scoped integration credentials expose safe current-key metadata and throttled
  `lastUsedAt`; asset, operation, and batch routes enforce documented scopes.
- Immutable asset uploads require SHA-256, calculate digest and bytes while
  streaming to temporary storage, reject mismatches before publication, and
  persist owner-scoped idempotency with deterministic replay/conflict behavior.
- Asset reads expose stable metadata and immutable content `HEAD`/`GET` responses
  include SHA-256 `Content-Digest`, CID ETag, storage ID, request ID, and
  year-long immutable caching.
- Stable operation resources provide `pending`, `running`, `succeeded`,
  `failed`, and `cancelled` states with `201`/`202`, `Location`, and
  `Retry-After` semantics for asset creation.
- Resumable owner-scoped batches preflight existing assets, bind item uploads,
  avoid duplicate asset rows, and store deterministically ordered SHA-bound
  manifests through the existing immutable content path.
- All nginx templates expose the canonical bootstrap route; the Docker gate
  includes a production-shaped proxy and verifies discovery, OpenAPI, upload,
  replay, immutable reads, async polling, and 50-item batch completion.
- OpenAPI now includes public servers, required multipart/header fields,
  success/problem statuses, problem schema, and required scope metadata. Curl
  and executable Node examples begin with discovery rather than guessing a
  deployment prefix.
- Backpack Game Core's shared Geesome provider and the Meat Master character
  publication consumer now start from `/.well-known/geesome`, upload through
  the advertised `/assets` contract with SHA-256 and idempotency, and preserve
  immutable CID read-back verification without a hardcoded `/api` prefix.

## Static-Site Foundation

- Generated group sites prefer the group avatar as favicon and retain the
  bundled fallback.
- The renderer creates a fresh Vue SSR app/router per page to avoid state reuse.
- The Sass default-import deprecation path was removed.
- Generated clients no longer emit incidental modal/media diagnostics while
  retaining the intentional developer banner.

Settings normalization and delivery/distribution remain active work.

## Database Scalability And Integrity

- Large group timelines use cursor/page-scoped reads and page-scoped hydration
  rather than unbounded offset/full-join paths.
- Database index/constraint work, bounded fixtures, EXPLAIN harnesses, and
  migration integrity checks cover recent scalability changes.
- Restored-backup rehearsal runs migrations, model sync, canonical storage
  reconciliation, integrity checks, and derived-state verification.
- Group manifests use chunked post-index sidecars, page-level rewrites, and an
  inline cutoff to avoid rewriting unbounded post arrays.
- Durable derived-state operations regenerate manifests/static outputs with
  checkpoints and bounded workers.
- `StorageObject` records canonical storage identity, shared storage metadata,
  local pin state, preview/generated-output relationships, and deletion safety.
- Content deletion uses tombstones, admin restore, retention-gated purge, and
  final reference safety checks before physical removal.

Larger restored-dump rehearsals and producer identity policy remain active
operational work.

## Storage Space Analyzer

- A dedicated `storageSpace` module exposes operator aggregates for logical and
  deduplicated physical usage.
- The analyzer covers file catalogs, folders, groups/posts, generated outputs,
  duplicates/shared storage IDs, pins, previews, cleanup blockers, and storage
  removal history.
- Cached snapshots, history, growth deltas, asynchronous refresh, staged
  progress, and retention exist.
- Availability views combine deterministic database-visible signals with bounded
  on-demand/persisted Kubo provider/stat samples.
- The frontend has a global analyzer screen with overview and
  availability/history drilldowns.
- Restored-database reports expose the same bounded top-level measurements.

Production DHT/provider tuning and richer non-global popularity signals remain
active follow-ups.

## ActivityPub And Native Bluesky Foundation

- ActivityPub implements WebFinger, NodeInfo, group actors, outbox/object
  serialization, followers/following, signed inbox/shared-inbox handling, remote
  actor keys, follow state, moderation flags, remote-object review, attachment
  policy, and queued outbound delivery.
- Remote objects use sanitized previews and canonical rich-text projections;
  accepted public Notes can be imported with source identity and update/delete
  handling.
- Source subscriptions, feeds, refresh/polling, moderation filters, review
  decisions, migration, relation reconciliation, and ownership proof paths
  exist.
- Signed ownership challenges support bounded detached proofs, expiration,
  replay/body/actor checks, cleanup, and abuse limits.
- Native Bluesky support uses ATProto/XRPC rather than pretending Bluesky is
  ActivityPub.
- Native Bluesky public feeds, source subscriptions, review/import, sync,
  account verification, migration, and cross-post create/update/delete exist.
- Cross-post policy covers supported image upload, public-link fallback,
  attachments/link previews, reply/quote identity, idempotency, and explicit
  reject/omit behavior.
- The frontend provides simplified source, account, cross-post, review, migration,
  reconciliation, moderation, and advanced-policy flows.
- Deterministic and public live-read smoke covers Mastodon, Bridgy Fed, native
  ATProto, and independent Fedify parsing.

Credentialed Bluesky writes, public staging federation exchange, and external
signed-proof compatibility remain release gates in the active TODO.

## Canonical Rich Text V1

- GeeSome stores a small versioned semantic rich-text document as the trusted
  editable source for supported native post paths.
- Unsafe inbound HTML is sanitized and normalized before visible/editable use.
- Vue post rendering and the native composer use canonical rich text.
- Static sites and ActivityPub render conservative sanitized HTML.
- ATProto exports plain text plus UTF-8 byte-indexed facets.
- Matrix, Farcaster, and Nostr-like adapters have typed projections.
- Arbitrary style/class/script/iframe/form/raw-HTML nodes are excluded.

Future protocols should add typed adapters instead of widening an HTML allowlist.

## Security Review Foundation

- A deterministic route inventory keeps registered handlers aligned with
  documented auth/permission notes.
- The first security review and route ownership matrix cover API keys,
  async-operation ownership, core group mutations, and credential-bearing
  integrations.
- Pinata, auto-action, social-account, Telegram, and Twitter secrets are
  write-only in API responses.

Remaining route ownership and public-route abuse coverage live in the active
TODO.

## Secure Chat Status

- `geesome-libs` defines browser-capable signed device bundles, encrypted
  envelopes, recipient key wrapping, recovery bundles, and compatibility
  fixtures.
- `geesome-ui` generates and stores private device keys in the browser, supports
  encrypted recovery/restore and revocation, discovers identity-bound recipient
  devices, encrypts/decrypts direct messages locally, deduplicates by message ID,
  reads ordered sequence pages, exposes delivery/setup states, and lets users
  compare stable fingerprints, verify devices, review key changes, and distinguish
  unverified, verified, changed, and revoked devices.
- `geesome-ui` encrypts attachment bytes before upload, sends only generic
  ciphertext files to the node, and keeps original names, media types, IVs, and
  content keys inside the encrypted message payload. Recipients fetch ciphertext
  on demand, authenticate it before rendering, preview only safe raster formats,
  and can retry failed integrity/download attempts. Text-only messages retain the
  older UTF-8 envelope shape for rolling frontend compatibility.
- `geesome-node` registers only public device bundles and persists only signed
  opaque envelopes plus routing, sequence, receipt, and delivery metadata.
- Outgoing encrypted-attachment references are accepted only when every
  content-addressed ciphertext object belongs to the authenticated sender. Chat
  stores normalized event-to-storage references, and registers them with the
  shared deletion-safety scanner so queued events cannot be orphaned by content
  cleanup.
- Configurable ciphertext admission limits reject oversized local attachments
  before event persistence and resolve remote ciphertext sizes before pinning.
  Defaults cap one attachment at 25 MiB and one event at 100 MiB; unavailable
  ciphertext remains retryable while quota rejection is a permanent `413`.
- Expiring, user-scoped attachment upload reservations record expected
  ciphertext bytes before upload. The content hook binds reserved uploads without
  adding them to the normal file catalog, and event acceptance moves matching
  uploads to attached state in the event transaction. Active reservations are
  bounded by count and reserved bytes; reservation-less clients remain compatible
  during the rolling transition.
- Browsers reserve the exact encrypted upload size, preserve successful uploads
  across event retries, and cancel deliberately discarded uploads. A bounded
  cleanup worker expires unbound reservations, retains cancelled uploads for one
  hour and abandoned uploads for seven days, reconciles event-linked rows, and
  tombstones only unreferenced Content. Physical bytes go through the existing
  async storage-removal queue and its execution-time shared-reference checks.
- The node records idempotent committed-attachment release intent per event
  participant and overlays released ciphertext IDs on that user's encrypted
  event reads. Release does not rewrite the signed event or prematurely remove
  the shared reference needed by another participant, retry, or repair.
- The browser exposes confirmed per-attachment release without removing the
  signed message event. A recoverable node lifecycle waits for every distinct
  local participant, every required signed delivery acknowledgement, and a
  configurable retention window before tombstoning dedicated ciphertext
  content, detaching the event reference, and delegating physical removal to the
  shared reference-safe queue.
- Recipient nodes recursively fetch and pin every referenced attachment
  ciphertext DAG before committing the remote event and signing its delivery
  acknowledgement. Missing or unavailable objects return a retryable service
  failure, and stalled IPFS pins are bounded below the sender request timeout,
  so the sender queue cannot report a false delivery and will retry.
- Authenticated HTTPS delivery has durable retry leases, bounded backoff,
  recipient-signed acknowledgements, source-head comparison, signed missing-range
  repair, and an opt-in bounded reconciliation worker.
- A PostgreSQL-backed restart regression proves a failed opaque delivery remains
  queued across sender shutdown, resumes after app restart, records the signed
  acknowledgement, and does not duplicate the encrypted event.
- An independent-process reliability harness starts two GeeSome apps with
  separate PostgreSQL databases, account-data directories, and Kubo daemons
  whose peer identities are verified as distinct. Its first real HTTP scenario
  stops the recipient, records a failed delivery, restarts both nodes, and
  proves the persisted sender queue delivers exactly one opaque event to the
  recipient database. Its encrypted-attachment scenario directly peers the two
  Kubo daemons, uploads browser-produced ciphertext to the sender only, proves
  the recipient fetches and pins the CID before acknowledgement, and decrypts
  the recipient copy only in the test client. Its unavailable-attachment
  scenario proves the recipient commits no event after a retryable fetch
  failure, then materializes the same CID, connects the sender storage peer, and
  delivers once on the second queued attempt. Its reordered-delivery scenario
  sends source event three first, repairs events one and two through the signed
  HTTP sync endpoint, revalidates event three without duplicating it, and proves
  a repeated repair imports nothing. Its revoked-device scenario proves the
  recipient stores no event and the sender records one visible failed delivery
  instead of retrying a permanent HTTP rejection.
- Configured nodes advertise canonical delivery, sync, and device-discovery
  endpoints in signed user manifests. Older profiles omit this additive field
  and remain valid.
- The IPFS chat reliability research records that bootstrap and PubSub cannot
  guarantee delivery, recommends reciprocal peering only as a live connectivity
  aid, and defines persist-before-publish, remote acknowledgement, retry, and
  sequence/head reconciliation as the correctness boundary.
- The group E2EE protocol review selects MLS 1.0 instead of extending pairwise
  envelopes or embedding Matrix. It defines one MLS leaf per browser device,
  signed GeeSome credential binding, explicit Add/Remove epoch changes,
  application-level admin authorization, canonical compare-and-set commit
  ordering, no automatic history sharing, opaque node transport, and a required
  browser compatibility gate before implementation. The July 2026 dependency
  pass selected no production browser implementation, so no experimental
  dependency or partial MLS node contract was retained.
- The disabled-by-default `privateGroup` foundation now normalizes private
  groups away from public publishing, stores immutable account/device
  membership snapshots, binds every accepted private post to its current
  snapshot atomically, and exposes authenticated membership read/refresh
  routes. Direct `ChatEvent` conversations remain unchanged.

This is a browser-first encrypted direct-message foundation, not completion of
production-secure group chat. Real two-node browser testing, explicit operator
policy, legacy-path retirement, and a future successful MLS dependency gate
remain in the active TODO.


## Static-site header/footer branding (#1325)

Static-site options now use a separate layout HTML policy that retains div/img
elements and bounded CSS class names. Avatar sources must be absolute HTTP(S)
URLs without embedded credentials or control characters. Events, inline styles,
scriptable elements, srcset and unsafe schemes remain removed. Post/message HTML
continues using the existing text-only policy. Both newly supplied and stored
options pass through the same normalization.

Verification: 21 focused tests passed across static-site branding, static-site
helpers and rich-text conversion, including production option normalization and
Vue SSR gallery rendering, negative XSS cases and idempotent normalization. No
database schema, route or dependency changes are required. The full Docker
database/IPFS suite was not run for this pure HTML-normalization change.

Deploy the updated node before publishing new branded galleries. Previously
published IPFS documents are immutable, and already-sanitized stored options
cannot recover discarded markup: republish from the original client template.

## Dev/master promotion conflict resolution (#1327)

Integrated master into dev without rewriting either branch. The storage conflict
retains dev's awaited Kubo/Helia pin completion, required by encrypted attachment
delivery; it does not restore master's fire-and-forget pin behavior. The lockfile
keeps dev's HPKE dependencies alongside master's Sharp 0.35.0 dependency graph.
Other master-only release metadata, storage-move helper and tests merge normally.

Verification: 15 focused chat attachment/static-site tests passed; route inventory
and storage-move shell syntax passed; the Yarn 1 lockfile parser accepted all
2051 selectors and verified the Sharp/HPKE versions. The full Docker suite was
attempted twice but did not reach test execution because dependency installation
failed extracting cached ts-morph/TypeScript packages. A targeted Yarn cache clean
also failed on a corrupt apidoc-plugin-ts cache entry. Full release validation
remains outstanding; mergeability alone is not a release-readiness result.

## Frontend Yarn availability during startup (#1328)

The frontend publisher retains the Yarn launcher before NVM changes PATH and
runs it explicitly with the selected frontend Node. If Yarn is absent, npm
installs Yarn 1.22.22 with an explicit selected-Node prefix, and the publisher
uses that absolute launcher path. This avoids successful global installation
into a different prefix followed by `yarn: command not found` and exit 127.

`npm run test:frontend-dist-publish` covers the original publication flow plus
isolated NVM/PATH regressions for existing and missing Yarn. The regression
against the previous publisher reproduces exit 127 at the Yarn install line;
the fixed publisher completes both builds on the host and in a Node 22 Linux
container. These tests simulate package
installation and bundling; they do not establish full production startup health.

## Verified Docker frontend reuse (#1331)

Docker now stores prepared frontend output at `/opt/geesome/frontend`, outside
`frontend/docker-dist`, which Compose overlays with a persistent host directory.
Each output contains `.geesome-build.json`: a SHA-256 input fingerprint and hashes
of its output files. Startup first verifies the persistent published output,
then the immutable image output, and only builds when neither matches.

The input fingerprint includes frontend files (including package metadata,
lockfiles, dotfiles/configuration and symlink targets), the publisher/build recipe,
configured frontend Node version, memory/worker settings, NODE_ENV, BABEL_ENV,
NODE_OPTIONS, and VUE_APP_, VITE_, PARCEL_, REACT_APP_ environment variables.
`node_modules`, `.git`, `dist`, build caches and coverage are excluded. Dependency
changes must be recorded in the frontend package/lockfile; direct node_modules
patches are not tracked. For custom build scripts reading other environment
variables, set `GEESOME_UI_BUILD_ENV_KEYS` to their comma-separated names in the
container environment. Only hashes are published, not environment values.

`GEESOME_FRONTEND_IMAGE_DIST` can override the prepared-artifact directory.
`GEESOME_UI_ROOT` selects custom source; `GEESOME_FRONTEND_PUBLISH_DIR` retains its
existing meaning and serves as the persistent server cache. A missing/old/invalid
manifest never grants reuse. The default builder uses a frozen lockfile. Build
failures leave the previously published directory intact; successful output is
validated and staged there, then files are renamed with index and manifest last.
This is per-file replacement, not an atomic whole-directory swap (the directory
is a bind mount). A single publisher should own this directory.

Verification: `npm run test:frontend-dist-publish` passes on the host and Linux,
covering image/server reuse, source/lock/env invalidation, corrupted output,
failed build preservation, and the earlier NVM/Yarn regressions.
`npm run test:frontend-cache:docker` builds a small multistage fixture and starts
two fresh containers sharing a volume; runtime builds are forbidden and both
runs reuse the intended artifact. This fixture does not compile the full Vue
application or run backend/database startup.

Deployment: rebuild the image with `npm run docker-upgrade` after the fix reaches
the deployed branch. The normal frontend path requires no runtime frontend
installation/build. Backend startup still performs its existing root Yarn check
and migrations, which can independently affect readiness time.

## Frontend build artifacts cached across Docker layers (#1333)

The frontend-build stage mounts a dedicated BuildKit cache with `sharing=locked`
at `/var/cache/geesome/frontend`. `GEESOME_FRONTEND_BUILD_CACHE` enables artifact
lookup by the existing frontend input SHA-256. A verified entry bypasses NVM,
frontend dependency installation and compilation even when backend dependency
changes invalidate the Docker RUN layer. Runtime publication/image reuse is
unchanged; the BuildKit cache is only mounted during image construction.

Successful builds are copied into a staging directory, verified, and renamed to
the hash entry. Corrupt entries are rebuilt and replaced. Multiple frontend
versions coexist, so returning to previous inputs can reuse their prior build.
The cache is local to the builder and may be evicted by BuildKit GC or pruning;
a missing cache safely triggers compilation. Normal layer-cache exports do not
promise to transfer this cache mount to another server. Non-Docker callers that
set this optional cache path must serialize writes, as Docker does with its
locked mount.

Verification: the Docker fixture forces RUN invalidation with a backend-revision
argument and forbids compilation on matching-input runs. It checks first build,
backend-only invalidation reuse, changed-source compilation, return-to-original
reuse, and fresh-container publication. Publisher tests cover missing published
output, corrupt cache recovery and absence of unfinished cache entries alongside
all prior regressions. Full production Vue compilation/backend startup were not
run; this change is verified with the small executable Docker build fixture.

## Published Docker images selected by Git revision (#1340)

Installation and upgrade share `docker-prepare-image.sh`: auto mode pulls a
matching SHA/platform image and verifies its revision, or builds from a committed
Git snapshot. Pull-only and build-only modes are explicit. `.docker-deploy/image`
stores the immutable selected reference; the Compose wrapper and systemd use it
across restarts. Failed preparation never restarts the service. The previous
image is retained with a rollback tag; database rollback is a separate operation.

`npm run docker-publish` builds and smoke-tests before registry publication. It
reuses existing SHA images and checks release aliases against exact Git tags.
Prepared runtime skips dependency installation and frontend compilation. The
release agent runs tests and publishes locally after the final user merge; no CI
image publication is configured. Release instructions are in
[Docker images](docker-images.md). The verified initial build platform is
linux/amd64; the current base image is amd64-only.

Validation on implementation commit `673e9691`:

- Selection/publisher/upgrade regression tests pass on macOS and Linux, covering
  clean Git snapshots, excluded local secrets, modes, registry/identity failures,
  no restart on failed preparation, and the prepared-runtime guard.
- Real Compose test reuses a saved local image ID on separate invocations.
- Frontend publication, BuildKit reuse and retention regressions pass.
- The full production linux/amd64 image built successfully and passed API health
  after model sync/migrations against isolated PostgreSQL and Kubo services.
- A second full image build reused the frontend BuildKit artifact (frontend step
  5.4 seconds) and passed the same runtime smoke.
- The publisher pushed `sha-673e969171526b44cfd24e9ba6e1658c2e1a4e33` to an isolated
  loopback registry; digest was
  `sha256:db41543c921c26926c3c5c622a31ba21eda033be39694bca82e827f75750582e`.

A second publisher invocation reused that registry image, passed startup smoke
and returned the same digest without a build or SHA-tag push.

GHCR publication/organization package permissions and a live Ubuntu/systemd
installation were not exercised locally. Local publication requires registry
package-write access. Full backend tests are a required local release gate;
this operational change was validated locally with targeted tests and real image
startup rather than repeating the prior release's 639-test suite.

## Multipart upload byte preservation (#1345)

The multipart parser starts SHA-256/byte accounting only after its temporary-file
writer opens, immediately before connecting the stream to disk. Previously,
attaching the `data` listener earlier drained buffered uploads before `pipe()`:
a 19-byte local upload reported 19 received bytes but persisted zero bytes.
Live Media reproduction produced zero-byte watermark inputs and
`Input file contains unsupported image format` in operations 52480–52482.

`test/asyncBusboy.test.ts` covers small image payloads, multiple files, a chunked
512 KiB payload, persisted bytes and digests, cleanup, and upload-limit rejection.
The focused parser/content API/content error suite passed 13 tests. No schema or
API route changes are required. Existing failed uploads must be retried after
server deployment; the parser fix cannot recover bytes from prior empty files.

## Batched Async Operation Reads (2026-09-25)

`POST /v1/user/get-async-operations` accepts `{ids: [52507, 52508]}` with
1–100 positive safe integers and returns `{list: [...]}` using the existing
async operation record shape. Authentication and the `operations:read` scope
are required. One bounded SQL query filters by the authenticated user and ID set;
results are sorted by ID, duplicates collapse, and missing/foreign records are
omitted without disclosing their existence. The single-operation route remains
unchanged. Microwave Girls consumes the batch route through its authenticated
BFF and coalesces concurrent upload polling.

Verification: 23 focused batch/ownership tests, apiDoc generation and security
route inventory validation. The inventory's generic token-only label does not
recognize integration scopes; this route additionally enforces `operations:read`
and query-level user ownership. No schema migration is required.

## Private group read ACL (#1358)

Group/post legacy API reads enforce creator/admin/member access for private groups,
with anonymous reads retained for explicitly public groups. Plain private post
manifests/directories remain DB-only; group manifests omit post discovery refs.
Numeric Content attachment metadata, public category feeds and authenticated
category/section lists cannot bypass group privacy. Exact ID lookups and missing
post JSON null responses support the gateway publication contract. [Delivery and rollout notes](./private-group-read-acl-delivery.md) record
NULL visibility handling, immutable historical-CID limitations and verification.

## Content archiving to IPFS (#1367)

The archive module queues owner-authorized local upload or generated-site archives,
pins tar.gz output and persists a unique originalStorageId/archivedStorageId pair.
Public lookup and attachment download use the original CID. Creation uses shared
async operations; failed jobs retain errors and can be requested again.

See [module contract](../app/modules/archive/docs/overview.md) for bounds,
ownership, public visibility and verification coverage.

Verification for #1367: an isolated Docker run with production Sequelize models,
PostgreSQL and Kubo downloaded the generated 30-post site's archive through the
public endpoint and compared all 87 files and 56 directories (143 entries) with
IPFS. Every file matched byte for byte. Unit checks also cover malformed CIDs,
unsafe paths, byte limits, read failure and cancellation. The shared full-suite
Docker run encountered stalled IPFS pin requests in existing app tests; it is not
recorded as a passing full-suite gate.

The final focused command ran archiveBuilder, archive and the generated-group-site
case with `--grep "archive|should generate site correctly from group"`:
**16 passing**. API documentation generation, security route inventory and database
scalability inventory checks also passed.

## Automatic published-site archives and download control (#586)

Microwave Girls requests `options.archive: true` on Page publication. The static
render worker checks archive/save/scoped-key permissions, saves the final site
CID and enqueues its archive without waiting for compression. Gallery and group
layouts include a top-right control for public readiness checks and downloads.
Pending checks are bounded; errors allow retry; no credentials reach the site.

Verification includes a real queued gallery render, automatic archive creation,
public download and byte comparison, plus desktop/narrow Playwright pending,
retry and ready states with screenshot manifests and matching download bytes.
The broader shared IPFS test instance still exhibited the previously recorded
pin stalls; focused gallery validation uses an isolated Kubo instance.


## Creator module defaults (#1434)

Google authorization, payments and membership now load in the default module
pack without global enable environment variables. Configured HTTPS site bindings
control endpoint availability, Google login requires a site client ID, and
registration remains explicitly controlled per site. Custom MODULES lists retain
their existing meaning. Site configuration loading and both opt-in payment worker
controls remain available; no payment loop starts by default. Existing deployments
can remove the old MEMBERSHIP_ENABLED and GOOGLE_AUTHORIZATION_ENABLED entries.

Verification: Docker Compose configuration, real PostgreSQL/HTTP creator tests,
payment regressions, default configuration and worker lifecycle checks.


## Membership site database (#1436)

Creator site configuration now lives in membership SQL records and is resolved
per request without a process restart. Explicitly authorized provisioning preserves
immutable resource/domain/group/owner identities. Group owners manage versioned
Google Client ID, registration, preview/branding and site availability through
bearer APIs. A new model-synced settings table leaves financial schemas intact.
Runtime MEMBERSHIP_SITES_FILE loading is removed; existing JSON entries must be
submitted explicitly with their original IDs before traffic is switched.

See [delivery and upgrade audit](plans/membership-site-database.md) for access
boundaries, import instructions and verification evidence.

## Membership site delegation (#1438)

A dedicated `admin:membership:sites` account and API-key permission permits
own-group site preparation without full node administration. Delegated callers
also require group management; full operator credentials retain cross-owner
provisioning. No automatic grants or schema changes. See
[upgrade and verification](plans/membership-site-permission.md).


## Membership website snapshots (#1441)

Paired public/full directories derive from one private canonical group and use
existing plaintext IPFS storage. A site-bound selector checks current resource
entitlement before redirecting to the appropriate CID. Previously obtained CIDs
and files remain readable after expiry and updates, as explicitly requested.
The staticSiteGenerator layer owns batched snapshot building and durable jobs.
Both variants use shared group/post SSR components, Sass and browser assets;
account controls are an optional Layout component and variant data is allowlisted.
Targeted source revisions, automatic retries with capped backoff, atomic publication
switching and permanent CID holds preserve complete immutable revisions. A compact
result contains two CIDs and a post/preview index; current publication state lives
with the resource, without a separate publication_heads table. Per-post attachment visibility is stored on PostsContents; public snapshots omit
private attachments, full snapshots include all, and gallery metadata/sets are
not used. An additive group migration upgrades existing attachment rows.
Owner admin controls live in
microwave-girls; existing per-post publication and payment identities remain.
See the [delivery plan](plans/membership-website-snapshots.md).


Creator snapshot design (#1444) now preserves the existing Era Of Wave/Meat public interface,
gallery, Google/account/refund and crypto-checkout screens through a reusable theme
on the shared SSR pipeline. Original/new paired browser screenshots and visible
control inventories verify parity at desktop/narrow widths. Branding, group profile
and tariff changes enqueue rebuilt snapshots; public data remains allowlisted and
received CIDs stay immutable. Production homepage cutover remains pending operator
verification; see docs/plans/membership-website-snapshots.md.

Creator theme Vue structure (#1444): the copied render-function screens are now
Vue SFCs with typed props/events and templates. Session, dialog and crypto invoice
controllers are separated from markup; legacy mutable-feed code is removed from
the snapshot client. A shared in-memory SFC compiler builds server/browser
components without generated files, and strict vue-tsc checks cover templates.
The original reader remains the visual reference; financial APIs are unchanged.

## Bounded static-image previews (#1447)

Ordinary image previews use WebP quality 85/effort 3, bounded long-side sizes,
per-set reuse of equal effective dimensions, and a shared bounded work queue with
input/encoding deadlines and byte/pixel caps. Existing stored renditions and
immutable sites keep their CIDs. Full publication encoders are unchanged.
MicrowaveGirls uploads social icons as raw original content without previews.
See [policy and evidence](plans/image-preview-policy.md) for verification and the
separately reproduced existing aborted-upload stress-test failure.

### Membership posts reuse published IPFS content (2026-10-28)

Creator snapshots support general text/uri-list Content: genuine CIDs, optional paths/query/fragments, comments, multiple URIs and multiple link attachments. New links use ipfs:// URIs with CRLF lines; existing /ipfs/ links remain readable. The per-post join-row privacy selects public/full output. Named links and view=link actions render without selecting any URI as a gallery; public links do not hide subscription controls for locked posts. Target roots are retained without traversing or copying their contents. Replacement validation selects its expected site root among links, with legacy metadata compatibility.

MicrowaveGirls supplies the 'View full set' caption and view=link for its existing galleries. Its idempotent Prepare upgrade preserves crops, unrelated links and the group, verifies gallery availability and removes only excess image associations. Existing gallery files are not deleted. See docs/plans/membership-gallery-links.md and MicrowaveGirls #733.

Verification includes real PostgreSQL/Kubo snapshot privacy, bounded URI reads, raw JSON Content saving, compact-post replacement, strict creator Vue types and desktop/narrow browser flows. The browser suite checks named document links, original gallery navigation after payment, and private targets absent after logout. No production deployment or new snapshot build was triggered by this implementation.

## Owner-defined creator presentation (#1468)

Creator publications accept a versioned owner manifest in the existing membership
resource JSON, with closed block regions, bounded editorial copy, style tokens
and external membership offers. Trusted auth/payment components retain their
handlers and authoritative values. Unknown fields, executable templates, CSS and
script sources are rejected. Old settings clients preserve the manifest when
omitted; updates use existing version locks, invalidation and publication fences.

Project presets and marketing belong to the producer. Node has neutral defaults
and no resource-id theme switch. Public/full projection and immutable artifact
retention remain unchanged. Contract and upgrade: [site-presentation.md](site-presentation.md).
Verification: 45 PostgreSQL/HTTP/Kubo and 56 payment cases, 21 focused
render/schema/shared-option checks, strict Vue types, 116 full browser captures
and a final 58-capture focused pass.
The editor/preview remain explicitly deferred in todo.md.

## Restricted owner HTML shells (#1470)

Owners can save html-shell/1 source in the existing presentation settings while
creator/1 remains the default. A bounded HTML parser checks permitted structural
elements, attributes, utility classes, text substitutions and unique trusted
slots. All source tokens must belong to the checked tree, preventing silent HTML
repairs. The renderer creates runtime VNodes without compiling owner source or
inserting raw HTML. App defines trusted blocks once for both layouts; login,
refund and payment dialogs stay outside the owner subtree.

Public/full projection, source invalidation, file cache keys, atomic publication
and retained immutable snapshots are preserved. Literal IPFS assets are retained
without directory traversal. Invalid saves preserve the previous manifest and
return a structured field/reason. No new table, worker or environment variable.
See [html-shell.md](html-shell.md), `examples/creator-shell.html`, and
[the implementation plan](plans/html-shell.md). Block editor and preview remain
explicitly deferred.

Verification: 50 PostgreSQL/HTTP/Kubo cases, 56 payment cases, 25 focused
presentation/render/shared-option cases, strict Vue types and 122 browser
captures across desktop/narrow JS/no-JS, including trusted crypto checkout from
an owner shell. Existing strict legacy pixel parity passed. API docs, security
route and database scalability inventory checks passed. No production deployment
or rebuild was triggered.


## Atomic snapshot source invalidation (#1478)

A combined post/attachment edit previously invalidated its resource twice in the
same database transaction. Source hooks now retain a weak transaction-scoped set
of invalidated resource IDs, incrementing each resource revision and enqueuing
its auto publication once per atomic commit. Standalone attachment changes and
later transactions retain their own invalidations; rollback persists neither
revision nor job. No schema migration or queued-job deletion is required.

The companion Microwave Girls #775 polls preparing website status independently
of the editor and list load, every two seconds. It does not change the publisher's
five-second discovery interval. Local PostgreSQL regression covers the real
attachment method plus Post hooks, standalone changes and rollback isolation.

Verification: 61 creator membership cases (including real PostgreSQL/Kubo) and
56 creator payment cases passed through `npm run test:creator-membership:docker`.
The first new regression exposed separate invalidation instances in the test's
hook-replacement/restart path; transaction identity is now shared across those
instances. No production update or publication was triggered for this fix.


## Creator social labels and post sharing (#1480)

The polished creator theme expands imported social host labels to Ko-fi, X,
Discord, Bluesky and Telegram while preserving custom authored names. Share is
an outlined button with a matching line icon and an animated bottom notification.
It copies directly to the clipboard and shows one bottom notification reading
"Copied to clipboard" for ten seconds, animating up on entry and down on exit.
Repeated actions restart the timer; missing/denied clipboard access shows an honest
English error notification. Reduced-motion preference disables animation, and
unmount clears the timer. No inline status or manual-copy field is added to cards. Shared URLs use the public
post selector on the creator domain, never the current full snapshot CID, and
remain usable before/after stable-domain cutover. The repeated locked-post note
is removed in the polished theme; legacy theme markup is retained.

Verification: strict creator Vue types and 17 focused presentation/share/snapshot
tests passed. The pagination browser flow verified 66 desktop/narrow JS/no-JS
captures, including copied/error Share notifications and repeated-click expiry and friendly labels seeded from
technical host names. Card, sidebar and narrow notification captures were visually
inspected. No production update or snapshot rebuild was triggered; deploy and
rebuild to publish these template/client changes.


## Weekly payment quotes and regional crypto help (#1483)

New direct-crypto quotes last seven days with a fourteen-day bounded observation
window. Existing stored quote amounts/deadlines remain intact. Checkout and its
loading state omit the automatic-monitoring deadline. Buying help puts Coinbase,
MoonPay, Ramp and Peer first, then eligible U.S. PayPal/Cash App/Venmo accounts.
See [the official-source audit](crypto-purchase-help-audit.md) for country, token,
minimum and withdrawal limitations and verification evidence. These are external
buying links, not a new fiat payment integration.


## Payment status alignment (#1486)

The checkout status indicator and label use one vertically centred flex row with
a fixed gap and a nonshrinking dot. This replaces inline baseline positioning,
which placed the dot below the label's visual centre. Desktop/narrow checkout
status captures are included in the membership browser workflow.


## Discounted membership plan emphasis (#1489)

In the polished theme, a six-month option with a positive saving displays its
monthly-equivalent total struck through beside the actual price, followed by a
Discount/savings badge. The existing tariff comparison drives the display; no
prices or selected option change. Desktop/narrow plan captures cover $24 vs $20
and absence of a struck-through price for the regular monthly option.

## Separate creator page description (#1498)

Site branding accepts optional `displayDescription` (up to 1000 characters),
independent of `seo.description`. Omitted fields preserve existing branding;
explicit empty text hides the profile paragraph. Public resource data and both
snapshot variants use the visible override, with the previous group/SEO fallback
for publications without it. SEO metadata generation stays independent. Branding
changes use the existing automatic publication invalidation path, without a SQL
migration. Deploy this contract before the cabinet's Page description editor.

Verification: 79 creator-membership checks passed with disposable PostgreSQL and
real Kubo, including settings omission/clearing, automatic rebuild and rendered
HTML with independent SEO. All 57 payment checks passed. API docs generated and
security route inventory verified unchanged. The dependent cabinet's desktop and
narrow settings workflow passed with 16 reviewed screenshot captures.


## Scheduled Local Publishing: Node Queue (#1524)

The localClient module stores one PublicationJob per social account destination.
Five owner-scoped operations schedule/list/claim/report/cancel frozen public local
post snapshots. Existing API keys require publishing:local and user group rights;
provider credentials never enter node job records. Claims lock due rows with
SKIP LOCKED, recheck source access and never requeue processing work.

Owner/request identity is unique; repeated create and identical result reports
are idempotent. Only queued jobs cancel. Ambiguous results remain needs_review
or processing for explicit owner resolution with the original claim token.
Media snapshots contain immutable public HTTPS IPFS references; private or
unsupported attachments are rejected instead of silently omitted.

Verification: 16 focused checks passed against disposable PostgreSQL, covering
concurrent create/claim, skipping an independently locked row, owner/source
authorization, snapshot replay after edits,
result conflicts, cancellation and crash/no-requeue behavior. All 17 local
publishing tests, including a real-post HTTP scoped/disabled-key flow, passed in
isolated Node 22/PostgreSQL/IPFS Docker. Client PR #2 adds 30 passing tests and
browser checks for scheduling, cancellation, lost acknowledgements and review.

Broad Docker validation was completed in segments: 602 successful checks before
an existing gallery fixture exception; the remaining 47 files produced 236
passes, 8 pending tests and one stale SSR assertion. Both gallery failures were
reproduced on clean origin/dev. The fixtures now use component initial state and
the existing lazy-load SSR contract, preserving original-media checks; their six
unit cases and the focused content-list integration case pass. The monolithic
command was not rerun after these test-only corrections. Real provider smoke
remains an explicit release gate.


## Native Private Outbox Composition (#1524; client #4)

The node composer now accepts new text and caller-owned uploaded image storage
IDs, explicit multiple destinations and optional delayed time. Omitted time means
now with stable replay identity. A designated ordinary closed native channel is
created lazily with deterministic owner/marker checks; the experimental encrypted
private-group protocol is not required. Native static-account reuse and partial
initialization recovery preserve one owned group across retries. Foreign name
collisions are rejected rather than adopted.

One native source post and all destination jobs commit atomically using a trusted
internal createPost callback on its own transaction. Storage and native-group
operations occur outside the transaction; the callback only writes prepared jobs.
Compose identity/hash/index use the existing unreleased PublicationJob table,
with non-dropping additive model sync. No new Group/Post schema is introduced.

Read-only outbox listing shows owned local unencrypted sources without any jobs
as unscheduled drafts. It never assigns accounts/time or resurrects cancelled
history. Unsupported sources are unavailable per item. Explicit draft activation
locks the source, rejects unsaved text/image edits, verifies content identity and
creates jobs once. Other private/encrypted/imported/foreign sources remain blocked.
Payload image metadata includes storageId and size; native plaintext CID privacy
is retained. Managed outbox URLs may be local HTTP, with provider-specific public
URL requirements enforced separately. Compose needs publishing:local and
assets:write, which supply native group and save-data permissions.

Verification: 24 checks passed in an isolated Node22/PostgreSQL/Kubo fixture with
DATABASE_POOL_MAX=1: 17 queue/model/auth checks, one existing real HTTP post flow,
and six real outbox scenarios. Evidence covers actual multipart upload/replay,
parallel same-key multi-destination composition with one source/two jobs, frozen
replay after source edits, private claims, explicit draft activation/races, job
failure rolling back source creation, unsupported item isolation, native account
recovery, foreign namespace/assets, required scopes, and additive model sync
preserving old jobs. API docs and security/scalability inventories were regenerated
and checked. No credentialed provider publication is claimed by these tests.

Final private-outbox integration: another 62 native group/private-group/bootstrap/
API regression checks passed in isolated PostgreSQL/Kubo. The dependent client
passes 55 host and Node22 Docker checks. Actual-node browser verification covers
image upload, closed source persistence, lost-response replay without duplication,
multi-network batching, delayed jobs, unassigned native drafts and cancellation.
The default minute worker first claimed after 60,006 ms. Desktop/mobile captures
were reviewed. Provider endpoints were injected; real-account smoke remains open.

Queued jobs also support explicit immediate claim by jobId, preserving ownership,
account and source checks while bypassing only that job's schedule. The client
serializes the manual action with automatic work and permits it while paused.
Verification: 18 queue/auth Node22/PostgreSQL tests, including concurrent immediate
claims, future/foreign/wrong-account restrictions and no fallback to another job;
58 client tests and reviewed desktop/mobile browser click flow with mocks.

## Microwave Girls queue contract (#1526)

The local publication queue accepts Twitter and Rule34 destinations. Twitter
sensitivity is an optional strict boolean (false remains explicit); Rule34 has
required typed tags/source/rating metadata. Compose-only producer references
identify one Girls receipt and one destination, with a server-computed canonical
SHA-256 digest binding frozen text, ordered storageId/MIME, network/account and
sorted target fields. Producer metadata is nullable additive unreleased model-
sync state; existing jobs and non-producer compose replay hashes are preserved.

Outbox GET returns authenticated ownerId without extra scopes. Owner-intersecting
job lookup supports at most 100 distinct IDs and exact composeKey recovery under
normal pagination/indexes. Rule34 result URLs allow only the fixed canonical
post-view query matching the confirmed numeric remote ID and Rule34 network;
other result URLs retain their credential/query/fragment restrictions.

Verification: 31 checks passed in a fresh isolated Node22/PostgreSQL/Kubo stack
with a one-connection pool: 23 queue/model/auth checks, one real HTTP post flow
and seven outbox scenarios. Checks cover producer replay/conflicts/digest,
explicit false sensitivity, strict Rule34 metadata/result URLs, owner-isolated
ID/composeKey lookup, additive producer-column preservation, old compose hashes,
real upload, claims/results, private group rules and transaction rollback. API
docs generated; security route and database scalability inventories checked.
A prior warm-fixture rerun hit the existing 60-second HTTP test timeout; a fresh
fixture passed without relaxing timeouts. No live Twitter/Rule34 publication is
claimed, and the broader unrelated full suite was not rerun for this slice.

### Expanded Girls networks

The same node contract now supports Bluesky, Discord and Telegram. Typed targets
freeze optional sensitive boolean plus Discord channel/guild snowflakes or
Telegram signed chat ID/@username. IDs remain strings and explicit false remains
part of the payload/digest. Credentials, extra fields and arbitrary target URLs
are rejected. Ordinary Bluesky AT URIs use the existing opaque 500-character
remoteId; no model/schema widening or new result-query allowance is introduced.

Verification: 34 checks passed against Node22/PostgreSQL/Kubo with pool max 1
(25 queue/model/auth, one existing HTTP flow, eight private-outbox scenarios).
Added coverage exercises each new network's narrow-scope compose/replay/claim/
result flow, valid/invalid typed IDs, owner filters, false sensitivity, AT URI and
500-character result boundaries and unchanged credential/query restrictions.
API docs generated, security/scalability inventories and diff checks passed.
No live provider sends were made. Existing schema and payload compatibility are
preserved; broader unrelated tests were not rerun for this contract-only slice.


## Selected private group queue sources (#1528)

GeeSome is the sole queue boundary between producer applications and local social
executors. Owner-authorized sources GET lists ordinary closed local channels
(including empty groups) with latest nondeleted post time. Stable source POST
creates one native channel per owner/request key and recovers retries. Compose
may explicitly select such a group and enqueue network-only destinations without
local account IDs; direct posts remain unassigned drafts.

The client selects group/network/account routes. Bounded group filters apply to
job/draft reads and atomic claims. Supplied routes are authoritative even for
already bound jobs; disabled or mismatched routes cannot dispatch them. Only
unbound jobs resolve missing account and Discord/Telegram channel/chat defaults
under the claim lock, preserving authored values and SFW intent. Source privacy
and edit authorization are rechecked before any claim is returned. Original
producer intent digests never change; providers and Girls callbacks are not called
by the node. Results remain in the existing owner/claim-token job table; there is
no second queue, automatic replay or additional schema migration.

Verification: 39 focused queue/auth + real HTTP/outbox tests pass with Node22,
PostgreSQL and Kubo (`/tmp/geesome-group-sources-node-39.log`). They cover source ownership/private eligibility, empty groups/date listing, source
idempotency/concurrency, selected group filtering, network-only binding, authored
target/SFW precedence, source drafts, route disable/mismatch, source revocation
and single claim across concurrent consumers. API documentation generation and
security/scalability inventory checks pass. Deployment order remains node first,
then the matching producer and local executor. No live social posts were sent.

## Provider-ready social images before queue acceptance (#1529)

Opted-in compose intents freeze `mediaPolicy:"social-images-v1"`. Owned original
JPEG/PNG/WebP files stay in the ordinary private source post; independent jobs
receive prepared JPEG refs. Node preparation validates every destination text and
image count first, then decodes/auto-orients/flattens white and fits a bounded
4096-edge quality/resize ladder to Bluesky 2,000,000 bytes, Discord 8 MiB or the
other current adapter 10 MiB caps. Input is bounded to 64 MiB/40 million pixels;
animation, format mismatch and damaged images fail before source/job acceptance.
Original files are never replaced and no background conversion scheduler exists.

The completed-only owner/source/profile cache reuses existing Asset and asset
idempotency tables with a server-only namespace. It verifies owned, undeleted
Content and valid JPEG/byte metadata; deterministic bytes/CID uniqueness handle
concurrent requests. No pending reservation or schema change is needed. Cached
foreign assets are rejected and repaired through owned derivation. Source group
privacy is rechecked under a row lock inside the final post/jobs transaction so
privacy changes during preparation roll back the complete acceptance.

Prepared manifests freeze policy, original refs and a canonical prepared-media
digest. Producer digests retain the original authored intent, allowing Girls to
verify original uploads and prepared refs independently. Old compose requests and
receipt retries omit the policy and preserve their exact old hashes and media
semantics. Completed compose replay returns original jobs before media work.

Verification: 51 queue/auth/image/HTTP/outbox tests pass against Node22, fresh
PostgreSQL and offline Kubo (`/tmp/geesome-social-images-node-51.log`). Fourteen
existing imageOptimizationUnit/imageWatermark/preparedImage checks also pass
with default encoder behavior (`/tmp/geesome-social-images-default-compat.log`).
Coverage includes real PNG/WebP/transparency/orientation/dimension/noise-cap
fixtures, all eight destination limits, deterministic manifest/encoder checks,
and PostgreSQL/Kubo source preservation, durable profile reuse, atomic compose
replay/races, original-draft activation, no partial jobs on media/text failure,
producer/route digest preservation, foreign cache rejection and privacy-race
rollback. API docs and security/scalability inventories are aligned. Live provider
compatibility remains a separate account-level check; no social publication was
performed by these tests.

## Restart-interrupted content-list renders (#1554)

Owned static-site render queues with replacement receipts or frozen source
snapshots can recover from `node-restart` through a bounded, idempotent endpoint.
Unverifiable legacy renders are refused unless an exactly correlated saved
result can be adopted. The original queue/input and old operation remain
available, new attempts keep durable interrupted-receipt snapshots, and saved
replacement revisions are adopted before rerendering. Only accepted recovery
queues are processed. See the static-site module overview for rollout and
consumer verification requirements.

Verification: 25 focused PostgreSQL/helper cases passed. The final-source
Node 22 Docker image passed all 62 static-site, image optimization, restart
recovery and async-operation batch cases with isolated PostgreSQL and Kubo.
The image's 497 application/new-test files matched the workstation fingerprint
`ed773977eeef37530a8d369adad98284f5b757fedc07321e0f19d7c8e4a4175e`.
API docs generation and the security route inventory passed. A separate broad
Docker run of the earlier implementation snapshot reported a two-node chat
attachment failure; it is not a passing final-source full-suite result and its
baseline cause has not been established.


## Bounded storage admission and replacement receipt reads (#1563)

HTTP writer admission is bounded to three seconds and abandoned waits never run
a late writer callback. Existing authorized matching replacement receipts bypass
writer admission; new snapshots retain the inner shared fence. Accepted and
detached writers keep full-lifetime GC protection. Opt-in bounded storage-fence
events distinguish pool wait, lock wait and hold durations with safe correlation.
No schema, request-key or existing-receipt migration is required. Durable worker
stages and reserved GC scheduling remain tracked follow-up work.


## GC-safe pinned imports (#1566)

The backend consumes storage-only library commit f990ffd from the existing
420754a consumer base. Kubo file, directory and JSON DAG-CBOR imports pin during
import and confirm a matching recursive root before returning. RPC deadlines and
fence-loss signals cover import and confirmation. Existing CIDs, immutable
publication and explicit retirement policy are preserved. Application exclusion
remains for MFS and reference/deletion races; no new lease framework is added.

Verification: library 52 passing / 2 pending; final affected-path Docker suite
49 passing / 3 pending, including native GC concurrency and pin confirmation.
The first broad run's three old admission expectations were updated and passed;
an unbounded multipart fixture wait was corrected and passed. Two chat attachment
failures reproduced independently on the pre-change admission source.

## Retained external gallery links (#1557, follow-up to #1554)

Guarded restart recovery can establish an explicit external-link hold before
render admission. The original deletion policy stays frozen; ordinary cutover
and archive proof still apply, and finalization completes with retained originals
without admitting retirement. Reserved owned revisions keep the old Page public
after the active binding changes. Terminal retained receipts protect originals,
previews, manifests and archives against other cleanup jobs. No release API is
introduced.

Control locks use a separate bounded two-connection pool with replacement-level
reentrancy; application connections remain available for SQL, including concurrent
recoveries with a two-connection application pool. The existing global render
advisory identity is preserved. Source and replacement reads reuse an active
recovery transaction, and retained MFS operations have bounded cancellation-aware
RPCs. See the module overview for rollback restrictions after the first hold.

Verification: 82 affected cases passed on the final functional Node 22 Docker
snapshot with an application pool of two, isolated PostgreSQL and Kubo. This
includes real old Page/client-data/image/preview HTTP byte checks after cutover,
archive/source preservation, repeated recovery/finalization, cleanup reload,
cross-replacement holds, control lock loss/reentrancy and unchanged ordinary
retirement. The 501 application/test files matched fingerprint
`3ef233ddc08fee68c3d74af111c2e77b0bda041c0756492550c6164e21d73b1d`;
subsequent edits only aligned API comment documentation. Focused PostgreSQL and
hold/RPC tests also passed (29 cases). API docs and the security inventory passed.

## Interactive uploads during storage cleanup (#1568)

Cleanup batches wait for real writer inactivity and empty foreground queues;
healthy disks no longer force GC by receipt age or explicit retry. Replacement
receipts expose separate waiting, retirement and native-GC timings. Multipart
uploads use bounded persistent local staging and ordinary async receipts, then
execute under the existing deletion fence. Restart resumes unstarted jobs and
quarantines unknown imports without replay. See [operations and rollout](storage-idle-gc-uploads.md)
and [implementation/verification plan](storage-idle-gc-upload-plan.md).


## Canonical publication content type (#1581)

Publishing uses required top-level contentType sfw/nsfw, freezes it on jobs and
binds it with digest v6. A shared network-independent helper rejects only
NSFW content in SFW destinations. Server adapters derive provider settings at
send time. Internal target classification and alternate endpoint dispatch are
removed. The forward-only migration preserves historical identity and outcomes,
blocks unreviewed alternate endpoint loss and holds pre-v6 jobs for explicit
reconciliation instead of automatic resend. See the module content-policy guide
for coordinated rollout and backup recovery requirements.

## Publication destination groups (#1584)

Added owner-scoped named groups of ordered destination IDs, bounded catalog,
idempotent creation and revision-checked updates in both publication namespaces.
Groups hold no credentials, support repeated networks, and never mutate jobs or
individual destination settings. New table uses model sync; see the module's
[destination group contract](../app/modules/socNetPublishing/docs/destination-groups.md).

Validation: 83 targeted publishing/provider/image/migration tests pass, including
real PostgreSQL group concurrency and owner isolation. API docs, route-security
and database-scalability checks pass. TypeScript reports existing project errors;
no errors reference the new group implementation or tests.

## Stored server destination settings (#1587)

Added owner/manage-only policy and activation revalidation using encrypted stored
credentials. Exact safe catalog snapshots prevent stale endpoint/account edits;
provider identity and endpoint are reverified without publication. The settings
operation never changes jobs, source or credentials. Both namespaces share the
authorization. Fifty targeted PostgreSQL/API tests pass; API documentation and
security route inventory checks pass. Live activation requires a deployed Node
and an explicitly supplied management key; no production publication was tested.

## Social statistics (#1596)

Added daily UTC post and destination/group snapshots, owner/client-bound ingestion, bounded summary/history and server refresh through `socNetAccount.getStatistics()`. No credentials enter the statistics module; no publication worker changes. See [module docs](../app/modules/socNetStatistics/docs/overview.md) for provider coverage and validation.

## Destination activity and Discord audience (#1599)

Added rolling confirmed publication counts on every destination, approximate shared Discord guild audience/presence through socNetAccount, canonical guild history and typed read outcomes. Confirmation replay cannot move publication time. See [statistics module docs](../app/modules/socNetStatistics/docs/overview.md) for migration and validation evidence.

## Social collectors and Telegram settings login (#1602)

Added owner/key-bound phone/code/2FA login using telegramClient, safe user-account selection per Telegram destination, and exact historical message reads through socNetAccount. Patreon observations now accept total/paid members. 95 focused tests passed; see [module overview](../app/modules/socNetStatistics/docs/overview.md) for security boundaries and validation limits.

## Website account and payment summary (#1605)

Owner-only `GET /v1/membership/admin/:resource/summary` counts all invoices and invoices with a recorded payment (including refunds), independent of history pagination. Known site accounts combine distinct invoice readers and durable Google site-account records. Successful logins retain the site relationship; startup preserves existing browser sessions before cleanup. Pre-tracking expired or logged-out non-paying readers cannot be reconstructed, so account coverage is explicitly `known`. A new model-sync table requires no existing-table migration.

Verification: disposable PostgreSQL `test/payments/site-summary.spec.ts`, API documentation generation and security route inventory checks. Deploy this API before the consuming website card.

## Saved account and wallet balances (#1608)

Owner-authenticated `GET /v1/payments/admin/:resource/balances` reads only persisted user credit, payment balance checkpoints and wallet snapshots. Paginated rows separate accounts, networks and assets; unknown amounts stay null. Wallet amounts are historical operation-block observations, not live balances. A failed later snapshot preserves the prior amount with an error; older blocks cannot overwrite newer observations.

Payment observations already retain account checkpoints. Verified collection receipts now record sender/recipient balances at the receipt block, including the sender's native gas balance for token transfers. Captures are idempotent per journal event and cannot alter the confirmed transfer outcome. Existing pre-snapshot history is not fabricated. No periodic balance poller, new timer, model or migration is introduced. External wallet activity is outside this event history.

Verification: disposable PostgreSQL owner-balance and managed-payment suites, worker lifecycle tests, API-doc generation, security route inventory and scalability inventory. Deploy alongside the Microwave Girls saved-balances view.

## Destination posting intervals

Owner-scoped schedule settings expose nullable defaultDelayMinutes on every destination.
Supported intervals are 10/30/60/120/240/480/720 minutes; null preserves producer fallback.
Compare-and-set updates allow exact retries and reject stale writes. Registration and
account changes preserve settings. Existing jobs are unchanged. Deploy the additive
20261113000000 migration before updated code; rollback may drop only these defaults.

## Retired destinations in statistics (#1636)

Audience cards now select only enabled publication destinations before pagination
and publication-count loading. Removing a local account retires its audience cards;
posted receipts and saved audience/post history remain readable. Discord shared
destination counts also exclude retired routes while preserving shared guild
measurements. All 17 focused social-statistics tests passed against a disposable
PostgreSQL database, including history retention, re-enabling and pagination.

## DeviantArt statistics and renewed consent (#1638)

Added server-side watchers and per-deviation views/favourites/comments through
fixed official API endpoints. OAuth requests browse for new/reconnected accounts.
Expired credentials reuse the locked publication refresh-token rotation; reader
identity checks cover both authenticated user and deviation author. Permission
failures return reconnect_required without discarding stored measurements.
See the statistics module overview for OAuth and metric semantics.

### Immediate native group publication

The owner-authorized `POST /v1/user/social-publications/:jobId/publish-now`
(and legacy local-publications alias) executes one queued native group job.
It bypasses its date and random delay while preserving validation, destination/job
lock order and the persisted-post recovery protocol. Client/server-provider and
already claimed jobs cannot be submitted through this endpoint.

Verification: PostgreSQL native publication suite covers future jobs, concurrent
requests, owner isolation, disabled destinations and permission rejection; route
checks cover scopes and group management on both aliases.

## Leading API version normalization (#1666)

The API request adapter strips only the leading `/v1/` path segment. Unversioned
IPFS gateway CIDs and later path/query values containing `v1/` remain byte-exact;
versioned routes still receive their existing module-relative paths. This repairs
registered immutable roots whose CID ends in `v1` without changing storage
permissions, route registration or content identity. Real loopback GET/HEAD tests
cover root and asset paths plus embedded path versions and query strings.


## Durable asynchronous prepared-image uploads (#1668)

Prepared JPEG/WebP bundles now enter bounded private staging through the existing
operation infrastructure. `async=true` returns a durable source/bundle-bound
receipt; owner-scoped hash lookup recovers a lost acceptance reply. Storage
execution is outside the receiving request's admission deadline. Synchronous
responses remain compatible. The separate `prepared-image-upload` module prevents
older ordinary-upload workers from importing or deleting the four-file format.
Staging quotas cover both upload kinds; pending/unknown prepared work holds its
source references, survives operation retention and yields cleanup priority to
foreground storage work. Interrupted imports remain unknown without automatic
replay; permissions, source identity, watermark, file integrity and quota are
rechecked before import.

Verified: 48 real PostgreSQL/Kubo image/upload/retirement tests and 29 focused
validation/async-operation tests. API-doc generation, security route inventory and
database scalability inventory pass. The unrelated full backend suite was not
repeated for this slice. No schema migration is required. Before rollback to an
older release, pause admissions and drain prepared work or preserve its queue and
staging for recovery on the newer version; older quota accounting does not include
the new module. Registry publication waits for the user-owned release merge.
