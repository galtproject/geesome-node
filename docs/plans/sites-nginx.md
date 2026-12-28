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
