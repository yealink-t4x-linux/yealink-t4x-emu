// SPDX-License-Identifier: AGPL-3.0-or-later
// End-to-end test of a running emulator, through the bridge as the page uses it: boots each
// model, checks the screen, keys, touch, the handset and sound, the profile tools and the
// bridge's refusal of other web pages. Saves each model's screen as a PNG.
//
//   node tests/e2e.mjs [http://localhost:8048]      (Node 22 or later; no packages)
//
// OUT (default tests/out) gets t48s.png, t46s.png and bridge.log. Exits 1 on the first failure.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';

const BASE = new URL(process.argv[2] || process.env.EMU_URL || 'http://localhost:8048');
const OUT = process.env.OUT || path.join(path.dirname(new URL(import.meta.url).pathname), 'out');
const BOOT_MS = +(process.env.BOOT_TIMEOUT_MS || 20 * 60 * 1000);   // the first start builds an image
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (what) => console.log(`ok   ${what}`);
function check(cond, what, detail = '') {
  if (cond) return ok(what);
  failures++;
  console.log(`FAIL ${what}${detail ? ': ' + detail : ''}`);
  throw new Error(what);
}

// ------------------------------------------------------------------ a page's view of the bridge
const em = {
  status: {}, profiles: [], images: [], hello: null, state: {}, log: [],
  frames: 0, audioBytes: 0, screen: null, w: 0, h: 0, waiters: new Set(),
};
function changed() { for (const w of [...em.waiters]) if (w.test()) { em.waiters.delete(w); w.resolve(); } }
function until(test, what, ms = 30000) {
  if (test()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const w = { test, resolve };
    em.waiters.add(w);
    setTimeout(() => { if (em.waiters.delete(w)) { failures++; console.log(`FAIL ${what}: not within ${ms / 1000} s`); reject(new Error(what)); } }, ms);
  });
}

let sock;
function send(o) { sock.send(JSON.stringify(o)); }

async function connect() {
  const url = `${BASE.protocol === 'https:' ? 'wss' : 'ws'}://${BASE.host}/ws`;
  for (let i = 0; ; i++) {
    try {
      sock = new WebSocket(url);
      sock.binaryType = 'arraybuffer';
      await new Promise((res, rej) => { sock.onopen = res; sock.onerror = () => rej(new Error('no connection')); });
      break;
    } catch (e) {
      if (i > 120) throw e;
      await sleep(1000);
    }
  }
  sock.onmessage = (e) => {
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data);
      if (m.t === 'status') em.status = m;
      else if (m.t === 'profiles') em.profiles = m.profiles;
      else if (m.t === 'images') em.images = m.images;
      else if (m.t === 'hello') { em.hello = m; em.w = m.w; em.h = m.h; em.screen = Buffer.alloc(m.w * m.h * 4); }
      else if (m.t === 'state') em.state = m.state;
      else if (m.t === 'log') { em.log.push(`${m.src.padEnd(6)} ${m.line}`); if (m.src === 'build' && /^(==|   \S)/.test(m.line)) console.log(`     build: ${m.line.trim()}`); }
      else if (m.t === 'logs') em.log.push(...m.lines.map((l) => `${l.src.padEnd(6)} ${l.line}`));
      else if (m.t === 'error') console.log(`     the bridge says: ${m.text}`);
    } else {
      const b = Buffer.from(e.data);
      if (b[0] === 1 && em.screen) {
        const x = b.readUInt16LE(1), y = b.readUInt16LE(3), w = b.readUInt16LE(5), h = b.readUInt16LE(7);
        const px = zlib.inflateRawSync(b.subarray(9));
        for (let r = 0; r < h; r++) px.copy(em.screen, ((y + r) * em.w + x) * 4, r * w * 4, (r + 1) * w * 4);
        em.frames++;
      } else if (b[0] === 2) em.audioBytes += b.length - 1;
    }
    changed();
  };
  sock.onclose = () => { console.log('     the bridge closed the connection'); };
}

// the screen as a PNG (the frames are 0x00RRGGBB, little-endian: B, G, R, 0)
function savePNG(file) {
  const { w, h, screen } = em;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = (y * w + x) * 4, d = y * (w * 3 + 1) + 1 + x * 3;
    raw[d] = screen[s + 2]; raw[d + 1] = screen[s + 1]; raw[d + 2] = screen[s];
  }
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b) => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const litPixels = () => { let n = 0; for (let i = 0; i < em.screen.length; i += 4) if (em.screen[i] | em.screen[i + 1] | em.screen[i + 2]) n++; return n; };

// a WebSocket upgrade as a browser would send it, with the Host and Origin given
function upgrade(host, origin) {
  return new Promise((res) => {
    const s = net.connect(+BASE.port || 80, BASE.hostname, () => s.write(
      `GET /ws HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${origin ? `Origin: ${origin}\r\n` : ''}\r\n`));
    s.once('data', (d) => { res(d.toString().split('\r\n')[0]); s.destroy(); });
    s.on('error', (e) => res(`error ${e.message}`));
  });
}

