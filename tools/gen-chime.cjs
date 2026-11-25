// Makes assets/chime.wav: our own two-note chime (E6 then A6, soft decay), 22.05 kHz mono 16-bit. Run: node tools/gen-chime.cjs
const fs = require('fs'), path = require('path');
const RATE = 22050, notes = [{ f: 1318.5, at: 0, len: 0.55 }, { f: 1760, at: 0.22, len: 0.8 }];
const n = Math.round(RATE * 1.1), pcm = new Float64Array(n);
for (const { f, at, len } of notes) for (let i = 0; i < Math.round(RATE * len); i++) {
  const t = i / RATE, k = Math.round(at * RATE) + i; if (k >= n) break;
  const env = Math.min(1, t / 0.008) * Math.exp(-t * 5.5);
  pcm[k] += env * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * f * 2 * t));
}
const buf = Buffer.alloc(44 + n * 2);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i] * 0.45)) * 32767), 44 + i * 2);
const out = path.join(__dirname, '..', 'assets', 'chime.wav'); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, buf); console.log(out, buf.length);
