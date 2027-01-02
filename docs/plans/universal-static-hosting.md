# Universal static IPFS hosting through Docker sites

The [original design](../../planning/plans/static-hosting-design.json)
and [roadmap](../../planning/roadmap.json) separate the proposed protocol
from the [implemented registry](../../app/modules/staticSiteGenerator/docs/overview.md#independent-hosting-registry).
Only enrollment and scoped authorization primitives are implemented in stage 1.
The remaining sections describe the intended contracts for later stages.
No deployment or public serving is authorized.

[Boundary](#boundary) · [Enrollment](#enrollment) · [API](#api) ·
[Admission](#admission) · [Release protocol](#release-protocol) ·
[Delivery](#delivery) · [Synthetic checks](#synthetic-checks) · [PR sequence](#pr-sequence) ·
[Acceptance](#acceptance) · [Operations](#operations) · [Decisions](#decisions)

## Boundary

A publisher builds a complete public directory. An operator authorizes one
dedicated domain and publisher. Each subsequent trusted build supplies bytes
for that site. GeeSome verifies the exact directory and changes one durable
pointer. No group, feed injection, editor, IPNS key, custom server code,
per-CID human approval or per-site Docker configuration is involved.
The permission delegates execution of arbitrary first-party JavaScript on
that one origin. Treat an upload token as control of that website. Never host
secrets, paid snapshots or privileged services on it.

| Existing evidence | Boundary to preserve |
| --- | --- |
| [Compose](../../docker-compose.yml#L91-L104) and [sites nginx](../../bash/sites-nginx/sites.conf) | Optional loopback listener on a selected host port, nginx 8080 inside Compose, Docker DNS to web:2052. The Kubo gateway's published 8080 is separate. Keep default Compose unchanged. |
| [Domain query](../../app/modules/staticSiteGenerator/domains.ts) and [gateway](../../app/modules/staticSiteGenerator/domainGateway.ts) | Current eligibility binds a local public group, creator, active static ID and composition with feed. Editor directory identity matters for managed privileges. Existing route filters run before lookup. Adding JSON to those filters would change existing policy. |
| [Operator commands](../../bash/sites.ts), [owner verifier](../../bash/verifyOwnerSite.ts), [owner grammar](../../app/modules/staticSiteGenerator/ownerSite.ts) | Independent owner publication requires creator identity and approval of the exact composed root. Its grammar excludes JSON and leading underscore directories. Preserve managed, independent, owner, standalone and ordinary gateway behavior including restrictions on script execution. |
| [Archive driver](../../app/modules/drivers/upload/archive.ts), [content import](../../app/modules/content/index.ts#L1223-L1255) and [save-directory](../../app/modules/content/api.ts) | The archive path extracts before reporting size. A server-local path is unsuitable for remote CI. A generic content upload grants no deployment rights. Do not expose either operation to this grant. |
| [Storage lifecycle](../../app/storageLifecycle.ts), [pin proof](../../app/modules/staticSiteGenerator/contentListPublication.ts), [maintenance](../../app/storageMaintenance.ts) and [composition durability](../composed-site-durability.md) | Reuse fenced storage and explicit recursive pin checks where compatible. A composition walk with feed assumptions or a successful pin alone cannot prove this manifest. Extend every destructive cleanup path before enabling writes. |

The routing authority is the site registry. Resolve the authorized directory
root, never an archive CID, manifest ID or row number. Require one mode per
host. Reject missing or ambiguous bindings without trying another handler.
No DNS writes or gateway administration rights belong in publication grants.

## Enrollment

1. An infrastructure operator enables the optional shared profile once, fixes
   its loopback port and restricts ingress to a trusted TLS edge. Provision
   exact host routing and certificates at the edge per domain. No per-tenant
   Compose file, nginx fragment, container restart or reload. Reject wildcard
   onboarding. Require matching SNI and validated authority at the edge.
   Preserve the validated Host over an authenticated private hop or loopback.
   Block public bypasses to the origin, web, Kubo gateway and administrative RPC.
2. A local operator command assigns a site UUID, owner, canonical lower-case
   ASCII hostname and policy version. Staging will enforce quotas. Reject IP literals, public
   suffixes, ambiguous IDNs, trailing dots, ports, nested tenant domains and
   aliases. Verify exclusive control of a fresh registrable domain, including
   siblings, with no inherited cookies, previous workers or sensitive routes.
   Use maintained public suffix data and manual ownership review. Reserve the
   entire domain against cross-tenant reuse. Require a second domain for a
   second tenant. No domain recycling after revocation.
3. Prove control once using a random, single-use, time-limited DNS TXT challenge
   bound to site, hostname and owner. Verify via trusted
   resolver, record time and evidence digest, expire unused reservations.
   Check routing and TLS independently. Refuse enrollment if control is
   ambiguous. Suspend on transfer, expiry or lost control and require fresh
   operator verification on ownership or policy changes. Monitor renewal
   separately from releases. No per-release domain challenge.
4. Introduce a shared hostname reservation registry with unique canonical host,
   mode, owner and immutable target ID. Extend siteDomains in place under a
   binding-write pause. Keep one row per name and store proof and grants
   separately by site UUID. Check legacy collisions and reserved base domains,
   fail closed on conflicts and make both legacy and new bind/revoke paths
   participate in one transaction. Enforce exclusivity even with older writers
   using database constraints or disable them before opening enrollment.
   Never add a new public mode through a lookup miss. Roll out readers before
   writes. A revoked or conflicting reservation cannot fall through to legacy.
   Serialize binders on a common transaction lock before checking exact hosts. A legacy-only zone may keep existing siblings but
   cannot admit a universal site. An exclusive zone rejects every competing
   parent, child and sibling bind, including through legacy commands. A unique zone key protects concurrent reservations. Revalidate suffix
   data changes before admitting more names. Race both bind orders in tests.
5. The operator issues a separate expiring credential bound to site ID,
   publisher identity, grant version and scopes. Store a verifier only, return
   the secret once and redact it at every layer. Keep independent operator
   authority for enrollment, rotation, quota changes, emergency suspension,
   rollback and retirement. Rotation invalidates old workers. Revoking a grant
   stops writes. Revoking a site also stops reads and invalidates every grant.

## API

Proposed TLS-only control origin, distinct from all website hosts. Prefix
`/v1/static-sites/{siteId}`. Use a separate bearer audience and middleware.
[Existing integration scopes](../../app/modules/api/integrationScopes.ts)
do not express this contract. Never promote this credential to a user token,
legacy API key, general upload or token-only handler. Deny cookie auth and
browser cross-origin control. Match the path, grant, owner, release and site
on every operation including receipt lookup. No arbitrary URL, path, CID,
redirect destination, storage command or tenant override.

| Operation | Input | Result |
| --- | --- | --- |
| GET /state | site read scope | Current release, root or null, monotone generation, policy version and source watermark. Opaque foreign IDs return 404. |
| POST /releases | stage scope, Idempotency-Key, JSON with ordered source sequence, opaque source revision, archive SHA-256 and length, canonical manifest digest, expected generation and current CID or null | 201 durable receipt with server release ID, state, expiry and upload path. Initial state requires generation zero and null CID. |
| PUT /releases/{id}/archive | stage scope, Idempotency-Key, fixed digest and bounded ZIP body | 202 after durable staging. Replay returns the existing operation. Partial writes are invisible. Resume by checking the receipt and resending whole bytes only when permitted. |
| GET /releases/{id} or GET /receipts/{key} | read scope | Status, safe failure code, counts, digest, candidate directory CID, proof time and activation result if present. No bearer secrets or local paths. |
| POST /releases/{id}/activate | activate scope, distinct Idempotency-Key, expected generation, expected current CID and validated candidate digest | 200 committed or unchanged with previous and current IDs, CID and generation. Only a ready release of this site can switch. |
| POST /releases/{id}/cancel | stage scope, Idempotency-Key | Cancel pending work and fence its worker. Never delete an active or retained root. |

Use separate local operator commands for status, revoke, suspend and
`rollback(site, retainedRelease, expectedGeneration, key)`. An authorized publisher can stage, read and activate releases for one site. No general rollback or arbitrary pin
rights. Automatic rollback, if authorized later, must be limited to undoing
the caller's exact most recent failed activation to its recorded predecessor.

Use a fresh opaque key per mutation, including upload, cancel and rollback.
Make (site, publisher, key) unique across operations. Include operation, target,
expectations and digests in the canonical request hash. The receipt lookup
requires that same publisher identity. Keys are correlation IDs, never
credentials. Redact them from request logs. Reserve a single upload lease
under the release row before reading bytes. Concurrent replay returns pending
without a second writer. Reject a different key while the lease is live.
After expiry only a new fenced attempt on the same receipt may install sealed
bytes. Isolate temporary paths per attempt and discard late writers.
Cancellation invalidates both upload and validation leases atomically. Authenticate before replay. Return the original result for the
same request, 409 for conflicting use or stale generation, 401/403 for invalid
or revoked rights, 413 for limits, 422 for invalid trees, 429 with Retry-After
for pressure and 503 for unavailable proof or storage. Keep tombstones beyond
the retry horizon and reject expired keys. Poll with capped jitter, deadline
and cancellation. On a lost response query the same receipt and current state
before retrying. Never infer a failed activation from timeout.

## Admission

Pilot starting limits for measurement, independent of the owner verifier.
Start with one staging job per site, two workers per node, 64 MiB archive,
128 MiB expanded, 8 MiB per file, 1 MiB per HTML document, 4096 entries
including directories, depth 8, path 240 ASCII bytes, 100:1 expansion cap,
60 seconds for upload and five minutes for validation. Reserve staging bytes,
retained bytes, file count and worker slots before accepting a body. Count
actual streamed bytes, enforce per-site and node budgets across processes,
bound queue and temporary disk, propagate aborts and reject overages. Check
edge, multipart or raw-body, proxy timeout and storage limits together.
Measure boundary cases using synthetic directories before adopting limits.

- Use a new bounded staging adapter. Parse ZIP entries into a private
  non-executable directory. Reject encryption, unsupported compression,
  malformed or inconsistent headers, duplicate names, case collisions,
  links, devices, absolute paths, backslashes, dot segments, hidden files,
  reserved names and file/directory conflicts. Enforce limits during expansion
  even if headers lie. No recursive unpacking. Seal before verification.
- Require root index.html. Use one canonical path grammar for manifest,
  importer and HTTP. Validate UTF-8 documents, JSON syntax, binary signatures,
  MIME and every relative reference required for navigation and assets.
  No external fetches. Reject forbidden active content and unexpected files.
  Compare sorted path, byte length, digest and type records against the
  declared canonical manifest digest. Keep transport metadata outside the tree.
  An uploaded manifest.json is an ordinary file and cannot authorize itself.
- Import the sealed directory using fixed UnixFS options and stable ordering.
  Reject links and unsupported node types. Compare the entire resulting local
  DAG, every file's bytes, names and lengths with the admitted manifest.
  Reuse [offline proof primitives](../../app/modules/staticSiteGenerator/composedProof.ts)
  for dag/stat, trailers and bounded offline ls and cat. Prove locality before
  a pin request could fetch missing bytes, then verify the recursive pin and
  repeat the offline proof. Test a missing local leaf with a peer able to
  provide it. A network-repaired tree must not pass the initial check.
  Never publish a partial tree. Require deterministic repeat imports for the
  same bytes and importer version. The final CID lives outside its own input.

## Release protocol

Store independent site state, grants, immutable release records, operation
receipts, durable jobs and root holds. Record publisher, source sequence,
source revision, digest, importer and policy versions, root CID, counts,
proof, timestamps and reason codes. Use a short database transaction for
each state transition. Never hold SQL row locks or transactions across
upload, Kubo I/O or polling. Session advisory locks deliberately span storage
I/O. Require PostgreSQL and a working shared/exclusive fence at startup.
The [non-Postgres branch](../../app/storageLifecycle.ts#L203-L218) cannot
protect these writes. Disable the mode if the fence is unavailable.

1. Reserve a receipt and quota. Move through reserved, staged, validating,
   ready and active. Failed, cancelled, expired and superseded attempts retain
   outcomes. Claim jobs with a lease and fencing token. Retry only resumable
   stages. A replaced worker cannot commit. Check grant epoch, expiry, site
   state and policy at intake, claim, ready transition and switch.
2. Stage outside the storage fence. Journal the import intent before Kubo
   writes. Hold the existing cross-process storage exclusion from first
   unpinned write through child completion, pin, full local proof and durable
   pending hold. Use shared mode for import and proof. Call assertHeld before
   and after I/O and at the durable transition. Require the active fence
   identity in the commit protocol. If the lock session is lost, abort and
   reacquire a fresh lease and repeat all proofs before recovery. On
   timeout drain children. Lost fence, unknown pin state or a crash between
   pinning and recording the CID puts the intent in quarantine. Reconcile
   on restart before destructive maintenance. Never blindly unpin.
3. Immediately before activation revalidate the proof under the storage fence.
   Completing ready ends the validation lease. Activation takes a separate
   expiring claim with its own fencing token before proof. Lock the site,
   grant, release and receipt in a consistent order at commit. Compare
   owner, grant epoch, site revision, policy, expected generation and CID,
   live lease, proof and source freshness. Commit current pointer, generation,
   prior hold, new hold, receipt and audit event atomically. A loser gets 409.
   An absent previous release is valid only on initial publication.
4. Enforce a monotone source sequence per site, independent of upload
   completion order. Bind each value to an immutable revision and artifact
   digest at reservation. Reject conflicting reuse. At activation compare
   against the committed watermark and latest authorized reservation.
   Reject superseded attempts and older sequences, including
   after a restart. A late retry retains its original key and expectations.
   A newer identical CID advances the watermark and generation but needs no
   pointer change or duplicate pin. A replay changes nothing. Rollback advances
   generation without reducing the high watermark. Thus A → B → A cannot
   authorize an old request for A.
5. Protect current, staging, rollback and in-flight read holds across sites
   and other storage users. A Kubo pin is not a reference counter. Keep at least
   the last verified predecessor and all roots needed by the asset grace
   window. Candidate policy for staging is 24 hours and for rollback seven
   days, subject to quota and separate timing approval. Reject a release before switch
   if guarantees cannot fit. Never silently evict protected roots.
6. Start with explicit retirement only. Acquire exclusive mode directly for
   retirement and GC. Never upgrade an existing shared fence. Recheck
   cross-module references, worker leases, replica policy and current pointers
   before unpin. Abort on incomplete inventory, missing descendant, timeout
   or uncertain ownership. Include pending and retained roots in the GC
   preflight and block bypassing maintenance paths. Reconcile orphan jobs,
   staging directories, holds and pin drift with bounded reports. A single
   node remains a failure domain even with a verified pin.

## Delivery

The trusted edge rejects missing, duplicate or conflicting authority, absolute
targets, invalid ports and SNI mismatches before normalization. Strip
credentials, cookies, forwarded headers, method overrides and untrusted
response-kind headers. Forward only validated host, original path and the
small validator allowlist. Reject ambiguous paths before any proxy rewrites.
An edge unable to preserve that contract fails onboarding.

At the shared listener, resolve one canonical host and mode before choosing
the route grammar. Keep legacy authorization and behavior intact. For the new
mode take one coherent read of enabled site, policy, generation, root and
manifest. Acquire a read hold for that version. Resolve only manifest entries
beneath the selected local root. Never accept arbitrary gateway or remote
paths. On an unknown or revoked host return 421, unavailable storage 503 and
unknown entry 404. Reject methods other than GET and HEAD with 405. Errors
are no-store. Recheck eligibility before sending headers, including redirects,
HEAD and conditional responses. Bound and cancel streams on suspension.
Already delivered bytes cannot be recalled.

| Path | Response contract |
| --- | --- |
| / and /guide/demo/ | Serve the exact directory index as text/html with UTF-8. Missing slash returns local 308 only for a proven index. Preserve query at nginx, never interpolate an upstream URL. No listings or SPA fallback. |
| /_assets/demo.hash.js and .css | text/javascript and text/css with UTF-8. Same-origin modules only. Allow the leading underscore in this segment explicitly. |
| /data/v1/sample.json and /data/v1/manifest.json | application/json with UTF-8 and nosniff. No JSONP. Directory /data/v1/ never lists files. |
| /robots.txt and /sitemap.xml | text/plain and application/xml. Reject active XML, DTD and stylesheet instructions. |
| Images and fonts | Allow signed-off static types such as image/png, image/jpeg, image/webp, image/x-icon and font/woff2 after byte checks. Reject SVG by default until an isolated policy is reviewed. Use a raster icon or surface a build incompatibility. |

Use slash-separated ASCII segments starting alphanumeric with dots, hyphens
and underscores inside, except the reserved asset directory above. Reject
percent escapes for this initial grammar, controls, empty interior segments,
backslashes, traversal, special indexes and ambiguous extensions. Reserve
`/api`, `/v1`, `/_sites`, `/ipfs`, `/ipns`, `/content-data`, `/feed`,
administrative and health prefixes at the root, case-insensitively. Strip
query before lookup. For the first version ignore Range and send the full
200 representation. HEAD returns matching headers without bytes. Keep the
other modes' partial response semantics intact.

[Current nginx](../../bash/sites-nginx/sites.conf#L67-L106) forwards Range
and hides upstream cache, CSP and resource-policy headers. For this mode
ignore Range in the backend and disable proxy-generated partial responses.
Generate authoritative headers at nginx from the trusted response kind.
Disable automatic validator conversion outside authorized backend responses.
Test the wire at nginx and again at the edge for 200, HEAD, 304, redirects,
4xx and 503. Require no unexpected 206 or 304, correct CSP and resource
policy, no-store on failures and unchanged legacy status and headers.

Use a separate internal response kind. The public backend must never grant
executable HTML by itself. Isolate the internal dispatch on trusted ingress
and preserve restrictive direct gateway headers. Only sites nginx may lift
the fallback sandbox for the validated kind, 200 and exact HTML MIME.
Do not trust headers from files. Bind MIME to the approved path even when a
file CID already has other [content metadata](../../app/modules/content/index.ts#L1538-L1596).
Strip Set-Cookie, redirects and permissive CORS. Set nosniff, no-referrer,
same-origin resource policy and a restrictive document CSP. Start with
default-src 'none', script-src 'self', style-src 'self', connect-src 'self',
img-src 'self', font-src 'self', worker-src 'none', object-src 'none',
frame-ancestors 'none', base-uri 'none' and form-action 'none'. Block workers,
embedding, remote scripts and inline script execution. Verify the policy with synthetic script,
stylesheet and blocked inline payload fixtures. Never relax the shared viewer CSP.

Bypass CDN caching by default. Stable HTML, JS, CSS and JSON use private,
no-cache, must-revalidate. Include site, generation, policy version, path,
MIME and byte digest in the ETag. Return 304 only after a fresh authorized
lookup with matching validator. Preserve the correct policy on revalidation.
Change policy and generation together to force a new 200 even for identical
bytes. Reject cross-host validators. Disable stale-on-error at every layer.
Before switching forward, check that the new manifest carries forward
the prior immutable assets within the configured grace period. Verify their
digests and reject reuse of an immutable path for different bytes. Resolve requests
only from the active manifest. A switch is atomic for one request. Open tabs
can outlive a rollback and already delivered bytes cannot be recalled.
Test a warm B tab asking for a B-only chunk after rollback to A. Return 404,
never serve it from a withdrawn root. Use a synthetic tab to retry the
index once and verify no redirect or reload loop. A fresh request must
revalidate against the new generation. Suspension overrides all grace periods.

## Synthetic checks

Use a disposable resolver and private TLS edge with two synthetic sites,
`alpha.test` and `beta.test`. Serve different directories with identical
paths. Compare byte digests, CSP and ETags. Send one site's validator to the
other and require a fresh authorized response. Test a local slash redirect
from `/guide/demo?view=1` to `/guide/demo/?view=1`. Unknown hosts must
never select another site or redirect to one.

Stage A and B on the first site. Lose the activation response, reconcile
the receipt and retry the original request. Check that the generation changed
once. Roll back to A, reject a delayed B activation, suspend the first site
and restart the service. Check the second site's root, bytes and grants
after every transition. Probe the disabled mode and loss of storage fencing
without modifying any public infrastructure.

HTTP is the protocol boundary. Test deadlines, typed failures, cancellation
and replay using synthetic receipts. Any geesome-libs implementation belongs
in its own repository. An SDK release is optional for server verification.

## PR sequence

Each row needs a separate issue, independent pre-review, isolated PLAN,
implementation and verified report in its owning repository. The [roadmap](../../planning/roadmap.json) owns dependency order. Keep
the final integration gate open until the selected scope is verified. Landing an
early slice cannot certify public launch. No future approval is implied.

| Stage and owner | Prerequisite and write scope | Exit evidence |
| --- | --- | --- |
| `hosting-registry` · 1. Node contract and registry | Land this proposal. Resolve policy decisions needed for a disabled prototype. Specify API schemas, state transitions, database constraints, access matrix, operator CLI and feature flag. | Two hosts cannot claim the same namespace. Legacy enrollment and revocation tests pass. Document release migration, downgrade and integrity checks under repository rules. |
| `hosting-staging` · 2. Node staging and storage | Stage 1. Separate archive validation, jobs, lifecycle holds and maintenance integration. | Deterministic local tree and pin proofs survive interruption and disposable GC. No public activation. |
| `hosting-activation` · 3. Node activation | Stages 1–2. Scoped API, receipts, switch, suspension and rollback. | Race and failure matrix passes across processes. Update apiDoc, route ownership, security and database inventories. |
| `hosting-delivery` · 4. Node delivery | Design against stage 1 fixtures in parallel with 2. Integrate after 3. Own sites nginx, gateway, policy and synthetic Compose tests. | Two isolated sites, legacy regression suite, direct bypass checks and rollback in a disposable stack. No changes per new tenant. |
| `hosting-client` · 5. Protocol compatibility | After activation, exercise the HTTP protocol and any available SDK adapter against shared fixtures. | Bounded polling, typed failures, safe replay and cancellation without requiring an SDK release. |
| `hosting-isolation` · 6. Platform integration | After delivery and protocol checks, combine two synthetic sites on a disposable stack. | Verify host separation, interrupted activation, suspension, restart and rollback. Preserve redacted evidence. |

Run `npm run roadmap:context -- hosting-registry --base origin/dev` with
the relevant row ID to inspect prerequisites and criteria.

One integration owner serializes shared schema and roadmap edits. Stop at
any unresolved identity, storage, policy or rollback condition. The existing
P2 generated group settings and distribution items are unrelated to serving
an already built independent tree. No dependency on those implementations.

## Acceptance

Use only synthetic data and disposable infrastructure for these checks.
The executable plan must reference the applicable checks from
[hosting](../../app/modules/staticSiteGenerator/specs/hosting.json),
[publication](../../app/modules/api/specs/publication.json) and
[retention](../../app/modules/storage/specs/retention.json).

Run focused new contract and database tests, `bash bash/test-sites.sh`,
`bash bash/test-isolated-site.sh`, affected owner and managed checks, inventory
checks and the full Docker suite before release. Verify default Compose parity
and unchanged behavior on the generic gateway. Use disposable PostgreSQL,
isolated Kubo and a test TLS edge. Preserve redacted reports with revisions,
fixture digests, HTTP results and failure timings. Real domains, accounts and
public traffic require separate operator authorization.

## Operations

Start disabled. Rehearse restore and failure on an isolated stack.
Test reader and maintenance compatibility, binding uniqueness, pin inventory,
alerts and a retained known-good release. Keep enablement operator-only.
Watch queue age, stale conflicts, grant failures,
proof latency, retained bytes, pin drift, 4xx/5xx and edge probe results.
Avoid credentials, raw URLs, bodies or high-cardinality tenant metrics.

Before switch, abort on any failed gate. After switch, first reconcile
receipt and current generation. On confirmed regression, the operator
compares the failed generation, re-proves the retained root and policy,
atomically promotes it as a new generation and repeats isolated probes. Never
overwrite a newer release. With no safe predecessor block the route and
investigate. For compromise deny at the edge first, revoke grants and
binding, cancel jobs and streams, purge caches and verify rejection at every
origin. Retain evidence and protected roots. Unpinning cannot erase public IPFS
copies. For software rollback stop new writes, drain jobs, keep maintenance
blocked until all holds are understood and close affected hosts before older
readers return. Preserve registry data and tombstones.

## Decisions

The owner accepted [D1–D8](../../app/modules/staticSiteGenerator/specs/decisions.json)
for the pilot in the direct instruction tracked by [#1831](https://github.com/galtproject/geesome-node/issues/1831).
The registry plan uses D1, D2, D7 and D8. Full end-to-end requirements remain
proposed and linked to later verification stages. No acceptance here authorizes
public launch, DNS changes, a production credential or infrastructure work.
