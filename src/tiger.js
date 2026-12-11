// Tiger hash (192 bit) and Base32, needed to log in to ADC hubs. The S-boxes are generated
// the way the Tiger paper defines them (about 0.1 s, once, the first time they are needed).

const M = 0xffffffffffffffffn;
const INIT = [0x0123456789abcdefn, 0xfedcba9876543210n, 0xf096a5b4c3b2e187n];
let T = null;

function schedule(x) {
  const not = (v) => v ^ M;
  x[0] = (x[0] - (x[7] ^ 0xa5a5a5a5a5a5a5a5n)) & M; x[1] ^= x[0]; x[2] = (x[2] + x[1]) & M;
  x[3] = (x[3] - (x[2] ^ ((not(x[1]) << 19n) & M))) & M; x[4] ^= x[3]; x[5] = (x[5] + x[4]) & M;
  x[6] = (x[6] - (x[5] ^ (not(x[4]) >> 23n))) & M; x[7] ^= x[6]; x[0] = (x[0] + x[7]) & M;
  x[1] = (x[1] - (x[0] ^ ((not(x[7]) << 19n) & M))) & M; x[2] ^= x[1]; x[3] = (x[3] + x[2]) & M;
  x[4] = (x[4] - (x[3] ^ (not(x[2]) >> 23n))) & M; x[5] ^= x[4]; x[6] = (x[6] + x[5]) & M;
  x[7] = (x[7] - (x[6] ^ 0x0123456789abcdefn)) & M;
}

function compress(block, st) {
  const x = []; for (let i = 0; i < 8; i++) x.push(block.readBigUInt64LE(i * 8));
  const v = [...st];
  const byte = (w, n) => Number((w >> BigInt(n * 8)) & 0xffn);
  const pass = (ia, ib, ic, mul) => {
    let [a, b, c] = [ia, ib, ic];
    for (let i = 0; i < 8; i++) {
      const w = v[c] ^= x[i];
      v[a] = (v[a] - (T[byte(w, 0)] ^ T[256 + byte(w, 2)] ^ T[512 + byte(w, 4)] ^ T[768 + byte(w, 6)])) & M;
      v[b] = ((v[b] + (T[768 + byte(w, 1)] ^ T[512 + byte(w, 3)] ^ T[256 + byte(w, 5)] ^ T[byte(w, 7)])) * mul) & M;
      [a, b, c] = [b, c, a];
    }
  };
  pass(0, 1, 2, 5n); schedule(x); pass(2, 0, 1, 7n); schedule(x); pass(1, 2, 0, 9n);
  st[0] ^= v[0]; st[1] = (v[1] - st[1]) & M; st[2] = (st[2] + v[2]) & M;
  // st[0]/[2] combine with the saved state; v holds the new state
}

function tables() {
  T = new Array(1024);
  for (let i = 0; i < 1024; i++) { let w = 0n; for (let c = 0; c < 8; c++) w = (w << 8n) | BigInt(i & 255); T[i] = w; }
  const st = [...INIT];
  const seed = Buffer.from('Tiger - A Fast New Hash Function, by Ross Anderson and Eli Biham', 'latin1');
  let abc = 2;
  for (let cnt = 0; cnt < 5; cnt++) {
    for (let i = 0; i < 256; i++) {
      for (let sb = 0; sb < 1024; sb += 256) {
        if (++abc === 3) { abc = 0; compress(seed, st); }
        for (let col = 0; col < 8; col++) {
          const sh = BigInt(col * 8); const mask = 0xffn << sh;
          const j = sb + Number((st[abc] >> sh) & 0xffn); const k = sb + i;
          const d = (T[k] ^ T[j]) & mask;
          T[k] ^= d; if (j !== k) T[j] ^= d; else T[k] ^= d;
        }
      }
    }
  }
}

function tiger(data) {
  if (!T) tables();
  const len = data.length;
  const buf = Buffer.alloc((Math.floor((len + 8) / 64) + 1) * 64);
  data.copy(buf); buf[len] = 1;
  buf.writeBigUInt64LE(BigInt(len) * 8n, buf.length - 8);
  const st = [...INIT];
  for (let o = 0; o < buf.length; o += 64) compress(buf.subarray(o, o + 64), st);
  const out = Buffer.alloc(24); st.forEach((w, i) => out.writeBigUInt64LE(w, i * 8));
  return out;
}

const A32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(b) {
  let out = ''; let acc = 0; let bits = 0;
  for (const x of b) { acc = ((acc << 8) | x) & 0xffff; bits += 8; while (bits >= 5) { bits -= 5; out += A32[(acc >> bits) & 31]; } }
  if (bits) out += A32[(acc << (5 - bits)) & 31];
  return out;
}
function b32dec(s) {
  const out = []; let acc = 0; let bits = 0;
  for (const ch of String(s)) { const v = A32.indexOf(ch); if (v < 0) continue; acc = ((acc << 5) | v) & 0xffff; bits += 5; if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
}

module.exports = { tiger, b32enc, b32dec };
