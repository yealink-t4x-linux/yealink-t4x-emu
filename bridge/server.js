// SPDX-License-Identifier: AGPL-3.0-or-later
// The emulator's bridge: serves the page, carries the screen, keys, touch,
// lamps and sound between the browser and the emulated phone, and boots the
// profile the page picks. A profile is a phone: a model, the image it boots (the
// firmware built for a PC, which its CI publishes: scripts/get-image.sh) and its own data.
//
//   node bridge/server.js        (in the container: see docker-compose.yml)
//
// Browser <-> bridge, one WebSocket at /ws:
//   binary from the bridge: [1][x,y,w,h u16 LE][deflate-raw of w*h u32 0x00RRGGBB]  a changed part of the screen
//                           [2][16 kHz mono s16le]                                  loudspeaker
//   binary to the bridge:   [3][16 kHz mono s16le]                                  microphone
//   text both ways: JSON, {"t": ...}; every message is in docs/api.md.
// Scripts can use the same socket, or the HTTP API under /api/ (docs/api.md).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const zlib = require('zlib');
const { spawn } = require('child_process');
const ws = require('./ws');
const { screenPNG } = require('./png');

const PORT = +(process.env.PORT || 8048);
const HOME = process.env.T48_EMU_HOME || path.resolve(__dirname, '..');
const WEB = path.join(HOME, 'web');
const VAR = process.env.T48_EMU_VAR || '/var/lib/t48-emu';
const IMAGES = path.join(VAR, 'images');
const DATA = path.join(VAR, 'data');
const RUN = process.env.T48_EMU_RUN || '/run/t48-emu';
const SCREEN_SOCK = path.join(RUN, 'screen.sock');
const AUDIO_SOCK = path.join(RUN, 'audio.sock');
const AUDIOD_DIR = path.join(RUN, 'audiod');
const WEB_RUN = path.join(RUN, 'web');
const SIP_RUN = path.join(RUN, 'sip');
// kept by the shell while an app holds SIP accounts of its own; baresip then runs for them on a
// profile with no account of the phone's, as the phone's sip service does (T48_SIP_APPS, the
// firmware's docs/sip.md). Images from before it ignore it.
const APP_ACCOUNTS = path.join(RUN, 'app-accounts');           // baresip's run folder: its accounts, config and ctrl.sock          // t48-web's status file, which the shell watches for the pairing code
const APPLY = path.join(HOME, 'scripts/apply.sh');
const WEB_PORT = +(process.env.T48_EMU_WEB_PORT || 8049);   // where the host sees the phone's port 80
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
// images baked into the container (the Dockerfile downloads the pinned firmware's there):
// read-only, and shadowed by an image of the same name in IMAGES
const BUILTIN = process.env.T48_EMU_BUILTIN || path.join(HOME, 'images-builtin');
// where the firmware's releases are: "Get an image" lists those with an emulator image for this machine
const FW_GITHUB = process.env.T48_FW_GITHUB || 'yealink-t4x-linux/yealink-t4x-linux';
const ARCH = process.arch === 'arm64' ? 'arm64' : 'amd64';
const ASSET = `t48s-emu-linux-${ARCH}.tar.gz`;
// The emulator levels this bridge boots (the firmware's docs/emu-protocol.md): an image states its
// own in info.json, and one outside this range is listed but not booted.
const [LEVEL_MIN, LEVEL_MAX] = fs.readFileSync(path.join(HOME, 'scripts/emu-levels'), 'utf8').trim().split(/\s+/).map(Number);
const MODELS = ['t48s', 't46s'];

for (const d of [IMAGES, DATA, RUN]) fs.mkdirSync(d, { recursive: true });

// ---------------------------------------------------------------- browsers
const clients = new Set();
let hello = null;       // the shell's last 'S'
let phoneState = {};    // the shell's last 'J'
const logLines = [];    // recent lines from the phone's programs and downloads

function broadcast(o) { const s = JSON.stringify(o); for (const c of clients) c.text(s); }

function log(src, line) {
  const entry = { src, line };
  logLines.push(entry);
  if (logLines.length > 400) logLines.shift();
  broadcast({ t: 'log', ...entry });
}

// ---------------------------------------------------------------- the phone's programs
const sup = { profile: null, image: null, model: 't48s', procs: [], status: 'stopped', detail: '', getting: null, web: null, webTried: 0 };

function status(s, detail = '') {
  sup.status = s;
  sup.detail = detail;
  broadcast(statusMsg());
}

function statusMsg() {
  return { t: 'status', status: sup.status, detail: sup.detail, profile: sup.profile, image: sup.image, model: sup.model, getting: sup.getting && sup.getting.name };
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
  sup.startSip = null;   // baresip is not to be started again
  sup.sip = null;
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

// An image is a folder holding info.json: IMAGES/NAME, downloaded (scripts/get-image.sh); IMAGES/NAME/t48s-emu,
// built in a firmware checkout with emu/build.sh IMAGES/NAME (a local image); or BUILTIN/NAME.
function imageDir(name) {
  for (const d of [path.join(IMAGES, name), path.join(IMAGES, name, 't48s-emu'), path.join(BUILTIN, name)])
    if (fs.existsSync(path.join(d, 'info.json'))) return d;
  return path.join(IMAGES, name);
}

// info.json, and what the emulator makes of it: where it came from, and whether it boots here
function readInfo(name) {
  const dir = imageDir(name);
  let info;
  try { info = JSON.parse(fs.readFileSync(path.join(dir, 'info.json'), 'utf8')); } catch { return null; }
  let tag = '';
  try { tag = JSON.parse(fs.readFileSync(path.join(dir, 'source.json'), 'utf8')).tag || ''; } catch { /* built locally */ }
  const builtin = dir.startsWith(BUILTIN + path.sep), local = path.basename(dir) === 't48s-emu';
  const level = Number.isInteger(info.emu) ? info.emu : 0;
  const why = !level ? 'from before emulator images: too old for this emulator'
    : level < LEVEL_MIN ? `emulator level ${level}: too old for this emulator`
    : level > LEVEL_MAX ? `emulator level ${level}: needs a newer emulator`
    : info.arch && info.arch !== ARCH ? `built for ${info.arch}, this machine is ${ARCH}` : '';
  return { ...info, name, tag, builtin, local, ok: !why, why, desc: `${info.version || '?'}${local ? ', built here' : ''}` };
}

// the image a new phone boots: the newest built-in one, or else system-latest, downloaded
function defaultImage() {
  const b = listImages().filter((i) => i.builtin && i.ok)[0];
  return b ? { name: b.name, tag: b.tag } : { name: 'system-latest', tag: 'system-latest' };
}

// bytes on disk under a folder, links not followed
function treeSize(dir) {
  let total = 0;
  const walk = (d) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else try { total += fs.lstatSync(f).size; } catch { /* gone */ }
    }
  };
  walk(dir);
  return total;
}
const sizes = new Map();   // image name -> { built, size }: an image does not change until it is rebuilt

