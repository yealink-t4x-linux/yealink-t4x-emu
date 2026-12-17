// SPDX-License-Identifier: AGPL-3.0-or-later
// End-to-end test of a running emulator, through the bridge as the page uses it: boots each
// model, checks the screen, keys, touch, the handset and sound, the profile tools and the
// bridge's refusal of other web pages, and the HTTP API. Saves each model's screen as a PNG.
//
//   node tests/e2e.mjs [http://localhost:8048]      (Node 22 or later; no packages)
//
// With EMU_CONTAINER=NAME (the container's name, for docker exec) it also makes a SIP call:
// tests/far-end.sh starts a second baresip in the container that answers and plays a tone. And
// it checks that baresip starts for an app's accounts on a profile with no account of its own.
//
// OUT (default tests/out) gets t48s.png, t46s.png and bridge.log. Exits 1 on the first failure.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import png from '../bridge/png.js';
import { execFileSync } from 'node:child_process';

const BASE = new URL(process.argv[2] || process.env.EMU_URL || 'http://localhost:8048');
const OUT = process.env.OUT || path.join(path.dirname(new URL(import.meta.url).pathname), 'out');
const BOOT_MS = +(process.env.BOOT_TIMEOUT_MS || 5 * 60 * 1000);   // the first start may download an image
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
      else if (m.t === 'log') { em.log.push(`${m.src.padEnd(6)} ${m.line}`); if (m.src === 'get' && /^(==|   \S)/.test(m.line)) console.log(`     get: ${m.line.trim()}`); }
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

function savePNG(file) { fs.writeFileSync(file, png.screenPNG(em.screen, em.w, em.h)); }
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

