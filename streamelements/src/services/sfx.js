// WebAudio sound effects.
import { isHttpsUrl } from '../utils/emotes.js';


// ---------------------------------------------------------------------------
// SoundFx: Epic / Mythic spawn sounds. A custom URL plays through <audio>; with no URL a
// chime is synthesized with the Web Audio API (no external files). Every call is wrapped
// in try/catch so autoplay restrictions or a bad URL can never throw out of the widget.
// ---------------------------------------------------------------------------
const SFX_MAX_VOICES = 6;        // overlapping sounds allowed at once (OBS safety)

const SFX_RESUME_GRACE_MS = 1500; // drop a sound if the AudioContext took longer than this to wake


export class SoundFx {
  constructor(cfg) {
    this.cfg = cfg;
    this.ctx = null;
    this.master = null;
    this.active = 0;
  }

  // Plays the sound for a rarity. `force` ignores the sfxEnabled checkbox (preview buttons).
  play(rarity, force) {
    try {
      if (rarity !== 'Epic' && rarity !== 'Mythic') return;
      if (!force && !this.cfg.sfxEnabled) return;
      const volume = this.cfg.sfxVolume;
      if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
      const url = this.cfg.sfxUrls[rarity];
      if (url) this.playFile(url, volume);
      else this.playSynth(rarity, volume);
    } catch (err) {
      console.warn('[Reindeer] SFX failed', err);
    }
  }

  hold(ms) { // counts a sound as active for `ms`
    this.active++;
    setTimeout(() => { this.active = Math.max(0, this.active - 1); }, ms);
  }

  playFile(url, volume) {
    if (!isHttpsUrl(url)) { console.warn('[Reindeer] SFX URL must be an https URL'); return; }
    const audio = new Audio(url);
    audio.volume = volume;
    this.hold(8000);
    const p = audio.play();
    if (p && typeof p.catch === 'function') p.catch((err) => console.warn('[Reindeer] SFX blocked or failed', err));
  }