function listImages() {
  const names = new Set();
  for (const d of [IMAGES, BUILTIN]) try { for (const n of fs.readdirSync(d)) if (NAME_RE.test(n)) names.add(n); } catch { /* none */ }
  return [...names].map((n) => {
    const info = readInfo(n);
    if (!info) return null;
    let s = sizes.get(n);
    if (!s || s.built !== info.built) sizes.set(n, s = { built: info.built, size: treeSize(imageDir(n)) });
    return { ...info, size: s.size };
  }).filter(Boolean).sort((a, b) => (a.built < b.built ? 1 : -1));
}

function deleteImage(n) {
  fs.rmSync(path.join(IMAGES, n), { recursive: true, force: true });
  sizes.delete(n);
}

// ---------------------------------------------------------------- profiles
// A profile is one emulated phone: { id, name, model, image }. Its data (settings, history,
// installed apps and their files) is DATA/id, kept whichever image it boots, as a real phone
// keeps its data through a firmware update. The list is VAR/profiles.json.
const PROFILES = path.join(VAR, 'profiles.json');
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
let profiles = [];

function saveProfiles() {
  fs.writeFileSync(PROFILES + '.tmp', JSON.stringify(profiles, null, 2) + '\n');
  fs.renameSync(PROFILES + '.tmp', PROFILES);
  broadcast(profilesMsg());
}

function profilesMsg() { return { t: 'profiles', profiles, current: sup.profile }; }

function loadProfiles() {
  try { profiles = JSON.parse(fs.readFileSync(PROFILES, 'utf8')).filter((p) => ID_RE.test(p.id) && MODELS.includes(p.model)); return; }
  catch { /* first start, or from before profiles */ }
  // One profile per model, using the data each model had before profiles (DATA/t48s, DATA/t46s).
  let image = defaultImage().name;
  try { image = fs.readFileSync(path.join(VAR, 'last-image'), 'utf8').trim() || image; } catch { /* none */ }
  profiles = MODELS.map((m) => ({ id: m, name: m.toUpperCase(), model: m, image }));
  saveProfiles();
}

function profileId(name) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'phone';
  let id = base;
  for (let i = 2; profiles.some((p) => p.id === id); i++) id = `${base}-${i}`;
  return id;
}

// These answer { profile } or { error }, for the page's messages and the HTTP API alike.
function saveProfile(m) {
  const name = String(m.name || '').trim().slice(0, 40);
  const image = String(m.image || '');
  if (!name) return { error: 'A profile needs a name' };
  const info = NAME_RE.test(image) && readInfo(image);
  if (!info) return { error: `No image called ${image.slice(0, 40)}` };
  if (!info.ok) return { error: `${image} does not boot here: ${info.why}` };
  let p = m.id && profiles.find((q) => q.id === m.id);
  if (m.id && !p) return { error: `No profile ${String(m.id).slice(0, 40)}`, missing: true };
  if (p) {
    const changed = p.image !== image;
    p.name = name;
    p.image = image;
    saveProfiles();
    if (changed && sup.profile === p.id && sup.status === 'running') boot(p.id);   // the running phone moves to the new image
  } else {
    const model = String(m.model || '');
    if (!MODELS.includes(model)) return { error: `Pick a model: ${MODELS.join(' or ')}` };
    p = { id: profileId(name), name, model, image };
    profiles.push(p);
    saveProfiles();
    log('emu', `profile ${p.name} made: ${p.model}, ${p.image}`);
    if (m.boot) boot(p.id);
  }
  return { profile: p };
}

// a copy of a profile, data and all, to try something on without touching the original
function duplicateProfile(id) {
  const src = profiles.find((q) => q.id === id);
  if (!src) return { error: `No profile ${id}`, missing: true };
  const name = `${src.name} copy`.slice(0, 40);
  const p = { id: profileId(name), name, model: src.model, image: src.image };
  const from = path.join(DATA, src.id);
  if (fs.existsSync(from)) fs.cpSync(from, path.join(DATA, p.id), { recursive: true, verbatimSymlinks: true });
  profiles.push(p);
  saveProfiles();
  log('emu', `profile ${src.name} copied to ${p.name}`);
  return { profile: p };
}

// the profile stays; its data goes, so it starts as a new phone
function resetProfile(id) {
  const p = profiles.find((q) => q.id === id);
  if (!p) return { error: `No profile ${id}`, missing: true };
  if (sup.profile === id && sup.procs.length) return { error: `${p.name} is running: power it off first`, busy: true };
  fs.rmSync(path.join(DATA, id), { recursive: true, force: true });
  log('emu', `profile ${p.name}: data wiped`);
  return { profile: p };
}

