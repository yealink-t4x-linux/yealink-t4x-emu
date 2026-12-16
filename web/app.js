// SPDX-License-Identifier: AGPL-3.0-or-later
// The emulator page: the faceplate, the screen, sound, profiles (phones) and images.
// Talks to bridge/server.js over one WebSocket (see the protocol there). The faceplate
// is a drawing in web/models/MODEL.svg with the layers web/models/README.md describes.
'use strict';

const $ = (s) => document.querySelector(s);
const phone = $('#phone');
const canvas = $('#screen');
const g = canvas.getContext('2d');
const screenMsg = $('#screen-msg');
let svg = null, svgModel = null;
let sock = null;
let screenW = 800, screenH = 480, touchOK = true;
let state = {};
let status = { status: 'stopped', model: 't48s' };
let images = [], current = null;
let profiles = [], currentProfile = null, editing = null;
let hasCheckout = true;   // a firmware checkout is mounted: the bridge says in 'refs'

// the T48S: a touchscreen, no line or soft keys. The T46S: no touch, five line keys
// each side of the screen and four soft keys under it.
const MODEL_INFO = {
  t48s: { name: 'T48S', touch: true },
  t46s: { name: 'T46S', touch: false },
};

// ------------------------------------------------------------------ connection
function send(o) { if (sock && sock.readyState === 1) sock.send(JSON.stringify(o)); }

function connect() {
  sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  sock.binaryType = 'arraybuffer';
  sock.onopen = () => { send({ t: 'refs' }); if (sound.on) send({ t: 'audio', on: true }); };
  sock.onclose = () => {
    setStatusPill('disconnected', 'stopped');
    showMsg('Lost the emulator. Reconnecting…');
    setTimeout(connect, 1000);
  };
  sock.onmessage = (e) => {
    if (typeof e.data === 'string') onJSON(JSON.parse(e.data));
    else onBinary(new Uint8Array(e.data));
  };
}

function onJSON(m) {
  switch (m.t) {
    case 'hello':
      screenW = m.w; screenH = m.h; touchOK = !!m.touch;
      if (canvas.width !== screenW || canvas.height !== screenH) { canvas.width = screenW; canvas.height = screenH; }
      canvas.classList.toggle('touch', touchOK);
      if (m.model) loadFaceplate(m.model);
      layoutScreen();
      showMsg(null);
      break;
    case 'state': state = m.state; showState(); break;
    case 'status': status = m; showStatus(); break;
    case 'images': images = m.images; current = m.current; showImages(); showProfiles(); break;
    case 'profiles': profiles = m.profiles; currentProfile = m.current; showProfiles(); showImages(); break;
    case 'refs': hasCheckout = !!m.local; showRefs(m.refs); showImages(); break;
    case 'web': showWeb(m); break;
    case 'log': addLog(m.src, m.line); break;
    case 'logs': $('#log').textContent = ''; for (const l of m.lines) addLog(l.src, l.line); break;
    case 'error': alert(m.text); break;
  }
}

// ------------------------------------------------------------------ the screen
// Parts are decompressed one after another, so they are painted in the order drawn.
let paint = Promise.resolve();

function onBinary(b) {
  if (b[0] === 1) {
    const dv = new DataView(b.buffer, b.byteOffset + 1, 8);
    const x = dv.getUint16(0, true), y = dv.getUint16(2, true), w = dv.getUint16(4, true), h = dv.getUint16(6, true);
    const z = b.subarray(9);
    paint = paint.then(() => inflate(z)).then((px) => {
      const src = new Uint8Array(px);
      const img = g.createImageData(w, h);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) { d[i] = src[i + 2]; d[i + 1] = src[i + 1]; d[i + 2] = src[i]; d[i + 3] = 255; }
      g.putImageData(img, x, y);
    }).catch((err) => console.warn('screen', err));
  } else if (b[0] === 2) {
    sound.play(new Int16Array(b.buffer.slice(b.byteOffset + 1, b.byteOffset + b.length)));
  }
}

function inflate(z) {
  return new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
}

function showMsg(text) {
  screenMsg.hidden = !text;
  if (text) screenMsg.textContent = text;
}

