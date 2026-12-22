// Mythic trail effects and floating reaction icons.
import { MAX_PARTICLES, MAX_REACTION_FX, STAR_COLORS, STAR_GLYPHS } from '../config.js';
import { fillReactionIcon, pick } from '../utils/helpers.js';


// ---------------------------------------------------------------------------
// Effects: short-lived DOM star particles for Mythic reindeer.
// Each particle runs one Web Animation and removes itself when it ends; a timeout is a
// safety net (e.g. paused animations), and `live` bounds how many exist at once.
// ---------------------------------------------------------------------------
export class Effects {
  constructor(layer) {
    this.layer = layer;
    this.live = new Set();
  }

  star(x, y, facing) {
    if (!this.layer || this.live.size >= MAX_PARTICLES || typeof Element.prototype.animate !== 'function') return;

    const el = document.createElement('span');
    el.className = 'star-particle';
    el.textContent = pick(STAR_GLYPHS);
    el.style.color = pick(STAR_COLORS);
    el.style.fontSize = (14 + Math.random() * 8).toFixed(0) + 'px';
    this.layer.appendChild(el);

    const duration = 600 + Math.random() * 450;
    const driftX = -facing * (10 + Math.random() * 22); // drifts away from the walking direction
    const riseY = -(22 + Math.random() * 28);            // floats upward
    const rot0 = (Math.random() - 0.5) * 40;
    const rot1 = rot0 + (Math.random() - 0.5) * 120;
    const s0 = 0.55 + Math.random() * 0.25;
    const s1 = 0.85 + Math.random() * 0.4;
    const at = (dx, dy, rot, scale) =>
      'translate(' + (x + dx).toFixed(1) + 'px,' + (y + dy).toFixed(1) + 'px) translate(-50%,-50%) rotate(' +
      rot.toFixed(0) + 'deg) scale(' + scale.toFixed(2) + ')';

    const anim = el.animate([
      { opacity: 0, transform: at(0, 0, rot0, s0) },
      { opacity: 1, transform: at(driftX * 0.25, riseY * 0.25, rot0 + (rot1 - rot0) * 0.25, s1), offset: 0.18 },
      { opacity: 0, transform: at(driftX, riseY, rot1, s0 * 0.8) }
    ], { duration, easing: 'ease-out', fill: 'forwards' });

    const entry = { el, anim, timeout: null };
    const remove = () => {
      clearTimeout(entry.timeout);
      try { anim.cancel(); } catch (err) { /* already finished */ }
      if (el.parentNode) el.parentNode.removeChild(el);
      this.live.delete(entry);
    };
    anim.onfinish = remove;
    anim.oncancel = remove;
    entry.timeout = setTimeout(remove, duration + 400);
    this.live.add(entry);
  }

  clear() {
    Array.from(this.live).forEach((entry) => {
      clearTimeout(entry.timeout);
      try { entry.anim.cancel(); } catch (err) { /* already finished */ }
      if (entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    });
    this.live.clear();
  }
}


// ---------------------------------------------------------------------------
// ReactionFx: floating hearts / sparkles that rise from a deer's head after eating a snack.
// Same lifecycle rules as Effects: one Web Animation each, self-removing, hard-capped.
// ---------------------------------------------------------------------------
export class ReactionFx {
  constructor(layer) {
    this.layer = layer;
    this.live = new Set();
  }

  // `size` = icon height in px and `unit` = deer height / 96 (scales spread and rise with the deer).
  burst(x, y, glyph, count, kind, iconUrl, size, unit) {
    for (let i = 0; i < count; i++) this.float(x, y, glyph, kind, i * 70, iconUrl, size, unit);
  }

  float(x, y, glyph, kind, delay, iconUrl, size, unit) {
    if (!this.layer || this.live.size >= MAX_REACTION_FX || typeof Element.prototype.animate !== 'function') return;
    const el = document.createElement('span');
    el.className = 'reaction-fx ' + kind;
    fillReactionIcon(el, glyph, iconUrl);
    el.style.opacity = '0';
    const u = unit > 0 ? unit : 1;
    if (size > 0) {
      el.style.setProperty('--icon-size', Math.max(12, Math.round(size)) + 'px');
      el.style.fontSize = Math.max(12, Math.round(size)) + 'px';
    }
    this.layer.appendChild(el);

    const duration = 900 + Math.random() * 400;
    const sx = x + (Math.random() - 0.5) * 50 * u;
    const dx = (Math.random() - 0.5) * 40 * u;
    const rise = (45 + Math.random() * 35) * u;
    const at = (px, py, scale) =>
      'translate(' + px.toFixed(1) + 'px,' + py.toFixed(1) + 'px) translate(-50%,-100%) scale(' + scale.toFixed(2) + ')';

    const anim = el.animate([
      { opacity: 0, transform: at(sx, y, 0.5) },
      { opacity: 1, transform: at(sx + dx * 0.3, y - rise * 0.3, 1), offset: 0.2 },
      { opacity: 0, transform: at(sx + dx, y - rise, 0.9) }
    ], { duration, delay, easing: 'ease-out', fill: 'both' });

    const entry = { el, anim, timeout: null };
    const remove = () => {
      clearTimeout(entry.timeout);
      try { anim.cancel(); } catch (err) { /* already finished */ }
      if (el.parentNode) el.parentNode.removeChild(el);
      this.live.delete(entry);
    };
    anim.onfinish = remove;
    anim.oncancel = remove;
    entry.timeout = setTimeout(remove, duration + delay + 400);
    this.live.add(entry);
  }

  clear() {
    Array.from(this.live).forEach((entry) => {
      clearTimeout(entry.timeout);
      try { entry.anim.cancel(); } catch (err) { /* already finished */ }
      if (entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    });
    this.live.clear();
  }
}
