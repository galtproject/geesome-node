# Editor search indexing (#1804)

One implementation session owns UI 6413201 (master) then node 0f405b83 (dev) in
/private/tmp/gs-index.775L/{ui,node}. Coordinator owns plan and integration review.
The current editor loads only revision and document and republishes stored options.
Review chose the existing publication confirmation over draft schema changes.

1. Add one localized checkbox to publication review. Explain that applying requires successful publication and disabling indexing leaves the site public. Hide on old servers. Reset on cancel or site switch. Submit only changed values. Do not claim success until the queue succeeds.
2. Expose a strict boolean on editor load. Accept an optional strict boolean on publish. Preserve stored settings on omission and false on explicit opt-out. Reuse permissions, revision, render, HTTP and feed policies. Pin the verified UI in node.
3. Verify checkbox, mobile and desktop screenshots and sidecars, keyboard, cancel, queue errors, republish, legacy compatibility, invalid values and headers. Build UI on Node 18. Use targeted node tests and review both diffs.
4. Deliver UI PR then dependent node PR. No live changes, merge, DNS, nginx, schema or new API routes. Document tests and any limitations.

## Verification

Session 01a2be4d-bfd0-7633-9bf9-f522f65974cb delivered UI 6f813f4 (PR #51,
same tree as merged bbee65d) and node d782bd5b (PR #1805). Coordinator reviewed
the diffs and mobile captures. Node 18 build, 9 Chrome editor scenarios with
mocked services, 20 screenshot sidecars, 37 editor tests and 4 PostgreSQL/Kubo
integration tests passed. A failed cutover retained the former indexing choice.
Omitted settings follow changes made while queued. The route inventory and scoped
apiDoc checks passed. Full apiDoc generation hit a plugin path error. Full Docker
coverage and production changes were outside this run. Node merge remains with the owner.
