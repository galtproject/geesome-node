# Managed sites up to 10,000 pages

[Scope](#scope) · [Workstreams](#workstreams) · [Verification](#verification)

## Scope

Target 10,000 page records per managed site under independent resource limits. Preserve existing URLs, revisions, indexing choices, security policy, owner checks, image budgets, recursive pins and local DAG proofs. No production publication, shop implementation, new database schema or incremental build engine. Baseline node 17ff0e08 and UI bbee65dd. Synthetic repeats of a 91-page portfolio previously produced 11.25 MB JSON and 62 MB HTML with shared CSS. Repeated media is not evidence for 10,000 unique image sets.

## Workstreams

- P1. Node renderer owner. Share versioned CSS and fonts on managed sites. Reuse hash-based media routing and validated CSS. Preserve critical font behaviour and asset paths including CID mounts. Retain compatibility for inline themes. Test cache invalidation, old paths, CSP and cold navigation.
- P2. UI owner in parallel. Keep the existing revisioned document and API. Bound rendered rows, show the selected page, avoid reactive traversal and full comparisons while typing. Exercise last page, filtering, edits across pages, undo, reorder, preview, publication review, failed saves and mobile return. Verify browser timings and screenshots. Cap creation using server capabilities with a fallback of 100 for older nodes.
- P3. Node renderer owner after P1. Reuse renderEditorPages and directory rewriting. Emit HTML progressively, bound large lists with pagination, check 1 MiB root before storage. Preserve alias, relative link and collision checks. Compare outputs and resource use.
- P4. Node publication owner alongside P1. Supply limits to UI. Validate 10,000 pages, 30 sections, 16 MiB JSON, 128 MiB HTML, unchanged media quotas. Reuse defaults for SEO and paths. Reject overflows early with useful errors. Coordinate shared files with renderer.
- P5. Publication owner. Use existing async operations to return a job before heavy processing. Check revision and ownership at execution and cutover, handle duplicate requests and recovery. Keep existing storage proofs and protect the current root on failure.
- P6. Integration owner. Prepare fixtures independently. Integrate UI first then node. Test 100, 1,000, 10,000 records, publication and repeat, stale drafts, failure and retry. Use isolated PostgreSQL, node, UI and offline Kubo. Only run GC on disposable local data after checking isolation. Check old and new roots, all paths and media availability. Report resource measurements and unverified cases.

## Verification

Record tests, deviations and review resolutions here. No private fixtures in Git. Merge belongs to the maintainer.

## Reviewed contract

After independent review, retain 30 sections. UI consumes optional top-level maxPages on editor load, default 100. Keep independent media, alias and SEO override quotas. No public ability to assert an editor job. Use the existing private queue path with controlled explicit retry, without extending content-list recovery. Measure directory proof work separately. P1 and P3 share a renderer owner. P4 and P5 share a publication owner. UI and local test fixtures proceed independently. Coordinator owns this plan, integration and final delivery.

## Integrated results

Completed P1–P6 locally. The UI change is galtproject/geesome-ui#53. Review caught a mobile theme hiding navigation, queue draining after editor jobs, localized conflict feedback and excessive cancellation listeners during Kubo reads. The final implementation uses a navigation role on the pager, drains the existing FIFO and isolates each proof read under the original deadline.

The isolated test used PostgreSQL 16, offline Kubo 0.42.0 and a local portfolio export. We repeated page content with unique slugs and reused 795 original assets. Each size was published twice with the same resulting CID within each pair. The baseline uses 17ff0e08, intermediate runs 507be419 and the largest run 7ca03909. This was a capacity check. Host contention affected the first 1,000-page run, so timings do not establish throughput.

| Records | Managed paths | HTML bytes including feed | Root HTML bytes |
| --- | --- | --- | --- |
| 91 | 102 | 9,164,301 | 84,330 |
| 100 | 111 | 9,949,866 | 84,330 |
| 1,000 | 1,018 | 7,566,315 | 3,421 |
| 10,000 | 10,100 | 71,924,919 | 3,421 |

The largest document was 11,031,345 bytes. Queue submission took 182 and 18 ms, publication took 52.9 and 58.0 seconds including directory proofs of 9.49 and 14.67 seconds. Peak process RSS was about 1.46 GiB. A failed theme build preserved the prior publication. After GC on the disposable repository all four recursive roots retained identical paths, lengths and SHA-256 digests. The largest tree contained 11,857 files. The gateway served all 10,100 managed paths. After the final listener fix (2f753673) we reran the proof separately on 11,803 non-feed files from the same post-GC tree in 7.97 seconds with zero listener warnings.

Browser checks covered previous and next links at 390 and 1440 px, and login, search, last-page edits and undo at 375 and 1280 px against the loopback API with browser IPFS and peer discovery stubbed. Save and publication were exercised separately in editor fixtures and the local service. Targeted Node tests passed (77), as did UI editor scenarios (14). Repository-wide TypeScript checks still report baseline errors.

## Rollout

Merge UI first and retain the referenced UI commit. Deploy updated sites-nginx rules before republishing large sites so versioned theme files resolve. Verify a cold visit, cached navigation and publication status on the target environment. Existing sites need no bulk migration. The 10,000 record ceiling includes drafts. Check document size and media quotas separately before importing a large catalog. The experiment did not cover 10,000 distinct media sets or concurrent large builds.
