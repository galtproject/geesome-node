for (const carousel of document.querySelectorAll('.geesome-latest-posts')) {
    const track = carousel.querySelector('.geesome-latest-track');
    const controls = carousel.querySelector('.geesome-latest-controls');
    const cards = [...track.children];
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateControls = () => {
        controls.hidden = track.scrollWidth <= track.clientWidth;
    };
    controls.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-direction]');
        if (!button) {
            return;
        }
        const position = track.scrollLeft;
        const offsets = cards.map(card => card.getBoundingClientRect().left - track.getBoundingClientRect().left + position);
        const offset = button.dataset.direction === '1'
            ? offsets.find(left => left > position + 1)
            : offsets.reverse().find(left => left < position - 1);
        track.scrollTo({left: offset ?? position, behavior: reducedMotion.matches ? 'instant' : 'smooth'});
    });
    window.addEventListener('resize', updateControls);
    updateControls();
}
