# Composed site durability

Base geesome-node dev 64a255176e965f77c052ede08fa82c086581cf27. One implementation session owns P1–P3 in sequence, coordinator owns this plan, independent review before handoff. Scope is editor / composed group sites and managed replacement GC. Private evidence held by operator in zeligen-gc.md and zeligen-gc.json, outside Git. The audited tree had 4415 local blocks and full offline reconstruction. This is a baseline, not a guarantee for future publications.

## P0 · Meaning of pin fields

Content.isPinned can be null and StorageObject.isPinned defaults to false. These fields participate in logical local/legacy retention alongside pin records (database/storageReferenceHelpers.ts). Kubo pin.add does not mirror them. Setting these flags from pin listings can incorrectly prevent retirement after references disappear. Leave them unchanged. Neither true nor false provides physical proof.

## P1 · Publish under the existing fence

Use shared withStorageFence for the composed generation, starting before reading the composition source. Await the existing exact canonical recursive proof (provePin with pin requested), check fence ownership at promotion and before transaction completion. Preserve queue error handling, revision checks, binding atomicity and staging cleanup. A failed operation must leave the previous version live. Reuse normal composition retries. Gallery receipt replay is specific to content-list.

## P2 · Verify the generated tree before promotion

Reuse the renderer's known paths and expected CIDs. Check source preservation including the explicit index rewrite exception, feed mount, generated assets, required originals and emitted preview targets. Reject missing required dependencies. Keep working original fallback. Prove complete local traversal with bounded Kubo calls, cancellation and negative controls for partial success, missing children and network fallback. Prefer a tested native primitive. The installed dag.export client drops localOnly. Do not treat successful HTTP, arbitrary text matches or root pin alone as completeness. No network crawling, universal JS interpreter, extra per-block pins, new database schema or gallery-specific receipt machinery. State limits for opaque custom content.

## P3 · Guard managed GC

Reuse the same local check and read-only pin proof on current composed roots inside the existing exclusive collectRetiredBlocks path after candidate reconciliation and early return, before repo.gc. Bound reads, deduplicate roots, abort on uncertainty, preserve retry semantics. Keep maintenance restart and unrelated gallery paths unchanged. This does not control external Kubo commands.

## Acceptance

Test valid publication, failure before promotion, pin and tree mismatches, timeout/fence loss, stale publication, missing local child, GC prevention and retry with mocks. Exercise real disposable local Kubo for the new proof. Run targeted tests and Docker regression suite. No operator data in fixtures. No production changes, real GC, release, merges or implicit unpin. Report coverage gaps, costs and compatibility assumptions.

## Implementation and review · #1815

- P1 uses the existing shared fence through transaction completion and the same canonical Kubo proof as gallery publication. The staged directory is cleaned on copy errors. The previous binding survives a rejected proof.
- P2 uses Kubo 0.42.0 DAG statistics with offline mode and progress disabled. The client must receive one complete aggregate for the requested root and no stream error. This checks local DAG readability. It does not independently rehash every block on disk. A successful online traversal can fetch missing data. Keep the two-peer regression when upgrading Kubo.
- The editor records sizes and digests while writing. It lists each directory once and accepts known source CIDs or matching raw hashes. Only remaining files need a bounded streaming comparison. Generated feed paths are checked against the rendered CIDs. Avatar links use the bundled favicon at each depth. An unchanged imported subtree is preserved by CID. The check cannot discover arbitrary external dependencies constructed by user scripts or guarantee that manually authored links resolve.
- P3 scans current group publications in pages of 100, skips ordinary groups and deduplicates canonical composed roots. Metadata-only edits preserve the existing composition. Ambiguous data, missing pins, missing descendants, fence loss or timeout prevent managed GC. Errors returned across tenants do not expose another site's settings or CIDs. No changes to the restart path, global pin metadata, database schema or public APIs.

## Operational limits and verification

The shared preflight budget is 120 seconds for the entire scan, separate from the GC timeout. A repeatedly unhealthy site or a workload exceeding the budget can defer cleanup for the node. After three failed attempts the existing job enters cleanup_failed. Investigate with local-only checks under operator privileges, address the root cause and retry through the existing workflow. A failed admission does not authorize an external GC or a bulk repair.

Run `node --import tsx --test test/composedLocalDag.test.mjs` with Docker available. Two disposable Kubo peers exercise a missing local child, two failed offline proofs, an explicit online positive control and a subsequent successful offline proof. The managed GC regression uses a mock iterator.

A separate offline check used an earlier site export containing 4415 blocks. With known original CIDs, the editor verifier used 99 directory listings and zero file reads via cat. Source, feed, local traversal and recursive pin checks passed. A changed feed CID and a missing expected image were rejected. These are local fixture observations, not production latency guarantees.