// The canvas goes over the drawing's #screen, fitted to the screen's own shape; the rest
// of that rectangle is black glass.
function layoutScreen() {
  const r = svg && svg.querySelector('#screen');
  if (!r) return;
  const vb = svg.viewBox.baseVal;
  const b = r.getBBox();
  const pct = (el, x, y, w, h) => Object.assign(el.style, {
    left: `${(x - vb.x) / vb.width * 100}%`, top: `${(y - vb.y) / vb.height * 100}%`,
    width: `${w / vb.width * 100}%`, height: `${h / vb.height * 100}%`,
  });
  pct($('#screen-back'), b.x, b.y, b.width, b.height);
  const a = screenW / screenH;
  let w = b.width, h = b.height;
  if (w / h > a) w = h * a; else h = w / a;
  pct(canvas, b.x + (b.width - w) / 2, b.y + (b.height - h) / 2, w, h);
  pct(screenMsg, b.x, b.y, b.width, b.height);
}

// touch: the canvas is the touchscreen (the T48S's; the T46S has none)
let touching = false;
function touchAt(e) {
  const r = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(screenW - 1, Math.round((e.clientX - r.left) / r.width * screenW))),
    y: Math.max(0, Math.min(screenH - 1, Math.round((e.clientY - r.top) / r.height * screenH))),
  };
}
canvas.addEventListener('pointerdown', (e) => {
  if (!touchOK) return;
  touching = true;
  canvas.setPointerCapture(e.pointerId);
  send({ t: 'touch', s: 1, ...touchAt(e) });
  e.preventDefault();
});
canvas.addEventListener('pointermove', (e) => { if (touching) send({ t: 'touch', s: 2, ...touchAt(e) }); });
const touchEnd = (e) => { if (!touching) return; touching = false; send({ t: 'touch', s: 0, ...touchAt(e) }); };
canvas.addEventListener('pointerup', touchEnd);
canvas.addEventListener('pointercancel', touchEnd);

// ------------------------------------------------------------------ keys
const held = new Set();
function shade(name, down) { svg && svg.querySelectorAll(`[data-key="${name}"]`).forEach((k) => k.classList.toggle('down', down)); }
function keyDown(name) {
  if (held.has(name)) return;
  held.add(name);
  send({ t: 'key', name, down: true });
  shade(name, true);
}
function keyUp(name) {
  if (!held.delete(name)) return;
  send({ t: 'key', name, down: false });
  shade(name, false);
}
function releaseAll() { for (const k of [...held]) keyUp(k); }
window.addEventListener('blur', releaseAll);

let hookOff = false;
function setHook(off) {
  hookOff = off;
  send({ t: 'hook', off });
  svg && svg.classList.toggle('lifted', off);
}

const KEYMAP = {
  '0': '0', '1': '1', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9',
  '*': 'star', '#': 'hash', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Enter: 'ok', Escape: 'x', Backspace: 'x', '+': 'volup', '=': 'volup', '-': 'voldown', PageUp: 'volup', PageDown: 'voldown',
  s: 'speaker', m: 'mute', e: 'headset', v: 'message', o: 'hold', r: 'redial', t: 'transfer',
  F1: 'soft1', F2: 'soft2', F3: 'soft3', F4: 'soft4',
};
// keys typed into the page's own fields, or while the log is open, are not the phone's
const typing = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || $('#log-dialog').open;
const keyFor = (e) => KEYMAP[e.key.length === 1 ? e.key.toLowerCase() : e.key];
window.addEventListener('keydown', (e) => {
  if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ') { if (!e.repeat) setHook(!hookOff); e.preventDefault(); return; }
  const k = keyFor(e);
  if (!k || (k.startsWith('soft') && !svg?.querySelector(`[data-key="${k}"]`))) return;   // soft keys: the T46S only
  e.preventDefault();
  if (!e.repeat) keyDown(k);
});
window.addEventListener('keyup', (e) => { if (!typing(e)) { const k = keyFor(e); if (k) keyUp(k); } });

