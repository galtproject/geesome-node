export function mountBodyEnd(document, location) {
    const marker = document.getElementById('site-body-end');
    if (!marker) {
        return;
    }

    const {origin, path, html} = JSON.parse(marker.textContent);
    marker.remove();
    // The same snapshot is also served by shared IPFS gateways.
    if (location.origin !== origin || location.pathname !== path) {
        return;
    }

    const range = document.createRange();
    range.selectNodeContents(document.body);
    document.body.append(range.createContextualFragment(html));
}
