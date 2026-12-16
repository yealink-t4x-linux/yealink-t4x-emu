// SPDX-License-Identifier: AGPL-3.0-or-later
// The phone's sound in the browser. The phone works at 16 kHz mono; the
// browser at its own rate (usually 48 kHz). Playback: a jitter buffer of
// 16 kHz samples, read out with linear interpolation. Microphone: averaged
// down to 16 kHz and posted back in 20 ms frames.
const RATE = 16000;
const CAP = RATE * 2;            // two seconds of room
const START = RATE * 0.08;       // play from 80 ms buffered
const TOO_MUCH = RATE * 0.3;     // more than this buffered (the phone's clock runs fast)...
const KEEP = RATE * 0.1;         // ...skip down to this
const FRAME = 320;               // 20 ms

class T48Audio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(CAP);
    this.r = 0; this.n = 0; this.pos = 0; this.playing = false;
    this.step = RATE / sampleRate;
    this.mic = new Int16Array(FRAME); this.micN = 0;
    this.acc = 0; this.accN = 0; this.micPos = 0;
    this.port.onmessage = (e) => {
      const pcm = e.data;  // Int16Array
      for (let i = 0; i < pcm.length; i++) {
        if (this.n === CAP) { this.r = (this.r + 1) % CAP; this.n--; }
        this.buf[(this.r + this.n) % CAP] = pcm[i] / 32768;
        this.n++;
      }
      if (this.n > TOO_MUCH) { const skip = this.n - KEEP; this.r = (this.r + skip) % CAP; this.n -= skip; }
    };
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const o = out[0];
    if (!this.playing && this.n >= START) this.playing = true;
    for (let i = 0; i < o.length; i++) {
      if (!this.playing || this.n < 2) { o[i] = 0; this.playing = false; continue; }
      const a = this.buf[this.r], b = this.buf[(this.r + 1) % CAP];
      o[i] = a + (b - a) * this.pos;
      this.pos += this.step;
      while (this.pos >= 1) { this.pos -= 1; this.r = (this.r + 1) % CAP; this.n--; }
    }
    for (let c = 1; c < out.length; c++) out[c].set(o);

    const input = inputs[0] && inputs[0][0];
    if (input) {
      for (let i = 0; i < input.length; i++) {
        this.acc += input[i]; this.accN++;
        this.micPos += this.step;
        if (this.micPos >= 1) {
          this.micPos -= 1;
          const v = Math.max(-1, Math.min(1, this.acc / this.accN));
          this.acc = 0; this.accN = 0;
          this.mic[this.micN++] = v * 32767;
          if (this.micN === FRAME) {
            this.port.postMessage(this.mic, [this.mic.buffer]);
            this.mic = new Int16Array(FRAME); this.micN = 0;
          }
        }
      }
    }
    return true;
  }
}

registerProcessor('t48-audio', T48Audio);