function showKeysHelp(model) {
  const soft = model === 't46s' ? ', <kbd>F1</kbd>–<kbd>F4</kbd> soft keys' : '';
  const touch = MODEL_INFO[model]?.touch ? 'Click or drag on the screen to touch it. ' : 'No touchscreen on this model. ';
  $('#keys-help').innerHTML = touch + 'Keyboard: digits, <kbd>*</kbd> <kbd>#</kbd>, arrows, <kbd>Enter</kbd> OK, ' +
    '<kbd>Esc</kbd> X (hold for Home)' + soft + ', <kbd>Space</kbd> handset, <kbd>S</kbd> speaker, <kbd>M</kbd> mute, ' +
    '<kbd>E</kbd> headset, <kbd>V</kbd> message, <kbd>O</kbd> hold, <kbd>R</kbd> redial, <kbd>T</kbd> transfer, <kbd>+</kbd>/<kbd>-</kbd> volume.';
}

// ------------------------------------------------------------------ the faceplate
let loading = null;
async function loadFaceplate(model) {
  if (!MODEL_INFO[model]) model = 't48s';
  if (svgModel === model || loading === model) return;
  loading = model;
  const text = await (await fetch(`models/${model}.svg`, { cache: 'no-cache' })).text();
  if (loading !== model) return;   // another model was asked for meanwhile
  loading = null;
  releaseAll();
  if (svg) svg.remove();
  phone.insertAdjacentHTML('afterbegin', text);
  svg = phone.querySelector('svg');
  svgModel = model;
  const vb = svg.viewBox.baseVal;
  phone.style.setProperty('--aspect', String(vb.width / vb.height));
  svg.querySelectorAll('[data-key]').forEach((el) => {
    const name = el.dataset.key;
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); keyDown(name); e.preventDefault(); });
    el.addEventListener('pointerup', () => keyUp(name));
    el.addEventListener('pointercancel', () => keyUp(name));
  });
  const hs = svg.querySelector('[data-hook]');
  if (hs) hs.addEventListener('click', () => setHook(!hookOff));
  showKeysHelp(model);
  layoutScreen();
  showState();
}

// ------------------------------------------------------------------ lamps and state
const LAMPS = { message: 'red', speaker: 'green', headset: 'green', mute: 'red' };

function showLamp(name, v) {
  if (!svg) return;
  svg.querySelectorAll(`[data-lamp="${name}"]`).forEach((el) => {
    el.classList.remove('lit', 'blink', 'slow');
    el.style.opacity = '';
    if (v === 'on') el.classList.add('lit');
    else if (v === 'blink') el.classList.add('lit', 'blink');
    else if (v === 'slow') el.classList.add('lit', 'slow');
    else if (/^\d+$/.test(v || '') && +v > 0) { el.classList.add('lit'); el.style.opacity = String(Math.max(0.15, v / 255)); }
  });
}

function showState() {
  for (const l of Object.keys(LAMPS)) showLamp(l, state['lamp_' + l]);
  $('#lamps-text').innerHTML = state.lamp_message ? Object.keys(LAMPS).map((l) => {
    const v = state['lamp_' + l];
    const on = v && v !== 'off' && v !== '0';
    return `<span class="lamp-chip" title="${l}: ${v || 'off'}"><i class="${on ? LAMPS[l] : ''}"></i>${l}</span>`;
  }).join('') : '–';
  // the backlight: off, dimmed, or its level 1 to 10
  const bl = state.backlight, lvl = +state.backlight_level || 10;
  canvas.style.filter = bl === 'off' ? 'brightness(0)' : bl === 'dim' ? 'brightness(.3)' : `brightness(${0.55 + 0.045 * lvl})`;
  if (state.hook && svg) { hookOff = state.hook === 'off'; svg.classList.toggle('lifted', hookOff); }
  document.querySelectorAll('#state [data-s]').forEach((dd) => {
    let v = state[dd.dataset.s];
    if (dd.dataset.s === 'hook') v = v === 'off' ? 'lifted' : v === 'on' ? 'on the cradle' : v;
    if (dd.dataset.s === 'phone' && state.peer && state.peer !== '-' && v !== 'idle') v += ` · ${state.name && state.name !== '-' ? state.name : state.peer}`;
    dd.textContent = v === undefined || v === '' || v === '-' ? '–' : v;
  });
}

