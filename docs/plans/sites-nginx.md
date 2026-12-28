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
