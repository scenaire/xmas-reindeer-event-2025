// Layered 9-layer canvas drawing of one deer (wardrobe + eye emotes).
import { DEFAULT_ITEM_FPS, EYEPATCH_DIR, EYE_EMOTES, HEAD_MASKS, OFFSET_MAP, WARDROBE_FRAME_SIZE, WARDROBE_ITEMS, WARDROBE_SLOTS } from '../config.js';
import { lc } from '../utils/helpers.js';


// ONE shared offscreen canvas for the head_alpha composite (no per-frame allocation; resized only if the
// sprite frame size changes). Safe to share: every composite is drawn and copied out synchronously.
const layerScratchState = { cv: null, ctx: null };

export function layerScratch(w, h) {
  if (!layerScratchState.cv) {
    layerScratchState.cv = document.createElement('canvas');
    layerScratchState.ctx = layerScratchState.cv.getContext('2d');
  }
  const cv = layerScratchState.cv;
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  return layerScratchState;
}

// Offset of one layer for the current animation frame (OFFSET_MAP, in sprite pixels).
function layerOffset(deer, part, frame) {
  const table = OFFSET_MAP[deer.anim] || OFFSET_MAP.idle;
  const list = table[part];
  return list && list.length ? (Number(list[frame % list.length]) || 0) : 0;
}

// Resolves how many horizontal 48x48 frames a sheet contains, preferring declared metadata and falling back
// to safe auto-detection (`Math.round(img.naturalWidth / 48)`). Never exceeds the actual image width.
export function resolveSheetFrames(img, declaredFrames, frameSize = WARDROBE_FRAME_SIZE) {
  const declared = Math.floor(Number(declaredFrames));
  if (img && img.naturalWidth > 0) {
    const fw = Math.min(frameSize, img.naturalWidth);
    const detected = Math.max(1, Math.round(img.naturalWidth / fw));
    return declared > 0 ? Math.min(declared, detected) : detected;
  }
  return declared > 0 ? declared : 1;
}

// Frame count for a wardrobe item using its metadata or auto-detected from its loaded sheet.
export function itemFrameCount(item, assets) {
  if (!item) return 1;
  const declared = Math.floor(Number(item.frames));
  const img = assets
    ? (assets.gearImage(item.frontSrc) || assets.gearImage(item.src) || assets.gearImage(item.backSrc))
    : null;
  return resolveSheetFrames(img, declared > 0 ? declared : undefined);
}

// Animation frame of an item sheet (frames / fps from the registry or auto-detected; default 1 static frame).
export function itemFrame(item, now, assets) {
  const frames = itemFrameCount(item, assets);
  if (frames <= 1) return 0;
  const fps = Number(item.fps) > 0 ? Number(item.fps) : DEFAULT_ITEM_FPS;
  const idx = Math.floor((now / 1000) * fps) % frames;
  return idx < 0 ? idx + frames : idx;
}

// Draws frame `frame` of a horizontal 48x48 sheet at vertical offset dy. Missing image = no-op.
// Always slices fixed 48x48 source frames so 1-frame (48x48), 5-frame (240x48), and 6-frame (288x48)
// sheets never stretch, shift, or flash blank.
export function drawSheet(ctx, img, frames, frame, dy) {
  if (!img || !img.naturalWidth || !img.naturalHeight) return;
  const fw = Math.min(WARDROBE_FRAME_SIZE, img.naturalWidth);
  const fh = Math.min(WARDROBE_FRAME_SIZE, img.naturalHeight);
  const n = resolveSheetFrames(img, frames, fw);
  const idx = (((Math.floor(Number(frame)) || 0) % n) + n) % n;
  const sx = idx * fw;
  if (sx + fw > img.naturalWidth) return;
  ctx.drawImage(img, sx, 0, fw, fh, 0, dy, fw, fh);
}

// True when anything is drawn on the layer canvases: an equipped item in any slot, or an eye emote.
export function hasVisibleLayers(deer) {
  return WARDROBE_SLOTS.some((slot) => !!deer.gear[slot]) || !!EYE_EMOTES[deer.emotion];
}

// Lazily creates one layer canvas (back sits under the body sprite, front above it).
function ensureLayerCanvas(deer, which) {
  const key = which + 'Cv';
  if (!deer[key]) {
    const cv = document.createElement('canvas');
    cv.className = 'layer-cv layer-' + which;
    cv.width = 48;
    cv.height = 48;
    if (which === 'back') deer.el.insertBefore(cv, deer.spriteEl);
    else deer.el.appendChild(cv);
    deer[key] = cv;
    deer[which + 'Ctx'] = cv.getContext('2d');
  }
  return deer[key];
}

// Hides a canvas (display none) and clears it once; no-op when it was never created.
function hideLayerCanvas(deer, which, W, H) {
  const cv = deer[which + 'Cv'];
  if (!cv || cv.style.display === 'none') return;
  deer[which + 'Ctx'].clearRect(0, 0, cv.width || W, cv.height || H);
  cv.style.display = 'none';
}

