// Regression guard for the iPhone Duo folded canvas.
//
// The folded Duo canvas is NOT a plain rounded rectangle: the hinge edge has
// two small corners and the free edge has two large corners. This is applied
// as an alpha mask (canvas, thumbnails and exports all share it). The shape
// used to fall back to the symmetric "unfolded" silhouette when the canvas
// dimensions changed (e.g. from the frame-outer size to the App Store screen
// size 1398×2034), so these tests pin both the radius function and the
// screen-sized canvas dimensions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const appSource = fs.readFileSync(new URL('../../app.js', import.meta.url), 'utf8');

function extractFunction(source, name) {
    const start = source.indexOf('\nfunction ' + name + '(');
    assert.notEqual(start, -1, `app.js: function ${name}() not found`);
    const brace = source.indexOf('{', start);
    let depth = 0;
    for (let i = brace; i < source.length; i++) {
        if (source[i] === '{') depth++;
        else if (source[i] === '}' && --depth === 0) return source.slice(start + 1, i + 1);
    }
    throw new Error(`app.js: unbalanced braces in ${name}()`);
}

const canvasCornerRadii = new Function(
    extractFunction(appSource, 'canvasCornerRadii') + '\nreturn canvasCornerRadii;'
)();

const baseDeviceDimensionsFor = new Function(
    'state', 'deviceDimensions', 'getDuoFoldedForShot',
    extractFunction(appSource, 'baseDeviceDimensionsFor') + '\nreturn baseDeviceDimensionsFor;'
)(
    { customWidth: 1, customHeight: 1 },
    {},
    (shot) => !!(shot && shot.folded)
);

const SHORT = 1398; // folded screen short edge
const BIG = Math.round(SHORT * 0.1259); // folded free-edge radius (176)
const SMALL = Math.round(SHORT * 0.0172); // folded hinge radius (24)
const UNFOLDED = Math.round(2007 * 0.0807); // unfolded radius (162)

const placementCaptureDuoShape = new Function(
    extractFunction(appSource, 'placementCaptureDuoShape') + '\nreturn placementCaptureDuoShape;'
)();

const isDuoFoldedThumbSize = new Function(
    extractFunction(appSource, 'isDuoFoldedThumbSize') + '\nreturn isDuoFoldedThumbSize;'
)();

const shotCaptureLooksFoldedDuo = new Function(
    'getCaptureById', 'isDuoFoldedThumbSize',
    extractFunction(appSource, 'shotCaptureLooksFoldedDuo') + '\nreturn shotCaptureLooksFoldedDuo;'
)((id) => testCaptures.find((c) => c.id === id), isDuoFoldedThumbSize);
let testCaptures = [];

const materializeDuoFoldStatesFactory = new Function(
    'state', 'getDuoFoldedForShot', 'shotCaptureLooksFoldedDuo',
    extractFunction(appSource, 'materializeDuoFoldStates') + '\nreturn materializeDuoFoldStates;'
);
const materializeDuoFoldStates = (state, getDuoFoldedForShot, shotCaptureLooksFoldedDuo) =>
    materializeDuoFoldStatesFactory(state, getDuoFoldedForShot, shotCaptureLooksFoldedDuo)();

test('Duo folded portrait canvas keeps two small + two large corners', () => {
    const radii = canvasCornerRadii('iphone-duo', { width: 1398, height: 2034 });
    assert.deepEqual(radii, [SMALL, BIG, BIG, SMALL]);
    assert.equal(radii.filter((r) => r === SMALL).length, 2, 'two small hinge corners');
    assert.equal(radii.filter((r) => r === BIG).length, 2, 'two large free-edge corners');
});

test('Duo folded landscape canvas rotates the asymmetric silhouette', () => {
    assert.deepEqual(canvasCornerRadii('iphone-duo', { width: 2034, height: 1398 }), [SMALL, SMALL, BIG, BIG]);
});

test('Duo unfolded canvas rounds all four corners evenly', () => {
    assert.deepEqual(canvasCornerRadii('iphone-duo', { width: 2853, height: 2007 }), [UNFOLDED, UNFOLDED, UNFOLDED, UNFOLDED]);
    assert.deepEqual(canvasCornerRadii('iphone-duo', { width: 2007, height: 2853 }), [UNFOLDED, UNFOLDED, UNFOLDED, UNFOLDED]);
});

test('an explicit folded flag wins over the dimensions heuristic', () => {
    // The state heuristic must not be able to flip a folded shot back to the
    // symmetric silhouette, whatever dims the canvas currently has.
    const foldedBig = Math.round(2247 * 0.1259), foldedSmall = Math.round(2247 * 0.0172);
    assert.deepEqual(canvasCornerRadii('iphone-duo', { width: 2247, height: 3093 }, true), [foldedSmall, foldedBig, foldedBig, foldedSmall]);
    const eq = Math.round(1398 * 0.0807);
    assert.deepEqual(canvasCornerRadii('iphone-duo', { width: 1398, height: 2034 }, false), [eq, eq, eq, eq]);
});

