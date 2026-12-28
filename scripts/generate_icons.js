// Zero-dependency PNG icon generator for Voipify PWA (MIT)
// Generates crisp emerald rounded-square phone-wave icons at 192x192 and 512x512.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIcon(size, maskable = false) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const cy = size / 2;
  const pad = maskable ? 0 : size * 0.04;
  const rCorner = maskable ? 0 : size * 0.22;
  const innerSize = size - pad * 2;
  const half = innerSize / 2;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * (size * 4 + 1);
    raw[rowOffset] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x - cx);
      const dy = Math.abs(y - cy);
      let inside = dx <= half && dy <= half;
      if (inside && rCorner > 0) {
        const qx = dx - (half - rCorner);
        const qy = dy - (half - rCorner);
        if (qx > 0 && qy > 0 && qx * qx + qy * qy > rCorner * rCorner) {
          inside = false;
        }
      }

      const px = rowOffset + 1 + x * 4;
      if (!inside) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Deep slate background (#0f172a -> #064e3b radial subtle glow)
      const distNorm = Math.hypot(x - cx, y - cy) / (size * 0.55);
      const glow = Math.max(0, 1 - distNorm);
      let r = Math.round(11 + glow * 8);
      let g = Math.round(18 + glow * 64);
      let b = Math.round(35 + glow * 45);

      // Draw crisp emerald ring
      const d = Math.hypot(x - cx, y - cy);
      const ringOuter = size * (maskable ? 0.31 : 0.36);
      const ringInner = size * (maskable ? 0.25 : 0.295);
      if (d <= ringOuter && d >= ringInner) {
        r = 16;
        g = 185;
        b = 129;
      }

      // Draw stylized V / phone wave emblem in center
      const nx = (x - cx) / (size * (maskable ? 0.19 : 0.22));
      const ny = (y - cy) / (size * (maskable ? 0.19 : 0.22));
      // Rounded wave bars inside circle
      const barCenters = [-0.55, 0, 0.55];
      const barHeights = [0.42, 0.72, 0.42];
      for (let i = 0; i < 3; i++) {
        if (Math.abs(nx - barCenters[i]) < 0.16 && Math.abs(ny) < barHeights[i]) {
          r = 236;
          g = 253;
          b = 245;
        }
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon-192.png'), renderIcon(192, false));
fs.writeFileSync(path.join(outDir, 'icon-512.png'), renderIcon(512, false));
fs.writeFileSync(path.join(outDir, 'icon-maskable-512.png'), renderIcon(512, true));
console.log('Generated PNG icons in public/icons/');
