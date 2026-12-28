# Generated site delivery (#1807)

From dev 7837f667. Registered HTML defaults to sandbox since f83f974a. Only
composition receives a script policy from siteHeaders. The shipped gallery client
therefore never starts. The old browser harness serves files without gateway CSP.

One implementation session owns P1–P6 in geesome-node. Coordinator owns this plan,
independent verification and P7. Deployment, purges and live publication changes
are outside this patch. Keep examples synthetic and consuming applications anonymous.

1. Audit creation, assignment of storage IDs, replacement, retirement and reads.
   Record which publications and document paths can be proved generator-owned.
2. Reuse existing current and retained publication resolution. Avoid a growing list
   of entity types in the gateway. A directory, Host, filename or caller option alone
   cannot prove provenance. Document the contract for new generators.
3. For proven generated HTML, enable sandbox allow-scripts allow-downloads only.
   Keep the origin opaque. Unknown or invalid provenance must keep strict sandbox.
4. Preserve authorization, system apps, composition, feed, managed and owner policies.
   Check overlap with registered content and reject foreign domain authority.
5. Apply consistently to GET, HEAD, range and conditional reads. Revalidate generated
   HTML with policy-aware validators. Preserve immutable assets and avoid extra
   publication lookups on media. Keep indexing choices intact.
6. Reproduce in Chrome, then verify the shipped client via real gateway headers
   using synthetic publications. Decode thumbnails, open originals, verify public
   archive lookup and download. Include negative controls, retained CID and
   another generator or contract test. Reuse the archive browser fixture.
7. Review final diff and tests, provide cache recovery and rollback instructions.
   Purge affected HTML only after deployment. A new URL query or explicit browser
   reload can recover fresh immutable entries. Check legacy links after rollout.

## Review decisions

Resolve the exact publication root and generator-owned route in SSG, including
directory and explicit index reads. Check ordinary group pagination and posts as
well as the gallery root. Verify MIME and keep unrecognized nested documents
strict. Never infer ownership from a child CID, editable site options or an
unverified type. Check updateStaticSiteInfo and replacement paths before relying
on any field. Preserve existing composed-site boundaries. Reuse the read context
and limit any overlap lookup to candidate documents. Test policy and indexing
changes with stale validators, revoked revisions and unchanged media query counts.

## Integration record

- Session 01a2bed5-a53b-7640-8f3d-979fedc31887 in /private/tmp/gsdelivery5PtF/node
  implemented the reviewed contract. The generator owns the route decisions. Adding
  a renderer with new output paths requires a provenance check and a regression
  case in SSG, with no change to proxy or gateway routing.
- The initial browser run reproduced strict sandbox. With the new headers, Chrome
  decoded previews, opened an original, resolved the public archive and downloaded
  identical bytes on the local gateway. Coordinator repeated the policy check with
  three historical exports in Chrome using fixture publication metadata, sampled
  images and archive metadata. No historical archive was downloaded.
- Independent Docker Compose checks passed for dynamic sites and warm owner
  browsing. Review requested no-store on temporary group attestation failure.

## Operator checklist after merge

1. Deploy the verified build and compare GET, HEAD and range on a current and retained
   publication before clearing edge HTML entries. Confirm direct uploads stay isolated
   and that the archive endpoint accepts credential-free public reads.
2. Purge only affected document URL variants. Reopen an existing link and a cache-busted
   link (query before fragment). Check previews, original, download and repeat navigation.
   A CDN purge cannot clear a browser's fresh immutable response. Leave media alone.
3. For rollback restore the prior build, purge those documents again and confirm strict
   sandbox. Expect the prior interactive gallery regression with that build. Do not
   rewrite public CIDs or disable sandbox at the proxy.

## Final checks

Implementation 527b32f8 passed 61 focused cases, two gateway cases including
Chrome, and four editor, composition and indexing cases. A temporary group
directory failure now returns strict sandbox and no-store without a successful
validator, including 206. Restoring the same root restores interactivity.
Type checking reported the same 415 diagnostics as the base. The full Docker
suite was not run. Live rollout is pending.
