// Raid Parade: right-to-left stampede with a pixel-font banner.
import { ANIM_SPEED, FLOOR_PAD, GRAVITY, GROUND_Y, RARITY_SCALE, STAGE_H, STAGE_W } from '../config.js';
import { cssUrl, pick } from '../utils/helpers.js';


// ---------------------------------------------------------------------------
// RaidParade: temporary right-to-left stampede for StreamElements raid-latest events.
// Strictly visual: never added to World.map, GameLogic.state, wardrobe, or persistence.
// ---------------------------------------------------------------------------
const RAID_RARITIES = ['Common', 'Common', 'Uncommon', 'Uncommon', 'Rare', 'Rare', 'Epic', 'Mythic'];


// Crisp 5x7 pixel bitmap font (7 logical px tall) for the low-res Raid Parade flag canvas.
// Drawn directly with 1px fillRects: zero anti-aliasing, wide open counters, 100% sharp at 1:1 deer scale.
const PIXEL_FONT_5X7 = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#..##', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'],
  J: ['..###', '...#.', '...#.', '...#.', '#..#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#..##', '#.#.#', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['.#.', '##.', '.#.', '.#.', '.#.', '.#.', '###'],
  2: ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['#..#.', '#..#.', '#..#.', '#####', '...#.', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '####.', '#...#', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  ' ': ['...', '...', '...', '...', '...', '...', '...'],
  '!': ['#', '#', '#', '#', '#', '.', '#'],
  ',': ['..', '..', '..', '..', '..', '.#', '#.'],
  '.': ['.', '.', '.', '.', '.', '.', '#'],
  '_': ['....', '....', '....', '....', '....', '....', '####'],
  '-': ['...', '...', '...', '###', '...', '...', '...'],
  '\'': ['#', '#', '.', '.', '.', '.', '.'],
  ':': ['.', '.', '#', '.', '.', '#', '.'],
  '?': ['.###.', '#...#', '...#.', '..#..', '..#..', '.....', '..#..'],
  '/': ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....'],
  '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....']
};


export class RaidParade {
  constructor(deerLayer, fxLayer, assets, cfg) {
    this.deerLayer = deerLayer;
    this.fxLayer = fxLayer;
    this.assets = assets;
    this.cfg = cfg;
    this.runners = [];
    this.timers = new Set();
  }

  // Picks a banner-safe name: prefers the ASCII Twitch login, falls back to a stripped display name,
  // then 'Raider' when nothing alphanumeric survives.
  sanitizeBannerName(event) {
    const candidates = [event.name, event.username, event.login, event.displayName]
      .filter((s) => typeof s === 'string' && s.trim());
    const strip = (s) => Array.from(s).filter((ch) => ch !== '?' && PIXEL_FONT_5X7[ch.toUpperCase()]).join('').trim();
    const usable = (s) => /[A-Z0-9]/i.test(s);
    for (const c of candidates) if (strip(c) === c.trim() && usable(c)) return c.trim(); // fully supported
    for (const c of candidates) { const s = strip(c); if (usable(s)) return s; }
    return 'Raider';
  }

