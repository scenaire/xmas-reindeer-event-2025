// Wardrobe Gachapon reveal toast: a cozy pastel pixel-art card shown when a viewer unlocks a wardrobe item.
// Silent by design (StreamElements already plays the tip alert). Lives in its own fixed overlay outside the
// scaled stage, placed at left: posX% / top: posY% and centred on that point. FIFO queue, one card at a time.
// All DOM is built with createElement / textContent / createElementNS, never innerHTML with user strings.
import { HEAD_MASKS, OFFSET_MAP, TOAST_ART, WARDROBE_ITEMS } from '../config.js';
import { drawSheet, layerScratch } from '../entities/avatar-renderer.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const OUT_MS = 350; // fade-out time at the end of a card

// Pixel bitmaps: one character per pixel, '.' = transparent, the rest are looked up in the palette.
const CAPSULE_ROWS = [
  '....oooooooo....',
  '..ooRRRRRRRRoo..',
  '.oRhhRRccRRRRRo.',
  '.oRhRRRccRRRRRo.',
  'oRRRRRRccRRRRRRo',
  'oRRRRRRccRRRRRRo',
  'oRRRRRRccRRRRRRo',
  'oooooooooooooooo',
  'occcccccccccccco',
  'occRRccccccRRcco',
  'occRRccccccRRcco',
  'occcccccccccccso',
  '.occcccccccccso.',
  '.ooccccccccsoo..',
  '...oooooooooo...'
];
const BASE_ROWS = [
  '.oooooooooooooooooo.',
  'oWWWWWWWWWWWWWWWWWWo',
  'oBBBBBBBBBBBBBBBBBBo',
  'oBDBBBBBBBBBBBBBBDBo',
  'oDDDDDDDDDDDDDDDDDDo',
  '.oooooooooooooooooo.'
];
const CROWN_ROWS = [
  'o.....o.....o',
  'oo...ooo...oo',
  'oGo.oGGGo.oGo',
  'oGGoGGGGGoGGo',
  'oGGGGGGGGGGGo',
  'oGGGGGGGGGGGo',
  'oGGGGGGGGGGGo',
  'ooooooooooooo'
];
// Speech-bubble tail pointing down (outline + fill), drawn over the bubble's bottom edge.
const TAIL_ROWS = [16, 14, 12, 10, 8, 6, 4, 2].map((w) => {
  const pad = '.'.repeat((16 - w) / 2);
  return pad + 'o' + 'c'.repeat(w - 2) + 'o' + pad;
});
const DIORAMA_PX = 3; // diorama / closed-capsule art is shown at 3x its natural size
const SPARKLE_ROWS = ['..#..', '..#..', '#####', '..#..', '..#..'];
const FLAKE_ROWS = ['.#.', '###', '.#.'];
const PALETTE = {
  o: '#352520', R: '#c8505c', h: '#f7f4f0', c: '#f7f4f0', s: '#e3d6c4',
  W: '#f7f4f0', B: '#b87c4b', D: '#915832', G: '#ffd84d', '#': 'currentColor'
};

const RARITY_CLASS = { common: 'common', rare: 'rare', ultra: 'ultra' };
const BOW_BY_RARITY = { common: TOAST_ART.bowCommon, rare: TOAST_ART.bowRare, ultra: TOAST_ART.bowUltra };

export class WardrobeToast {
  // overlay: the fixed #wardrobe-toast-overlay element; wcfg: cfg.wardrobeToast; assets: the preloaded Assets.
  constructor(overlay, wcfg, assets) {
    this.cfg = wcfg;
    this.assets = assets;
    this.overlay = overlay;
    this.queue = [];
    this.timers = [];
    this.current = null;
    this.previewEl = null;
    this.anchor = document.createElement('div');
    this.anchor.id = 'wardrobe-toast-anchor';
    this.anchor.style.left = wcfg.posX + '%';
    this.anchor.style.top = wcfg.posY + '%';
    this.anchor.style.transform = 'translate(-50%, -50%) scale(' + wcfg.scale + ')';
    overlay.appendChild(this.anchor);
    this.showPreview();
  }

  // Crisp inline SVG from a bitmap: one <rect> per horizontal run of the same character.
  pixelSvg(rows, px, className) {
    const w = rows[0].length;
    const h = rows.length;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', className);
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('width', String(w * px));
    svg.setAttribute('height', String(h * px));
    svg.setAttribute('shape-rendering', 'crispEdges');
    rows.forEach((row, y) => {
      const re = /([^.])\1*/g;
      let m;
      while ((m = re.exec(row))) {
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', String(m.index));
        rect.setAttribute('y', String(y));
        rect.setAttribute('width', String(m[0].length));
        rect.setAttribute('height', '1');
        rect.setAttribute('fill', PALETTE[m[1]] || 'currentColor');
        svg.appendChild(rect);
      }
    });
    return svg;
  }

