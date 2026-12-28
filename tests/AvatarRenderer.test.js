// Unit tests for flexible per-item frame slicing and dual-layer wing animation sync.
import {
  FAIRY_WINGS_FPS,
  OFFSET_MAP,
  WARDROBE_FRAME_SIZE,
  WARDROBE_ITEMS
} from '../streamelements/src/config.js';
import {
  drawLayers,
  drawSheet,
  itemFrame,
  layerStateKey,
  resolveSheetFrames
} from '../streamelements/src/entities/avatar-renderer.js';

function mockCtx() {
  const calls = [];
  return {
    calls,
    imageSmoothingEnabled: true,
    clearRect: () => {},
    drawImage: (...args) => calls.push(args)
  };
}

describe('AvatarRenderer flexible frame slicing & Fairy Wings', () => {
  test('fairy_wings is registered in ultra / back with dual-layer 5-frame metadata', () => {
    const item = WARDROBE_ITEMS.fairy_wings;
    expect(item).toBeDefined();
    expect(item.slot).toBe('back');
    expect(item.rarity).toBe('Ultra');
    expect(item.backSrc).toBe('wardrobe/ultra/back/fairyWing_back.webp');
    expect(item.frontSrc).toBe('wardrobe/ultra/back/fairyWing_front.webp');
    expect(item.frames).toBe(5);
    expect(item.fps).toBe(FAIRY_WINGS_FPS);
    expect(FAIRY_WINGS_FPS).toBe(9);
  });

  test('resolveSheetFrames supports static 1-frame, 5-frame, 6-frame, and safe auto-detection', () => {
    const img1 = { naturalWidth: 48, naturalHeight: 48 };
    const img5 = { naturalWidth: 240, naturalHeight: 48 };
    const img6 = { naturalWidth: 288, naturalHeight: 48 };

    expect(resolveSheetFrames(img1, undefined)).toBe(1);
    expect(resolveSheetFrames(img5, undefined)).toBe(5);
    expect(resolveSheetFrames(img5, 5)).toBe(5);
    expect(resolveSheetFrames(img5, 6)).toBe(5); // clamped to actual strip length
    expect(resolveSheetFrames(img6, undefined)).toBe(6);
    expect(resolveSheetFrames(img6, 6)).toBe(6);
    expect(resolveSheetFrames(null, 5)).toBe(5);
    expect(resolveSheetFrames(null, undefined)).toBe(1);
  });

  test('drawSheet always slices fixed 48x48 frames for 1-frame, 5-frame, and 6-frame sheets', () => {
    const img1 = { naturalWidth: 48, naturalHeight: 48 };
    const img5 = { naturalWidth: 240, naturalHeight: 48 };
    const img6 = { naturalWidth: 288, naturalHeight: 48 };

    const ctx1 = mockCtx();
    drawSheet(ctx1, img1, undefined, 0, 2);
    expect(ctx1.calls[0]).toEqual([img1, 0, 0, WARDROBE_FRAME_SIZE, WARDROBE_FRAME_SIZE, 0, 2, 48, 48]);

    // 5-frame sheet wraps cleanly without dividing by 6
    const ctx5 = mockCtx();
    for (let f = 0; f < 7; f++) drawSheet(ctx5, img5, 5, f, -1);
    expect(ctx5.calls.map((c) => c[1])).toEqual([0, 48, 96, 144, 192, 0, 48]);
    ctx5.calls.forEach((c) => {
      expect(c[3]).toBe(48);
      expect(c[4]).toBe(48);
      expect(c[6]).toBe(-1);
    });

    // Preview safety: even with frames omitted, frame 0 slices 48x48 (not 240x48)
    const ctxPreview = mockCtx();
    drawSheet(ctxPreview, img5, undefined, 0, 0);
    expect(ctxPreview.calls[0]).toEqual([img5, 0, 0, 48, 48, 0, 0, 48, 48]);

    // 6-frame sheet backward compatibility
    const ctx6 = mockCtx();
    drawSheet(ctx6, img6, 6, 5, 1);
    expect(ctx6.calls[0]).toEqual([img6, 240, 0, 48, 48, 0, 1, 48, 48]);
  });

  test('drawLayers keeps fairyWing_back and fairyWing_front 100% synced and aligned to body bobbing', () => {
    const backImg = { naturalWidth: 240, naturalHeight: 48, id: 'back' };
    const frontImg = { naturalWidth: 240, naturalHeight: 48, id: 'front' };
    const assets = {
      gearImage: (p) => {
        if (p === WARDROBE_ITEMS.fairy_wings.backSrc) return backImg;
        if (p === WARDROBE_ITEMS.fairy_wings.frontSrc) return frontImg;
        return null;
      }
    };
    const backCtx = mockCtx();
    const frontCtx = mockCtx();
    const deer = {
      assets,
      anim: 'walk',
      emotion: 'normal',
      frameW: 48,
      frameH: 48,
      data: { rarity: 'Common' },
      gear: { head: null, face: null, neck: null, back: 'fairy_wings' },
      backCv: { width: 48, height: 48, style: {} },
      frontCv: { width: 48, height: 48, style: {} },
      backCtx,
      frontCtx
    };

    // At 9 fps, now = 350ms -> floor(0.35 * 9) % 5 = 3
    const now = 350;
    const bodyFrame = 2; // OFFSET_MAP.walk.back[2] === -2
    const expectedWingFrame = itemFrame(WARDROBE_ITEMS.fairy_wings, now, assets);
    expect(expectedWingFrame).toBe(3);

    const keyA = layerStateKey(deer, bodyFrame, now);
    const keyB = layerStateKey(deer, bodyFrame, now + 120); // next wing frame (frame 4)
    expect(keyA).not.toBe(keyB);

    drawLayers(deer, bodyFrame, now);

    expect(backCtx.calls.length).toBe(1);
    expect(frontCtx.calls.length).toBe(1);
    const expectedSx = expectedWingFrame * 48;
    const expectedDy = OFFSET_MAP.walk.back[bodyFrame];
    expect(backCtx.calls[0]).toEqual([backImg, expectedSx, 0, 48, 48, 0, expectedDy, 48, 48]);
    expect(frontCtx.calls[0]).toEqual([frontImg, expectedSx, 0, 48, 48, 0, expectedDy, 48, 48]);
  });
});