// the HTTP API (docs/api.md), on the T48S as it is left by bootModel
async function httpApi() {
  const call = async (method, p, body) => {
    const r = await fetch(new URL(p, BASE), method === 'GET' ? {} : { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
    return { status: r.status, type: r.headers.get('content-type') || '', body: r.headers.get('content-type')?.startsWith('application/json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  const t48 = em.profiles.find((p) => p.model === 't48s');
  let r = await call('POST', '/api/boot', { profile: t48.id });
  check(r.status === 200 && r.body.model === 't48s' && r.body.screen.w === 800, 'API: boot answers when the phone is up', JSON.stringify(r.body).slice(0, 200));
  r = await call('GET', '/api/status');
  check(r.status === 200 && r.body.status === 'running' && r.body.state.screen, 'API: status has the phone\'s state');
  r = await call('GET', '/api/screenshot.png');
  check(r.status === 200 && r.type === 'image/png' && r.body.readUInt32BE(16) === 800 && r.body.readUInt32BE(20) === 480, 'API: screenshot is an 800x480 PNG');
  fs.writeFileSync(path.join(OUT, 'api-screenshot.png'), r.body);
  r = await call('POST', '/api/touch', { x: 115, y: 428 });
  check(r.status === 200, 'API: touch');
  r = await call('GET', '/api/wait?screen=launcher&timeout=5000');
  check(r.status === 200 && r.body.matched, 'API: wait sees the launcher', JSON.stringify(r.body.state));
  r = await call('POST', '/api/key', { name: 'x' });
  check(r.status === 200, 'API: key press');
  r = await call('GET', '/api/wait?screen=idle&timeout=5000');
  check(r.body.matched, 'API: X back to idle');
  r = await call('POST', '/api/hook', { off: true });
  r = await call('GET', '/api/wait?phone=dial&timeout=5000');
  check(r.body.matched, 'API: handset lifted dials');
  await call('POST', '/api/hook', { off: false });
  r = await call('GET', '/api/wait?phone=idle&timeout=5000');
  check(r.body.matched, 'API: handset replaced');
  // apps: compiled from the official feed against the image's sdk, then from the cache
  r = await call('POST', '/api/apps', { id: 'hello' });
  check(r.status === 200 && r.body.ok, 'API: install hello from the app feed', JSON.stringify(r.body));
  r = await call('POST', '/api/apps', { id: 'hello' });
  check(r.status === 200 && r.body.ok && em.log.some((l) => /already built for this image/.test(l)), 'API: installing it again uses the cache', JSON.stringify(r.body));
  r = await call('DELETE', '/api/apps/hello');
  check(r.status === 200 && r.body.ok, 'API: remove hello', JSON.stringify(r.body));
  r = await call('POST', '/api/apps', { id: '../x' });
  check(r.status === 400, 'API: a bad app id is refused');
  r = await call('POST', '/api/key', { name: '../etc' });
  check(r.status === 400, 'API: a bad key name is refused');
  r = await fetch(new URL('/api/key', BASE), { method: 'POST', body: '{"name":"x"}', headers: { 'Content-Type': 'text/plain' } });
  check(r.status === 415, 'API: a POST that is not JSON is refused (a form on another site cannot send JSON)');
  r = await fetch(new URL('/api/key', BASE), { method: 'POST', body: '{"name":"x"}', headers: { 'Content-Type': 'application/json', Origin: 'https://example.com' } });
  check(r.status === 403, 'API: another site\'s page is refused');

  // profiles: make, read, rename, copy, wipe, boot and delete
  r = await call('POST', '/api/profiles', { name: 'CI api', model: 't46s' });
  check(r.status === 201 && r.body.profile.model === 't46s' && r.body.profile.image, 'API: make a profile', JSON.stringify(r.body));
  const id = r.body.profile.id;
  r = await call('GET', `/api/profiles/${id}`);
  check(r.status === 200 && r.body.profile.name === 'CI api' && r.body.running === false, 'API: read a profile');
  r = await call('POST', `/api/profiles/${id}`, { name: 'CI api 2' });
  check(r.status === 200 && r.body.profile.name === 'CI api 2', 'API: rename a profile');
  r = await call('POST', `/api/profiles/${id}/copy`, {});
  check(r.status === 201 && r.body.profile.id !== id && r.body.profile.model === 't46s', 'API: copy a profile');
  const copy = r.body.profile.id;
  r = await call('POST', `/api/profiles/${id}/reset`, {});
  check(r.status === 200, 'API: wipe a profile\'s data');
  r = await call('POST', '/api/boot', { profile: id });
  check(r.status === 200 && r.body.model === 't46s' && r.body.profile === id, 'API: boot the new profile');
  r = await call('DELETE', `/api/profiles/${id}`);
  check(r.status === 409, 'API: the running profile is not deleted');
  r = await call('POST', '/api/power-off', {});
  for (const x of [id, copy]) {
    r = await call('DELETE', `/api/profiles/${x}`);
    check(r.status === 200, `API: delete ${x}`);
  }
  r = await call('GET', `/api/profiles/${id}`);
  check(r.status === 404, 'API: a deleted profile is gone');
  r = await call('POST', '/api/profiles', { name: 'x', model: 't99' });
  check(r.status === 400, 'API: an unknown model is refused');
  r = await fetch(new URL(`/api/profiles/${t48.id}`, BASE), { method: 'DELETE', headers: { Origin: 'https://example.com' } });
  check(r.status === 403, 'API: another site cannot delete a profile');
}

// a SIP call from a profile of its own to a far end in the container, through baresip and the
// audio service: the call connects and its sound (the far end's 440 Hz tone) reaches the page
async function sipCall(container) {
  const image = em.status.image;
  const info = em.images.find((i) => i.name === image);
  const imgDir = info && info.builtin ? `/opt/t48-emu/images-builtin/${image}` : `/var/lib/t48-emu/images/${image}`;
  const far = (...args) => execFileSync('docker', ['exec', '-i', container, 'sh', '-s', ...args],
    { input: fs.readFileSync(new URL('far-end.sh', import.meta.url)), encoding: 'utf8' }).trim();
  send({ t: 'profile', name: 'CI call', model: 't48s', image, boot: true });
  await until(() => em.profiles.some((p) => p.name === 'CI call'), 'a profile for the call');
  const prof = em.profiles.find((p) => p.name === 'CI call');
  try {
    await until(() => em.status.profile === prof.id && em.status.status === 'running' && em.state.screen === 'idle', 'the call profile boots', 60000);
    ok(far('start', imgDir, `/var/lib/t48-emu/data/${prof.id}`));
    await until(() => em.log.some((l) => /t48ctrl: listening/.test(l)) && em.state.sip === 'up', 'the phone\'s baresip starts with the account', 20000);
    ok('the phone\'s baresip is up with the account');
    send({ t: 'audio', on: true });
    send({ t: 'hook', off: true });
    await until(() => em.state.phone === 'dial', 'dial tone');
    for (const k of ['1', '0', '0', '2', 'hash']) { send({ t: 'key', name: k, down: true }); await sleep(60); send({ t: 'key', name: k, down: false }); await sleep(120); }
    await until(() => em.state.phone === 'incall', 'the call connects', 15000);
    ok(`the call connects (peer ${em.state.peer})`);
    // the far end's tone, by zero crossings over a second and a half of the loudspeaker
    const pcm = [];
    const grab = (e) => { if (typeof e.data !== 'string') { const b = Buffer.from(e.data); if (b[0] === 2) pcm.push(b.subarray(1)); } };
    sock.addEventListener('message', grab);
    await sleep(1500);
    sock.removeEventListener('message', grab);
    const all = Buffer.concat(pcm), n = all.length >> 1;
    let zc = 0, sq = 0;
    for (let i = 1; i < n; i++) { const a = all.readInt16LE((i - 1) * 2), b = all.readInt16LE(i * 2); if ((a < 0) !== (b < 0)) zc++; sq += b * b; }
    const hz = Math.round(zc / 2 / (n / 16000)), rms = Math.round(Math.sqrt(sq / Math.max(1, n)));
    check(n > 16000 && rms > 200 && Math.abs(hz - 440) < 40, 'the far end\'s 440 Hz tone is heard', `${(n / 16000).toFixed(2)} s, RMS ${rms}, about ${hz} Hz`);
    ok(`the far end's tone is heard: about ${hz} Hz, RMS ${rms}`);
    savePNG(path.join(OUT, 'in-call.png'));
    send({ t: 'hook', off: false });
    await until(() => em.state.phone === 'idle', 'hanging up ends the call');
    ok('hanging up ends the call');
    send({ t: 'audio', on: false });
  } finally {
    try { far('stop'); } catch { /* gone */ }
    const back = em.profiles.find((p) => p.model === 't48s' && p.name !== 'CI call');
    if (back) { send({ t: 'boot', profile: back.id }); await until(() => em.status.profile === back.id && em.status.status === 'running', 'back to the T48S', 60000).catch(() => {}); }
    send({ t: 'profile-delete', id: prof.id });
    await until(() => !em.profiles.some((p) => p.name === 'CI call'), 'the call profile is deleted').catch(() => {});
  }
}

// a profile with no account of its own: baresip starts once an app holds an account, as on the
// phone. The shell keeps the file (T48_SIP_APPS) while an app does; here the test makes it. Only
// for an image whose t48-sip knows it (the firmware's system-latest, releases after v0.3.0).
async function appAccounts(container) {
  const image = em.status.image;
  const info = em.images.find((i) => i.name === image);
  const imgDir = info && info.builtin ? `/opt/t48-emu/images-builtin/${image}` : `/var/lib/t48-emu/images/${image}`;
  const sh = (cmd) => execFileSync('docker', ['exec', container, 'sh', '-c', cmd], { encoding: 'utf8' });
  try { sh(`grep -q T48_SIP_APPS ${imgDir}/bin/sip/t48-sip`); } catch {
    console.log(`     (${image}'s t48-sip has no T48_SIP_APPS: an app's accounts alone are not tried)`);
    return;
  }
  send({ t: 'profile', name: 'CI apps', model: 't48s', image, boot: true });
  await until(() => em.profiles.some((p) => p.name === 'CI apps'), 'a profile with no account');
  const prof = em.profiles.find((p) => p.name === 'CI apps');
  try {
    await until(() => em.status.profile === prof.id && em.status.status === 'running' && em.state.screen === 'idle', 'the profile with no account boots', 60000);
    const from = em.log.length;
    await sleep(3000);
    check(!em.log.slice(from).some((l) => /t48ctrl: listening/.test(l)), 'no account, no app: baresip is not started');
    sh('echo demo > /run/t48-emu/app-accounts');
    await until(() => em.log.slice(from).some((l) => /started for an app's accounts/.test(l)) &&
      em.log.slice(from).some((l) => /t48ctrl: listening/.test(l)), 'baresip starts for an app\'s accounts', 20000);
    ok('an app holding an account starts baresip on a profile with no account');
  } finally {
    try { sh('rm -f /run/t48-emu/app-accounts'); } catch { /* gone */ }
    const back = em.profiles.find((p) => p.model === 't48s' && p.name !== 'CI apps' && p.name !== 'CI call');
    if (back) { send({ t: 'boot', profile: back.id }); await until(() => em.status.profile === back.id && em.status.status === 'running', 'back to the T48S', 60000).catch(() => {}); }
    send({ t: 'profile-delete', id: prof.id });
    await until(() => !em.profiles.some((p) => p.name === 'CI apps'), 'the profile with no account is deleted').catch(() => {});
  }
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
  console.log('     waiting for the first boot (the first start may download an image)...');
  await until(() => em.status.status === 'running' && !em.status.getting, 'the emulator boots', BOOT_MS);
  ok(`running ${em.status.image}`);
  await security();
  for (const model of ['t48s', 't46s']) await bootModel(model);
  await httpApi();
  await profileTools();
  if (process.env.EMU_CONTAINER) {
    await sipCall(process.env.EMU_CONTAINER);
    await appAccounts(process.env.EMU_CONTAINER);
  } else console.log('     (no EMU_CONTAINER: the SIP call and an app\'s accounts are not tried)');
} catch (e) {
  if (!failures) { failures++; console.log(`FAIL ${e.message}`); }
} finally {
  fs.writeFileSync(path.join(OUT, 'bridge.log'), em.log.join('\n') + '\n');
  console.log(failures ? `\n${failures} failure(s); the log is ${path.join(OUT, 'bridge.log')}` : '\nall passed');
  process.exit(failures ? 1 : 0);
}