  div(cls, text) {
    const el = document.createElement('div');
    el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // Draws the idle frame 0 of the tipper's reindeer wearing the unlocked item on a 48x48 canvas, in the same
  // layer order as avatar-renderer.js (back art, body, neck front with head mask / back front / head / face).
  // Everything comes from the preloaded Assets, so the first paint is already complete. Null = nothing to draw.
  renderAvatar(info) {
    const assets = info.assets || this.assets;
    const item = WARDROBE_ITEMS[info.itemId];
    if (!assets || !item) return null;
    const rarity = info.deerRarity || 'Common';
    const sheet = assets.getSheet(rarity, 'idle');
    const W = (sheet && sheet.frameW) || 48;
    const H = (sheet && sheet.frameH) || 48;
    const cv = document.createElement('canvas');
    cv.className = 'wt-avatar';
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const off = (part) => Number(OFFSET_MAP.idle[part][0]) || 0;
    const draw = (c, path, dy) => { if (path) drawSheet(c, assets.gearImage(path), item.frames, 0, dy); };

    if (item.slot === 'back' || item.slot === 'neck') draw(ctx, item.backSrc, off(item.slot)); // under the body
    if (sheet && sheet.img) ctx.drawImage(sheet.img, 0, 0, W, H, 0, 0, W, H);                   // body, idle frame 0
    if (item.slot === 'neck') {
      const neckImg = assets.gearImage(item.frontSrc || item.src);
      if (neckImg) {
        const mask = assets.gearImage(HEAD_MASKS[rarity] || HEAD_MASKS.Common);
        const m = layerScratch(W, H);
        m.ctx.imageSmoothingEnabled = false;
        m.ctx.globalCompositeOperation = 'source-over';
        m.ctx.clearRect(0, 0, W, H);
        drawSheet(m.ctx, neckImg, item.frames, 0, off('neck'));
        if (mask) {
          m.ctx.globalCompositeOperation = 'destination-out'; // knock the head silhouette out of the neck piece
          m.ctx.drawImage(mask, 0, off('head'));
          m.ctx.globalCompositeOperation = 'source-over';
        }
        ctx.drawImage(m.cv, 0, 0);
      }
    } else if (item.slot === 'back') {
      draw(ctx, item.frontSrc || item.src, off('back'));
    } else {
      draw(ctx, item.src, off(item.slot));
    }
    return cv;
  }


  // Copies a preloaded art image onto a canvas (synchronous, so the first paint is complete), shown at 3x.
  artCanvas(img, cls) {
    const cv = document.createElement('canvas');
    cv.className = cls;
    cv.width = img.naturalWidth;
    cv.height = img.naturalHeight;
    cv.getContext('2d').drawImage(img, 0, 0);
    cv.style.width = img.naturalWidth * DIORAMA_PX + 'px';
    cv.style.height = img.naturalHeight * DIORAMA_PX + 'px';
    return cv;
  }

  // Builds one card. `play` = animated reveal; false = the static positioning sample.
  // `info.mode` ('wardrobe' | 'reindeer', default 'wardrobe') picks the left-plaque icon.
  build(info, play) {
    const rarity = info.isComplete ? 'ultra' : (RARITY_CLASS[String(info.rarity || 'common').toLowerCase()] || 'common');
    const mode = info.mode === 'reindeer' ? 'reindeer' : 'wardrobe';
    const card = this.div('wt-card' + (play ? ' play' : ' static'));

    const assets = info.assets || this.assets;
    const gear = (path) => (assets ? assets.gearImage(path) : null);
    const dioramaImg = gear(TOAST_ART.diorama);
    if (dioramaImg) card.classList.add('has-diorama');

    const bubbleWrap = this.div('wt-bubble-wrap');
    const bubble = this.div('wt-bubble');
    const inner = this.div('wt-bubble-in');
    inner.appendChild(this.div('wt-user', info.user));
    inner.appendChild(this.div('wt-line', info.isComplete ? 'VIP! Wardrobe complete!' : 'unlocked ' + info.itemName + '!'));
    bubble.appendChild(inner);
    bubbleWrap.appendChild(bubble);
    bubbleWrap.appendChild(this.pixelSvg(TAIL_ROWS, 4, 'wt-tail')); // outside the clipped bubble so it is never cut off
    card.appendChild(bubbleWrap);

    const stage = this.div('wt-stage');
    const rays = this.div('wt-rays');
    const appendLayer = (path, cls) => {
      const img = gear(path);
      if (img) stage.appendChild(this.artCanvas(img, 'wt-layer ' + cls));
    };

    const reveal = this.div('wt-reveal');
    const avatar = info.isComplete ? null : this.renderAvatar(info);
    if (avatar) {
      reveal.appendChild(avatar);
    } else {
      reveal.appendChild(this.pixelSvg(CROWN_ROWS, 10, 'wt-crown'));
    }

    if (dioramaImg) {
      stage.style.width = dioramaImg.naturalWidth * DIORAMA_PX + 'px';
      stage.style.height = dioramaImg.naturalHeight * DIORAMA_PX + 'px';
      // 10-layer z-order (back -> front):
      // base (bg, shadow, plaque icon) -> capsule (open, bottom, closed, bow) -> rays -> reindeer -> sparkles & plaques
      stage.appendChild(this.artCanvas(dioramaImg, 'wt-layer wt-diorama'));
      appendLayer(TOAST_ART.capsuleShadow, 'wt-cap-shadow');
      appendLayer(mode === 'reindeer' ? TOAST_ART.iconReindeer : TOAST_ART.iconWardrobe, 'wt-plaque-icon');
      appendLayer(TOAST_ART.capsuleUpperOpened, 'wt-cap-open');
      appendLayer(TOAST_ART.capsuleBottom, 'wt-cap-bottom');
      appendLayer(TOAST_ART.capsuleUpperClosed, 'wt-cap-closed');
      appendLayer(BOW_BY_RARITY[rarity] || TOAST_ART.bowCommon, 'wt-cap-bow');
      stage.appendChild(rays);
      stage.appendChild(reveal);
    } else {
      // Fallback when diorama_bg.webp is unavailable: rays behind inline pixel-art base + shaking SVG capsule.
      stage.appendChild(rays);
      stage.appendChild(this.pixelSvg(BASE_ROWS, 12, 'wt-base'));
      const capsule = this.div('wt-capsule');
      const capW = CAPSULE_ROWS[0].length * 8;
      const capH = CAPSULE_ROWS.length * 8;
      capsule.style.width = capW + 'px';
      capsule.style.height = capH + 'px';
      capsule.style.marginLeft = -capW / 2 + 'px';
      capsule.appendChild(this.pixelSvg(CAPSULE_ROWS, 8, 'wt-capsule-art'));
      stage.appendChild(capsule);
      stage.appendChild(reveal);
    }

    [['wt-sp1', SPARKLE_ROWS, 5, 'wt-sparkle'], ['wt-sp2', SPARKLE_ROWS, 4, 'wt-sparkle'], ['wt-sp3', SPARKLE_ROWS, 3, 'wt-sparkle'],
      ['wt-fl1', FLAKE_ROWS, 4, 'wt-flake'], ['wt-fl2', FLAKE_ROWS, 3, 'wt-flake'], ['wt-fl3', FLAKE_ROWS, 3, 'wt-flake']].forEach(([cls, rows, px, base]) => {
      const svg = this.pixelSvg(rows, px, base + ' ' + cls);
      stage.appendChild(svg);
    });
    card.appendChild(stage); // (diorama mode: the plaques below go inside the stage, over the painted signs)

    const plaques = this.div('wt-plaques');
    plaques.appendChild(this.div('wt-plaque wt-progress', info.ownedCount + ' / ' + info.totalCount));
    plaques.appendChild(this.div('wt-plaque wt-rarity wt-r-' + rarity, rarity.toUpperCase()));
    (dioramaImg ? stage : card).appendChild(plaques);
    return card;
  }

  // Queues a reveal. Does nothing when the toast is disabled in the widget settings.
  show(info) {
    if (!this.cfg.enabled || !info) return;
    this.queue.push(info);
    if (!this.current) this.next();
  }

  next() {
    this.timers = [];
    const info = this.queue.shift();
    if (!info) { this.current = null; this.showPreview(); return; }
    this.hidePreview();
    const el = this.build(info, true);
    this.current = el;
    this.anchor.appendChild(el);
    const total = this.cfg.durationMs;
    this.timers.push(setTimeout(() => el.classList.add('out'), Math.max(0, total - OUT_MS)));
    this.timers.push(setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
      this.current = null;
      this.next();
    }, total));
  }

  // Static sample for positioning / styling (settings checkbox). Hidden while a real card plays.
  showPreview() {
    if (!this.cfg.preview || this.previewEl || this.current) return;
    this.previewEl = this.build({
      user: 'Viewer', itemName: 'Blue Headphones', itemId: 'blue_headphone', deerRarity: 'Common',
      rarity: 'Rare', ownedCount: 12, totalCount: 23, isComplete: false, mode: 'wardrobe'
    }, false);
    this.anchor.appendChild(this.previewEl);
  }

  hidePreview() {
    if (this.previewEl && this.previewEl.parentNode) this.previewEl.parentNode.removeChild(this.previewEl);
    this.previewEl = null;
  }

  // Cancels every timer, drops the queue and removes the card (World.clear / Reset All Data).
  clear() {
    this.timers.forEach((id) => clearTimeout(id));
    this.timers = [];
    this.queue = [];
    if (this.current && this.current.parentNode) this.current.parentNode.removeChild(this.current);
    this.current = null;
    this.showPreview();
  }
}
