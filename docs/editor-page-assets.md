# Per-page theme assets

In the managed editor theme directory, optionally include this `performance.json` (maximum 1024 bytes).

```json
{"pageAssets":{"contact":["contact.woff2","logo.png","firstImage"]}}
```

Use the editor page slug even when a route has aliases. A removed or hidden page triggers no media reads. Names must refer to existing local WOFF2 URLs in style.css or raster images in the page.html shell. Use a class on the logo for stable styling across pages. When embedded, the original filename is available as `img[data-asset="logo.png"]`. Selected fonts imply inline CSS on the selected page. Keep existing inlineCss and previews settings as desired. The global critical- font convention still applies.

The optional firstImage token uses the first image block or, if absent, the first gallery item. Only PNG, JPEG and WebP originals from the authorized publication pass qualify. The viewer still links to the original. Embedded images are eager and have intrinsic dimensions. No IDs, paths or supplied data URLs are accepted.

Each page can add 256 KiB of data URLs including prefixes, base64 expansion and repeated uses. Theme names are considered in list order, then firstImage. A resource that does not fit keeps its normal reference or preview. Both 128 MiB HTML limits still apply across the export and its directory aliases. A 129504-byte font with a 13253-byte logo and a 56373-byte image exceeds the allowance. Use a suitable font subset (for example 6528 bytes) to include all three. Check glyph coverage, mobile layout and gallery navigation after export. Removing pageAssets and republishing restores ordinary delivery.