// Export: a .tar.gz of profile.json (name, model, image) and data/. Import makes a new profile from one.
function exportProfile(res, id) {
  const p = profiles.find((q) => q.id === id);
  if (!p) { res.writeHead(404); res.end('no such profile'); return; }
  const tmp = fs.mkdtempSync(path.join(RUN, 'export-'));
  fs.writeFileSync(path.join(tmp, 'profile.json'), JSON.stringify({ name: p.name, model: p.model, image: p.image }, null, 2) + '\n');
  const data = path.join(DATA, id);
  fs.mkdirSync(data, { recursive: true });
  const tar = spawn('tar', ['-czf', '-', '-C', tmp, 'profile.json', '-C', data, '--transform', 's,^\\./,data/,', '.'], { stdio: ['ignore', 'pipe', 'pipe'] });
  res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${id}.t48profile.tar.gz"` });
  tar.stdout.pipe(res);
  lines('emu', tar.stderr);
  tar.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
}

const IMPORT_MAX = 1 << 30;
function importProfile(req, res) {
  const reply = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  const tmp = fs.mkdtempSync(path.join(DATA, '.import-'));
  const done = (err) => { fs.rmSync(tmp, { recursive: true, force: true }); if (err) reply(400, { error: err }); };
  // GNU tar keeps members inside tmp: it strips leading slashes and refuses names with ..
  const tar = spawn('tar', ['-xzf', '-', '-C', tmp, '--no-same-owner', '--no-same-permissions'], { stdio: ['pipe', 'ignore', 'pipe'] });
  let size = 0, errText = '';
  tar.stderr.on('data', (d) => { errText += d; });
  req.on('data', (d) => { size += d.length; if (size > IMPORT_MAX) { req.destroy(); tar.kill(); } });
  req.pipe(tar.stdin);
  tar.stdin.on('error', () => {});
  tar.on('exit', (code) => {
    if (size > IMPORT_MAX) return done('That file is too big');
    if (code !== 0) return done(`Not a profile export (${errText.trim().split('\n')[0] || 'tar failed'})`);
    let meta;
    try { meta = JSON.parse(fs.readFileSync(path.join(tmp, 'profile.json'), 'utf8')); } catch { return done('Not a profile export: no profile.json'); }
    if (!MODELS.includes(meta.model)) return done(`Unknown model ${String(meta.model).slice(0, 20)}`);
    const name = String(meta.name || 'Imported').trim().slice(0, 40) || 'Imported';
    let image = String(meta.image || '');
    const info = NAME_RE.test(image) && readInfo(image);
    const note = !info ? `its image ${image.slice(0, 40)} is not here` : !info.ok ? `its image ${image} does not boot here` : '';
    if (note) image = sup.image || (listImages().find((i) => i.ok) || {}).name || defaultImage().name;
    const p = { id: profileId(name), name, model: meta.model, image };
    const from = path.join(tmp, 'data');
    if (fs.existsSync(from)) fs.renameSync(from, path.join(DATA, p.id));
    else fs.mkdirSync(path.join(DATA, p.id), { recursive: true });
    profiles.push(p);
    saveProfiles();
    log('emu', `profile ${p.name} imported${note ? `; ${note}, so it boots ${image}` : ''}`);
    done();
    reply(200, { ok: true, id: p.id, note });
  });
}

function say(c, r) { if (r.error) c.json({ t: 'error', text: r.error }); }

function deleteProfile(id) {
  const p = profiles.find((q) => q.id === id);
  if (!p) return { error: `No profile ${id}`, missing: true };
  if (sup.profile === id && sup.procs.length) return { error: `${p.name} is running: power it off first`, busy: true };
  profiles = profiles.filter((q) => q !== p);
  fs.rmSync(path.join(DATA, id), { recursive: true, force: true });
  if (sup.profile === id) sup.profile = null;
  saveProfiles();
  log('emu', `profile ${p.name} deleted, with its data`);
  return { profile: p };
}

