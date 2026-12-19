// audio.js — every sound is synthesized with WebAudio: a piston-engine hum
// whose pitch follows the throttle, a two-note ring chime, a stall-warning
// beep and a landing thump. Nothing is loaded; the context starts on the
// first user gesture and M mutes the master gain.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engine = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a low-pass filter, plus a soft
    // sub-sine. setEngine() bends frequency and loudness with throttle.
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 2.2;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    filter.connect(gain).connect(this.master);
    const oscA = ctx.createOscillator(); oscA.type = 'sawtooth'; oscA.frequency.value = 62;
    const oscB = ctx.createOscillator(); oscB.type = 'square'; oscB.frequency.value = 31;
    const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 31;
    const subGain = ctx.createGain(); subGain.gain.value = 0.6;
    oscA.connect(filter); oscB.connect(filter);
    sub.connect(subGain).connect(gain);
    oscA.start(); oscB.start(); sub.start();
    this.engine = { oscA, oscB, sub, filter, gain };
  }

  setEngine(throttle, speedKt, running) {
    if (!this.engine) return;
    const t = this.ctx.currentTime;
    const rpm = 46 + throttle * 74 + Math.max(0, speedKt - 90) * 0.12;
    this.engine.oscA.frequency.setTargetAtTime(rpm, t, 0.08);
    this.engine.oscB.frequency.setTargetAtTime(rpm / 2, t, 0.08);
    this.engine.sub.frequency.setTargetAtTime(rpm / 2, t, 0.08);
    this.engine.filter.frequency.setTargetAtTime(300 + throttle * 900, t, 0.1);
    this.engine.gain.gain.setTargetAtTime(running ? 0.035 + throttle * 0.075 : 0, t, 0.12);
  }

  tone(freq, dur, { type = 'sine', gain = 0.16, slide = 0, delay = 0 } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  chime() { this.tone(880, 0.34, { gain: 0.14 }); this.tone(1318, 0.5, { gain: 0.12, delay: 0.09 }); }
  beep() { this.tone(1046, 0.13, { type: 'square', gain: 0.05 }); }
  click() { this.tone(660, 0.07, { type: 'triangle', gain: 0.08 }); }
  thump() { this.tone(74, 0.42, { gain: 0.34, slide: -38 }); this.tone(148, 0.2, { gain: 0.12, slide: -60 }); }
  crash() {
    this.tone(58, 0.9, { type: 'sawtooth', gain: 0.26, slide: -34 });
    this.tone(196, 0.5, { type: 'square', gain: 0.1, slide: -150, delay: 0.04 });
  }
  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.55, { type: 'triangle', gain: 0.15, delay: i * 0.13 }));
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.9;
    return this.muted;
  }
}
