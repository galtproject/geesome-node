# Planning changes on dev

[Setup](#setup) · [Ownership](#ownership) · [Specifications](#specifications-and-selection) · [Specification review](#independent-specification-review) · [Reviewed changes](#reviewed-changes) · [Migration plan](#migration-plan)

## Setup

Use Node 22.21.1, Git with full history and Corepack (Yarn 1.22.22).
Run everything from the repository root. Only the first command installs tools.
The private planning package pins [App Master](https://github.com/MicrowaveDev/app-master/tree/ec4c6dd957b248e4c592ab983530dfb19cf00d90)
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

Universal static hosting is [paused after the registry](../docs/hosting-pause.md).
Keep stages 2–6 outside the queue until the owner explicitly resumes work.
Use `npm run roadmap:context -- universal-static-hosting --base origin/dev`
for the tracking epic. The hosting-pause report covers documentation only.

- [Roadmap](roadmap.json) owns the order and dependencies of adopted work.
  Dependencies and unresolved specifications can block delivery. A milestone groups related items.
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
  verified product delivery in [implemented.md](../docs/implemented.md) and
  update the README summary as required. Never fabricate historical reviews.
  External repositories retain their own plans. Check merged dependency SHAs
  and integration results explicitly before starting dependent work here.

## Specifications and selection

[Modules](../modules.json) register criteria and decisions near the code.
Use the [format and review rules](https://github.com/MicrowaveDev/app-master/blob/ec4c6dd957b248e4c592ab983530dfb19cf00d90/playbooks/planning.md#specification-core).
Use stable references on leaves. For an approved criterion committed before
BASE, replace the local requirement text and check with a spec reference.
Keep local IDs for evidence. A new design can introduce proposed criteria
in its implementation without claiming delivery of those requirements.

```sh
npm run modules:list
npm run spec:search -- Idempotency-Key
npm run spec:context -- staticSiteGenerator/hosting/R1
npm run spec:impact -- staticSiteGenerator/decisions/D1
npm run roadmap:context -- hosting-registry --base origin/dev
npm run roadmap:ready -- --base origin/dev
npm run roadmap:review -- --base origin/dev
npm run roadmap:breakdown -- --base origin/dev
npm run roadmap:diff -- --base origin/dev
```

Next reports the action. Select execution only from ready or its disjoint
parallel subset. Review includes repairs. Breakdown lists unsplit epics.
No null plan, stale approval or requested change authorizes execution.
Keep technical rationale in the [hosting design](../docs/plans/universal-static-hosting.md).
Apply the [hosted project boundary](../AGENTS.md#hosted-project-boundaries)
to plans, evidence and tracking text. Test reusable behavior with synthetic
fixtures. Record private choices and workflows in the owning project only.

## Independent specification review

When a specification, decision or observable guarantee is in scope, run the
following before implementation and again on the reviewed implementation.
Use the full BASE SHA from the plan. For renewed scope include the cumulative
comparison from prBase and the latest iteration.

```sh
npm run --silent spec:review -- --base "$BASE"
```

Give a read-only reviewer the [separate specification guide](https://github.com/MicrowaveDev/app-master/blob/ec4c6dd957b248e4c592ab983530dfb19cf00d90/playbooks/specification-review.md),
complete command output, original request, local rules, candidate revision or
draft, changed paths and test evidence. The command compares registered records
on disk with Git. An empty delta still requires review of the affected contract,
callers, prior decisions and tests. UI or runtime checks remain subject to the
project rules. For a proposal identify future tests without claiming they ran.

Ask for a regression example for each gap and justification for each cut.
Resolve material findings and repeat the independent check. Record the verdict
in preReview risks or recommendations and the relevant postReview evidence.
Review quality never grants product approval.

## Reviewed changes

1. Start a clean branch from current dev. Select an unblocked item, record BASE
   and run `npm run plan:new -- short-slug`. Fill the draft, map requirements
   to implementation, tests and review. Run
   `npm run plan:ready -- planning/plans/short-slug.json`. Read the pinned
   [review guide](https://github.com/MicrowaveDev/app-master/blob/ec4c6dd957b248e4c592ab983530dfb19cf00d90/playbooks/planning-review.md).
2. Obtain independent pre-review before coding. Record approval, BASE and the
   complete file map including the plan and roadmap. Check ready again.
   On renewed scope in an existing PR use a new BASE and record the full
   merge base as preReview.prBase. Review the union of both diffs.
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

CI checks the actual PR head with full history. The PR history command
includes `npm run roadmap:coverage -- --base origin/dev`. Every PR needs
one report covering all changes since the merge base. Every linked plan must be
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
   Check the source mapping and compare status with origin/dev and HEAD.
   Preserve landed reports. Correct later findings in a new reviewed plan.
   Work within P1–P4 bands and serialize shared writes, including the graph.
