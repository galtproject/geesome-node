# Optional sites nginx, local prototype

Base geesome-node dev 6ef24cbc. Existing client serves the frontend on loopback 2042. web serves the gateway on 2052. The host terminates TLS. Keep those responsibilities, the default deployment and the original isolated-site CLI intact. Local testing only. No DNS, server, registry publication, admin UI, new API, site database, certificate automation, TTL changes or service worker.

## Stages

1. Coordinator reviews the plan before dispatch. One implementation session owns Compose, generator, checks and docs together in a fresh worktree. Only the coordinator writes this plan, verifies independently and opens the PR.
2. Add opt-in sites nginx in Compose. Bind only loopback, use operator-controlled read-only configuration, no Docker socket or credentials. Route only approved exact hostnames to fixed IPNS keys via web:2052. Handle web recreation. Unknown hosts fail closed. Keep TLS and hostname validation at the edge, pass Host unchanged.
3. Reuse bash/isolated-site.mjs and its template, preserving route and media validation, query stripping upstream, credentials filtering, viewer hash, access checks and 304 semantics. Support two hosts without mixing keys, maps or redirects. Default to opaque sandbox. Stable origin requires an explicit reviewed choice and a dedicated independent domain per owner per docs/isolated-site.md. Never infer trust from Host. No arbitrary nginx fragments from site content.
4. Exercise a disposable Compose deployment with local synthetic gateway and existing checks. Verify disabled default, nginx -t, host separation, original viewer, CSP, headers, redirects, revalidation, access denial and restart/reload. Document local startup, validation, rollback and limitations. No production data in Git.
5. Coordinator verifies the combined diff, focused tests and Chrome on loopback, records results and cleanup, then pushes the branch and hands off a PR to dev. No merge or deployment.

## Review decisions for #1792

The shared sites service always uses opaque sandbox. No per-host switch to allow-same-origin on that listener. Keep stable origin in the existing standalone single-owner profile, with a separate run for comparison. Operator-owned inputs only, no self-service. Reject duplicate or invalid hosts and keys, keep exact literal upstream keys, isolate maps and redirects, reject unknown hosts by default. Share existing generator code. Do not copy the full template. Use a read-only config directory, no default welcome page, validate then reload. Use Docker DNS or document and exercise the required reload on web recreation.

Use a separate Compose project and synthetic web alias with no public ports or real app dependencies. Exercise two hosts with different keys and conflicting redirects on the same path, both policies, 304, denied requests, fonts and viewer. Preserve ordinary web and client configuration. Existing five default services before this change are web, postgres, ipfs, client and temp-cleaner. Prioritize a small reviewable diff. Coordinator also checks the actual private export locally, outside Git.

## Local verification record

- Stage 1. Independent plan review kept stable origin confined to the separate single-owner profile. The coordinator recorded the boundary in fa3701bf.
- Stages 2–4. One implementation session delivered f8d5e2fe. The shared profile reuses the template, redirect validation and gateway fixture. No new application dependency. Docker DNS refreshes web every five seconds.
- Stage 5. The coordinator repeated bash/test-sites.sh and the standalone suite including Chrome, then tested the private export behind an nginx gateway fixture on loopback. Default Compose JSON matched dev byte for byte. Four deployment and Compose tests passed. The previous standalone migration config also matched byte for byte.
- Both profiles passed 102 HTML and 95 resource comparisons, 101 bare page redirects, an extra encoding variant and 906 historical media redirects. Eight rejected paths and the simulated 423 behaved as expected. The shared listener also served a different second key and conflicting redirect correctly. Chrome at widths 390 and 1440 exercised CV and Contact, then the shared service passed About links, historical CV anchor and both image viewers.
- The shared opaque profile still returned full image responses on repeat Chrome navigation. The separate stable-origin listener revalidated the same images with 304. Forced gateway replacement with a different container address recovered on the fifth one-second polling attempt without restarting nginx. Brief errors during DNS refresh remain possible.
- Local prototype verified. Test containers and networks removed. The full application Docker suite, a live gateway, production TLS and DNS changes are outside this run. No production deployment or merge.

## Follow-up after review of migration data

The owner accepts retiring historical image addresses. The audited export contains 795 referenced image IDs, zero legacy image references and 906 historical image mappings. Retain the recovery archive outside Git. Only page paths and their slash redirects remain supported. This supersedes the earlier requirement to migrate media redirects.

