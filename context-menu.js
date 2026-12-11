// Context menu policy for the WKWebView windows.
//
// Release builds (and the plain-browser preview) suppress the default
// right-click menu on empty areas — with devtools off it only offers
// "Reload". Menus over selected text stay native so Copy/Look Up keep
// working. Debug builds keep the full menu (Reload / Inspect Element).
//
// This handler is also the future hook for custom context menus: add
// branch(es) below that call e.preventDefault() and show their own UI
// instead of suppressing.
(function () {
    'use strict';

    let suppressEmptyAreaMenu = false;

    function detect() {
        if (!window.__TAURI__ || !window.__TAURI__.core || !window.__TAURI__.core.invoke) {
            // Plain-browser preview: behave like the release build
            suppressEmptyAreaMenu = true;
            return;
        }
        window.__TAURI__.core.invoke('is_dev_build')
            .then(isDev => { suppressEmptyAreaMenu = !isDev; })
            .catch(() => { suppressEmptyAreaMenu = true; });
    }
    detect();

    function hasSelection() {
        const sel = window.getSelection();
        return !!(sel && String(sel).trim().length > 0);
    }

    window.addEventListener('contextmenu', (e) => {
        if (!suppressEmptyAreaMenu) return;
        if (hasSelection()) return; // native text menu (Copy, …) stays
        e.preventDefault();
    });
})();
