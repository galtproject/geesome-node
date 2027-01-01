# AGENTS

## Scope

These instructions are repo-specific. Follow them when working inside `/Users/microwavedev/workspace/microwave-hub/geesome-node`.

## Project Shape

- `geesome-node` is the backend/API node for the GeeSome stack.
- Main surfaces:
  - `app/` for feature modules and migrations
  - `index.ts` for runtime wiring
  - `check/` for targeted diagnostics and verification scripts
  - `bash/` for operational helpers and deployment scripts
  - `docs/` for repo-local planning notes and generated/reference documentation
- The public README is `README.MD` with an uppercase extension.
- Start docs discovery from `docs/README.md`; use `docs/modules.md` for module ownership and `docs/agent-map.md` for task-to-doc routing.

## Hosted project boundaries

GeeSome owns reusable platform behavior, API and SDK contracts, isolation
and recovery guarantees. Keep each hosted project's identity, domains,
repository links, content, milestones, integration choices, build settings,
deployment workflow and performance targets in that project's own repository.
Keep private operational values in the operator's secure configuration.

Apply this boundary to code, documentation, specifications, decisions, plans,
roadmap tasks, review evidence, examples, tests, commit messages, issue and PR
titles and descriptions. Use only synthetic examples and fixtures, including
reserved names such as `alpha.test` and `beta.test`. Never embed real project
identifiers in negative tests or reports. Before handoff inspect the complete
PR diff and current tracking text. Replace project-specific requirements with
observable platform guarantees or remove them if they belong elsewhere.

## Production Updates

- When a user asks how to update a production Geesome server over SSH, point them to the repo's existing upgrade script as the efficient path: `cd <geesome-node-dir> && npm run docker-upgrade` (or `bash/docker-upgrade`).
- To find the deployed repo directory from a running container, use `docker inspect geesome --format '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}'`.
- Mention that the upgrade script pulls source, selects the matching published image or builds locally with warm BuildKit/Yarn caches, then restarts the `geesome-docker` systemd service. External `.docker-build-cache` export is used when the host builder supports it, and failed preparation leaves the running deployment untouched and does not automatically prune caches.
- Do not tell users to run `bash/docker-prune.sh` before the upgrade script unless they explicitly want an aggressive standalone cleanup.
- Warn that the upgrade script refuses to run with uncommitted local edits, so server-side edits must be committed or stashed before running it.

## Docker Image Publishing

- Docker image publication is a required local release step: the release agent runs it on the operator’s machine after the user merges the final release commit. No CI workflow publishes images. Run the release checks locally and record the verified registry digest before reporting Docker delivery complete; report unavailable Docker/registry access as incomplete publication.
- Read `docs/docker-images.md` when publishing images or preparing a release. `npm run docker-publish` builds/smoke-tests/pushes an exact-commit image; `GEESOME_RELEASE_TAG` adds a matching Git release alias. Never publish dirty sources or claim multiarchitecture support without testing the base image.
- Use `npm run test:docker-images` for image selection and prepared-runtime guards. Use `npm run docker-compose -- ...` for deployed-stack operations so persisted image selection is honored.

## Workflow

- Branch policy: `dev` is the integration/default branch for normal PRs and merges. `master` is the stable release branch; update it only when cutting or promoting a tested release, then tag the release.
- Use `yarn install` for dependency setup.
- `npm run client:releases:import -- --source SOURCE --node TARGET` mirrors an existing signed
  official client release using destination `GEESOME_RELEASE_API_KEY`; no publisher private key
  is required. Do not re-sign or regenerate trust keys for ordinary distribution.