  audioContext() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      // Shared limiter so overlapping spawns never clip.
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      comp.connect(this.ctx.destination);
      this.master = comp;
    }
    return this.ctx;
  }

  playSynth(rarity, volume) {
    this.synthWith(volume, (ctx, out, t0) => (rarity === 'Mythic' ? this.mythic(ctx, out, t0) : this.epic(ctx, out, t0)));
  }

  // Snack eating sounds (cozy, short). Respects sfxEnabled and sfxVolume; never throws.
  playSnack(kind) {
    try {
      if (!this.cfg.sfxEnabled) return;
      const volume = this.cfg.sfxVolume;
      if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
      this.synthWith(volume, (ctx, out, t0) => {
        if (kind === 'rare') return this.snackChime(ctx, out, t0);
        if (kind === 'troll') return this.snackBoing(ctx, out, t0);
        return this.snackPop(ctx, out, t0, kind === 'uncommon' ? 1.25 : 1);
      });
    } catch (err) {
      console.warn('[Reindeer] Snack SFX failed', err);
    }
  }

  // Snowball sounds. kind: 'throw' (whoosh) | 'impact' (soft thud / poof). Respects sfxEnabled and sfxVolume.
  playSnow(kind) {
    try {
      if (!this.cfg.sfxEnabled) return;
      const volume = this.cfg.sfxVolume;
      if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
      this.synthWith(volume, (ctx, out, t0) => (kind === 'throw' ? this.whoosh(ctx, out, t0) : this.thud(ctx, out, t0)));
    } catch (err) {
      console.warn('[Reindeer] Snow SFX failed', err);
    }
  }

  noiseBuffer(ctx) {
    if (!this.noise || this.noiseCtx !== ctx) {
      const len = Math.floor(ctx.sampleRate * 0.5);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noise = buf;
      this.noiseCtx = ctx;
    }
    return this.noise;
  }

  // Filtered noise burst with a gain envelope; `sweep` = [f0, f1] glides the filter.
  noiseBurst(ctx, dest, t0, type, sweep, dur, peak, attack) {
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    src.buffer = this.noiseBuffer(ctx);
    filter.type = type;
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(sweep[0], t0);
    filter.frequency.exponentialRampToValueAtTime(sweep[1], t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(t0);
    src.stop(t0 + dur + 0.03);
    src.onended = () => { try { src.disconnect(); filter.disconnect(); g.disconnect(); } catch (e) { /* already gone */ } };
  }

  // Light airy whoosh: band-passed noise sweeping upward.
  whoosh(ctx, dest, t0) {
    this.noiseBurst(ctx, dest, t0, 'bandpass', [500, 2400], 0.3, 0.45, 0.12);
    return 0.35;
  }

  // Soft punchy thud with a short "poof" of low-passed noise.
  thud(ctx, dest, t0) {
    this.blip(ctx, dest, t0, 180, 55, 0.14, 0.7, 'sine');
    this.noiseBurst(ctx, dest, t0, 'lowpass', [1400, 400], 0.14, 0.5, 0.01);
    return 0.2;
  }

  // Wardrobe unlock chime. level: 'common' | 'rare' | 'ultra'. Respects sfxEnabled and sfxVolume.
  playWardrobe(level) {
    try {
      if (!this.cfg.sfxEnabled) return;
      const volume = this.cfg.sfxVolume;
      if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
      this.synthWith(volume, (ctx, out, t0) => this.wardrobeChime(ctx, out, t0, level));
    } catch (err) {
      console.warn('[Reindeer] Wardrobe SFX failed', err);
    }
  }

  // Runs `build(ctx, out, t0)` (returns the sound length in seconds) once the AudioContext is awake.
  synthWith(volume, build) {
    const ctx = this.audioContext();
    if (!ctx) return;
    const asked = Date.now();
    const go = () => {
      try {
        if (Date.now() - asked > SFX_RESUME_GRACE_MS) return; // stale: autoplay unlocked much later
        const out = ctx.createGain();
        out.gain.value = volume * 0.9;
        out.connect(this.master);
        const t0 = ctx.currentTime + 0.03;
        const length = build(ctx, out, t0);
        this.hold(length * 1000 + 200);
        setTimeout(() => { try { out.disconnect(); } catch (e) { /* already gone */ } }, length * 1000 + 300);
      } catch (err) {
        console.warn('[Reindeer] SFX synth failed', err);
      }
    };
    if (ctx.state === 'suspended') {
      try {
        const r = ctx.resume();
        if (r && typeof r.then === 'function') r.then(go).catch(() => { /* autoplay still locked */ });
        else go();
      } catch (err) { /* autoplay still locked */ }
    } else {
      go();
    }
  }

  // One soft bell note: sine fundamental plus quiet upper partials, exponential decay.
  bell(ctx, dest, freq, start, dur, peak, detuneCents) {
    const partials = freq < 2000 ? [[1, 1], [2, 0.28], [3.01, 0.1]] : [[1, 1]];
    partials.forEach(([ratio, amp]) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      if (detuneCents) osc.detune.value = detuneCents;
      const level = Math.max(0.0002, peak * amp);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(level, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur / ratio ** 0.35);
      osc.connect(g);
      g.connect(dest);
      osc.start(start);
      osc.stop(start + dur + 0.05);
      osc.onended = () => { try { osc.disconnect(); g.disconnect(); } catch (e) { /* already gone */ } };
    });
  }

  // One short pitched blip that glides f0 -> f1 (the building block of pop / chomp / boing).
  blip(ctx, dest, t0, f0, f1, dur, peak, type) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(f0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
    osc.onended = () => { try { osc.disconnect(); g.disconnect(); } catch (e) { /* already gone */ } };
  }

  // Common / Uncommon: soft cute pop followed by a tiny chomp.
  snackPop(ctx, dest, t0, pitch) {
    this.blip(ctx, dest, t0, 640 * pitch, 240 * pitch, 0.09, 0.5);
    this.blip(ctx, dest, t0 + 0.1, 520 * pitch, 200 * pitch, 0.08, 0.32);
    return 0.3;
  }

  // Rare: brief bright chime (three rising bells plus a sparkle).
  snackChime(ctx, dest, t0) {
    [1318.51, 1760, 2349.32].forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.07, 0.55, 0.16));
    this.bell(ctx, dest, 3135.96, t0 + 0.22, 0.4, 0.07);
    return 0.85;
  }

  // Festive unlock chime: 2 soft bells (common), a 3-note arpeggio (rare), a rising 5-note chime with shimmer (ultra).
  wardrobeChime(ctx, dest, t0, level) {
    const notes = level === 'ultra' ? [783.99, 987.77, 1174.66, 1567.98, 1975.53]
      : level === 'rare' ? [880, 1108.73, 1318.51] : [1046.5, 1318.51];
    notes.forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.1, 0.55, level === 'ultra' ? 0.16 : 0.12));
    if (level === 'ultra') {
      [2093, 2637.02, 3135.96].forEach((f, i) => this.bell(ctx, dest, f, t0 + 0.5 + i * 0.1, 0.5, 0.06));
      return 1.3;
    }
    return level === 'rare' ? 0.9 : 0.7;
  }

  // Troll / Spicy: comedic startled boing with a squeak on top.
  snackBoing(ctx, dest, t0) {
    this.blip(ctx, dest, t0, 260, 900, 0.14, 0.45, 'triangle');
    this.blip(ctx, dest, t0 + 0.14, 900, 160, 0.3, 0.4, 'triangle');
    this.blip(ctx, dest, t0 + 0.04, 1500, 2100, 0.1, 0.08, 'sawtooth');
    return 0.6;
  }

  // Epic: warm 3-note bell arpeggio (C5 E5 G5), about 0.75s.
  epic(ctx, dest, t0) {
    [523.25, 659.25, 783.99].forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.14, 0.5, 0.2));
    return 0.8;
  }

  // Mythic: five rising harp-bell notes (one per star), a shimmering detuned chord and
  // high sparkle overtones, about 1.4s. Richer, higher and longer than Epic.
  mythic(ctx, dest, t0) {
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.09, 0.7, 0.14));
    [523.25, 783.99, 1046.5, 1318.51].forEach((f) => {
      this.bell(ctx, dest, f, t0 + 0.4, 1.0, 0.1, -6);
      this.bell(ctx, dest, f, t0 + 0.4, 1.0, 0.1, 6); // detuned pair = slow shimmer
    });
    [2093, 2637.02, 3135.96, 2637.02, 4186].forEach((f, i) => this.bell(ctx, dest, f, t0 + 0.5 + i * 0.12, 0.3, 0.05));
    return 1.45;
  }
}
