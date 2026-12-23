// Image loader / cache for sprites and wardrobe art.
import { EYEPATCH_DIR, EYE_EMOTES, HEAD_MASKS, RARITIES, TOAST_ART, WARDROBE_ITEMS } from '../config.js';
import { lc } from '../utils/helpers.js';


// ---------------------------------------------------------------------------
// Assets: preload sprite sheets so the real frame size is known
// ---------------------------------------------------------------------------
export class Assets {
  constructor(cfg) {
    this.cfg = cfg;
    this.sheets = new Map(); // url -> { url, img, w, h, frames, frameW, frameH }
    this.gearImages = new Map(); // asset path (relative to cfg.assetBase) -> HTMLImageElement | null (failed)
  }

  async load() {
    const urls = new Set();
    RARITIES.forEach((r) => ['idle', 'walk'].forEach((t) => {
      const u = this.cfg.spriteUrls[r][t];
      if (u) urls.add(u);
    }));
    await Promise.all(Array.from(urls).map((u) => this.loadSheet(u)).concat(this.loadGearAssets()));
  }

  // Every layered-avatar file: masks, eyepatches, eye emotes and all registered wardrobe art.
  gearAssetPaths() {
    const paths = new Set(Object.values(HEAD_MASKS));
    RARITIES.forEach((r) => paths.add(EYEPATCH_DIR + lc(r) + '.webp'));
    Object.values(EYE_EMOTES).forEach((e) => paths.add(e.src));
    Object.values(TOAST_ART).forEach((p) => paths.add(p)); // optional: a missing file is cached as null
    Object.values(WARDROBE_ITEMS).forEach((it) => [it.src, it.frontSrc, it.backSrc].forEach((p) => { if (p) paths.add(p); }));
    return Array.from(paths);
  }

  loadGearAssets() {
    return Promise.all(this.gearAssetPaths().map((p) => this.loadGearImage(p)));
  }

  // Never rejects: a missing / broken file is cached as null and that layer is simply skipped.
  loadGearImage(path) {
    if (this.gearImages.has(path)) return Promise.resolve(this.gearImages.get(path));
    return new Promise((resolve) => {
      const img = new Image();
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        const value = ok && img.naturalWidth > 0 ? img : null;
        this.gearImages.set(path, value);
        resolve(value);
      };
      const timeout = setTimeout(() => done(false), 15000);
      img.onload = () => done(true);
      img.onerror = () => done(false);
      img.src = this.cfg.assetBase + path;
    });
  }

  // Synchronous lookup used by the draw loop; null until loaded (or when the file does not exist).
  gearImage(path) { return (path && this.gearImages.get(path)) || null; }

  loadSheet(url) {
    return new Promise((resolve) => {
      const img = new Image();
      const done = (ok) => {
        clearTimeout(timeout);
        if (ok && img.naturalWidth > 0) {
          const frames = this.cfg.frameCount;
          this.sheets.set(url, {
            url, img, w: img.naturalWidth, h: img.naturalHeight, frames,
            frameW: img.naturalWidth / frames, frameH: img.naturalHeight
          });
        } else {
          console.warn('[Reindeer] sprite failed to load: ' + url);
        }
        resolve();
      };
      const timeout = setTimeout(() => done(false), 15000);
      img.onload = () => done(true);
      img.onerror = () => done(false);
      img.src = url;
    });
  }

  // Falls back to the Common sheet when a rarity has no (working) sprite.
  getSheet(rarity, type) {
    const own = this.cfg.spriteUrls[rarity] && this.cfg.spriteUrls[rarity][type];
    if (own && this.sheets.has(own)) return this.sheets.get(own);
    const common = this.cfg.spriteUrls.Common[type];
    return (common && this.sheets.get(common)) || null;
  }

  bubbleImages(type) {
    const own = this.cfg.bubbleUrls[type] || {};
    const base = this.cfg.bubbleUrls.default;
    return { box: own.box || base.box, tail: own.tail || base.tail };
  }
}
