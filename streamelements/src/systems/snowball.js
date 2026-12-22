// Snowball projectiles and the throw toast.
import { CRIT_BALL_SCALE, CRIT_FLIGHT_MUL, DODGE_OVERSHOOT_P, DODGE_REACT_P, SNOW_FLIGHT_MS, SNOW_MAX_PARTICLES, SNOW_SELF_FLIGHT_MS, STAGE_H, STAGE_W, TOAST_ARROW, TOAST_OUT_MS, TOAST_PX, TOAST_SNOWFLAKE } from '../config.js';


// ---------------------------------------------------------------------------
// ToastFx: pixel-art "sender -> target" toast in a fixed overlay (outside the scaled stage). It is placed at
// left: posX% / top: posY% and centred on that point, so the SE "Snow Toast" fields position it freely.
// One toast at a time; a new one replaces the current one (and the preview sample, which returns afterwards).
// ---------------------------------------------------------------------------
export class ToastFx {
  constructor(overlay, tcfg) {
    this.cfg = tcfg;
    this.timers = [];
    this.overlay = overlay;
    const o = overlay.style;
    const c = tcfg.colors;
    o.setProperty('--toast-bg', c.bg);
    o.setProperty('--toast-border', c.border);
    o.setProperty('--toast-sender', c.sender);
    o.setProperty('--toast-target', c.target);
    o.setProperty('--toast-accent', c.accent);
    o.setProperty('--toast-font-size', tcfg.fontSize + 'px');
    this.anchor = document.createElement('div');
    this.anchor.id = 'toast-anchor';
    this.anchor.style.left = tcfg.posX + '%';
    this.anchor.style.top = tcfg.posY + '%';
    this.anchor.style.transform = 'translate(-50%, -50%) scale(' + tcfg.scale + ')';
    overlay.appendChild(this.anchor);
    this.showPreview();
  }

  // Builds a crisp inline SVG from a bitmap: one <rect> per horizontal run, fill = currentColor.
  pixelSvg(rows, className) {
    const w = rows[0].length;
    const h = rows.length;
    let rects = '';
    rows.forEach((row, y) => {
      const re = /#+/g;
      let m;
      while ((m = re.exec(row))) rects += '<rect x="' + m.index + '" y="' + y + '" width="' + m[0].length + '" height="1"/>';
    });
    const wrap = document.createElement('span');
    wrap.innerHTML = '<svg class="' + className + '" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h +
      '" width="' + w * TOAST_PX + '" height="' + h * TOAST_PX + '" shape-rendering="crispEdges" fill="currentColor">' + rects + '</svg>';
    return wrap.firstChild;
  }

  textEl(cls, text) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    return span;
  }

  build(sender, target, isSelfHit) {
    const el = document.createElement('div');
    el.className = 'toast';
    try {
      if (this.cfg.iconUrl) {
        const img = document.createElement('img');
        img.className = 'icon';
        img.alt = '';
        img.src = this.cfg.iconUrl;
        el.appendChild(img);
      } else {
        el.appendChild(this.pixelSvg(TOAST_SNOWFLAKE, 'icon'));
      }
    } catch (err) { /* the icon must never block the text */ }
    el.appendChild(this.textEl('who sender', sender));
    if (isSelfHit) {
      el.appendChild(this.textEl('self-msg', 'hit themselves!'));
    } else {
      try { el.appendChild(this.pixelSvg(TOAST_ARROW, 'arrow')); } catch (err) { /* decorative */ }
      el.appendChild(this.textEl('who target', target));
    }
    return el;
  }

  clearTimers() {
    this.timers.forEach((id) => clearTimeout(id));
    this.timers = [];
  }

  showPreview() {
    this.anchor.textContent = '';
    if (!this.cfg.preview) return;
    const el = this.build('Sender', 'Target', false);
    el.style.animation = 'none'; // static while positioning
    this.anchor.appendChild(el);
  }

  show(sender, target, isSelfHit) {
    try {
      this.clearTimers();
      this.anchor.textContent = '';
      const el = this.build(String(sender), String(target), !!isSelfHit);
      this.anchor.appendChild(el);
      void el.offsetWidth; // reflow: the pop-in always restarts from its first frame
      this.timers.push(setTimeout(() => el.classList.add('out'), Math.max(0, this.cfg.durationMs - TOAST_OUT_MS)));
      this.timers.push(setTimeout(() => {
        if (el.parentNode) el.parentNode.removeChild(el);
        this.showPreview();
      }, this.cfg.durationMs));
    } catch (err) {
      console.warn('[Reindeer] Toast failed', err);
    }
  }

  test() { this.show('Sender', 'Target', false); }

  clear() {
    this.clearTimers();
    this.showPreview();
  }
}


// ---------------------------------------------------------------------------
// SnowFx: snowball projectiles and impact particles (plain DOM, updated from the shared tick).
// A ball follows a parabolic arc toward the target's LIVE position, so it always connects.
// ---------------------------------------------------------------------------
export class SnowFx {
  constructor(layer, world) {
    this.layer = layer;
    this.world = world;
    this.balls = [];
    this.parts = [];
  }

