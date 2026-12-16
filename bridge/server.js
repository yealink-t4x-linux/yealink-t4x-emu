// SPDX-License-Identifier: AGPL-3.0-or-later
// The emulator's bridge: serves the page, carries the screen, keys, touch,
// lamps and sound between the browser and the emulated phone, and boots the
// image the page picks (builds of the firmware, made by scripts/build-image.sh).
//
//   node bridge/server.js        (in the container: see docker-compose.yml)
//
// Browser <-> bridge, one WebSocket at /ws:
//   binary from the bridge: [1][x,y,w,h u16 LE][deflate-raw of w*h u32 0x00RRGGBB]  a changed part of the screen
//                           [2][16 kHz mono s16le]                                  loudspeaker
//   binary to the bridge:   [3][16 kHz mono s16le]                                  microphone
//   text both ways: JSON, {"t": ...}; see onText() and the page's app.js.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const zlib = require('zlib');
const { spawn, execFile } = require('child_process');
const ws = require('./ws');

const PORT = +(process.env.PORT || 8048);
const HOME = process.env.T48_EMU_HOME || path.resolve(__dirname, '..');
const WEB = path.join(HOME, 'web');
const VAR = process.env.T48_EMU_VAR || '/var/lib/t48-emu';
const IMAGES = path.join(VAR, 'images');
const DATA = path.join(VAR, 'data');
const RUN = process.env.T48_EMU_RUN || '/run/t48-emu';
const FW_SRC = process.env.T48_FW_SRC || '/src/yealink-t48s';
const SCREEN_SOCK = path.join(RUN, 'screen.sock');
const AUDIO_SOCK = path.join(RUN, 'audio.sock');
const AUDIOD_DIR = path.join(RUN, 'audiod');
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const DEFAULT_IMAGE = 'working-copy';

for (const d of [IMAGES, DATA, RUN]) fs.mkdirSync(d, { recursive: true });

// ---------------------------------------------------------------- browsers
const clients = new Set();
let hello = null;       // the shell's last 'S'
let phoneState = {};    // the shell's last 'J'
const logLines = [];    // recent lines from the phone's programs and builds

function broadcast(o) { const s = JSON.stringify(o); for (const c of clients) c.text(s); }

function log(src, line) {
  const entry = { src, line };
  logLines.push(entry);
  if (logLines.length > 400) logLines.shift();
  broadcast({ t: 'log', ...entry });
}

// ---------------------------------------------------------------- the phone's programs
const sup = { image: null, procs: [], status: 'stopped', detail: '', building: null };

function status(s, detail = '') {
  sup.status = s;
  sup.detail = detail;
  broadcast({ t: 'status', status: s, detail, image: sup.image, building: sup.building && sup.building.name });
}

function lines(src, stream) {
  let rest = '';
  stream.on('data', (d) => {
    const parts = (rest + d.toString()).split('\n');
    rest = parts.pop();
    for (const l of parts) if (l) log(src, l);
  });
}

function stopPhone() {
  const procs = sup.procs;
  sup.procs = [];
  if (!procs.length) return Promise.resolve();
  return Promise.all(procs.map((p) => new Promise((res) => {
    if (p.exitCode !== null || p.signalCode !== null) return res();
    const t = setTimeout(() => p.kill('SIGKILL'), 3000);
    p.once('exit', () => { clearTimeout(t); res(); });
    p.kill('SIGTERM');
  })));
}

function readInfo(name) {
  try { return JSON.parse(fs.readFileSync(path.join(IMAGES, name, 'info.json'), 'utf8')); }
  catch { return null; }
}

function listImages() {
  let names = [];
  try { names = fs.readdirSync(IMAGES).filter((n) => NAME_RE.test(n)); } catch { /* none yet */ }
  return names.map(readInfo).filter(Boolean).sort((a, b) => (a.built < b.built ? 1 : -1));
}