// the phone's own web setup page: the phone shows its address inside the container, which
// a browser here cannot reach; the container's port 80 is published on this host instead
function showWeb(w) {
  const dd = $('#web-setup');
  dd.textContent = '';
  if (!w.available) { dd.textContent = 'not in this image'; return; }
  if (!w.running) { dd.textContent = 'off · turn it on at the phone: Settings, Access'; return; }
  const a = document.createElement('a');
  a.href = `${location.protocol === 'https:' ? 'http:' : location.protocol}//${location.hostname}:${w.port}/`;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = 'Open';
  dd.append(a, ` · the phone says ${w.phoneUrl || 'starting…'}`);
}

// ------------------------------------------------------------------ boot, profiles and images
function setStatusPill(text, cls) {
  const p = $('#status');
  p.textContent = text;
  p.className = 'pill ' + (cls || '');
  $('#status-dot').className = 'dot ' + (cls || '');
}

function showStatus() {
  const s = status.status;
  const prof = profiles.find((p) => p.id === status.profile);
  const img = prof ? ` · ${prof.name}` : status.image ? ` · ${status.image}` : '';
  const b = status.building ? ` · building ${status.building}` : '';
  setStatusPill(s + img + b, s === 'running' ? 'running' : s === 'stopped' ? 'stopped' : '');
  if (status.model) loadFaceplate(status.model);
  if (s === 'stopped') {
    // a phone that is off shows nothing: black glass under the message, not its last picture
    paint = paint.then(() => { g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height); });
    showMsg(status.detail ? `Powered off: ${status.detail}` : 'Powered off. Pick a profile and Boot.');
  }
  else if (s !== 'running') showMsg('Booting…');
  else if (status.building && !current) showMsg('Building the first image. The log has the progress.');
  $('#build-btn').disabled = !!status.building;
  $('#build-btn').textContent = status.building ? `Building ${status.building}…` : 'Build';
  if (s !== 'running') { state = {}; showState(); }
  showProfiles();
}

const modelName = (m) => (MODEL_INFO[m] || { name: m }).name;

// a small list row: name, a line under it, and buttons
function listRow(cls, name, meta, buttons) {
  const li = document.createElement('li');
  li.className = cls;
  li.innerHTML = '<span class="name"></span><span class="meta"></span><span class="acts"></span>';
  li.querySelector('.name').textContent = name;
  li.querySelector('.meta').textContent = meta;
  for (const [label, bcls, title, fn] of buttons) {
    const b = document.createElement('button');
    b.textContent = label;
    if (bcls) b.className = bcls;
    if (title) b.title = title;
    b.onclick = fn;
    li.querySelector('.acts').append(b);
  }
  return li;
}

function showProfiles() {
  const sel = $('#profile-select');
  const keep = sel.value;
  sel.innerHTML = '';
  for (const p of profiles) sel.add(new Option(`${p.name} · ${modelName(p.model)} · ${p.image}`, p.id, false, p.id === currentProfile));
  if (!currentProfile && keep) sel.value = keep;
  const ul = $('#profiles');
  ul.innerHTML = '';
  if (!profiles.length) ul.innerHTML = '<li class="empty">No profiles yet.</li>';
  const running = status.status !== 'stopped';
  for (const p of profiles) {
    const on = p.id === currentProfile && running;
    const missing = !images.some((i) => i.name === p.image);
    const b = [['Boot', '', '', () => send({ t: 'boot', profile: p.id })],
      ['Edit', 'quiet', 'Rename it, change its image, duplicate, export, reset or delete it', () => editProfile(p)]];
    ul.append(listRow(on ? 'current' : '', p.name + (on ? ' · running' : ''), `${modelName(p.model)} · ${p.image}${missing ? ' (not built)' : ''}`, b));
  }
  // the image pickers
  const isel = $('#profile-image');
  const was = isel.value;
  isel.innerHTML = '';
  for (const i of images) isel.add(new Option(`${i.name}  (${i.desc})`, i.name));
  isel.value = editing ? editing.image : (was || current || (images[0] && images[0].name) || '');
  const cp = profiles.find((p) => p.id === currentProfile);
  $('#build-boot-text').textContent = cp ? `Boot it on ${cp.name} when built` : 'Boot it when built';
  $('#build-boot').disabled = !cp;
}

