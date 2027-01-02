# GeeSome Node Documentation

This directory is the documentation portal for GeeSome Node. It combines generated
API reference output with handwritten architecture, operations, and module notes.

## Start Here

- [Client releases](../app/modules/clientReleases/docs/overview.md): signed installer hosting, public download/discovery and release operations.

- [Generated API reference](./index.html): rendered apiDoc output generated from
  route annotations in `app/modules`.
- [Backend architecture and publishing flows](../app/README.md)
- [TypeScript audit and remediation plan](./plans/typescript-remediation.md)
- [Module docs index](./modules.md): map of modules and module-owned docs under
  `app/modules/<module>/docs/`.
- [Agent docs map](./agent-map.md): task-to-doc routing for agents and maintainers.
- [Agent-friendly API recommendations](./agent-friendly-api-recommendations.md):
  public discovery, immutable asset, auth, error, async, and batch contracts.
- [Agent-friendly API implementation plan](./agent-friendly-api-implementation-plan.md):
  current-state gaps, delivery phases, workstreams, rollout, and verification.
- [Agent-friendly asset API](./agent-friendly-api.md): discovery-first curl and
  executable Node upload/verification workflow.
- [API problem codes](./api-problems.md): stable error codes and client behavior.
- [Roadmap](../planning/roadmap.json) owns task order and dependencies.
- [TODO source index](./todo.md) preserves migration decisions and original criteria.
- [Local social publishing plan](./plans/local-social-publishing.md): scheduled
  node jobs executed by a local client for Threads, Instagram and Reddit.
- [Implemented work](./implemented.md): delivered foundations and verification
  history previously mixed into the TODO.
- [Concurrent client upload audit](./multi-client-upload-audit.md): bounded shared capacity, read-only polling and cancellable client waiting.
- [Image optimization and local IPFS retirement plan](./image-optimization-retirement-plan.md):
  persisted image renditions, site/archive replacement, safe cleanup and disk reclamation.

Choose work using the [planning guide](../planning/README.md). For migrated
items look up the roadmap ID in the source index and use `npm run todo:sections`
and `npm run todo:context -- <section-id>` to retrieve its context.

## Runtime Discovery

A running node exposes machine-readable docs pointers so users and agents can
start with only the node URL:

- `GET /.well-known/geesome` returns the canonical absolute public discovery
  contract; `GET /v1` remains the backward-compatible route index.
- `GET /v1/openapi.json` returns the OpenAPI 3 document.
- `GET /v1/apidoc.json` returns raw apiDoc data.
- `GET /openapi.json`, `/swagger.json`, `/api-docs.json`, and
  `/.well-known/openapi.json` return the OpenAPI document through conventional
  paths that are not shadowed by the frontend SPA.
- API responses include docs headers, including the published IPFS docs root when
  the node has pinned docs during startup.

When `publish-docs.ts` pins this directory, links under `/ipfs/<docsStorageId>/`
can be used for the generated API page, this portal, and module docs.

## Focused References

- [Creator snapshot selector performance](./creator-selector-performance.md)
- [Creator website SEO and social previews](./creator-site-seo.md)
- [Creator membership migration: audited plan](./plans/creator-membership-migration.md)

- [Debugging and logs](../DEBUG.md)
- [Image resave stage measurements](./image-resave-timings.md)
- [Runtime performance diagnostics](./runtime-performance-diagnostics.md)
- [Code style](./code-style.md)
- [Security review](./security-review.md)
- [Security route inventory](./security-route-inventory.md)
- [Database scalability review](./database-scalability-review.md)
- [Group manifest IPLD scalability](./group-manifest-ipld-scalability.md)
- [Reliable IPFS chat research](./ipfs-chat-reliability-research.md)
- [Group chat E2EE protocol decision](./chat-group-e2ee-protocol-decision.md)
- [Manifest examples](./manifests-example.md)

- [Locally prepared images with previews](prepared-image-upload.md): source-bound trusted-client upload and local command.

- [Uploads during storage cleanup](storage-idle-gc-uploads.md): quiet-period GC,
  persisted phase timing and durable multipart acceptance/restart policy.
- [Scheduled IPFS restarts](ipfs-scheduled-restart.md): drain writers under the
  existing storage fence before a planned container restart.
- [Durable asynchronous composition](async-composition.md): persisted image/outbox preparation, status, retry identity and restart recovery.

- [Video watermarks](video-watermarks.md): bounded, queued SVG overlays for owned videos.