async function boot(name) {
  if (!NAME_RE.test(name) || !readInfo(name)) { broadcast({ t: 'error', text: `No image called ${name}` }); return; }
  status('stopping');
  await stopPhone();
  sup.image = name;
  hello = null;
  phoneState = {};
  fs.writeFileSync(path.join(VAR, 'last-image'), name);

  const img = path.join(IMAGES, name);
  const data = path.join(DATA, name);   // each image keeps its own settings, history and installed apps
  for (const d of ['apps', 'appdata', 'config', 'state', 'access', 'https', 'bl/emu']) fs.mkdirSync(path.join(data, d), { recursive: true });
  const bl = path.join(data, 'bl/emu');
  if (!fs.existsSync(path.join(bl, 'max_brightness'))) {
    fs.writeFileSync(path.join(bl, 'max_brightness'), '255\n');
    fs.writeFileSync(path.join(bl, 'brightness'), '255\n');
    fs.writeFileSync(path.join(bl, 'bl_power'), '0\n');
  }
  fs.mkdirSync(AUDIOD_DIR, { recursive: true });
  for (const s of [SCREEN_SOCK, AUDIO_SOCK]) try { fs.unlinkSync(s); } catch { /* not there */ }

  const env = { ...process.env, T48_EMU_SCREEN: SCREEN_SOCK, T48_BACKLIGHT: path.join(data, 'bl') };
  const start = (src, file, args) => {
    const p = spawn(file, args, { env, cwd: data, stdio: ['ignore', 'pipe', 'pipe'] });
    lines(src, p.stdout);
    lines(src, p.stderr);
    p.on('exit', (code, sig) => {
      if (!sup.procs.includes(p)) return;   // stopped on purpose
      log('emu', `${src} ended (${sig || 'exit ' + code})`);
      if (src === 'shell') { stopPhone(); status('stopped', `the shell ended (${sig || 'exit ' + code})`); }
    });
    p.on('error', (e) => log('emu', `${src}: ${e.message}`));
    sup.procs.push(p);
    return p;
  };
  log('emu', `booting ${name}`);
  start('audiod', path.join(img, 'bin/t48-audiod'), ['--mic', 'web:' + AUDIO_SOCK, '--run-dir', AUDIOD_DIR]);
  await new Promise((r) => setTimeout(r, 300));
  // older builds know fewer options: pass only those this one's --help lists
  const sim = path.join(img, 'bin/t48-sim');
  const help = await new Promise((res) => execFile(sim, ['--help'], (e, o, er) => res(String(o) + String(er))));
  const args = [];
  const opt = (name, value) => { if (help.includes(name + ' ')) args.push(name, value); };
  opt('--apps', `${path.join(data, 'apps')}:${path.join(img, 'apps')}`);
  opt('--data', path.join(data, 'appdata'));
  opt('--config', path.join(data, 'config'));
  opt('--state', path.join(data, 'state'));
  opt('--access', path.join(data, 'access'));
  opt('--https', path.join(data, 'https'));
  opt('--audio', path.join(AUDIOD_DIR, 'ctl.sock'));
  start('shell', sim, args);
  status('running');
}

function build(name, ref) {
  if (sup.building) { broadcast({ t: 'error', text: `Already building ${sup.building.name}` }); return; }
  if (!NAME_RE.test(name)) { broadcast({ t: 'error', text: 'An image name is letters, digits, dots, dashes and underscores' }); return; }
  if (ref && !/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,199}$/.test(ref)) { broadcast({ t: 'error', text: 'That is not a ref' }); return; }
  const args = ref ? [name, ref] : [name];
  const p = spawn(path.join(HOME, 'scripts/build-image.sh'), args, { stdio: ['ignore', 'pipe', 'pipe'] });
  sup.building = { name, ref };
  status(sup.status, sup.detail);
  log('build', `building ${name} from ${ref || 'the working copy'}`);
  lines('build', p.stdout);
  lines('build', p.stderr);
  return new Promise((res) => p.on('exit', (code) => {
    sup.building = null;
    log('build', code === 0 ? `${name}: built` : `${name}: the build failed (exit ${code})`);
    broadcast({ t: 'images', images: listImages(), current: sup.image });
    status(sup.status, sup.detail);
    res(code === 0);
  }));
}

function refs(cb) {
  execFile('git', ['-C', FW_SRC, 'for-each-ref', '--sort=-creatordate', '--count=200',
    '--format=%(refname:short)\t%(objecttype)\t%(creatordate:short)', 'refs/heads', 'refs/tags', 'refs/remotes'],
  (err, out) => {
    if (err) return cb([]);
    cb(out.trim().split('\n').filter(Boolean).map((l) => {
      const [name, , date] = l.split('\t');
      return { name, date };
    }).filter((r) => !r.name.endsWith('/HEAD')));
  });
}

// ---------------------------------------------------------------- the shell's screen socket
let screenSock = null, screenBuf = Buffer.alloc(0);

function toShell(type, payload = Buffer.alloc(0)) {
  if (!screenSock) return;
  const h = Buffer.alloc(5);
  h.writeUInt32LE(payload.length + 1);
  h[4] = type.charCodeAt(0);
  screenSock.write(Buffer.concat([h, payload]));
}

function fromShell(type, p) {
  if (type === 'S') { hello = JSON.parse(p.toString()); broadcast({ t: 'hello', ...hello }); }
  else if (type === 'J') { phoneState = JSON.parse(p.toString()); broadcast({ t: 'state', state: phoneState }); }
  else if (type === 'F') {
    if (!clients.size) return;
    // synchronous, so parts reach the page in the order they were drawn
    const m = Buffer.concat([Buffer.from([1]), p.subarray(0, 8), zlib.deflateRawSync(p.subarray(8), { level: 1 })]);
    for (const c of clients) {
      if (c.stale) continue;
      if (c.buffered > 8 << 20) { c.stale = true; continue; }   // too slow: catch up with a whole screen later
      c.binary(m);
    }
  }
}