  // Builds the offscreen flat banner buffer (warm festive red cloth + #593a2b 1px pixel-rounded
  // outline + crisp 5x7 pixel bitmap text) for column-slice waving.
  bakeBannerBuffer(text) {
    const upper = String(text || '').toUpperCase();
    const glyphs = [];
    const letterGap = 1;
    let textW = 0;
    for (let i = 0; i < upper.length; i++) {
      const g = PIXEL_FONT_5X7[upper[i]] || PIXEL_FONT_5X7['?'];
      glyphs.push(g);
      textW += g[0].length + (i > 0 ? letterGap : 0);
    }

    const padX = 6;
    const flagW = Math.max(48, textW + padX * 2);
    const flagH = 21;
    const buf = document.createElement('canvas');
    buf.width = flagW;
    buf.height = flagH;
    const bctx = buf.getContext('2d');
    bctx.imageSmoothingEnabled = false;

    // Cloth body (warm festive red) with 1px pixel-rounded corners.
    bctx.fillStyle = '#d63a3a';
    bctx.fillRect(1, 1, flagW - 2, flagH - 2);
    // Top highlight and bottom shade stripes inside the cloth.
    bctx.fillStyle = '#ee635c';
    bctx.fillRect(2, 2, flagW - 4, 1);
    bctx.fillStyle = '#b0272b';
    bctx.fillRect(2, flagH - 3, flagW - 4, 1);

    // 1px warm dark-brown outline (#593a2b) with pixel-rounded corners.
    bctx.fillStyle = '#593a2b';
    bctx.fillRect(1, 0, flagW - 2, 1);
    bctx.fillRect(1, flagH - 1, flagW - 2, 1);
    bctx.fillRect(0, 1, 1, flagH - 2);
    bctx.fillRect(flagW - 1, 1, 1, flagH - 2);
    bctx.fillRect(1, 1, 1, 1);
    bctx.fillRect(flagW - 2, 1, 1, 1);
    bctx.fillRect(1, flagH - 2, 1, 1);
    bctx.fillRect(flagW - 2, flagH - 2, 1, 1);
    // Clear the 4 outer corner pixels so the corners stay pixel-rounded.
    bctx.clearRect(0, 0, 1, 1);
    bctx.clearRect(flagW - 1, 0, 1, 1);
    bctx.clearRect(0, flagH - 1, 1, 1);
    bctx.clearRect(flagW - 1, flagH - 1, 1, 1);

    // Draw crisp 5x7 bitmap text: 1px #593a2b drop-shadow pass, then warm white #fff8ee pass.
    const startX = Math.floor((flagW - textW) / 2);
    const startY = Math.floor((flagH - 7) / 2);
    const stamp = (color, dx, dy) => {
      bctx.fillStyle = color;
      let cx = startX;
      for (let i = 0; i < glyphs.length; i++) {
        const g = glyphs[i];
        const gw = g[0].length;
        for (let row = 0; row < 7; row++) {
          const line = g[row];
          for (let col = 0; col < gw; col++) {
            if (line[col] === '#') bctx.fillRect(cx + col + dx, startY + row + dy, 1, 1);
          }
        }
        cx += gw + letterGap;
      }
    };
    stamp('#593a2b', 0, 1);
    stamp('#593a2b', 1, 1);
    stamp('#fff8ee', 0, 0);

    return { buf, flagW, flagH };
  }

  // Creates the low-resolution visible <canvas> for the straight pixel pole + waving cloth banner.
  createFlagCanvas(text, scale) {
    const baked = this.bakeBannerBuffer(text);
    const poleBottom = 78;
    const flagStartX = 4; // overlaps pole's right outline by 1px so cloth attaches cleanly
    const flagStartY = 6; // headroom above banner for round finial + upward wave crests
    const cw = flagStartX + baked.flagW + 1;
    const ch = poleBottom + 2;

    const cv = document.createElement('canvas');
    cv.className = 'raid-flag-canvas';
    cv.width = cw;
    cv.height = ch;
    cv.style.position = 'absolute';
    cv.style.top = '0';
    cv.style.left = '0';
    cv.style.pointerEvents = 'none';
    cv.style.imageRendering = 'pixelated';
    cv.style.width = (cw * scale).toFixed(1) + 'px';
    cv.style.height = (ch * scale).toFixed(1) + 'px';
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    const flag = {
      cv, ctx, text, scale,
      buf: baked.buf, flagW: baked.flagW, flagH: baked.flagH,
      cw, ch, poleBottom, flagStartX, flagStartY,
      phase: 0, accMs: 0
    };
    this.drawFlagCanvas(flag);
    return flag;
  }

  // Renders straight vertical pixel wood pole + tiny round finial + 1px column-slice waving cloth.
  drawFlagCanvas(flag) {
    const { ctx, buf, flagW, flagH, cw, ch, poleBottom, flagStartX, flagStartY, phase } = flag;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, cw, ch);

    // Tiny pixel round finial at top of pole (x = 1..4, y = 0..3).
    ctx.fillStyle = '#593a2b';
    ctx.fillRect(2, 0, 2, 1);
    ctx.fillRect(1, 1, 1, 2);
    ctx.fillRect(4, 1, 1, 2);
    ctx.fillRect(2, 3, 2, 1);
    ctx.fillStyle = '#fff0b3';
    ctx.fillRect(2, 1, 1, 1);
    ctx.fillStyle = '#e0ac52';
    ctx.fillRect(3, 1, 1, 1);
    ctx.fillRect(2, 2, 1, 1);
    ctx.fillStyle = '#c48836';
    ctx.fillRect(3, 2, 1, 1);

