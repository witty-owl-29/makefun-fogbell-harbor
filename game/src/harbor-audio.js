// Synthesised harbor audio: no files, everything is WebAudio oscillators and
// filtered noise. Footsteps tell you where a warden is (panned, distance-quiet),
// splashes warn you, the bell lure rings true, gulls screech when they betray you.

let ctx = null;
let master = null;

export function ensureAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(ctx.destination);
}

function tone(freq, seconds, type, gain, slideTo, pan) {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + seconds);
  amp.gain.setValueAtTime(gain, ctx.currentTime);
  amp.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + seconds);
  let out = amp;
  if (pan !== undefined && ctx.createStereoPanner) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    amp.connect(panner); out = panner;
  }
  osc.connect(amp); out.connect(master);
  osc.start(); osc.stop(ctx.currentTime + seconds + 0.02);
}

function noiseBurst(seconds, gain, filterFreq, pan) {
  if (!ctx) return;
  const frames = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
  const source = ctx.createBufferSource(); source.buffer = buffer;
  const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = filterFreq;
  const amp = ctx.createGain(); amp.gain.value = gain;
  let out = amp;
  if (pan !== undefined && ctx.createStereoPanner) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    amp.connect(panner); out = panner;
  }
  source.connect(filter); filter.connect(amp); out.connect(master);
  source.start();
}

export const sfx = {
  playerStep(surface) {
    if (surface === 'shallows') noiseBurst(0.22, 0.20, 1400);
    else if (surface === 'straw') noiseBurst(0.10, 0.035, 2600);
    else noiseBurst(0.08, 0.07, 700);
  },
  wardenStep(pan, closeness) { noiseBurst(0.09, 0.02 + closeness * 0.10, 520, pan); },
  bellLure() { tone(1244, 0.9, 'sine', 0.16); tone(1866, 0.7, 'sine', 0.07); tone(932, 1.1, 'triangle', 0.08); },
  smokePuff() { noiseBurst(0.5, 0.14, 900); },
  muffleOil() { tone(392, 0.35, 'sine', 0.08, 262); },
  gullAlarm() { tone(1750, 0.28, 'sawtooth', 0.05, 1100); tone(1900, 0.22, 'sawtooth', 0.04, 1250); },
  suspicion() { tone(880, 0.16, 'triangle', 0.07, 1174); },
  spotted() { tone(196, 0.7, 'sawtooth', 0.16, 98); tone(392, 0.5, 'square', 0.06, 196); },
  foghorn() { tone(174, 1.4, 'triangle', 0.10, 164); tone(261, 1.4, 'sine', 0.05, 247); },
  gust() { noiseBurst(1.6, 0.06, 480); },
  cleared() { tone(523, 0.3, 'triangle', 0.10); setTimeout(() => tone(659, 0.3, 'triangle', 0.10), 130); setTimeout(() => tone(784, 0.55, 'triangle', 0.12), 260); },
};
