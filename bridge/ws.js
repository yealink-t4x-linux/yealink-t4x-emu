// SPDX-License-Identifier: AGPL-3.0-or-later
// A small WebSocket server (RFC 6455), no dependencies: enough for one page
// talking to the emulator. Text and binary messages, ping, close; fragmented
// messages are joined.
'use strict';
const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 4 << 20;

class Conn extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.parts = [];
    this.partOp = 0;
    this.open = true;
    socket.setNoDelay(true);
    socket.on('data', (d) => this._data(d));
    socket.on('close', () => this._closed());
    socket.on('error', () => this._closed());
    socket.on('drain', () => this.emit('drain'));
  }

  get buffered() { return this.socket.writableLength; }

  _closed() {
    if (!this.open) return;
    this.open = false;
    this.emit('close');
  }

  _data(d) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = b[0] & 0x80, op = b[0] & 0x0f, masked = b[1] & 0x80;
      let len = b[1] & 0x7f, at = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); at = 10; }
      if (len > MAX_MESSAGE || !masked) { this.close(1009); return; }
      if (b.length < at + 4 + len) return;
      const mask = b.subarray(at, at + 4);
      const payload = Buffer.from(b.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      this.buf = b.subarray(at + 4 + len);
      this._frame(fin, op, payload);
      if (!this.open) return;
    }
  }

  _frame(fin, op, payload) {
    if (op === 8) { this.close(1000); return; }
    if (op === 9) { this._send(10, payload); return; }
    if (op === 10) return;
    if (op !== 0) { this.partOp = op; this.parts = []; }
    this.parts.push(payload);
    if (!fin) return;
    const msg = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
    this.parts = [];
    if (this.partOp === 1) this.emit('text', msg.toString('utf8'));
    else if (this.partOp === 2) this.emit('binary', msg);
  }

  _send(op, payload) {
    if (!this.open) return;
    const n = payload.length;
    let head;
    if (n < 126) { head = Buffer.alloc(2); head[1] = n; }
    else if (n < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(n, 2); }
    else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    head[0] = 0x80 | op;
    this.socket.cork();
    this.socket.write(head);
    this.socket.write(payload);
    this.socket.uncork();
  }

  text(s) { this._send(1, Buffer.from(s, 'utf8')); }
  json(o) { this.text(JSON.stringify(o)); }
  binary(b) { this._send(2, b); }

  close(code = 1000) {
    if (!this.open) return;
    const p = Buffer.alloc(2);
    p.writeUInt16BE(code);
    this._send(8, p);
    this.open = false;
    this.socket.end();
    this.emit('close');
  }
}

// Answer an HTTP upgrade; returns the connection, or null if it was refused.
function accept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return null;
  }
  const answer = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${answer}\r\n\r\n`);
  return new Conn(socket);
}

module.exports = { accept };
