// Minimal valid PNG builder for filesystem-integrity tests.
import zlib from 'node:zlib';

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[n] = c;
}

function crc32(buf) {
    let c = 0xffffffff;
    for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
    return Buffer.concat([len, typeBuf, data, crc]);
}

/** Valid 8-bit RGB PNG of the given size, filled with one color row pattern. */
export function makePng(width, height) {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;  // bit depth
    ihdr[9] = 2;  // color type: truecolor RGB
    const rowSize = width * 3 + 1;
    const raw = Buffer.alloc(rowSize * height);
    for (let y = 0; y < height; y++) {
        raw[y * rowSize] = 0; // filter type: none
        for (let x = 0; x < width; x++) {
            const o = y * rowSize + 1 + x * 3;
            raw[o] = (x * 7) & 0xff;
            raw[o + 1] = (y * 5) & 0xff;
            raw[o + 2] = 128;
        }
    }
    const idat = zlib.deflateSync(raw);
    return Buffer.concat([
        signature,
        chunk('IHDR', ihdr),
        chunk('IDAT', idat),
        chunk('IEND', Buffer.alloc(0))
    ]);
}

/** Minimal JPEG with an SOF0 marker carrying given dimensions. */
export function makeJpeg(width, height) {
    const sof = Buffer.alloc(9);
    sof[0] = 0xff; sof[1] = 0xc0;            // SOF0
    sof.writeUInt16BE(8 + 5, 2);             // segment length
    sof[4] = 8;                              // precision
    sof.writeUInt16BE(height, 5);
    sof.writeUInt16BE(width, 7);
    sof[9] = 1;                              // 1 component
    const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x43, 0x00, ...Buffer.alloc(65, 0x10)]);
    return Buffer.concat([
        Buffer.from([0xff, 0xd8]),           // SOI
        dqt,
        sof,
        Buffer.from([0xff, 0xd9])            // EOI
    ]);
}