// ------------------------------------------------------------------ the tests
async function bootModel(model) {
  const prof = em.profiles.find((p) => p.model === model);
  check(prof, `a ${model} profile exists`);
  em.hello = null;
  em.frames = 0;
  send({ t: 'boot', profile: prof.id });
  await until(() => em.hello && em.hello.model === model && em.status.status === 'running' && em.status.profile === prof.id, `${model}: boots`, 60000);
  const want = model === 't48s' ? [800, 480, true] : [480, 272, false];
  check(em.w === want[0] && em.h === want[1], `${model}: screen ${want[0]}x${want[1]}`, `${em.w}x${em.h}`);
  check(!!em.hello.touch === want[2], `${model}: touch ${want[2] ? 'on' : 'off'}`);
  send({ t: 'refresh' });
  await until(() => em.frames > 0 && em.state.screen === 'idle', `${model}: draws the idle screen`);
  await sleep(500);
  check(litPixels() > 1000, `${model}: the screen has something on it`, `${litPixels()} lit pixels`);
  savePNG(path.join(OUT, `${model}.png`));
  ok(`${model}: screen saved as ${path.join(OUT, model + '.png')}`);

  // the launcher: a touch on Apps (T48S), the first soft key (T46S); X goes back
  const before = em.frames;
  if (model === 't48s') { send({ t: 'touch', s: 1, x: 115, y: 428 }); await sleep(80); send({ t: 'touch', s: 0, x: 115, y: 428 }); }
  else { send({ t: 'key', name: 'soft1', down: true }); await sleep(80); send({ t: 'key', name: 'soft1', down: false }); }
  await until(() => em.state.screen === 'launcher' && em.frames > before, `${model}: ${model === 't48s' ? 'a touch on Apps' : 'soft key 1'} opens the launcher`);
  ok(`${model}: ${model === 't48s' ? 'touch' : 'soft key'} opens the launcher`);
  send({ t: 'key', name: 'x', down: true }); await sleep(80); send({ t: 'key', name: 'x', down: false });
  await until(() => em.state.screen === 'idle', `${model}: X goes back to idle`);
  ok(`${model}: X goes back`);

  // the handset: dial tone on the handset route, as sound
  send({ t: 'audio', on: true });
  em.audioBytes = 0;
  send({ t: 'hook', off: true });
  await until(() => em.state.phone === 'dial' && em.state.audio_route === 'handset', `${model}: lifting the handset dials`);
  ok(`${model}: lifting the handset gives dial and the handset route`);
  await until(() => em.audioBytes > 16000 * 2 / 2, `${model}: half a second of dial tone arrives`, 10000);
  ok(`${model}: sound arrives (${em.audioBytes} bytes)`);
  send({ t: 'hook', off: false });
  await until(() => em.state.phone === 'idle', `${model}: replacing the handset ends it`);
  ok(`${model}: replacing the handset ends it`);
  send({ t: 'audio', on: false });
}

async function profileTools() {
  const n0 = em.profiles.length;
  const image = em.status.image;
  send({ t: 'profile', name: 'CI temp', model: 't46s', image, boot: false });
  await until(() => em.profiles.some((p) => p.name === 'CI temp'), 'a new profile appears');
  const p = em.profiles.find((q) => q.name === 'CI temp');
  check(p.model === 't46s' && p.image === image, 'it has the model and image asked for');
  send({ t: 'profile-copy', id: p.id });
  await until(() => em.profiles.some((q) => q.name === 'CI temp copy'), 'Duplicate makes a copy');
  ok('Duplicate makes a copy');
  const exp = await fetch(new URL(`profiles/${p.id}/export`, BASE));
  const tgz = Buffer.from(await exp.arrayBuffer());
  check(exp.ok && tgz[0] === 0x1f && tgz[1] === 0x8b, 'Export gives a .tar.gz', `HTTP ${exp.status}`);
  const imp = await fetch(new URL('profiles/import', BASE), { method: 'POST', body: tgz, headers: { Origin: BASE.origin } });
  const j = await imp.json();
  check(imp.ok && j.ok, 'Import makes a profile from it', JSON.stringify(j));
  const bad = await fetch(new URL('profiles/import', BASE), { method: 'POST', body: 'not a profile', headers: { Origin: BASE.origin } });
  check(bad.status === 400, 'Import refuses something else', `HTTP ${bad.status}`);
  for (const q of em.profiles.filter((x) => x.name.startsWith('CI temp'))) send({ t: 'profile-delete', id: q.id });
  await until(() => em.profiles.length === n0, 'Delete removes them');
  ok('Delete removes them');
}

async function security() {
  const host = BASE.host;
  check((await upgrade(host, BASE.origin)).includes(' 101 '), 'the page\'s own origin may connect');
  check((await upgrade(host, 'https://example.com')).includes(' 403 '), 'another site\'s page may not connect');
  check((await upgrade('example.com', 'http://example.com')).includes(' 403 '), 'a request for another host name is refused (DNS rebinding)');
  const r = await fetch(new URL('profiles/import', BASE), { method: 'POST', body: 'x', headers: { Origin: 'https://example.com' } });
  check(r.status === 403, 'another site may not import a profile', `HTTP ${r.status}`);
  const page = await fetch(BASE);
  check(page.ok && (await page.text()).includes('id="phone"'), 'the page is served');
}

// ------------------------------------------------------------------ run
try {
  await connect();
  ok(`connected to ${BASE.origin}`);
  console.log('     waiting for the first boot (the first start builds an image)...');
  await until(() => em.status.status === 'running' && !em.status.building, 'the emulator boots', BOOT_MS);
  ok(`running ${em.status.image}`);
  await security();
  for (const model of ['t48s', 't46s']) await bootModel(model);
  await profileTools();
} catch (e) {
  if (!failures) { failures++; console.log(`FAIL ${e.message}`); }
} finally {
  fs.writeFileSync(path.join(OUT, 'bridge.log'), em.log.join('\n') + '\n');
  console.log(failures ? `\n${failures} failure(s); the log is ${path.join(OUT, 'bridge.log')}` : '\nall passed');
  process.exit(failures ? 1 : 0);
}