async function boot(id) {
  const prof = profiles.find((p) => p.id === id);
  if (!prof) { broadcast({ t: 'error', text: `No profile ${id}` }); return; }
  const name = prof.image, model = prof.model;
  const info = NAME_RE.test(name) && readInfo(name);
  if (!info) { broadcast({ t: 'error', text: `${prof.name} boots the image ${name}, which is not there: pick another for it` }); return; }
  if (!info.ok) { log('emu', `not booting ${name}: ${info.why}`); broadcast({ t: 'error', text: `${name} does not boot here (${info.why}): pick another image for ${prof.name}` }); return; }
  status('stopping');
  await stopPhone();
  sup.profile = prof.id;
  sup.image = name;
  sup.model = model;
  hello = null;
  phoneState = {};
  fs.writeFileSync(path.join(VAR, 'last-profile'), prof.id);
  broadcast(profilesMsg());

  const img = imageDir(name);
  const data = path.join(DATA, prof.id);
  sup.web = null;
  const fresh = !fs.existsSync(path.join(data, 'config'));
  for (const d of ['apps', 'appdata', 'config', 'state', 'access/keep', 'https', 'bl/emu']) fs.mkdirSync(path.join(data, d), { recursive: true });
  const bl = path.join(data, 'bl/emu');
  if (!fs.existsSync(path.join(bl, 'max_brightness'))) {
    fs.writeFileSync(path.join(bl, 'max_brightness'), '255\n');
    fs.writeFileSync(path.join(bl, 'brightness'), '255\n');
    fs.writeFileSync(path.join(bl, 'bl_power'), '0\n');
  }
  // a new phone starts at full brightness
  if (fresh && !fs.existsSync(path.join(data, 'config/screen'))) fs.writeFileSync(path.join(data, 'config/screen'), 'brightness=10\n');
  fs.mkdirSync(AUDIOD_DIR, { recursive: true });
  fs.rmSync(WEB_RUN, { recursive: true, force: true });
  fs.mkdirSync(WEB_RUN, { recursive: true, mode: 0o700 });
  for (const s of [SCREEN_SOCK, AUDIO_SOCK, APP_ACCOUNTS]) try { fs.unlinkSync(s); } catch { /* not there */ }

  // T48_HOST_BUILD: t48-app, started by the shell or t48-web, has scripts/app-build.sh compile each
  // app it installs for this PC, against this image's SDK
  const env = { ...process.env, T48_BACKLIGHT: path.join(data, 'bl'),
    T48_HOST_BUILD: path.join(HOME, 'scripts/app-build.sh'), T48_EMU_IMAGE: img, T48_EMU_CACHE: path.join(VAR, 'cache'),
    T48_SIP_APPS: APP_ACCOUNTS };
  sup.env = env;
  const start = sup.start = (src, file, args, more = {}) => {
    const p = spawn(file, args, { env: { ...env, ...more }, cwd: data, stdio: ['ignore', 'pipe', 'pipe'] });
    lines(src, p.stdout);
    lines(src, p.stderr);
    p.on('exit', (code, sig) => {
      if (!sup.procs.includes(p)) return;   // stopped on purpose
      if (src === 'web') { sup.procs = sup.procs.filter((q) => q !== p); sup.web = null; log('emu', `the web setup page stopped (${sig || 'exit ' + code})`); broadcastWeb(); return; }
      if (src === 'sip') { sipEnded(p, code, sig); return; }
      log('emu', `${src} ended (${sig || 'exit ' + code})`);
      if (src === 'shell') { stopPhone(); status('stopped', `the shell ended (${sig || 'exit ' + code})`); }
    });
    p.on('error', (e) => log('emu', `${src}: ${e.message}`));
    sup.procs.push(p);
    return p;
  };
  log('emu', `booting ${prof.name}: ${name} (${info.desc}) as the ${model.toUpperCase()}`);
  // how each program is started: the firmware's docs/emu-protocol.md, emulator levels 1 and 2 (level 2 adds only bin/t48-tls, which the shell finds itself)
  start('audiod', path.join(img, 'bin/t48-audiod'), ['--backend', 'web:' + AUDIO_SOCK, '--run-dir', AUDIOD_DIR]);
  // SIP: baresip with the firmware's modules, started by the firmware's own t48-sip from the
  // profile's accounts (config/sip, sip2...), its call audio through the audio service
  sup.startSip = null;
  const sipDir = path.join(img, 'bin/sip');
  if (fs.existsSync(path.join(sipDir, 'baresip'))) {
    fs.rmSync(SIP_RUN, { recursive: true, force: true });
    fs.mkdirSync(SIP_RUN, { recursive: true, mode: 0o700 });
    const conf = path.join(RUN, 'sip.config');
    fs.writeFileSync(conf, fs.readFileSync(path.join(sipDir, 'config'), 'utf8') + `\nt48audio_socket\t\t${path.join(AUDIOD_DIR, 'call.sock')}\n`);
    sup.sip = { proc: null, data, at: 0, tries: 0, waitFor: null };
    sup.startSip = () => {
      sup.sip.at = Date.now();
      sup.sip.proc = start('sip', path.join(sipDir, 't48-sip'), [], {
        T48_SIP_SETTINGS: path.join(data, 'config/sip'), T48_SIP_CONFIG: conf, T48_SIP_RUN: SIP_RUN,
        T48_SIP_CERTS: path.join(data, 'config/certs'), T48_SIP_E2E: path.join(data, 'config/e2e'),
        BARESIP: path.join(sipDir, 'baresip'),
      });
    };
  } else log('emu', `${name} has no baresip: no calls`);
  await new Promise((r) => setTimeout(r, 300));
  const args = ['--emu', SCREEN_SOCK, '--model', model,
    '--apps', `${path.join(data, 'apps')}:${path.join(img, 'apps')}`, '--data', path.join(data, 'appdata'),
    '--config', path.join(data, 'config'), '--state', path.join(data, 'state'), '--access', path.join(data, 'access'),
    '--https', path.join(data, 'https'), '--audio', path.join(AUDIOD_DIR, 'ctl.sock'), '--apply', APPLY, '--web', WEB_RUN];
  if (sup.startSip) args.push('--sip', path.join(SIP_RUN, 'ctrl.sock'));
  start('shell', path.join(img, 'bin/t48-sim'), args);
  status('running');
  log('emu', `${prof.name} booted (${name}, ${sup.model.toUpperCase()})`);
}

// Get an image: one the firmware's CI published, downloaded and checked by scripts/get-image.sh
function getImage(name, tag) {
  if (sup.getting) { broadcast({ t: 'error', text: `Already getting ${sup.getting.name}` }); return Promise.resolve(false); }
  if (!NAME_RE.test(name)) { broadcast({ t: 'error', text: 'An image name is letters, digits, dots, dashes and underscores' }); return Promise.resolve(false); }
  if (!NAME_RE.test(tag)) { broadcast({ t: 'error', text: 'That is not a firmware release' }); return Promise.resolve(false); }
  const p = spawn(path.join(HOME, 'scripts/get-image.sh'), [name, tag], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, T48_EMU_IMAGES: IMAGES } });
  sup.getting = { name, tag };
  status(sup.status, sup.detail);
  log('get', `getting ${name}: the firmware's ${tag}`);
  lines('get', p.stdout);
  lines('get', p.stderr);
  return new Promise((res) => p.on('exit', (code) => {
    sup.getting = null;
    sizes.delete(name);
    if (code !== 0) log('get', `${name}: not got (exit ${code})`);
    broadcast({ t: 'images', images: listImages(), current: sup.image });
    status(sup.status, sup.detail);
    res(code === 0);
  }));
}

