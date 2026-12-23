// Lightweight UI localization (gettext-style): the English source text is
// the dictionary key, so untranslated strings fall back to English and the
// English UI needs no table at all. Locale packs register themselves on
// window.I18N_LOCALES (see locales/zh-CN.js).
//
// The chosen language is stored in localStorage under 'appLanguage'
// (the key the Settings window already wrote). When the user has never
// picked one, it is detected from the browser language. Child windows
// follow changes via the same storage-event + focus re-read pattern the
// theme uses (storage events are not guaranteed across WKWebViews).
(function () {
    'use strict';

    const STORAGE_KEY = 'appLanguage';
    const LOCALES = (window.I18N_LOCALES = window.I18N_LOCALES || {});

    // Elements whose text is user data or code, never UI copy
    // (TEXTAREA children are the default/user value; OPTION text is UI
    // and stays translatable)
    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'IFRAME', 'CANVAS', 'SVG']);
    // Attributes whose values are UI copy worth translating
    const TRANSLATED_ATTRS = ['title', 'placeholder', 'data-tip'];

    let currentLang = null;
    const changeHandlers = [];

    function normalizeLang(lang) {
        if (!lang) return null;
        const s = String(lang).trim().toLowerCase();
        if (!s) return null;
        // One pack exists (Simplified Chinese); all Chinese variants use it
        if (s === 'zh' || s.startsWith('zh-')) return 'zh-CN';
        return 'en';
    }

    function detectLang() {
        const candidates = (navigator.languages && navigator.languages.length)
            ? navigator.languages
            : [navigator.language];
        for (const c of candidates) {
            const norm = normalizeLang(c);
            if (norm && norm !== 'en') return norm;
        }
        return 'en';
    }

    function storedLang() {
        try {
            const stored = localStorage.getItem(STORAGE_KEY);
            if (stored) return normalizeLang(stored) || 'en';
        } catch (e) { /* localStorage unavailable */ }
        return detectLang();
    }

    function getLang() {
        return currentLang || (currentLang = storedLang());
    }

    function t(text, params) {
        let out = text;
        const table = LOCALES[getLang()];
        if (table && Object.prototype.hasOwnProperty.call(table, text)) {
            out = table[text];
        }
        if (params) {
            out = out.replace(/\{(\w+)\}/g, (m, name) =>
                Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m);
        }
        return out;
    }

    // Collapse whitespace runs so pretty-printed HTML matches single-space keys
    function normalizeKey(s) {
        return s.replace(/\s+/g, ' ').trim();
    }

    // Original raw values, so switching back to English can restore them
    const originalNodes = new WeakMap();
    const originalAttrs = new WeakMap();

    function inSkippedSubtree(node) {
        let n = node.nodeType === 1 ? node : node.parentNode;
        while (n && n.nodeType === 1) {
            if (SKIP_TAGS.has(n.nodeName)) return true;
            if (n.hasAttribute && n.hasAttribute('data-no-i18n')) return true;
            n = n.parentNode;
        }
        return false;
    }

    function translateTextNode(node) {
        const raw = node.nodeValue;
        if (!raw || !raw.trim()) return;
        if (inSkippedSubtree(node)) return;
        if (!originalNodes.has(node)) originalNodes.set(node, raw);
        const original = originalNodes.get(node);
        const key = normalizeKey(original);
        if (!key) return;
        const table = LOCALES[currentLang];
        const translated = (table && Object.prototype.hasOwnProperty.call(table, key))
            ? table[key] : key;
        const lead = original.match(/^\s*/)[0];
        const trail = original.match(/\s*$/)[0];
        node.nodeValue = lead + translated + trail;
    }

    function translateElementAttrs(el) {
        if (inSkippedSubtree(el)) return;
        for (const attr of TRANSLATED_ATTRS) {
            if (!el.hasAttribute(attr)) continue;
            if (!originalAttrs.has(el)) originalAttrs.set(el, {});
            const originals = originalAttrs.get(el);
            if (!(attr in originals)) originals[attr] = el.getAttribute(attr);
            const original = originals[attr];
            const key = normalizeKey(original);
            if (!key) continue;
            const table = LOCALES[currentLang];
            const translated = (table && Object.prototype.hasOwnProperty.call(table, key))
                ? table[key] : key;
            if (translated !== original) el.setAttribute(attr, translated);
        }
    }

    function applyToDOM(root) {
        if (!currentLang) getLang();
        if (currentLang === 'en') {
            // English is the source: restore any translated originals
            root.querySelectorAll('*').forEach(el => {
                const originals = originalAttrs.get(el);
                if (originals) {
                    for (const attr of Object.keys(originals)) {
                        if (el.hasAttribute(attr)) el.setAttribute(attr, originals[attr]);
                    }
                }
            });
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(translateTextNode);
        root.querySelectorAll('*').forEach(translateElementAttrs);
        document.documentElement.lang = currentLang;
    }

    function notifyChanged() {
        changeHandlers.forEach(fn => {
            try { fn(); } catch (e) { console.error('i18n change handler failed:', e); }
        });
    }

    // Tell the Rust side (menu bar, window titles) about the language.
    // Fire-and-forget: the browser preview has no backend.
    function syncBackend(lang) {
        try {
            if (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) {
                window.__TAURI__.core.invoke('set_app_locale', { locale: lang })
                    .catch(() => {});
            }
        } catch (e) { /* ignore */ }
    }

    function setLang(lang) {
        const norm = normalizeLang(lang) || 'en';
        try { localStorage.setItem(STORAGE_KEY, norm); } catch (e) { /* ignore */ }
        syncBackend(norm);
        if (norm !== currentLang) {
            currentLang = norm;
            applyToDOM(document);
            notifyChanged();
        }
    }

    function recheck() {
        const next = storedLang();
        if (next !== currentLang) {
            currentLang = next;
            applyToDOM(document);
            notifyChanged();
            // Language changed underneath us (Settings window wrote
            // localStorage and closed) — tell the native side too, or the
            // menu bar keeps the old language until the next launch
            syncBackend(next);
        }
    }

    function init(options) {
        getLang();
        applyToDOM(document);
        if (options && typeof options.onChange === 'function') {
            changeHandlers.push(options.onChange);
        }
        syncBackend(currentLang);
        // Storage events don't fire reliably across separate WKWebViews,
        // so also re-read when the window regains focus (same as the theme)
        window.addEventListener('storage', (e) => {
            if (e.key === null || e.key === STORAGE_KEY) recheck();
        });
        window.addEventListener('focus', recheck);
        window.addEventListener('pageshow', recheck);
    }

    window.I18n = { t, getLang, setLang, init, applyToDOM, detectLang };
    window.t = t;
})();
