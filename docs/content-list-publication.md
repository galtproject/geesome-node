# Durable content lists

Deploy all render workers and gateways together after draining older workers.
Model sync creates staticSitePublication. Keep this table and staticSiteRevision
across rollbacks. Each successful render has an isolated MFS directory, an exact
recursive pin and a committed revision. The first switch also records the old
live pointer. A revision or pin alone does not grant historical access.
Retirement clears the corresponding live revision. Pre-existing orphaned
revisions need separate authorization and evidence before restoration.

With content:write and save permission, POST to
`/v1/render/static-site-generator/content-list-proof` with the exact storageId
and a fresh random 16-byte nonce in lowercase hex. Require HTTP 200, contract 1,
the same nonce, the same CID (canonicalized to v1), a positive staticSiteId,
pin equal to recursive, and matching SHA-256 hex digests of independent public
GETs of index.html (htmlSha256) and clientData.js (clientDataSha256). Check
expected ordered sources separately. Never cache or reuse the response.
The read-only operation checks live ownership, required files and path CIDs,
then queries Kubo. Only pre-existing trees may need legacy unnumbered files or
previews under content. New renders require numbered files.

Before enabling dependent writers test two renders and both public URLs.
Pause writes on unknown proof, unsupported storage or mixed versions.
Rolling back gateway code can make old URLs inaccessible. Keep compatible
readers online, preserve pins, receipts and directories, and reconcile before
restarting writers. Never infer cleanup permission from a failed render.