function editProfile(p) {
  editing = p;
  $('#profile-form-title').textContent = `Edit ${p.name}`;
  $('#profile-name').value = p.name;
  $('#profile-model').value = p.model;
  $('#profile-model').disabled = true;
  $('#profile-model').title = 'A profile keeps its model: make a new profile for the other one';
  $('#profile-image').value = p.image;
  $('#profile-boot-label').hidden = true;
  $('#profile-save').textContent = 'Save';
  $('#profile-cancel').hidden = false;
  $('#profile-import').hidden = true;
  $('#profile-more').hidden = false;
  const on = p.id === currentProfile && status.status !== 'stopped';
  for (const id of ['#profile-reset', '#profile-delete']) {
    $(id).disabled = on;
    $(id).title = on ? 'Power it off first' : $(id).dataset.title || ($(id).dataset.title = $(id).title);
  }
  $('#profile-name').focus();
}

function newProfileForm() {
  editing = null;
  $('#profile-form').reset();
  $('#profile-form-title').textContent = 'New profile';
  $('#profile-model').disabled = false;
  $('#profile-model').title = '';
  $('#profile-boot-label').hidden = false;
  $('#profile-save').textContent = 'Create';
  $('#profile-cancel').hidden = true;
  $('#profile-import').hidden = false;
  $('#profile-more').hidden = true;
  showProfiles();
}

$('#profile-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const m = { t: 'profile', name: $('#profile-name').value.trim(), model: $('#profile-model').value, image: $('#profile-image').value };
  if (editing) m.id = editing.id; else m.boot = $('#profile-boot').checked;
  send(m);
  newProfileForm();
});
$('#profile-cancel').onclick = newProfileForm;
$('#profile-copy').onclick = () => { send({ t: 'profile-copy', id: editing.id }); newProfileForm(); };
$('#profile-export').onclick = () => {
  const a = document.createElement('a');
  a.href = `profiles/${encodeURIComponent(editing.id)}/export`;
  a.download = `${editing.id}.t48profile.tar.gz`;
  a.click();
};
$('#profile-reset').onclick = () => {
  if (!confirm(`Wipe ${editing.name}'s settings, history and installed apps? It starts as a new phone.`)) return;
  send({ t: 'profile-reset', id: editing.id });
  newProfileForm();
};
$('#profile-delete').onclick = () => {
  if (!confirm(`Delete ${editing.name}, with its settings, history and installed apps?`)) return;
  send({ t: 'profile-delete', id: editing.id });
  newProfileForm();
};
$('#profile-import').onclick = () => $('#profile-import-file').click();
$('#profile-import-file').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const r = await fetch('profiles/import', { method: 'POST', body: f, headers: { 'Content-Type': 'application/gzip' } });
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) alert(`Could not import ${f.name}: ${j.error}`);
    else if (j.note) alert(`Imported, but ${j.note}. Edit it to pick another image.`);
  } catch (err) { alert(`Could not import ${f.name}: ${err.message}`); }
};

function bytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
}

