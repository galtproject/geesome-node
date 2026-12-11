# Compose static pages and group feeds

Design plan for a single implementation slice.

## Contents

- [Requirements](#requirements)
- [Proposed configuration](#proposed-configuration)
- [Reuse and implementation work](#reuse-and-implementation-work)
- [Acceptance and verification](#acceptance-and-verification)
- [Decisions and review](#decisions-and-review)

## Requirements

Publish an existing static website and a public GeeSome group together. The
first example is a portfolio with a latest-post carousel at `/`, a blog index
at `/blog/`, a second page at `/blog/2/`, and a shareable URL per article at
`/blog/post/<localId>/`. `/blog/2` redirects to `/blog/2/` on the public host.
The page uses the existing `<geesome-slot name="posts"></geesome-slot>` syntax.
The cards and links are present in HTML. JavaScript enhances the carousel.

Use generic group-site options. The first release supports one owned static
directory CID, one public local group, one mounted feed and one optional
latest-post slot in the root document. Additional files in the directory can
be served as ordinary static pages and assets. A second feed, arbitrary route
patterns, a template editor, Git fetching, configurable widgets and historical
archive policies can wait for concrete requests.

## Proposed configuration

Extend the options of `entityType: "group"` on the existing generation API.
The existing `entityId` selects the post source and `postList.postsPerPage`
controls the feed. This is a proposed input, subject to the implementation
review of field names.

```json
{
  "composition": {
    "directoryContentId": 123,
    "feedPath": "blog",
    "latestPosts": { "limit": 5 }
  }
}
```

Resolve the owned directory Content ID to its immutable CID for the queued
build. A one-segment feed path makes file and link resolution predictable.
The first feed page is the mount root, subsequent pages are numbered from 2,
and article URLs use the existing group-local post ID. Existing group sites
without composition use their current root feed, paths and page order.

When `latestPosts` is present, the source `index.html` contains exactly one
empty `posts` slot. Its cards are a bounded slice of the first rendered feed
page and link to the matching article files in the same revision. With an
empty group the feed renders its existing empty state and the slot renders
the link to the full feed. The owner can style the block in the supplied CSS.

## Reuse and implementation work

### A. Routes and feed

- **Inputs and scope.** The normalized mount segment, existing group render
  data, and the four example routes above. Work in the group generator and
  its existing list, post, layout and pagination components.
- **Reuse.** Use the [batch renderer](../../app/modules/staticSiteGenerator/index.ts),
  post projection, article component and the
  [explicit page URLs](../../app/modules/staticSiteGenerator/site/public/components/Pagination/index.js)
  already accepted by pagination. Follow the
  [mounted subgroup feed](../../app/modules/staticSiteGenerator/subgroupFeed.ts)
  for relative navigation and published-only content with public attachments,
  including projection of reposts if they are exposed.
- **Output.** Compute output path, logical render route, page number and
  relative links together. Keep Vue's existing logical routes while writing
  files at the mounted public paths. Set the asset root explicitly for both
  server render and hydration. Expose the bounded first-page card data to B.
  Preserve editorial metadata on the uploaded pages and keep the current
  article metadata. Use the actual public path for canonical URLs where an
  existing setting supplies an origin. Canonical host configuration and
  site-wide sitemap regeneration are follow-up work if needed.
- **Done when.** An HTML fixture with at least three pages can follow all
  routes, media and pagination links from the root and nested pages.

### B. Static input and slot

- **Inputs and scope.** An owned directory Content record, its immutable CID,
  an `index.html` and bounded card data. Work in the existing generator, with
  tests for the template input and slot output.
- **Reuse.** Use the [archive upload driver](../../app/modules/content/index.ts)
  to ingest existing output. Reuse the `geesome-slot` syntax and `parse5`
  from the
  [HTML shell](../../app/modules/staticSiteGenerator/site/htmlShell.ts).
  Validate the empty slot in the full document and use source offsets to
  replace the marker while preserving the surrounding document bytes.
  Reuse the group [post preview](../../app/modules/staticSiteGenerator/site/public/components/PostListItem/index.js)
  data and rendering where practical. Add only the carousel wrapper and its
  controls. Render ordinary links into HTML for keyboard access and no-JS use.
- **Output.** Validate directory ownership, path ownership and collisions
  with generated paths before assembly. Use a prepared public bundle with
  just the files intended for publishing. Treat the document as HTML data and
  replace only the slot with escaped or sanitized server-rendered content.
  Serve owner-supplied JS on the public site origin, isolated from GeeSome
  admin and authenticated APIs. The membership shell keeps its current
  fragment rules and slot requirements.
- **Done when.** The composed homepage retains the supplied content and
  asset references, displays the expected cards, and handles an empty feed
  and invalid or duplicate slots predictably.

### C. Assembly and publishing

- **Inputs and scope.** A validated directory source, the route map and
  generated HTML and asset CIDs. Work in the existing queue, storage assembly
  and stable ID flow.
- **Reuse.** Keep the [run and bind API](../../app/modules/staticSiteGenerator/api.ts)
  and its operation queue. Check that the bundle contains a root `index.html`
  and that the feed mount is free. Copy the whole directory CID into a new
  staging path using [storage copy](../../app/modules/storage/index.ts), write
  the generated feed beneath the mount and replace the staged `index.html`.
  Reuse the staging and pinning primitives illustrated by
  [site revisions](../../app/modules/staticSiteGenerator/replacements.ts).
  Revisit the [inventory assembler](../../app/modules/staticSiteGenerator/publicationTreeAssembly.ts)
  if whole-directory copy proves insufficient.
- **Output.** Prove prepare and promotion on a small fixture first. The current
  group build updates `StaticSite.storageId` before bind, the gateway checks
  that CID for public reads, and the existing bind selects by site ID. Keep the
  candidate separate from the active CID. Return the candidate CID and site ID
  in the render result. Promote the exact verified candidate with the existing
  publish lock or transaction boundary, and check that stable resolution
  returns the promoted CID. Choose the smallest verified change to the bind
  request or existing queue after the fixture. Use existing revision and
  binding records when sufficient. Establish a concrete gap before adding
  database state.
- **Done when.** A failed build or stale publish attempt leaves the live
  address serving the prior tree. Rebuilding after deleting a post creates a
  tree without that post or trailing obsolete archive pages. The published
  tree serves all expected HTML and assets.

A and B can start in parallel once they agree on the existing post fields
and link supplied to a card. C can develop the fresh-tree checks against a
fixed sample inventory while A and B proceed. Integrate the three once the
new route output and slot rendering are independently verified. Use the
repository's tracking-issue workflow before implementation, and record
implementation decisions and test evidence in this plan as each stage lands.

## Acceptance and verification

- Use a neutral HTML fixture with a second mount name as well as the actual
  portfolio for a browser smoke test. Verify the root carousel, links to
  articles, the path `/blog/2/`, and direct navigation back through a
  three-page blog. Verify the no-slash redirect with GET and HEAD on the
  intended host and keep the slash URLs in generated links. Configure the
  existing gateway or reverse proxy for the redirect if required.
- Check CSS, scripts, fonts and media after SSR and hydration, including a
  prefixed gateway URL. Check ordinary links without JS and the carousel with
  keyboard and touch. Confirm unpublished posts and private or encrypted
  attachments are absent from HTML, embedded state and the published tree.
- Cover empty feeds, a colliding mount path, deletion or unpublication,
  competing publication attempts, failed render and stable URL availability
  across a successful switch. Retain the current group-site and creator URL
  expectations in their existing regression tests.
- Extend [group SSG integration coverage](../../test/staticSiteGenerator.test.ts),
  using [subgroup fixtures](../../test/creatorMembershipSubgroupFeed.test.ts)
  for examples of path and visibility assertions. Run the full
  `npm run test:docker` suite. Extend the existing offline browser harness with
  a composed-site fixture or run the composed-site browser smoke on a test
  gateway. If the group-post scan changes, update and check the database
  scalability inventory using the repository scripts.

## Decisions and review

- Use the existing group site identity for the first release. Independent
  sites backed by one group can be considered when a caller needs that model.
- Keep pagination policy separate from URL spelling in the implementation.
  The new composition uses descending publication time and ascending page
  numbers. The [creator archive algorithm](../../app/modules/staticSiteGenerator/membershipPagination.ts)
  preserves historical archive membership and remains with creator sites.
- Independent review narrowed the first release to one carousel variant and
  whole-directory copy with a single free mount. It also identified the
  current CID update before bind as the main implementation risk. The plan
  now starts with a prepare-and-promote fixture, scopes slot parsing to the
  full document, and gives explicit Docker and browser verification steps.

## Implementation notes

- Tracked in #1725. The existing group render job stages, pins and publishes the
  exact candidate in one run. The stable binding and active site record update
  together in a SQL transaction. The existing bind mechanism and schema carry
  the change. The integration test injects a failure after the binding write
  to check that the transaction rolls back and the old tree stays available.
- The root archive is copied directly. Failing a mount collision leaves the
  current publication in place, and each successful rebuild starts from the
  uploaded root so obsolete generated pages disappear.
- The generator uses a public content projection for the new mode. The
  existing nested layout and slot grammar remain available for creator sites.
  The blog uses the shared list, article and pagination components, with
  explicit relative roots for mounted pages and their browser render.
- Verified in local PostgreSQL and Kubo with the real operation queue, short
  routes, version-query assets, a prefixed CID URL, public attachment
  filtering, and transaction rollback. A Chromium run against a local
  gateway used a copy of the actual portfolio and checked the mobile
  carousel, article navigation, and the static links with scripting disabled.
