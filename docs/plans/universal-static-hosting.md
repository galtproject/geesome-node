# Universal static IPFS hosting through Docker sites

Proposal for [#1825](https://github.com/galtproject/geesome-node/issues/1825) at
`26d2d6fc`. [Design review](../../planning/plans/static-hosting-design.json) and
[roadmap](../../planning/roadmap.json) distinguish the design from future
`universal-static-hosting` work. No endpoint, grant, deployment or domain change
is delivered here. Proposed contracts and budgets below require validation.

[Boundary](#boundary) · [Enrollment](#enrollment) · [API](#api) ·
[Admission](#admission) · [Release protocol](#release-protocol) ·
[Delivery](#delivery) · [Consumer](#consumer) · [PR sequence](#pr-sequence) ·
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

[AI Hysteria publication at 3c9ef65](https://github.com/MicrowaveDev/ai-histeria/blob/3c9ef65/docs/publication.md)
currently proposes ZIP upload through save-file, a directory
`content.storageId`, then a TXT update at `_dnslink.aihysteria.org` and Kubo
Gateway resolution by Host. An archive CID, manifest ID or numeric row is
never the root. Local DNSLink evidence is limited to synthetic tests. This
proposal instead routes HTTPS to sites and resolves the hostname in PostgreSQL.
No TXT switch, DNS permission in CI, Kubo RPC access or global Kubo policy
change. Choose one serving authority per host before cutover. No automatic
fallback to DNSLink on missing bindings or errors. Keep the existing consumer
decision until its owner explicitly changes it.

## Enrollment

1. An infrastructure operator enables the optional shared profile once, fixes
   its loopback port and restricts ingress to a trusted TLS edge. Provision
   exact host routing and certificates at the edge per domain. No per-tenant
   Compose file, nginx fragment, container restart or reload. Reject wildcard
   onboarding. Require matching SNI and validated authority at the edge.
   Preserve the validated Host over an authenticated private hop or loopback.
   Block public bypasses to the origin, web, Kubo gateway and administrative RPC.
2. A local operator command proposes a site UUID, owner, canonical lower-case
   ASCII hostname, policy version and quotas. Reject IP literals, public
   suffixes, ambiguous IDNs, trailing dots, ports, nested tenant domains and
   aliases. Verify exclusive control of a fresh registrable domain, including
   siblings, with no inherited cookies, previous workers or sensitive routes.
   Use maintained public suffix data and manual ownership review. Reserve the
   entire domain against cross-tenant reuse. Require a second domain for a
   second tenant. No domain recycling after revocation.
3. Prove control once using a random, single-use, time-limited DNS TXT challenge
   bound to site, hostname and owner, distinct from DNSLink. Verify via trusted
   resolver, record time and evidence digest, expire unused reservations.
   Check routing and TLS independently. Refuse enrollment if control is
   ambiguous. Suspend on transfer, expiry or lost control and require fresh
   operator verification on ownership or policy changes. Monitor renewal
   separately from releases. No per-build domain challenge.
4. Introduce a shared hostname reservation registry with unique canonical host,
   mode, owner and immutable target ID. Backfill existing siteDomains under a
   binding-write pause. Check legacy collisions and reserved base domains,
   fail closed on conflicts and make both legacy and new bind/revoke paths
   participate in one transaction. Enforce exclusivity even with older writers
   using database constraints or disable them before opening enrollment.
   Never add a new public mode through a lookup miss. Roll out readers before
   writes. A revoked or conflicting reservation cannot fall through to legacy.
   Serialize all binders on one database row per registrable domain before
   checking exact hosts. A legacy-only zone may keep existing siblings but
   cannot admit a universal site. An exclusive zone rejects every competing
   parent, child and sibling bind, including through legacy commands. Lock
   creation uses a unique zone key and retry on conflict. Revalidate suffix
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
| POST /releases | stage scope, Idempotency-Key, JSON with ordered source sequence, Git SHA, UTC snapshot date, build provenance, archive SHA-256 and length, canonical manifest digest, expected generation and current CID or null | 201 durable receipt with server release ID, state, expiry and upload path. Initial state requires generation zero and null CID. |
| PUT /releases/{id}/archive | stage scope, Idempotency-Key, fixed digest and bounded ZIP body | 202 after durable staging. Replay returns the existing operation. Partial writes are invisible. Resume by checking the receipt and resending whole bytes only when permitted. |
| GET /releases/{id} or GET /receipts/{key} | read scope | Status, safe failure code, counts, digest, candidate directory CID, proof time and activation result if present. No bearer secrets or local paths. |
| POST /releases/{id}/activate | activate scope, distinct Idempotency-Key, expected generation, expected current CID and validated candidate digest | 200 committed or unchanged with previous and current IDs, CID and generation. Only a ready release of this site can switch. |
| POST /releases/{id}/cancel | stage scope, Idempotency-Key | Cancel pending work and fence its worker. Never delete an active or retained root. |

Use separate local operator commands for status, revoke, suspend and
`rollback(site, retainedRelease, expectedGeneration, key)`. CI can stage,
read and activate one site's builds. No general rollback or arbitrary pin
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

Provisional pilot limits for measurement, independent of the owner verifier.
Start with one staging job per site, two workers per node, 64 MiB archive,
128 MiB expanded, 8 MiB per file, 1 MiB per HTML document, 4096 entries
including directories, depth 8, path 240 ASCII bytes, 100:1 expansion cap,
60 seconds for upload and five minutes for validation. Reserve staging bytes,
retained bytes, file count and worker slots before accepting a body. Count
actual streamed bytes, enforce per-site and node budgets across processes,
bound queue and temporary disk, propagate aborts and reject overages. Check
edge, multipart or raw-body, proxy timeout and storage limits together.
Measure a real dist before setting deployment values.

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
  A consumer's manifest.json is an ordinary file and cannot authorize itself.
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
commit, snapshot, digest, importer and policy versions, root CID, counts,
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
4. Require a trusted monotone sequence from the single protected release
   workflow, independent of upload completion order. Tie each sequence to
   immutable build inputs. Reject lower sequences and conflicting reuse.
   Serialize dispatch and confirm the intended main SHA and UTC snapshot
   before activation. Never let a superseded job rebase its expectation.
   A newer identical CID advances the watermark and generation but needs no
   pointer change or duplicate pin. A replay changes nothing. Rollback advances
   generation without reducing the high watermark. Thus A → B → A cannot
   authorize an old request for A.
5. Protect current, staging, rollback and in-flight read holds across sites
   and other consumers. A Kubo pin is not a reference counter. Keep at least
   the last verified predecessor and all roots needed by the asset grace
   window. Candidate policy for staging is 24 hours and for rollback seven
   days, subject to quota and owner approval. Reject a release before switch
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
| / and /people/demo/ | Serve the exact directory index as text/html with UTF-8. Missing slash returns local 308 only for a proven index. Preserve query at nginx, never interpolate an upstream URL. No listings or SPA fallback. |
| /_astro/app.hash.js and .css | text/javascript and text/css with UTF-8. Same-origin modules only. Allow the leading underscore in this segment explicitly. |
| /data/v1/clock.json and /data/v1/manifest.json | application/json with UTF-8 and nosniff. No JSONP. Directory /data/v1/ never lists files. |
| /robots.txt and /sitemap.xml | text/plain and application/xml. Reject active XML, DTD and stylesheet instructions. |
| Images and fonts | Allow signed-off static types such as image/png, image/jpeg, image/webp, image/x-icon and font/woff2 after byte checks. Reject SVG in the pilot until an isolated policy is reviewed. Use a raster icon or surface a build incompatibility. |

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
embedding, remote scripts and inline script execution. Test the actual Astro
output. Externalize inline bundles or require a separately reviewed hash
policy. Never relax the shared viewer CSP to fit one consumer.

Bypass CDN caching for the pilot. Stable HTML, JS, CSS and JSON use private,
no-cache, must-revalidate. Include site, generation, policy version, path,
MIME and byte digest in the ETag. Return 304 only after a fresh authorized
lookup with matching validator. Preserve the correct policy on revalidation.
Change policy and generation together to force a new 200 even for identical
bytes. Reject cross-host validators. Disable stale-on-error at every layer.
For old open pages require builds to carry forward referenced immutable
hashed assets within a bounded grace period. Validate retained asset digests
and prohibit name reuse for different bytes. No fallback to a previous root
on misses. Keep data readers compatible across adjacent versions or deploy
versioned data paths and a version manifest. A switch is atomic for one
request, never for a whole browser session. Concurrent tabs and cached copies
can survive withdrawal.

Rollback to A cannot add assets first introduced by B. For an ordinary
rollback require the consumer to detect a missing lazy chunk, changed data
manifest or incompatible JSON, abandon partial state and perform one guarded
full navigation with revalidation. If the build still mismatches, show an
explicit unavailable state without a reload loop. Test a warm B tab asking
for a B-only chunk and B data after A returns. Keep 404 for the missing chunk,
never fetch it from the withdrawn root. A generic publisher unable to handle
this must accept broken old tabs explicitly or defer launch. Emergency
suspension always denies old paths even within the grace window.

## Consumer

AI Hysteria owns `tools/src/deploy/`, the trusted workflow, data checks and
browser probes. Build main on changes and daily UTC recalculation. Pin SHA,
date, methodology and panel versions, validate checksums, links and licences,
exclude private, test and editorial-only data, and package the contents of
dist with root index.html. Keep the site credential in a protected deployment
job with no PR execution, third-party build scripts or writable checkout.
Pass an immutable verified artifact between build and release. Use a protected dispatcher with a
durable per-site increasing counter. At dispatch resolve the current main
tip and UTC date, require current assessments and verified translations,
and bind sequence to that SHA, date and rules. Seal the verified artifact
digest into the dispatch record before staging. At activation compare the
record with the latest dispatch, fresh main tip and UTC date. Cancel a stale
build, including a manual rerun or stale daily checkout. Retries reuse their
original dispatch and keys. No retry may mint a fresh sequence for old inputs.
Run post-switch browser checks on an isolated runner without publication
credentials. Reconcile accepted PRs against published records daily.

Proposed CLI phases are prepare, stage, wait, activate and verify. Persist
release ID, sequence, request keys, candidate digest, prior state and results
outside dist. Bound calls and reconcile interruptions before retry. Use
typed HTTP directly initially or a reviewed geesome-libs client exposing only
these generic operations, error codes, cancellation and deadlines.
[Existing client polling](https://github.com/galtproject/geesome-libs/blob/e163700/src/GeesomeClient.ts#L446-L510)
is not the release protocol. No Astro assumptions, workflow credentials,
Cloudflare automation or operator policy in the SDK. No SDK dependency is
required for the server contract.

For the proposed pilot serve HTTPS on **aihysteria.org** only. The edge owns
a separate certificate and fixed HTTPS redirect for **aihysteria.fyi**.
Verify `https://aihysteria.fyi/people/demo/?year=2026` goes directly to
`https://aihysteria.org/people/demo/?year=2026` without loops, host reflection
or path changes. The alias never selects a site. Test a second unrelated
registrable domain with conflicting filenames and different CIDs on the same
listener. Record TLS and route provisioning separately from publication.

## PR sequence

Each row needs a separate issue, independent pre-review, isolated PLAN,
implementation and verified report in its owning repository. Before starting,
split the future roadmap item into reviewed slices, keeping the final
integration gate open until the selected scope is verified. Landing an
early slice cannot certify public launch. No future approval is implied.

| Stage and owner | Prerequisite and write scope | Exit evidence |
| --- | --- | --- |
| 1. Node contract and registry | Land this proposal. Resolve policy decisions needed for a disabled prototype. Specify API schemas, state transitions, database constraints, access matrix, operator CLI and feature flag. | Two hosts cannot claim the same namespace. Legacy enrollment and revocation tests pass. Document release migration, downgrade and integrity checks under repository rules. |
| 2. Node staging and storage | Stage 1. Separate archive validation, jobs, lifecycle holds and maintenance integration. | Deterministic local tree and pin proofs survive interruption and disposable GC. No public activation. |
| 3. Node activation | Stages 1–2. Scoped API, receipts, switch, suspension and rollback. | Race and failure matrix passes across processes. Update apiDoc, route ownership, security and database inventories. |
| 4. Node delivery | Design against stage 1 fixtures in parallel with 2. Integrate after 3. Own sites nginx, gateway, policy and synthetic Compose tests. | Two isolated sites, legacy regression suite, direct bypass checks and rollback in a disposable stack. No changes per new tenant. |
| 5. Optional geesome-libs client | Contract fixtures after 1, interoperability after 3. Separate SDK PR before updating any consumer pin. | Bounded polling, typed failures and cancellation against real staging API. Omit if direct HTTP is sufficient. |
| 6. AI Hysteria Tools and staging | Prepare build fixtures after 1. Activate only after 4 and any selected SDK version. Separate CLI, workflow, publication decision and runbook in that repository. | Owner agrees to the alternative. Reconcile H1/H2 with the new switch mechanism. Attach staging evidence before any public release. |

One integration owner serializes shared schema and roadmap edits. Stop at
any unresolved identity, storage, policy or rollback condition. The existing
P2 generated group settings and distribution items are unrelated to serving
an already built independent tree. No dependency on those implementations.

## Acceptance

| Test on synthetic data unless stated | Required observation |
| --- | --- |
| Domain and grant matrix | Competing enrollments, stale challenge, wrong tenant, rotated key, legacy API reuse, changed policy and revoked worker all fail closed. No rights to unrelated sites or general user operations. |
| Archive and proof | Test each limit at boundary and one over, path collisions, links, truncated upload, malformed MIME, missing index, changed digest, offline missing leaf and non-recursive pin. No pointer moves. Check budgets recover. |
| Concurrent publishers | Two releases with identical expectations, older job finishing later, same key with changed bytes, lost response before and after commit, restart, identical CID and A → B → A. At most one switch per expectation. Retry result and audit log agree. |
| Retention | Shared CID across tenants and other consumers, interrupted import, lost lease, GC race, full quota, missing rollback root and slow readers. Active and retained trees remain fully readable after disposable GC. Never test cleanup on production. |
| HTTP | Two real origins and negative authority cases, unknown hosts, nested 308 with query, 404, GET/HEAD, conditional GET, policy changes, alias and direct-port probes. Same bytes under JS and JSON use path-specific MIME. Revocation overrides a warm ETag. |
| Browser | Load real dist in a clean and warmed browser at mobile and desktop sizes. Verify scripts, CSS, clock JSON, sitemap and navigation, no cross-site reads or service workers. Repeat during A → B → A with old assets and tabs. Preserve owner withdrawal and managed viewer tests. |
| Release | Run trusted staging cycles for daily UTC, rapid merges, cancelled jobs and rollback. Measure build, transfer, activation, probes and recovery separately. Compare the [consumer pilot target](https://github.com/MicrowaveDev/ai-histeria/blob/3c9ef65/docs/mvp.md#release) of nine of ten merges published within ten minutes of assessment readiness. Record misses, never infer launch approval. |

Run focused new contract and database tests, `bash bash/test-sites.sh`,
`bash bash/test-isolated-site.sh`, affected owner and managed checks, inventory
checks and the full Docker suite before release. Verify default Compose parity
and unchanged behavior on the generic gateway. Use disposable PostgreSQL,
isolated Kubo and a test TLS edge. Preserve redacted reports with revisions,
fixture digests, HTTP results and failure timings. Real domains, accounts and
public traffic require separate operator authorization.

## Operations

Start disabled. Rehearse restore and failure on an isolated stack, then a
canary on a clean test domain. Verify all reader and maintenance versions,
binding uniqueness, pin inventory, alerts and a retained known-good release
before broad traffic. Watch queue age, stale conflicts, grant failures,
proof latency, retained bytes, pin drift, 4xx/5xx and edge probe results.
Avoid credentials, raw URLs, bodies or high-cardinality tenant metrics.

Before switch, abort on any failed gate. After switch, first reconcile
receipt and current generation. On confirmed regression, the operator
compares the failed generation, re-proves the retained root and policy,
atomically promotes it as a new generation and repeats public probes. Never
overwrite a newer release. With no safe predecessor block the route and
investigate. For compromise deny at the edge first, revoke grants and
binding, cancel jobs and streams, purge caches and verify rejection at every
origin. Retain evidence and protected roots. Unpinning cannot erase public IPFS
copies. For software rollback stop new writes, drain jobs, keep maintenance
blocked until all holds are understood and close affected hosts before older
readers return. Preserve registry data and tombstones.

## Decisions

The owner still chooses whether to replace DNSLink for AI Hysteria, which
edge and proof process to trust, publisher identity and expiration policy,
permitted script and asset profile, measured limits, retention and replica
budget, eligible rollback actor, incident owner and launch window. Decide
whether SVG or inline Astro output is required before approving that profile.
Keep deployment, changes to H1/H2 and any production DNS or credential work
outside this proposal. A green planning check validates the document only.
