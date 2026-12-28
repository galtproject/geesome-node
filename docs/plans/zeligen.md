# Zeligen.art migration prototype

[Decision](#decision) · [Site editor](#site-editor) · [Evidence](#evidence) · [Prototype](#prototype) · [Estimate](#estimate) · [Review](#review) · [Owner API import](#owner-api-import) · [Local rehearsal](#local-rehearsal-and-release-gates) · [External templates](#external-templates) · [Clean integration](#clean-integration-and-legacy-addresses) · [Stable layout and directory URLs](#stable-layout-and-directory-urls)

## Decision

The owner needs to maintain pages, sections, inline pictures and galleries from the GeeSome admin. Start with one editable page through the full workflow below. The earlier hand-built sample A–D is an optional diagnostic for composition only. Skip it when the editor trial covers the same checks. Static HTML is build output for managed pages. Keep the existing directory feature for custom assets and unmanaged pages.

Prototype only. Test locally without production writes, DNS changes or publication to a shared network. Noindex alone does not provide privacy.

## Site editor

**Required outcome.** A site owner can create a page, assign it to a section, insert a picture between paragraphs, upload multiple images into a gallery and update the static result without editing files. Use the Geesome-CMF page tree, parent selector and editor as interaction references. Leave template programming, arbitrary fields, deep nesting and drag-and-drop trees out of the first release.

**Proposed first release.** Start from an existing owned group site. In My sites show title and link. Track the current build while the editor is open. Keep advanced generator settings available. Within a site show standalone pages and one level of sections with page counts. Allow creating and renaming sections, moving a page via a selector, and setting title and unique site-relative slug. Preserve its URL on moves. A single section per page and one optional trailing gallery per page are initial simplifications. Keep existing content-list sites accessible without offering unsupported edits.

The editor inserts a picture at the cursor by splitting a paragraph. Show upload progress, retry, alt text and remove. Allow batch selection and keyboard reordering in the gallery. Preserve input order even if transfers finish out of order. Removing a reference must leave shared files intact. Save draft, preview locally, then explicitly publish. Show pending, success with link, or failure with retry. Distinguish publication to a public group from updating the static site. Never use a publishing render as draft preview.

### Reviewed prototype contract

Public posts would appear in the feed and render options may be public. Store one owner-only draft document per existing static site in one synced model. Reuse Content IDs, the existing owner list, upload, composed group render and publication queue. No new channels, new post types, taxonomy tables or custom publisher. Support owned public local unencrypted group sites only. Refuse existing unmanaged compositions. Saving a draft must leave the current publication untouched. Publish the entire saved revision including only selected pages. Keep the blog.

Use authenticated POST requests under `render/static-site-generator/editor/:id/`, where `id` is the numeric site ID.

| Action | Input | Result |
| --- | --- | --- |
| load | Empty object | Document and revision, initially zero |
| save | Document and expected revision | Updated document and revision |
| publish | Expected revision | Queue job ID |

Reject stale revisions. Store sections with title and slug, and pages with title, slug, section slug or empty string, inclusion flag, ordered text or image blocks and a trailing gallery. Each image references a Content ID and alt text. Slugs contain lowercase ASCII letters, numbers and single separating hyphens. Reserve `index` and the `section-` prefix for the generator. Routes are `index.html`, `<slug>.html`, `section-<slug>.html` and `blog/`. New pages are excluded by default. Publishing with none selected removes managed pages from the next build after a warning.

### Workstreams

E1–E3 run in parallel against this contract. The coordinator integrates E2 into E1, verifies against E3, updates this plan and handles PRs. Track backend and UI separately in [node #1760](https://github.com/galtproject/geesome-node/issues/1760) and [UI #43](https://github.com/galtproject/geesome-ui/issues/43).

- E1 backend (node, dev 75d108b9). Implement owner, revision and content checks, private draft storage and the publication adapter. Verify rejected requests and successful cutover.
- E2 renderer (pages, same base). Validate the document and generate escaped HTML. Verify exclusions, ordering and stable routes.
- E3 UI (ui, master 215290f). Implement My sites and editing. Verify save, reopen, move, reorder, preview and publication.
- E4 coordinator. Check the real owner API with disposable PostgreSQL and Kubo, saved revision conflicts, excluded pages, refused foreign files, second publication after a move and previous-site preservation on failure. In geesome-ui run npm run test:e2e:screens and npm run build on Node 18. Inspect mobile and desktop editor and preview screenshots per hub docs/agent-playbook/ui-design-review.md. Keep fixture evidence separate from live tests.
- Scope boundary. Pages are separate from group posts. The local preview checks content order and excludes site navigation. A single whole-site draft means that publishing picks up edits to every included page. Unchecking a page removes it from the next published snapshot. Historical IPFS objects may remain accessible. File uploads happen independently of draft visibility.
- Next decisions after the trial. Confirm page layout, metadata and redirects before batch import. Test realistic image counts and the target gateway. Evaluate an existing-file picker, multi-author editing, cover selection and media lifecycle only with demonstrated need.

## Evidence

- Public [home](https://zeligen.art/) links eight sections. Counting distinct detail links on [Blog](https://zeligen.art/blog) (18), [Art](https://zeligen.art/art) (24), [Photo](https://zeligen.art/photo) (28), [Universe](https://zeligen.art/universe) (11) and [Shop](https://zeligen.art/shop) (2) gives 83. A sample of 97 HTML pages including five numeric tag pages contained 801 slider entries including repeats. This is neither a file count nor a database inventory.
- Local snapshot dated 2026-10-03 (~528 MiB) has 82 records including four section roots, hence 78 details. Of 790 metadata image mappings, 788 point to existing files and two are null (404s on Blog root). Against the four corresponding live listings, 77 detail aliases match. Check whether ID 131 became /geesome-brand and refresh /pomo, /tomo and /small-things. Also obtain home, About, Contact, CV and Shop separately. Never publish the raw export.
- Reuse the local Geesome-CMF tools/export_content.py and its README. This untracked utility needs preserving before a fresh checkout. It exports published branches from Laravel to report.json, metadata.json, index.md and images. Six synthetic tests passed. No live DB check. Its --section overrides only the four known keys. Markdown can repeat the cover, expose field labels and omit embeds. Use metadata for identity, parent, dates, tags and file lookup. Confirm gallery sequence against HTML, including CSS covers, path case and escaping.
- [Shop example](https://zeligen.art/horse-charm) uses email ordering. Verify intended recipients separately for orders and contact before replacing Cloudflare markup. Check [CV](https://zeligen.art/cv) dialog and [Candy Day](https://zeligen.art/candy-day) Vimeo separately. Treat numeric and named tags, cross-links, publication dates and canonical URLs as migration checks.

## Prototype

Optional composition diagnostic only. This does not satisfy the site editor requirements.

Base geesome-node dev 75d108b9. Follow the [composition contract](../../app/modules/staticSiteGenerator/docs/overview.md) and the existing composed-directory case in [the integration suite](../../test/staticSiteGenerator.test.ts). No changes to dependencies or production code expected. Coordinator owns this plan and final verification. Keep artist files and generated output outside Git.

1. **A — source owner.** Read the snapshot and public pages. Write only a scratch checklist of CMF ID, alias, title, source date, ordered media and destination. [Dark Cream](https://zeligen.art/dark-cream) (79) and [Attack on Silver](https://zeligen.art/titan-ring-me) (151) match all 16 and 9 slider paths respectively after decoding. In both samples the Images list block matches live order exactly. Ignore the trailing Image Path as a gallery item. It repeats image 1 and image 3 respectively. Verify each file decodes. Negative control [Howard](https://zeligen.art/howard-universe) has two live paths missing from its map. Flag and exclude it. Stop if a selected page loses media.
2. **B — portfolio owner, after A.** Hand-prepare only index.html, dark-cream.html and referenced local assets in scratch. Use relative links, including blog/, and plain linked full-size images. Leave blog/ absent. Confirm the gallery opens and returns home with the source blocked. Exclude analytics and copied runtime scripts.
3. **C — group owner, parallel with B after A.** Follow the test fixture with isolated Kubo supporting storage.node.files.rm. The same account must own the source directory and administer the local public unencrypted group. Save cleaned article Markdown and ordered images with saveData, then createPost once with Published status and Contents/Media views. Record localId and check text, media order and source date visibility. Avoid duplicate inline and attached images. Confirm the CMF timezone and pass published_at as a Date in publishedAt. The internal group.createPost preserves this value and the generator reads it. Verify the cover separately.
4. **D — coordinator, after B+C.** Use saveDirectoryToStorage and the existing addRenderToQueueAndProcess call with group ID and options.composition = {directoryContentId: source.id, feedPath: 'blog'}. Omit latestPosts. Await successful operation and read storageId and staticSiteId. On each render use getStaticSiteInfo to check site.id equals staticSiteId (database key) and resolveStaticId(site.staticId) equals storageId (CID). Reuse the test's local DNSLink stub for /ipns/<site.staticId>. Open the resulting tree through the separate gateway with the old host blocked. Check home → gallery → full image and home → blog/ → blog/post/<localId>/ on mobile and desktop. Compare with source at matching widths. Test first and last image by keyboard, Back and direct article reload per the hub UI guide (docs/agent-playbook/ui-design-review.md). Inspect text, links, 25 expected images, network failures and horizontal overflow. Re-render the same group without reimport, verify one post and working links. Record screenshots, discrepancies and elapsed effort. Stop on lost content or required live CMS requests. Remove disposable data after verification.

## Estimate

The original ranges below cover migration with manually prepared portfolio pages only. They exclude editor development. Estimate the remaining import after checking a representative set of real galleries.

| Scope | Person-days | Assumptions |
| --- | ---: | --- |
| Prototype A–D | 1–2 | Manual sample, existing test environment |
| Full public content including prototype | 5–10 | 1–2 sample, 2–4 refreshed export and batch conversion by repeated layout, 1–2 special pages, 1–2 URL and media QA |
| Editable collections throughout | Re-estimate after media-post trial | Depends on hierarchy, tag navigation, art direction and editorial requirements |

Before bulk work refresh the export, compare every published alias and ordered asset, resolve missing files and verify the managed editor round trip. Reuse an ID-to-destination list for reruns and redirects. Keep old flat URLs where possible. Map changed links at the hosting layer, including article slugs to /blog/post/<localId>/. [Gateway code](../../app/modules/staticSiteGenerator/index.ts) handles composed feed directory slashes, not arbitrary legacy aliases. Check old URLs, tag links, canonical metadata and sandbox behavior on staging before any cutover. Keep PHP available for rollback. Hosting setup, launch, custom interactions and ongoing sync excluded.

## Review

The independent architecture review rejected mapping site pages to published posts and storing drafts in render options. The implementation review found missing last-page removal, bare API error handling, unsaved section protection and terminal queue failures. The editor now handles each case.

### Prototype verification

- E1 + E2 integrated in [node #1761](https://github.com/galtproject/geesome-node/pull/1761) at 9a83a688. Seven focused tests and two integration cases passed. With disposable PostgreSQL and offline Kubo the HTTP trial uploaded an image, rejected foreign reads, writes and media, refused stale revisions, published twice, moved a page without changing its path and retrieved the page and original PNG through the gateway with local DNSLink resolution. The composition test checked rollback. The route inventory and API documentation generation passed.
- E3 in [UI #44](https://github.com/galtproject/geesome-ui/pull/44) at d9a267b. All 22 browser checks passed on Node 18. Inspected editor and preview screens at 375×667 and 1280×800. Fixed sidebar contrast. No overflow or broken images remained. Vue tests use fixture requests. Production Parcel and Terser stages passed after rebuilding lmdb using installed Node headers. A clean dependency install failed with broken cached headers.
- E4 limitations. The complete Docker node suite was blocked at dependency installation. The live API and fixture-backed UI were verified separately. No production data was written. Release the matching UI package and update the node pin after user review and merge. Before migration, validate the deployed pair against a real portfolio sample and measure image preparation time. The old PHP site remains unchanged.

## Local rehearsal and release gates

Use merged node 7dff40b2 and UI 67faae2. Real exported assets, tokens, local credentials, runtime wrappers and generated reports stay outside Git. Only use a disposable loopback database, offline Kubo and a separate local gateway. Keep the public domain untouched.

1. R1 independent review. Inspect publication paths, file deletion and rebuild cost. Reproduce destructive cases only on a separate synthetic group. Use a read-only reference check on the real sample.
2. R2 export owner and R3 UI owner run in parallel. Map published details into four editable sections, keep ordered galleries and record omitted fields. Compare source paths, metadata and byte hashes. Build the matching UI on Node 18. Verify routes with the real local API.
3. R4 coordinator. Bootstrap private local services, import originals via Content, save a revision through the editor, publish it through the composition queue and verify links and images. Measure preparation separately from queue time. Repeat on the same media set. Record any limits before proposing optimization.

### Backend review

- **Regeneration.** The old automatic import action stores a snapshot of render options. In staticSiteGenerator/index.ts, getGroupResultOptions removes composition when absent. A stale non-editor render can revert a managed directory or leave just the blog. Keep automatic actions off here. Before rollout, resolve non-editor rebuilds against the last published managed directory and reject stale cutovers. Never rebuild a public site from unpublished edits. Check a new post, an old manager tab and a stored action with missing or stale options.
- **Deletion.** database/index.ts countContentReferences does not include editor documents or the managed directory. A pinned published tree can still be readable after the editable original disappears. Extend the existing deletion check to include drafts and the active directory. Test removal before and after the last reference is dropped. Keep cleanup off on this stand.
- **Cost.** editor.ts prepares all selected originals before returning the queue ID. Measure first. If necessary reuse unchanged media via storage.copyFileFromId after checking ownership, visibility, content ID, CID and format. Build a fresh selection so removed media do not leak into later snapshots.

### Rehearsal results

The October 3 export yielded four sections and 78 editable pages (28 Photo, 22 Art, 11 Universe, 17 Articles). Articles are pages. The separate generated blog has no imported social posts. Preserve the source mapping for eight normalized slugs and plan redirects before switching domains. Two failed source requests belong to the old blog index. The editor does not reproduce the original theme, dates or tag navigation.

- Imported 742 originals (530,739,928 bytes) through Content. Saved editor revision 1. Verified home and section links, all 78 detail routes, image order across 775 gallery slots and 13 covers before text, and SHA-256 of every original fetched through the gateway.
- First publish spent 8.34 s preparing and 1.01 s waiting for completion. An unchanged repeat spent 7.31 s and 0.51 s respectively. Both resolved to the same CID. These are local observations with offline Kubo and 500 ms polling, not a production benchmark. Keep the current implementation for the prototype. Measure a small edit on target hardware before adding reuse.
- With zero automatic actions configured, regeneration risk remains a code review finding. Before first publication, the existing delete check allowed both content and physical removal for one draft image when accounting for removal of its catalog entry. No deletion was performed. Prioritize both data integrity fixes before enabling cleanup or automated rebuilds.
- Chrome verified owner login, My sites, the 78-page list and a nine-image preview at 1440 and 390 px with the live API. The local proxy disables browser IPFS startup and external scripts. Node uses offline Kubo. This exercise does not validate network publication or a packaged UI upgrade.

## External templates

**Decision for the next local prototype.** Let the owner supply the layout and local visual assets. Let GeeSome render repeated items and text from validated public data. Try a separate managed-page profile of [HTML Shell](../../app/modules/staticSiteGenerator/site/htmlShell.ts) with fixed slots. Keep Creator requirements intact, the existing renderer for sites without a theme, and Zeligen branding outside the node. Add no template dependency yet. The owner's goal is to edit a work, republish and retain the original layout without installing code on the node.

### Evidence and alternatives

A local spike adapted public HTML fragments from [Home](https://zeligen.art/), [Art](https://zeligen.art/art), [The Call of Howard](https://zeligen.art/howard-fhtagn) and [Blog](https://zeligen.art/blog). It compared two illustrated links, 24 cards, two gallery links and 18 article summaries with nested tags. Circular covers used img instead of interpolated background styles. Mustache.js 4.2.0, LiquidJS 10.31.2 with output escaping and a fixed-fragment reference produced matching parsed elements, attributes and text in all four cases. The current Creator parser rejected all four outputs under its existing structure and attribute rules. This tested representative fragments only. The implementation and verification results below supersede this initial spike.

| Approach | Reuse and remaining work | Decision |
| --- | --- | --- |
| Managed HTML Shell | Reuse parse5, bounded tree checks and the slot concept. Separate allowed attributes, classes, local URLs and required slots from Creator. Keep markup inside each repeated item under application control. | First choice while CSS and fixed components cover these pages. Avoid adding expressions, loops or filters. |
| [Mustache.js](https://github.com/janl/mustache.js) | Authors control item markup. Still needs the same HTML, URL and asset checks. Require plain data, bounded expansion and a token allowlist excluding raw output, delimiter changes, lambdas and partials. | Reconsider if a real layout requires author-defined repeated markup. Use a library before designing a new language. |
| [LiquidJS](https://liquidjs.com/tutorials/security-model.html) | No observed need for ranges, assignments or filters. Would require a restricted tag set, no file loader, [explicit escaping](https://liquidjs.com/tutorials/options.html) and independent resource bounds. Built-in limits are cooperative. | Defer unless real templates require more than sections and values. |

### Implementation order and checks

Freeze the small compatible contract first. The optional document theme is an owned directoryContentId plus its pinned storageId. The optional page coverContentId references Content. Page order lives in the existing array. Use index.html, section.html and page.html fragments plus style.css and local assets. Run T1, T3 and T4 in parallel with T2 implementation. Integrate the UI before the node change. Keep the prior revision and publication backed up. First acceptance covers Home, Art and a work. Article metadata follows source verification. Additional standalone pages and redirects remain migration follow-ups.

1. **T1, export owner.** Refresh the source and verify the missing work, routes and ordering listed under Evidence. Map coverId to the existing owner Content ID. Of 78 covers, 23 are first gallery images, 42 are later and 13 are separate. Avoid duplicating separate covers as body blocks. Preserve actual inline images. All 17 exported articles have dates and 16 have nonempty tags. Only five matched the live title and first-line summary exactly. Verify excerpts against the source before choosing how to store them. Never infer all excerpts from line one.
2. **T2, contract owner.** Add optional coverContentId, preserve page order in the existing array and count covers in validation, publication and deletion checks. Use an owned, version-pinned template directory distinct from the generated [composition](../../app/modules/staticSiteGenerator/composition.ts). Recheck ownership and revision at publication. Keep the existing default when no theme is selected. Pass only included pages, used sections and verified public media paths to the renderer. Keep drafts, credentials and internal application objects out of output.
3. **T3, renderer owner after contract freeze.** At [editor publication](../../app/modules/staticSiteGenerator/editor.ts#L162), resolve navigation, cards, blocks and gallery before handing the result to Composition. Reserve its optional posts slot. Start with Home, Art and one work. Use generic linked images, object-fit, CSS layout and an optional trusted lightbox. Keep theme files external. Add article summaries and tags only after T1 verifies them. Point Blog at the article listing and avoid a second empty feed link.
4. **T4, UI owner after contract freeze.** Reuse Content selection and gallery controls for covers and ordering. Allow selecting an owned template and reverting to the default. Keep the preview isolated from the admin origin. Apply the hub UI design and review guide to selecting a theme, editing a work, saving, reopening, publishing and recovering from failure.
5. **T5, coordinator and independent reviewer after T3/T4.** Compare live and local pages at 390, 768 and 1440 px. Check navigation, cover choice, order, original aspect ratios, gallery open/close, article metadata and local assets with the source offline. Edit one cover, reorder, publish twice and verify persistence. Verify default and Creator regressions, excluded content, invalid or foreign assets, missing slots, oversized output and failed publication retaining the prior CID. Keep the regeneration and deletion release gates above.

### Trust boundary

Treat uploaded templates as data. Never load owner Vue, server JS, npm modules or build plugins. Use a closed HTML profile, escaped text, typed URL positions and paths resolved against an approved local file inventory. No network or filesystem lookups from template expressions. Bound tree size, media, repeated output and total bytes before writing. Keep scripts, event handlers, inline style interpolation and arbitrary active assets out of the first theme format. Restrict CSS and font/image resources to local assets and enforce browser policy on an isolated public origin and preview. Verify any stricter policy separately from the existing Composition sandbox, which allows scripts. Do not rely on HTML escaping alone. Fail closed on invalid selected themes and preserve the previous publication.

### T1–T5 local outcome

[Node #1765](https://github.com/galtproject/geesome-node/pull/1765) and [UI #46](https://github.com/galtproject/geesome-ui/pull/46) implement the prototype. Run the matching UI and node together. Owner assets, snapshots and credentials remain outside source control.

- **T1.** Refreshed the four lists from the public source. Restored Pomo, Tomo, Small things and the GeeSome Brand alias. The result has 24 Art, 28 Photo, 11 Universe and 18 Blog pages. Preserved the order and separate covers. Verified display dates for all articles, nine nonempty summaries and seventeen nonempty tag lists.
- **T2–T3.** Reused the restricted parser with a separate managed profile. Added an owned directory reference, cover and optional article fields to the existing document. No new template engine or table. The renderer fills navigation, cards, text, inline images and galleries. The local theme uses its original visual assets with the built-in viewer. A read-only deletion probe now blocks removal of a referenced file. Tested stale regeneration in an isolated schema.
- **T4.** Owner selected and reset the theme by Directory Content ID, changed the cover and order, saved, reopened and restored both, then published through the UI. Repeated publication of revision 6 produced the same CID. A non-theme directory was rejected on save and the previous site stayed available.
- **T5.** Compared home, Art, one work and Blog at 390, 768 and 1440 px. Checked the menu, hover, viewer navigation, Escape and return home. Verified all 81 card targets and covers, 792 ordered image occurrences and 760 SHA-256 hashes. The local proxy allows anonymous font requests for CID paths. Review fixes included separate draft and published link checks, dynamic navigation, standalone cards, output limits and stable dirty-state comparison. Second review reported no blocking findings. Twenty focused node tests and four UI checks passed. Full Docker suite remains unverified. TypeScript diagnostics matched the base.
- **Before public migration.** Restore About, Contact, CV and Shop, tag filtering, deep links, canonical metadata and redirects. Recheck embedded media, inline links, local fonts and gateway isolation on the deployment domain. The tablet layout intentionally avoids the old horizontal clipping. Keeping a fixed link on the homepage requires at least one visible item in the linked section when publishing. Older IPFS content can remain accessible. No public cutover was performed.

## Clean integration and legacy addresses

Use the merged editor plus the [locale correction](https://github.com/galtproject/geesome-ui/pull/48) pinned in package.json and yarn.lock. Build through the node's frontend publisher on Node 18. Verify the served bundle with the real local API. Use a separate data directory, empty PostgreSQL database and fresh offline Kubo volume. Keep the prior rehearsal live. No production writes, DNS changes, general CMS routing changes or npm release.

1. The build owner checks the frontend publisher and cache while the source owner collects About, Contact, CV, Shop and both product details. The inventory reviewer independently maps public paths, including tag names and IDs, text links and bookable contact targets. Keep personal materials outside Git.
2. The coordinator imports all originals as owner Content, remaps IDs, restores ordinary text links, and uses the existing document and template rather than adding a new page type. Preserve the original selections on tag pages, including works outside Blog. Keep mail and order links inactive during testing.
3. At the site boundary map exact original URLs to the generated files before the feed redirect. Keep /blog for articles and /blog/ for the group feed. Preserve clean links while retaining direct HTML access. Test GET and HEAD, query strings, percent encoding, similarly named slugs, nested page assets and unknown paths.
4. Verify all recorded public URLs, asset hashes, owner login, edit, publish, and a cold restart. Review the final delta independently. Defer a general theme builder, ZIP picker, new template engines and production cutover.

### Rehearsal results

- The fresh PostgreSQL 17 database and offline Kubo volume received **91 editable pages**. The first 81 works and posts are joined by About, Contact, CV, two products and five editable tag lists. Shop is the fifth section. Together with home this produces 97 HTML files for 102 public addresses. Two pairs of duplicate files reuse existing Content. Import took about 231 seconds. Publication took 28.9 seconds in preparation and 2.1 seconds in the queue.
- The independent inventory passed GET and HEAD for 102 original addresses and seven query or encoding variants without redirects. The route check also covered section and tag order, linked fragments, external contact targets, local resources and two unknown paths. Verified 827 ordered image occurrences and 83 covers against the document. All 795 source files matched the SHA-256 hashes of 793 published images.
- The site-specific adapter, exact path map, HTML Shell directory, source document and media archive stay outside the node repository. The adapter serves original paths and rewrites generated navigation at the domain boundary. Direct IPFS links still use relative filenames. Named and numeric tag addresses share five static selections. Update these lists, original titles, block numbers and the URL map when editing relevant content.
- Chrome checks covered the added pages, Shop, Blog and a nested tag at 390, 768 and 1440 pixels. Verified mobile navigation, keyboard image controls and focus return. CV uses ordinary blocks. On a short mobile screen the fixed footer overlaps the bottom of the Contact illustration until scrolling. Video stays linked. No email, checkout or production DNS action was performed.
- On the live owner API, changed a cover and order, saved, reopened and restored the exact document. Revision 3 published the same CID. A separate unsaved page exercised section assignment, inserting a real upload between paragraphs, uploading and reordering two gallery images and previewing all three. The first packaged run showed untranslated multiword labels missed by the test fixture. The UI follow-up exercises the real locale plugin.
- This is a local rehearsal. Backend dependencies reuse the available installation. The UI was built separately by the node publisher. The loopback server sets the local API address, omits external CDN resources and skips browser IPFS initialization in transit because the offline node cannot provide peer addresses. The published dist is unchanged. Before cutover verify real DNSLink, canonical metadata, any additional historical redirects, gateway isolation and the connected browser configuration.
- After a cold restart of the node, proxy, database and storage, repeated the 109 GET and HEAD pairs, ordered image and cover checks and all source hashes successfully. The publisher and Docker cache tests passed. The UI suite passed at both widths with production locale lookup. Merge the UI correction and [editor workspace](https://github.com/galtproject/geesome-ui/pull/50) before the node update. Retain the pinned commit in the UI history.

### Editor usability follow-up

With the template expanded on a 390 by 844 screen, the original editor heading started around pixel 735. The revised workspace uses a separate mobile page list and a searchable desktop sidebar. It keeps save and publication status accessible, moves technical fields out of the way, and folds the list of included pages in the confirmation. The UI review covered resizing while editing a section, deleting the last search result, validation focus, returning from confirmation and the mobile overlay blocking the drawer. The editor suite passed seven browser scenarios with 18 paired captures. This changes presentation and local navigation only. The site document, queue and API are unchanged.

## Owner API import

[Issue 1769](https://github.com/galtproject/geesome-node/issues/1769). One operator checks owner, quota and naming conflicts, validates the export, verifies a pilot upload and resumes bounded batches from private checkpoints. After originals and theme verification, create a dedicated public group and site, save the remapped document at revision zero and poll editor publication. Verify immutable routes and media independently. Keep indexing off and leave legacy routing, DNS and the previous site unchanged.

Use the [import helpers](../../check/managedSiteImport.mjs) from a private Node 22 runner. Run `node --test check/managedSiteImport.test.mjs` first. The runner owns the following inputs and checks.

1. Construct `api = ownerApi(origin, token)` from a fixed HTTPS origin and a private credential file. Check the returned user ID on every run. Use one private state directory per origin, owner and export with a single writer. Pass `once = checkpoint(state, persist)` where `persist(key)` synchronously saves the entire state by atomic rename. Never put credentials into state. A pending intent without a receipt stops that write. Inspect the owner catalog, site, draft or operation queue and reconcile the exact result before continuing.
2. Call `uploadMedia({media, read, api, once, record})` with a trusted ID-to-`{file, sha256}` manifest and a reader restricted to the export. Save each receipt for every original ID passed to `record(ids, receipt)`. Verify original bytes by CID without credentials. A one-entry pilot can reuse the same checkpoint as the full batch.
3. Build a ZIP containing only the reviewed theme files at its root. Set `document = remap(source, assets)` and `document.theme = await uploadTheme(api, once, archiveBytes)`. Verify the directory entries. Call `createSite({api, once, group, site, report})` with distinct unused names and titles. This creates a public channel and publishes an initial group site. The inventory guard currently requires all owned sites to fit in one response.
4. Call `publish({api, once, siteId, document, report})` with the returned ID. The report callback receives incremental status fields. Check the returned CID against the stable binding and verify the actual HTML and referenced media with anonymous requests. Keep the old URL map separate.

**Owner-node result.** Published revision 1 with five sections and 91 editable pages. Reopened the exact saved document. All 795 source IDs mapped to 793 distinct verified originals. Anonymous reads matched the expected SHA-256 for 97 generated HTML files, 793 media files and eight theme assets. The stable ID resolved to the queue result. Sampled HTML responses carried noindex and nofollow. All 102 legacy path entries have generated targets. Domain routing remains pending.

## Stable layout and directory URLs

The live theme revision reserves space for the menu, logo, illustrations and current media. It uses compressed fonts and adjusted fallback metrics. The second publication changed only the theme. The 97 generated HTML files were unchanged. In a separate Chrome navigation check at 390, 768 and 1440 px, the header stayed at 53 px through home, Art, a work and back.

[Issue 1771](https://github.com/galtproject/geesome-node/issues/1771) adds opt-in directory output. Use the existing external 102-path map as routes.json inside a copy of the updated theme. Generated links point to folders. The Art and About addresses no longer need flat filenames. Blog takes the original article path, with the generated group feed at /feed/. Keep the original site, DNS and production binding intact until the server update.

Local rehearsal used the updated editor publisher, the live document and all media with filesystem-backed storage and a stubbed queue. Checked all 102 paths with GET and HEAD under a domain and a gateway prefix, including query strings and encoded tags. Chrome followed About and Art into the viewer at 390 and 1440 px. After deployment, re-read the current revision, change only its theme, publish, and repeat these checks against the existing IPNS address.

## Composed feed redirects

F1 starts from db882ec5. The IPNS gateway returned 502 for `/feed` while `/feed/` served the group feed and `/about` redirected correctly. The implementation session owns the resolver and regression tests. Reuse the existing composed directory check for real feed directories, including pagination and posts. Verify GET and HEAD preserve the gateway prefix and query string. Keep feed paths reserved in editor routes and leave the theme, article URLs and DNS unchanged. The coordinator reviews the diff and reruns the tests before handoff.

[Issue 1774](https://github.com/galtproject/geesome-node/issues/1774) was verified locally at 9b250ea6. The shared resolver now checks the configured feed and its directory index before the existing redirect logic runs. Two regression tests failed before the fix. All 54 tests in nine focused suites passed after it. An HTTP harness with stub storage followed 24 redirects for GET and HEAD under the three gateway mounts, preserving queries on the feed, page, post and About paths. After deployment, check the existing IPNS publication for a 308 from `/feed` followed by a 200 from `/feed/`.

## Cache and first paint

[Issue 1777](https://github.com/galtproject/geesome-node/issues/1777) starts at 29b1c44c. During navigation a visitor should see the menu font on first paint. The prior site CID returned 423 after replacement. Chrome requested the same resources on each sandboxed navigation even with long freshness. DNSLink resolves to the same content handler and the gateway can serve the frontend. A custom hostname alone does not establish a separate trust boundary. Keep sandbox, noindex behavior and revalidation on revocable files. Defer public immutable asset caching and URL versioning until a separate, permanently public storage policy is defined.

C1 implements conditional managed file responses after authorization and existence checks. C2 adds opt-in bundling of bounded local WOFF2 assets after theme validation. The implementation session owns code and regression tests. The coordinator owns this plan, independent HTTP and browser checks, and PR delivery. No production changes in this branch.

C1 verification used the actual content handlers over loopback HTTP with simulated storage. A matching file tag returned 304 without a stream, changed content returned 200, and denied or missing files returned 423 or 404 with no-store. C2 used the external revision 4 theme with critical-amatic.woff2 and critical-helvetica.woff2. At 390 and 1440 px, About → Blog → CV → About made no separate requests for these two fonts. With 550 ms simulated font latency, Amatic was ready within one frame of first paint instead of 547–566 ms later. The CSS grew from 45,032 to 118,967 bytes before compression. All 102 HTML outputs matched the prior publication apart from font-src. CV-specific and contact fonts remain external. Deploy the new renderer before republishing the theme.
