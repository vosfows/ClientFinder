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

function isInLetterPH(nx, ny) {
  // Normalized coordinates (0..1) for crisp geometric "PH" monogram centered in the tile
  // Letter P: x in [0.18..0.46], y in [0.27..0.73]
  const stroke = 0.08;
  const inP =
    (nx >= 0.18 && nx <= 0.18 + stroke && ny >= 0.27 && ny <= 0.73) ||
    (nx >= 0.18 && nx <= 0.44 && ny >= 0.27 && ny <= 0.27 + stroke) ||
    (nx >= 0.18 && nx <= 0.44 && ny >= 0.47 && ny <= 0.47 + stroke) ||
    (nx >= 0.37 && nx <= 0.45 && ny >= 0.27 && ny <= 0.55);

  // Letter H: x in [0.54..0.82], y in [0.27..0.73]
  const inH =
    (nx >= 0.54 && nx <= 0.54 + stroke && ny >= 0.27 && ny <= 0.73) ||
    (nx >= 0.74 && nx <= 0.74 + stroke && ny >= 0.27 && ny <= 0.73) ||
    (nx >= 0.54 && nx <= 0.82 && ny >= 0.46 && ny <= 0.46 + stroke);

  return inP || inH;
}

function insideRoundedSquare(nx, ny, radius = 0.22) {
  const cx = Math.max(radius, Math.min(1 - radius, nx));
  const cy = Math.max(radius, Math.min(1 - radius, ny));
  const dx = nx - cx;
  const dy = ny - cy;
  return dx * dx + dy * dy <= radius * radius;
}

export function generateBrandPng(size = 64) {
  const s = Math.max(16, Math.min(256, Math.round(Number(size) || 64)));
  const stride = s * 4 + 1;
  const raw = Buffer.alloc(stride * s);

  for (let y = 0; y < s; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // PNG filter type 0 (None)
    const ny = (y + 0.5) / s;

    for (let x = 0; x < s; x++) {
      const nx = (x + 0.5) / s;
      const offset = rowStart + 1 + x * 4;

      if (!insideRoundedSquare(nx, ny, 0.22)) {
        raw[offset] = 0;
        raw[offset + 1] = 0;
        raw[offset + 2] = 0;
        raw[offset + 3] = 0;
        continue;
      }

      if (isInLetterPH(nx, ny)) {
        raw[offset] = 255;
        raw[offset + 1] = 255;
        raw[offset + 2] = 255;
        raw[offset + 3] = 255;
        continue;
      }

      // Smooth teal diagonal gradient (#14B8A6 -> #0F766E -> #0B4F4A)
      const t = Math.min(1, Math.max(0, (nx + ny) / 2));
      raw[offset] = Math.round(20 * (1 - t) + 11 * t);
      raw[offset + 1] = Math.round(184 * (1 - t) + 102 * t);
      raw[offset + 2] = Math.round(166 * (1 - t) + 98 * t);
      raw[offset + 3] = 255;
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
