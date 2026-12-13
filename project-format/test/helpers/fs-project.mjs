// Shared helper: the base test project extended with REAL binary images and
// matching hashes, so the full validation pipeline (including the
// filesystem layer) is green before a fixture mutates one aspect.

import crypto from 'node:crypto';
import { baseProject } from './make-project.mjs';
import { makePng } from './png.mjs';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function fsProject() {
    const files = baseProject();
    const capturePng = makePng(50, 100);
    const framePng = makePng(200, 400);
    files['Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/capture.json'].image =
        { path: 'img/screen.png', sha256: sha256(capturePng) };
    files['Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAD/asset.json'].screen =
        { x: 16, y: 32, width: 152, height: 320, cornerRadius: 24 };
    files['Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAD/asset.json'].image =
        { path: 'frame.png', sha256: sha256(framePng) };
    const binaries = {
        'Captures/home-01ARZ3NDEKTSV4RRFFQ69G5FAE/img/screen.png': capturePng,
        'Assets/frame-01ARZ3NDEKTSV4RRFFQ69G5FAD/frame.png': framePng
    };
    return { files, binaries };
}