// What the page offers to get: the firmware's releases on GitHub that carry an emulator image
// for this machine, newest first (fetched at most every ten minutes; GITHUB_TOKEN, if set,
// raises GitHub's limit). system-latest, the newest build of main, is a pre-release.
let ghReleases = { at: 0, list: [] };
async function releases() {
  if (Date.now() - ghReleases.at < 10 * 60 * 1000) return ghReleases.list;
  try {
    const r = await fetch(`https://api.github.com/repos/${FW_GITHUB}/releases?per_page=50`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 't48-emulator', ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`GitHub: ${r.status}`);
    ghReleases = { at: Date.now(), list: (await r.json())
      .filter((x) => !x.draft && (x.assets || []).some((a) => a.name === ASSET))
      .map((x) => ({ tag: x.tag_name, label: `${x.tag_name}${x.prerelease ? ' (testing)' : ''}`, date: (x.published_at || '').slice(0, 10) })) };
  } catch (e) {
    log('emu', `cannot list the firmware's releases on GitHub (${e.message})`);
    ghReleases.at = Date.now() - 9 * 60 * 1000;   // try again in a minute
  }
  return ghReleases.list;
}

// ---------------------------------------------------------------- SIP: baresip, as runit runs it on the phone
// t48-sip starts when the profile has SIP accounts (config/sip, sip2...) or an app holds some
// (APP_ACCOUNTS). One that ends at once (no usable account) waits until either changes; one that ran and stopped (apply.sh
// stops it when they change; or a crash) starts again, backing off to 30 s between tries.
function sipSettings(data) {
  let files = [];
  try {
    files = fs.readdirSync(path.join(data, 'config')).filter((f) => /^sip([1-9]|1[0-6])?$/.test(f))
      .map((f) => `${f}:${fs.statSync(path.join(data, 'config', f)).mtimeMs}`).sort();
  } catch { /* no config yet */ }
  if (fs.existsSync(APP_ACCOUNTS)) files.push('apps');
  return files.join(',');
}

function sipEnded(p, code, sig) {
  sup.procs = sup.procs.filter((q) => q !== p);
  if (!sup.sip || sup.sip.proc !== p) return;
  sup.sip.proc = null;
  const quick = Date.now() - sup.sip.at < 3000 && code !== null;
  if (quick) { sup.sip.waitFor = sipSettings(sup.sip.data); log('emu', 'baresip did not start: it starts again when the SIP settings change or an app holds an account'); }
  else { sup.sip.waitFor = null; sup.sip.tries++; log('emu', `baresip stopped (${sig || 'exit ' + code}): starting it again`); }
}

function watchSip() {
  const s = sup.sip;
  if (!s || !sup.startSip || s.proc || sup.status !== 'running') return;
  const now = sipSettings(s.data);
  if (!now) return;                                  // no accounts: nothing to run
  if (s.waitFor !== null && now === s.waitFor) return;   // the same settings that failed
  const backoff = s.waitFor === null && s.tries ? Math.min(30000, 1000 * 2 ** (s.tries - 1)) : 0;
  if (Date.now() - s.at < backoff) return;
  if (s.waitFor !== null) s.tries = 0;
  s.waitFor = null;
  sup.startSip();
}
setInterval(watchSip, 1000);

// ---------------------------------------------------------------- the phone's web setup page
// On the phone, turning Web setup on at Settings, Access makes t48-apply start t48-web under
// runit. Here the bridge does it: it watches the access settings and starts t48-web when they say
// web=on. t48-web leaves by itself when they say off.
function webWanted(data) {
  try { return /^web=on$/m.test(fs.readFileSync(path.join(data, 'config/access'), 'utf8')); } catch { return false; }
}

function webInfo() {
  let url = '';
  try { url = (fs.readFileSync(path.join(WEB_RUN, 'status'), 'utf8').match(/^url=(.*)$/m) || [])[1] || ''; } catch { /* not yet */ }
  return { t: 'web', running: !!sup.web, port: WEB_PORT, phoneUrl: url, available: !!sup.image && fs.existsSync(path.join(imageDir(sup.image), 'bin/t48-web')) };
}
let lastWeb = '';
function broadcastWeb() { const w = webInfo(); const j = JSON.stringify(w); if (j !== lastWeb) { lastWeb = j; broadcast(w); } }

function watchWeb() {
  if (sup.status !== 'running' || !sup.image || !sup.start) return broadcastWeb();
  const img = imageDir(sup.image), data = path.join(DATA, sup.profile);
  const bin = path.join(img, 'bin/t48-web');
  if (!sup.web && webWanted(data) && fs.existsSync(bin) && Date.now() - sup.webTried > 5000) {
    sup.webTried = Date.now();
    log('emu', 'web setup turned on at the phone: starting t48-web');
    sup.web = sup.start('web', bin, [
      '--config', path.join(data, 'config'), '--state', path.join(data, 'state'),
      '--apps', `${path.join(data, 'apps')}:${path.join(img, 'apps')}`, '--data', path.join(data, 'appdata'),
      '--apply', APPLY, '--app', path.join(img, 'bin/t48-app'),
      '--access', path.join(data, 'access'), '--keys', path.join(data, 'access/keep'),
      '--run', WEB_RUN, '--https', path.join(data, 'https'),
    ]);
  }
  broadcastWeb();
}
setInterval(watchWeb, 1000);

