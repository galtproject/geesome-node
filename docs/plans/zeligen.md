# Zeligen.art migration prototype

[Decision](#decision) · [Evidence](#evidence) · [Prototype](#prototype) · [Estimate](#estimate) · [Review](#review)

## Decision

Test whether a visitor can open a portfolio gallery and read a real article from one GeeSome build after disconnecting the PHP site. Use one prepared directory for the home page and gallery, plus one public local group for Blog. Only blog posts become editable GeeSome records in this experiment. Keep artwork pages as files until the owner decides which collections need ongoing editing. If every gallery needs editing, test a media post before scaling the conversion.

This is a plan only. No production writes, DNS changes, publication to a shared network, new generator, CMS schema, sync service, crawler, payments or pixel-perfect redesign. Use isolated local storage and gateway. Noindex alone does not provide privacy.

## Evidence

- Public [home](https://zeligen.art/) links eight sections. Counting distinct detail links on [Blog](https://zeligen.art/blog) (18), [Art](https://zeligen.art/art) (24), [Photo](https://zeligen.art/photo) (28), [Universe](https://zeligen.art/universe) (11) and [Shop](https://zeligen.art/shop) (2) gives 83. A sample of 97 HTML pages including five numeric tag pages contained 801 slider entries including repeats. This is neither a file count nor a database inventory.
- Local snapshot dated 2026-10-03 (~528 MiB) has 82 records including four section roots, hence 78 details. Of 790 metadata image mappings, 788 point to existing files and two are null (404s on Blog root). Against the four corresponding live listings, 77 detail aliases match. Check whether ID 131 became /geesome-brand and refresh /pomo, /tomo and /small-things. Also obtain home, About, Contact, CV and Shop separately. Never publish the raw export.
- Reuse the local Geesome-CMF tools/export_content.py and its README. This untracked utility needs preserving before a fresh checkout. It exports published branches from Laravel to report.json, metadata.json, index.md and images. Six synthetic tests passed. No live DB check. Its --section overrides only the four known keys. Markdown can repeat the cover, expose field labels and omit embeds. Use metadata for identity, parent, dates, tags and file lookup. Confirm gallery sequence against HTML, including CSS covers, path case and escaping.
- [Shop example](https://zeligen.art/horse-charm) uses email ordering. Verify intended recipients separately for orders and contact before replacing Cloudflare markup. Check [CV](https://zeligen.art/cv) dialog and [Candy Day](https://zeligen.art/candy-day) Vimeo separately. Treat numeric and named tags, cross-links, publication dates and canonical URLs as migration checks.

## Prototype

Base geesome-node dev 75d108b9. Follow the [composition contract](../../app/modules/staticSiteGenerator/docs/overview.md) and the existing composed-directory case in [the integration suite](../../test/staticSiteGenerator.test.ts). No changes to dependencies or production code expected. Coordinator owns this plan and final verification. Keep artist files and generated output outside Git.

1. **A — source owner.** Read the snapshot and public pages. Write only a scratch checklist of CMF ID, alias, title, source date, ordered media and destination. [Dark Cream](https://zeligen.art/dark-cream) (79) and [Attack on Silver](https://zeligen.art/titan-ring-me) (151) match all 16 and 9 slider paths respectively after decoding. In both samples the Images list block matches live order exactly. Ignore the trailing Image Path as a gallery item. It repeats image 1 and image 3 respectively. Verify each file decodes. Negative control [Howard](https://zeligen.art/howard-universe) has two live paths missing from its map. Flag and exclude it. Stop if a selected page loses media.
2. **B — portfolio owner, after A.** Hand-prepare only index.html, dark-cream.html and referenced local assets in scratch. Use relative links, including blog/, and plain linked full-size images. Leave blog/ absent. Confirm the gallery opens and returns home with the source blocked. Exclude analytics and copied runtime scripts.
3. **C — group owner, parallel with B after A.** Follow the test fixture with isolated Kubo supporting storage.node.files.rm. The same account must own the source directory and administer the local public unencrypted group. Save cleaned article Markdown and ordered images with saveData, then createPost once with Published status and Contents/Media views. Record localId and check text, media order and source date visibility. Avoid duplicate inline and attached images. Confirm the CMF timezone and pass published_at as a Date in publishedAt. The internal group.createPost preserves this value and the generator reads it. Verify the cover separately.
4. **D — coordinator, after B+C.** Use saveDirectoryToStorage and the existing addRenderToQueueAndProcess call with group ID and options.composition = {directoryContentId: source.id, feedPath: 'blog'}. Omit latestPosts. Await successful operation and read storageId and staticSiteId. On each render use getStaticSiteInfo to check site.id equals staticSiteId (database key) and resolveStaticId(site.staticId) equals storageId (CID). Reuse the test's local DNSLink stub for /ipns/<site.staticId>. Open the resulting tree through the separate gateway with the old host blocked. Check home → gallery → full image and home → blog/ → blog/post/<localId>/ on mobile and desktop. Compare with source at matching widths. Test first and last image by keyboard, Back and direct article reload per the hub UI guide (docs/agent-playbook/ui-design-review.md). Inspect text, links, 25 expected images, network failures and horizontal overflow. Re-render the same group without reimport, verify one post and working links. Record screenshots, discrepancies and elapsed effort. Stop on lost content or required live CMS requests. Remove disposable data after verification.

## Estimate

One engineer with working local services and access to source files. Planning ranges, not measured throughput.

| Scope | Person-days | Assumptions |
| --- | ---: | --- |
| Prototype A–D | 1–2 | Manual sample, existing test environment |
| Full public content including prototype | 5–10 | 1–2 sample, 2–4 refreshed export and batch conversion by repeated layout, 1–2 special pages, 1–2 URL and media QA |
| Editable collections throughout | Re-estimate after media-post trial | Depends on hierarchy, tag navigation, art direction and editorial requirements |

Before bulk work refresh the export, compare every published alias and ordered asset, resolve missing files and confirm whether static portfolio files are acceptable. Reuse an ID-to-destination list for reruns and redirects. Keep old flat URLs where possible. Map changed links at the hosting layer, including article slugs to /blog/post/<localId>/. [Gateway code](../../app/modules/staticSiteGenerator/index.ts) handles composed feed directory slashes, not arbitrary legacy aliases. Check old URLs, tag links, canonical metadata and sandbox behavior on staging before any cutover. Keep PHP available for rollback. Hosting setup, launch, custom interactions and ongoing sync excluded.

## Review

Public inventory and independent design review complete. Keep the existing directory + group test as the reference. Review clarified storage requirements, stable address verification and keyboard navigation. No runtime trial yet. During execution the coordinator should append the tested revision, source snapshot, observed counts, exceptions, time and decision on editable galleries.
