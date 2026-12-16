// SPDX-License-Identifier: AGPL-3.0-or-later
// A PNG of the phone's screen, for the API's screenshot and the tests. The screen is w*h
// 32-bit pixels 0x00RRGGBB, little-endian (B, G, R, 0 in memory), as the shell sends them.
'use strict';
const zlib = require('zlib');

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(b) {
  let c = -1;
  for (const v of b) c = CRC[(c ^ v) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, c]);
}

function screenPNG(screen, w, h) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);   // filter byte 0 on each row, then RGB
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4, d = y * stride + 1 + x * 3;
      raw[d] = screen[s + 2];
      raw[d + 1] = screen[s + 1];
      raw[d + 2] = screen[s];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;   // bits per channel
  ihdr[9] = 2;   // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { screenPNG };
