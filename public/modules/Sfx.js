import { CONFIG } from './Constants.js';

/**
 * Sfx - tiny Web Audio synthesizer (no audio files needed).
 * Volume / mute come from CONFIG.SFX and can be overridden with the URL
 * query string: ?mute=1  or  ?volume=0.4
 */
export class Sfx {
    constructor() {
        this.ctx = null;
        this.master = null;
        this.noiseBuffer = null;

        const params = new URLSearchParams(window.location.search);
        this.muted = params.has('mute') ? params.get('mute') !== '0' : !!CONFIG.SFX.MUTED;
        const qVol = parseFloat(params.get('volume'));
        this.volume = Number.isFinite(qVol) ? Math.min(1, Math.max(0, qVol)) : CONFIG.SFX.VOLUME;

        // Browsers block audio until a user gesture (OBS browser sources do not).
        const unlock = () => this._ensure();
        window.addEventListener('pointerdown', unlock, { once: true });
        window.addEventListener('keydown', unlock, { once: true });
    }

    _ensure() {
        if (this.muted || this.volume <= 0) return false;
        if (!this.ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return false;
            this.ctx = new AC();
            this.master = this.ctx.createGain();
            this.master.gain.value = this.volume;
            this.master.connect(this.ctx.destination);

            // 1s of white noise, reused by every effect
            const len = this.ctx.sampleRate;
            this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
            const data = this.noiseBuffer.getChannelData(0);
            for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        }
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => { });
        return this.ctx.state !== 'closed';
    }

    _noise(t, dur) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        src.start(t, Math.random() * 0.5, dur);
        return src;
    }

    /** Light "whoosh" on launch. */
    whoosh() {
        if (!this._ensure()) return;
        const ctx = this.ctx, t = ctx.currentTime, dur = 0.35;

        const src = this._noise(t, dur);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 1.2;
        bp.frequency.setValueAtTime(500, t);
        bp.frequency.exponentialRampToValueAtTime(2200, t + dur);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.5, t + 0.12);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        src.connect(bp).connect(g).connect(this.master);
    }

    /** Soft, punchy "thud / poof" on impact. */
    thud() {
        if (!this._ensure()) return;
        const ctx = this.ctx, t = ctx.currentTime;

        // low thump
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(190, t);
        osc.frequency.exponentialRampToValueAtTime(55, t + 0.14);
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.9, t);
        og.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(og).connect(this.master);
        osc.start(t);
        osc.stop(t + 0.2);

        // snowy poof
        const src = this._noise(t, 0.22);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(3000, t);
        lp.frequency.exponentialRampToValueAtTime(500, t + 0.2);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.55, t);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        src.connect(lp).connect(ng).connect(this.master);
    }
}