function showImages() {
  const total = images.reduce((a, i) => a + (i.size || 0), 0);
  $('#images-total').textContent = images.length ? `${images.length} · ${bytes(total)}` : '';
  const unused = images.filter((i) => !i.builtin && i.name !== current && !profiles.some((p) => p.image === i.name));
  $('#images-unused-row').hidden = !unused.length;
  $('#images-unused').textContent = `Delete unused (${unused.length}, ${bytes(unused.reduce((a, i) => a + (i.size || 0), 0))})`;
  $('#images-unused').onclick = () => {
    if (confirm(`Delete ${unused.map((i) => i.name).join(', ')}? No profile boots ${unused.length > 1 ? 'them' : 'it'}.`)) send({ t: 'delete-unused' });
  };
  const ul = $('#images');
  ul.innerHTML = '';
  if (!images.length) ul.innerHTML = '<li class="empty">No images yet.</li>';
  for (const i of images) {
    const users = profiles.filter((p) => p.image === i.name).map((p) => p.name);
    const fromCopy = i.ref === 'working copy';
    const b = fromCopy && !hasCheckout ? [] : [['Rebuild', 'quiet',
      i.builtin ? 'Build it again from the same source, as an image of your own; a phone running it restarts' : 'Build it again from the same source; a phone running it restarts',
      () => send({ t: 'build', name: i.name, ref: fromCopy ? '' : i.ref })]];
    if (!i.builtin && !users.length && i.name !== current) b.push(['Delete', 'quiet', '', () => { if (confirm(`Delete the image ${i.name}?`)) send({ t: 'delete', name: i.name }); }]);
    ul.append(listRow(i.name === current ? 'current' : '', i.name + (i.name === current ? ' · booted' : ''),
      `${i.desc}${i.builtin ? ' · built in' : ''} · ${bytes(i.size || 0)} · built ${new Date(i.built).toLocaleString()}${users.length ? ' · used by ' + users.join(', ') : ' · unused'}`, b));
  }
}

