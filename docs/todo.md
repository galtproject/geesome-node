# GeeSome Node TODO source index

[Roadmap](../planning/roadmap.json) alone orders work. This is the #1823 audit at
[d313f6f0](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L1-L39).
The 16 stable IDs retrieve original acceptance criteria, including negative cases,
and the reason for each transfer or hold. Read the linked source before planning.
Roadmap references here are historical IDs, never live status. Evidence paths
and short commits refer to that revision. See [delivery records](implemented.md).
The review compared 65 open issues before #1823. Issue state alone proves
neither completion nor a regression. No issue was closed by this audit.

Original priorities (lines 31–39) place browser chat first, live federation
second, route checks third, sites fourth, CPU attribution fifth and bounded
maintenance next. Live federation and incident capture keep their priority
when operators have the prerequisites. They cannot start from the CLI.
P1 groups chat and route checks before expansion. P2 covers sites and runtime,
P3 covers media, groups and imports, P4 covers storage and issue evidence.
Priority is document order, not a dependency between unrelated tasks.
All transfers wait for this audit. Other edges below reflect required inputs.

<!-- todo-section: client-release-production-validation -->
## Client release production validation

[Original criteria L20–29](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L20-L29)

Evidence — e916be10 and 3c2fe640 (#1677, #1682), `app/modules/clientReleases/import.ts` and `trust.ts` support signed import using public trust.
- Operator gate — verify the first Windows x64 build and installer on Windows and publish a signed descriptor from the original publisher only. Distribution support is not proof of advertisement. Keep the signing key local.
- Decision — require explicit manual retention rules before pruning release rows or pins.
<!-- /todo-section -->

<!-- todo-section: activitypub-bluesky-live-interop-smoke -->
## ActivityPub/Bluesky: Live Release Gates

[Original criteria L43–81](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L43-L81)

Evidence — 7e3035dd, fa39f888, `app/modules/activityPub/docs/live-interoperability.md` and `check/blueskyCredentialedSmoke.ts`. Preserve all six commands and deterministic tests. #426 and source policies do not prove live compatibility.
- Operator gate — disposable Bluesky credentials for verify, create, repeat, update, delete, import, refresh and upload fallback.
- Operator gate — public staging node and external actor for discovery, signed delivery, follow, updates, tombstones and retry.
- External gate — compatible signer for the ownership challenge. Record each absent prerequisite as a skip. Require secret-free reports, update the runbook and isolate demonstrated gaps.
<!-- /todo-section -->

<!-- todo-section: browser-first-chat-e2ee -->
## Secure Chat: Browser-First E2EE

[Original criteria L83–257](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L83-L257)

Evidence — ca0ee9a6 and `app/modules/chat/delivery.ts` cover opaque direct delivery, retries and some attachment limits. #1616 and #1518 still need proof. Gallery fixture 8f67441b is separate. Confirm release smoke readiness separately before any operator publication. See [protocol decision](chat-group-e2ee-protocol-decision.md) and [model review](../app/modules/chat/docs/conversation-data-model-review.md).
- Roadmap `chat-attachments` — Lines 138–142 and 211–256. Run both pending cases in `test/chatTwoNodeReliability.test.ts`. Require actual verified fetch, persistence and pin before acknowledgement, including delayed retry and tamper failure.
- Roadmap `chat-recovery` — Extend process fixtures after attachment recovery. Lose all hints, reorder and duplicate events, interrupt saves, restart both peers and reconnect. Verify identity, sequence repair, leases, outbound queue and reciprocal peering. Separate optional browser transports from durable sync.
- Roadmap `chat-retention` — Use the recovery traces to define queue age, lag, failures and peer metrics. Bound quotas and retries without silent loss of messages or pins. Verify expiry and permanent rejection.
- Roadmap `chat-legacy` — Use retention rules to design migration or explicit retirement. Never relabel old chats or change the reader before rollback evidence.
- Roadmap `mls-readiness` — After reliability, legacy boundaries and API checks, compare maintained candidates offline against lines 153–155 and 198–209. Record versioned reproductions including larger groups, restart, interrupted updates and removed-device exclusion. July findings in 02335ad9 remain unresolved.
- Held (#2, #33) — lines 156–196 require a passing candidate, reviewed shared adapter and browser state. c8dd6e66 and 124adb31 (`app/modules/privateGroup/index.ts`) do not establish group E2EE. Keep existing direct envelopes. Require opaque Welcome and epoch storage, serialized membership, removal and restore, UI permissions, two-browser tests, capability gating and idempotent legacy projection with rollback before any default change. No key material or plaintext on nodes.
<!-- /todo-section -->

<!-- todo-section: api-security-remaining -->
## API And Encryption Security: Remaining Coverage

[Original criteria L259–288](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L259-L288)

Evidence — a83a0254 and 67f868a7 cover async operations and core group actors. See [ownership matrix](security-route-ownership.md) and [route inventory](security-route-inventory.md).
- Roadmap `route-ownership` — #874 still lists categories, content, catalog, generation, actions, pin and import boundaries. Verify actor isolation with focused tests.
- Roadmap `public-routes` — #875 covers discovery and inbox, serving, authentication, uploads and remote work. Document defensive resource, replay and request limits for each family.
- Roadmap `credential-boundaries` — Preserve write-only API, social, Pinata and federation secrets. Test negative cases and client-only chat keys. Regenerate and check the inventory for route changes. All three reviews precede any group or public federation expansion.
<!-- /todo-section -->

<!-- todo-section: static-site-settings-delivery -->
## Static Sites: Settings And Delivery

[Original criteria L290–313](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L290-L313)

Evidence — `app/modules/staticSiteGenerator/index.ts`, 6e95cddd and 7ca03909 cover generation and resource limits. [Gateway verification](plans/generated-site-delivery.md) at 073d0213 (#1807) covers interactive delivery, with rollout pending.
- Roadmap `site-settings` — Confirm the gap for existing stored options, normalize defaults and numeric inputs, bound custom CSS and check persistence. Preserve avatar fallback, fresh SSR state and quiet clients with the intentional banner. Exercise repeated rendering.
- Roadmap `site-distribution` — After settings stabilize, compare publication and retrieval with #573 using generated frontend smoke and browser checks. Distinguish the already implemented gateway from distribution. No live rollout or Docker hosting decision.
<!-- /todo-section -->

<!-- todo-section: content-serving-cpu-attribution -->
## Content Serving: CPU Attribution

[Original criteria L315–347](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L315-L347)

Evidence — afed31cd, `test/runtimeProfilerUnit.test.ts` and [runtime diagnostics](runtime-performance-diagnostics.md) establish opt-in interval counters. #750 lacks a correlated diagnosis.
- Operator gate — wait for a real incident. Correlate sanitized process, proxy, Kubo, database, media and I/O samples. Only profile Node and benchmark a hot path if its CPU and loop data implicate it. Exclude builds. Preserve abort, reset and disabled-mode tests. No speculative runtime change.
<!-- /todo-section -->

<!-- todo-section: runtime-dependency-followups -->
## Runtime And Dependency Follow-Ups

[Original criteria L349–380](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L349-L380)

Evidence — cdd5b6f5 (#1711) and [baseline failures](implemented.md#dependency-security) separate verification failures from dependency changes. Later focused batches (#1718, #1721) did not repeat the full suite.
- Roadmap `runner-baseline` — Align 7782 in `test/imageCompositionIntegration.test.ts` and `test/videoWatermarkIntegration.test.ts` with the runner. Provision the isolated geesome_test database used in `test/publicationDestinationSchedule.test.ts`.
- Roadmap `publication-fixtures` — #1617's 38-route assumption has changed. `test/localClient.test.ts` now counts 58 and includes shuffle. Check actual authorization and the missing contentType in `test/localClientIntegration.test.ts` without weakening permissions or replay isolation.
- Roadmap `retention-fixtures` — 598bbcc2 addressed the external clause in `test/storageTerminalRetentionUnit.test.ts`. Check prepared uploads separately and replace stale positional assumptions only where reproduced.
- Roadmap `offline-hydration` — ac0f2f69 addressed static blog rich text, leaving the #1711 archive result unconfirmed. Recheck fresh nested offline posts after gallery and modal steps on both recorded Playwright versions. Keep #1616 in chat.
- Roadmap `node24` — Use the four baseline results and attachment reproduction for a comparable Docker run. Keep Node 22 supported. Test fresh imports, bcrypt, sharp, keccak, media, Sequelize, Kubo/Helia and frontend publication.
- Roadmap `dependency-review` — Run the production Yarn audit on the current lock, assess wallet/Web3, request/cookie and Bootstrap/docs owners. Coordinate shared versions across packages. Preserve explicit major migrations and focused plus Docker checks.
<!-- /todo-section -->

<!-- todo-section: media-content-views-uploads -->
## Media, Content Views, And Uploads

[Original criteria L382–414](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L382-L414)

Evidence — 761e092f (#1447) bounds WebP previews in `app/modules/drivers/preview/image.ts`. Multipart preservation (#1345) and prepared images (#1668) are narrower than resumable uploads.
- Roadmap `sticker-import` — #662 reports a size comparison failure. Reproduce in `app/modules/telegramClient/importClient.ts` and the content path before proposing a fix. Raw composition sticker handling (0ec14d94) is distinct.
- Roadmap `preview-types` — #609 still needs explicit format evidence. Distinguish stream and size support from MIME policy. Test unsupported encoders and extension mismatches.
- Roadmap `gif-svg` — #136 depends on the preview policy. Check `app/modules/drivers/preview/gif.ts`, sniffing, sanitizer isolation, limits and negative browser fixtures.
- Roadmap `composition-proof` — #1272 already has APIs (16c1206e), scoped SVG handling (bd360896, 34f37a2e) and `test/imageCompositionSvg.test.ts`. Compare authorization, identity, concurrency, docs and full-suite evidence with the isolated rendering policy before any delta. External consumer work stays separate.
- Roadmap `content-views` — #423 needs an API metadata contract for file, photo and sticker views. Require downstream mobile and desktop evidence for rendering and overflow before declaring UI delivery.
- Roadmap `upload-resume` — #196 needs bounded parts, duplicate handling, restart, quota, cleanup and idempotent completion. Include interruption fixtures. No assumption of resumability from multipart support.
<!-- /todo-section -->

<!-- todo-section: group-thread-feed-evolution -->
## Groups: Thread And Feed Evolution

[Original criteria L416–438](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L416-L438)

Evidence — b96f0e82 and 4335cda3 cover timeline scaling and subgroup feeds. `app/modules/group/index.ts` has replyToId and cursor paths, not proof of a thread contract.
- Roadmap `thread-contract` — #646 define root and reply ordering, counters, moderation and permissions with existing relations. Preserve ActivityPub and Bluesky reply and quote identity. Broader timeline work (#517) stays deferred.
- Roadmap `thread-fixtures` — Use the contract for wide and deep cursor fixtures before adding indexes or counters. Require permission and relation checks plus downstream mobile and desktop evidence for collapse, expansion, deletion and remote context.
<!-- /todo-section -->

<!-- todo-section: social-backup-import -->
## Social Backup And Import

[Original criteria L440–463](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L440-L463)

Evidence — 39b61351 added source identity constraints. `app/modules/socNetImport/index.ts` already uses async operations and last-message progress. Both `app/modules/twitterClient/importClient.ts` and `app/modules/telegramClient/importClient.ts` have reply paths.
- Roadmap `import-fixtures` — Reproduce duplicate and thread cases (#608, #604) with bounded sanitized fixtures and available operator feedback. Use offline dry runs. No new scraping (#618) or external accounts.
- Roadmap `import-recovery` — Test duplicate pages, stable identities, checkpoints, updates, deletion, rate limits and restart behavior against those fixtures. Keep long jobs on the shared queue.
- Roadmap `import-context` — Check preservation after replay, including media failures, placeholders and source-supported provenance including Telegram quotes (#491). Bot (#518), automatic feed backup (#493) and access-method decisions remain separate.
<!-- /todo-section -->

<!-- todo-section: local-social-publishing -->
## Local Social Publishing

[Original criteria L465–487](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L465-L487)

Evidence — ea6e43f8 (#1570) delivered client destination claims. The preamble supersedes line 481. Server execution landed in 9aaf6c65 (#1572), with report recovery in 943d3c91 (#1708). See `app/modules/socNetPublishing/serverPublisher.ts` and [local workflow](plans/local-social-publishing.md).
- Operator gate — require separate explicit authorization and scheduled-post evidence for Threads, Instagram and Reddit. Check account and app eligibility plus public media access for each. Mocks are insufficient. Manually reconcile uncertain outcomes without automatic resend.
<!-- /todo-section -->

<!-- todo-section: production-storage-database-tuning -->
## Production Storage And Database Tuning

[Original criteria L489–526](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L489-L526)

Evidence — [admission plan](storage-admission-plan.md), e661c111 (#1563), 18c41d53 and 3f0e54e5 (#1566) establish admission, pinned import proofs and retention by default with explicit retirement in `app/modules/storage/index.ts`. eb7ed149 (#1568) covers multipart staging, quiet periods and timings. Read isolation (03651fd8, #1560) cannot prove GC fairness.
- Roadmap `storage-compatibility` — #1565 first review a capability and state transition plan. Preserve accepted keys, journals, pending holds and old clients. Verify the pinned libs contract before widening safe writes.
- Roadmap `storage-workers` — Apply the reviewed plan to bounded validation and execution. Check immutable receipts, retries, hold lifetime and crash recovery against `app/storageLifecycle.ts`. Preserve fences through unpinned child writes.
- Roadmap `gc-fairness` — Exercise reserved admission and cross-process drain against those workers with disposable saturation fixtures. No live stress or replay.
- Roadmap `producer-trust` — Define identity and trust criteria before any generated, static or federation StorageObject producer. Adding producers requires separate scope.
- External gates — only use confirmed restored dumps for migration, integrity, derived-state, pressure and storage reports. Observe real Kubo cost before tuning bounded sampling in `app/modules/storageSpace/index.ts`. Truncated provider counts cannot measure exact popularity. Retain the command and mock checklist in lines 519–525.
- Conditional decisions — no static-ID archive absent a recovery case. Prepare migrations and integrity checks at release promotion only. Additional providers await selection and specific status adapters. 10346c41 and `app/modules/pin/providerAdapter.ts` cover Pinata with unknown endpoints failing closed.
<!-- /todo-section -->

<!-- todo-section: open-issue-reconciliation -->
## Open Issue Reconciliation

[Original criteria L528–556](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L528-L556)

Evidence — all six initial issues were open in the snapshot. No automatic closure or rebuild follows from that state.
- Roadmap `issue-evidence` — Compare the following acceptance evidence with current dev, recording a linked commit and concrete gaps only. This is a read-only comparison. Issue edits need separate authorization.
- #522 — permission ceilings and disabled keys plus manual publishing scopes (cdb9ec06, `test/manualApiKeyScopes.test.ts`). Confirm negative cases for current routes.
- #495 — 10346c41 and a4d044fa cover automatic Pinata reconciliation and operator recovery. Check manual pinning separately from provider confirmation.
- #426 — `app/modules/activityPub/api.ts` and 08087182 cover API and challenge foundations. Keep the three external proofs separate.
- #1214 — a2ff8ffe introduced import controls. Check bounded queued values and rejected imports without partial state in `app/modules/bluesky/index.ts`.
- #1216 — 6d2343e7 added defaults. Verify subscription reports, refresh, review imports and one-off overrides.
- #1218 — 612be1b5 consumed UI 631526c. Verify the subsequent UI pin in `package.json`, lock and frontend publication smoke before concluding parity.
<!-- /todo-section -->

<!-- todo-section: deferred-protocol-epics -->
## Deferred Protocol And Client Epics

[Original criteria L558–570](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L558-L570)

Evidence — `app/modules/staticId/index.ts` and [module contract](../app/modules/staticId/docs/overview.md) cover local bindings and online hints. 02335ad9 selects MLS. Existing cursors (b96f0e82) do not activate wider epics.
- Deferred by priority — browser IPNS accounts and signing (#115), PubSub communication and remote backup, timeline, search, history and extra views (#517, #563, #492, #31), Matrix, Filecoin and decentralized search (#619, #617, #603), mobile and extension (#7, #6). Require separate scopes and explicit reprioritization for each. #55 only concerns comparing IPNS DHT and PubSub event statistics. It does not specify backup behavior.
<!-- /todo-section -->

<!-- todo-section: creator-membership-cutover -->
## Creator membership migration and website cutover (#1425)

[Original criteria L572–584](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L572-L584)

Evidence — a93b69da (#1425), 661b8a07 (#1441), `app/modules/staticSiteGenerator/site/public/creator/useMembershipSession.ts` and 7911a384 (#1502) cover backend, nonce-aware client, paired snapshots and scoped owner payment projections. [Consolidation decision](plans/creator-membership-migration.md#microwavegirls-consolidation-continuation-1502) supersedes older stages. Subscription controls discovery. Plaintext CIDs remain readable.
- Excluded — no old ledger import or replacement of the new seed. Keep recovery records and audit existing obligations separately with authorized access.
- External gates — retained MicrowaveGirls screens require client adaptation, invoice and refund permission checks, immutable site, owner and group binding and both domains in a browser. Verify deployed versions and single-worker ownership before retiring former allocators or workers. No production cutover inferred.
- Decision — only add explicit existing-account Google linking if required. Never link by email automatically.
<!-- /todo-section -->

<!-- todo-section: site-presentation-editor -->
## Site presentation editor and preview (deferred)

[Original criteria L586–601](https://github.com/galtproject/geesome-node/blob/d313f6f00ed5250bb10b5bd35b35950aacb328f5/docs/todo.md#L586-L601)

Evidence — 9871a91c (#1468) and 26fc64b0 (#1470) cover trusted blocks, presets and restricted shell editing. See `app/modules/membership/siteSettings.ts` and [presentation contract](plans/site-presentation.md). Managed layouts (#1764) do not lift the owner deferral.
- Owner deferred — block-order editor with validation and preservation of newer schema versions, plus isolated draft preview for public and full projections. Require access checks, no publication or paid leakage and no arbitrary template, CSS or script execution. Reopen only on explicit scope change.
<!-- /todo-section -->
