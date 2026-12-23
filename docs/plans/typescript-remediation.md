# TypeScript audit and remediation plan

[Baseline](#baseline) · [Experiments](#experiments) · [Work packages](#work-packages) · [Verification](#verification) · [Reproduction](#reproduction)

**Status** — Audit complete at [0642f424](https://github.com/galtproject/geesome-node/commit/0642f42437fae7fee59324aa734f6b62b4afee36).
Implementation pending. [Audit issue #1756](https://github.com/galtproject/geesome-node/issues/1756).

**Goal** — Make type checking a reliable release check for the backend, its
tools and tests. Preserve runtime behavior and the existing creator UI checks.
Treat stricter compiler settings and intentional behavior changes as separate work.

## Baseline

[Download the diagnostic inventory](./typescript-diagnostics.csv) or filter it
by area, scope, path and TypeScript code. Each row represents one compiler
diagnostic at the audited revision. Summaries contain the first line, shortened
to 190 characters where necessary. Locations can move after edits.

| Source | Root config | Expanded check | Added |
| --- | ---: | ---: | ---: |
| Backend and site files in app | 101 | 157 | 56 |
| Tests | 269 | 269 | 0 |
| Pinned geesome-libs sources | 45 | 45 | 0 |
| Tools in check | 0 | 17 | 17 |
| Process entry point and docs publisher | 0 | 3 | 3 |
| **Total** | **415** | **491** | **76** |

The [root config](../../tsconfig.json) selects tests and library sources.
Most application files enter the program through imports. A computed module
path in the [loader](../../app/runtime/moduleLoader.ts) cannot enumerate all
factories for the compiler. Root coverage was **576 of 662 tracked .ts files**.
The gaps were 49 in app, 35 in check and both top-level entry points. Expanded
coverage was 662 of 662. All 415 original file, position and code combinations
also appear in the expanded run. The two totals overlap.

A separate backend probe reached 410 tracked files and reported 176 diagnostics
(150 in app, 3 at the root and 23 in geesome-libs). The expanded run deliberately
applies Node16 rules to browser files too. Seven expanded diagnostics in
the creator subtree concern explicit TypeScript extensions. The dedicated
[creator config](../../app/modules/staticSiteGenerator/site/tsconfig.json)
uses Bundler resolution and passes its strict Vue check. Keep those different
execution environments in mind when assigning fixes.

**Comparison with the previous report.** With a physical dependency directory,
the root check went from 442 at bed3e374 to 415 after the runtime refactor.
The 27 removed diagnostics involved application interface compatibility.
The earlier 433 included 18 duplicate library reports through a symlink.
Use the same compiler, package tree and scope for comparisons.

## Experiments

Two isolated changes to the compiler's in-memory source input identified
cascades. No substitutions were written to the project or installed dependencies.

| Expanded check | Diagnostics | Reduction |
| --- | ---: | ---: |
| Unmodified | 491 | 0 |
| Resolve the base class in JsIpfsServiceNode.ts with the relative .js suffix | 456 | 35 |
| Make only the outbox test helper's body parameter optional | 467 | 24 |
| Both substitutions | 432 | 59 |

The combined root count was 362. These are compiler results. Runtime tests
on the proposed changes are still required. Neither change fixes the entire
affected subsystem.

- **Library inheritance.** The [base import at line 10](https://github.com/galtproject/geesome-libs/blob/e16370089c4def674821fa85e8795379e7f2c671/src/JsIpfsServiceNode.ts#L10)
  accounts for 10 reports in that class, 6 in the Node Kubo adapter, 17 in
  creatorMembershipIntegration and one each in creatorMembershipPublicationAssembly
  and pinnedStorageImports. The integration file still has 21 reports.
- **Test helper.** In [localClientOutboxIntegration](../../test/localClientOutboxIntegration.test.ts)
  lines 16–18, an omitted body selects GET. Make omission explicit in the
  fixture type and preserve the POST path. The remaining three reports involve
  the producer field lost when spreading an untyped extra object.
- **Passing tests can hide faulty setup.** The second case in
  [privateGroupApiUnit](../../test/privateGroupApiUnit.test.ts) assigns
  `module.getMembershipSnapshot` at line 110 outside the first case's local
  scope. It registers a different inline object. The POST still passes because
  [version validation](../../app/modules/privateGroup/api.ts) rejects the request
  before invoking the create handler. Replace the stray assignment with a
  local fixture and assert that invalid input never invokes creation.

## Work packages

The following IDs match the CSV. Counts assign each diagnostic to one area by
file. Fixing an upstream contract may remove reports in several areas. Recount
after every merge. The owner of a shared declaration edits it once and coordinates
changes with consumers. All packages below are pending.

| ID | Owner and write scope | Reports | Prerequisite | Completion evidence |
| --- | --- | ---: | --- | --- |
| GATE | Build maintainer, configs and check scripts | — | Audit | Reproduce both baselines and fail a deliberately introduced type error |
| LIB | Library maintainer, geesome-libs then consumer pin | 45 | GATE | Tests in library, client compatibility and Node import checks |
| CORE | Backend maintainer, contracts, group, content, database, API and remaining core modules | 40 | GATE, reconcile after LIB | Validate returned data, pagination and route behavior |
| STORAGE | Storage maintainer, storage, pin, storageSpace | 17 | LIB and CORE | Verify Kubo, pin, removal and lookup behavior |
| MEDIA | Media maintainer, imageComposition and drivers | 33 | CORE | Exercise replay, access checks and raster output |
| SOCIAL | Integration maintainer, ActivityPub, Bluesky and social modules | 46 | CORE | Verify imports, authorization, paging and queue receipts |
| SITE | Publishing maintainer, staticSiteGenerator, membership and payments | 14 | CORE and creator config decision | Run Vue, membership and replacement tests |
| TOOLS | Tooling maintainer, check, migration config writers and root entry points | 27 | LIB | Resolve ESM imports and type browser probes |
| TEST | Test maintainer, test fixtures and mocks | 269 | Start isolated helpers after GATE, finish after producers | Preserve all assertions and compare executed and skipped cases |
| CI | Build maintainer, aggregate check and required checks | — | All packages | Zero diagnostics with complete coverage and passing regression suites |

**First changes.** Land GATE first. In parallel, prepare the LIB import fix
and the isolated TEST helper corrections. After the pin is settled, prioritize
CORE storage waits and route handling, then STORAGE and MEDIA. These paths
affect persisted data and access decisions. SOCIAL, SITE and TOOLS can proceed
once their shared types are stable. Reassign residual test failures to TEST.
Keep configuration changes separate from functional patches.

### 1. Establish coverage and pin the dependency

**GATE.** Introduce reproducible no-emit checks for the backend, tools and tests
and keep the existing Vue check. Compare their combined source lists with
tracked files. Assign all creator files to a real checker, including files
reached through tests. An exclude pattern alone cannot prevent an import.
Do not globally switch Node code to Bundler resolution. Keep a combined
diagnostic report during migration. Compare normalized file, code and message
with multiplicity against the base on the same toolchain. Ignore absolute
checkout prefixes and line shifts. A smaller total alone can hide a regression.
Prove the check detects a new error in a dynamically loaded factory.

**LIB.** The audit used the Node dependency pin e1637008. All 28 installed
source files matched that revision. [Library PR #166](https://github.com/galtproject/geesome-libs/pull/166)
merged at b705d97. Verified that master 83962a7 contains the pinned commits
f990ffd and e1637008 and that both IPFS service files and the pinned-import
test match the pin. All 30 focused Kubo import tests passed on that master.
The Node pin is unchanged. Start library fixes from current master and verify
its newer browser helper with downstream consumers before repinning Node.

Fix the base class
import first, then the remaining Node16 specifiers (27 TS2835 in the library
including the first). Inspect actual package exports for the three TS2307
reports and the uint8arrays default imports. Recheck inherited members before
adding declarations. Run npm test in the library and verify downstream UI
imports. Update the Node dependency and lockfile only after the tested library
revision is available. Never patch node_modules as the product fix.

### 2. Settle shared contracts before changing consumers

**CORE.** The following sites have different causes despite similar diagnostics.

| Evidence | Action and acceptance test |
| --- | --- |
| [Manifest service](../../app/services/manifests.ts) lines 45–55 accepts options that [IGeesomeApp](../../app/interface.ts) omits | Type waitForStorage and waitForPin. Preserve the awaited writes in group and entityJsonManifest. Test delayed storage and rejection before publishing the reference. |
| [Content](../../app/modules/content/index.ts) lines 1257, 1355–1366 and 1534 | The stat result supersedes the initial content size. Make the redundant input optional or remove it across callers. Test absent stat, zero size and conflicting metadata. |
| [Database](../../app/modules/database/index.ts) line 725 casts findAll to a single record | Keep the array contract. Verify empty and multi-row results with active-content filtering. |
| [Group](../../app/modules/group/index.ts) lines 1054 and 2290–2349 | Declare canReplyToPost and match setPostContents inputs, transaction and result to actual callers. Preserve permission denials and rollback. |
| [Cursor helper](../../app/helpers.ts) lines 247–256 computes field names | Separate default publishedAt/id from custom key pairs. Exercise full, partial and offset pages, tied timestamps and custom keys. |
| [GET registration](../../app/modules/api/index.ts) lines 235–240 accepts two arguments | Group, imageComposition and socNetPublishing pass a third storageReadOnly option. Verify actual GET handling and both publication aliases before removing ignored metadata. A change to admission behavior requires separate tests and review. |

Extend the module registry with existing provider interfaces where missing,
including socNetAccount and socNetImport. Respect optional configurations and
retain dependency checks. Inspect [post columns](../../app/modules/group/models/post.ts)
before typing repliesCount, repostsCount and directoryStorageId. Distinguish
persisted rows, partial projections and ORM methods. The user-facing response
must not gain private fields as a side effect of aligning types.

### 3. Work in parallel within the ownership boundaries

- **STORAGE** — Recheck [ipfs-http-client](../../app/modules/storage/ipfs-http-client.ts)
  after LIB. The GC iterator signature still fails in the experiment. Check
  header iteration, file listing arguments and typed pin/retirement records.
  Cover missing objects and failed removals with kuboGcUnit, storageRpcUnit,
  pinUnit and storageSpaceUsage. Run pinnedStorageImports and real Kubo cases.
- **MEDIA** — The previously uncovered [composition factory](../../app/modules/imageComposition/index.ts)
  contributes 27 diagnostics. Type claim results as replay or acquired before
  accessing response or recovery. Type content maps at construction. Resolve
  the SVG mismatch with [ContentMimeType](../../app/modules/database/interface.ts)
  while preserving sticker verification, ownership checks and the raster-only
  original rule. Exercise duplicate requests, stale claims, invalid stickers
  and revisions with imageCompositionOperation, Raster, Svg and Integration suites.
- **SOCIAL** — Start with [ActivityPub](../../app/modules/activityPub/index.ts)
  line 5072, where the actor map loses key and value types. Preserve numeric
  IDs and handle missing actors. Align [Bluesky sync input](../../app/modules/bluesky/interface.ts)
  with moderationPolicy at the call site. Check pagination and denial paths.
  Verify provider transport argument types and missing target fields with
  activityPubModule, blueskyModule, deviantartStatistics and localClient tests.
- **SITE** — Check runtime composition before declaring missing methods.
  [Replacement worker](../../app/modules/staticSiteGenerator/replacementWorker.ts)
  attaches processQueue at configuration time. Type the configured object and
  the publication/invalidation methods on membership. Validate route defaults,
  checkout request types and failure handling. Run replacementAdmission,
  creatorMembershipIntegration and the creator Vue check.
- **TOOLS** — Address the two root files and six migration configuration
  writers (seven diagnostics) alongside the 17 check diagnostics. Use Node16-compatible package
  entry points, typed pagination stubs and narrowed browser elements. Smoke
  test imports in a disposable environment. No migration or production write
  is required to typecheck a configuration writer.
- **TEST** — Start with the two fixture findings above. Then review group.test
  (47), creatorMembershipIntegration (38) and localClientOutboxIntegration
  (27) against the updated producers. Type empty pagination defaults in
  pinUnit and activityPubModule. Keep the final date normalization after
  overrides in activityPubModule lines 4941–4950. Use domain-specific list
  filters instead of widening all IListParams. Check both success and failure
  assertions. Leave integration suites enabled.

## Verification

Run the focused tests for each package, then the combined gates. A behavior
change needs its own reproducer, fix and review. Avoid new suppressions,
blanket casts, relaxed compiler options and silent coverage exclusions.

- During this audit the following seven suites passed **140 tests** with an
  isolated PostgreSQL database. The initial operation suite setup failed
  without PostgreSQL. The repeat run used a disposable instance.
- For integration work use an isolated database and storage. Outbox tests
  flush test data. Report real Kubo cases as skipped unless
  `CREATOR_MEMBERSHIP_TEST_IPFS_URL` points to a dedicated test instance.
- Run the database scalability and security route inventories for affected
  contracts. Compare any existing drift against the same base. Refresh API
  documentation when route contracts change.
- Before closing CI, run `npm run test:docker`, the library's `npm test`,
  the creator Vue check and all no-emit checks on a clean installation.
  Confirm the active CI provider before enabling required checks. The snapshot
  contains a legacy Node 10 Travis config. Retire the temporary diagnostic
  comparison when zero is enforced. Consider strictness separately.

```bash
node --import tsx ./node_modules/.bin/mocha --require ./test/setupQuietLogs.cjs \
  test/{privateGroupApiUnit,activityPubModule,blueskyModule,imageCompositionUnit,imageCompositionOperation,imageCompositionRaster,groupApiSecurityUnit}.test.ts -t 20000
```

## Reproduction

Use an isolated checkout at the audited SHA. The audit used Node 22.21.1,
Yarn 1.22.22 and TypeScript 5.8.3 with a physical copy of installed dependencies.
For a fresh reproduction install with `yarn install --frozen-lockfile`.
Run from the repository root in Bash. The three tsc invocations currently
exit 2. The Vue command exits 0. Keep the logs separate.

```bash
audit_dir=$(mktemp -d)
config=$(mktemp ./ts-audit.XXXXXX)
trap 'unlink "$config"' EXIT
node_modules/.bin/tsc --noEmit --pretty false --listFiles > "$audit_dir/root.log"
printf '%s\n' '{"extends":"./tsconfig.json","include":["index.ts","publish-docs.ts","app/**/*.ts","check/**/*.ts","test/**/*.ts","types/**/*","node_modules/geesome-libs/src/**/*"]}' > "$config"
node_modules/.bin/tsc --noEmit --pretty false --listFiles -p "$config" > "$audit_dir/expanded.log"
printf '%s\n' '{"extends":"./tsconfig.json","include":["index.ts","publish-docs.ts","app/**/*.ts","types/**/*"],"exclude":["app/modules/staticSiteGenerator/site/public/creator/**"]}' > "$config"
node_modules/.bin/tsc --noEmit --pretty false --listFiles -p "$config" > "$audit_dir/backend.log"
grep -c 'error TS' "$audit_dir"/*.log
npm run test:ssg-creator-types
```

To audit coverage, intersect the absolute paths from each log with
`git ls-files '*.ts'` after converting both lists to repository-relative
paths. Compare diagnostics by file, line, column and code at this revision.
The CSV is a historical snapshot. Recompute the baseline before implementing
each package and record remaining failures and skips in its PR.