// what can be built: the working copy (with a checkout), then GitHub's releases and branches,
// then the checkout's own refs
function showRefs(refs) {
  const sel = $('#build-ref');
  const was = sel.value;
  sel.innerHTML = '';
  if (hasCheckout) sel.add(new Option('Working copy (uncommitted changes included)', ''));
  const groups = new Map();
  for (const r of refs) {
    if (!groups.has(r.group)) { const g = document.createElement('optgroup'); g.label = r.group; groups.set(r.group, g); sel.append(g); }
    groups.get(r.group).append(new Option(`${r.label}${r.date ? '  ' + r.date : ''}`, r.name));
  }
  if ([...sel.options].some((o) => o.value === was)) sel.value = was;
  if (!$('#build-name').value) suggestName();
}
function suggestName() {
  const v = $('#build-ref').value;
  $('#build-name').value = v ? v.replace(/^github:/, '').replace(/^origin\//, '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 40) : 'working-copy';
}

$('#build-ref').addEventListener('change', suggestName);
$('#build-form').addEventListener('submit', (e) => {
  e.preventDefault();
  send({ t: 'build', name: $('#build-name').value.trim(), ref: $('#build-ref').value, boot: $('#build-boot').checked ? currentProfile : null });
  openLog();
});
$('#boot-btn').onclick = () => { const id = $('#profile-select').value; if (id) send({ t: 'boot', profile: id }); };
$('#stop-btn').onclick = () => send({ t: 'stop' });

// ------------------------------------------------------------------ screenshot
// the canvas holds the phone's own pixels (the backlight is a CSS filter on top), so this is the
// screen at its own size: 800x480 on the T48S, 480x272 on the T46S
$('#shot-btn').onclick = () => {
  if (status.status !== 'running') { alert('Boot a profile first.'); return; }
  const p = profiles.find((q) => q.id === currentProfile);
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  const when = `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
  canvas.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${p ? p.id : 'phone'}-${status.model || 'phone'}-${when}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }, 'image/png');
};

// ------------------------------------------------------------------ log
// a dialog over the page, opened from the header (and when a build starts), with Copy
function openLog() {
  const d = $('#log-dialog'), pre = $('#log');
  if (!d.open) d.showModal();
  pre.scrollTop = pre.scrollHeight;
}
$('#log-btn').onclick = openLog;
// keys in the log stay there (Esc closes it, rather than being X on the phone)
$('#log-dialog').addEventListener('keydown', (e) => e.stopPropagation());
$('#log-close').onclick = () => $('#log-dialog').close();
$('#log-dialog').addEventListener('click', (e) => {   // a click on the backdrop, outside the box
  if (e.target !== e.currentTarget) return;   // a button in it, which may come from the keyboard, with no position
  const r = e.currentTarget.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.currentTarget.close();
});
$('#log-copy').onclick = async () => {
  const text = $('#log').textContent, note = $('#log-copied');
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // no clipboard API (not localhost or HTTPS): select it and copy the old way
    const r = document.createRange();
    r.selectNodeContents($('#log'));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    if (!document.execCommand('copy')) { note.textContent = 'Selected: press Ctrl+C or Cmd+C'; return; }
    sel.removeAllRanges();
  }
  note.textContent = `Copied ${text.split('\n').filter(Boolean).length} lines`;
  clearTimeout(note.timer);
  note.timer = setTimeout(() => (note.textContent = ''), 2500);
};
function addLog(src, line) {
  const pre = $('#log');
  const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 4;
  const span = document.createElement('span');
  span.className = src;
  span.textContent = `${src.padEnd(6)} ${line}\n`;
  pre.append(span);
  while (pre.childNodes.length > 600) pre.firstChild.remove();
  if (atEnd) pre.scrollTop = pre.scrollHeight;
}

// ------------------------------------------------------------------ sound
const sound = {
  on: false, ctx: null, node: null, mic: null, micSrc: null,
  async start() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule('audio-worklet.js');
    this.node = new AudioWorkletNode(this.ctx, 't48-audio', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    this.node.connect(this.ctx.destination);
    this.node.port.onmessage = (e) => {
      const pcm = e.data;
      if (sock && sock.readyState === 1) {
        const b = new Uint8Array(1 + pcm.byteLength);
        b[0] = 3;
        b.set(new Uint8Array(pcm.buffer), 1);
        sock.send(b);
      }
      let peak = 0;
      for (let i = 0; i < pcm.length; i += 4) peak = Math.max(peak, Math.abs(pcm[i]));
      $('#mic-level').style.width = Math.min(100, peak / 327.67 * 1.5) + '%';
    };
    this.on = true;
    send({ t: 'audio', on: true });
  },
  stop() {
    this.setMic(false);
    if (this.ctx) this.ctx.close();
    this.ctx = this.node = null;
    this.on = false;
    send({ t: 'audio', on: false });
  },
  play(pcm) { if (this.node) this.node.port.postMessage(pcm, [pcm.buffer]); },
  async setMic(on) {
    if (on && this.ctx) {
      // the browser's echo canceller, as speakers and microphone share one room
      this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      this.micSrc = this.ctx.createMediaStreamSource(this.mic);
      this.micSrc.connect(this.node);
    } else {
      if (this.micSrc) this.micSrc.disconnect();
      if (this.mic) this.mic.getTracks().forEach((t) => t.stop());
      this.mic = this.micSrc = null;
      $('#mic-level').style.width = '0';
    }
  },
};

$('#sound-btn').onclick = async () => {
  const b = $('#sound-btn'), m = $('#mic-btn');
  try {
    if (sound.on) {
      sound.stop();
      b.textContent = 'Turn on sound'; b.classList.remove('on');
      m.disabled = true; m.textContent = 'Microphone off'; m.classList.remove('on');
      return;
    }
    await sound.start();
    b.textContent = 'Sound on'; b.classList.add('on');
    m.disabled = !navigator.mediaDevices;
    if (!navigator.mediaDevices) $('#sound-note').textContent = 'No microphone here: the page must come from localhost or HTTPS.';
  } catch (err) { alert('Could not start sound: ' + err.message); }
};
$('#mic-btn').onclick = async () => {
  const m = $('#mic-btn');
  try {
    const on = !sound.mic;
    await sound.setMic(on);
    m.textContent = on ? 'Microphone on' : 'Microphone off';
    m.classList.toggle('on', on);
  } catch (err) { alert('Could not open the microphone: ' + err.message); }
};

// ------------------------------------------------------------------ start
new ResizeObserver(() => layoutScreen()).observe(phone);
// the side panel: hide it to give the phone the whole width (remembered)
function setPanel(on) {
  document.body.classList.toggle('no-panel', !on);
  $('#panel-btn').setAttribute('aria-pressed', String(on));
  localStorage.setItem('t48emu.panel', on ? '1' : '0');
}
$('#panel-btn').onclick = () => setPanel(document.body.classList.contains('no-panel'));
window.addEventListener('keydown', (e) => { if (e.key === '\\' && !typing(e)) setPanel(document.body.classList.contains('no-panel')); });
setPanel(localStorage.getItem('t48emu.panel') !== '0');
showKeysHelp('t48s');
connect();
