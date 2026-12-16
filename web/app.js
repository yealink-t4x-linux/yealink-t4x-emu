// SPDX-License-Identifier: AGPL-3.0-or-later
// The emulator page: the faceplate, the screen, sound and the image picker.
// Talks to bridge/server.js over one WebSocket (see the protocol there).
'use strict';

const $ = (s) => document.querySelector(s);
const phone = $('#phone');
const canvas = $('#screen');
const g = canvas.getContext('2d');
const screenMsg = $('#screen-msg');
let svg = null;
let sock = null;
let screenW = 800, screenH = 480, touchOK = true;
let state = {};
let status = { status: 'stopped' };
let images = [], current = null;

// ------------------------------------------------------------------ connection
function send(o) { if (sock && sock.readyState === 1) sock.send(JSON.stringify(o)); }

function connect() {
  const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  sock = new WebSocket(url);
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
      showMsg(null);
      break;
    case 'state': state = m.state; showState(); break;
    case 'status': status = m; showStatus(); break;
    case 'images': images = m.images; current = m.current; showImages(); break;
    case 'refs': showRefs(m.refs); break;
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
  const s = new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(s).arrayBuffer();
}

function showMsg(text) {
  screenMsg.hidden = !text;
  if (text) screenMsg.textContent = text;
}

// touch: the canvas is the touchscreen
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
  const p = touchAt(e);
  send({ t: 'touch', s: 1, ...p });
  e.preventDefault();
});
canvas.addEventListener('pointermove', (e) => { if (touching) send({ t: 'touch', s: 2, ...touchAt(e) }); });
const touchEnd = (e) => { if (!touching) return; touching = false; send({ t: 'touch', s: 0, ...touchAt(e) }); };
canvas.addEventListener('pointerup', touchEnd);
canvas.addEventListener('pointercancel', touchEnd);

// ------------------------------------------------------------------ keys
const held = new Set();
function keyDown(name) {
  if (held.has(name)) return;
  held.add(name);
  send({ t: 'key', name, down: true });
  svg && svg.querySelectorAll(`[data-key="${name}"]`).forEach((k) => k.classList.add('down'));
}
function keyUp(name) {
  if (!held.delete(name)) return;
  send({ t: 'key', name, down: false });
  svg && svg.querySelectorAll(`[data-key="${name}"]`).forEach((k) => k.classList.remove('down'));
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
};
const typing = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
window.addEventListener('keydown', (e) => {
  if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ') { if (!e.repeat) setHook(!hookOff); e.preventDefault(); return; }
  const k = KEYMAP[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!k) return;
  e.preventDefault();
  if (!e.repeat) keyDown(k);
});
window.addEventListener('keyup', (e) => {
  if (typing(e)) return;
  const k = KEYMAP[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (k) keyUp(k);
});

async function loadFaceplate() {
  const text = await (await fetch('faceplate.svg')).text();
  phone.insertAdjacentHTML('afterbegin', text);
  svg = phone.querySelector('svg');
  svg.querySelectorAll('.key').forEach((el) => {
    const name = el.dataset.key;
    el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); keyDown(name); e.preventDefault(); });
    el.addEventListener('pointerup', () => keyUp(name));
    el.addEventListener('pointercancel', () => keyUp(name));
  });
  svg.querySelector('#handset').addEventListener('click', () => setHook(!hookOff));
  showState();
}

// ------------------------------------------------------------------ lamps and state
function showLamp(name, v) {
  const el = svg && svg.querySelector('#lamp-' + name);
  if (!el) return;
  el.classList.remove('lit', 'blink', 'slow');
  el.style.opacity = '';
  if (v === 'on') el.classList.add('lit');
  else if (v === 'blink') el.classList.add('lit', 'blink');
  else if (v === 'slow') el.classList.add('lit', 'slow');
  else if (/^\d+$/.test(v || '') && +v > 0) { el.classList.add('lit'); el.style.opacity = String(Math.max(0.15, v / 255)); }
}

