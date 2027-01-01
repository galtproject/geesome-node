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
- [TODO source index](../docs/todo.md) records the #1823 transfer decisions.
  Find the selected roadmap ID there. Use `node check/todoSectionContext.ts --list`
  and `node check/todoSectionContext.ts <section-id>` with Node 22.21.1 alone.
  The original `npm run todo:sections` and `npm run todo:context -- <section-id>`
  use the application's tsx install. Read the pinned source lines for the full
  requirements, including cross-cutting checks, and cite them and relevant
  issues in the new plan. For offline use run
  `git show d313f6f00ed5250bb10b5bd35b35950aacb328f5:docs/todo.md`.
  Preserve the 16 markers and the original transfer map as history.
  Add new work to the graph only. For a held outcome record satisfaction of
  prerequisites, including explicit owner decisions where applicable, in
  the new tracking issue before admitting a distinct task.
- Preserve [historical plans](../docs/plans/) and their decisions. Record
  delivery and verification in [implemented.md](../docs/implemented.md) and
  update the README summary as required. Never fabricate historical reviews.
  External repositories retain their own plans. Check merged dependency SHAs
  and integration results explicitly before starting dependent work here.

## Universal static hosting

The [proposal](../docs/plans/universal-static-hosting.md) supplies the contract
and staged acceptance checks for `universal-static-hosting`. The P2 placement
groups it with site delivery. The [design plan](plans/static-hosting-design.json)
depends on the landed audit. Its report covers documentation only. The future
item waits for that report to land and has no implementation plan yet.
It can then be scoped into separate reviewed PRs. Keep integration open until
its acceptance evidence exists. No operator, deployment or domain choice is
authorized by eligibility. This new work falls outside the #1823 transfer map.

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

1. [Bootstrap](plans/planning-core.json) landed in d313f6f0 with the original
   16 contexts restored. Keep the report and the historical plans unchanged.
2. [Audit](plans/backlog-audit.json) covers #1823. From d313f6f0 the coordinator
   compares source sections with Git, code, issue scope and delivery records.
   Section checks may proceed independently. One editor integrates provenance,
   the graph and navigation before independent review. An open issue is evidence
   to investigate, never an instruction to rebuild or close it.
3. Transfers depend on the audit directly or through a required predecessor.
   Before merge use `npm run roadmap:next -- --base origin/dev` and
   `npm run roadmap:parallel -- --base origin/dev`. On the reviewed report
   neither should offer transferred tasks. Repeat with `--base HEAD` to
   simulate landing locally. The first wave contains only independent roots.
   Confirm against refreshed dev after a merge preserving report identities.
4. Work in document order within the P1–P4 bands. The CLI can show lower
   priority work immediately. Parallel is a greedy module and file filter.
   Unplanned tasks have no file maps. Check shared fixtures, documentation
   and roadmap writes manually and serialize integration. Never treat a null
   plan as approval. A gate requiring a decision stays outside the graph.
5. For corrections preserve the landed reports and original criteria. Use a
   reviewed follow-up to correct the graph, index and tests together. If the
   transfer must be reversed, reconcile later plans before restoring an active
   TODO. Keep one queue throughout.