// Redraws the layer canvases. Called from render() only when the frame / emotion / outfit changed.
// Plain deer (no gear, normal emotion) own no canvases; the back canvas exists only while a back / neck
// item has a backSrc.
export function drawLayers(deer, frame, now) {
  const assets = deer.assets;
  const W = deer.frameW;
  const H = deer.frameH;
  const items = {};
  WARDROBE_SLOTS.forEach((slot) => { items[slot] = deer.gear[slot] ? WARDROBE_ITEMS[deer.gear[slot]] : null; });

  if (!hasVisibleLayers(deer)) {
    hideLayerCanvas(deer, 'back', W, H);
    hideLayerCanvas(deer, 'front', W, H);
    return;
  }
  const needBack = !!((items.back && items.back.backSrc) || (items.neck && items.neck.backSrc));
  const canvases = [ensureLayerCanvas(deer, 'front')];
  if (needBack) canvases.push(ensureLayerCanvas(deer, 'back'));
  else hideLayerCanvas(deer, 'back', W, H);
  canvases.forEach((cv) => {
    cv.style.display = '';
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
  });
  const back = needBack ? deer.backCtx : { imageSmoothingEnabled: false, clearRect() {}, drawImage() {} };
  const front = deer.frontCtx;
  back.imageSmoothingEnabled = false;
  front.imageSmoothingEnabled = false;
  back.clearRect(0, 0, W, H);
  front.clearRect(0, 0, W, H);

  // Compute per-slot animation frame once from the shared `now` clock so paired dual-layer items
  // (e.g. backSrc + frontSrc wings/capes) stay 100% in sync on the exact same frame index.
  const slotFrames = {};
  const slotFrameIdx = {};
  WARDROBE_SLOTS.forEach((slot) => {
    const it = items[slot];
    if (it) {
      slotFrames[slot] = itemFrameCount(it, assets);
      slotFrameIdx[slot] = itemFrame(it, now, assets);
    }
  });

  const draw = (ctx, path, slot, dy) => {
    if (path) drawSheet(ctx, assets.gearImage(path), slotFrames[slot], slotFrameIdx[slot], dy);
  };

  // 1 wing_back + 2 neck_back (BACK canvas: under the body; neck_back is never head_alpha-masked)
  if (items.back && items.back.backSrc) draw(back, items.back.backSrc, 'back', layerOffset(deer, 'back', frame));
  if (items.neck && items.neck.backSrc) draw(back, items.neck.backSrc, 'neck', layerOffset(deer, 'neck', frame));

  // 3 body = the CSS sprite between the two canvases.

  // 4 eye: only during an emote. Eyepatch hides the original eyes, the emote sits on top.
  const emote = EYE_EMOTES[deer.emotion];
  if (emote) {
    const eyeY = layerOffset(deer, 'eye', frame);
    drawSheet(front, assets.gearImage(EYEPATCH_DIR + lc(deer.data.rarity) + '.webp'), 1, 0, eyeY);
    const eyeFrame = Math.floor(now / 1000 * emote.fps) % emote.frames;
    drawSheet(front, assets.gearImage(emote.src), emote.frames, eyeFrame, eyeY);
  }

  // 5 neck_front, clipped by the skin's head_alpha mask on a shared offscreen canvas
  if (items.neck) {
    const neckSrc = items.neck.frontSrc || items.neck.src;
    const neckImg = assets.gearImage(neckSrc);
    if (neckImg) {
      const mask = assets.gearImage(HEAD_MASKS[deer.data.rarity] || HEAD_MASKS.Common);
      const m = layerScratch(W, H);
      m.ctx.imageSmoothingEnabled = false;
      m.ctx.globalCompositeOperation = 'source-over';
      m.ctx.clearRect(0, 0, W, H);
      drawSheet(m.ctx, neckImg, slotFrames.neck, slotFrameIdx.neck, layerOffset(deer, 'neck', frame));
      if (mask) {
        m.ctx.globalCompositeOperation = 'destination-out'; // knock the head silhouette out of the neck piece
        m.ctx.drawImage(mask, 0, layerOffset(deer, 'head', frame));
        m.ctx.globalCompositeOperation = 'source-over';
      }
      front.drawImage(m.cv, 0, 0);
    }
  }

  // 6 wing_front: a back-slot item's front half (single `src` back items are front-only)
  if (items.back) draw(front, items.back.frontSrc || items.back.src, 'back', layerOffset(deer, 'back', frame));
  // 7 head, 8 face (face above head so glasses are not hidden by headgear)
  if (items.head) draw(front, items.head.src, 'head', layerOffset(deer, 'head', frame));
  if (items.face) draw(front, items.face.src, 'face', layerOffset(deer, 'face', frame));
  // 9 fx_emotes (floating hearts / dizzy stars) are DOM effects in the shared fx layers, above every deer.
}

// Cheap change detector for drawLayers(): body frame + animation + emotion + eye / item animation frames.
export function layerStateKey(deer, frame, now) {
  let key = deer.anim + '|' + frame + '|' + deer.emotion + '|' + deer.frameW + '|';
  const emote = EYE_EMOTES[deer.emotion];
  if (emote) key += Math.floor(now / 1000 * emote.fps) % emote.frames;
  WARDROBE_SLOTS.forEach((slot) => {
    const item = deer.gear[slot] && WARDROBE_ITEMS[deer.gear[slot]];
    key += '|' + (item ? deer.gear[slot] + ':' + itemFrame(item, now, deer.assets) : '-');
  });
  return key;
}
