// Flattened Design Decomposition workspace.
//
// The session below is deliberately in-memory only. OCR observations,
// proposed regions and confidence are never written into IndexedDB or the
// .deer package. The single hand-off point to the editor is `assemble()`,
// which appends one ordinary screenshot with ordinary capture placements and
// ordinary text elements. Everything after that point uses the existing
// editor save/open/render pipeline.
(function () {
    'use strict';

    const Core = window.DecompositionCore;
    if (!Core) {
        console.error('DecompositionCore is not loaded');
        return;
    }
    const T = (text, params) => (window.t ? window.t(text, params) : text);

    const DEFAULT_FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Display'";
    const FONT_OPTIONS = [
        ['System / SF Pro', DEFAULT_FONT],
        ['Helvetica Neue', "'Helvetica Neue', Helvetica, sans-serif"],
        ['Avenir Next', "'Avenir Next', Avenir, sans-serif"],
        ['PingFang SC', "'PingFang SC', 'Hiragino Sans GB', sans-serif"],
        ['Songti SC', "'Songti SC', STSong, serif"],
        ['Georgia', 'Georgia, serif']
    ];
    const WEIGHT_OPTIONS = [
        ['300', 'Light'], ['400', 'Regular'], ['500', 'Medium'],
        ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Heavy'], ['900', 'Black']
    ];
    const RELATION_LABEL = {
        outside: 'Outside', inside: 'Inside capture', ambiguous: 'Crosses boundary'
    };
    const TEXT_ROLE_ORDER = ['headline', 'subheadline', 'supporting', 'boundary', 'inside'];
    const TEXT_ROLE_LABEL = {
        headline: 'Main Title',
        subheadline: 'Subheadline',
        supporting: 'Supporting Text',
        boundary: 'Boundary Text',
        inside: 'Inside-Device Text'
    };
    const TEXT_SECTION_DEFAULT_OPEN = {
        headline: true, subheadline: true, supporting: true,
        boundary: false, inside: false
    };
    const MISSING_PIXEL_FILL = '#808080';
    const MISSING_PIXEL_FILL_LIGHT = '#c0c0c0';
    const MISSING_PIXEL_RGBA = [128, 128, 128, 255];
    const MISSING_PIXEL_RGBA_LIGHT = [192, 192, 192, 255];
    // Checkerboard cell for the pixels a capture could not source from the
    // flattened image (the part outside the source image bounds).
    const MISSING_PIXEL_CELL = 12;
    const DECOMPOSITION_ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2];

    // Dark/light gray checkerboard painting the pixels a capture could not
    // source from the flattened image (the part outside its bounds).
    function missingPixelCheckerPattern(ctx) {
        const tile = document.createElement('canvas');
        tile.width = MISSING_PIXEL_CELL * 2;
        tile.height = MISSING_PIXEL_CELL * 2;
        const tileCtx = tile.getContext('2d');
        tileCtx.fillStyle = MISSING_PIXEL_FILL;
        tileCtx.fillRect(0, 0, tile.width, tile.height);
        tileCtx.fillStyle = MISSING_PIXEL_FILL_LIGHT;
        tileCtx.fillRect(0, 0, MISSING_PIXEL_CELL, MISSING_PIXEL_CELL);
        tileCtx.fillRect(MISSING_PIXEL_CELL, MISSING_PIXEL_CELL,
            MISSING_PIXEL_CELL, MISSING_PIXEL_CELL);
        return ctx.createPattern(tile, 'repeat');
    }

    // The quad warp fills out-of-image pixels with the flat MISSING_PIXEL_RGBA
    // marker; recolor those exact-marker pixels into the same checkerboard so
    // quad and rect captures read identically.
    function checkerMissingWarpPixels(warped) {
        const data = warped.data;
        const cell = MISSING_PIXEL_CELL;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] !== MISSING_PIXEL_RGBA[0] || data[i + 1] !== MISSING_PIXEL_RGBA[1] ||
                data[i + 2] !== MISSING_PIXEL_RGBA[2] || data[i + 3] !== MISSING_PIXEL_RGBA[3]) continue;
            const px = (i / 4) % warped.width;
            const py = Math.floor((i / 4) / warped.width);
            const color = ((Math.floor(px / cell) + Math.floor(py / cell)) & 1) === 1
                ? MISSING_PIXEL_RGBA_LIGHT : MISSING_PIXEL_RGBA;
            data[i] = color[0];
            data[i + 1] = color[1];
            data[i + 2] = color[2];
        }
        return warped;
    }

    const dom = {};
    let _captureThumbTimer = null;
    let _visionWarmupPromise = null;
    let _visionWarmupPending = false;
    let _visionReady = false;
    let _textMeasureContext = null;
    let _backdropPan = null;
    const session = {
        img: null, sourceDataUrl: '', fileName: '', width: 0, height: 0,
        captures: [], nextCaptureId: 1,
        observations: [], groups: [], nextGroupId: 1,
        tool: 'rect', activePanel: 'captures',
        selectedCaptureId: null, selectedGroupId: null, selectedGroupIds: new Set(),
        drag: null, quadDraft: [],
        ocrBusy: false, busy: false, groupsDirty: false,
        displayScale: 1, dpr: 1, generation: 0, zoom: 1,
        targetDims: null, fit: null, colorData: null, fullImageData: null, uprightPngCache: null,
        ocrMeta: null, textSections: { ...TEXT_SECTION_DEFAULT_OPEN }
    };

    function byId(id) { return document.getElementById(id); }
    function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
    function round(v, digits = 2) { const k = 10 ** digits; return Math.round(v * k) / k; }
    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }
    function newId(prefix) {
        return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    }
    function boxEl(tag, cls, text) {
        const el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text !== undefined) el.textContent = text;
        return el;
    }
    function isTextInput(el) {
        return el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || '') || el.isContentEditable);
    }

    function cacheDom() {
        [
            'decomposition-modal', 'decomposition-open-btn',
            'decomposition-file-input',
            'decomposition-close-btn', 'decomposition-tool-help', 'decomposition-delete-btn',
            'decomposition-canvas-pane', 'decomposition-canvas', 'decomposition-empty',
            'decomposition-canvas-scroll', 'decomposition-zoom-out', 'decomposition-zoom-in',
            'decomposition-zoom-fit', 'decomposition-zoom-label', 'decomposition-zoom-level',
            'decomposition-zoom-pill', 'decomposition-zoom-menu',
            'decomposition-warmup-notice', 'decomposition-warmup-text',
            'decomposition-capture-count', 'decomposition-text-count',
            'decomposition-panel-captures', 'decomposition-panel-text',
            'decomposition-capture-list', 'decomposition-group-list', 'decomposition-load-file-btn',
            'decomposition-status', 'decomposition-cancel-btn', 'decomposition-create-btn'
        ].forEach(id => { dom[id] = byId(id); });
        dom.toolButtons = Array.from(document.querySelectorAll('[data-decomposition-tool]'));
        dom.sideTabs = Array.from(document.querySelectorAll('[data-decomposition-panel]'));
    }

    // ---------------------------------------------------------------
    // Working-session lifecycle
    // ---------------------------------------------------------------
    function resetSession() {
        session.generation++;
        session.img = null;
        session.sourceDataUrl = '';
        session.fileName = '';
        session.width = 0;
        session.height = 0;
        session.captures = [];
        session.nextCaptureId = 1;
        session.observations = [];
        session.groups = [];
        session.nextGroupId = 1;
        session.tool = 'rect';
        session.activePanel = 'captures';
        session.selectedCaptureId = null;
        session.selectedGroupId = null;
        session.selectedGroupIds = new Set();
        session.drag = null;
        session.quadDraft = [];
        session.ocrBusy = false;
        session.busy = false;
        session.groupsDirty = false;
        session.zoom = 1;
        session.targetDims = null;
        session.fit = null;
        session.colorData = null;
        session.fullImageData = null;
        session.uprightPngCache = null;
        session.ocrMeta = null;
        session.ocrSummary = null;
        session.textSections = { ...TEXT_SECTION_DEFAULT_OPEN };
    }

    function openModal() {
        dom['decomposition-modal'].classList.add('visible');
        dom['decomposition-modal'].setAttribute('aria-hidden', 'false');
        void prewarmVision();
        updateWarmupNotice();
        setStatus(session.img
            ? T('Review the captures and text, then create the editable design.')
            : T('Import a flattened promotional image to begin.'));
        requestAnimationFrame(() => {
            fitCanvasToPane();
            refreshAll();
            (session.img ? dom['decomposition-canvas'] : dom['decomposition-close-btn']).focus();
        });
    }

    async function openWithCurrentCanvas() {
        let snapshot = null;
        try {
            if (typeof window.captureCurrentCanvasForDecomposition === 'function') {
                snapshot = window.captureCurrentCanvasForDecomposition();
            }
        } catch (error) {
            openModal();
            setStatus(T('The current canvas could not be prepared for decomposition.'), 'error');
            return;
        }
        openModal();
        if (!snapshot || !snapshot.dataUrl) return;
        setStatus(T('Loading the current canvas…'));
        try {
            await loadSource(snapshot.dataUrl, snapshot.name);
        } catch (error) {
            setStatus(error.message || T('The image could not be decoded.'), 'error');
        }
    }

    function closeModal(discard = false) {
        if (session.busy) return;
        closeDecompositionZoomMenu();
        document.body.classList.remove('decomposition-panning');
        dom['decomposition-canvas-scroll'].classList.remove('panning');
        _backdropPan = null;
        dom['decomposition-modal'].classList.remove('visible');
        dom['decomposition-modal'].setAttribute('aria-hidden', 'true');
        if (discard || session.img) {
            resetSession();
            refreshAll();
        }
    }

    function setStatus(message, type = 'info') {
        const el = dom['decomposition-status'];
        if (!el) return;
        el.textContent = message || '';
        el.dataset.kind = type;
    }

    // ---------------------------------------------------------------
    // Source image + coordinate mapping
    // ---------------------------------------------------------------
    function computeTarget() {
        if (!session.width || !session.height) return;
        const orientation = session.width > session.height ? 'landscape' : 'portrait';
        let base = null;
        try {
            base = baseDeviceDimensionsFor(state.outputDevice, { orientation });
        } catch (e) { /* fallback below */ }
        if (!base) base = deviceDimensions[state.outputDevice] || state.targetDims ||
            { width: 1320, height: 2868 };
        const dims = orientedCanvasDimensions(base, orientation);
        session.targetDims = { width: dims.width, height: dims.height };
        session.fit = Core.computeCanvasFit(
            session.width, session.height, dims.width, dims.height);
    }

    function sourceToDesign(rect) {
        const fit = session.fit;
        return {
            x: fit.offsetX + rect.x * fit.scale,
            y: fit.offsetY + rect.y * fit.scale,
            width: rect.width * fit.scale,
            height: rect.height * fit.scale
        };
    }

    async function loadSource(dataUrl, fileName) {
        const generation = ++session.generation;
        const img = await loadImage(dataUrl);
        if (generation !== session.generation) return;
        resetSession();
        session.generation = generation;
        session.img = img;
        session.sourceDataUrl = dataUrl;
        session.fileName = fileName || '';
        session.width = img.naturalWidth || img.width;
        session.height = img.naturalHeight || img.height;
        computeTarget();
        session.colorData = buildColorData(img, session.width, session.height);
        const canAutoDetect = !!(window.__TAURI__ && window.__TAURI__.core);
        session.tool = canAutoDetect ? 'select' : 'rect';
        session.activePanel = 'captures';
        dom['decomposition-file-input'].value = '';
        setStatus(canAutoDetect
            ? T('Finding device screens in the whole image…')
            : T('Image loaded.'), 'success');
        fitCanvasToPane();
        refreshAll();
        requestAnimationFrame(() => {
            centerCanvasScroll();
            dom['decomposition-canvas'].focus();
        });
        if (canAutoDetect) void startAutomaticAnalysis(generation);
    }

    function loadImage(src) {
        return new Promise((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error(T('The image could not be decoded.')));
            image.src = src;
        });
    }

    function buildColorData(img, width, height) {
        const maxSide = 1400;
        const scale = Math.min(1, maxSide / Math.max(width, height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(width * scale));
        c.height = Math.max(1, Math.round(height * scale));
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, c.width, c.height);
        return { imageData: ctx.getImageData(0, 0, c.width, c.height), scale, canvas: c };
    }

    function getFullImageData() {
        if (session.fullImageData) return session.fullImageData;
        const c = document.createElement('canvas');
        c.width = session.width;
        c.height = session.height;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(session.img, 0, 0);
        session.fullImageData = ctx.getImageData(0, 0, session.width, session.height);
        return session.fullImageData;
    }

    function readSourceFile(file) {
        if (!file || !/^image\//.test(file.type || '')) {
            setStatus(T('Choose a PNG, JPEG, or other image file.'), 'error');
            return;
        }
        const reader = new FileReader();
        reader.onload = async e => {
            try {
                await loadSource(e.target.result, file.name || '');
            } catch (error) {
                setStatus(error.message || T('The image could not be decoded.'), 'error');
            }
        };
        reader.onerror = () => setStatus(T('The image could not be read.'), 'error');
        reader.readAsDataURL(file);
    }

    function workPadding() {
        if (!(session.width > 0) || !(session.height > 0)) return { x: 0, y: 0 };
        return {
            // Extra horizontal room lets the edge-drag aspect guide reach a
            // landscape screen completion (its boundary can sit well beyond
            // a portrait source's right edge).
            x: Math.max(64, Math.round(session.width * 0.25),
                Math.round(session.height * 0.25)),
            y: Math.max(64, Math.round(session.height * 0.25))
        };
    }

    function workBounds() {
        const pad = workPadding();
        return {
            left: -pad.x, top: -pad.y,
            right: session.width + pad.x, bottom: session.height + pad.y
        };
    }

    // Resize drags may need to go beyond the usual work area to reach a
    // landscape-device aspect guide (for a cropped horizontal screen the
    // completion boundary can sit well right of the source image). Give
    // edge drags one more max-dimension of room; normal moves still use the
    // tight workBounds so captures cannot be shoved arbitrarily far away.
    function dragBounds() {
        const wb = workBounds();
        const extra = Math.max(session.width, session.height);
        return {
            left: wb.left - extra, top: wb.top - extra,
            right: wb.right + extra, bottom: wb.bottom + extra
        };
    }

    function fitCanvasToPane() {
        if (!session.img) {
            dom['decomposition-empty'].style.display = 'flex';
            dom['decomposition-canvas'].style.display = 'none';
            return;
        }
        dom['decomposition-empty'].style.display = 'none';
        dom['decomposition-canvas'].style.display = 'block';
        const pane = dom['decomposition-canvas-pane'];
        const availW = Math.max(80, pane.clientWidth - 36);
        const availH = Math.max(80, pane.clientHeight - 36);
        const fitScale = Math.min(availW / session.width, availH / session.height);
        const viewScale = fitScale * session.zoom;
        const pad = workPadding();
        const displayW = Math.max(1, (session.width + pad.x * 2) * viewScale);
        const displayH = Math.max(1, (session.height + pad.y * 2) * viewScale);
        session.displayScale = viewScale;
        session.dpr = window.devicePixelRatio || 1;
        const canvas = dom['decomposition-canvas'];
        canvas.style.width = `${displayW}px`;
        canvas.style.height = `${displayH}px`;
        canvas.width = Math.max(1, Math.round(displayW * session.dpr));
        canvas.height = Math.max(1, Math.round(displayH * session.dpr));
        dom['decomposition-zoom-label'].textContent = `${Math.round(session.zoom * 100)}%`;
        redraw();
    }

    function centerCanvasScroll() {
        const scroll = dom['decomposition-canvas-scroll'];
        scroll.scrollLeft = Math.max(0, (scroll.scrollWidth - scroll.clientWidth) / 2);
        scroll.scrollTop = Math.max(0, (scroll.scrollHeight - scroll.clientHeight) / 2);
    }

    function eventPoint(event, clampBounds = workBounds()) {
        const rect = dom['decomposition-canvas'].getBoundingClientRect();
        const pad = workPadding();
        const totalW = session.width + pad.x * 2;
        const totalH = session.height + pad.y * 2;
        return {
            x: clamp((event.clientX - rect.left) / rect.width * totalW - pad.x,
                clampBounds.left, clampBounds.right),
            y: clamp((event.clientY - rect.top) / rect.height * totalH - pad.y,
                clampBounds.top, clampBounds.bottom)
        };
    }

    // ---------------------------------------------------------------
    // Canvas rendering
    // ---------------------------------------------------------------
    function roundedPath(ctx, x, y, w, h, radius) {
        const r = Math.max(0, Math.min(Math.abs(w), Math.abs(h)) / 2, 0);
        const rr = Math.min(r, radius || 0, Math.abs(w) / 2, Math.abs(h) / 2);
        ctx.beginPath();
        if (!rr) {
            ctx.rect(x, y, w, h);
            return;
        }
        ctx.moveTo(x + rr, y);
        ctx.lineTo(x + w - rr, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
        ctx.lineTo(x + w, y + h - rr);
        ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
        ctx.lineTo(x + rr, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
        ctx.lineTo(x, y + rr);
        ctx.quadraticCurveTo(x, y, x + rr, y);
        ctx.closePath();
    }

    function capturePoints(capture) {
        return capture.kind === 'quad' ? capture.points : Core.rectPoints(capture.rect);
    }

    function refreshRelations() {
        for (const obs of session.observations) {
            obs.relation = Core.classifyTextRect(obs.rect, session.captures.map(c => ({
                points: capturePoints(c)
            })));
        }
    }

    function redraw() {
        if (!session.img || !session.targetDims) return;
        const canvas = dom['decomposition-canvas'];
        const ctx = canvas.getContext('2d');
        const pad = workPadding();
        const scale = canvas.width / (session.width + pad.x * 2);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        // Keep the padded work area transparent: the pane's infinite
        // background shows through instead of a finite gray rectangle.
        ctx.setTransform(scale, 0, 0, scale, pad.x * scale, pad.y * scale);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(session.img, 0, 0, session.width, session.height);

        const px = 1 / Math.max(session.displayScale, 0.0001);
        const setupAlpha = ctx.globalAlpha;

        // OCR line outlines: blue is usable promotion text, orange must be
        // confirmed, grey is filtered because it is already in a capture.
        for (const obs of session.observations) {
            const color = obs.relation === 'inside' ? '#98989f'
                : obs.relation === 'ambiguous' ? '#ff9f0a' : '#49a8ff';
            ctx.save();
            ctx.globalAlpha = obs.include ? 0.92 : 0.55;
            ctx.strokeStyle = color;
            ctx.lineWidth = (obs.include ? 1.6 : 1) / Math.max(session.displayScale, 0.0001);
            ctx.setLineDash(obs.relation === 'ambiguous' ? [4 / session.displayScale, 3 / session.displayScale] : []);
            if (obs.include) {
                ctx.fillStyle = color;
                ctx.globalAlpha = 0.07;
                ctx.fillRect(obs.rect.x, obs.rect.y, obs.rect.width, obs.rect.height);
                ctx.globalAlpha = 0.92;
            }
            ctx.strokeRect(obs.rect.x, obs.rect.y, obs.rect.width, obs.rect.height);
            ctx.restore();
        }

        // Editable text block outlines. Number labels make a block identifiable
        // without changing its editable content.
        session.groups.forEach((group, index) => {
            const selected = group.id === session.selectedGroupId;
            ctx.save();
            ctx.strokeStyle = selected ? '#ffffff' : '#d7a8ff';
            ctx.lineWidth = (selected ? 2.2 : 1.2) / Math.max(session.displayScale, 0.0001);
            ctx.setLineDash([6 / session.displayScale, 4 / session.displayScale]);
            ctx.strokeRect(group.rect.x, group.rect.y, group.rect.width, group.rect.height);
            if (selected) {
                ctx.globalAlpha = 0.1;
                ctx.fillStyle = '#d7a8ff';
                ctx.fillRect(group.rect.x, group.rect.y, group.rect.width, group.rect.height);
            }
            ctx.restore();
        });

        for (const capture of session.captures) drawCaptureOverlay(ctx, capture);

        // Aspect-snap guide: while an edge drag is locked onto the source
        // image's own aspect ratio, mark that edge (even outside the image)
        // and label the device proportions it reconstructs.
        if (session.aspectSnap) {
            const snap = session.aspectSnap;
            const r = snap.rect;
            const px2 = 1 / Math.max(session.displayScale, 0.0001);
            ctx.save();
            ctx.strokeStyle = '#30d158';
            ctx.fillStyle = '#30d158';
            ctx.lineWidth = 1.5 * px2;
            ctx.setLineDash([6 * px2, 4 * px2]);
            ctx.font = `600 ${12 * px2}px -apple-system, BlinkMacSystemFont, sans-serif`;
            if (snap.handleName === 'n' || snap.handleName === 's') {
                const y = snap.handleName === 'n' ? r.y : r.y + r.height;
                ctx.beginPath();
                ctx.moveTo(r.x, y);
                ctx.lineTo(r.x + r.width, y);
                ctx.stroke();
                ctx.textBaseline = 'middle';
                ctx.fillText(snap.label, r.x, snap.handleName === 'n'
                    ? y - 10 * px2
                    : y + 10 * px2);
            } else {
                const x = snap.handleName === 'w' ? r.x : r.x + r.width;
                ctx.beginPath();
                ctx.moveTo(x, r.y);
                ctx.lineTo(x, r.y + r.height);
                ctx.stroke();
                ctx.textBaseline = 'top';
                ctx.textAlign = snap.handleName === 'w' ? 'left' : 'right';
                ctx.fillText(snap.label, snap.handleName === 'w'
                    ? x + 10 * px2
                    : x - 10 * px2, r.y);
                ctx.textAlign = 'left';
            }
            ctx.restore();
        }

        if (session.drag && (session.drag.mode === 'draw-rect' || session.drag.mode === 'draw-text')) {
            const r = Core.normalizeRect(session.drag.start, session.drag.current);
            ctx.save();
            ctx.fillStyle = session.drag.mode === 'draw-text' ? 'rgba(215,168,255,.14)' : 'rgba(10,132,255,.14)';
            ctx.strokeStyle = session.drag.mode === 'draw-text' ? '#d7a8ff' : '#73baff';
            ctx.setLineDash([5 / session.displayScale, 4 / session.displayScale]);
            ctx.lineWidth = 1.5 / Math.max(session.displayScale, 0.0001);
            ctx.fillRect(r.x, r.y, r.width, r.height);
            ctx.strokeRect(r.x, r.y, r.width, r.height);
            ctx.restore();
        }

        if (session.quadDraft.length) {
            ctx.save();
            ctx.fillStyle = '#ffd60a';
            ctx.strokeStyle = '#ffd60a';
            ctx.lineWidth = 2 / Math.max(session.displayScale, 0.0001);
            ctx.beginPath();
            session.quadDraft.forEach((point, i) => {
                if (i === 0) ctx.moveTo(point.x, point.y);
                else ctx.lineTo(point.x, point.y);
            });
            ctx.stroke();
            for (const point of session.quadDraft) {
                ctx.beginPath();
                ctx.arc(point.x, point.y, 4.5 / Math.max(session.displayScale, 0.0001), 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.restore();
        }
        ctx.globalAlpha = setupAlpha;
    }

    function drawCaptureOverlay(ctx, capture) {
        const selected = capture.id === session.selectedCaptureId;
        const points = capturePoints(capture);
        ctx.save();
        ctx.beginPath();
        if (capture.kind === 'quad') {
            points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
            ctx.closePath();
        } else {
            // Use a small preview radius; the actual alpha crop is applied in
            // extractCapture() so the image itself owns the rounded mask.
            roundedPath(ctx, capture.rect.x, capture.rect.y,
                capture.rect.width, capture.rect.height, capture.cornerRadius);
        }
        ctx.fillStyle = selected ? 'rgba(10,132,255,.25)' : 'rgba(10,132,255,.14)';
        ctx.fill();
        ctx.strokeStyle = selected ? '#ffffff' : '#61b0ff';
        ctx.lineWidth = (selected ? 2.4 : 1.5) / Math.max(session.displayScale, 0.0001);
        ctx.stroke();

        const labelSize = 13 / Math.max(session.displayScale, 0.0001);
        const lx = capture.rect.x + 3 / Math.max(session.displayScale, 0.0001);
        const ly = capture.rect.y + 3 / Math.max(session.displayScale, 0.0001);
        ctx.fillStyle = selected ? '#ffffff' : '#0a84ff';
        ctx.font = `600 ${labelSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textBaseline = 'top';
        const label = String(session.captures.indexOf(capture) + 1);
        ctx.fillText(label, lx + 4 / Math.max(session.displayScale, 0.0001),
            ly + 1 / Math.max(session.displayScale, 0.0001));

        if (selected) {
            for (const handle of getHandles(capture)) {
                // Match the main canvas selection handles: a 9px square on
                // screen (size is the half-width), not a 14px one.
                const size = 4.5 / Math.max(session.displayScale, 0.0001);
                ctx.fillStyle = '#ffffff';
                ctx.strokeStyle = '#0a84ff';
                ctx.lineWidth = 1.4 / Math.max(session.displayScale, 0.0001);
                ctx.fillRect(handle.x - size, handle.y - size, size * 2, size * 2);
                ctx.strokeRect(handle.x - size, handle.y - size, size * 2, size * 2);
            }
        }
        ctx.restore();
    }

    // ---------------------------------------------------------------
    // Capture geometry + direct manipulation
    // ---------------------------------------------------------------
    const RECT_HANDLES = [
        { name: 'nw', fx: 0, fy: 0 }, { name: 'n', fx: 0.5, fy: 0 },
        { name: 'ne', fx: 1, fy: 0 }, { name: 'e', fx: 1, fy: 0.5 },
        { name: 'se', fx: 1, fy: 1 }, { name: 's', fx: 0.5, fy: 1 },
        { name: 'sw', fx: 0, fy: 1 }, { name: 'w', fx: 0, fy: 0.5 }
    ];

    function getHandles(capture) {
        if (capture.kind === 'quad') {
            return capture.points.map((point, index) => ({
                ...point, type: 'vertex', index
            }));
        }
        return RECT_HANDLES.map(handle => ({
            x: capture.rect.x + capture.rect.width * handle.fx,
            y: capture.rect.y + capture.rect.height * handle.fy,
            type: 'rect', name: handle.name
        }));
    }

    function findHandle(capture, point) {
        const threshold = 10 / Math.max(session.displayScale, 0.0001);
        let best = null;
        let bestDistance = threshold;
        for (const handle of getHandles(capture)) {
            const d = Math.hypot(handle.x - point.x, handle.y - point.y);
            if (d <= bestDistance) { bestDistance = d; best = handle; }
        }
        return best;
    }

    function findCaptureAt(point) {
        for (let i = session.captures.length - 1; i >= 0; i--) {
            const capture = session.captures[i];
            if (Core.pointInPolygon(point.x, point.y, capturePoints(capture))) return capture;
        }
        return null;
    }

    function makeCaptureThumbnail(capture) {
        if (!capture || !session.colorData) return '';
        const colorData = session.colorData;
        const colorScale = colorData.scale;
        const base = document.createElement('canvas');
        let baseWidth;
        let baseHeight;
        if (capture.kind === 'quad') {
            const points = capture.points.map(p => ({ x: p.x * colorScale, y: p.y * colorScale }));
            const output = Core.quadrilateralOutputSize(points);
            const warped = Core.warpImageDataToQuad(colorData.imageData, points,
                output.width, output.height, MISSING_PIXEL_RGBA);
            checkerMissingWarpPixels(warped);
            base.width = output.width;
            base.height = output.height;
            base.getContext('2d').putImageData(
                new ImageData(new Uint8ClampedArray(warped.data), output.width, output.height), 0, 0);
            baseWidth = output.width;
            baseHeight = output.height;
        } else {
            const sw = Math.max(1, capture.rect.width * colorScale);
            const sh = Math.max(1, capture.rect.height * colorScale);
            base.width = Math.max(1, Math.round(sw));
            base.height = Math.max(1, Math.round(sh));
            const baseCtx = base.getContext('2d');
            baseCtx.fillStyle = missingPixelCheckerPattern(baseCtx);
            baseCtx.fillRect(0, 0, base.width, base.height);
            const sx = Math.max(0, capture.rect.x * colorScale);
            const sy = Math.max(0, capture.rect.y * colorScale);
            const ex = Math.min(colorData.canvas.width,
                (capture.rect.x + capture.rect.width) * colorScale);
            const ey = Math.min(colorData.canvas.height,
                (capture.rect.y + capture.rect.height) * colorScale);
            if (ex > sx && ey > sy) {
                baseCtx.drawImage(colorData.canvas, sx, sy, ex - sx, ey - sy,
                    (sx - capture.rect.x * colorScale) * base.width / sw,
                    (sy - capture.rect.y * colorScale) * base.height / sh,
                    (ex - sx) * base.width / sw,
                    (ey - sy) * base.height / sh);
            }
            baseWidth = base.width;
            baseHeight = base.height;
        }
        if (!baseWidth || !baseHeight) return '';
        const factor = Math.min(1, 72 / baseWidth, 74 / baseHeight);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(baseWidth * factor));
        canvas.height = Math.max(1, Math.round(baseHeight * factor));
        const ctx = canvas.getContext('2d');
        if (capture.cornerRadius > 0) {
            roundedPath(ctx, 0, 0, canvas.width, canvas.height,
                capture.cornerRadius * colorScale * factor);
            ctx.clip();
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(base, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
    }

    function newCapture(rect, kind, points, options = {}) {
        const capture = {
            id: newId('capture'), kind: kind || 'rect',
            rect: { ...rect }, points: points || Core.rectPoints(rect),
            cornerRadius: options.cornerRadius || 0
        };
        if (options.clippedSides && options.clippedSides.length) {
            capture.clippedSides = [...options.clippedSides];
        }
        session.captures.push(capture);
        session.selectedCaptureId = capture.id;
        session.quadDraft = [];
        refreshRelations();
        capture.thumb = makeCaptureThumbnail(capture);
        return capture;
    }

    function resizeRect(startRect, name, dx, dy) {
        const wb = dragBounds();
        let left = startRect.x;
        let top = startRect.y;
        let right = startRect.x + startRect.width;
        let bottom = startRect.y + startRect.height;
        if (name.includes('w')) left += dx;
        if (name.includes('e')) right += dx;
        if (name.includes('n')) top += dy;
        if (name.includes('s')) bottom += dy;
        left = clamp(left, wb.left, wb.right);
        right = clamp(right, wb.left, wb.right);
        top = clamp(top, wb.top, wb.bottom);
        bottom = clamp(bottom, wb.top, wb.bottom);
        const minSize = 6;
        if (right - left < minSize) {
            if (name.includes('w')) left = right - minSize;
            else right = left + minSize;
        }
        if (bottom - top < minSize) {
            if (name.includes('n')) top = bottom - minSize;
            else bottom = top + minSize;
        }
        left = clamp(left, wb.left, wb.right);
        right = clamp(right, wb.left, wb.right);
        top = clamp(top, wb.top, wb.bottom);
        bottom = clamp(bottom, wb.top, wb.bottom);
        return { x: left, y: top, width: right - left, height: bottom - top };
    }

    // ---------------------------------------------------------------
    // Aspect snap: while an edge handle drags, the frame snapping to the
    // SOURCE IMAGE's own aspect ratio completes a device that the image
    // boundary had cropped — the guide marks where the cropped edge
    // "should" be, even outside the source image. Only the dragged edge
    // moves; the other three frame lines stay put.
    // ---------------------------------------------------------------
    const ASPECT_SNAP_TOLERANCE_PX = 10;

    function aspectSnapDeviceInfo(ratio) {
        const dims = (typeof deviceDimensions !== 'undefined') ? deviceDimensions : {};
        let best = null;
        for (const [key, value] of Object.entries(dims)) {
            if (!value || !value.width || !value.height || key === 'custom') continue;
            const deviceRatio = Math.min(value.width, value.height) /
                Math.max(value.width, value.height);
            const diff = Math.abs(deviceRatio - ratio);
            if (!best || diff < best.diff) {
                best = {
                    diff,
                    label: (typeof PLACEABLE_LABELS !== 'undefined' && PLACEABLE_LABELS[key]) ||
                        (typeof DEVICE_NAMES !== 'undefined' && DEVICE_NAMES[key]) || key
                };
            }
        }
        return best;
    }

    function applyAspectSnap(capture, handleName) {
        session.aspectSnap = null;
        // Corner handles move two axes at once — an aspect match has no
        // unique target there, so only the four edge handles snap.
        if (!['n', 's', 'e', 'w'].includes(handleName)) return;
        if (!(session.width > 0) || !(session.height > 0)) return;
        const rect = capture.rect;
        const wb = dragBounds();
        const tolerance = ASPECT_SNAP_TOLERANCE_PX / Math.max(session.displayScale, 0.0001);
        const currentEdge = { n: rect.y, s: rect.y + rect.height,
            w: rect.x, e: rect.x + rect.width }[handleName];
        // A horizontal (landscape) screen is the same device rotated 90°, so
        // its boundary uses the reciprocal of the source aspect. Try both
        // orientations and keep the closest edge that falls in the wider
        // resize workspace.
        const sourceAspect = session.width / session.height;
        const ratios = [sourceAspect];
        if (Math.abs(sourceAspect - 1) > 1e-6) ratios.push(1 / sourceAspect);
        let best = null;
        for (const ratio of ratios) {
            const candidate = Core.snapAspectEdge(rect, handleName, ratio, tolerance, wb);
            if (!candidate) continue;
            const distance = Math.abs(candidate.edge - currentEdge);
            if (!best || distance < best.distance) best = { ...candidate, distance };
        }
        if (!best) return;
        const snapped = best.rect;
        const edge = best.edge;
        capture.rect = snapped;
        // Label the device whose screen proportions the matched ratio
        // reconstructs; fall back to the plain ratio when nothing matches.
        const frameRatio = Math.min(snapped.width, snapped.height) /
            Math.max(snapped.width, snapped.height);
        const device = aspectSnapDeviceInfo(frameRatio);
        const label = device && device.diff <= 0.002 ? device.label
            : `${Math.round(session.width)} : ${Math.round(session.height)}`;
        session.aspectSnap = { handleName, rect: snapped, edge, label };
    }

    function onPointerDown(event) {
        if (!session.img || session.busy || event.button !== 0) return;
        session.aspectSnap = null;
        event.preventDefault();
        dom['decomposition-canvas'].focus();
        try { dom['decomposition-canvas'].setPointerCapture(event.pointerId); } catch (e) { /* noop */ }
        const point = eventPoint(event);

        if (session.tool === 'quad') {
            session.quadDraft.push(point);
            if (session.quadDraft.length === 4) {
                const points = Core.orderQuad(session.quadDraft);
                const rect = Core.boundsOfPoints(points);
                if (rect.width >= 6 && rect.height >= 6) {
                    newCapture(rect, 'quad', points);
                    setStatus(T('Capture marked. Use the handles to refine it, or drag the region to move it.'));
                }
                session.quadDraft = [];
                refreshAll();
            } else {
                updateChrome();
                redraw();
            }
            return;
        }

        if (session.tool === 'rect' || session.tool === 'text') {
            session.drag = {
                mode: session.tool === 'text' ? 'draw-text' : 'draw-rect',
                start: point, current: point
            };
            redraw();
            return;
        }

        const selected = session.captures.find(c => c.id === session.selectedCaptureId);
        if (selected) {
            const handle = findHandle(selected, point);
            if (handle) {
                session.drag = {
                    mode: 'resize',
                    captureId: selected.id,
                    handle,
                    start: point,
                    startRect: { ...selected.rect },
                    startPoints: selected.points.map(p => ({ ...p }))
                };
                return;
            }
        }
        const hit = findCaptureAt(point);
        if (hit) {
            session.selectedCaptureId = hit.id;
            session.drag = {
                mode: 'move', captureId: hit.id, start: point,
                startRect: { ...hit.rect },
                startPoints: hit.points.map(p => ({ ...p }))
            };
            renderCaptureList();
            redraw();
        } else {
            session.selectedCaptureId = null;
            renderCaptureList();
            redraw();
            updateChrome();
            const scroll = dom['decomposition-canvas-scroll'];
            session.drag = {
                mode: 'pan',
                startClientX: event.clientX,
                startClientY: event.clientY,
                startScrollLeft: scroll.scrollLeft,
                startScrollTop: scroll.scrollTop
            };
            scroll.classList.add('panning');
            document.body.classList.add('decomposition-panning');
        }
    }

    function onPointerMove(event) {
        if (!session.drag) return;
        event.preventDefault();
        const drag = session.drag;
        // Recomputed per move in the rect-resize branch below; cleared here
        // so pan/draw/move/quad drags never leave a stale guide behind
        session.aspectSnap = null;
        if (drag.mode === 'pan') {
            const scroll = dom['decomposition-canvas-scroll'];
            scroll.scrollLeft = drag.startScrollLeft - (event.clientX - drag.startClientX);
            scroll.scrollTop = drag.startScrollTop - (event.clientY - drag.startClientY);
            return;
        }
        const point = eventPoint(event, drag.mode === 'resize' ? dragBounds() : undefined);
        if (drag.mode === 'draw-rect' || drag.mode === 'draw-text') {
            drag.current = point;
            redraw();
            return;
        }
        const capture = session.captures.find(c => c.id === drag.captureId);
        if (!capture) { session.drag = null; return; }
        const dx = point.x - drag.start.x;
        const dy = point.y - drag.start.y;
        const wb = workBounds();

        if (drag.mode === 'move') {
            if (capture.kind === 'quad') {
                const bounds = Core.boundsOfPoints(drag.startPoints);
                const nx = clamp(dx, wb.left - bounds.x, wb.right - bounds.x - bounds.width);
                const ny = clamp(dy, wb.top - bounds.y, wb.bottom - bounds.y - bounds.height);
                capture.points = drag.startPoints.map(p => ({ x: p.x + nx, y: p.y + ny }));
                capture.rect = Core.boundsOfPoints(capture.points);
            } else {
                capture.rect = {
                    ...drag.startRect,
                    x: clamp(drag.startRect.x + dx, wb.left, wb.right - drag.startRect.width),
                    y: clamp(drag.startRect.y + dy, wb.top, wb.bottom - drag.startRect.height)
                };
                capture.points = Core.rectPoints(capture.rect);
            }
        } else if (capture.kind === 'quad' && drag.handle.type === 'vertex') {
            capture.points = drag.startPoints.map((p, i) =>
                i === drag.handle.index ? {
                    x: clamp(point.x, wb.left, wb.right),
                    y: clamp(point.y, wb.top, wb.bottom)
                } : p);
            capture.rect = Core.boundsOfPoints(capture.points);
        } else if (capture.kind === 'rect' && drag.handle.type === 'rect') {
            capture.rect = resizeRect(drag.startRect, drag.handle.name, dx, dy);
            applyAspectSnap(capture, drag.handle.name);
            capture.points = Core.rectPoints(capture.rect);
        }
        redraw();
    }

    function onPointerUp(event) {
        const drag = session.drag;
        if (!drag) return;
        session.drag = null;
        session.aspectSnap = null;
        try { dom['decomposition-canvas'].releasePointerCapture(event.pointerId); } catch (e) { /* noop */ }
        if (drag.mode === 'pan') {
            dom['decomposition-canvas-scroll'].classList.remove('panning');
            document.body.classList.remove('decomposition-panning');
            return;
        }
        if (drag.mode === 'draw-rect' || drag.mode === 'draw-text') {
            const point = eventPoint(event);
            const rect = Core.normalizeRect(drag.start, point);
            if (rect.width >= 6 && rect.height >= 6) {
                if (drag.mode === 'draw-rect') {
                    const capture = newCapture(rect, 'rect');
                    if (refitCaptureCornerRadius(capture)) {
                        capture.thumb = makeCaptureThumbnail(capture);
                    }
                    setStatus(T('Capture marked. Set a corner radius if the screen has rounded corners.'));
                    session.activePanel = 'captures';
                    refreshAll();
                } else {
                    addManualTextGroup(rect);
                }
            } else {
                redraw();
            }
        } else {
            const capture = session.captures.find(c => c.id === drag.captureId);
            if (capture) {
                // The automatic radius was measured for the detection-time
                // bounds. After the user moves a handle (e.g. correcting the
                // top edge), re-fit the rounding to the NEW bounds before
                // rebuilding the preview thumbnail.
                if (drag.mode === 'resize') refitCaptureCornerRadius(capture);
                capture.thumb = makeCaptureThumbnail(capture);
            }
            refreshRelations();
            renderCaptureList();
            if (session.activePanel === 'text') renderTextPanel();
            updateChrome();
            redraw();
        }
    }

    function deleteSelectedCapture() {
        if (!session.selectedCaptureId) return;
        session.captures = session.captures.filter(c => c.id !== session.selectedCaptureId);
        session.selectedCaptureId = null;
        refreshRelations();
        refreshAll();
    }

    // ---------------------------------------------------------------
    // Capture list
    // ---------------------------------------------------------------
    function renderCaptureList() {
        const list = dom['decomposition-capture-list'];
        list.innerHTML = '';
        if (!session.captures.length) {
            const empty = boxEl('div', 'decomposition-empty-card');
            empty.innerHTML = `<strong>${escapeHtml(T('No captures yet'))}</strong><span>${escapeHtml(T('No device screens were detected automatically.'))}</span>`;
            list.appendChild(empty);
            return;
        }
        session.captures.forEach((capture, index) => {
            const card = document.createElement('div');
            card.className = 'decomposition-capture-card' + (capture.id === session.selectedCaptureId ? ' selected' : '');
            card.dataset.captureId = capture.id;
            const maxRadius = Math.round(Math.min(capture.rect.width, capture.rect.height) / 2);
            card.innerHTML = `
                <div class="decomposition-capture-card-head">
                    ${capture.thumb ? `<img class="decomposition-capture-thumb" src="${capture.thumb}" alt="">` : ''}
                    <span class="decomposition-capture-number">${index + 1}</span>
                    <div>
                        <strong>${escapeHtml(T('Capture {n}', { n: index + 1 }))}</strong>
                        <small>${Math.round(capture.rect.width)} × ${Math.round(capture.rect.height)} px · ${capture.kind === 'quad' ? escapeHtml(T('four corners')) : escapeHtml(T('rectangular'))}${capture.clippedSides?.length ? ' · ' + escapeHtml(T('gray-padded')) : ''}</small>
                    </div>
                    <button type="button" class="decomposition-icon-btn" data-capture-delete="${capture.id}" title="${escapeHtml(T('Remove capture'))}" aria-label="${escapeHtml(T('Remove capture'))}">×</button>
                </div>
                <label class="decomposition-radius-row">
                    <span>${escapeHtml(T('Corner radius'))}</span>
                    <input type="range" min="0" max="${Math.max(1, maxRadius)}" step="1" value="${Math.min(maxRadius, Math.max(0, capture.cornerRadius))}" data-capture-radius="${capture.id}">
                    <input type="number" min="0" max="${Math.max(1, maxRadius)}" step="1" value="${Math.round(capture.cornerRadius)}" data-capture-radius-number="${capture.id}">
                    <span>px</span>
                </label>`;
            card.addEventListener('click', event => {
                if (event.target.closest('button, input')) return;
                session.selectedCaptureId = capture.id;
                session.selectedGroupId = null;
                session.selectedGroupIds.clear();
                renderCaptureList();
                updateChrome();
                redraw();
            });
            list.appendChild(card);
        });
    }

    function setCaptureRadius(id, value) {
        const capture = session.captures.find(c => c.id === id);
        if (!capture) return;
        const max = Math.min(capture.rect.width, capture.rect.height) / 2;
        capture.cornerRadius = clamp(Number.isFinite(value) ? value : 0, 0, Math.max(0, max));
        capture.cornerRadiusManual = true;
        redraw();
        clearTimeout(_captureThumbTimer);
        _captureThumbTimer = setTimeout(() => {
            if (!session.captures.includes(capture)) return;
            capture.thumb = makeCaptureThumbnail(capture);
            const thumb = dom['decomposition-capture-list'].querySelector(
                `[data-capture-id="${capture.id}"] .decomposition-capture-thumb`);
            if (thumb && capture.thumb) thumb.src = capture.thumb;
        }, 140);
    }

    function refitCaptureCornerRadius(capture) {
        if (!capture || capture.kind !== 'rect' || capture.cornerRadiusManual || !session.colorData) return false;
        const candidate = {
            bounds: capture.rect,
            aspect: capture.rect.width / Math.max(1, capture.rect.height)
        };
        const fallback = Core.suggestScreenCornerRadius(candidate, deviceDimensions);
        const measured = Core.measureScreenCornerRadius(
            candidate, session.colorData.imageData, session.colorData.scale, fallback);
        if (!Number.isFinite(measured) || Math.abs(measured - capture.cornerRadius) < 0.5) return false;
        capture.cornerRadius = measured;
        return true;
    }

    // ---------------------------------------------------------------
    // Apple Vision OCR → original-image text coordinates → filter/group
    // ---------------------------------------------------------------
    function ocrLanguages() {
        const projectLanguages = Array.isArray(state.projectLanguages) ? state.projectLanguages : [];
        const detected = Core.visionOcrLanguagesForLocales(projectLanguages);
        return detected.length ? detected : ['en-US', 'zh-Hans'];
    }

    function uprightPngDataUrl() {
        if (session.uprightPngCache) return session.uprightPngCache;
        const canvas = document.createElement('canvas');
        canvas.width = session.width;
        canvas.height = session.height;
        canvas.getContext('2d').drawImage(session.img, 0, 0);
        session.uprightPngCache = canvas.toDataURL('image/png');
        return session.uprightPngCache;
    }

    function screenAspectRatios() {
        const dims = (typeof deviceDimensions !== 'undefined')
            ? deviceDimensions : (window.DeerWorksEngine && window.DeerWorksEngine.DEVICE_REGISTRY) || {};
        const ratios = [];
        for (const [key, value] of Object.entries(dims)) {
            if (!value || !value.width || !value.height) continue;
            if (key === 'custom' || key.startsWith('web-')) continue;
            ratios.push(round(Math.min(value.width, value.height) /
                Math.max(value.width, value.height), 4));
        }
        return [...new Set(ratios)];
    }

    // Vision's accurate recogniser initialises its language models lazily.
    // A first real OCR call can spend tens of seconds in that one-time setup.
    // Start it at app launch so opening the workspace later avoids paying that
    // cost in front of the user. The dummy result is deliberately ignored.
    function prewarmVision() {
        if (_visionWarmupPromise) return _visionWarmupPromise;
        if (!window.__TAURI__ || !window.__TAURI__.core) return Promise.resolve(false);
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#111111';
        ctx.font = '600 42px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText('Vision ready', 18, 74);
        _visionWarmupPending = true;
        updateWarmupNotice();
        _visionWarmupPromise = window.__TAURI__.core.invoke('vision_recognize_text', {
            imageBase64: canvas.toDataURL('image/png'),
            languages: ocrLanguages()
        }).then(() => { _visionReady = true; return true; }).catch(() => false).finally(() => {
            _visionWarmupPending = false;
            updateWarmupNotice();
        });
        return _visionWarmupPromise;
    }

    function updateWarmupNotice() {
        const notice = dom['decomposition-warmup-notice'];
        if (!notice) return;
        const visible = dom['decomposition-modal'].classList.contains('visible');
        notice.hidden = !(visible && _visionWarmupPending);
    }

    async function startAutomaticAnalysis(generation) {
        if (!session.img || session.busy || session.ocrBusy) return;
        if (!window.__TAURI__ || !window.__TAURI__.core) return;
        session.busy = true;
        setStatus(T('Finding device screens in the whole image…'));
        updateChrome();
        try {
            const result = await window.__TAURI__.core.invoke('vision_detect_rectangles', {
                imageBase64: uprightPngDataUrl()
            });
            if (generation !== session.generation) return;
            const raw = result && Array.isArray(result.rectangles) ? result.rectangles : [];
            const candidates = raw
                .filter(candidate => candidate && Array.isArray(candidate.points) &&
                    candidate.points.length === 4)
                .map(candidate => ({
                    confidence: Number.isFinite(candidate.confidence) ? candidate.confidence : 0,
                    points: Core.visionPointsToImage(candidate.points,
                        session.width, session.height)
                }));
            let selected = Core.filterScreenCandidates(candidates, {
                imageWidth: session.width, imageHeight: session.height,
                aspectRatios: screenAspectRatios()
            });
            if (!selected.length && session.colorData) {
                const edgeCandidate = Core.detectScreenFromEdges(session.colorData.imageData,
                    session.colorData.scale, {
                        imageWidth: session.width, imageHeight: session.height,
                        aspectRatios: screenAspectRatios()
                    });
                if (edgeCandidate) selected = [edgeCandidate];
            }
            session.captures = [];
            session.selectedCaptureId = null;
            for (const candidate of selected) {
                const refined = session.colorData && !candidate.edgeDetected
                    ? Core.refineScreenCandidate(candidate, session.colorData.imageData,
                        session.colorData.scale)
                    : candidate;
                const screenCandidate = session.colorData
                    ? Core.extendClippedScreenCandidate(refined, session.colorData.imageData,
                        session.colorData.scale, {
                            imageWidth: session.width, imageHeight: session.height,
                            aspectRatios: screenAspectRatios()
                        })
                    : refined;
                const fallbackRadius = Core.suggestScreenCornerRadius(screenCandidate, deviceDimensions);
                // The pixel radius walk assumes an axis-aligned rectangle.
                // A truly rotated candidate stays a quad and keeps the
                // device-class radius estimate until the user adjusts it.
                const cornerRadius = session.colorData && screenCandidate.rectified
                    ? Core.measureScreenCornerRadius(screenCandidate, session.colorData.imageData,
                        session.colorData.scale, fallbackRadius)
                    : fallbackRadius;
                newCapture(screenCandidate.bounds,
                    screenCandidate.clipped || screenCandidate.rectified ? 'rect' : 'quad', screenCandidate.points, {
                    cornerRadius,
                    clippedSides: screenCandidate.clippedSides
                });
            }
            if (session.captures[0]) session.selectedCaptureId = session.captures[0].id;
            session.tool = session.captures.length ? 'select' : 'rect';
            session.activePanel = 'captures';
            session.busy = false;
            refreshRelations();
            refreshAll();
            if (!session.captures.length) {
                setStatus(T('No device screens were detected automatically.'), 'error');
                return;
            }
            const summary = await runOcr({ preservePanel: true });
            if (generation !== session.generation || !summary) return;
            setStatus(T('Extracted.'), 'success');
        } catch (error) {
            if (generation === session.generation) {
                session.busy = false;
                session.tool = 'rect';
                setStatus(`${T('Automatic screen detection failed')}: ${String(error && error.message || error)}`, 'error');
            }
        } finally {
            if (generation === session.generation) {
                session.busy = false;
                updateChrome();
            }
        }
    }

    async function runOcr(options = {}) {
        if (!session.img) {
            setStatus(T('Import an image before recognizing text.'), 'error');
            return;
        }
        if (session.ocrBusy || session.busy) return;
        if (!window.__TAURI__ || !window.__TAURI__.core) {
            setStatus(T('Apple Vision OCR is available in the macOS DeerWorks app.'), 'error');
            return;
        }
        if (!session.captures.length) {
            setStatus(T('Identify the device screens before recognizing text.'), 'error');
            return;
        }
        const generation = session.generation;
        const requestedLanguages = ocrLanguages();
        session.ocrBusy = true;
        setStatus(T('Recognizing text with Apple Vision…'));
        updateChrome();
        let result;
        try {
            if (_visionWarmupPromise) await _visionWarmupPromise;
            if (generation !== session.generation) return null;
            const dataUrl = uprightPngDataUrl();
            result = await window.__TAURI__.core.invoke('vision_recognize_text', {
                imageBase64: dataUrl,
                languages: requestedLanguages
            });
        } catch (error) {
            if (generation === session.generation) {
                session.ocrBusy = false;
                setStatus(`${T('Text recognition failed')}: ${String(error && error.message || error)}`, 'error');
                updateChrome();
            }
            return null;
        }
        if (generation !== session.generation) return null;
        _visionReady = true;
        session.ocrBusy = false;
        const incoming = Array.isArray(result && result.observations) ? result.observations : [];
        session.observations = incoming
            .filter(o => {
                if (!o || !o.rect || !String(o.text || '').trim()) return false;
                const text = String(o.text).trim();
                return Core.isOcrTextAllowedForLanguages(text, requestedLanguages) &&
                    Core.isOcrTextBoxPlausible(text,
                        o.rect.width * session.width, o.rect.height * session.height,
                        Array.isArray(o.candidates) ? o.candidates.length : 1);
            })
            .map(o => {
                const rect = Core.visionRectToImage(o.rect, session.width, session.height);
                return {
                    id: newId('ocr'), text: String(o.text).trim(),
                    confidence: Number.isFinite(o.confidence) ? o.confidence : 0,
                    rect, candidates: o.candidates || [], relation: 'outside', include: false
                };
            })
            .sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
        if (session.colorData) {
            const scale = session.colorData.scale;
            for (const obs of session.observations) {
                const sample = Core.sampleTextColor(session.colorData.imageData, [{
                    x: obs.rect.x * scale, y: obs.rect.y * scale,
                    width: obs.rect.width * scale, height: obs.rect.height * scale
                }]);
                obs.inkCoverage = Number.isFinite(sample.coverage) ? sample.coverage : 0;
            }
        }
        session.ocrMeta = {
            count: session.observations.length,
            languages: result && result.languages || requestedLanguages,
            engine: (result && result.engine) || 'Apple Vision',
            recognitionLevel: (result && result.recognitionLevel) || 'accurate'
        };
        refreshRelations();
        for (const obs of session.observations) obs.include = obs.relation !== 'inside';
        const outside = session.observations.filter(o => o.relation === 'outside').length;
        const inside = session.observations.filter(o => o.relation === 'inside').length;
        const ambiguous = session.observations.filter(o => o.relation === 'ambiguous').length;
        session.ocrSummary = {
            total: session.observations.length, outside, inside, ambiguous
        };
        regroupIncluded(false);
        if (!options.preservePanel) session.activePanel = 'text';
        setStatus(T('Found {outside} text lines outside captures. {inside} inside-capture lines were excluded.', {
            outside, inside
        }), 'success');
        refreshAll();
        return session.ocrSummary;
    }

    function sampleColorForRects(rects) {
        if (!session.colorData) return '#ffffff';
        const s = session.colorData.scale;
        const scaled = rects.map(rect => ({
            x: rect.x * s, y: rect.y * s,
            width: rect.width * s, height: rect.height * s
        }));
        try {
            return Core.sampleTextColor(session.colorData.imageData, scaled).hex || '#ffffff';
        } catch (error) {
            return '#ffffff';
        }
    }

    function fitGroupFontToWidth(group) {
        if (!group || !group.text || !session.fit) return;
        if (!_textMeasureContext) {
            _textMeasureContext = document.createElement('canvas').getContext('2d');
        }
        _textMeasureContext.font =
            `${group.fontWeight || '600'} ${group.fontSize}px ${group.fontFamily || DEFAULT_FONT}`;
        const maxLineWidth = Math.max(...String(group.text).split(/\r?\n/)
            .map(line => _textMeasureContext.measureText(line).width), 0);
        const availableWidth = group.rect.width * session.fit.scale;
        group.fontSize = Math.max(6, Core.fitFontSizeToWidth(
            group.fontSize, maxLineWidth, availableWidth));
    }

    function groupFromCore(coreGroup) {
        const rects = coreGroup.lines.map(line => line.rect);
        const group = {
            id: newId('group'),
            obsIds: coreGroup.lines.map(line => line.id),
            text: coreGroup.text,
            rect: { ...coreGroup.rect },
            alignment: coreGroup.alignment,
            fontSize: Math.max(6, round(coreGroup.fontSize * session.fit.scale, 1)),
            lineHeight: coreGroup.lineHeight,
            fontColor: sampleColorForRects(rects),
            fontFamily: DEFAULT_FONT,
            fontWeight: '600',
            confidence: coreGroup.confidence,
            dirty: false
        };
        // The height estimate can overshoot a wide CJK title: the rendered
        // line then escapes the OCR box (no spaces => no wrap opportunity).
        // Fit the initial size to the measured line width as a ceiling.
        fitGroupFontToWidth(group);
        return group;
    }

    function regroupIncluded(confirmDirty = true) {
        if (confirmDirty && session.groupsDirty &&
            !window.confirm(T('Re-grouping uses the OCR text again and discards manual text edits and manual text boxes. Continue?'))) {
            return false;
        }
        const observations = session.observations.filter(o =>
            o.include && o.relation !== 'inside' && o.text.trim());
        // Boundary text is edited in its own role section. Keep it in
        // separate blocks so a crossing line cannot be pulled into the
        // visual headline/subheadline grouping.
        const outside = observations.filter(o => o.relation === 'outside');
        const boundary = observations.filter(o => o.relation === 'ambiguous');
        const coreGroups = [
            ...Core.groupObservations(outside),
            ...Core.groupObservations(boundary)
        ].sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
        session.groups = coreGroups.map(groupFromCore);
        mergeSingletonRoleGroups();
        session.selectedGroupId = session.groups[0] ? session.groups[0].id : null;
        session.selectedGroupIds = new Set();
        session.groupsDirty = false;
        return true;
    }

    function addManualTextGroup(rect) {
        const g = {
            id: newId('group'), obsIds: [], text: '',
            rect: { ...rect },
            alignment: 'left',
            fontSize: Math.max(12, round(rect.height * session.fit.scale * 0.65, 1)),
            lineHeight: 1.05,
            fontColor: sampleColorForRects([rect]),
            fontFamily: DEFAULT_FONT, fontWeight: '600',
            confidence: 0, dirty: true, manual: true
        };
        session.groups.push(g);
        session.selectedGroupId = g.id;
        session.selectedGroupIds.clear();
        session.groupsDirty = true;
        session.activePanel = 'text';
        setStatus(T('Text box added. Type the missing text and adjust its size and colour.'));
        refreshAll();
        requestAnimationFrame(() => {
            const textarea = dom['decomposition-group-list'].querySelector(`[data-group-id="${g.id}"] textarea[data-group-text]`);
            if (textarea) textarea.focus();
        });
    }

    function selectGroup(id) {
        session.selectedGroupId = id;
        renderGroupList();
        redraw();
        updateChrome();
        const input = dom['decomposition-group-list'].querySelector(
            `[data-group-id="${id}"] textarea[data-group-text]`);
        if (input) {
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
        }
    }

    function splitGroup(id) {
        const group = session.groups.find(g => g.id === id);
        if (!group) return;
        const role = textRoleByGroup(group, textRoleState());
        if (role === 'headline' || role === 'subheadline') return;
        const obs = group.obsIds.map(oid => session.observations.find(o => o.id === oid)).filter(Boolean)
            .sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
        let replacements = [];
        if (obs.length > 1) {
            replacements = obs.map(o => ({
                ...group, id: newId('group'), obsIds: [o.id], text: o.text, rect: { ...o.rect },
                alignment: 'center', lineHeight: 1.05, confidence: o.confidence, dirty: true
            }));
        } else if (group.text.includes('\n')) {
            const lines = group.text.split('\n');
            replacements = lines.map((line, i) => ({
                ...group, id: newId('group'), obsIds: [],
                text: line,
                rect: {
                    x: group.rect.x,
                    y: group.rect.y + group.rect.height * i / lines.length,
                    width: group.rect.width,
                    height: group.rect.height / lines.length
                },
                alignment: 'left', dirty: true
            }));
        }
        if (!replacements.length) return;
        const index = session.groups.indexOf(group);
        session.groups.splice(index, 1, ...replacements);
        session.selectedGroupId = replacements[0].id;
        session.selectedGroupIds.clear();
        session.groupsDirty = true;
        renderTextPanel();
        updateChrome();
        redraw();
    }

    function removeGroup(id) {
        const group = session.groups.find(g => g.id === id);
        if (!group) return;
        for (const oid of group.obsIds) {
            const obs = session.observations.find(o => o.id === oid);
            if (obs) obs.include = false;
        }
        session.groups = session.groups.filter(g => g.id !== id);
        if (session.selectedGroupId === id) {
            session.selectedGroupId = session.groups[0] ? session.groups[0].id : null;
        }
        session.selectedGroupIds.delete(id);
        session.groupsDirty = true;
        renderTextPanel();
        updateChrome();
        redraw();
    }

    function removeRoleField(role) {
        const group = session.groups.find(candidate =>
            textRoleByGroup(candidate, textRoleState()) === role);
        if (group) removeGroup(group.id);
    }

    // ---------------------------------------------------------------
    // Text review panels
    // ---------------------------------------------------------------
    function textRoleState() {
        let maxHeight = 0;
        for (const obs of session.observations) {
            if (obs.relation === 'outside') maxHeight = Math.max(maxHeight, obs.rect.height);
        }
        const byObs = new Map();
        for (const obs of session.observations) {
            if (obs.relation === 'inside') byObs.set(obs.id, 'inside');
            else if (obs.relation === 'ambiguous') byObs.set(obs.id, 'boundary');
            else byObs.set(obs.id, Core.classifyTextHeightRole(obs.rect.height, maxHeight));
        }
        return byObs;
    }

    function textRoleByGroup(group, byObs) {
        const counts = new Map();
        let boundary = false, inside = false;
        for (const id of group.obsIds) {
            const role = byObs.get(id);
            if (!role) continue;
            if (role === 'boundary') boundary = true;
            if (role === 'inside') inside = true;
            counts.set(role, (counts.get(role) || 0) + 1);
        }
        if (inside) return 'inside';
        if (boundary) return 'boundary';
        let best = 'supporting', bestCount = 0;
        for (const role of TEXT_ROLE_ORDER) {
            const count = counts.get(role) || 0;
            if (count > bestCount) { best = role; bestCount = count; }
        }
        return best;
    }

    // Headline and subheadline are single canvas-level fields. Merge every
    // detected group of that role into one editable block with line breaks
    // instead of presenting several separate items.
    function mergeSingletonRoleGroups(byObs = textRoleState()) {
        for (const role of ['headline', 'subheadline']) {
            const matching = session.groups.filter(group =>
                textRoleByGroup(group, byObs) === role);
            if (matching.length < 2) continue;
            const sorted = [...matching].sort((a, b) =>
                (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
            const rects = sorted.map(group => group.rect);
            const left = Math.min(...rects.map(rect => rect.x));
            const top = Math.min(...rects.map(rect => rect.y));
            const right = Math.max(...rects.map(rect => rect.x + rect.width));
            const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
            const merged = {
                ...sorted[0],
                obsIds: [...new Set(sorted.flatMap(group => group.obsIds))],
                text: sorted.map(group => group.text.trim()).filter(Boolean).join('\n'),
                rect: { x: left, y: top, width: right - left, height: bottom - top },
                dirty: sorted.some(group => group.dirty)
            };
            const replaceAt = Math.min(...matching.map(group => session.groups.indexOf(group)));
            const selectedMerged = matching.some(group => group.id === session.selectedGroupId);
            session.groups = session.groups.filter(group => !matching.includes(group));
            session.groups.splice(replaceAt, 0, merged);
            if (selectedMerged) session.selectedGroupId = merged.id;
        }
    }

    function fontOptionsHtml(selected) {
        return FONT_OPTIONS.map(([label, value]) =>
            `<option value="${escapeHtml(value)}" ${value === selected ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('');
    }
    function weightOptionsHtml(selected) {
        return WEIGHT_OPTIONS.map(([value, label]) =>
            `<option value="${value}" ${String(value) === String(selected) ? 'selected' : ''}>${escapeHtml(T(label))}</option>`).join('');
    }
    function alignOptionsHtml(selected) {
        return [['left', 'Left'], ['center', 'Center'], ['right', 'Right']].map(([value, label]) =>
            `<option value="${value}" ${value === selected ? 'selected' : ''}>${escapeHtml(T(label))}</option>`).join('');
    }

    function renderGroupList() {
        const list = dom['decomposition-group-list'];
        list.innerHTML = '';
        const observationRoles = textRoleState();
        mergeSingletonRoleGroups(observationRoles);
        const byRole = new Map(TEXT_ROLE_ORDER.map(role => [role, []]));
        for (const group of session.groups) {
            const role = textRoleByGroup(group, observationRoles);
            byRole.get(role === 'boundary' ? 'supporting' : role).push(group);
        }
        const insideObservations = session.observations.filter(o => o.relation === 'inside');
        const roles = ['headline', 'subheadline'];
        if (byRole.get('supporting').length) roles.push('supporting');
        if (insideObservations.length) roles.push('inside');

        for (const role of roles) {
            const groups = byRole.get(role) || [];
            const collapsible = role === 'inside';
            const singleTitleField = role === 'headline' || role === 'subheadline';
            const container = document.createElement(collapsible ? 'details' : 'section');
            container.className = `decomposition-ocr-role-group decomposition-text-role role-${role}`;
            container.dataset.textRole = role;
            if (collapsible) container.open = !!(session.textSections && session.textSections[role]);
            const count = role === 'inside' ? insideObservations.length : groups.length;
            const heading = document.createElement(collapsible ? 'summary' : 'div');
            heading.className = collapsible
                ? 'decomposition-ocr-role-summary' : 'decomposition-ocr-role-heading';
            const roleLabel = T(TEXT_ROLE_LABEL[role]);
            const headingRight = singleTitleField
                ? (groups.length
                    ? `<button type="button" class="decomposition-icon-btn decomposition-role-close" data-role-close="${role}" title="${escapeHtml(T('Remove'))}" aria-label="${escapeHtml(`${T('Remove')} ${roleLabel}`)}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>`
                    : '')
                : `<span class="decomposition-ocr-role-count">${count}</span>`;
            heading.innerHTML = `<span class="decomposition-ocr-role-name">${escapeHtml(roleLabel)}</span>${headingRight}`;
            container.appendChild(heading);
            const body = document.createElement('div');
            body.className = 'decomposition-ocr-role-body';
            if (role === 'inside') {
                for (const obs of insideObservations) {
                    const row = document.createElement('div');
                    row.className = 'decomposition-inside-text-line';
                    const text = document.createElement('span');
                    text.className = 'decomposition-inside-text-value';
                    text.textContent = obs.text;
                    const copyStatus = document.createElement('span');
                    copyStatus.className = 'decomposition-inside-copied';
                    copyStatus.setAttribute('aria-live', 'polite');
                    const copy = document.createElement('button');
                    copy.type = 'button';
                    copy.className = 'decomposition-inside-copy';
                    copy.title = T('Copy');
                    copy.setAttribute('aria-label', `${T('Copy')} ${obs.text}`);
                    copy.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
                    copy.addEventListener('click', async event => {
                        event.stopPropagation();
                        try {
                            await navigator.clipboard.writeText(obs.text);
                            copy.classList.add('copied');
                            copy.title = T('Copied');
                            copy.setAttribute('aria-label', T('Copied'));
                            copyStatus.textContent = T('Copied');
                            copyStatus.classList.add('is-visible');
                            clearTimeout(copy._resetTimer);
                            copy._resetTimer = setTimeout(() => {
                                copy.classList.remove('copied');
                                copy.title = T('Copy');
                                copy.setAttribute('aria-label', `${T('Copy')} ${obs.text}`);
                                copyStatus.classList.remove('is-visible');
                                copyStatus.textContent = '';
                            }, 1000);
                        } catch (error) {
                            setStatus(T('Could not copy text.'), 'error');
                        }
                    });
                    row.append(text, copyStatus, copy);
                    body.appendChild(row);
                }
            } else if (!groups.length) {
                const empty = document.createElement('div');
                empty.className = 'decomposition-role-empty';
                empty.textContent = T('No text detected');
                body.appendChild(empty);
            } else {
                for (const group of groups) {
                    const selected = group.id === session.selectedGroupId;
                    const textPreview = (singleTitleField
                        ? group.text.trim()
                        : group.text.trim().replace(/\s+/g, ' ').slice(0, 64)) || T('Empty text block');
                    const card = document.createElement('div');
                    card.className = 'decomposition-group-card' + (selected ? ' is-selected is-editing' : '');
                    card.dataset.groupId = group.id;
                    card.innerHTML = selected ? `
                        <textarea data-group-text rows="2" spellcheck="false" placeholder="${escapeHtml(T('Enter editable text…'))}">${escapeHtml(group.text)}</textarea>
                        <div class="decomposition-group-style-panel">
                            <div class="decomposition-group-style-grid">
                                <label>${escapeHtml(T('Font'))}<select data-group-field="fontFamily">${fontOptionsHtml(group.fontFamily)}</select></label>
                                <label>${escapeHtml(T('Weight'))}<select data-group-field="fontWeight">${weightOptionsHtml(group.fontWeight)}</select></label>
                                <label>${escapeHtml(T('Size'))}<input type="number" min="1" max="1024" step="1" value="${escapeHtml(String(group.fontSize))}" data-group-field="fontSize"></label>
                                <label>${escapeHtml(T('Colour'))}<input type="color" value="${escapeHtml(group.fontColor || '#ffffff')}" data-group-field="fontColor"></label>
                                <label>${escapeHtml(T('Alignment'))}<select data-group-field="alignment">${alignOptionsHtml(group.alignment)}</select></label>
                                <label>${escapeHtml(T('Line height'))}<input type="number" min="0.5" max="3" step="0.05" value="${escapeHtml(String(group.lineHeight))}" data-group-field="lineHeight"></label>
                            </div>
                            <div class="decomposition-group-foot"${singleTitleField ? ' hidden' : ''}>
                                <span class="decomposition-group-actions">
                                    <button type="button" class="decomposition-button" data-group-action="split" ${group.obsIds.length > 1 || (group.text.includes('\n') && group.obsIds.length <= 1) ? '' : 'disabled'}>${escapeHtml(T('Split lines'))}</button>
                                    <button type="button" class="decomposition-button decomposition-button-danger" data-group-action="remove">${escapeHtml(T('Remove'))}</button>
                                </span>
                            </div>
                        </div>` : `
                        <div class="decomposition-group-head">
                            <button type="button" class="decomposition-group-select" data-group-select="${group.id}" aria-label="${escapeHtml(T('Edit text block'))}">
                                <span class="decomposition-group-preview${singleTitleField ? ' is-multiline' : ''}">${escapeHtml(textPreview)}</span>
                            </button>
                        </div>`;
                    body.appendChild(card);
                }
            }
            container.appendChild(body);
            list.appendChild(container);
        }
    }

    function renderTextPanel() {
        renderGroupList();
    }

    function setGroupField(group, field, rawValue) {
        if (!group) return;
        if (field === 'fontSize') {
            const value = Number(rawValue);
            if (!Number.isFinite(value) || value <= 0) return;
            group.fontSize = clamp(value, 1, 1024);
        } else if (field === 'lineHeight') {
            const value = Number(rawValue);
            if (!Number.isFinite(value) || value <= 0) return;
            group.lineHeight = clamp(value, 0.5, 3);
        } else if (field === 'fontColor') {
            if (!/^#[0-9a-fA-F]{6}$/.test(rawValue)) return;
            group.fontColor = rawValue;
        } else if (field === 'fontWeight') {
            group.fontWeight = String(rawValue);
        } else if (field === 'alignment') {
            group.alignment = ['left', 'center', 'right'].includes(rawValue) ? rawValue : 'left';
        } else if (field === 'fontFamily') {
            group.fontFamily = rawValue;
        }
        group.dirty = true;
        session.groupsDirty = true;
        redraw();
    }

    // ---------------------------------------------------------------
    // Hand-off: build ordinary editor state
    // ---------------------------------------------------------------
    function extractCaptureImage(capture) {
        const canvas = document.createElement('canvas');
        if (capture.kind === 'rect') {
            const w = Math.max(1, Math.round(capture.rect.width));
            const h = Math.max(1, Math.round(capture.rect.height));
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            if (capture.cornerRadius > 0) {
                roundedPath(ctx, 0, 0, w, h, capture.cornerRadius);
                ctx.clip();
            }
            // A screen clipped by the source image boundary is completed to
            // its expected aspect ratio. Any part outside the source image is
            // filled with the dark/light gray checkerboard in the captured
            // pixels.
            ctx.fillStyle = missingPixelCheckerPattern(ctx);
            ctx.fillRect(0, 0, w, h);
            const sx = Math.max(0, capture.rect.x);
            const sy = Math.max(0, capture.rect.y);
            const ex = Math.min(session.width, capture.rect.x + capture.rect.width);
            const ey = Math.min(session.height, capture.rect.y + capture.rect.height);
            if (ex > sx && ey > sy) {
                const kx = w / capture.rect.width;
                const ky = h / capture.rect.height;
                ctx.drawImage(session.img, sx, sy, ex - sx, ey - sy,
                    (sx - capture.rect.x) * kx, (sy - capture.rect.y) * ky,
                    (ex - sx) * kx, (ey - sy) * ky);
            }
            return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };
        }

        const points = Core.orderQuad(capture.points);
        const out = Core.quadrilateralOutputSize(points);
        const warped = Core.warpImageDataToQuad(getFullImageData(), points,
            out.width, out.height, MISSING_PIXEL_RGBA);
        checkerMissingWarpPixels(warped);
        const temp = document.createElement('canvas');
        temp.width = out.width;
        temp.height = out.height;
        temp.getContext('2d').putImageData(
            new ImageData(new Uint8ClampedArray(warped.data), out.width, out.height), 0, 0);
        canvas.width = out.width;
        canvas.height = out.height;
        const ctx = canvas.getContext('2d');
        if (capture.cornerRadius > 0) {
            roundedPath(ctx, 0, 0, out.width, out.height, capture.cornerRadius);
            ctx.clip();
        }
        ctx.drawImage(temp, 0, 0);
        return { dataUrl: canvas.toDataURL('image/png'), width: out.width, height: out.height };
    }

    function estimateBackgroundStyle(designRects) {
        const bg = JSON.parse(JSON.stringify(state.defaults.background ||
            { type: 'solid', solid: '#1a1a2e', noise: false }));
        if (!session.colorData) return bg;
        const { imageData, scale } = session.colorData;
        const w = imageData.width, h = imageData.height;
        const captures = session.captures.map(c => capturePoints(c).map(p => ({
            x: p.x * scale, y: p.y * scale
        })));
        const textRects = designRects
            .filter(g => g.text.trim())
            .map(g => ({
                x: g.rect.x * scale - 2, y: g.rect.y * scale - 2,
                width: g.rect.width * scale + 4, height: g.rect.height * scale + 4
            }));
        const samples = [];
        const step = Math.max(2, Math.floor(Math.min(w, h) / 56));
        for (let y = Math.floor(step / 2); y < h; y += step) {
            for (let x = Math.floor(step / 2); x < w; x += step) {
                if (captures.some(poly => Core.pointInPolygon(x, y, poly))) continue;
                if (textRects.some(r => x >= r.x && y >= r.y &&
                    x <= r.x + r.width && y <= r.y + r.height)) continue;
                const i = (y * w + x) * 4;
                const sx = x / scale, sy = y / scale;
                samples.push({
                    x: session.fit.offsetX + sx * session.fit.scale,
                    y: session.fit.offsetY + sy * session.fit.scale,
                    r: imageData.data[i], g: imageData.data[i + 1], b: imageData.data[i + 2]
                });
            }
        }
        if (!samples.length) {
            return Object.assign(bg, { type: 'solid', solid: '#1a1a2e' });
        }
        const fitted = Core.fitBackground(samples, session.targetDims.width, session.targetDims.height);
        if (fitted.type === 'gradient') {
            bg.type = 'gradient';
            bg.gradient = {
                angle: fitted.angle,
                stops: fitted.stops.map(stop => ({ ...stop }))
            };
            bg.solid = fitted.stops[0].color;
        } else {
            bg.type = 'solid';
            bg.solid = fitted.solid;
        }
        bg.image = null;
        bg.noise = false;
        return bg;
    }

    async function assembleDesign() {
        if (!session.img || session.busy) return;
        if (!session.captures.length) {
            setStatus(T('Mark at least one screen Capture before creating the design.'), 'error');
            return;
        }
        session.busy = true;
        updateChrome();
        setStatus(T('Building the editable design…'));
        try {
            const prepared = [];
            for (const capture of session.captures) {
                const extracted = extractCaptureImage(capture);
                const image = await loadImage(extracted.dataUrl);
                prepared.push({ ...extracted, image, sourceCapture: capture });
            }
            computeTarget();
            const dims = session.targetDims;
            const lang = state.currentLanguage || state.projectLanguages[0] || 'en-US';
            const orientation = session.width > session.height ? 'landscape' : 'portrait';
            const observationRoles = textRoleState();
            mergeSingletonRoleGroups(observationRoles);
            const textGroups = session.groups.filter(g => g.text.trim());
            const roleGroups = new Map(TEXT_ROLE_ORDER.map(role => [role, []]));
            for (const group of textGroups) {
                roleGroups.get(textRoleByGroup(group, observationRoles)).push(group);
            }
            for (const groups of roleGroups.values()) {
                groups.sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
            }
            const headlineGroups = roleGroups.get('headline');
            const subheadlineGroups = roleGroups.get('subheadline');
            const fit = session.fit;
            const shot = {
                image: prepared[0].image,
                name: (session.fileName || '').replace(/\.[^.]+$/, '') || T('Flattened design'),
                deviceType: state.outputDevice,
                orientation,
                devices: [],
                localizedImages: {},
                background: estimateBackgroundStyle(textGroups),
                screenshot: null,
                text: JSON.parse(JSON.stringify(state.defaults.text || {})),
                elements: [],
                popouts: [],
                overrides: {}
            };
            shot.text = normalizeTextSettings(shot.text);
            const headlineGroup = headlineGroups[0] || null;
            const subheadlineGroup = subheadlineGroups[0] || null;

            // Main Title and Subheadline are canvas-level text fields owned
            // by the right-hand Text tab, not Elements text blocks.
            shot.text.headlineEnabled = !!headlineGroup;
            shot.text.headlines = headlineGroup
                ? { [lang]: headlineGroups.map(group => group.text).join('\n') } : {};
            shot.text.headlineLanguages = headlineGroup ? [lang] : [];
            shot.text.currentHeadlineLang = lang;
            shot.text.subheadlineEnabled = !!subheadlineGroup;
            shot.text.subheadlines = subheadlineGroup
                ? { [lang]: subheadlineGroups.map(group => group.text).join('\n') } : {};
            shot.text.subheadlineLanguages = subheadlineGroup ? [lang] : [];
            shot.text.currentSubheadlineLang = lang;
            shot.text.currentLayoutLang = lang;
            shot.text.perLanguageLayout = false;

            if (headlineGroup) {
                shot.text.headlineFont = headlineGroup.fontFamily || shot.text.headlineFont;
                shot.text.headlineSize = headlineGroup.fontSize || shot.text.headlineSize;
                shot.text.headlineWeight = String(headlineGroup.fontWeight || '600');
                shot.text.headlineColor = headlineGroup.fontColor || shot.text.headlineColor;
                shot.text.headlineRotation = 0;
                shot.text.headlineItalic = false;
                shot.text.headlineUnderline = false;
                shot.text.headlineStrikethrough = false;
            }
            if (subheadlineGroup) {
                shot.text.subheadlineFont = subheadlineGroup.fontFamily || shot.text.subheadlineFont;
                shot.text.subheadlineSize = subheadlineGroup.fontSize || shot.text.subheadlineSize;
                shot.text.subheadlineWeight = String(subheadlineGroup.fontWeight || '600');
                shot.text.subheadlineColor = subheadlineGroup.fontColor || shot.text.subheadlineColor;
                shot.text.subheadlineOpacity = 100;
                shot.text.subheadlineRotation = 0;
                shot.text.subheadlineItalic = false;
                shot.text.subheadlineUnderline = false;
                shot.text.subheadlineStrikethrough = false;
            }

            const layoutGroup = headlineGroup || subheadlineGroup;
            if (layoutGroup) {
                const rect = sourceToDesign(layoutGroup.rect);
                // The legacy Text tab only anchors the pair at top or bottom;
                // without a headline, always draw the subheadline downward.
                const useBottom = !!headlineGroup && (rect.y + rect.height / 2) > dims.height / 2;
                shot.text.position = useBottom ? 'bottom' : 'top';
                shot.text.offsetY = round(clamp(useBottom
                    ? (1 - (rect.y + rect.height) / dims.height) * 100
                    : rect.y / dims.height * 100, 0, 100), 2);
                shot.text.lineHeight = Math.round(clamp(layoutGroup.lineHeight || 1.05, 0.8, 2.5) * 100);
                shot.text.languageSettings[lang] = {
                    ...(shot.text.languageSettings[lang] || {}),
                    headlineSize: shot.text.headlineSize,
                    subheadlineSize: shot.text.subheadlineSize,
                    position: shot.text.position,
                    offsetY: shot.text.offsetY,
                    lineHeight: shot.text.lineHeight,
                    headlineRotation: 0,
                    subheadlineRotation: 0
                };
            }

            const newCaptures = [];
            prepared.forEach((item, index) => {
                const capture = item.sourceCapture;
                const id = newCaptureId();
                newCaptures.push({
                    id, lang, src: item.dataUrl, name: `Screen ${index + 1}`,
                    image: item.image, width: item.width, height: item.height
                });
                const target = sourceToDesign(capture.rect);
                const placement = createPlacement(state.outputDevice);
                placement.deviceClass = 'none';
                placement.renderMode = 'plain';
                placement.autoResolved = false;
                placement.captures = { [lang]: id };
                placement.popouts = [];
                placement.screenshot = JSON.parse(JSON.stringify(state.defaults.screenshot || {}));
                Object.assign(placement.screenshot,
                    Core.placementSettingsForRect(target, dims, item.width, item.height,
                        capture.cornerRadius * fit.scale), {
                        rotation: 0, perspective: 0, use3D: false,
                        shadow: { ...(state.defaults.screenshot.shadow || {}), enabled: false },
                        frame: { ...(state.defaults.screenshot.frame || {}), enabled: false }
                    });
                shot.devices.push(placement);
            });
            shot.screenshot = shot.devices[0].screenshot;
            shot.localizedImages[lang] = {
                image: prepared[0].image, src: prepared[0].dataUrl,
                name: shot.devices[0].captures[lang] === newCaptures[0].id ? 'Screen 1' : 'Screen 1'
            };

            const elementGroups = textGroups.filter(group =>
                !['headline', 'subheadline'].includes(textRoleByGroup(group, observationRoles)));
            elementGroups.forEach(group => {
                const rect = sourceToDesign(group.rect);
                let anchorX = rect.x + rect.width / 2;
                const widthPx = Math.max(4, rect.width);
                if (group.alignment === 'left') anchorX = rect.x + widthPx / 2;
                else if (group.alignment === 'right') anchorX = rect.x + rect.width - widthPx / 2;
                const texts = {};
                (state.projectLanguages && state.projectLanguages.length
                    ? state.projectLanguages : [lang]).forEach(language => { texts[language] = ''; });
                texts[lang] = group.text;
                const element = {
                    id: crypto.randomUUID(),
                    type: 'text',
                    x: anchorX / dims.width * 100,
                    y: (rect.y + rect.height / 2) / dims.height * 100,
                    width: widthPx / dims.width * 100,
                    rotation: 0,
                    opacity: 100,
                    layer: 'above-text',
                    image: null,
                    src: null,
                    name: group.text.trim().replace(/\s+/g, ' ').slice(0, 40) || T('Text'),
                    text: group.text,
                    texts,
                    font: group.fontFamily || DEFAULT_FONT,
                    fontSize: group.fontSize || 24,
                    fontWeight: String(group.fontWeight || '600'),
                    fontColor: group.fontColor || '#ffffff',
                    italic: false,
                    frame: 'none',
                    frameColor: '#ffffff',
                    frameScale: 100,
                    textAlign: group.alignment || 'center',
                    lineHeight: group.lineHeight || 1.05
                };
                shot.elements.push(element);
            });

            state.captures.push(...newCaptures);
            state.screenshots.push(shot);
            state.selectedIndex = state.screenshots.length - 1;
            state.selectedIndex = Math.max(0, Math.min(state.selectedIndex, state.screenshots.length - 1));
            if (typeof selectedElementId !== 'undefined') selectedElementId = null;
            if (typeof selectedPlacementId !== 'undefined') selectedPlacementId = null;
            if (typeof selectedTextBlock !== 'undefined') selectedTextBlock = null;
            updateScreenshotList();
            requestAnimationFrame(() => {
                document.querySelector('#screenshot-list .screenshot-item.selected')
                    ?.scrollIntoView({ block: 'nearest' });
            });
            syncUIWithState();
            updateCanvas();
            if (typeof saveState === 'function') saveState();
            resetSession();
            closeModal(true);
        } catch (error) {
            console.error('Decomposition failed', error);
            setStatus(`${T('Could not create the design')}: ${error.message || error}`, 'error');
        } finally {
            session.busy = false;
            updateChrome();
        }
    }

    // ---------------------------------------------------------------
    // Workspace chrome and input wiring
    // ---------------------------------------------------------------
    function toolHelpText() {
        if (session.tool === 'select') return T('Drag a handle, an edge, or a selected region. Click a region to select it.');
        if (session.tool === 'rect') return T('Drag to mark a screen. Repeat for multiple screens, then refine with Select.');
        if (session.tool === 'quad') {
            return T('Click the four screen corners in order ({n}/4). Press Esc to cancel.', { n: session.quadDraft.length });
        }
        return T('Drag around promotion text that OCR missed. Type its content in the Text panel.');
    }

    function setTool(tool) {
        if (!['select', 'rect', 'quad', 'text'].includes(tool)) return;
        if (tool !== 'quad') session.quadDraft = [];
        session.drag = null;
        session.tool = tool;
        updateChrome();
        redraw();
        if (session.quadDraft.length) setStatus(toolHelpText());
    }

    function setActivePanel(panel) {
        session.activePanel = panel === 'text' ? 'text' : 'captures';
        updateChrome();
        if (session.activePanel === 'text') renderTextPanel();
        redraw();
    }

    function updateChrome() {
        const capturing = session.captures.length;
        const activeGroups = session.groups.filter(g => g.text.trim()).length;
        dom['decomposition-capture-count'].textContent = String(capturing);
        dom['decomposition-text-count'].textContent = String(activeGroups);
        dom['decomposition-tool-help'].textContent = toolHelpText();
        dom.toolButtons.forEach(button => {
            const active = button.dataset.decompositionTool === session.tool;
            button.classList.toggle('active', active);
            button.disabled = session.busy;
        });
        dom['decomposition-cancel-btn'].disabled = session.busy;
        dom['decomposition-close-btn'].disabled = session.busy;
        dom['decomposition-delete-btn'].disabled = !session.selectedCaptureId || session.busy;
        dom['decomposition-create-btn'].disabled = !session.img || !capturing || session.busy || session.ocrBusy;
        dom.sideTabs.forEach(tab => {
            const active = tab.dataset.decompositionPanel === session.activePanel;
            tab.classList.toggle('active', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        dom['decomposition-panel-captures'].hidden = session.activePanel !== 'captures';
        dom['decomposition-panel-text'].hidden = session.activePanel !== 'text';
        dom['decomposition-canvas'].dataset.tool = session.tool;
        dom['decomposition-zoom-out'].disabled = !session.img || session.zoom <= 0.25 || session.busy;
        dom['decomposition-zoom-in'].disabled = !session.img || session.zoom >= 8 || session.busy;
        dom['decomposition-zoom-fit'].disabled = !session.img || session.zoom === 1 || session.busy;
        dom['decomposition-zoom-level'].disabled = !session.img || session.busy;
    }

    function refreshAll() {
        updateChrome();
        renderCaptureList();
        renderTextPanel();
        redraw();
    }

    function removeCaptureById(id) {
        session.captures = session.captures.filter(c => c.id !== id);
        if (session.selectedCaptureId === id) session.selectedCaptureId = null;
        refreshRelations();
        refreshAll();
    }

    function setZoom(nextZoom, anchor = null) {
        if (!session.img) return;
        const scroll = dom['decomposition-canvas-scroll'];
        const canvas = dom['decomposition-canvas'];
        const before = canvas.getBoundingClientRect();
        const viewport = scroll.getBoundingClientRect();
        const anchorX = anchor && Number.isFinite(anchor.clientX)
            ? anchor.clientX : viewport.left + viewport.width / 2;
        const anchorY = anchor && Number.isFinite(anchor.clientY)
            ? anchor.clientY : viewport.top + viewport.height / 2;
        const fx = before.width ? (anchorX - before.left) / before.width : 0.5;
        const fy = before.height ? (anchorY - before.top) / before.height : 0.5;
        session.zoom = Math.min(8, Math.max(0.25, nextZoom));
        fitCanvasToPane();
        updateChrome();
        requestAnimationFrame(() => {
            if (session.zoom === 1) {
                centerCanvasScroll();
            } else {
                const after = canvas.getBoundingClientRect();
                scroll.scrollLeft += after.left + after.width * fx - anchorX;
                scroll.scrollTop += after.top + after.height * fy - anchorY;
            }
        });
    }

    function closeDecompositionZoomMenu() {
        if (dom['decomposition-zoom-menu']) dom['decomposition-zoom-menu'].classList.remove('open');
    }

    function openDecompositionZoomMenu() {
        const menu = dom['decomposition-zoom-menu'];
        if (!menu) return;
        menu.innerHTML = '';
        const isCurrent = zoom => Math.abs(session.zoom - zoom) < 0.005;
        for (const zoom of DECOMPOSITION_ZOOM_PRESETS) {
            const option = document.createElement('div');
            option.className = 'picker-option' + (isCurrent(zoom) ? ' selected' : '');
            option.innerHTML = `<span class="p-name"></span><span class="zoom-check">✓</span>`;
            option.querySelector('.p-name').textContent = `${Math.round(zoom * 100)}%`;
            option.querySelector('.zoom-check').style.visibility =
                isCurrent(zoom) ? 'visible' : 'hidden';
            option.addEventListener('click', event => {
                event.stopPropagation();
                closeDecompositionZoomMenu();
                setZoom(zoom);
            });
            menu.appendChild(option);
        }
        const fitOption = document.createElement('div');
        fitOption.className = 'picker-option';
        fitOption.innerHTML = `<span class="p-name"></span>`;
        fitOption.querySelector('.p-name').textContent = T('Fit Screen');
        fitOption.addEventListener('click', event => {
            event.stopPropagation();
            closeDecompositionZoomMenu();
            setZoom(1);
        });
        menu.appendChild(fitOption);

        menu.classList.add('open');
        const pill = dom['decomposition-zoom-pill'];
        const rect = pill.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 220 - 8)) + 'px';
        menu.style.bottom = (window.innerHeight - rect.top + 6) + 'px';
        menu.style.top = 'auto';
        menu.style.width = '220px';
    }

    function bindEvents() {
        dom['decomposition-open-btn'].addEventListener('click', () => { void openWithCurrentCanvas(); });
        dom['decomposition-load-file-btn'].addEventListener('click', () => dom['decomposition-file-input'].click());
        dom['decomposition-close-btn'].addEventListener('click', () => closeModal());
        dom['decomposition-cancel-btn'].addEventListener('click', () => closeModal());
        dom['decomposition-create-btn'].addEventListener('click', assembleDesign);
        dom['decomposition-delete-btn'].addEventListener('click', deleteSelectedCapture);
        dom['decomposition-empty'].addEventListener('click', () => dom['decomposition-file-input'].click());
        dom['decomposition-file-input'].addEventListener('change', event => {
            readSourceFile(event.target.files && event.target.files[0]);
        });
        dom['decomposition-zoom-out'].addEventListener('click', () => setZoom(session.zoom / 1.15));
        dom['decomposition-zoom-in'].addEventListener('click', () => setZoom(session.zoom * 1.15));
        dom['decomposition-zoom-fit'].addEventListener('click', () => setZoom(1));
        dom['decomposition-zoom-level'].addEventListener('click', event => {
            event.stopPropagation();
            if (dom['decomposition-zoom-menu'].classList.contains('open')) closeDecompositionZoomMenu();
            else openDecompositionZoomMenu();
        });
        document.addEventListener('click', event => {
            if (!dom['decomposition-zoom-menu'].classList.contains('open')) return;
            if (event.target.closest('#decomposition-zoom-menu, #decomposition-zoom-level')) return;
            closeDecompositionZoomMenu();
        });
        dom['decomposition-canvas-scroll'].addEventListener('wheel', event => {
            if (!session.img) return;
            event.preventDefault();
            if (event.ctrlKey || event.metaKey) {
                setZoom(session.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1),
                    { clientX: event.clientX, clientY: event.clientY });
                return;
            }
            const scroll = dom['decomposition-canvas-scroll'];
            const unit = event.deltaMode === 1 ? 16 : 1;
            scroll.scrollLeft += event.deltaX * unit;
            scroll.scrollTop += event.deltaY * unit;
        }, { passive: false });
        const canvasScroll = dom['decomposition-canvas-scroll'];
        canvasScroll.addEventListener('pointerdown', event => {
            if (event.button !== 0 || !session.img || session.busy) return;
            if (event.target.closest('#decomposition-canvas, .canvas-zoom-pill, .zoom-menu')) return;
            event.preventDefault();
            _backdropPan = {
                pointerId: event.pointerId,
                startClientX: event.clientX,
                startClientY: event.clientY,
                startScrollLeft: canvasScroll.scrollLeft,
                startScrollTop: canvasScroll.scrollTop
            };
            try { canvasScroll.setPointerCapture(event.pointerId); } catch (e) { /* noop */ }
            canvasScroll.classList.add('panning');
            document.body.classList.add('decomposition-panning');
        });
        canvasScroll.addEventListener('pointermove', event => {
            if (!_backdropPan || _backdropPan.pointerId !== event.pointerId) return;
            event.preventDefault();
            canvasScroll.scrollLeft =
                _backdropPan.startScrollLeft - (event.clientX - _backdropPan.startClientX);
            canvasScroll.scrollTop =
                _backdropPan.startScrollTop - (event.clientY - _backdropPan.startClientY);
        });
        const endBackdropPan = event => {
            if (!_backdropPan || _backdropPan.pointerId !== event.pointerId) return;
            _backdropPan = null;
            canvasScroll.classList.remove('panning');
            document.body.classList.remove('decomposition-panning');
            try { canvasScroll.releasePointerCapture(event.pointerId); } catch (e) { /* noop */ }
        };
        canvasScroll.addEventListener('pointerup', endBackdropPan);
        canvasScroll.addEventListener('pointercancel', endBackdropPan);
        window.addEventListener('keydown', event => {
            if (!dom['decomposition-modal'].classList.contains('visible')) return;
            if (!(event.metaKey || event.ctrlKey)) return;
            if (!['=', '+', '-', '0'].includes(event.key)) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            if (event.key === '0') setZoom(1);
            else if (event.key === '=' || event.key === '+') setZoom(session.zoom * 1.15);
            else setZoom(session.zoom / 1.15);
        }, true);
        dom.toolButtons.forEach(button => {
            button.addEventListener('click', () => setTool(button.dataset.decompositionTool));
        });
        dom.sideTabs.forEach(tab => {
            tab.addEventListener('click', () => setActivePanel(tab.dataset.decompositionPanel));
        });

        const canvas = dom['decomposition-canvas'];
        canvas.addEventListener('pointerdown', onPointerDown);
        canvas.addEventListener('pointermove', onPointerMove);
        canvas.addEventListener('pointerup', onPointerUp);
        canvas.addEventListener('pointercancel', () => {
            session.drag = null;
            session.aspectSnap = null;
            dom['decomposition-canvas-scroll'].classList.remove('panning');
            document.body.classList.remove('decomposition-panning');
            redraw();
        });

        dom['decomposition-capture-list'].addEventListener('input', event => {
            const target = event.target;
            if (target.matches('[data-capture-radius], [data-capture-radius-number]')) {
                const card = target.closest('[data-capture-id]');
                if (!card) return;
                const id = card.dataset.captureId;
                const range = card.querySelector('[data-capture-radius]');
                const number = card.querySelector('[data-capture-radius-number]');
                const value = Number(target.value);
                if (range) range.value = String(value);
                if (number) number.value = String(Math.round(value));
                setCaptureRadius(id, value);
            }
        });
        dom['decomposition-capture-list'].addEventListener('click', event => {
            const button = event.target.closest('[data-capture-delete]');
            if (button) removeCaptureById(button.dataset.captureDelete);
        });

        dom['decomposition-group-list'].addEventListener('click', event => {
            const roleClose = event.target.closest('[data-role-close]');
            if (roleClose) {
                removeRoleField(roleClose.dataset.roleClose);
                return;
            }
            const action = event.target.closest('[data-group-action]');
            if (action) {
                const card = action.closest('[data-group-id]');
                if (!card) return;
                if (action.dataset.groupAction === 'split') splitGroup(card.dataset.groupId);
                else if (action.dataset.groupAction === 'remove') removeGroup(card.dataset.groupId);
                return;
            }
            const select = event.target.closest('[data-group-select]');
            if (select) selectGroup(select.dataset.groupSelect);
        });
        dom['decomposition-group-list'].addEventListener('toggle', event => {
            const section = event.target.closest('details[data-text-role]');
            if (!section) return;
            if (!session.textSections) session.textSections = { ...TEXT_SECTION_DEFAULT_OPEN };
            session.textSections[section.dataset.textRole] = section.open;
        }, true);
        const applyGroupControl = (event, fromChange) => {
            const target = event.target;
            const card = target.closest('[data-group-id]');
            if (!card) return;
            const group = session.groups.find(g => g.id === card.dataset.groupId);
            if (!group) return;
            if (target.matches('[data-group-check]')) {
                if (target.checked) session.selectedGroupIds.add(group.id);
                else session.selectedGroupIds.delete(group.id);
                updateChrome();
                return;
            }
            const field = target.dataset.groupField;
            if (field) setGroupField(group, field, target.value);
            if (target.matches('[data-group-text]')) {
                group.text = target.value;
                group.dirty = true;
                session.groupsDirty = true;
                const preview = card.querySelector('.decomposition-group-preview');
                if (preview) preview.textContent =
                    group.text.trim().replace(/\s+/g, ' ').slice(0, 64) || T('Empty text block');
                updateChrome();
            }
        };
        dom['decomposition-group-list'].addEventListener('input', event => applyGroupControl(event, false));
        dom['decomposition-group-list'].addEventListener('change', event => applyGroupControl(event, true));

        document.addEventListener('keydown', event => {
            if (!dom['decomposition-modal'].classList.contains('visible')) return;
            if (event.key === 'Escape') {
                if (isTextInput(document.activeElement)) return;
                if (dom['decomposition-zoom-menu'].classList.contains('open')) {
                    closeDecompositionZoomMenu();
                    return;
                }
                if (session.quadDraft.length) {
                    session.quadDraft = [];
                    updateChrome();
                    redraw();
                    return;
                }
                closeModal();
                return;
            }
            if ((event.key === 'Delete' || event.key === 'Backspace') && !isTextInput(document.activeElement)) {
                if (session.selectedCaptureId) {
                    event.preventDefault();
                    deleteSelectedCapture();
                }
            }
        });

        if (window.ResizeObserver) {
            const observer = new ResizeObserver(() => {
                if (dom['decomposition-modal'].classList.contains('visible') && session.img) {
                    fitCanvasToPane();
                }
            });
            observer.observe(dom['decomposition-canvas-pane']);
        } else {
            window.addEventListener('resize', () => {
                if (dom['decomposition-modal'].classList.contains('visible')) fitCanvasToPane();
            });
        }
    }

    function initDebugLoadButton() {
        const button = dom['decomposition-load-file-btn'];
        if (!button) return;
        if (!window.__TAURI__ || !window.__TAURI__.core) {
            button.hidden = true;
            return;
        }
        window.__TAURI__.core.invoke('is_dev_build')
            .then(isDev => { button.hidden = !isDev; })
            .catch(() => { button.hidden = true; });
    }

    function init() {
        cacheDom();
        if (!dom['decomposition-modal']) return;
        bindEvents();
        void initDebugLoadButton();
        updateChrome();
        window.setTimeout(() => {
            if (window.__TAURI__ && window.__TAURI__.core) void prewarmVision();
        }, 2500);
    }

    // Readiness is false until the launch-time prewarm succeeds. Other
    // workspaces (Gallery language suggestions) check this before asking
    // Vision to OCR an image, so they never trigger a slow one-time model
    // setup in the middle of a click.
    window.DeerWorksVision = {
        isReady() { return _visionReady; },
        recognizeText(imageBase64, languages) {
            if (!window.__TAURI__ || !window.__TAURI__.core) {
                return Promise.reject(new Error(T('Apple Vision OCR is available in the macOS DeerWorks app.')));
            }
            return window.__TAURI__.core.invoke('vision_recognize_text', {
                imageBase64,
                languages: (Array.isArray(languages) && languages.length) ? languages : ocrLanguages()
            });
        }
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