    // Straight vertical 2px wood pole with 1px #593a2b outline.
    const shaftH = poleBottom - 4;
    ctx.fillStyle = '#593a2b';
    ctx.fillRect(1, 4, 1, shaftH);
    ctx.fillRect(4, 4, 1, shaftH);
    ctx.fillRect(2, poleBottom, 2, 1);
    ctx.fillStyle = '#b87c4b';
    ctx.fillRect(2, 4, 1, shaftH);
    ctx.fillStyle = '#915832';
    ctx.fillRect(3, 4, 1, shaftH);

    // Copy the banner in 1px vertical slices with a smooth, long-wavelength sine wave pinned at x = 0.
    const denom = Math.max(1, flagW - 1);
    const maxAmp = 1.8;
    const freq = 0.065;
    for (let sx = 0; sx < flagW; sx++) {
      const t = sx / denom;
      const angle = sx * freq - phase;
      const dy = Math.round(Math.sin(angle) * maxAmp * t);
      ctx.drawImage(buf, sx, 0, 1, flagH, flagStartX + sx, flagStartY + dy, 1, flagH);

      // Subtle 1-step cloth highlight / shade on wave slopes (interior cloth only).
      if (t > 0.15 && sx < flagW - 1) {
        const slope = Math.cos(angle) * t;
        if (slope > 0.35) {
          ctx.fillStyle = 'rgba(255, 245, 220, 0.14)';
          ctx.fillRect(flagStartX + sx, flagStartY + dy + 1, 1, flagH - 2);
        } else if (slope < -0.35) {
          ctx.fillStyle = 'rgba(89, 58, 43, 0.18)';
          ctx.fillRect(flagStartX + sx, flagStartY + dy + 1, 1, flagH - 2);
        }
      }
    }
  }

  start(raiderName, amount) {
    if (!this.deerLayer) return;
    const cleanName = String(raiderName || 'Raider').trim().slice(0, 32) || 'Raider';
    const viewers = Math.max(1, Math.floor(Number(amount) || 1));
    const minC = Math.min(this.cfg.raidMinCount, this.cfg.raidMaxCount);
    const maxC = Math.max(this.cfg.raidMinCount, this.cfg.raidMaxCount);
    const followerCount = Math.min(maxC, Math.max(minC, Math.ceil(viewers / 5)));

    // Leader runs at the front carrying the pixel-art waving flag.
    this.spawnRunner({
      rarity: 'Mythic',
      isLeader: true,
      bannerText: 'Welcome, ' + cleanName + '!',
      speed: 5.0,
      y: Math.min(GROUND_Y + 12, STAGE_H - FLOOR_PAD)
    });

    // Followers stagger behind in an organic crowd (finishing within ~8.5-10.5 s total).
    const spreadMs = Math.min(2300, Math.max(1100, followerCount * 190));
    for (let i = 0; i < followerCount; i++) {
      const baseDelay = 380 + (followerCount > 1 ? (i / (followerCount - 1)) * spreadMs : 0);
      const delay = Math.round(baseDelay + (Math.random() - 0.5) * 180);
      const id = setTimeout(() => {
        this.timers.delete(id);
        this.spawnRunner({
          rarity: pick(RAID_RARITIES),
          isLeader: false,
          speed: 4.6 + Math.random() * 0.9,
          y: Math.min(GROUND_Y - 10 + Math.random() * 44, STAGE_H - FLOOR_PAD)
        });
      }, Math.max(240, delay));
      this.timers.add(id);
    }
  }

  spawnRunner(opts) {
    const sheet = this.assets.getSheet(opts.rarity, 'walk');
    const frameW = sheet ? sheet.frameW : 48;
    const frameH = sheet ? sheet.frameH : 48;
    const scale = RARITY_SCALE[opts.rarity] || 2.0;

    const el = document.createElement('div');
    el.className = 'deer raid-deer' + (opts.rarity === 'Mythic' ? ' mythic' : '');
    el.style.width = frameW + 'px';
    el.style.height = frameH + 'px';

    const spriteEl = document.createElement('div');
    spriteEl.className = 'sprite' + (sheet ? '' : ' sprite-fallback');
    spriteEl.style.width = frameW + 'px';
    spriteEl.style.height = frameH + 'px';
    if (sheet) {
      spriteEl.style.backgroundImage = cssUrl(sheet.url);
      spriteEl.style.backgroundSize = sheet.w + 'px ' + sheet.h + 'px';
    } else {
      spriteEl.textContent = '🦌';
    }
    el.appendChild(spriteEl);
    this.deerLayer.appendChild(el);

    // Leader's flag canvas lives in deerLayer (unflipped, lower z-index than the leader sprite)
    // so the pole anchors cleanly behind the deer's back/neck and the text is never mirrored.
    let flag = null;
    if (opts.isLeader) {
      flag = this.createFlagCanvas(opts.bannerText, scale);
      this.deerLayer.appendChild(flag.cv);
    }

    const runner = {
      el, spriteEl, flag, sheet, frameW, frameH, scale,
      isLeader: !!opts.isLeader,
      x: STAGE_W + frameW * scale * 0.7 + 40,
      baseY: opts.y,
      y: opts.y,
      vyJump: 0,
      isJumping: false,
      hopTimer: opts.isLeader ? 999999 : (450 + Math.random() * 1400),
      speed: opts.speed,
      frameAcc: Math.random() * 6,
      lastFrame: -1
    };
    this.renderRunner(runner);
    this.runners.push(runner);
  }

  renderRunner(r) {
    if (r.sheet) {
      const f = Math.floor(r.frameAcc) % r.sheet.frames;
      if (f !== r.lastFrame) {
        r.lastFrame = f;
        r.spriteEl.style.backgroundPosition = (-f * r.frameW) + 'px 0';
      }
    }
    // facing = -1 flips the sprite horizontally to run right-to-left.
    r.el.style.transform =
      'translate3d(' + (r.x - r.frameW / 2).toFixed(1) + 'px,' + (r.y - r.frameH).toFixed(1) + 'px,0)' +
      ' scale(' + (-r.scale) + ',' + r.scale + ')';
    const z = Math.round(r.y);
    r.el.style.zIndex = String(z);

    if (r.flag) {
      const dispW = r.frameW * r.scale;
      const dispH = r.frameH * r.scale;
      // Anchor pole base (x=3, y=poleBottom in logical px) cleanly behind the leader's back/neck.
      const fx = r.x + dispW * 0.08 - 3 * r.scale;
      const fy = r.y - dispH * 0.44 - r.flag.poleBottom * r.scale;
      r.flag.cv.style.transform = 'translate3d(' + fx.toFixed(1) + 'px,' + fy.toFixed(1) + 'px,0)';
      r.flag.cv.style.zIndex = String(z - 1);
    }
  }

  update(delta) {
    if (!this.runners.length) return;
    const ms = delta * 16.667;
    for (let i = this.runners.length - 1; i >= 0; i--) {
      const r = this.runners[i];
      r.x -= r.speed * delta;
      r.frameAcc += ANIM_SPEED * 1.35 * delta;
      if (r.frameAcc > 100000) r.frameAcc = 0;

      // Step the flag's column-slice sine wave at ~11 FPS (every 90 ms) for crisp pixel motion.
      if (r.flag) {
        r.flag.accMs += ms;
        if (r.flag.accMs >= 90) {
          r.flag.accMs %= 90;
          r.flag.phase += 0.65;
          this.drawFlagCanvas(r.flag);
        }
      }

      if (!r.isLeader) {
        r.hopTimer -= ms;
        if (!r.isJumping && r.hopTimer <= 0) {
          r.isJumping = true;
          r.vyJump = -(6.0 + Math.random() * 2.5);
          r.hopTimer = 850 + Math.random() * 1500;
        }
      }
      if (r.isJumping) {
        r.vyJump += GRAVITY * delta;
        r.y += r.vyJump * delta;
        if (r.y >= r.baseY) {
          r.y = r.baseY;
          r.vyJump = 0;
          r.isJumping = false;
        }
      }

      const exitX = r.flag ? -(r.flag.cw * r.scale + 120) : -(r.frameW * r.scale + 120);
      if (r.x < exitX) {
        if (r.el.parentNode) r.el.parentNode.removeChild(r.el);
        if (r.flag && r.flag.cv.parentNode) r.flag.cv.parentNode.removeChild(r.flag.cv);
        this.runners.splice(i, 1);
        continue;
      }
      this.renderRunner(r);
    }
  }

  clear() {
    this.timers.forEach((id) => clearTimeout(id));
    this.timers.clear();
    this.runners.forEach((r) => {
      if (r.el.parentNode) r.el.parentNode.removeChild(r.el);
      if (r.flag && r.flag.cv.parentNode) r.flag.cv.parentNode.removeChild(r.flag.cv);
    });
    this.runners = [];
  }
}
