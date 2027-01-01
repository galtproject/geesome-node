# Planning changes on dev

[Setup](#setup) · [Ownership](#ownership) · [Reviewed changes](#reviewed-changes) · [Migration plan](#migration-plan)

## Setup

Use Node 22.21.1, Git with full history and Corepack (Yarn 1.22.22).
Run everything from the repository root. Only the first command installs tools.
The private planning package pins [App Master](https://github.com/MicrowaveDev/app-master/tree/156b96fd1816efac1097c8b6640b65e0b3ac1bbf)
separately from application dependencies. Docker excludes this directory.

```sh
corepack yarn --cwd planning install --frozen-lockfile --ignore-scripts --non-interactive
npm run planning:test
git fetch origin dev
npm run roadmap:status -- --base origin/dev
npm run roadmap:next -- --base origin/dev
npm run roadmap:parallel -- --base origin/dev
npm run requirements:search -- "TODO" --json
```

## Ownership

- [Roadmap](roadmap.json) owns the order and dependencies of adopted work.
  Only explicit dependencies block tasks. A milestone groups related items.
  An unlinked item can appear in next. Keep deferred requests out until released
  by the owner. Confirm write boundaries before using parallel suggestions.
- Each linked JSON plan owns one PR's contract, file map and review evidence.
  Search by path and scenario before changing earlier decisions.
- [Active TODO](../docs/todo.md) owns unmigrated work. For a transfer, retain
  the original section ID and issue in the new plan source, preserve acceptance
  criteria and replace the transferred text with a pointer where needed.
  Keep remaining work in the section. Update the ID list in
  [the regression test](planning.test.mjs) in the same PR as any intentional
  addition, reordering or retirement. Review the diff for lost work.
- Preserve [historical plans](../docs/plans/) and their decisions. Record
  delivery and verification in [implemented.md](../docs/implemented.md) and
  update the README summary as required. Never fabricate historical reviews.
  External repositories retain their own plans. Check merged dependency SHAs
  and integration results explicitly before starting dependent work here.

## Reviewed changes

1. Start a clean branch from current dev. Select an unblocked item, record BASE
   and run `npm run plan:new -- short-slug`. Fill the draft, map requirements
   to implementation, tests and review. Run
   `npm run plan:ready -- planning/plans/short-slug.json`. Read the pinned
   [review guide](https://github.com/MicrowaveDev/app-master/blob/156b96fd1816efac1097c8b6640b65e0b3ac1bbf/playbooks/planning-review.md).
2. Obtain independent pre-review before coding. Record approval, BASE and the
   complete file map including the plan and roadmap. Check ready again.
   Commit only the approved plan as PLAN. Keep BASE through PLAN exclusive
   to this file. Revisit scope changes with the requester and repeat review.
3. Link the plan as `plans/short-slug.json` in the roadmap during implementation.
   Preserve the approved contract. Run targeted product checks and
   `npm run planning:test`. Commit implementation as IMPL.
4. Obtain independent review of BASE through IMPL. Record PLAN and IMPL SHAs,
   evidence for each requirement and any file deviations in postReview.
   Mark verified tasks done. Commit only the plan as a separate report.
   After fixes clear postReview, verify and review the new IMPL and commit
   a replacement report. Never edit a landed plan for a follow-up.
5. On a clean report head run `npm run plan:done -- planning/plans/short-slug.json`
   and `npm run planning:history -- pull_request`. Share results in the PR.
   The owner merges into dev preserving commits. Squash and rebase can break
   ancestry. After merge update local dev and origin/dev, then run
   `npm run planning:history -- push` on dev.

CI checks the actual PR head with full history. Every linked plan must be
landed or independently reviewed with no outstanding dependencies on a PR.
On dev every linked plan must be landed. A stale report fails either check.
Inspect its reason, working tree, base ref and commit ancestry before retrying.
A clean status alone cannot establish reviewer identity or product correctness.

## Migration plan

1. For [#1821](https://github.com/galtproject/geesome-node/issues/1821) the
   coordinator owns [the bootstrap contract](plans/planning-core.json).
   From dev 4d0ae459, the first TODO marker nested the second at line 41.
   Restore the boundary and verify all 16 contexts. In parallel the isolated
   CLI can be checked without installing the application. Integrate both
   checks in CI, obtain independent review and verify the report before merge.
2. After landing, the backlog audit owner compares each section with issues,
   historical plans and shipped evidence. Propose bounded slices, dependencies
   and retained deferrals for review. Keep product changes and deployment
   outside the audit. No Docker sites pilot has been selected.
3. To roll back adoption, revert tooling, workflow, instructions and scripts
   together through a reviewed PR. Keep the TODO fix and preserve evidence in
   Git. Reconcile any subsequent transfers before retiring the roadmap.