- For targeted work, run the narrow test file first when one maps directly to the touched module. For crypto SQL checks, `npm run test:creator-membership:docker -- --payments-only test/payments/<name>.spec.ts` creates disposable PostgreSQL without the unrelated Kubo/browser publication checks; omit the file to run all payment vectors.
- Prefer `npm run test:docker` as the main full-suite verification path. It runs the suite in Docker with Postgres, IPFS, Node 22, and ffmpeg available, and is optimized for warm reruns after source-only changes by reusing dependency and service caches while still rebuilding the source snapshot.
- For frontend publisher/cache changes, run `npm run test:frontend-dist-publish` and `npm run test:frontend-cache:docker`; the latter verifies BuildKit artifact reuse after layer invalidation, source-change compilation, and immutable image output reuse across fresh containers with a persistent publication volume.
- Keep Docker test dependency installation in the image build. Runtime test scripts should use `bash/test-run.sh` after model sync and migrations instead of calling `yarn test`, so source-only reruns stay quiet and do not replay package-manager warnings.
- Keep default test/start scripts quiet. Use `DEBUG=geesome*` only when module traces are useful, `GEESOME_TEST_LOGS=1` only when test stdout diagnostics are needed, `GEESOME_ACCESS_LOGS=1` only when HTTP access logs are needed, `GEESOME_DEPENDENCY_INFO_LOGS=1` only when dependency fallback info is needed, and `GEESOME_LOG_SQL=1 DEBUG=geesome:database:sql` only when SQL trace output is needed.
- Debug logs that build payloads from object fields, array iteration, JSON serialization, `toJSON()`, or diagnostic-only DB reads must use `helpers.logDebug` / `helpers.logDebugAsync` and safe payload helpers so the work is skipped unless the namespace is enabled.
- Use `npm run test:docker:no-build` only to rerun the exact same already-built source snapshot. Use `npm run test:docker:cold` when persistent Docker test services or data may be stale.
- `yarn test` remains acceptable for quick local checks when the host already has the expected PostgreSQL and media-tooling prerequisites.
- Treat database and static-site-generator migrations as high-risk changes. Check the relevant module-local migration flow before adding or changing migrations.
- Do not add migrations only to create brand-new tables. New Sequelize models/tables are created by `Model.sync({})`.
- For model-sync tables that exist only on unreleased `dev` work and have not reached production/stable release, keep iterative schema changes in the model definition instead of committing temporary migrations. Before promoting a release, add real migrations for schema changes that must upgrade already deployed production tables, production indexes on existing data, constraints, data cleanup/backfills, and type/column changes.
- When touching contracts shared with `geesome-libs` or `@geesome/ui`, review downstream impact before calling the task complete.
- When changing or consuming user-visible `@geesome/ui` behavior, treat the UI e2e/screenshot evidence as part of the node-side verification. The matching `geesome-ui` PR should run `npm run test:e2e:screens`, inspect the JSON screenshot sidecars for broken images, horizontal overflow, unexpected scroll movement, and missing controls, and keep generated screenshots, reports, caches, and `dist` out of Git.
- Use [Planning Core](planning/README.md) and `planning/roadmap.json` as the sole ordered queue. Install the isolated tools, refresh `origin/dev`, inspect `npm run roadmap:next -- --base origin/dev`, then use `npm run roadmap:context -- <id> --base origin/dev` and requirements search. Check `roadmap:ready` before execution. Use `modules.json` and module specs for criteria and decisions. Review `spec:impact` before changes. A proposal or research task never grants product approval. Use one JSON plan per PR. Preserve historical Markdown plans and the approved audit.
- For specifications, decisions or changes to observable behavior, follow the [specification review handoff](planning/README.md#independent-specification-review) before implementation and again on IMPL. Give the independent reviewer the separate guide and full `npm run --silent spec:review -- --base <BASE>` output. Review the affected contract even with an empty delta. Resolve findings and repeat review before recording approval.
- Obtain independent pre-review before coding and commit the approved plan alone. Link it during implementation, verify, then obtain independent post-review and commit the report separately. Review the full `roadmap:diff -- --base origin/dev` including carried changes. PR history requires full coverage. Run `npm run planning:test`, `npm run plan:done -- planning/plans/<slug>.json` and `npm run planning:history -- pull_request` on the clean report. Leave merging to the owner and preserve commit identities. Only landed dependencies unlock work.
- For migrated items find the roadmap ID in `docs/todo.md`. Run `npm run todo:sections` and `npm run todo:context -- <section-id>` with application dependencies or use the Node equivalents in the planning guide. Read the original criteria at the pinned revision and include their reference in the new plan. Preserve source IDs and transfer decisions. Keep holds outside the graph until prerequisites and owner decisions are documented.
- During triage update the roadmap for newly actionable work. Preserve existing plan IDs, record verified results in `docs/implemented.md` and keep README navigation current. Never mirror the queue in Markdown.
- Keep generated API documentation aligned with route changes. When adding, removing, renaming, or changing any `app.ms.api.*` or `module.on*` API handler, update the nearby apiDoc annotations in the same change: URL, method, auth header, path/query/body fields, success/error docs, and examples when the contract changes. Run `npm run generate-docs` or an equivalent targeted apiDoc smoke before handoff. Record new API documentation work in the roadmap.
- Keep the security route inventory aligned with route changes. When adding, removing, renaming, or changing API handlers, run `npm run security:route-inventory:update`, review the auth/permission notes in `docs/security-route-inventory.md`, and then run `npm run security:route-inventory` before handoff.
- Keep the database scalability inventory aligned with large-list and large-table changes. When changing group/content models, migrations, post listing queries, static-site/RSS group-post loading, social-import post scans, or generated manifest post iteration, run `npm run database:scalability:update`, review `docs/database-scalability-review.md`, and then run `npm run database:scalability` before handoff.
- Keep the migration integrity audit aligned with recent migrations. When adding a migration, update `check/databaseMigrationIntegrity.ts` with the final-state indexes, column types, dedupe invariants, relation checks, or an explicit skip rationale, then run `npm run database:migration-integrity` against a migrated Postgres database; use `-- --skip-migration-meta` only for model-sync test databases that did not run Sequelize migrations. Model-sync-only new tables may still add final-state checks, but they should not be listed as covered migrations unless a real migration file exists.
- For restored-backup migration rehearsals, prefer `npm run database:migration-rehearsal`. It requires `CONFIRM_RESTORED_BACKUP=1` and an explicit `DATABASE_NAME`, runs the full migration chain, syncs model-created tables, reconciles canonical `StorageObject` rows from existing `Content`, and then runs the migration integrity audit.
- After restored-backup rehearsals that include groups/posts, also run `npm run database:derived-state-integrity` against the migrated database. Use `CONFIRM_DERIVED_STATE_REPAIR=1 DERIVED_STATE_REPAIR=1 DATABASE_NAME=<db> npm run database:derived-state-integrity -- --repair` only after backup/approval when local published post manifest/static-directory or group manifest derived state needs regeneration.
- Match the project code style documented in `docs/code-style.md` for new code. The hard rule (no inline `if`) applies project-wide; the rest of the doc captures the dominant patterns and where files diverge.
- For dependency-security or Dependabot follow-ups, check open dependency-related issues and PRs before branching. If an open dependency PR already exists and the new work fits its scope, continue that PR branch and push the additional dependency fix there instead of opening parallel dependency PRs.
- Treat chat encryption as unfinished unless private keys stay on clients. Describe group chat as end-to-end encrypted only when the frontend encrypts and decrypts messages using user-held private keys and recipient or device public keys. Backend-side encryption is only a PoC and must not be documented as complete E2EE.
- Treat libp2p chat transport as an online propagation layer, not as durable chat storage. Stable chat work must include opaque message persistence, acknowledgements, retry/backfill, ordering, and offline/device-sync behavior above pubsub.
- Fast-delivery issues usually map to existing modules:
  - `pin` for Pinata/pinning work.
  - `staticSiteGenerator` for static-site options, favicon, generated pages, and frontend delivery.
  - `api` and `database` for API key permissions and expiration.
  - `content`, `fileCatalog`, `storage`, and media drivers for upload, streaming, previews, and content serving bugs.
  - `socNetImport`, `telegramClient`, `twitterClient`, and `tgContentBot` for social backup/import work.
  - Chat E2EE spans `geesome-ui`/client key handling, `geesome-libs` protocol helpers, and `geesome-node` delivery/storage APIs.
  - ActivityPub/Fediverse work belongs in a dedicated API/integration module and should map GeeSome groups/posts/users to interoperable actors, objects, inbox/outbox flows, and signatures.

## Safety

- Preserve production-oriented operational scripts in `bash/` unless the user explicitly asked to change deployment behavior.
- Do not assume `main` is the base branch here. Check the hub manifest or local Git state first.
- Never commit `.env` or secrets.
- Do not land dependency bumps from Dependabot PRs without running the relevant module tests and checking whether `geesome-libs` or `@geesome/ui` lockstep changes are needed.