- A. One fresh session owns code, tests and operator docs starting at da247ebe on feat/sites-nginx. Remove media.json and historical image handling from both generators after checking callers. Retain normal media serving, route validation, query preservation, sandbox, noindex and both delivery profiles. Reject stale inputs clearly. Update tests and document the CLI change.
- B. Replace manual per-site IPNS keys and route files for sites with automatic resolution from existing published GeeSome data. Only an explicit operator approval mapping domain to staticSiteId may grant a domain. A draft or SEO domain cannot grant hosting. Use published directory routes, including aliases. Handle updates and removal, reject conflicting bindings, preserve access checks. Keep configuration out of the request path and credentials out of nginx. Prefer an existing lifecycle or lightweight reconciliation over new infrastructure. Document refresh and failure behavior. No generic redirect editor, schema for migration data, TLS automation, or unrelated admin changes.
- C. Same session tests locally in disposable projects, including a change to the publication and deactivation. Coordinator reviews, checks with the private export, updates this plan and PR #1793. Keep all external deployments, main checkout edits and merges out of scope.

## Follow-up verification (supersedes initial image redirect results)

One implementation session delivered f81740e5. The coordinator independently ran both Compose suites and checked the default Compose JSON against dev. The operator supplies only approved domain and site ID pairs. Initial enrollment is explicit. Scheduled refresh reads current eligible publications in web, checks the active binding and discovers actual directory aliases from Kubo. No schedule is installed automatically. No legacy image mapping is needed. The standalone CLI still takes its route file.

On both local profiles, the private export passed all 102 page comparisons and 95 discovery resources plus five sampled current media files. All 906 old image addresses returned the intended 404. The 101 page redirects and one additional encoding passed. The standalone include shrank from 63,986 to 8,814 bytes. Chrome passed at 390 and 1440 pixels.

Independent refresh checks used disposable PostgreSQL, offline Kubo with the private export, and a synthetic web gateway. A text-only CID change kept the same nginx workers. A changed directory replaced the old route, a draft-only slug stayed absent, and a disabled binding returned 421. Re-enrollment restored service. Eleven importer and deployment checks passed. Test containers and networks were removed. The full application Docker suite and external deployment were outside scope.

A failed batch can delay removals. Check the command status and block urgent withdrawals at the edge per docs/isolated-site.md. This work preserves page slash redirects and published aliases only. It does not create permanent redirects for arbitrary page renames. Existing live host configurations remain unchanged until operators replace them.

## Dynamic domain resolution, replacing scheduled generation

Starting at ec584a06 in PR #1793, replace the shared prototype's operator cron, refresh scripts, Kubo traversal, generated per-domain includes, runtime config volume and nginx reloads. Preserve the existing standalone profile and retirement of legacy image mappings. The owner wants working dynamic delivery with local verification. No production rollout or merge.

1. Coordinator owns this plan, independent review, final checks and PR. One fresh session owns the coupled implementation and tests. No edits to the main checkout.
2. Persist explicit operator-approved domain bindings in GeeSome. Reuse an existing model if suitable, otherwise add one minimal indexed model and local operator command to bind, list and revoke. Pin the approved site, owner and key. Never derive approval from draft or SEO. No public admin API, arbitrary supplied IPNS key, DNS/TLS automation or UI. Default stack stays unchanged.
3. For each GET/HEAD resolve the exact approved hostname to the current eligible published CID via one indexed lookup. Reuse the active local public group and binding checks. Fail closed on missing, stale or revoked identity, private sites and errors. Start without a cross-request cache to avoid stale authorization. Do not fetch a user-provided URL or scan Kubo. Reuse managedDirectoryPath, existing content authorization, streaming, HEAD, conditional/range and noindex. Restrict paths to the managed site surface. Preserve encoded aliases, query strings on slash redirects, feed and discovery files. Exclude API, other gateways and private state.
4. Keep optional loopback sites nginx with one static policy and no per-host config. Trust only a validated authority from the approved path through the proxy. Reject conflicts, strip credentials and forwarded headers, keep shared opaque sandbox, viewer hash, font delivery and 304 policy. No changes to normal gateway semantics. Keep any dedicated backend endpoint isolated or ensure direct calls are safe without trusting caller-supplied headers.
5. Exercise two domains on a disposable local stack with actual resolver, DB and Kubo. Include enrollment, removal, republish and owner changes without reload, unknown host, no credentials, nested redirects, GET/HEAD, cache validation, viewer, blocked routes, failures and default Compose parity. Document usage, migration from the prototype, rollback and performance tradeoffs. Coordinator verifies the private export locally before pushing. Cleanup all disposable resources.

