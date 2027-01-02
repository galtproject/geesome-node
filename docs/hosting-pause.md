# Universal static hosting is paused after registration

The owner paused stages 2–6. **Resume only on a separate, explicit owner
decision.** A passing review, an accepted technical decision or available
capacity does not restart this work. No launch, deployment or infrastructure
change is authorized.

[PR #1834](https://github.com/galtproject/geesome-node/pull/1834) landed the
[registry](../app/modules/staticSiteGenerator/docs/overview.md#independent-hosting-registry),
disabled by default. [D1–D8](../app/modules/staticSiteGenerator/specs/decisions.json)
remain accepted for the pilot. D7 reserves only the exact canonical hostname.
Parents, children and siblings require their own proofs and grants.
[Storage retention R1 and R2](../app/modules/storage/specs/retention.json)
remain proposed. No release pipeline or public serving is implemented for
this mode.

## How to resume

After owner authorization, **first revisit staging admission and recovery**
against current dev. Review R1 and R2, D4 and the open questions below with
the owner. Record the scope and decisions in a new tracking issue. Restore
only authorized work to the roadmap and obtain an independently reviewed
plan before implementation.

The [active roadmap](../planning/roadmap.json) keeps the tracking epic, its
specification references and the landed registry. An unplanned item can still
appear in next, so the five deferred tasks are outside the queue. The
hosting-pause plan records this handoff only. The table preserves the original
dependency order for recovery. None of these stages is complete.

| Deferred ID | Requires | Scope |
| --- | --- | --- |
| hosting-staging | hosting-registry | Bound archive intake and protect verified roots |
| hosting-activation | hosting-staging | Scoped API, receipts, switch and rollback |
| hosting-delivery | hosting-activation | Isolated delivery and recovery |
| hosting-client | hosting-activation | HTTP contract fixtures and any available SDK adapter |
| hosting-isolation | hosting-delivery and hosting-client | Multi-site isolation, suspension and rollback |

Recover the exact task objects from the [original graph](https://github.com/galtproject/geesome-node/blob/149ba229d82f1e5f745d15db19a1bc7a176bb385/planning/roadmap.json#L194-L285)
or `git show 149ba229d82f1e5f745d15db19a1bc7a176bb385:planning/roadmap.json`.
Preserve IDs, parent, dependency edges and specification references. Reconcile
the epic title and tracking links with the new scope. Do not overwrite
unrelated roadmap changes. Check context, impact, next and ready again.
Restoring a task does not approve its requirements.

## Staging investigation at 149ba229

These are design options from a read-only review of the [source tree](https://github.com/galtproject/geesome-node/tree/149ba229d82f1e5f745d15db19a1bc7a176bb385).
Line references below use that revision. Recheck them before reuse.
The [original design](plans/universal-static-hosting.md#release-protocol)
defines the wider sequence. The proposed staging boundary ends at `ready`
without changing the serving pointer.

1. **Admit before reading.** Reuse `HostingRegistry.withGrant`
   (`app/modules/staticSiteGenerator/hostingRegistry.ts` 202–226) for stage
   authorization. Capture the site, owner, publisher, epoch and grant version.
   Never queue the bearer secret. A worker needs a new SQL check of the
   captured identity, expiry, site and policy at claim and commit.
   Adapt reservation, private-file sync and recovery from
   `app/modules/content/durableUploads.ts` 67–94, 160–224. Its user quotas
   cannot enforce per-site and node budgets across processes.
2. **Validate outside the storage lock.** The upload driver
   (`app/modules/drivers/upload/archive.ts` 24–42) measures after extraction.
   Use bounded streaming ZIP intake in a private directory. Count actual
   bytes and entries, reject path collisions, traversal, links and inconsistent
   headers. Seal a sorted manifest of paths, types, lengths and digests.
   Validate index.html, local references and allowed content before import.
3. **Prove locality twice.** The normal directory helper pins during import
   even with waitForPin disabled (`test/pinnedStorageImports.test.ts` 65–69).
   Consider a narrow Kubo addAll adapter with pin disabled and fixed UnixFS
   options and ordering. Journal the intent before writing. Record the root
   before pinning. Use `proveLocalDag` and offline reads
   (`app/modules/staticSiteGenerator/composedProof.ts` 9–56, 138–176).
   Compare the entire tree, including unexpected entries and every file's
   bytes. Preserve raw link types as in `bash/verifyOwnerSite.ts` 6–38 because
   the JS listing can flatten symlinks. Require offline RPC, bounded reads
   and error trailer checks. Only then call `provePin` with recursive pinning
   (`app/modules/staticSiteGenerator/contentListPublication.ts` 50–59)
   and repeat the full offline proof. Pinning can fetch missing blocks.
4. **Commit under the storage fence.** Require PostgreSQL. Hold shared
   protection from first write through child completion, proofs and durable
   hold. `app/storageLifecycle.ts` 143–157, 203–215, 299–310 permits a
   no-op shared path outside PostgreSQL. A separate connection health check
   alone cannot fence a commit. Consider a short transaction on the session
   holding the lock for lease and authority checks, hold insertion and ready
   status. Keep SQL transactions out of network I/O. Drain cancelled work.
   Quarantine unknown outcomes and block destructive maintenance until
   reconciliation with a fresh lease and repeated proofs. Never blindly unpin.
5. **Protect every removal path.** Register normalized CID references through
   `app/modules/database/index.ts` 629–656. Include shared roots and descendants
   in preflight. Check `app/modules/storageSpace/index.ts` 572–592,
   `storageSpace/siteRetirement.ts` 172–211 and 273–322, and the fallback
   paths in `fileCatalog/index.ts` 742–748 and `chat/attachmentStorageRemoval.ts`
   19–24 under app/modules. Acquire exclusive protection before destructive
   work. Queue processing already takes a shared fence
   (`app/runtime/moduleLoader.ts` 13, 31). Defer deletion if the inventory is
   incomplete or exclusive protection cannot be acquired directly.

### Choices still open

- One release record could double as the job and receipt, with a separate
  CID hold table. Compare this with extending existing queues before adding
  schema. The claim and lease checks in
  `app/modules/staticSiteGenerator/membershipPublisher.ts` 88–99, 131–138
  provide a pattern. Decide how to persist retries, reservations and
  quarantine without allowing stale workers to finalize.
- D4 adopts the [starting limits](https://github.com/galtproject/geesome-node/blob/149ba229d82f1e5f745d15db19a1bc7a176bb385/docs/plans/universal-static-hosting.md#L125-L134)
  for measurement. Decide total retained and temporary budgets per site
  and node, accounting for shared CIDs. Protect active, verified predecessor,
  grace and reader roots. Refuse insufficient capacity and retire manually.
  No fixed copy count. Retention durations still need approval.
- Decide the ZIP profile, manifest encoding and importer version. Store and
  Deflate only are a possible initial subset. Test every limit and one over,
  two-process claims, deterministic CIDs, missing local leaves with a peer
  available (`test/composedLocalDag.test.mjs` 10–42), interruption after pin,
  lost lock or revoked grant before commit, shared CIDs and GC during reads.
  These are future checks. This investigation ran no hosting workloads.