function connectScreen() {
  if (screenSock || !sup.procs.length) return;
  const s = net.connect(SCREEN_SOCK);
  s.on('connect', () => { screenSock = s; screenBuf = Buffer.alloc(0); log('emu', 'screen connected'); });
  s.on('data', (d) => {
    screenBuf = screenBuf.length ? Buffer.concat([screenBuf, d]) : d;
    while (screenBuf.length >= 4) {
      const len = screenBuf.readUInt32LE(0);
      if (screenBuf.length < 4 + len) break;
      const type = String.fromCharCode(screenBuf[4]);
      fromShell(type, screenBuf.subarray(5, 4 + len));
      screenBuf = screenBuf.subarray(4 + len);
    }
  });
  s.on('error', () => {});
  s.on('close', () => { if (screenSock === s) { screenSock = null; } });
}

// ---------------------------------------------------------------- the audio service's sound socket
let audioSock = null, audioRest = Buffer.alloc(0);

function connectAudio() {
  if (audioSock || !sup.procs.length) return;
  const s = net.connect(AUDIO_SOCK);
  s.on('connect', () => { audioSock = s; audioRest = Buffer.alloc(0); log('emu', 'sound connected'); });
  s.on('data', (d) => {
    let b = audioRest.length ? Buffer.concat([audioRest, d]) : d;
    const whole = b.length & ~1;
    audioRest = Buffer.from(b.subarray(whole));
    if (!whole) return;
    const m = Buffer.concat([Buffer.from([2]), b.subarray(0, whole)]);
    for (const c of clients) if (c.audio && c.buffered < 1 << 20) c.binary(m);
  });
  s.on('error', () => {});
  s.on('close', () => { if (audioSock === s) audioSock = null; });
}

setInterval(() => { connectScreen(); connectAudio(); }, 300);

// ---------------------------------------------------------------- what the page sends
function onText(c, s) {
  let m;
  try { m = JSON.parse(s); } catch { return; }
  const u8 = (v) => Buffer.from([v ? 1 : 0]);
  switch (m.t) {
    case 'key':
      if (typeof m.name === 'string' && m.name.length < 16) toShell('K', Buffer.concat([u8(m.down), Buffer.from(m.name)]));
      break;
    case 'touch': {
      const b = Buffer.alloc(5);
      b[0] = m.s & 3; b.writeUInt16LE(Math.max(0, m.x | 0) & 0xffff, 1); b.writeUInt16LE(Math.max(0, m.y | 0) & 0xffff, 3);
      toShell('T', b);
      break;
    }
    case 'hook': toShell('H', u8(m.off)); break;
    case 'refresh': toShell('R'); break;
    case 'audio': c.audio = !!m.on; break;
    case 'images': c.json({ t: 'images', images: listImages(), current: sup.image }); break;
    case 'refs': refs((r) => c.json({ t: 'refs', refs: r })); break;
    case 'boot': boot(String(m.name || '')); break;
    case 'build': build(String(m.name || ''), m.ref ? String(m.ref) : '').then((ok) => { if (ok && m.boot) boot(m.name); }); break;
    case 'stop': stopPhone().then(() => status('stopped', 'stopped from the page')); break;
    case 'delete': {
      const n = String(m.name || '');
      if (!NAME_RE.test(n) || n === sup.image) { c.json({ t: 'error', text: 'Cannot delete the running image' }); break; }
      fs.rmSync(path.join(IMAGES, n), { recursive: true, force: true });
      broadcast({ t: 'images', images: listImages(), current: sup.image });
      break;
    }
  }
}

function onBinary(c, b) {
  if (b[0] === 3 && audioSock && audioSock.writableLength < 16000) audioSock.write(b.subarray(1));
}

// ---------------------------------------------------------------- HTTP
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(WEB, path.normalize(p));
  if (!file.startsWith(WEB + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  });
});

server.on('upgrade', (req, socket) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') { socket.destroy(); return; }
  const c = ws.accept(req, socket);
  if (!c) return;
  clients.add(c);
  c.on('close', () => clients.delete(c));
  c.on('text', (s) => onText(c, s));
  c.on('binary', (b) => onBinary(c, b));
  c.on('drain', () => { if (c.stale) { c.stale = false; toShell('R'); } });
  c.json({ t: 'status', status: sup.status, detail: sup.detail, image: sup.image, building: sup.building && sup.building.name });
  c.json({ t: 'images', images: listImages(), current: sup.image });
  c.json({ t: 'logs', lines: logLines });
  if (hello) { c.json({ t: 'hello', ...hello }); c.json({ t: 'state', state: phoneState }); toShell('R'); }
});

server.listen(PORT, () => console.log(`t48 emulator on http://localhost:${PORT}/`));

// ---------------------------------------------------------------- at start: the last image, or build one
(async () => {
  let last = '';
  try { last = fs.readFileSync(path.join(VAR, 'last-image'), 'utf8').trim(); } catch { /* first start */ }
  if (last && readInfo(last)) return boot(last);
  const imgs = listImages();
  if (imgs.length) return boot(imgs[0].name);
  if (await build(DEFAULT_IMAGE, '')) boot(DEFAULT_IMAGE);
  else status('stopped', 'the first build failed: see the log');
})();

const bye = () => stopPhone().then(() => process.exit(0));
process.on('SIGTERM', bye);
process.on('SIGINT', bye);
