// Crockford Base32 ULID generator (D3 pattern ^[0-7][0-9A-HJKMNP-TV-Z]{25}$).
// Portable: uses the Web Crypto getRandomValues available in Node >= 19
// (globalThis.crypto) and in browsers/WKWebView.

const ENC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 32 chars, no I/L/O/U
const TIME_LEN = 10;  // 48-bit timestamp
const RAND_LEN = 16;  // 80-bit randomness

export function generateUlid(now = Date.now()) {
    const random = new Uint8Array(RAND_LEN);
    globalThis.crypto.getRandomValues(random);
    let id = '';
    let time = now;
    for (let i = 0; i < TIME_LEN; i++) {
        id = ENC[time % 32] + id;
        time = Math.floor(time / 32);
    }
    for (let i = 0; i < RAND_LEN; i++) {
        id += ENC[random[i] & 31];
    }
    return id;
}