// ---------------------------------------------------------------- the shell's screen socket
let screenSock = null, screenBuf = Buffer.alloc(0);

function toShell(type, payload = Buffer.alloc(0)) {
  if (!screenSock) return;
  const h = Buffer.alloc(5);
  h.writeUInt32LE(payload.length + 1);
  h[4] = type.charCodeAt(0);
  screenSock.write(Buffer.concat([h, payload]));
}

// the bridge's own copy of the screen, for the API's screenshot
let fb = null;

function fromShell(type, p) {
  if (type === 'S') { hello = JSON.parse(p.toString()); fb = Buffer.alloc(hello.w * hello.h * 4); broadcast({ t: 'hello', ...hello }); }
  else if (type === 'J') { phoneState = JSON.parse(p.toString()); broadcast({ t: 'state', state: phoneState }); stateChanged(); }
  else if (type === 'F') {
    if (fb && hello) {
      const x = p.readUInt16LE(0), y = p.readUInt16LE(2), w = p.readUInt16LE(4), h = p.readUInt16LE(6);
      if (x + w <= hello.w && y + h <= hello.h && p.length >= 8 + w * h * 4)
        for (let r = 0; r < h; r++) p.copy(fb, ((y + r) * hello.w + x) * 4, 8 + r * w * 4, 8 + (r + 1) * w * 4);
    }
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
    case 'releases': releases().then((list) => c.json({ t: 'releases', releases: list })); break;
    case 'profiles': c.json(profilesMsg()); break;
    case 'boot': boot(String(m.profile || '')); break;
    case 'profile': say(c, saveProfile(m)); break;
    case 'profile-delete': say(c, deleteProfile(String(m.id || ''))); break;
    case 'profile-copy': say(c, duplicateProfile(String(m.id || ''))); break;
    case 'profile-reset': say(c, resetProfile(String(m.id || ''))); break;
    case 'get': {
      const tag = String(m.tag || ''), name = String(m.name || tag), on = m.boot ? profiles.find((p) => p.id === m.boot) : null;
      getImage(name, tag).then((ok) => {
        if (!ok) return;
        if (on) { on.image = name; saveProfiles(); boot(on.id); }                                         // "boot it on this phone"
        else if (sup.image === name && sup.status === 'running' && sup.profile) boot(sup.profile);   // a newer copy of what is running
      });
      break;
    }
    case 'reboot': if (sup.profile) boot(sup.profile); break;
    case 'stop': stopPhone().then(() => status('stopped', 'stopped from the page')); break;
    case 'delete': {
      const n = String(m.name || '');
      if (!NAME_RE.test(n) || n === sup.image) { c.json({ t: 'error', text: 'Cannot delete the running image' }); break; }
      if (!fs.existsSync(path.join(IMAGES, n))) { c.json({ t: 'error', text: `${n} is built into the emulator and stays` }); break; }
      const users = profiles.filter((p) => p.image === n).map((p) => p.name);
      if (users.length) { c.json({ t: 'error', text: `${n} is the image of ${users.join(', ')}: give ${users.length > 1 ? 'them' : 'it'} another first` }); break; }
      deleteImage(n);
      broadcast({ t: 'images', images: listImages(), current: sup.image });
      break;
    }
    case 'delete-unused': {
      // every image no profile boots, other than the one running and the one being built
      const gone = listImages().filter((i) => !i.builtin).map((i) => i.name)
        .filter((n) => n !== sup.image && !(sup.getting && sup.getting.name === n) && !profiles.some((p) => p.image === n));
      for (const n of gone) deleteImage(n);
      if (gone.length) log('emu', `deleted unused images: ${gone.join(', ')}`);
      broadcast({ t: 'images', images: listImages(), current: sup.image });
      break;
    }
  }
}

function onBinary(c, b) {
  if (b[0] === 3 && audioSock && audioSock.writableLength < 16000) audioSock.write(b.subarray(1));
}

// ---------------------------------------------------------------- the HTTP API (docs/api.md)
// For scripts, tests and agents: the phone's state, keys, touch, the handset, boot and power,
// and the screen as a PNG. The same Host check as everything else; a POST must be JSON and,
// from a browser, from this page, so another site cannot send one.
const stateWaiters = new Set();
function stateChanged() { for (const w of [...stateWaiters]) if (w.test()) { stateWaiters.delete(w); w.done(true); } }
function waitState(test, ms) {
  if (test()) return Promise.resolve(true);
  return new Promise((done) => {
    const w = { test, done };
    stateWaiters.add(w);
    setTimeout(() => { if (stateWaiters.delete(w)) done(false); }, ms);
  });
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const APP_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// the image's own t48-app on the running profile, with the phone's environment: what it prints
// goes to the log as 'app', and the answer is its last line
function appCommand(args) {
  const img = imageDir(sup.image), data = path.join(DATA, sup.profile);
  const p = spawn(path.join(img, 'bin/t48-app'), ['--apps', `${path.join(data, 'apps')}:${path.join(img, 'apps')}`,
    '--config', path.join(data, 'config'), '--data', path.join(data, 'appdata'), '--state', path.join(data, 'state'), ...args],
  { env: sup.env, cwd: data, stdio: ['ignore', 'pipe', 'pipe'] });
  let last = '';
  const keep = (d) => { const l = d.toString().trim().split('\n').filter(Boolean).pop(); if (l) last = l.replace(/^t48-app: /, ''); };
  p.stdout.on('data', keep);
  p.stderr.on('data', keep);
  lines('app', p.stdout);
  lines('app', p.stderr);
  return new Promise((res) => p.on('exit', (code) => res({ ok: code === 0, last })));
}
const KEY_RE = /^[a-z0-9]{1,15}$/;

function apiStatus() {
  return {
    status: sup.status, detail: sup.detail, profile: sup.profile, image: sup.image, model: sup.model,
    getting: sup.getting && sup.getting.name,
    screen: hello ? { w: hello.w, h: hello.h, touch: !!hello.touch } : null,
    state: phoneState,
  };
}

function readJSON(req) {
  return new Promise((res, rej) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > 65536) { rej(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { res(b ? JSON.parse(b) : {}); } catch { rej(new Error('not JSON')); } });
  });
}

