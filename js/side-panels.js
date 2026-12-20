document.querySelectorAll('[data-open-panel]').forEach(openButton => {
    const id = openButton.dataset.openPanel;
    const panel = document.getElementById(id);
    const hideButton = panel.querySelector('[data-hide-panel]');

    function setPanelOpen(open) {
        panel.hidden = !open;
        openButton.hidden = open;
        openButton.setAttribute('aria-expanded', String(open));
        document.body.classList.toggle(id + '-closed', !open);
        (open ? hideButton : openButton).focus({ preventScroll: true });
        requestAnimationFrame(() => map.invalidateSize({ debounceMoveend: true }));
    }

    openButton.addEventListener('click', () => setPanelOpen(true));
    hideButton.addEventListener('click', () => setPanelOpen(false));
});
