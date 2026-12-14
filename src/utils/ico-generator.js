import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function roundedSquareSignedDist(nx, ny, radius = 0.23, inset = 0.015) {
  const half = 0.5 - inset;
  const qx = Math.abs(nx - 0.5) - (half - radius);
  const qy = Math.abs(ny - 0.5) - (half - radius);
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - radius;
}

function isInsideMapPin(nx, ny) {
  // Modern teardrop map pin centered at (0.50, 0.435) with head radius 0.205 and smooth tip at y=0.79
  const cx = 0.5;
  const cy = 0.435;
  const r = 0.205;
  const tipY = 0.79;

  const dx = nx - cx;
  const dy = ny - cy;
  const d = Math.hypot(dx, dy);
  if (d <= r) return true;

  // Tangent taper from the lower half of the circle smoothly down to tipY
  if (ny > cy && ny <= tipY) {
    const h = tipY - cy;
    // Exact tangent y-offset on circle: y_t = cy + r^2 / h
    const sinTheta = r / h;
    const cosTheta = Math.sqrt(Math.max(0, 1 - sinTheta * sinTheta));
    const tanY = cy + r * sinTheta;
    const tanX = r * cosTheta;
    if (ny >= tanY) {
      const progress = (tipY - ny) / (tipY - tanY);
      const halfWidth = tanX * progress;
      if (Math.abs(dx) <= halfWidth) return true;
    }
  }
  return false;
}

function blendOver(dst, srcR, srcG, srcB, srcA) {
  const a = Math.max(0, Math.min(1, srcA));
  dst[0] = dst[0] * (1 - a) + srcR * a;
  dst[1] = dst[1] * (1 - a) + srcG * a;
  dst[2] = dst[2] * (1 - a) + srcB * a;
  dst[3] = Math.min(255, dst[3] + (255 - dst[3]) * a);
}

function sampleLogoPixel(nx, ny) {
  const sd = roundedSquareSignedDist(nx, ny, 0.23, 0.015);
  if (sd > 0) {
    return [0, 0, 0, 0];
  }

  // Deep obsidian-slate to dark-teal diagonal gradient (#0F172A -> #112A36 -> #0B4340)
  const t = Math.max(0, Math.min(1, (nx * 0.9 + ny * 1.1) / 2));
  let r;
  let g;
  let b;
  if (t < 0.55) {
    const u = t / 0.55;
    r = 15 * (1 - u) + 17 * u;
    g = 23 * (1 - u) + 42 * u;
    b = 42 * (1 - u) + 54 * u;
  } else {
    const u = (t - 0.55) / 0.45;
    r = 17 * (1 - u) + 11 * u;
    g = 42 * (1 - u) + 67 * u;
    b = 54 * (1 - u) + 64 * u;
  }
  const px = [r, g, b, 255];

  // Crisp subtle teal inner border rim
  if (sd > -0.028) {
    blendOver(px, 45, 212, 191, 0.34);
  }

  // Radar sweep wedge in upper-right quadrant
  const rdx = nx - 0.5;
  const rdy = ny - 0.5;
  const rDist = Math.hypot(rdx, rdy);
  const angle = Math.atan2(rdy, rdx); // -PI..PI, right=0, up=-PI/2
  if (rDist <= 0.34 && angle >= -1.0 && angle <= 0.02) {
    const sweepFade = (1 - rDist / 0.34) * ((angle + 1.0) / 1.02);
    blendOver(px, 45, 212, 191, 0.34 * sweepFade);
  }

  // Outer radar ring (r=0.33) & subtle inner ring (r=0.21)
  if (Math.abs(rDist - 0.33) <= 0.014) {
    blendOver(px, 45, 212, 191, 0.30);
  } else if (Math.abs(rDist - 0.215) <= 0.01) {
    blendOver(px, 45, 212, 191, 0.16);
  }

  // Upper-right "Lead Found" glowing ping dot at (0.742, 0.273)
  const pingDist = Math.hypot(nx - 0.742, ny - 0.273);
  if (pingDist <= 0.075) {
    blendOver(px, 45, 212, 191, 0.32 * (1 - pingDist / 0.075));
  }
  if (pingDist <= 0.042) {
    blendOver(px, 94, 234, 212, 1);
  }

  // Center white-to-ice-mint Map Pin
  if (isInsideMapPin(nx, ny)) {
    const pt = Math.max(0, Math.min(1, (ny - 0.23) / 0.56));
    const pr = 255 * (1 - pt) + 204 * pt;
    const pg = 255 * (1 - pt) + 251 * pt;
    const pb = 255 * (1 - pt) + 241 * pt;
    px[0] = pr;
    px[1] = pg;
    px[2] = pb;
    px[3] = 255;

    // Dark-teal pin cutout & bright teal center target core
    const coreDist = Math.hypot(nx - 0.5, ny - 0.435);
    if (coreDist <= 0.094) {
      px[0] = 15;
      px[1] = 41;
      px[2] = 51;
    }
    if (coreDist <= 0.045) {
      px[0] = 45;
      px[1] = 212;
      px[2] = 191;
    }
  }

  return px;
}

export function generateBrandPng(size = 64) {
  const s = Math.max(16, Math.min(256, Math.round(Number(size) || 64)));
  const stride = s * 4 + 1;
  const raw = Buffer.alloc(stride * s);

  // 2x2 supersampling for crisp anti-aliased edges at every icon size
  const subOffsets = [
    [0.25, 0.25],
    [0.75, 0.25],
    [0.25, 0.75],
    [0.75, 0.75],
  ];

  for (let y = 0; y < s; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // PNG filter type 0 (None)

    for (let x = 0; x < s; x++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      for (const [ox, oy] of subOffsets) {
        const [sr, sg, sb, sa] = sampleLogoPixel((x + ox) / s, (y + oy) / s);
        const w = sa / 255;
        rSum += sr * w;
        gSum += sg * w;
        bSum += sb * w;
        aSum += sa;
      }

      const offset = rowStart + 1 + x * 4;
      const avgA = aSum / 4;
      if (avgA <= 0.5) {
        raw[offset] = 0;
        raw[offset + 1] = 0;
        raw[offset + 2] = 0;
        raw[offset + 3] = 0;
      } else {
        const weightSum = aSum / 255;
        raw[offset] = Math.max(0, Math.min(255, Math.round(rSum / weightSum)));
        raw[offset + 1] = Math.max(0, Math.min(255, Math.round(gSum / weightSum)));
        raw[offset + 2] = Math.max(0, Math.min(255, Math.round(bSum / weightSum)));
        raw[offset + 3] = Math.max(0, Math.min(255, Math.round(avgA)));
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(s, 0);
  ihdr.writeUInt32BE(s, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function generateBrandIco(sizes = [32, 64, 256]) {
  const pngs = sizes.map((sz) => ({ size: sz, data: generateBrandPng(sz) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(pngs.length, 4);

  const entries = [];
  let offset = 6 + pngs.length * 16;
  for (const item of pngs) {
    const entry = Buffer.alloc(16);
    entry[0] = item.size >= 256 ? 0 : item.size;
    entry[1] = item.size >= 256 ? 0 : item.size;
    entry[2] = 0; // palette
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(item.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += item.data.length;
  }

  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}
