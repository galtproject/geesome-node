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