async function api(req, res, p) {
  const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o) + '\n'); };
  const bad = (text) => send(400, { error: text });
  if (req.method === 'DELETE' && !originOK(req)) return send(403, { error: 'not from this page' });
  if (req.method === 'POST') {
    if (!originOK(req)) return send(403, { error: 'not from this page' });
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return send(415, { error: 'send JSON (Content-Type: application/json)' });
  }
  let m = {};
  if (req.method === 'POST') { try { m = await readJSON(req); } catch (e) { return bad(e.message); } }
  const q = new URL(req.url, 'http://x').searchParams;
  const running = () => sup.status === 'running' && hello;
  const route = `${req.method} ${p}`;
  switch (route) {
    case 'GET /api/status': return send(200, apiStatus());
    case 'GET /api/profiles': return send(200, { profiles, current: sup.profile });
    case 'GET /api/images': return send(200, { images: listImages(), current: sup.image });
    case 'GET /api/releases': return send(200, { releases: await releases() });
    case 'POST /api/images': {
      // get one the firmware published: {"tag": "system-latest"}, and optionally a name for it
      const tag = String(m.tag || ''), name = String(m.name || tag);
      if (!NAME_RE.test(tag)) return bad('tag: a firmware release, as GET /api/releases lists them');
      if (!NAME_RE.test(name)) return bad('name: letters, digits, dots, dashes and underscores');
      if (sup.getting) return send(409, { error: `already getting ${sup.getting.name}` });
      const ok = await getImage(name, tag);
      return ok ? send(200, { image: readInfo(name) }) : send(502, { error: `could not get ${tag}: see GET /api/log` });
    }
    case 'GET /api/log': return send(200, { lines: logLines.slice(-Math.min(400, Math.max(1, +q.get('n') || 100))) });
    case 'GET /api/screenshot.png': {
      if (!running() || !fb) return send(409, { error: 'the phone is off' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return res.end(screenPNG(fb, hello.w, hello.h));
    }
    case 'GET /api/wait': {
      // until every query parameter but timeout equals the phone's state: ?screen=launcher&timeout=5000
      const want = [...q].filter(([k]) => k !== 'timeout');
      const ok = await waitState(() => want.every(([k, v]) => String(phoneState[k]) === v), Math.min(60000, +q.get('timeout') || 10000));
      return send(ok ? 200 : 408, { matched: ok, state: phoneState });
    }
    case 'POST /api/key': {
      const name = String(m.name || '');
      if (!KEY_RE.test(name)) return bad('name: a key, as the firmware names it (0-9, star, hash, up, ok, x, speaker, soft1...)');
      if (!running()) return send(409, { error: 'the phone is off' });
      const action = m.action || 'press';
      const key = (down) => toShell('K', Buffer.concat([Buffer.from([down ? 1 : 0]), Buffer.from(name)]));
      if (action === 'down') key(true);
      else if (action === 'up') key(false);
      else if (action === 'press') { key(true); await pause(Math.min(10000, Math.max(20, +m.ms || 100))); key(false); }
      else return bad('action: press, down or up');
      return send(200, { ok: true });
    }
    case 'POST /api/touch': {
      if (!running()) return send(409, { error: 'the phone is off' });
      if (!hello.touch) return send(409, { error: 'this model has no touchscreen' });
      const x = Math.round(+m.x), y = Math.round(+m.y);
      if (!(x >= 0 && y >= 0 && x < hello.w && y < hello.h)) return bad(`x, y: a point on the ${hello.w}x${hello.h} screen`);
      const t = (st, tx, ty) => { const b = Buffer.alloc(5); b[0] = st; b.writeUInt16LE(tx, 1); b.writeUInt16LE(ty, 3); toShell('T', b); };
      const action = m.action || 'tap';
      if (action === 'down') t(1, x, y);
      else if (action === 'move') t(2, x, y);
      else if (action === 'up') t(0, x, y);
      else if (action === 'tap') { t(1, x, y); await pause(Math.min(10000, Math.max(20, +m.ms || 80))); t(0, x, y); }
      else return bad('action: tap, down, move or up');
      return send(200, { ok: true });
    }
    case 'POST /api/hook': {
      if (!running()) return send(409, { error: 'the phone is off' });
      toShell('H', Buffer.from([m.off ? 1 : 0]));
      return send(200, { ok: true });
    }
    case 'POST /api/boot': {
      const id = String(m.profile || sup.profile || '');
      if (!profiles.some((x) => x.id === id)) return bad('profile: one of GET /api/profiles');
      await boot(id);
      const ok = await waitState(() => sup.status === 'running' && hello && phoneState.screen, Math.min(60000, +m.timeout || 30000));
      return send(ok ? 200 : 504, apiStatus());
    }
    case 'POST /api/apps': {
      // install an app from the phone's feeds, as its Apps screen does: {"id": "hello"}
      const id = String(m.id || '');
      if (!APP_RE.test(id)) return bad('id: an app id, as the feed lists it');
      if (!running()) return send(409, { error: 'the phone is off' });
      const r = await appCommand(['install', id]);
      return r.ok ? send(200, { ok: true, id, line: r.last }) : send(502, { error: r.last || 'the install failed' });
    }
    case 'POST /api/power-off': {
      await stopPhone();
      status('stopped', 'powered off through the API');
      return send(200, apiStatus());
    }
  }
  // profiles: POST /api/profiles makes one; /api/profiles/ID changes, copies, wipes or deletes it
  const pm = /^\/api\/profiles\/([a-z0-9][a-z0-9-]{0,39})(\/(copy|reset))?$/.exec(p);
  const answer = (r, made) => r.error ? send(r.missing ? 404 : r.busy ? 409 : 400, { error: r.error }) : send(made ? 201 : 200, { profile: r.profile });
  if (route === 'POST /api/profiles') {
    const image = m.image ? String(m.image) : (sup.image || defaultImage().name);
    return answer(saveProfile({ name: m.name, model: m.model, image, boot: !!m.boot }), true);
  }
  if (pm && req.method === 'GET' && !pm[2]) {
    const prof = profiles.find((x) => x.id === pm[1]);
    return prof ? send(200, { profile: prof, running: sup.profile === prof.id && sup.procs.length > 0 }) : send(404, { error: `No profile ${pm[1]}` });
  }
  if (pm && req.method === 'POST' && !pm[2]) {
    const prof = profiles.find((x) => x.id === pm[1]);
    if (!prof) return send(404, { error: `No profile ${pm[1]}` });
    return answer(saveProfile({ id: prof.id, name: m.name ?? prof.name, image: m.image ?? prof.image }));
  }
  const am = /^\/api\/apps\/([a-z0-9][a-z0-9._-]{0,63})$/.exec(p);
  if (am && req.method === 'DELETE') {
    if (!running()) return send(409, { error: 'the phone is off' });
    const r = await appCommand(['remove', am[1]]);
    return r.ok ? send(200, { ok: true, id: am[1] }) : send(r.last.includes('not installed') ? 404 : 400, { error: r.last });
  }
  if (pm && req.method === 'POST' && pm[3] === 'copy') return answer(duplicateProfile(pm[1]), true);
  if (pm && req.method === 'POST' && pm[3] === 'reset') return answer(resetProfile(pm[1]));
  if (pm && req.method === 'DELETE' && !pm[2]) return answer(deleteProfile(pm[1]));
  return send(404, { error: `no ${route}: see docs/api.md` });
}

// ---------------------------------------------------------------- HTTP
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// Only this machine's own page may use the bridge. Browsers let any web page open a WebSocket to
// localhost, so a site in another tab could otherwise press keys, boot profiles or download images.
// The Host must be a name for this machine (T48_EMU_HOSTS adds others, comma-separated), which
// also stops DNS rebinding; a browser's Origin must be that same host. Clients that are not
// browsers send no Origin, and no web page can make them connect.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]',
  ...(process.env.T48_EMU_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)]);
