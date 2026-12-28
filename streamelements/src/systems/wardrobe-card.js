// Horizontal pixel-art Wardrobe Card pop-up for `!reindeer wardrobe`.
// Lives in its own fixed overlay (#wardrobe-card-overlay) outside the scaled stage so long lists
// stay compact and readable. Only one card at a time; a new call replaces the active card and
// resets the auto-hide timer. All DOM uses createElement / textContent (never innerHTML).
import { WARDROBE_FRAME_SIZE, WARDROBE_ITEMS, WARDROBE_SLOTS } from '../config.js';
import { drawSheet } from '../entities/avatar-renderer.js';
import { lc } from '../utils/helpers.js';

const DURATION_MS = 10000;
const OUT_MS = 300;
const ICON_SIZE = 24;

export class WardrobeCard {
  constructor(overlay, assets) {
    this.overlay = overlay;
    this.assets = assets;
    this.current = null;
    this.timers = [];
    this.anchor = document.createElement('div');
    this.anchor.id = 'wardrobe-card-anchor';
    overlay.appendChild(this.anchor);
  }

  el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Draws frame 0 of a preloaded wardrobe item into a tiny crisp 24x24 pixelated canvas.
  // Slices a single 48x48 frame via drawSheet so multi-frame strips never stretch or shift.
  renderItemIcon(item) {
    if (!this.assets || !item) return null;
    const backImg = this.assets.gearImage(item.backSrc);
    const frontImg = this.assets.gearImage(item.frontSrc || item.src);
    const primary = frontImg || backImg;
    if (!primary || !primary.naturalWidth || !primary.naturalHeight) return null;
    const fw = Math.min(WARDROBE_FRAME_SIZE, primary.naturalWidth);
    const fh = Math.min(WARDROBE_FRAME_SIZE, primary.naturalHeight);
    const cv = document.createElement('canvas');
    cv.className = 'wc-icon';
    cv.width = fw;
    cv.height = fh;
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    if (backImg) drawSheet(ctx, backImg, item.frames, 0, 0);
    if (frontImg) drawSheet(ctx, frontImg, item.frames, 0, 0);
    cv.style.width = ICON_SIZE + 'px';
    cv.style.height = ICON_SIZE + 'px';
    return cv;
  }

  build({ user, owned, equipped, totalCount }) {
    const card = this.el('div', 'wc-card');

    // Header: "<User>'s Wardrobe" + "owned / total" badge
    const header = this.el('div', 'wc-header');
    header.appendChild(this.el('div', 'wc-title', user + "'s Wardrobe"));
    header.appendChild(this.el('div', 'wc-count', owned.length + ' / ' + totalCount));
    card.appendChild(header);

    // Body: group owned items by slot (HEAD, FACE, NECK, BACK); skip empty slots
    const bySlot = {};
    WARDROBE_SLOTS.forEach((slot) => { bySlot[slot] = []; });
    owned.forEach((id) => {
      const item = WARDROBE_ITEMS[id];
      if (item && bySlot[item.slot]) bySlot[item.slot].push(id);
    });

    const body = this.el('div', 'wc-body');
    WARDROBE_SLOTS.forEach((slot) => {
      const ids = bySlot[slot];
      if (!ids.length) return;
      const group = this.el('div', 'wc-group');
      group.appendChild(this.el('div', 'wc-slot-label', slot.toUpperCase()));
      const chips = this.el('div', 'wc-chips');
      ids.forEach((id) => {
        const item = WARDROBE_ITEMS[id];
        const isEquipped = !!(equipped && equipped[slot] === id);
        const rarityCls = 'wc-r-' + lc(item.rarity || 'common');
        const chip = this.el('div', 'wc-chip ' + rarityCls + (isEquipped ? ' equipped' : ''));
        const icon = this.renderItemIcon(item);
        if (icon) chip.appendChild(icon);
        chip.appendChild(this.el('span', 'wc-chip-id', id));
        if (isEquipped) chip.appendChild(this.el('span', 'wc-check', '\u2713'));
        chips.appendChild(chip);
      });
      group.appendChild(chips);
      body.appendChild(group);
    });
    card.appendChild(body);

    // Footer hint
    card.appendChild(this.el('div', 'wc-footer', 'Tip: !reindeer equip <id>  \u2022  !reindeer unequip <slot|all>'));
    return card;
  }

  // Shows the card, replacing any currently visible card and resetting the 10 s auto-hide timer.
  show(info) {
    if (!info || !Array.isArray(info.owned) || !info.owned.length) return;
    this.clear();
    const card = this.build(info);
    this.current = card;
    this.anchor.appendChild(card);
    this.timers.push(setTimeout(() => card.classList.add('out'), DURATION_MS - OUT_MS));
    this.timers.push(setTimeout(() => this.clear(), DURATION_MS));
  }

  // Cancels timers and removes the card immediately (World.clear / Reset All Data).
  clear() {
    this.timers.forEach((id) => clearTimeout(id));
    this.timers = [];
    if (this.current && this.current.parentNode) this.current.parentNode.removeChild(this.current);
    this.current = null;
  }
}