  // sender: Reindeer or null (null / no deer = launched from a screen edge). Returns true when thrown.
  // forced: 'dodge' | 'crit' | 'normal' (test buttons); otherwise rolled from the configured chances.
  // Frozen targets and self-tosses never dodge; a crit is only rolled when the hit was not dodged.
  launch(sender, target, forced) {
    if (!this.layer || !target || target.destroyed) return false;
    const selfHit = sender === target;
    let outcome = forced;
    if (!outcome) {
      const c = this.world.cfg;
      if (!selfHit && !target.frozen && Math.random() < c.dodgeChance) outcome = 'dodge';
      else outcome = Math.random() < c.critChance ? 'crit' : 'normal';
    }
    if (outcome === 'dodge' && (selfHit || target.frozen)) outcome = 'normal';
    const crit = outcome === 'crit';
    let sx;
    let sy;
    if (sender && !sender.destroyed) {
      const pos = sender.holdPos();
      sx = pos.x;
      sy = pos.y;
    } else {
      sx = Math.random() < 0.5 ? -24 : STAGE_W + 24;
      sy = STAGE_H * (0.5 + Math.random() * 0.15);
    }
    const dist = Math.abs(target.x - sx);
    const el = document.createElement('div');
    el.className = 'snowball' + (crit ? ' crit' : '');
    el.style.transform = 'translate3d(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px,0)' + (crit ? ' scale(' + CRIT_BALL_SCALE + ')' : '');
    this.layer.appendChild(el);
    this.balls.push({
      el, sx, sy, t: 0, target, outcome, crit, locked: false,
      dur: (selfHit ? SNOW_SELF_FLIGHT_MS : SNOW_FLIGHT_MS) * (crit ? CRIT_FLIGHT_MUL : 1),
      arc: selfHit ? 380 : 110 + dist * 0.12,
      lx: target.x, ly: target.y
    });
    if (this.world.sfx) this.world.sfx.playSnow('throw');
    return true;
  }

  particle(x, y, vx, vy, size, life, ice) {
    if (this.parts.length >= SNOW_MAX_PARTICLES) return;
    const el = document.createElement('div');
    el.className = 'snow-px' + (ice ? ' ice' : '');
    el.style.width = size + 'px';
    el.style.height = size + 'px';
    this.layer.appendChild(el);
    this.parts.push({ el, x, y, vx, vy, t: 0, life });
  }

  // Impact burst: 6-10 pixel snow particles scattering outward with light gravity.
  burst(x, y) {
    const n = 6 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2 + Math.random() * 3.5;
      this.particle(x, y, Math.cos(a) * sp, Math.sin(a) * sp - 1.5, 4 + Math.floor(Math.random() * 3) * 2,
        450 + Math.random() * 250, Math.random() < 0.35);
    }
  }

  // A few tiny short-lived specks drifting off the target's head.
  specks(x, y) {
    for (let i = 0; i < 4; i++) {
      this.particle(x + (Math.random() - 0.5) * 24, y, (Math.random() - 0.5) * 1.6, -0.6 - Math.random() * 0.8, 3,
        350 + Math.random() * 150, true);
    }
  }

  update(delta) {
    if (!this.balls.length && !this.parts.length) return;
    const ms = delta * 16.667;

    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      b.t += ms;
      const dodged = b.outcome === 'dodge';
      const raw = b.t / b.dur;
      const p = Math.min(dodged ? DODGE_OVERSHOOT_P : 1, raw);
      if (dodged && !b.locked && raw >= DODGE_REACT_P) { // the target reacts; the ball keeps its current aim and flies past
        b.locked = true;
        if (!b.target.destroyed) b.target.dodge();
      }
      if (!b.locked && !b.target.destroyed) { // keep tracking the live position (aim at the head / upper body)
        b.lx = b.target.x;
        b.ly = b.target.y - b.target.displayH() * 0.7;
      }
      const x = b.sx + (b.lx - b.sx) * p;
      const y = b.sy + (b.ly - b.sy) * p - 4 * b.arc * p * (1 - p);
      b.el.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) rotate(' + (p * 540).toFixed(0) + 'deg)' +
        (b.crit ? ' scale(' + CRIT_BALL_SCALE + ')' : '');
      if (dodged) {
        if (p > 1) b.el.style.opacity = Math.max(0, 1 - (p - 1) / (DODGE_OVERSHOOT_P - 1)).toFixed(2);
        if (p >= DODGE_OVERSHOOT_P) {
          if (b.el.parentNode) b.el.parentNode.removeChild(b.el);
          this.balls.splice(i, 1);
        }
        continue;
      }
      if (p >= 1) {
        if (b.el.parentNode) b.el.parentNode.removeChild(b.el);
        this.balls.splice(i, 1);
        this.burst(b.lx, b.ly);
        if (b.crit) this.burst(b.lx, b.ly);
        if (this.world.sfx) this.world.sfx.playSnow('impact');
        if (!b.target.destroyed) b.target.hit(b.crit);
      }
    }

    for (let i = this.parts.length - 1; i >= 0; i--) {
      const q = this.parts[i];
      q.t += ms;
      if (q.t >= q.life) {
        if (q.el.parentNode) q.el.parentNode.removeChild(q.el);
        this.parts.splice(i, 1);
        continue;
      }
      q.vy += 0.18 * delta; // light gravity
      q.x += q.vx * delta;
      q.y += q.vy * delta;
      q.vx *= 0.985;
      q.el.style.opacity = (1 - q.t / q.life).toFixed(2);
      q.el.style.transform = 'translate3d(' + q.x.toFixed(1) + 'px,' + q.y.toFixed(1) + 'px,0)';
    }
  }

  clear() {
    this.balls.forEach((b) => { if (b.el.parentNode) b.el.parentNode.removeChild(b.el); });
    this.parts.forEach((q) => { if (q.el.parentNode) q.el.parentNode.removeChild(q.el); });
    this.balls = [];
    this.parts = [];
  }
}