function hostOK(req) {
  const host = String(req.headers.host || '').toLowerCase();
  return LOCAL_HOSTS.has(host.replace(/:\d+$/, ''));
}
function originOK(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try { return new URL(origin).host === String(req.headers.host || '').toLowerCase(); } catch { return false; }
}

const server = http.createServer((req, res) => {
  if (!hostOK(req)) { res.writeHead(403, { 'Content-Type': 'text/plain' }); res.end('This emulator only answers to localhost (see T48_EMU_HOSTS).\n'); return; }
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const exp = p.match(/^\/profiles\/([a-z0-9-]+)\/export$/);
  if (exp && req.method === 'GET') return exportProfile(res, exp[1]);
  if (p === '/profiles/import' && req.method === 'POST') {
    // a page elsewhere could post here too: browsers send Origin with a POST, so it must be ours
    if (!req.headers.origin || !originOK(req)) { res.writeHead(403); res.end(); return; }
    return importProfile(req, res);
  }
  if (p.startsWith('/api/')) return api(req, res, p).catch((e) => { try { res.writeHead(500); res.end(String(e.message)); } catch { /* sent */ } });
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
  if (!hostOK(req) || !originOK(req)) {
    log('emu', `refused a connection from ${String(req.headers.origin || 'no origin').slice(0, 80)} to ${String(req.headers.host || 'no host').slice(0, 80)}`);
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  const c = ws.accept(req, socket);
  if (!c) return;
  clients.add(c);
  c.on('close', () => clients.delete(c));
  c.on('text', (s) => onText(c, s));
  c.on('binary', (b) => onBinary(c, b));
  c.on('drain', () => { if (c.stale) { c.stale = false; toShell('R'); } });
  c.json(statusMsg());
  c.json(profilesMsg());
  c.json({ t: 'images', images: listImages(), current: sup.image });
  c.json({ t: 'logs', lines: logLines });
  c.json(webInfo());
  if (hello) { c.json({ t: 'hello', ...hello }); c.json({ t: 'state', state: phoneState }); toShell('R'); }
});

server.listen(PORT, () => console.log(`t48 emulator on http://localhost:${PORT}/`));

// ---------------------------------------------------------------- at start: the last profile, getting its image if need be
loadProfiles();
(async () => {
  let last = '';
  try { last = fs.readFileSync(path.join(VAR, 'last-profile'), 'utf8').trim(); } catch { /* first start */ }
  if (!last) try { last = fs.readFileSync(path.join(VAR, 'last-model'), 'utf8').trim(); } catch { /* from before profiles */ }
  const prof = profiles.find((p) => p.id === last) || profiles[0];
  if (!prof) return status('stopped', 'no profiles: make one in the panel');
  if (readInfo(prof.image)) return boot(prof.id);
  const def = defaultImage();
  if (prof.image === def.name && await getImage(def.name, def.tag)) return boot(prof.id);
  status('stopped', `${prof.name} boots ${prof.image}, which is not built`);
})();

const bye = () => stopPhone().then(() => process.exit(0));
process.on('SIGTERM', bye);
process.on('SIGINT', bye);
