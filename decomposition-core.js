// Pure geometry / OCR grouping helpers for flattened-design decomposition.
// Kept free of DOM and Tauri dependencies so the same code runs in the
// editor and in node:test.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.DecompositionCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const round = (value, digits = 2) => {
        const k = 10 ** digits;
        return Math.round(value * k) / k;
    };

    function normalizeRect(a, b) {
        const x1 = Math.min(a.x, b.x);
        const y1 = Math.min(a.y, b.y);
        const x2 = Math.max(a.x, b.x);
        const y2 = Math.max(a.y, b.y);
        return { x: round(x1), y: round(y1), width: round(x2 - x1), height: round(y2 - y1) };
    }

    function rectPoints(rect) {
        return [
            { x: rect.x, y: rect.y },
            { x: rect.x + rect.width, y: rect.y },
            { x: rect.x + rect.width, y: rect.y + rect.height },
            { x: rect.x, y: rect.y + rect.height }
        ];
    }

    function boundsOfPoints(points) {
        const xs = points.map(p => p.x);
        const ys = points.map(p => p.y);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    }

    function orderQuad(points) {
        const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
        const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
        const ordered = [...points].sort((a, b) =>
            Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
        let start = 0;
        for (let i = 1; i < ordered.length; i++) {
            if (ordered[i].y + ordered[i].x < ordered[start].y + ordered[start].x) start = i;
        }
        return ordered.slice(start).concat(ordered.slice(0, start));
    }

    function polygonArea(points) {
        if (!points || points.length < 3) return 0;
        let area = 0;
        for (let i = 0; i < points.length; i++) {
            const a = points[i];
            const b = points[(i + 1) % points.length];
            area += a.x * b.y - b.x * a.y;
        }
        return Math.abs(area) / 2;
    }

    function pointInPolygon(x, y, points) {
        let inside = false;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const a = points[i];
            const b = points[j];
            if (((a.y > y) !== (b.y > y)) &&
                (x < (b.x - a.x) * (y - a.y) / ((b.y - a.y) || 1e-12) + a.x)) {
                inside = !inside;
            }
        }
        return inside;
    }

    function clipPolygonToRect(polygon, rect) {
        const edges = [
            { inside: p => p.x >= rect.x, intersect: (a, b) => {
                const t = (rect.x - a.x) / ((b.x - a.x) || 1e-12);
                return { x: rect.x, y: a.y + (b.y - a.y) * t };
            } },
            { inside: p => p.x <= rect.x + rect.width, intersect: (a, b) => {
                const t = (rect.x + rect.width - a.x) / ((b.x - a.x) || 1e-12);
                return { x: rect.x + rect.width, y: a.y + (b.y - a.y) * t };
            } },
            { inside: p => p.y >= rect.y, intersect: (a, b) => {
                const t = (rect.y - a.y) / ((b.y - a.y) || 1e-12);
                return { x: a.x + (b.x - a.x) * t, y: rect.y };
            } },
            { inside: p => p.y <= rect.y + rect.height, intersect: (a, b) => {
                const t = (rect.y + rect.height - a.y) / ((b.y - a.y) || 1e-12);
                return { x: a.x + (b.x - a.x) * t, y: rect.y + rect.height };
            } }
        ];
        let output = polygon;
        for (const edge of edges) {
            const input = output;
            output = [];
            if (!input || !input.length) break;
            for (let i = 0; i < input.length; i++) {
                const current = input[i];
                const previous = input[(i + input.length - 1) % input.length];
                const currentInside = edge.inside(current);
                const previousInside = edge.inside(previous);
                if (currentInside) {
                    if (!previousInside) output.push(edge.intersect(previous, current));
                    output.push(current);
                } else if (previousInside) {
                    output.push(edge.intersect(previous, current));
                }
            }
        }
        return output;
    }

    // 'inside' = completely covered by a Capture => excluded by default.
    // 'ambiguous' = partly covered => must be confirmed by the user.
    // 'outside' = no meaningful overlap => a promotion-text candidate.
    function classifyTextRect(rect, captures, toleranceRatio = 0.003) {
        const rectPoly = rectPoints(rect);
        const area = rect.width * rect.height;
        if (area <= 0) return 'outside';
        for (const capture of captures || []) {
            const poly = capture.points && capture.points.length === 4
                ? capture.points
                : rectPoints(capture.rect || capture);
            if (polygonArea(poly) <= 0) continue;
            if (rectPoly.every(p => pointInPolygon(p.x, p.y, poly))) return 'inside';
            const intersection = polygonArea(clipPolygonToRect(poly, rect));
            if (intersection / area > toleranceRatio) return 'ambiguous';
        }
        return 'outside';
    }

    function visionRectToImage(rect, width, height) {
        return {
            x: rect.x * width,
            y: (1 - rect.y - rect.height) * height,
            width: rect.width * width,
            height: rect.height * height
        };
    }

    function visionPointsToImage(points, width, height) {
        return (points || []).map(p => ({
            x: p.x * width,
            y: (1 - p.y) * height
        }));
    }

    function unionRect(rects) {
        if (!rects.length) return { x: 0, y: 0, width: 0, height: 0 };
        const x1 = Math.min(...rects.map(r => r.x));
        const y1 = Math.min(...rects.map(r => r.y));
        const x2 = Math.max(...rects.map(r => r.x + r.width));
        const y2 = Math.max(...rects.map(r => r.y + r.height));
        return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
    }

    function alignmentResiduals(lines) {
        if (!lines.length) return { left: 0, center: 0, right: 0 };
        const spread = values => Math.max(...values) - Math.min(...values);
        return {
            left: spread(lines.map(r => r.x)),
            center: spread(lines.map(r => r.x + r.width / 2)),
            right: spread(lines.map(r => r.x + r.width))
        };
    }

    function estimateAlignment(lines) {
        if (!lines.length) return 'left';
        if (lines.length === 1) return 'center';
        const residual = alignmentResiduals(lines);
        const min = Math.min(residual.left, residual.center, residual.right);
        // On an exact tie, centered headline typography is the least
        // surprising starting point and remains user-editable.
        if (Math.abs(residual.center - min) < 0.5) return 'center';
        if (Math.abs(residual.left - min) < 0.5) return 'left';
        return 'right';
    }

    function estimateFontSize(lines, fallback = 48) {
        if (!lines.length) return fallback;
        const heights = lines.map(l => l.height).sort((a, b) => a - b);
        const median = heights[Math.floor(heights.length / 2)];
        return round(clamp(median * 0.86, 6, 1024), 1);
    }

    function classifyTextHeightRole(height, maxHeight) {
        if (!(height > 0) || !(maxHeight > 0)) return 'supporting';
        const ratio = height / maxHeight;
        if (ratio >= 0.8) return 'headline';
        if (ratio >= 0.45) return 'subheadline';
        return 'supporting';
    }

    const OCR_KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9d]/;

    function isOcrTextAllowedForLanguages(text, languages) {
        const compact = String(text || '').replace(/\s+/g, '');
        // Only very short mixed-script scraps are icon misreads; leave longer
        // kana text alone rather than risk deleting an intentional phrase.
        if (compact.length > 4 || !OCR_KANA.test(compact)) return true;
        return (languages || []).some(tag => /^ja(?:-|$)/i.test(String(tag || '')));
    }

    const OCR_CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

    function isOcrTextBoxPlausible(text, boxWidth, boxHeight, candidateCount = 1) {
        const trimmed = String(text || '').trim();
        const compact = trimmed.replace(/\s+/g, '');
        if (!compact || compact.length > 4 || /\s/.test(trimmed) ||
            !OCR_CJK.test(compact) || candidateCount > 1 ||
            !(boxWidth > 0) || !(boxHeight > 0)) return true;
        // Icons (signal / Wi-Fi / charging) can look like a few CJK glyphs,
        // but their OCR box is much wider per glyph than a real text run.
        return boxWidth / (boxHeight * compact.length) <= 1.2;
    }

    function fitFontSizeToWidth(fontSize, textWidth, boxWidth) {
        if (!(fontSize > 0) || !(textWidth > 0) || !(boxWidth > 0)) return fontSize;
        if (textWidth <= boxWidth) return fontSize;
        // Round down so rounding itself can never push the line back out.
        return Math.floor(fontSize * boxWidth / textWidth * 10) / 10;
    }

    function estimateLineHeight(lines, fontSize) {
        if (lines.length < 2 || !fontSize) return 1.05;
        const sorted = [...lines].sort((a, b) => a.y - b.y);
        const gaps = [];
        for (let i = 1; i < sorted.length; i++) {
            const gap = (sorted[i].y + sorted[i].height / 2) - (sorted[i - 1].y + sorted[i - 1].height / 2);
            if (gap > 0) gaps.push(gap);
        }
        if (!gaps.length) return 1.05;
        gaps.sort((a, b) => a - b);
        const median = gaps[Math.floor(gaps.length / 2)];
        return round(clamp(median / fontSize, 0.75, 2.0), 2);
    }

    function overlapWidth(a, b) {
        return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    }

    function horizontalAffinity(rect, group) {
        const h = Math.max(rect.height, 1);
        const bounds = group.rect;
        const overlap = overlapWidth(rect, bounds) / Math.max(1, Math.min(rect.width, bounds.width));
        const leftDelta = Math.abs(rect.x - bounds.x) / h;
        const rightDelta = Math.abs(rect.x + rect.width - bounds.x - bounds.width) / h;
        const centerDelta = Math.abs(rect.x + rect.width / 2 - bounds.x - bounds.width / 2) / h;
        return Math.max(overlap, 1 / (1 + Math.min(leftDelta, rightDelta, centerDelta)));
    }

    // Groups OCR line observations into visually coherent text blocks.
    // It deliberately errs toward fewer merges; the review UI can merge or
    // split the result without changing the OCR source data.
    function groupObservations(observations) {
        const items = (observations || [])
            .filter(o => o && o.rect && Number.isFinite(o.rect.x) && o.rect.width > 0)
            .map(o => ({ ...o, rect: { ...o.rect } }))
            .sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
        const groups = [];
        for (const observation of items) {
            const rect = observation.rect;
            let best = null;
            let bestScore = Infinity;
            for (const group of groups) {
                // Compare against the line directly above, not the group's
                // average pitch. Lines with visibly different type sizes or
                // weights should stay separate editable text blocks.
                const previous = group.lines[group.lines.length - 1];
                const previousRect = previous.rect;
                const h = Math.max(rect.height, previousRect.height, 1);
                const gap = rect.y - (group.rect.y + group.rect.height);
                const heightRatio = Math.max(rect.height, previousRect.height) /
                    Math.min(rect.height, previousRect.height);
                if (heightRatio > 1.2) continue;
                if (Number.isFinite(observation.inkCoverage) &&
                    Number.isFinite(previous.inkCoverage) &&
                    observation.inkCoverage > 0.005 && previous.inkCoverage > 0.005) {
                    const inkRatio = Math.max(observation.inkCoverage, previous.inkCoverage) /
                        Math.min(observation.inkCoverage, previous.inkCoverage);
                    if (inkRatio > 1.35) continue;
                }
                if (gap < -h * 0.45 || gap > h * 1.35) continue;
                if (horizontalAffinity(rect, { rect: previousRect }) < 0.35) continue;
                const score = gap / h + (heightRatio - 1) * 2 + Math.abs(rect.x - previousRect.x) / (h * 8);
                if (score < bestScore) {
                    bestScore = score;
                    best = group;
                }
            }
            if (!best) {
                groups.push({ lines: [observation], rect: { ...rect } });
            } else {
                best.lines.push(observation);
                best.rect = unionRect(best.lines.map(l => l.rect));
            }
        }
        return groups
            .sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x))
            .map(group => {
                const lines = [...group.lines].sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x));
                const rects = lines.map(l => l.rect);
                const fontSize = estimateFontSize(rects);
                const alignment = estimateAlignment(rects);
                const lineHeight = estimateLineHeight(rects, fontSize);
                return {
                    lines,
                    rect: unionRect(rects),
                    text: lines.map(l => l.text).join('\n'),
                    alignment,
                    fontSize,
                    lineHeight,
                    confidence: reportConfidence(lines)
                };
            });
    }

    function reportConfidence(lines) {
        if (!lines.length) return 0;
        return round(lines.reduce((sum, l) => sum + (Number.isFinite(l.confidence) ? l.confidence : 0), 0) / lines.length, 3);
    }

    function mergeGroups(groups) {
        const all = gapsFlatten(groups);
        if (!all.length) return null;
        const rects = all.map(l => l.rect);
        const fontSize = estimateFontSize(rects);
        return {
            lines: all.sort((a, b) => (a.rect.y - b.rect.y) || (a.rect.x - b.rect.x)),
            rect: unionRect(rects),
            text: all.map(l => l.text).join('\n'),
            alignment: estimateAlignment(rects),
            fontSize,
            lineHeight: estimateLineHeight(rects, fontSize),
            confidence: reportConfidence(all)
        };
    }

    function gapsFlatten(groups) {
        return (groups || []).flatMap(g => g.lines || []);
    }

    function splitGroup(group) {
        return (group.lines || []).map(line => ({
            lines: [{ ...line, rect: { ...line.rect } }],
            rect: { ...line.rect },
            text: line.text,
            alignment: 'center',
            fontSize: estimateFontSize([line.rect]),
            lineHeight: 1.05,
            confidence: Number.isFinite(line.confidence) ? line.confidence : 0
        }));
    }

    function rgbaToHex(r, g, b) {
        return '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
    }

    function colorDistance(a, b) {
        return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
    }

    function sampleTextColor(imageData, rects) {
        const width = imageData && imageData.width;
        const height = imageData && imageData.height;
        if (!width || !height || !Array.isArray(rects) || !rects.length) {
            return { hex: '#ffffff', contrast: 0, coverage: 0 };
        }
        const pixels = [];
        const boundaryFlags = [];
        const seen = new Set();
        for (const rect of rects) {
            const x1 = clamp(Math.floor(rect.x), 0, width);
            const y1 = clamp(Math.floor(rect.y), 0, height);
            const x2 = clamp(Math.ceil(rect.x + rect.width), 0, width);
            const y2 = clamp(Math.ceil(rect.y + rect.height), 0, height);
            const step = Math.max(1, Math.floor(Math.sqrt(((x2 - x1) * (y2 - y1)) / 9000)));
            for (let y = y1; y < y2; y += step) {
                for (let x = x1; x < x2; x += step) {
                    const key = y * width + x;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    const i = key * 4;
                    const color = { r: imageData.data[i], g: imageData.data[i + 1], b: imageData.data[i + 2] };
                    pixels.push(color);
                    // The corners of a text block are much more likely to
                    // be background than the centre, especially after OCR
                    // provides a tight line bounding box.
                    const dx = Math.min(x - x1, x2 - 1 - x);
                    const dy = Math.min(y - y1, y2 - 1 - y);
                    boundaryFlags.push(
                        dx <= Math.max(1, (x2 - x1) * 0.05) && dy <= Math.max(1, (y2 - y1) * 0.2));
                }
            }
        }
        if (!pixels.length) return { hex: '#ffffff', contrast: 0, coverage: 0 };
        const mean = arr => arr.reduce((acc, p) => {
            acc.r += p.r; acc.g += p.g; acc.b += p.b; return acc;
        }, { r: 0, g: 0, b: 0 });
        const avg = arr => {
            const m = mean(arr);
            return { r: m.r / arr.length, g: m.g / arr.length, b: m.b / arr.length };
        };
        // Deterministic 3-cluster k-means, seeded with the darkest, brightest
        // and average sampled colours. Text is normally a minority cluster
        // that is visually far from the dominant background cluster.
        const sortedByLum = [...pixels].sort((a, b) => (a.r + a.g + a.b) - (b.r + b.g + b.b));
        const meanColor = avg(pixels);
        let centers = [sortedByLum[0], sortedByLum[sortedByLum.length - 1], meanColor].map(c => ({ ...c }));
        let assignments = new Array(pixels.length).fill(0);
        for (let iteration = 0; iteration < 5; iteration++) {
            let changed = false;
            for (let i = 0; i < pixels.length; i++) {
                let best = 0;
                let bestDist = Infinity;
                for (let c = 0; c < centers.length; c++) {
                    const d = (pixels[i].r - centers[c].r) ** 2 +
                        (pixels[i].g - centers[c].g) ** 2 +
                        (pixels[i].b - centers[c].b) ** 2;
                    if (d < bestDist) { bestDist = d; best = c; }
                }
                if (assignments[i] !== best) { assignments[i] = best; changed = true; }
            }
            for (let c = 0; c < centers.length; c++) {
                const members = pixels.filter((_, i) => assignments[i] === c);
                if (members.length) centers[c] = avg(members);
            }
            if (!changed) break;
        }
        const counts = centers.map((_, c) => assignments.filter(a => a === c).length);
        const bgIndex = counts.indexOf(Math.max(...counts));
        const boundaryCounts = centers.map((_, c) => assignments.filter((a, i) =>
            a === c && boundaryFlags[i]).length);
        let best = null;
        for (let c = 0; c < centers.length; c++) {
            if (c === bgIndex || counts[c] < Math.max(2, pixels.length * 0.006)) continue;
            const contrast = colorDistance(centers[c], centers[bgIndex]);
            if (contrast < 24) continue;
            const boundaryRatio = counts[c] ? boundaryCounts[c] / counts[c] : 1;
            const score = contrast * (1 - boundaryRatio * 0.55) * Math.min(1, counts[c] / (pixels.length * 0.08));
            if (!best || score > best.score) best = { c, score, contrast };
        }
        if (!best) {
            // Fallback: choose white or near-black by background luminance.
            const lum = centers[bgIndex].r * 0.299 + centers[bgIndex].g * 0.587 + centers[bgIndex].b * 0.114;
            return { hex: lum > 127 ? '#111111' : '#ffffff', contrast: 100, coverage: 0 };
        }
        const color = centers[best.c];
        return {
            hex: rgbaToHex(color.r, color.g, color.b),
            contrast: Math.round(best.contrast),
            coverage: round(counts[best.c] / pixels.length, 4)
        };
    }

    function computeCanvasFit(sourceWidth, sourceHeight, canvasWidth, canvasHeight) {
        const scale = Math.min(canvasWidth / sourceWidth, canvasHeight / sourceHeight);
        return {
            scale,
            offsetX: (canvasWidth - sourceWidth * scale) / 2,
            offsetY: (canvasHeight - sourceHeight * scale) / 2
        };
    }

    // Invert drawScreenshotToContext's plain (frameless) placement math.
    // target is in design-pixel coordinates. The image is contained inside
    // target so a rectified quad never gets stretched.
    function placementSettingsForRect(target, dims, imageWidth, imageHeight, cornerRadius = 0) {
        const aspect = imageHeight / imageWidth;
        let s = Math.min(target.width / dims.width, target.height / dims.height) * 100;
        let outW = dims.width * s / 100;
        let outH = aspect * outW;
        if (outH > dims.height * s / 100) {
            outH = dims.height * s / 100;
            outW = outH / aspect;
        }
        const left = target.x + (target.width - outW) / 2;
        const top = target.y + (target.height - outH) / 2;
        const x = ((left - (dims.width - outW) / 2) / ((dims.width + outW) / 2)) * 100;
        const y = ((top - (dims.height - outH) / 2) / ((dims.height + outH) / 2)) * 100;
        return {
            scale: s, x: round(x, 4), y: round(y, 4),
            cornerRadius: outW > 0 ? round(cornerRadius * 400 / outW, 4) : 0,
            output: { x: left, y: top, width: outW, height: outH }
        };
    }

    function quadrilateralOutputSize(points) {
        const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
        const top = dist(points[0], points[1]);
        const bottom = dist(points[3], points[2]);
        const left = dist(points[0], points[3]);
        const right = dist(points[1], points[2]);
        return {
            width: Math.max(1, Math.round(Math.max(top, bottom))),
            height: Math.max(1, Math.round(Math.max(left, right)))
        };
    }

    function edgeLength(a, b) {
        return Math.hypot(a.x - b.x, a.y - b.y);
    }

    // A screen can be cut by the image edge. Its visible, incomplete box no
    // longer matches a device ratio, so extend it back to the image's aspect
    // ratio and keep the visible edge anchored. Missing pixels are filled with
    // black by the extractor.
    function completeClippedScreen(bounds, width, height, tolerance) {
        const imageWH = width / height;
        const edgeTolerance = tolerance ?? Math.max(2, Math.min(width, height) * 0.02);
        const touches = {
            left: bounds.x <= edgeTolerance,
            right: bounds.x + bounds.width >= width - edgeTolerance,
            top: bounds.y <= edgeTolerance,
            bottom: bounds.y + bounds.height >= height - edgeTolerance
        };
        const sides = Object.keys(touches).filter(key => touches[key]);
        // One clipped side gives enough information. Two adjacent clipped
        // sides are under-determined without a known screen size.
        if (sides.length !== 1) return null;
        let rect = null;
        if (sides[0] === 'bottom' || sides[0] === 'top') {
            const fullHeight = bounds.width / imageWH;
            if (fullHeight <= bounds.height + 1) return null;
            rect = {
                x: bounds.x,
                y: sides[0] === 'bottom'
                    ? bounds.y
                    : bounds.y + bounds.height - fullHeight,
                width: bounds.width,
                height: fullHeight
            };
        } else {
            const fullWidth = bounds.height * imageWH;
            if (fullWidth <= bounds.width + 1) return null;
            rect = {
                x: sides[0] === 'right'
                    ? bounds.x
                    : bounds.x + bounds.width - fullWidth,
                y: bounds.y,
                width: fullWidth,
                height: bounds.height
            };
        }
        return {
            rect,
            points: rectPoints(rect),
            clippedSides: [sides[0]],
            clipped: true,
            area: rect.width * rect.height
        };
    }

    // Candidate rect after dragging one edge until it matches a width/height
    // ratio. Used by Decompose's cheap aspect guide (both the source ratio and
    // its reciprocal — the latter is a landscape device made from the same
    // portrait screenshot). Returns null when the current edge is not close
    // enough, would leave the drag workspace, or would collapse the rect.
    function snapAspectEdge(rect, handleName, ratio, tolerance, bounds = null) {
        if (!rect || !(ratio > 0) || !['n', 's', 'e', 'w'].includes(handleName)) return null;
        const x = rect.x, y = rect.y, width = rect.width, height = rect.height;
        let snapped, edge;
        if (handleName === 'n' || handleName === 's') {
            const targetHeight = width / ratio;
            edge = handleName === 'n' ? y + height - targetHeight : y + targetHeight;
            snapped = {
                x, width, height: targetHeight,
                y: handleName === 'n' ? edge : y
            };
        } else {
            const targetWidth = height * ratio;
            edge = handleName === 'w' ? x + width - targetWidth : x + targetWidth;
            snapped = {
                y, height, width: targetWidth,
                x: handleName === 'w' ? edge : x
            };
        }
        if (!Number.isFinite(edge) || Math.abs(edge - {
            n: y, s: y + height, w: x, e: x + width
        }[handleName]) > tolerance) return null;
        if (snapped.width < 6 || snapped.height < 6) return null;
        if (bounds) {
            if (handleName === 'n' || handleName === 's') {
                if (edge < bounds.top || edge > bounds.bottom) return null;
            } else if (edge < bounds.left || edge > bounds.right) return null;
        }
        return { rect: snapped, edge };
    }

    // Select likely device screens from Vision's broad rectangle candidates.
    // The registry ratios are passed in so device categories stay owned by
    // DeerWorks rather than becoming hard-coded aspect-sniffing rules here.
    // Vision sometimes splits a screen into its top video area and a bottom
    // comments sheet instead of returning one closed screen rectangle. Two
    // large, nearly equal-width quads stacked directly on top of each other
    // are one screen: merge their outer corners before applying the usual
    // screen-aspect filter. Separate devices in a poster have a real gap and
    // usually a different alignment, so they stay separate.
    function mergeStackedScreenHalves(candidates, options = {}) {
        const W = options.imageWidth, H = options.imageHeight;
        if (!(W > 0) || !(H > 0)) return candidates;
        const valid = [];
        for (let index = 0; index < (candidates || []).length; index++) {
            const candidate = candidates[index];
            if (!candidate || !Array.isArray(candidate.points) || candidate.points.length !== 4) continue;
            if ((candidate.confidence ?? 1) < (options.minConfidence ?? 0.25)) continue;
            const points = candidate.points.map(p => ({ x: p.x, y: p.y }));
            const area = polygonArea(points);
            if (!(area > 0)) continue;
            const bounds = boundsOfPoints(points);
            valid.push({ candidate, index, points, area, bounds });
        }
        const tolerance = Math.min(options.tolerance ?? 0.08, 0.04);
        let best = null;
        for (let i = 0; i < valid.length; i++) {
            for (let j = i + 1; j < valid.length; j++) {
                let upper = valid[i], lower = valid[j];
                if (upper.bounds.y > lower.bounds.y) [upper, lower] = [lower, upper];
                const ub = upper.bounds, lb = lower.bounds;
                const avgWidth = (ub.width + lb.width) / 2;
                const avgHeight = (ub.height + lb.height) / 2;
                if (!(avgWidth > 20) || !(avgHeight > 20)) continue;
                if (Math.min(upper.area, lower.area) / (W * H) <
                    (options.mergeMinPartAreaFraction ?? 0.08)) continue;
                const overlapX = Math.min(ub.x + ub.width, lb.x + lb.width) -
                    Math.max(ub.x, lb.x);
                if (overlapX < Math.min(ub.width, lb.width) * 0.85) continue;
                if (Math.abs(ub.width - lb.width) / avgWidth > 0.08) continue;
                if (Math.abs((ub.x + ub.width / 2) - (lb.x + lb.width / 2)) >
                    avgWidth * 0.05) continue;
                const gap = lb.y - (ub.y + ub.height);
                if (gap > avgHeight * 0.05 || gap < -avgHeight * 0.35) continue;
                const top = orderQuad(upper.points), bottom = orderQuad(lower.points);
                if (top.length !== 4 || bottom.length !== 4) continue;
                // Outer corners only: top edge from the upper half, bottom
                // edge from the lower half. The shared seam is not a border.
                const points = [top[0], top[1], bottom[2], bottom[3]];
                const area = polygonArea(points);
                if (!(area > Math.max(upper.area, lower.area) * 1.5)) continue;
                const areaFraction = area / (W * H);
                if (areaFraction < (options.minAreaFraction ?? 0.12) ||
                    areaFraction > (options.maxAreaFraction ?? 0.92)) continue;
                const averageWidth = (edgeLength(points[0], points[1]) + edgeLength(points[3], points[2])) / 2;
                const averageHeight = (edgeLength(points[0], points[3]) + edgeLength(points[1], points[2])) / 2;
                const aspect = Math.min(averageWidth, averageHeight) /
                    Math.max(averageWidth, averageHeight);
                let ratioDifference = null;
                for (const ratio of options.aspectRatios || []) {
                    if (!(ratio > 0)) continue;
                    const difference = Math.abs(aspect - ratio) / ratio;
                    if (ratioDifference === null || difference < ratioDifference) ratioDifference = difference;
                }
                if (ratioDifference === null || ratioDifference > tolerance) continue;
                if (!best || ratioDifference < best.ratioDifference) {
                    best = {
                        ratioDifference, points,
                        from: [upper.index, lower.index],
                        confidence: Math.max(upper.candidate.confidence ?? 0,
                            lower.candidate.confidence ?? 0)
                    };
                }
            }
        }
        if (!best) return candidates;
        const merged = {
            confidence: best.confidence, points: best.points, mergedFrom: best.from
        };
        const out = candidates.slice();
        for (const index of best.from) out[index] = null;
        out.push(merged);
        return out;
    }

    function filterScreenCandidates(candidates, options) {
        const W = options.imageWidth;
        const H = options.imageHeight;
        const ratios = options.aspectRatios || [];
        const tolerance = options.tolerance ?? 0.08;
        candidates = mergeStackedScreenHalves(candidates, options);
        // Device screens in a flattened marketing image are a major region,
        // not decorative cards/chips. Five 6–9% photo cards in a poster must
        // not become Captures when the real phone screen is large.
        const minAreaFraction = options.minAreaFraction ?? 0.12;
        // A tightly-cropped source can make the real screen cover well over
        // 80% of the image (with only a narrow poster margin around it).
        const maxAreaFraction = options.maxAreaFraction ?? 0.92;
        const minConfidence = options.minConfidence ?? 0.25;
        const plausible = [];
        for (let index = 0; index < (candidates || []).length; index++) {
            const candidate = candidates[index];
            if (!candidate || !Array.isArray(candidate.points) || candidate.points.length !== 4) continue;
            if ((candidate.confidence ?? 0) < minConfidence) continue;
            const points = candidate.points.map(p => ({ x: p.x, y: p.y }));
            const area = polygonArea(points);
            const areaFraction = area / (W * H);
            const bounds = boundsOfPoints(points);
            // Vision occasionally returns a wildly skewed quadrilateral
            // (for b.png one top corner is 87 px above the image). A real
            // phone screen may be tilted as a whole, though: the blood
            // pressure poster is rotated ~3°. Validate that the top and side
            // edges form a rotated rectangle rather than an arbitrary
            // trapezoid. The bottom edge is allowed to be occluded
            // (stickers/buttons); the colour-profile pass later recovers it.
            const ordered = orderQuad(points);
            if (ordered.length === 4) {
                const topAngle = Math.atan2(ordered[1].y - ordered[0].y, ordered[1].x - ordered[0].x);
                const leftAngle = Math.atan2(ordered[3].y - ordered[0].y, ordered[3].x - ordered[0].x);
                const rightAngle = Math.atan2(ordered[2].y - ordered[1].y, ordered[2].x - ordered[1].x);
                const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
                const maxTilt = (options.maxTiltDegrees ?? 30) * Math.PI / 180;
                const shapeTolerance = (options.shapeToleranceDegrees ?? 8) * Math.PI / 180;
                const perpendicularError = Math.abs(wrap(leftAngle - topAngle - Math.PI / 2));
                const sideParallelError = Math.abs(wrap(rightAngle - leftAngle));
                if (Math.abs(wrap(topAngle)) > maxTilt ||
                    perpendicularError > shapeTolerance ||
                    sideParallelError > shapeTolerance) continue;
            }
            const averageWidth = (edgeLength(points[0], points[1]) + edgeLength(points[3], points[2])) / 2;
            const averageHeight = (edgeLength(points[0], points[3]) + edgeLength(points[1], points[2])) / 2;
            const aspect = Math.min(averageWidth, averageHeight) / Math.max(averageWidth, averageHeight);
            let ratioDifference = null;
            for (const ratio of ratios) {
                if (!(ratio > 0)) continue;
                const difference = Math.abs(aspect - ratio) / ratio;
                if (ratioDifference === null || difference < ratioDifference) ratioDifference = difference;
            }
            if (ratioDifference !== null && ratioDifference <= tolerance &&
                areaFraction >= minAreaFraction && areaFraction <= maxAreaFraction) {
                plausible.push({
                    ...candidate, sourceIndex: index, points, area, areaFraction,
                    aspect, ratioDifference, bounds, clipped: false,
                    center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
                });
                continue;
            }
            if (options.completeClipped === false) continue;
            const completion = completeClippedScreen(bounds, W, H, options.boundaryTolerance);
            if (!completion) continue;
            const completedFraction = completion.area / (W * H);
            const visibleRatio = area / completion.area;
            const imageAspect = Math.min(W, H) / Math.max(W, H);
            if (completedFraction < minAreaFraction || completedFraction > maxAreaFraction ||
                visibleRatio < 0.25) continue;
            let imageAspectDifference = null;
            for (const ratio of ratios) {
                if (!(ratio > 0)) continue;
                const difference = Math.abs(imageAspect - ratio) / ratio;
                if (imageAspectDifference === null || difference < imageAspectDifference) {
                    imageAspectDifference = difference;
                }
            }
            if (imageAspectDifference === null || imageAspectDifference > tolerance) continue;
            const completedBounds = completion.rect;
            plausible.push({
                ...candidate, sourceIndex: index, points: completion.points,
                bounds: completedBounds,
                area: completion.area, areaFraction: completedFraction,
                visibleArea: area, visibleAreaFraction: areaFraction,
                aspect: imageAspect, ratioDifference: imageAspectDifference,
                clipped: true, clippedSides: completion.clippedSides,
                center: {
                    x: completedBounds.x + completedBounds.width / 2,
                    y: completedBounds.y + completedBounds.height / 2
                }
            });
        }

        const containedIn = (inner, outer) =>
            inner.points.every(point => pointInPolygon(point.x, point.y, outer.points));
        // When the poster itself has a known screen-like aspect ratio, that is
        // a strong hint for its screen boundary. An inner content panel may
        // happen to look like an Android/iPad screen (for example a teal
        // section that ends above the yellow footer), so do not let such a
        // panel replace a larger candidate that has the poster's own ratio.
        // Pools that match other ratios remain eligible when they are separate
        // screens elsewhere in a multi-device poster.
        let candidatePool = plausible;
        const imageAspect = Math.min(W, H) / Math.max(W, H);
        const imageAspectIsKnown = ratios.some(ratio =>
            ratio > 0 && Math.abs(imageAspect - ratio) / ratio <= tolerance);
        let preferred = [];
        if (imageAspectIsKnown) {
            // Keep this strict: a broad 3% band can make a device frame with
            // the same rough ratio win over the actual inner screen.
            const imageAspectTolerance = options.imageAspectTolerance ?? 0.02;
            preferred = plausible.filter(candidate =>
                Math.abs(candidate.aspect - imageAspect) / imageAspect <= imageAspectTolerance);
        }
        if (!preferred.length) {
            // If the poster is a crop around the screen its own aspect may
            // include margins. In that case a candidate very close to a
            // registered device ratio is the next-best boundary hint.
            const strongAspectTolerance = options.strongAspectTolerance ?? 0.02;
            preferred = plausible.filter(candidate =>
                candidate.ratioDifference <= strongAspectTolerance);
        }
        if (preferred.length) {
            candidatePool = plausible.filter(candidate =>
                preferred.includes(candidate) ||
                !preferred.some(match =>
                    match.area > candidate.area * 1.02 && containedIn(candidate, match)));
        }

        const dropped = new Set();

        // A device frame is a larger plausible rectangle whose visible screen
        // occupies most of it. Keep the inner screen, drop the outer shell.
        for (let i = 0; i < candidatePool.length; i++) {
            for (let j = 0; j < candidatePool.length; j++) {
                if (i === j) continue;
                const outer = candidatePool[i], inner = candidatePool[j];
                if (outer.area <= inner.area * 1.02) continue;
                if (inner.area / outer.area >= 0.42 && containedIn(inner, outer)) {
                    dropped.add(i);
                }
            }
        }
        let survivors = candidatePool.filter((_, i) => !dropped.has(i));

        // Small cards and buttons inside a selected screen are not separate
        // screens. They should not turn one device into several Captures.
        const internal = new Set();
        for (let i = 0; i < survivors.length; i++) {
            for (let j = 0; j < survivors.length; j++) {
                if (i === j) continue;
                const outer = survivors[i], inner = survivors[j];
                if (outer.area > inner.area * 2.4 &&
                    inner.area / outer.area < 0.42 && containedIn(inner, outer)) {
                    internal.add(j);
                }
            }
        }
        survivors = survivors.filter((_, i) => !internal.has(i));

        // Vision often returns near-identical boxes for one screen. Merge
        // them by bounding-box IoU, preferring the higher-confidence one.
        survivors.sort((a, b) => (b.confidence - a.confidence) || (b.area - a.area));
        const kept = [];
        for (const candidate of survivors) {
            const overlaps = kept.some(other => {
                const x1 = Math.max(candidate.bounds.x, other.bounds.x);
                const y1 = Math.max(candidate.bounds.y, other.bounds.y);
                const x2 = Math.min(candidate.bounds.x + candidate.bounds.width,
                    other.bounds.x + other.bounds.width);
                const y2 = Math.min(candidate.bounds.y + candidate.bounds.height,
                    other.bounds.y + other.bounds.height);
                const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
                // Keep the IoU components consistent: both bounds areas here,
                // because `intersection` is a bounding-box intersection. A
                // skewed polygon's smaller polygon-area would otherwise make
                // an overlapping valid screen look like a duplicate.
                const candidateBoundsArea = candidate.bounds.width * candidate.bounds.height;
                const otherBoundsArea = other.bounds.width * other.bounds.height;
                const union = candidateBoundsArea + otherBoundsArea - intersection;
                return union > 0 && intersection / union > 0.82;
            });
            if (!overlaps) kept.push(candidate);
        }
        return kept
            .sort((a, b) => (a.bounds.y - b.bounds.y) || (a.bounds.x - b.bounds.x))
            .slice(0, options.maxCount || 8);
    }

    // Vision will not return a rectangle cut by the image boundary (it is not
    // a closed quadrilateral). It can instead return a large panel inside the
    // screen (for example a bottom sheet). When that candidate's full width
    // continues above or below it (still in contrast with the side
    // background) up to the image edge, recover the visible screen boundary
    // and let completeClippedScreen() finish it using the image's own aspect
    // ratio.
    function extendClippedScreenCandidate(candidate, imageData, scale, options = {}) {
        if (!candidate || !candidate.bounds || candidate.clipped || !imageData ||
            !imageData.data || !(scale > 0)) return candidate;
        const b = candidate.bounds;
        const fullW = options.imageWidth ?? imageData.width / scale;
        const fullH = options.imageHeight ?? imageData.height / scale;
        const ratios = options.aspectRatios || [];
        const tolerance = options.tolerance ?? 0.08;
        const imageAspect = Math.min(fullW, fullH) / Math.max(fullW, fullH);
        let imageAspectDifference = null;
        for (const ratio of ratios) {
            if (!(ratio > 0)) continue;
            const difference = Math.abs(imageAspect - ratio) / ratio;
            if (imageAspectDifference === null || difference < imageAspectDifference) {
                imageAspectDifference = difference;
            }
        }
        if (imageAspectDifference === null || imageAspectDifference > tolerance) return candidate;

        const W = imageData.width, H = imageData.height;
        const leftPx = clamp(Math.round(b.x * scale), 0, W - 1);
        const rightPx = clamp(Math.round((b.x + b.width) * scale), leftPx + 1, W);
        const topPx = clamp(Math.round(b.y * scale), 0, H);
        const bottomPx = clamp(Math.round((b.y + b.height) * scale), 0, H);
        if (leftPx < 3 || W - rightPx < 3 || rightPx - leftPx < 12) return candidate;

        const data = imageData.data;
        const median = list => {
            list.sort((a, b2) => a - b2);
            return list[list.length >> 1];
        };
        const colorAtBand = (y, x0, x1) => {
            const rs = [], gs = [], bs = [];
            const step = Math.max(1, Math.floor((x1 - x0) / 40));
            for (let x = x0; x < x1; x += step) {
                const i = (y * W + x) * 4;
                rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
            }
            return [median(rs), median(gs), median(bs)];
        };
        const rowContrast = y => {
            const inside = colorAtBand(y, leftPx, rightPx);
            const left = colorAtBand(y, 0, Math.max(1, leftPx - 2));
            const right = colorAtBand(y, Math.min(W - 1, rightPx + 2), W);
            const outer = [median([left[0], right[0]]), median([left[1], right[1]]),
                median([left[2], right[2]])];
            return Math.hypot(inside[0] - outer[0], inside[1] - outer[1], inside[2] - outer[2]);
        };
        const minContrast = options.extensionMinContrast ?? 4;
        const reached = [];
        if (topPx <= 0) {
            reached.push('top');
        } else {
            let reachesTop = true;
            // Walk up through every row. Any background gap ends the run:
            // then this was an ordinary inner panel, not a clipped screen.
            for (let y = topPx - 1; y >= 0; y--) {
                if (rowContrast(y) < minContrast) { reachesTop = false; break; }
            }
            if (reachesTop) reached.push('top');
        }
        if (bottomPx >= H) {
            reached.push('bottom');
        } else {
            let reachesBottom = true;
            let firstLow = -1;
            for (let y = bottomPx; y < H; y++) {
                if (rowContrast(y) < minContrast) {
                    reachesBottom = false;
                    firstLow = y;
                    break;
                }
            }
            if (reachesBottom) {
                reached.push('bottom');
            } else if (firstLow >= 0) {
                // A wide call-to-action/button that crosses the screen's side
                // edges (e.g. a DOWNLOAD banner) looks just like background to
                // the inside-vs-outside contrast check. The screen can resume
                // below it. Find the strong screen band after the gap and stop
                // at its last strong row (the real screen bottom), instead of
                // running through the low-contrast poster background that can
                // remain below the phone. Only a band that reaches the image
                // bottom is treated as bottom-clipped.
                const minRecovery = Math.max(4, Math.round(H * 0.03));
                const maxOccluderGap = Math.max(12, Math.round(H * 0.25));
                let strongest = 0;
                for (let y = firstLow + 1; y < H; y++) {
                    const contrast = rowContrast(y);
                    if (contrast > strongest) strongest = contrast;
                }
                const strongContrast = Math.max(minContrast * 5, strongest * 0.3);
                let resume = -1;
                for (let y = firstLow + 1; y < H; y++) {
                    if (rowContrast(y) >= strongContrast) { resume = y; break; }
                }
                let lastStrong = -1;
                if (resume >= 0) {
                    for (let y = resume; y < H; y++) {
                        if (rowContrast(y) >= strongContrast) lastStrong = y;
                    }
                }
                if (resume >= 0 && lastStrong >= resume &&
                    lastStrong - resume + 1 >= minRecovery &&
                    resume - firstLow <= maxOccluderGap) {
                    const bottomPx = Math.min(H, lastStrong + 1);
                    const visible = {
                        x: b.x, y: b.y, width: b.width,
                        height: bottomPx / scale - b.y
                    };
                    const visibleArea = visible.width * visible.height;
                    const visibleAspect = Math.min(visible.width, visible.height) /
                        Math.max(visible.width, visible.height);
                    let visibleRatioDifference = null;
                    for (const ratio of ratios) {
                        if (!(ratio > 0)) continue;
                        const difference = Math.abs(visibleAspect - ratio) / ratio;
                        if (visibleRatioDifference === null || difference < visibleRatioDifference) {
                            visibleRatioDifference = difference;
                        }
                    }
                    const clipped = bottomPx >= H;
                    return {
                        ...candidate,
                        points: rectPoints(visible),
                        bounds: visible,
                        area: visibleArea,
                        areaFraction: visibleArea / (fullW * fullH),
                        visibleArea,
                        visibleAreaFraction: visibleArea / (fullW * fullH),
                        aspect: visibleAspect,
                        ratioDifference: visibleRatioDifference,
                        clipped,
                        clippedSides: clipped ? ['bottom'] : undefined,
                        center: {
                            x: visible.x + visible.width / 2,
                            y: visible.y + visible.height / 2
                        }
                    };
                }
            }
        }

        // Exactly one clipped side is recoverable without guessing both ends.
        if (reached.length !== 1) return candidate;
        const visibleBounds = reached[0] === 'top'
            ? { x: b.x, y: 0, width: b.width, height: b.height + b.y }
            : { x: b.x, y: b.y, width: b.width, height: fullH - b.y };
        const completion = completeClippedScreen(visibleBounds, fullW, fullH, options.boundaryTolerance);
        if (!completion) return candidate;
        const visibleArea = visibleBounds.width * visibleBounds.height;
        const areaFraction = completion.area / (fullW * fullH);
        if (areaFraction < (options.minAreaFraction ?? 0.12) ||
            areaFraction > (options.maxAreaFraction ?? 0.92) ||
            visibleArea / completion.area < 0.25) return candidate;

        return {
            ...candidate,
            points: completion.points,
            bounds: completion.rect,
            area: completion.area,
            areaFraction,
            visibleArea,
            visibleAreaFraction: visibleArea / (fullW * fullH),
            aspect: imageAspect,
            ratioDifference: imageAspectDifference,
            clipped: true,
            clippedSides: completion.clippedSides,
            center: {
                x: completion.rect.x + completion.rect.width / 2,
                y: completion.rect.y + completion.rect.height / 2
            }
        };
    }

    // Last-resort screen finder for cases where Vision returns only small
    // in-screen cards (so filterScreenCandidates comes back empty). A large
    // screen has long straight outer edges: find the top horizontal edge and
    // left vertical edge with Sobel, then let the image boundary stand in for
    // missing right/bottom edges (the screen is clipped there).
    function detectScreenFromEdges(imageData, scale, options = {}) {
        if (!imageData || !imageData.data || !(scale > 0)) return null;
        const W = imageData.width, H = imageData.height;
        if (W < 32 || H < 32) return null;
        const data = imageData.data;
        const gray = new Float32Array(W * H);
        for (let i = 0, j = 0; i < W * H; i++, j += 4) {
            gray[i] = (data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114);
        }
        const gx = new Float32Array(W * H), gy = new Float32Array(W * H);
        const at = (x, y) => gray[y * W + x];
        for (let y = 1; y < H - 1; y++) {
            for (let x = 1; x < W - 1; x++) {
                const i = y * W + x;
                gx[i] = -at(x - 1, y - 1) + at(x + 1, y - 1)
                    - 2 * at(x - 1, y) + 2 * at(x + 1, y)
                    - at(x - 1, y + 1) + at(x + 1, y + 1);
                gy[i] = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)
                    + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
            }
        }
        const threshold = options.edgeThreshold ?? 20;
        const spanX = Math.max(3, Math.round(W * (options.minEdgeSpan ?? 0.45)));
        const spanY = Math.max(3, Math.round(H * (options.minEdgeSpan ?? 0.45)));
        const longestRunOnRow = y => {
            let run = 0, best = 0;
            for (let x = 1; x < W - 1; x++) {
                if (Math.abs(gy[y * W + x]) >= threshold) {
                    if (++run > best) best = run;
                } else run = 0;
            }
            return best;
        };
        const longestRunOnColumn = x => {
            let run = 0, best = 0;
            for (let y = 1; y < H - 1; y++) {
                if (Math.abs(gx[y * W + x]) >= threshold) {
                    if (++run > best) best = run;
                } else run = 0;
            }
            return best;
        };

        let topY = -1;
        for (let y = 1; y < H - 1; y++) {
            if (longestRunOnRow(y) >= spanX) { topY = y; break; }
        }
        let leftX = -1;
        for (let x = 1; x < W - 1; x++) {
            if (longestRunOnColumn(x) >= spanY) { leftX = x; break; }
        }
        if (topY < 0 || leftX < 0) return null;
        // Soft edges span a few rows/columns; pick the strongest in a small
        // neighbourhood of the first qualifying line.
        for (let y = Math.max(1, topY - 3); y <= Math.min(H - 2, topY + 4); y++) {
            if (longestRunOnRow(y) > longestRunOnRow(topY)) topY = y;
        }
        for (let x = Math.max(1, leftX - 3); x <= Math.min(W - 2, leftX + 4); x++) {
            if (longestRunOnColumn(x) > longestRunOnColumn(leftX)) leftX = x;
        }
        // A right screen edge (typically only visible above an overflowing
        // card row) is the strongest vertical edge to the right of the
        // left/body edge. If there is none, the right side is image-clipped.
        let rightX = W;
        let rightBest = Math.max(1, Math.round(H * (options.minRightEdgeSupport ?? 0.25)));
        for (let x = leftX + spanX; x < W - 1; x++) {
            let support = 0;
            for (let y = 1; y < H - 1; y++) {
                if (Math.abs(gx[y * W + x]) >= threshold) support++;
            }
            if (support > rightBest) { rightBest = support; rightX = x; }
        }

        const fullW = options.imageWidth ?? W / scale;
        const fullH = options.imageHeight ?? H / scale;
        const leftBound = leftX / scale, rightBound = rightX / scale;
        const bounds = {
            x: leftBound, y: topY / scale,
            width: rightBound - leftBound, height: fullH - topY / scale
        };
        const area = bounds.width * bounds.height;
        const areaFraction = area / (fullW * fullH);
        if (areaFraction < (options.minAreaFraction ?? 0.12) || areaFraction > 0.95) return null;
        const aspect = Math.min(bounds.width, bounds.height) / Math.max(bounds.width, bounds.height);
        let ratioDifference = null;
        for (const ratio of options.aspectRatios || []) {
            if (!(ratio > 0)) continue;
            const difference = Math.abs(aspect - ratio) / ratio;
            if (ratioDifference === null || difference < ratioDifference) ratioDifference = difference;
        }
        if (ratioDifference === null || ratioDifference > (options.tolerance ?? 0.08)) return null;
        return {
            confidence: 1, sourceIndex: -1, bounds,
            points: rectPoints(bounds), area, areaFraction, aspect, ratioDifference,
            rectified: true, edgeDetected: true,
            center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        };
    }

    function suggestScreenCornerRadius(candidate, deviceDimensions) {
        let best = null;
        for (const [key, dims] of Object.entries(deviceDimensions || {})) {
            if (key === 'custom' || key.startsWith('web-')) continue;
            if (!dims || !dims.width || !dims.height) continue;
            const ratio = Math.min(dims.width, dims.height) / Math.max(dims.width, dims.height);
            const difference = Math.abs(candidate.aspect - ratio);
            if (!best || difference < best.difference) best = { key, difference };
        }
        if (!best) return 0;
        const shortSide = Math.min(candidate.bounds.width, candidate.bounds.height);
        if (best.key.startsWith('iphone')) return round(shortSide * 0.14, 1);
        if (best.key.startsWith('ipad') || best.key.startsWith('android-tablet')) {
            return round(shortSide * 0.04, 1);
        }
        if (best.key.startsWith('apple-watch')) return round(shortSide * 0.24, 1);
        if (best.key.startsWith('android-phone')) return round(shortSide * 0.08, 1);
        return 0;
    }

    // The category table above only knows an approximate corner radius. Fit
    // the actual rounded boundary instead: walk the same quadratic corner
    // curve that roundedPath draws and pick the radius with the strongest
    // inside/outside color contrast.
    function measureScreenCornerRadius(candidate, imageData, scale, fallback = 0, options = {}) {
        if (!candidate || !candidate.bounds || !imageData || !imageData.data ||
            !(scale > 0)) return fallback;
        const b = candidate.bounds;
        const imgW = imageData.width, imgH = imageData.height;
        const l = clamp(Math.round(b.x * scale), 0, imgW - 1);
        const t = clamp(Math.round(b.y * scale), 0, imgH - 1);
        const right = clamp(Math.round((b.x + b.width) * scale), l + 1, imgW);
        const bottom = clamp(Math.round((b.y + b.height) * scale), t + 1, imgH);
        const w = right - l, h = bottom - t;
        if (w < 20 || h < 20) return fallback;
        const maxRadius = Math.floor(Math.min(w, h) * (options.maxCornerFraction ?? 0.25));
        if (maxRadius < 3) return fallback;
        const data = imageData.data;
        const offset = options.edgeOffset ?? 1.5;
        const samples = options.cornerSamples ?? 20;
        const rgbAt = (x, y) => {
            const ix = clamp(Math.round(x), 0, imgW - 1);
            const iy = clamp(Math.round(y), 0, imgH - 1);
            const i = (iy * imgW + ix) * 4;
            return [data[i], data[i + 1], data[i + 2]];
        };
        const gap = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
        const scoreAt = radius => {
            const corners = [
                [[l + radius, t], [l, t + radius], [l, t]],
                [[l + w - radius, t], [l + w, t + radius], [l + w, t]],
                [[l + w - radius, t + h - radius], [l + w - radius, t + h], [l + w, t + h]],
                [[l + radius, t + h], [l + radius, t + h - radius], [l, t + h - radius]]
            ];
            let score = 0, count = 0;
            for (const [p0, p1, control] of corners) {
                for (let j = 0; j < samples; j++) {
                    const u = (j + 0.5) / samples;
                    const omu = 1 - u;
                    const x = omu * omu * p0[0] + 2 * omu * u * control[0] + u * u * p1[0];
                    const y = omu * omu * p0[1] + 2 * omu * u * control[1] + u * u * p1[1];
                    let tx = 2 * omu * (control[0] - p0[0]) + 2 * u * (p1[0] - control[0]);
                    let ty = 2 * omu * (control[1] - p0[1]) + 2 * u * (p1[1] - control[1]);
                    const len = Math.hypot(tx, ty) || 1;
                    const nx = -ty / len, ny = tx / len;
                    score += gap(rgbAt(x + nx * offset, y + ny * offset),
                        rgbAt(x - nx * offset, y - ny * offset));
                    count++;
                }
            }
            return count ? score / count : 0;
        };
        const scores = [];
        for (let radius = 1; radius <= maxRadius; radius++) scores.push(scoreAt(radius));
        const smoothed = scores.map((value, i) =>
            ((scores[i - 1] ?? value) + value * 2 + (scores[i + 1] ?? value)) / 4);
        let bestIndex = 0;
        for (let i = 1; i < smoothed.length; i++) {
            if (smoothed[i] > smoothed[bestIndex]) bestIndex = i;
        }
        const sorted = [...smoothed].sort((a, b) => a - b);
        const median = sorted[sorted.length >> 1];
        if (smoothed[bestIndex] < Math.max(options.minimumCornerContrast ?? 80, median * 1.3)) {
            return fallback;
        }
        return round((bestIndex + 1) / scale, 1);
    }

    // A tilted phone still follows its own top/left axes. Trim the outer
    // bezel by walking inward along those axes, then map the shrunk rectangle
    // back to image coordinates. Keeping the basis preserves the phone's
    // real rotation instead of forcing an axis-aligned rect.
    // Vision can report a rotated phone screen with the right general area
    // but a slightly wrong tilt (for example its top edge can slope 4° more
    // than the real screen). Trimming parallel to those edges then keeps the
    // wrong shape. Fit each boundary line from image luminance jumps instead:
    // sample along the four guide normals, keep points at the inward
    // bezel→screen transition, RANSAC the four lines, then intersect them.
    function fitRotatedScreenEdges(candidate, imageData, scale, options = {}) {
        if (!candidate || !Array.isArray(candidate.points) || candidate.points.length !== 4 ||
            !imageData || !imageData.data || !(scale > 0)) return null;
        const ordered = orderQuad(candidate.points);
        if (ordered.length !== 4) return null;
        const [tl, tr, br, bl] = ordered;
        let ux = tr.x - tl.x, uy = tr.y - tl.y;
        const uw = Math.hypot(ux, uy);
        if (!(uw > 20)) return null;
        ux /= uw; uy /= uw;
        let vx = bl.x - tl.x, vy = bl.y - tl.y;
        const vh = Math.hypot(vx, vy);
        if (!(vh > 20)) return null;
        const ortho = vx * ux + vy * uy;
        vx = (vx - ortho * ux) / vh;
        vy = (vy - ortho * uy) / vh;
        const vlen = Math.hypot(vx, vy) || 1;
        vx /= vlen; vy /= vlen;
        const w = (uw + Math.hypot(br.x - bl.x, br.y - bl.y)) / 2;
        const h = (vh + Math.hypot(br.x - tr.x, br.y - tr.y)) / 2;
        const minDim = Math.min(w, h);
        const search = Math.max(3, Math.round(minDim * (options.rotatedEdgeSearchFraction ?? 0.08)));
        const sw = imageData.width, sh = imageData.height;
        const data = imageData.data;
        const rgbAt = (x, y) => {
            const ix = clamp(Math.round(x * scale), 0, sw - 1);
            const iy = clamp(Math.round(y * scale), 0, sh - 1);
            const i = (iy * sw + ix) * 4;
            return [data[i], data[i + 1], data[i + 2]];
        };
        const pointAt = (side, t, depth) => {
            if (side === 'top') return [tl.x + ux * w * t + vx * depth, tl.y + uy * w * t + vy * depth];
            if (side === 'bottom') return [tl.x + ux * w * t + vx * (h - depth), tl.y + uy * w * t + vy * (h - depth)];
            if (side === 'left') return [tl.x + vx * h * t + ux * depth, tl.y + vy * h * t + uy * depth];
            return [tl.x + ux * w + vx * h * t - ux * depth, tl.y + uy * w + vy * h * t - uy * depth];
        };
        const sampleT = side => {
            const ts = [];
            if (side === 'top' || side === 'bottom') {
                // The centre of an iPhone top is a black notch, and the bottom
                // centre can have a home-indicator bar. Both create fake
                // bezel→screen jumps. Sample the two visible side spans.
                for (let k = 0; k < 20; k++) {
                    ts.push(0.10 + 0.18 * k / 19);
                    ts.push(0.72 + 0.18 * k / 19);
                }
            } else {
                for (let k = 0; k < 41; k++) ts.push(0.10 + 0.80 * k / 40);
            }
            return ts;
        };
        const collect = side => {
            const points = [];
            for (const t of sampleT(side)) {
                // Walk in from outside: find the black bezel band, then stop
                // when it ends at the screen. Requiring a dark bezel run (and
                // low chroma) keeps white text/photo edges inside a bright
                // screen out, while still finding a dark-blue screen whose
                // luminance barely differs from black.
                let sawDark = false, darkRun = 0, boundary = null;
                for (let depth = -search; depth <= search; depth++) {
                    const c = rgbAt(...pointAt(side, t, depth));
                    const luminance = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
                    const chroma = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
                    const dark = luminance < (options.rotatedBezelMaxLuminance ?? 50) &&
                        chroma < (options.rotatedBezelMaxChroma ?? 18);
                    if (dark) { sawDark = true; darkRun++; }
                    else if (sawDark && darkRun >= 2) { boundary = depth - 1; break; }
                    else { darkRun = 0; }
                }
                if (boundary !== null) {
                    const [x, y] = pointAt(side, t, boundary);
                    points.push({ x, y });
                }
            }
            return points;
        };
        const fitLine = (points, vertical) => {
            if (points.length < 5) return null;
            const A = points.map(p => vertical ? p.y : p.x);
            const B = points.map(p => vertical ? p.x : p.y);
            let best = null;
            for (let i = 0; i < points.length; i++) {
                for (let j = i + 1; j < points.length; j++) {
                    const da = A[j] - A[i];
                    if (Math.abs(da) < Math.max(6, (vertical ? h : w) * 0.05)) continue;
                    const slope = (B[j] - B[i]) / da;
                    const intercept = B[i] - slope * A[i];
                    let count = 0;
                    for (let k = 0; k < points.length; k++) {
                        if (Math.abs(B[k] - (slope * A[k] + intercept)) <= 2.5) count++;
                    }
                    if (!best || count > best.count) best = { count, slope, intercept };
                }
            }
            if (!best || best.count < Math.max(5, Math.ceil(points.length * 0.4))) return null;
            // Re-fit with the inlier set for sub-pixel endpoints.
            let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
            for (let k = 0; k < points.length; k++) {
                if (Math.abs(B[k] - (best.slope * A[k] + best.intercept)) > 2.5) continue;
                sx += A[k]; sy += B[k]; sxx += A[k] * A[k]; sxy += A[k] * B[k]; n++;
            }
            const denominator = n * sxx - sx * sx;
            if (!(Math.abs(denominator) > 1e-6)) return null;
            const slope = (n * sxy - sx * sy) / denominator;
            return { slope, intercept: (sy - slope * sx) / n, meanA: sx / n, meanB: sy / n };
        };
        const sampled = {
            top: collect('top'), bottom: collect('bottom'),
            left: collect('left'), right: collect('right')
        };
        const top = fitLine(sampled.top, false);
        const bottom = fitLine(sampled.bottom, false);
        const left = fitLine(sampled.left, true);
        const right = fitLine(sampled.right, true);
        if (options.edgeDebug) {
            options.edgeDebug.push({
                counts: Object.fromEntries(Object.entries(sampled).map(([key, value]) => [key, value.length])),
                fits: {
                    top: !!top, bottom: !!bottom, left: !!left, right: !!right
                }
            });
        }
        if (!top || !bottom || !left || !right) return null;
        const cross = (horizontal, vertical) => {
            // y = horizontal.slope*x + horizontal.intercept
            // x = vertical.slope*y + vertical.intercept
            const y = (horizontal.slope * vertical.intercept + horizontal.intercept) /
                (1 - horizontal.slope * vertical.slope);
            return { x: vertical.slope * y + vertical.intercept, y };
        };
        let points = [cross(top, left), cross(top, right), cross(bottom, right), cross(bottom, left)];
        if (points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
        const angleDifference = (a, b) => Math.abs(Math.atan(a) - Math.atan(b)) * 180 / Math.PI;
        const sideLengths = [
            Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y),
            Math.hypot(points[2].x - points[1].x, points[2].y - points[1].y),
            Math.hypot(points[3].x - points[2].x, points[3].y - points[2].y),
            Math.hypot(points[0].x - points[3].x, points[0].y - points[3].y)
        ];
        const oppositeLengthError = Math.max(
            Math.abs(sideLengths[0] - sideLengths[2]) / ((sideLengths[0] + sideLengths[2]) / 2),
            Math.abs(sideLengths[1] - sideLengths[3]) / ((sideLengths[1] + sideLengths[3]) / 2)
        );
        const topAngle = Math.atan(top.slope);
        const bottomAngle = Math.atan(bottom.slope);
        const leftLean = Math.atan(left.slope);
        const rightLean = Math.atan(right.slope);
        const orthoErrorDeg = Math.max(
            Math.abs(topAngle + leftLean), Math.abs(topAngle + rightLean),
            Math.abs(bottomAngle + leftLean), Math.abs(bottomAngle + rightLean)
        ) * 180 / Math.PI;
        const parallelErrorDeg = Math.max(
            angleDifference(top.slope, bottom.slope),
            angleDifference(left.slope, right.slope)
        );
        // A wildly perspective phone would have visibly non-parallel sides
        // and unequal opposite edges. Only a near-rectangular quad is treated
        // as a flat 2D screen that should have right-angled corners.
        const looksPlanar = orthoErrorDeg <= (options.planarMaxAngleError ?? 5) &&
            parallelErrorDeg <= (options.planarMaxParallelError ?? 5) &&
            oppositeLengthError <= (options.planarMaxLengthDifference ?? 0.05);
        let planarAdjusted = false;
        if (looksPlanar) {
            // Soft orthogonality prior: blend most of the way to a horizontal
            // edge perpendicular to both side edges, but leave some weight on
            // the measured boundary instead of making it a hard constraint.
            const weight = clamp(options.rotatedPlanarPriorWeight ?? 0.85, 0, 1);
            const targetSlope = -((left.slope + right.slope) / 2);
            for (const line of [top, bottom]) {
                line.slope = line.slope * (1 - weight) + targetSlope * weight;
                // Keep the line anchored at the mean of its fitted inliers.
                line.intercept = line.meanB - line.slope * line.meanA;
            }
            points = [cross(top, left), cross(top, right), cross(bottom, right), cross(bottom, left)];
            if (points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
            planarAdjusted = true;
        }
        if (options.edgeDebug) {
            options.edgeDebug.push({
                orthoErrorDeg, parallelErrorDeg, oppositeLengthError,
                looksPlanar, planarAdjusted
            });
        }
        const area = polygonArea(points);
        const candidateArea = polygonArea(candidate.points);
        if (!(area > candidateArea * 0.5) || area > candidateArea * 1.6 || area < 500) return null;
        const bounds = boundsOfPoints(points);
        const fittedWidth = (Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) +
            Math.hypot(points[2].x - points[3].x, points[2].y - points[3].y)) / 2;
        const fittedHeight = (Math.hypot(points[3].x - points[0].x, points[3].y - points[0].y) +
            Math.hypot(points[2].x - points[1].x, points[2].y - points[1].y)) / 2;
        return {
            ...candidate, points, bounds, area,
            areaFraction: area / ((sw / scale) * (sh / scale)),
            aspect: Math.min(fittedWidth, fittedHeight) / Math.max(fittedWidth, fittedHeight),
            center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
            rotatedTrimmed: true, edgeFitted: true, planarAdjusted
        };
    }

    function trimRotatedScreenCandidate(candidate, imageData, scale, options = {}) {
        if (!candidate || !Array.isArray(candidate.points) || candidate.points.length !== 4 ||
            !imageData || !imageData.data || !(scale > 0)) return candidate;
        const fitted = fitRotatedScreenEdges(candidate, imageData, scale, options);
        if (fitted) return fitted;
        const [tl, tr, br, bl] = orderQuad(candidate.points);
        let ux = tr.x - tl.x, uy = tr.y - tl.y;
        let vx = bl.x - tl.x, vy = bl.y - tl.y;
        const uw = Math.hypot(ux, uy), vh = Math.hypot(vx, vy);
        if (!(uw > 20) || !(vh > 20)) return candidate;
        ux /= uw; uy /= uw;
        const ortho = vx * ux + vy * uy;
        vx = (vx - ortho * ux) / vh;
        vy = (vy - ortho * uy) / vh;
        // Re-normalise after removing the projection component.
        const vl = Math.hypot(vx, vy) || 1;
        vx /= vl; vy /= vl;
        const w = (uw + Math.hypot(br.x - bl.x, br.y - bl.y)) / 2;
        const h = (vh + Math.hypot(br.x - tr.x, br.y - tr.y)) / 2;
        const minDim = Math.min(w, h);
        const search = Math.max(2, Math.round(minDim * (options.rotatedBorderSearchFraction ?? 0.06)));
        const refDepth = search + 2;
        const sw = imageData.width, sh = imageData.height;
        const data = imageData.data;
        const rgbAt = (x, y) => {
            const ix = clamp(Math.round(x * scale), 0, sw - 1);
            const iy = clamp(Math.round(y * scale), 0, sh - 1);
            const i = (iy * sw + ix) * 4;
            return [data[i], data[i + 1], data[i + 2]];
        };
        const median = values => {
            values.sort((a, b) => a - b);
            return values[values.length >> 1];
        };
        const pointAt = (side, depth, t) => {
            if (side === 'top') return [tl.x + ux * w * t + vx * depth, tl.y + uy * w * t + vy * depth];
            if (side === 'bottom') return [tl.x + ux * w * t + vx * (h - depth), tl.y + uy * w * t + vy * (h - depth)];
            if (side === 'left') return [tl.x + vx * h * t + ux * depth, tl.y + vy * h * t + uy * depth];
            return [tl.x + ux * w + vx * h * t - ux * depth, tl.y + uy * w + vy * h * t - uy * depth];
        };
        const stripColor = (side, depth) => {
            const channels = [[], [], []];
            // Use wider bands than the axis-aligned snap: the top band must
            // tolerate the notch cutting out part of the white screen.
            for (let k = 0; k < 72; k++) {
                const t = 0.075 + 0.85 * k / 72;
                const [x, y] = pointAt(side, depth, t);
                const c = rgbAt(x, y);
                channels[0].push(c[0]); channels[1].push(c[1]); channels[2].push(c[2]);
            }
            return channels.map(median);
        };
        const colorGap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        const inset = {};
        for (const side of ['top', 'left', 'right', 'bottom']) {
            const samples = [];
            for (let depth = 0; depth <= refDepth; depth++) samples.push(stripColor(side, depth));
            const reference = samples[refDepth];
            const gaps = samples.map(sample => colorGap(sample, reference));
            const threshold = Math.max(options.minimumBorderColorGap ?? 18, Math.max(...gaps) * 0.12);
            let boundary = 0;
            for (let depth = refDepth - 1; depth >= 0; depth--) {
                if (gaps[depth] <= threshold) boundary = depth;
                else break;
            }
            inset[side] = boundary;
        }
        if (!inset.top && !inset.left && !inset.right && !inset.bottom) return candidate;
        const x0 = inset.left, x1 = w - inset.right;
        const y0 = inset.top, y1 = h - inset.bottom;
        if (x1 - x0 < 20 || y1 - y0 < 20) return candidate;
        const map = (x, y) => ({ x: tl.x + ux * x + vx * y, y: tl.y + uy * x + vy * y });
        const points = [map(x0, y0), map(x1, y0), map(x1, y1), map(x0, y1)];
        const bounds = boundsOfPoints(points);
        const area = polygonArea(points);
        return {
            ...candidate, points, bounds, area,
            areaFraction: area / ((sw / scale) * (sh / scale)),
            aspect: Math.min(x1 - x0, y1 - y0) / Math.max(x1 - x0, y1 - y0),
            center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
            rotatedTrimmed: true
        };
    }

    // Vision can hand back a rectangle that hugs the outside of a thin gray
    // screen outline, or one a few pixels inside the screen content. Find the
    // transition from the interior colour to the bezel/background on each
    // side and snap to that boundary. Candidate bounds are only a guide for
    // the narrow strip being checked.
    function refineScreenCandidate(candidate, imageData, scale, options = {}) {
        if (!candidate || !candidate.bounds || !imageData || !imageData.data ||
            candidate.clipped || !(scale > 0)) return candidate;
        const b = candidate.bounds;
        const sw = imageData.width, sh = imageData.height;
        const left = clamp(Math.round(b.x * scale), 0, sw);
        const top = clamp(Math.round(b.y * scale), 0, sh);
        const right = clamp(Math.round((b.x + b.width) * scale), left + 1, sw);
        const bottom = clamp(Math.round((b.y + b.height) * scale), top + 1, sh);
        const width = right - left, height = bottom - top;
        if (width < 12 || height < 12) return candidate;

        // Rectification below is only safe for nearly axis-aligned candidates;
        // a genuinely rotated/perspective screen stays the manual quad flow.
        const ordered = orderQuad(candidate.points || rectPoints(b));
        if (ordered.length === 4) {
            const horizontalSkew = Math.max(
                Math.abs(ordered[0].x - ordered[3].x),
                Math.abs(ordered[1].x - ordered[2].x)) / Math.max(1, b.width);
            const topSkew = Math.abs(ordered[0].y - ordered[1].y) / Math.max(1, b.width);
            if (Math.max(horizontalSkew, topSkew) >
                (options.axisAlignTolerance ?? 0.04)) {
                // A tilted-but-rectangular phone is still a real screen. Trim
                // its bezel in its own u/v frame rather than forcing it flat.
                const topAngle = Math.atan2(ordered[1].y - ordered[0].y, ordered[1].x - ordered[0].x);
                const leftAngle = Math.atan2(ordered[3].y - ordered[0].y, ordered[3].x - ordered[0].x);
                const rightAngle = Math.atan2(ordered[2].y - ordered[1].y, ordered[2].x - ordered[1].x);
                const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
                const maxTilt = (options.maxTiltDegrees ?? 30) * Math.PI / 180;
                const shapeTolerance = (options.shapeToleranceDegrees ?? 8) * Math.PI / 180;
                const perpendicularError = Math.abs(wrap(leftAngle - topAngle - Math.PI / 2));
                const sideParallelError = Math.abs(wrap(rightAngle - leftAngle));
                if (Math.abs(wrap(topAngle)) <= maxTilt &&
                    perpendicularError <= shapeTolerance &&
                    sideParallelError <= shapeTolerance) {
                    return trimRotatedScreenCandidate(candidate, imageData, scale, options);
                }
                return candidate;
            }
        }

        const data = imageData.data;
        const minDim = Math.min(width, height);
        const maxInset = Math.max(2, Math.round(minDim * (options.borderSearchFraction ?? 0.025)));
        const refDepth = maxInset + 2;
        const median = values => {
            values.sort((a, b) => a - b);
            return values[values.length >> 1];
        };
        const stripColor = (side, depth) => {
            const channels = [[], [], []];
            if (side === 'left' || side === 'right') {
                const x = clamp(side === 'left' ? left + depth : right - 1 - depth, 0, sw - 1);
                const y0 = top + Math.floor(height * 0.2);
                const y1 = top + Math.floor(height * 0.8);
                for (let y = y0; y < y1; y++) {
                    const i = (y * sw + x) * 4;
                    channels[0].push(data[i]); channels[1].push(data[i + 1]); channels[2].push(data[i + 2]);
                }
            } else {
                const y = clamp(side === 'top' ? top + depth : bottom - 1 - depth, 0, sh - 1);
                const x0 = left + Math.floor(width * 0.2);
                const x1 = left + Math.floor(width * 0.8);
                for (let x = x0; x < x1; x++) {
                    const i = (y * sw + x) * 4;
                    channels[0].push(data[i]); channels[1].push(data[i + 1]); channels[2].push(data[i + 2]);
                }
            }
            return channels.map(median);
        };
        const colorGap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        const inset = {};
        for (const side of ['left', 'right', 'top', 'bottom']) {
            const samples = [];
            for (let depth = -maxInset; depth <= refDepth; depth++) samples.push(stripColor(side, depth));
            const reference = samples[refDepth + maxInset];
            const gaps = samples.map(sample => colorGap(sample, reference));
            const threshold = Math.max(options.minimumBorderColorGap ?? 18,
                Math.max(...gaps) * 0.35);
            // Walk outward from the interior reference looking for a sharp
            // contrast JUMP. A screen can contain card outlines and divider
            // bands close to its edge; those cause small colour-zone changes
            // but are not the screen boundary. Requiring a large jump (rather
            // than the first small gap) keeps both the screen edge and a thin
            // outer outline trim working.
            let boundary = 0;
            for (let depth = refDepth - 1; depth > -maxInset; depth--) {
                const outwardJump = gaps[depth - 1 + maxInset] - gaps[depth + maxInset];
                if (outwardJump > threshold) {
                    boundary = depth;
                    break;
                }
            }
            inset[side] = boundary;
        }
        if (!inset.left && !inset.right && !inset.top && !inset.bottom) return candidate;
        const newLeft = left + inset.left, newTop = top + inset.top;
        const newRight = right - inset.right, newBottom = bottom - inset.bottom;
        if (newRight - newLeft < 10 || newBottom - newTop < 10) return candidate;
        const refined = {
            x: newLeft / scale, y: newTop / scale,
            width: (newRight - newLeft) / scale,
            height: (newBottom - newTop) / scale
        };
        return {
            ...candidate, bounds: refined, points: rectPoints(refined),
            area: refined.width * refined.height,
            areaFraction: refined.width * refined.height / (sw * sh / (scale * scale)),
            aspect: Math.min(refined.width, refined.height) / Math.max(refined.width, refined.height),
            center: { x: refined.x + refined.width / 2, y: refined.y + refined.height / 2 },
            rectified: true
        };
    }

    // Fit the simple two-colour linear gradients that the editor can render.
    // samples: [{ x, y, r, g, b }] in reference-canvas pixels. Returns a
    // solid fallback when a linear model does not explain the samples well.
    function fitBackground(samples, width, height) {
        if (!samples || samples.length < 6) {
            const r = samples && samples.length
                ? samples.reduce((s, p) => s + p.r, 0) / samples.length : 128;
            const g = samples && samples.length
                ? samples.reduce((s, p) => s + p.g, 0) / samples.length : 128;
            const b = samples && samples.length
                ? samples.reduce((s, p) => s + p.b, 0) / samples.length : 128;
            return { type: 'solid', solid: rgbaToHex(r, g, b), refined: false };
        }
        const mean = samples.reduce((s, p) => {
            s.r += p.r; s.g += p.g; s.b += p.b; return s;
        }, { r: 0, g: 0, b: 0 });
        mean.r /= samples.length; mean.g /= samples.length; mean.b /= samples.length;
        let totalVariance = 0;
        for (const p of samples) {
            totalVariance += (p.r - mean.r) ** 2 + (p.g - mean.g) ** 2 + (p.b - mean.b) ** 2;
        }
        let best = null;
        for (let angle = 0; angle < 180; angle += 15) {
            const rad = angle * Math.PI / 180;
            const vx = Math.cos(rad) * width;
            const vy = Math.sin(rad) * height;
            const p1x = width / 2 - vx, p1y = height / 2 - vy;
            const dx = vx * 2, dy = vy * 2;
            const length2 = dx * dx + dy * dy;
            if (!length2) continue;
            const points = samples.map(p => ({
                t: ((p.x - p1x) * dx + (p.y - p1y) * dy) / length2,
                r: p.r, g: p.g, b: p.b
            }));
            const fit = fitLinearChannels(points);
            if (!best || fit.sse < best.sse) best = { ...fit, angle };
        }
        if (!best) return { type: 'solid', solid: rgbaToHex(mean.r, mean.g, mean.b), refined: false };
        const rmse = Math.sqrt(best.sse / (samples.length * 3));
        const solidRmse = Math.sqrt(totalVariance / (samples.length * 3));
        const explained = totalVariance > 1e-6 ? 1 - best.sse / totalVariance : 0;
        const start = best.at0.map(v => clamp(v, 0, 255));
        const end = best.at1.map(v => clamp(v, 0, 255));
        if (explained < 0.35 || rmse > Math.max(10, solidRmse * 0.8)) {
            return {
                type: 'solid', solid: rgbaToHex(mean.r, mean.g, mean.b), refined: false,
                rmse: round(rmse, 2), explained: round(explained, 3)
            };
        }
        return {
            type: 'gradient',
            angle: best.angle,
            stops: [
                { position: 0, color: rgbaToHex(...start) },
                { position: 100, color: rgbaToHex(...end) }
            ],
            refined: true,
            rmse: round(rmse, 2),
            explained: round(explained, 3)
        };
    }

    function fitLinearChannels(points) {
        let n = points.length;
        let st = 0, stt = 0;
        for (const p of points) { st += p.t; stt += p.t * p.t; }
        const denom = n * stt - st * st;
        if (Math.abs(denom) < 1e-12) {
            const mean = points.reduce((s, p) => {
                s.r += p.r; s.g += p.g; s.b += p.b; return s;
            }, { r: 0, g: 0, b: 0 });
            const color = [
                mean.r / n, mean.g / n, mean.b / n
            ];
            let sse = 0;
            for (const p of points) {
                sse += (p.r - color[0]) ** 2 + (p.g - color[1]) ** 2 + (p.b - color[2]) ** 2;
            }
            return { at0: color, at1: color, sse };
        }
        const at0 = [0, 0, 0], at1 = [0, 0, 0];
        const keys = ['r', 'g', 'b'];
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            let sy = 0, sty = 0;
            for (const p of points) { sy += p[key]; sty += p.t * p[key]; }
            const slope = (n * sty - st * sy) / denom;
            const base = (sy - slope * st) / n;
            at0[i] = base;
            at1[i] = base + slope;
        }
        let sse = 0;
        for (const p of points) {
            sse += (p.r - (at0[0] + (at1[0] - at0[0]) * p.t)) ** 2;
            sse += (p.g - (at0[1] + (at1[1] - at0[1]) * p.t)) ** 2;
            sse += (p.b - (at0[2] + (at1[2] - at0[2]) * p.t)) ** 2;
        }
        return { at0, at1, sse };
    }

    function solveLinearSystem(matrix, vector) {
        const n = vector.length;
        const a = matrix.map((row, i) => [...row, vector[i]]);
        for (let col = 0; col < n; col++) {
            let pivot = col;
            for (let row = col + 1; row < n; row++) {
                if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
            }
            if (Math.abs(a[pivot][col]) < 1e-12) throw new Error('Degenerate quadrilateral');
            [a[col], a[pivot]] = [a[pivot], a[col]];
            const div = a[col][col];
            for (let j = col; j <= n; j++) a[col][j] /= div;
            for (let row = 0; row < n; row++) {
                if (row === col) continue;
                const factor = a[row][col];
                if (!factor) continue;
                for (let j = col; j <= n; j++) a[row][j] -= factor * a[col][j];
            }
        }
        return a.map(row => row[n]);
    }

    // Maps points in sourceQuad to points in targetQuad using a homography.
    function homographyBetween(sourceQuad, targetQuad) {
        const matrix = [];
        const vector = [];
        for (let i = 0; i < 4; i++) {
            const s = sourceQuad[i];
            const t = targetQuad[i];
            matrix.push([s.x, s.y, 1, 0, 0, 0, -t.x * s.x, -t.x * s.y]);
            vector.push(t.x);
            matrix.push([0, 0, 0, s.x, s.y, 1, -t.y * s.x, -t.y * s.y]);
            vector.push(t.y);
        }
        const h = solveLinearSystem(matrix, vector);
        return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
    }

    function applyHomography(h, x, y) {
        const w = h[6] * x + h[7] * y + h[8];
        return {
            x: (h[0] * x + h[1] * y + h[2]) / w,
            y: (h[3] * x + h[4] * y + h[5]) / w
        };
    }

    function warpImageDataToQuad(imageData, sourceQuad, outputWidth, outputHeight, outsideFill = null) {
        const destQuad = [
            { x: 0, y: 0 }, { x: outputWidth, y: 0 },
            { x: outputWidth, y: outputHeight }, { x: 0, y: outputHeight }
        ];
        const h = homographyBetween(destQuad, sourceQuad);
        const out = new Uint8ClampedArray(outputWidth * outputHeight * 4);
        for (let y = 0; y < outputHeight; y++) {
            for (let x = 0; x < outputWidth; x++) {
                const p = applyHomography(h, x + 0.5, y + 0.5);
                const sx = p.x - 0.5;
                const sy = p.y - 0.5;
                const x0 = Math.floor(sx), y0 = Math.floor(sy);
                const fx = sx - x0, fy = sy - y0;
                const di = (y * outputWidth + x) * 4;
                if (outsideFill &&
                    (p.x < 0 || p.x >= imageData.width || p.y < 0 || p.y >= imageData.height)) {
                    out[di] = outsideFill[0];
                    out[di + 1] = outsideFill[1];
                    out[di + 2] = outsideFill[2];
                    out[di + 3] = outsideFill[3] === undefined ? 255 : outsideFill[3];
                    continue;
                }
                for (let c = 0; c < 4; c++) {
                    const sample = (px, py) => {
                        const cx = clamp(px, 0, imageData.width - 1);
                        const cy = clamp(py, 0, imageData.height - 1);
                        return imageData.data[(cy * imageData.width + cx) * 4 + c];
                    };
                    out[di + c] = (
                        sample(x0, y0) * (1 - fx) * (1 - fy) +
                        sample(x0 + 1, y0) * fx * (1 - fy) +
                        sample(x0, y0 + 1) * (1 - fx) * fy +
                        sample(x0 + 1, y0 + 1) * fx * fy
                    );
                }
            }
        }
        return { width: outputWidth, height: outputHeight, data: out };
    }

    // Vision accepts a fixed set of BCP-47 recognition tags. Map every
    // project locale onto that set (for example en-GB -> en-US, pt-PT ->
    // pt-BR) so OCR checks all languages the project supports, without
    // sending an unsupported tag that would fail the whole request.
    const VISION_OCR_LANGUAGE_TAGS = [
        'en-US', 'fr-FR', 'it-IT', 'de-DE', 'es-ES', 'pt-BR', 'zh-Hans', 'zh-Hant',
        'yue-Hans', 'yue-Hant', 'ko-KR', 'ja-JP', 'ru-RU', 'uk-UA', 'th-TH', 'vi-VT',
        'ar-SA', 'ars-SA', 'tr-TR', 'id-ID', 'cs-CZ', 'da-DK', 'nl-NL', 'no-NO',
        'nn-NO', 'nb-NO', 'ms-MY', 'pl-PL', 'ro-RO', 'sv-SE', 'fi-FI', 'hi-IN', 'mr-IN'
    ];

    function visionOcrLanguagesForLocales(locales) {
        const languages = Array.isArray(locales) ? locales : [];
        const detected = [];
        for (const locale of languages) {
            if (typeof locale !== 'string' || !locale.trim()) continue;
            const normalized = locale.trim().replace(/_/g, '-').toLowerCase();
            let tag = VISION_OCR_LANGUAGE_TAGS.find(value => value.toLowerCase() === normalized);
            if (!tag) {
                if (normalized === 'zh' || normalized === 'zh-cn' || normalized === 'zh-sg' ||
                    normalized.startsWith('zh-hans')) tag = 'zh-Hans';
                else if (normalized === 'zh-tw' || normalized === 'zh-hk' ||
                    normalized === 'zh-mo' || normalized.startsWith('zh-hant')) tag = 'zh-Hant';
                else if (normalized === 'zh-yue' || normalized === 'yue-cn' ||
                    normalized === 'yue-hans-cn' || normalized.startsWith('yue-hans')) tag = 'yue-Hans';
                else if (normalized === 'yue-tw' || normalized === 'yue-hk' ||
                    normalized.startsWith('yue-hant')) tag = 'yue-Hant';
                else if (normalized === 'no') tag = 'no-NO';
                else if (normalized === 'nb') tag = 'nb-NO';
                else if (normalized === 'nn') tag = 'nn-NO';
                else {
                    const base = normalized.split('-')[0];
                    tag = VISION_OCR_LANGUAGE_TAGS.find(value =>
                        value.toLowerCase().split('-')[0] === base) || null;
                }
            }
            if (tag && !detected.includes(tag)) detected.push(tag);
        }
        return detected;
    }

    return {
        clamp, round, normalizeRect, rectPoints, boundsOfPoints, orderQuad,
        polygonArea, pointInPolygon, clipPolygonToRect, classifyTextRect,
        visionRectToImage, visionPointsToImage, unionRect, overlapWidth, estimateAlignment,
        estimateFontSize, estimateLineHeight, classifyTextHeightRole,
        isOcrTextAllowedForLanguages, isOcrTextBoxPlausible, groupObservations, mergeGroups,
        splitGroup, reportConfidence, sampleTextColor, rgbaToHex, colorDistance,
        computeCanvasFit, placementSettingsForRect, quadrilateralOutputSize, fitFontSizeToWidth,
        solveLinearSystem, homographyBetween, applyHomography, warpImageDataToQuad,
        fitBackground, filterScreenCandidates, mergeStackedScreenHalves, extendClippedScreenCandidate, detectScreenFromEdges,
        suggestScreenCornerRadius, completeClippedScreen, snapAspectEdge,
        refineScreenCandidate, measureScreenCornerRadius, visionOcrLanguagesForLocales,
        fitRotatedScreenEdges
    };
});