Review decisions. Classify only allowed directory candidates before proxying. The current nginx template drops args and hides Location. Keep hiding arbitrary upstream Location and construct a local redirect from a validated path with original query only on confirmed directory responses. Bind directly to the active CID once, avoiding repeat IPNS resolution or stale retained versions. Check eligibility before 304. Membership and SEO are not ownership registries. Verify real HTTP HEAD dispatch separately from GET, since Express can match GET first. Include same-path requests for distinct hosts, encoded nested slash redirects and conditional revocation. Prefer one indexed query over a cache invalidation subsystem.

### Dynamic resolution acceptance for b8312b33

The implementation session completed and the coordinator repeated the two-domain suite with nginx, disposable PostgreSQL, offline Kubo and host-side GeeSome modules. The operator registry starts empty and permits one hostname per site and key. Follow [operator instructions](../isolated-site.md) for migration and rollback. No scheduled refresh remains.

- The private Zeligen export matched byte for byte across 102 HTML documents and 1,694 other files. 102 slash redirects preserved paths and query strings including alternate encoding. All 906 retired image paths returned 404.
- Replacing the active CID after moving about to renamed changed the served paths immediately. With the same CV validator, revoking and restoring the registry row yielded 304, 421, 304. Missing paths initially exposed a delayed rejected Kubo retry. The fix and regression test keep the process alive after the timer interval.
- Chrome at 390 and 1440 px passed CV, Contact, About, fragment and viewer checks. Shared opaque origin still permits repeat CV image transfers. Stable origin remains a separate dedicated deployment.
- Default Compose matched dev. Standalone Chrome checks, 11 deployment/import tests and 63 routing/theme/header tests passed. TypeScript retained 433 baseline diagnostics with no new ones. No full production image test, live deployment, DNS or TLS changes.

### Simplify PR #1793 from a9489b15

One implementation session owns code, tests and operator docs. Centralize URL decisions in TypeScript, reuse generation rules, replace nginx routing and CSP string matching with a trusted response kind, remove duplicate directory parsing. Preserve host checks, direct gateway safety, opaque isolation, 304, range, font, feed and redirect behavior. Keep the existing deployment and database. Coordinator repeats real Zeligen export checks locally and arranges independent review before push. No merge or live changes.

Acceptance at 1800c5bb. Independent review found no blockers. The coordinator repeated the Docker suite and private export checks above, including the 102 pages, 1,694 assets, 906 retired image paths, Chrome and conditional revocation. A second publication with /images/gallery, /v1/help and /img returned the intended pages and preserved queries on 308. Verified hidden response kind, restrictive fallback, ranges, HEAD and 304. 64 focused tests and 11 deployment/import tests passed. No new TypeScript diagnostics.

P3 follow-up from review. Keep existing slash behavior for compatibility. A page named /robots.txt/ can coexist conceptually with the file route /robots.txt in the classifier. Consider rejecting conflicting new page names at authoring time. No changes to existing publication names.

### Publication lookup and metadata performance, PR #1793 at 5bced5d4

Goal. Reduce measured overhead of managed domain requests without delaying permission changes. Earlier microbenchmarks suggest SQL planning overhead. Previous HTTP fixture stubbed file metadata, so its timings cannot establish a baseline.

1. P1. One new session owns implementation and timings. Reuse bash/test-sites.sh, check/siteGateway.ts, normal database metadata methods and models, offline Kubo and PostgreSQL on loopback. Before changing production code measure the private Zeligen export locally. Count SQL calls and measure warm p50/p95 for publishedSite, HTML, original, preview and revalidation, plus a concurrent CV batch. Record fixture data, sizes, methodology and limitations. No private files committed.
2. P2. Keep one eligibility query, all identity checks and direct gateway semantics. Improve readability, reuse parsed options. Evaluate named execution on the existing Sequelize pool only if supported cleanly and measured beneficial. No new pools, ORM patches, auth cache, schema changes or extra services. Retain ordinary queries if the alternative adds disproportionate complexity.
3. P3. Remove only demonstrated redundant metadata work for authorized publication requests. Preserve MIME, cache policy, noindex, validators, range, access before 304, missing paths, locked content and public gateway behavior. Add focused regression coverage.
4. P4. Repeat identical measurements and functional checks. Coordinator owns this plan, independent checks, final diff review and existing PR update. No live changes, merge or new PR.

Review decisions. Use normal database initialization and one Sequelize instance, CID-matched original and preview fixtures plus misses. Count SQL for 200 and 304 separately. Use existing gateway timers for diagnosis, disable verbose output for timed runs and hold concurrency, URLs and instrumentation constant. Preserve Content-Digest, X-Geesome-Storage-Id, MIME, font CORS and security headers where applicable. Evaluate 304 first. Keep 200 lookups where required. No permanent benchmark framework. A driver-only named query benchmark does not justify bypassing Sequelize.