function showState() {
  for (const l of ['message', 'speaker', 'headset', 'mute']) showLamp(l, state['lamp_' + l]);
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

// ------------------------------------------------------------------ boot and images
function setStatusPill(text, cls) {
  const p = $('#status');
  p.textContent = text;
  p.className = 'pill ' + (cls || '');
}

function showStatus() {
  const s = status.status;
  const img = status.image ? ` · ${status.image}` : '';
  const b = status.building ? ` · building ${status.building}` : '';
  setStatusPill(s + img + b, s === 'running' ? 'running' : s === 'stopped' ? 'stopped' : '');
  if (s === 'stopped') showMsg(status.detail ? `Powered off: ${status.detail}` : 'Powered off. Pick an image and Boot.');
  else if (s !== 'running') showMsg('Booting…');
  else if (status.building && !current) showMsg('Building the first image. The log has the progress.');
  $('#build-btn').disabled = !!status.building;
  $('#build-btn').textContent = status.building ? `Building ${status.building}…` : 'Build';
  if (s !== 'running') state = {}, showState();
}

function showImages() {
  const sel = $('#image-select');
  sel.innerHTML = '';
  for (const i of images) sel.add(new Option(`${i.name}  (${i.desc})`, i.name, false, i.name === current));
  const ul = $('#images');
  ul.innerHTML = '';
  if (!images.length) ul.innerHTML = '<li class="empty">No images yet.</li>';
  for (const i of images) {
    const li = document.createElement('li');
    li.className = i.name === current ? 'current' : '';
    li.innerHTML = '<span class="name"></span><span class="meta"></span><span class="acts"></span>';
    li.querySelector('.name').textContent = i.name + (i.name === current ? ' · booted' : '');
    li.querySelector('.meta').textContent = `${i.desc} · built ${new Date(i.built).toLocaleString()}`;
    const acts = li.querySelector('.acts');
    const bootB = document.createElement('button');
    bootB.textContent = 'Boot';
    bootB.onclick = () => send({ t: 'boot', name: i.name });
    acts.append(bootB);
    const rebuild = document.createElement('button');
    rebuild.className = 'quiet';
    rebuild.textContent = 'Rebuild';
    rebuild.title = 'Build it again from the same source';
    rebuild.onclick = () => send({ t: 'build', name: i.name, ref: i.ref === 'working copy' ? '' : i.ref, boot: i.name === current });
    acts.append(rebuild);
    if (i.name !== current) {
      const del = document.createElement('button');
      del.className = 'quiet';
      del.textContent = 'Delete';
      del.onclick = () => { if (confirm(`Delete the image ${i.name}?`)) send({ t: 'delete', name: i.name }); };
      acts.append(del);
    }
    ul.append(li);
  }
}

function showRefs(refs) {
  const sel = $('#build-ref');
  sel.length = 1;
  for (const r of refs) sel.add(new Option(`${r.name}  ${r.date || ''}`, r.name));
}

$('#build-ref').addEventListener('change', (e) => {
  const v = e.target.value;
  $('#build-name').value = v ? v.replace(/^origin\//, '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 40) : 'working-copy';
});
$('#build-form').addEventListener('submit', (e) => {
  e.preventDefault();
  send({ t: 'build', name: $('#build-name').value.trim(), ref: $('#build-ref').value, boot: $('#build-boot').checked });
  $('#log-card').open = true;
});
$('#boot-btn').onclick = () => { const n = $('#image-select').value; if (n) send({ t: 'boot', name: n }); };
$('#stop-btn').onclick = () => send({ t: 'stop' });

// ------------------------------------------------------------------ log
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
    if (sound.on) { sound.stop(); b.textContent = 'Turn on sound'; b.classList.remove('on'); m.disabled = true; m.textContent = 'Microphone off'; m.classList.remove('on'); return; }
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
loadFaceplate().then(connect);
