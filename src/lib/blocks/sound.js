// Sound effects for Allcan Blocks, synthesised with the Web Audio API (no audio files).
// Browsers only allow sound after the player has interacted with the page, so the audio context is created on the
// first call after a pointer event. Muting is remembered in localStorage ("bb-mute").

let ctx = null, master = null, muted = false;
try { muted = localStorage.getItem("bb-mute") === "1"; } catch {}

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem("bb-mute", m ? "1" : "0"); } catch {}
  if (master) master.gain.value = m ? 0 : 0.5;
}

/** Create / resume the audio context. Call from a user gesture (pointerdown) so later sounds are allowed. */
export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}
const ready = () => (!muted && unlock()) || null;

// a tone with an attack/decay envelope
function tone(freq, start, dur, { type = "sine", vol = 0.3, slide = 0, attack = 0.005 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + start;
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

// a burst of filtered noise
let noiseBuf = null;
function noise(start, dur, { vol = 0.3, type = "bandpass", freq = 2000, q = 1, sweepTo = 0 } = {}) {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime + start;
  src.buffer = noiseBuf;
  f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
}

/** A piece is put down: a soft wooden tap. */
export function sPlace() {
  if (!ready()) return;
  tone(180, 0, 0.09, { type: "triangle", vol: 0.25, slide: 0.6 });
  noise(0, 0.05, { vol: 0.12, freq: 1800, q: 2 });
}

/** Lines cleared: a rising arpeggio; more lines = more and higher notes; a combo raises the key. */
export function sClear(lines, streak = 1) {
  if (!ready()) return;
  const key = Math.pow(2, Math.min(streak - 1, 6) / 12);               // up a semitone per combo step
  const scale = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568, 2093];  // C major arpeggio
  const n = Math.min(scale.length, 2 + lines);
  for (let i = 0; i < n; i++) {
    tone(scale[i] * key, i * 0.055, 0.35, { type: "triangle", vol: 0.22 });
    tone(scale[i] * key * 2, i * 0.055, 0.2, { type: "sine", vol: 0.06 });
  }
  noise(0, 0.25, { vol: 0.05, type: "highpass", freq: 6000 });          // a little sparkle
}

/** Hammer: a dull knock, then the crack of the block breaking. */
export function sHammer() {
  if (!ready()) return;
  tone(110, 0, 0.12, { type: "sine", vol: 0.45, slide: 0.5 });
  noise(0, 0.06, { vol: 0.35, freq: 900, q: 1 });
  noise(0.1, 0.18, { vol: 0.3, freq: 3500, q: 0.8, sweepTo: 1500 });
  for (let i = 0; i < 4; i++) noise(0.12 + i * 0.035, 0.05, { vol: 0.15, freq: 2500 + Math.random() * 3000, q: 4 });
}

/** Bomb: a deep boom with a roar of noise, then crackling fire. */
export function sBomb() {
  if (!ready()) return;
  tone(90, 0, 0.6, { type: "sine", vol: 0.7, slide: 0.35 });
  tone(55, 0, 0.8, { type: "triangle", vol: 0.4, slide: 0.5 });
  noise(0, 0.9, { vol: 0.55, type: "lowpass", freq: 3000, q: 0.7, sweepTo: 200 });
  for (let i = 0; i < 9; i++) noise(0.25 + Math.random() * 0.55, 0.04, { vol: 0.12, freq: 1500 + Math.random() * 3500, q: 6 });
}

/** A bomb is given: a quick sparkle of bells. */
export function sGift() {
  if (!ready()) return;
  [1318.5, 1760, 2349.3].forEach((f, i) => tone(f, i * 0.07, 0.3, { type: "sine", vol: 0.15 }));
}

/** Game over: a falling, deflating phrase; a short fanfare if it is a new best score. */
export function sOver(record = false) {
  if (!ready()) return;
  if (record) {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.12, i === 3 ? 0.6 : 0.18, { type: "square", vol: 0.1 }));
    tone(1046.5, 0.36, 0.6, { type: "triangle", vol: 0.15 });
    return;
  }
  [392, 349.23, 311.13, 261.63].forEach((f, i) => tone(f, i * 0.2, i === 3 ? 0.7 : 0.22, { type: "triangle", vol: 0.22, slide: i === 3 ? 0.85 : 1 }));
}