### Zeligen measurements at 52e58d75 versus 5bced5d4

Kept the four authorization joins. Parsed publication options are reused. The installed Sequelize PostgreSQL dialect does not pass a statement name through the normal query path. We avoided a second connection lifecycle. The shared registry now checks originals and previews in one findOne, prioritizing an exact storage ID, then the oldest preview owner, then the same active Content fallback. A separate CTE and a publication-only method were discarded.

Local setup used Node 22, PostgreSQL 14, nginx, offline Kubo and the private export. The measurement harness adapted bash/test-sites.sh and check/siteGateway.ts locally, replacing its metadata stub with the normal database module and models. For each fresh run seed a registry row with the actual Kubo CIDs of a JPEG and its WebP preview and the original's SHA-256. Leave another JPEG unregistered. For the larger fixture populate 19 of the 20 CV image rows including their previews, add 10,000 synthetic objects with preview IDs and run ANALYZE. These are synthetic databases, not production snapshots.

Each cell shows median / p95 milliseconds, aggregated by taking the median of each percentile across three runs per revision. Count SQL via beforeQuery. Time direct publication lookup (30 warmups, 300 samples), HTTP GET through response end with keep-alive (12 warmups, 100 samples), and CV HTML plus 20 unique external img src URLs (1,546,544 bytes, six workers, 5 warmups, 40 batches). Use If-None-Match from the previous 200 for 304. Disable verbose logging during samples. Exclude overlapping benchmark runs. These are local HTTP measurements, not browser paint times.

#### One registered image pair

| Scenario | Before p50 / p95 ms | SQL | After p50 / p95 ms | SQL |
| --- | ---: | ---: | ---: | ---: |
| lookup | 0.995 / 1.290 | 1 | 1.022 / 1.521 | 1 |
| html200 | 7.455 / 11.470 | 4 | 6.683 / 9.914 | 3 |
| html304 | 5.400 / 6.919 | 4 | 4.436 / 5.607 | 3 |
| orig200 | 6.894 / 10.074 | 2 | 6.235 / 10.071 | 2 |
| orig304 | 4.786 / 7.049 | 2 | 4.385 / 6.128 | 2 |
| prev200 | 6.938 / 10.039 | 3 | 5.557 / 8.990 | 2 |
| prev304 | 5.200 / 7.217 | 3 | 4.472 / 6.174 | 2 |
| miss200 | 7.744 / 10.609 | 4 | 6.489 / 9.750 | 3 |
| miss304 | 5.733 / 7.638 | 4 | 4.691 / 6.721 | 3 |
| batch | 42.254 / 48.790 | 83 | 39.560 / 45.095 | 62 |

#### 10,019 registered objects

| Scenario | Before p50 / p95 ms | SQL | After p50 / p95 ms | SQL |
| --- | ---: | ---: | ---: | ---: |
| lookup | 1.746 / 2.374 | 1 | 1.853 / 2.635 | 1 |
| html200 | 7.587 / 10.721 | 4 | 7.455 / 10.096 | 3 |
| html304 | 5.884 / 7.279 | 4 | 5.958 / 8.104 | 3 |
| orig200 | 6.913 / 10.842 | 2 | 7.389 / 10.351 | 2 |
| orig304 | 5.060 / 8.797 | 2 | 5.462 / 8.231 | 2 |
| prev200 | 8.305 / 19.973 | 3 | 7.418 / 10.599 | 2 |
| prev304 | 5.781 / 8.218 | 3 | 5.216 / 7.193 | 2 |
| miss200 | 7.978 / 10.516 | 4 | 7.670 / 11.362 | 3 |
| miss304 | 6.615 / 8.470 | 4 | 6.047 / 8.777 | 3 |
| batch | 40.730 / 47.133 | 59 | 40.327 / 45.434 | 44 |

SQL count fell by roughly a quarter for both batches. The larger fixture showed faster preview reads but slower median exact hits. Batch timing overlapped (baseline medians 38.803–44.156 ms, candidate 39.217–45.828 ms), so no reliable overall latency win there. Domain lookup did not speed up. Existing behavior for a linked WebP preview still uses its JPEG owner's MIME and digest on GET 200. This needs separate compatibility work.

Final verification used the larger fixture with real database metadata. 102 pages and 1,694 assets matched. GET and HEAD revalidation passed for 22 paths, along with revocation, redirects, legacy image retirement and Chrome flows at 390 and 1440 px. The 53 database and HTTP tests and 67 routing, theme and header tests overlap. No new normalized TypeScript diagnostics among 433 baseline errors. The full Docker test suite and live deployment were outside this run.