test('other device classes never get the Duo silhouette', () => {
    assert.equal(canvasCornerRadii('iphone-di-large', { width: 1320, height: 2868 }), null);
});

test('Duo canvas dimensions equal the App Store screenshot size', () => {
    assert.deepEqual(baseDeviceDimensionsFor('iphone-duo', { folded: true }), { width: 1398, height: 2034 });
    assert.deepEqual(baseDeviceDimensionsFor('iphone-duo', { folded: false }), { width: 2853, height: 2007 });
});

test('the Duo canvas mask passes the shot fold state (not just dims)', () => {
    // Guard the wiring: updateCanvas must hand the shot's fold state to the
    // mask + wrapper radius so a canvas resize can never silently change shape.
    assert.match(appSource, /applyCanvasCornerMask\(ctx, state\.outputDevice, dims, duoFoldedForCanvas\)/);
    assert.match(appSource, /canvasCornerRadii\(state\.outputDevice, dims, duoFoldedForCanvas\)/);
});

test('frameless Duo captures get the real Duo screen shape in both fold states', () => {
    // What the screenshot itself must use — regardless of the placement's
    // cornerRadius setting.
    assert.equal(placementCaptureDuoShape({ deviceClass: 'none' }, { naturalWidth: 1398, naturalHeight: 2034 }), 'folded');
    assert.equal(placementCaptureDuoShape({ deviceClass: 'none' }, { naturalWidth: 2034, naturalHeight: 1398 }), 'folded');
    assert.equal(placementCaptureDuoShape({ deviceClass: 'none' }, { naturalWidth: 2853, naturalHeight: 2007 }), 'unfolded');
    assert.equal(placementCaptureDuoShape({ deviceClass: 'none' }, { naturalWidth: 2007, naturalHeight: 2853 }), 'unfolded');
    // Other sizes / real device placements keep the user's cornerRadius.
    assert.equal(placementCaptureDuoShape({ deviceClass: 'none' }, { naturalWidth: 1320, naturalHeight: 2868 }), null);
    assert.equal(placementCaptureDuoShape({ deviceClass: 'iphone-duo' }, { naturalWidth: 2853, naturalHeight: 2007 }), null);
});

test('frameless Duo placements infer folded from their capture-pool dimensions', () => {
    testCaptures = [
        { id: 'folded', width: 1398, height: 2034 },
        { id: 'unfolded', width: 2853, height: 2007 }
    ];
    const shotWithCapture = (id) => ({
        devices: [{ deviceClass: 'none', captures: { 'en-US': id } }],
        localizedImages: {}
    });
    assert.equal(shotCaptureLooksFoldedDuo(shotWithCapture('folded')), true);
    assert.equal(shotCaptureLooksFoldedDuo(shotWithCapture('unfolded')), false);
});

test('stale Duo folded=false values are healed without overriding a landscape choice', () => {
    const shots = [
        { duoFolded: false, orientation: 'portrait', foldedCapture: true },
        { duoFolded: false, orientation: 'landscape', foldedCapture: true },
        { duoFolded: false, orientation: 'portrait', foldedCapture: false },
        { duoFolded: undefined, orientation: 'portrait', foldedCapture: true }
    ];
    const state = { deviceGroups: { 'iphone-duo': { screenshots: shots } } };
    materializeDuoFoldStates(
        state,
        (shot) => !!shot.foldedCapture,
        (shot) => !!shot.foldedCapture
    );
    assert.deepEqual(shots.map((s) => s.duoFolded), [true, false, false, true]);
});

test('an explicit group Duo choice is not auto-healed', () => {
    const shots = [{ duoFolded: false, orientation: 'portrait', foldedCapture: true }];
    const state = { deviceGroups: { 'iphone-duo': { duoFolded: false, screenshots: shots } } };
    materializeDuoFoldStates(state, () => true, () => true);
    assert.equal(shots[0].duoFolded, false);
});

test('unfolded Duo screen shape is four equal corners (not the folded silhouette)', () => {
    assert.deepEqual(canvasCornerRadii('iphone-duo', { width: 2853, height: 2007 }, false), [UNFOLDED, UNFOLDED, UNFOLDED, UNFOLDED]);
});

test('Duo corner radii scale with the canvas short edge (canvas-size proof)', () => {
    // Radii are measured on the real screen aperture and must stay the same
    // SHAPE at any canvas size (1398×2034 today, scaled exports too).
    assert.deepEqual(canvasCornerRadii('iphone-duo', { width: 2796, height: 4068 }, true), [SMALL * 2, BIG * 2, BIG * 2, SMALL * 2]);
    const r = canvasCornerRadii('iphone-duo', { width: 2853, height: 2007 }, false);
    assert.equal(r[0], Math.round(2007 * 0.0807));
});
