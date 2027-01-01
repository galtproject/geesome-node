# GeeSome Node Repository Instructions

- This repo is the backend/API node for the GeeSome stack. Follow `AGENTS.md` in the repo root for local conventions.
- Apply [hosted project boundaries](../AGENTS.md#hosted-project-boundaries) to code, docs, specs, decisions, tasks, review evidence, tests, examples, issues and PRs. Use synthetic fixtures only. Keep project identity, configuration and adoption decisions in that project’s repository.
- Use `yarn install` for dependency setup and `yarn test` as the default verification command for code changes.
- Do not assume `main` is the base branch here. Check the hub manifest or local Git state first.
- Treat database migrations and static-site-generator migrations as high-risk. Review the relevant migration flow before adding or changing migrations.
- When touching contracts shared with `geesome-libs` or `@geesome/ui`, review downstream impact before calling the task complete.
- Preserve production-oriented scripts under `bash/` unless the task explicitly requires deployment or operational changes.
- Track priorities and dependencies only in `planning/roadmap.json`. Follow `planning/README.md` and retain `docs/todo.md` as the original source index.
- Do not describe chat groups as finished or secure E2EE until encryption/decryption happens in the frontend with user-held private keys and recipient/device public keys.
