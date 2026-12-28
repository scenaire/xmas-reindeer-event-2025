// Constants and configuration for the Xmas Reindeer Gacha widget.
import { assetBaseUrl, cap, lc, reactionIconUrl, toastColor } from './utils/helpers.js';
import { normalizeUrl } from './utils/emotes.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
export const STAGE_W = 1920;

export const STAGE_H = 1080;

export const GROUND_Y = 1030;

export const FLOOR_PAD = 8;             // feet never go lower than STAGE_H - FLOOR_PAD (sprites are bottom-anchored at y)

export const GRAVITY = 0.6;

export const JUMP_FORCE = -12;

export const ANIM_SPEED = 0.1;          // frames advanced per 60 fps tick

export const MAX_DELTA = 3;             // clamp so a throttled tab never teleports deer

export const EXIT_ANIM_MS = 2000;       // time a deer runs off-screen before it is replaced/removed

export const SWEEP_INTERVAL_MS = 15000; // inactivity check interval

export const SAVE_DEBOUNCE_MS = 2000;

export const EMOTE_WINDOW_MS = 5000;     // max gap between the EventSub redemption and the SE chat message

export const MAX_PARTICLES = 60;         // hard cap on live Mythic trail particles (OBS safety)

export const STAR_GLYPHS = ['\u2726', '\u2727', '\u22c6', '\u00b7']; // star glyphs: 4-point, outline, small, dot

export const STAR_COLORS = ['#fff4c2', '#ffe080', '#98e8ff', '#ffc4e1', '#ffffff'];

// The test deer lives only on screen. Its key cannot be a Twitch login ("!" and "-" are not allowed
// in logins), so it can never collide with a viewer or end up in the saved tables.
export const TEST_KEY = '!test-mythic';

export const TEST_DEER_MS = 120000;      // the test deer walks off by itself after 2 minutes

export const EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws';

export const HELIX_SUBSCRIPTIONS = 'https://api.twitch.tv/helix/eventsub/subscriptions';

export const HELIX_CHAT_MESSAGES = 'https://api.twitch.tv/helix/chat/messages';

export const TTG_REFRESH_URL = 'https://twitchtokengenerator.com/api/v2/tokens/refresh';

export const REDEMPTION_TYPE = 'channel.channel_points_custom_reward_redemption.add';


// ---- Feed / Snack Drop ----
// Snack catalog. Each snack is { glyph } (emoji today). To switch to 16x16 pixel art later, add an
// `img` https URL to a snack, e.g. { glyph: '🥕', img: 'https://.../carrot.png' }; when `img` is
// set it is drawn (pixelated) instead of the emoji. `weight` values are percentages (sum = 100).
export const SNACK_TIERS = [
  { id: 'common', weight: 65, sfx: 'common', snacks: [{ glyph: '🥕' }, { glyph: '🍎' }, { glyph: '🍪' }] },
  { id: 'uncommon', weight: 25, sfx: 'uncommon', snacks: [{ glyph: '🍬' }, { glyph: '🧁' }, { glyph: '🍩' }] },
  { id: 'rare', weight: 8, sfx: 'rare', snacks: [{ glyph: '✨' }, { glyph: '☕' }] }, // golden treat, hot cocoa
  { id: 'troll', weight: 2, sfx: 'troll', snacks: [{ glyph: '🍋' }, { glyph: '🌶️' }] }
];

export const SNACK_SIZE = 36;             // px box of one snack (16x16 art is drawn at 2x+ with pixelated scaling)

export const SNACK_GRAVITY = 0.5;         // px/frame^2 while falling

export const SNACK_BOUNCES = 2;           // small bounces after the first impact

export const SNACK_EAT_RADIUS = 28;       // horizontal distance at which a deer eats a landed snack

export const SNACK_CHASE_SPEED = 3.5;     // px/frame; the SAME for every rarity so chases stay fair

export const SNACK_NOTICE_MIN_MS = 100;   // random reaction delay before a deer starts chasing

export const SNACK_NOTICE_MAX_MS = 300;

export const SNACK_POLL_MS = 250;         // how often idle/wandering deer look for snacks

export const SNACK_EMPTY_STAGE_MS = 8000; // an uneaten snack with no deer on screen fades after this long

export const SNACK_MAX_LIFE_MS = 60000;   // hard lifetime after landing (e.g. everyone is floating)

export const SNACK_FADE_MS = 450;

export const SNACK_MISSED_MS = 1000;      // "beaten to it" pause with a sweat drop

// Reaction icon layout, as fractions of the deer's DISPLAYED size (sprite size x rarity scale x Giant Mode),
// so icons keep the same pixel density as the sprite. Tune these if your sprite art differs.
export const ICON_HEAD_X = 0.18;          // head centre, forward of the body centre (toward the snout)

export const ICON_SWEAT_X = 0.08;         // sweat drop: back side of the head (head centre minus 0.10), toward the facing side

export const ICON_SWEAT_Y = 0.78;         // sweat drop height on the temple (fraction of displayed height above the feet)

export const ICON_TOP_Y = 0.92;           // hearts and "!" start near the top of the head / antlers

export const ICON_SWEAT_SIZE = 0.27;      // droplet height = 27% of the deer's displayed height

export const ICON_HEART_SIZE = 0.2;

export const ICON_BANG_SIZE = 0.28;

export const SWEAT_DRIP_PX = 8;           // manga drip: slides down this far while fading

export const SWEAT_MAX_PER_SNACK = 3;     // sweat drops per eaten snack (the closest losers win the icon)

export const SWEAT_COOLDOWN_MS = 5000;    // per-deer cooldown before it may show a sweat drop again

export const SWEAT_MAX_ON_SCREEN = 8;     // concurrent sweat drops allowed on screen (large herds stay clean)

export const SNACK_STATES = new Set(['chasing', 'snack_pause', 'zoomies']);

export const BUFF_RUSH = { ms: 5000, speedMul: 1.8 };   // Sugar Rush (Uncommon)

export const BUFF_GIANT = { ms: 10000, scale: 1.5 };    // Giant Mode (Rare); the multiplier is assigned, never stacked

export const ZOOMIES_MS = 3000;

export const ZOOMIES_SPEED = 9;

export const SNOW_THROW_GAP_MS = 5000;    // minimum spacing between queued snowball throws

export const SNOW_FLIGHT_MS = 600;        // normal flight time

export const SNOW_SELF_FLIGHT_MS = 700;   // self-hit: high lob straight up and back down

export const SNOW_MAX_PARTICLES = 80;     // hard cap on live impact particles (OBS safety)

export const THROW_WINDUP_MS = 200;       // thrower: hold idle frame 3, lean back + squash

export const THROW_RELEASE_MS = 250;      // thrower: lean forward + small hop, ball launches at its start

export const IDLE_LOCK_FRAME = 2;         // 0-based idle frame where the head is lowest (dizzy + wind-up pose)

export const TOAST_OUT_MS = 350;          // toast fade-out time at the end of its display duration

export const TOAST_PX = 3;                // one toast art pixel = 3 CSS px

// Toast pixel art bitmaps ('#' = filled).
export const TOAST_SNOWFLAKE = [
  '....#....',
  '.#..#..#.',
  '..#.#.#..',
  '...###...',
  '#########',
  '...###...',
  '..#.#.#..',
  '.#..#..#.',
  '....#....'
];

export const TOAST_ARROW = [
  '......#..',
  '.......#.',
  '#########',
  '.......#.',
  '......#..'
];

export const FOLLOW_GAP_MIN = 50;         // follower stays 50-65 px behind its leader's trailing side

export const FOLLOW_GAP_RANGE = 15;

export const MAX_EMOTE_FX = 40; // hard cap on concurrent floating text / snowflake DOM nodes

export const FOLLOW_STATES = new Set(['moving', 'idle', 'following', 'chasing', 'snack_pause', 'zoomies']); // may join a train

export const DIZZY_MS = 2500;             // how long a hit deer stays dizzy

export const DIZZY_SHAKE_MS = 400;        // horizontal shake at the start of the dizzy state
export const DIZZY_SHAKE_AMP = 7;         // normal hit shake amplitude (px)
export const CRIT_SHAKE_MS = 650;         // critical hit: longer ...
export const CRIT_SHAKE_AMP = 14;         // ... and stronger shake
export const CRIT_BALL_SCALE = 1.6;       // giant critical snowball
export const CRIT_FLIGHT_MUL = 0.8;       // critical snowball flight time multiplier (faster)
export const DODGE_REACT_P = 0.8;         // flight progress at which the target reacts (jump + MISS!)
export const DODGE_OVERSHOOT_P = 1.45;    // a dodged ball keeps flying until this progress
export const FREEZE_HITS = 3;             // weighted hits within the window that freeze a deer (crit = 2)
export const FREEZE_WINDOW_MS = 15000;    // rolling window for the freeze counter
export const FREEZE_MS = 5000;            // frozen duration
export const FREEZE_IMMUNE_MS = 10000;    // immunity after thawing (no stun-lock)
export const FREEZE_FLAKE_GAP_MS = 260;   // spacing of the floating snowflake particles while frozen

export const MAX_REACTION_FX = 40;        // hard cap on live floating hearts / sparkles (OBS safety)


// ---- Wardrobe (tip accessories) + 9-layer avatar rendering ----
// Every asset path below is RELATIVE to the "Asset base URL" field (cfg.assetBase); see buildConfig().
// Draw order inside one deer (back -> front). Layers 1-2 live on the BACK canvas (below the body sprite),
// layers 4-8 on the FRONT canvas (above it), layer 3 is the CSS body sprite, layer 9 is the shared FX layer:
//   1 wing_back  2 neck_back  3 body  4 eye (emote only)  5 neck_front (head_alpha-masked)
//   6 wing_front 7 head       8 face  9 fx_emotes (floating hearts / dizzy stars, outside the deer element)
export const WARDROBE_SLOTS = ['head', 'face', 'neck', 'back'];

export const WARDROBE_FRAME_SIZE = 48; // fixed 48x48 source frame size for wardrobe and eye-emote sheets

export const DEFAULT_ITEM_FPS = 8;     // fallback FPS for animated wardrobe items when `fps` is omitted

export const FAIRY_WINGS_FPS = 9;      // wing flap speed (frames per second) for Fairy Wings


// Wardrobe item registry. Fields: slot, rarity ('Common' | 'Rare' | 'Ultra'), name and ONE art mode:
//   src                      single-layer item (head / face -> its own layer, neck -> neck_front, back -> wing_front)
//   frontSrc and/or backSrc  dual-layer item (neck_front + neck_back, or wing_front + wing_back)
//   frames, fps (optional)   horizontal sheet of N 48x48 frames; default 1 static frame
// Ids are lowercase snake_case because `!equip <id>` normalises its argument that way. Ids are unique
// across ALL slots (the Common/neck bowtie is the only bowtie: common/head has no bowtie.webp).
// A missing / failed file is skipped silently at draw time, so listing a file before it exists is safe.
const wardrobeDir = (tier, slot) => 'wardrobe/' + tier + '/' + slot + '/';

export const WARDROBE_ITEMS = {
  // common / face
  eyepatch: { slot: 'face', rarity: 'Common', name: 'Eyepatch', src: wardrobeDir('common', 'face') + 'eyepatch.webp' },
  round_glasses: { slot: 'face', rarity: 'Common', name: 'Round Glasses', src: wardrobeDir('common', 'face') + 'roundGlasses.webp' },
  sunglasses: { slot: 'face', rarity: 'Common', name: 'Sunglasses', src: wardrobeDir('common', 'face') + 'sunglasses.webp' },
  // common / head
  flower_hair_pin: { slot: 'head', rarity: 'Common', name: 'Flower Hair Pin', src: wardrobeDir('common', 'head') + 'flowerHairPin.webp' },
  fried_egg: { slot: 'head', rarity: 'Common', name: 'Fried Egg', src: wardrobeDir('common', 'head') + 'friedEgg.webp' },
  lotus_leaf: { slot: 'head', rarity: 'Common', name: 'Lotus Leaf', src: wardrobeDir('common', 'head') + 'lotusLeaf.webp' },
  orange: { slot: 'head', rarity: 'Common', name: 'Orange', src: wardrobeDir('common', 'head') + 'orange.webp' },
  party_hat: { slot: 'head', rarity: 'Common', name: 'Party Hat', src: wardrobeDir('common', 'head') + 'partyHat.webp' },
  red_bow: { slot: 'head', rarity: 'Common', name: 'Red Bow', src: wardrobeDir('common', 'head') + 'redBow.webp' },
  rubber_duck: { slot: 'head', rarity: 'Common', name: 'Rubber Duck', src: wardrobeDir('common', 'head') + 'rubberDuck.webp' },
  sprout: { slot: 'head', rarity: 'Common', name: 'Sprout', src: wardrobeDir('common', 'head') + 'sprout.webp' },
  star_hair_pin: { slot: 'head', rarity: 'Common', name: 'Star Hair Pin', src: wardrobeDir('common', 'head') + 'starHairPin.webp' },
  // common / neck
  bandana: { slot: 'neck', rarity: 'Common', name: 'Bandana', src: wardrobeDir('common', 'neck') + 'bandana.webp' },
  bell: { slot: 'neck', rarity: 'Common', name: 'Bell', src: wardrobeDir('common', 'neck') + 'bell.webp' },
  bowtie: { slot: 'neck', rarity: 'Common', name: 'Bowtie', src: wardrobeDir('common', 'neck') + 'bowtie.webp' },
  necktie: { slot: 'neck', rarity: 'Common', name: 'Necktie', src: wardrobeDir('common', 'neck') + 'necktie.webp' },
  scarf: { slot: 'neck', rarity: 'Common', name: 'Scarf', src: wardrobeDir('common', 'neck') + 'scarf.webp' },
  // rare / head
  antlers_light: { slot: 'head', rarity: 'Rare', name: 'Light Antlers', src: wardrobeDir('rare', 'head') + 'antlersLight.webp' },
  blue_headphone: { slot: 'head', rarity: 'Rare', name: 'Blue Headphones', src: wardrobeDir('rare', 'head') + 'blueHeadphone.webp' },
  earmuff: { slot: 'head', rarity: 'Rare', name: 'Earmuffs', src: wardrobeDir('rare', 'head') + 'earmuff.webp' },
  pink_headphone: { slot: 'head', rarity: 'Rare', name: 'Pink Headphones', src: wardrobeDir('rare', 'head') + 'pinkHeadphone.webp' },
  wizard_hat: { slot: 'head', rarity: 'Rare', name: 'Wizard Hat', src: wardrobeDir('rare', 'head') + 'wizardHat.webp' },
  // rare / neck (paired dual-layer item)
  royal_cape: {
    slot: 'neck', rarity: 'Rare', name: 'Royal Cape',
    backSrc: wardrobeDir('rare', 'neck') + 'royalCape_back.webp',
    frontSrc: wardrobeDir('rare', 'neck') + 'royalCape_front.webp'
  },
  // ultra / back (animated 5-frame dual-layer item)
  fairy_wings: {
    slot: 'back', rarity: 'Ultra', name: 'Fairy Wings',
    backSrc: wardrobeDir('ultra', 'back') + 'fairyWing_back.webp',
    frontSrc: wardrobeDir('ultra', 'back') + 'fairyWing_front.webp',
    frames: 5,
    fps: FAIRY_WINGS_FPS
  }
  // Empty for now (drop files in and add entries): common/back, rare/back, rare/face
};

// Tip tiers: [rarity, weight]. 'basic' = amount below wardrobeTipRare. Any empty rarity pool
// falls back to the tier's other rarities, then to anything unowned (see rollWardrobeItem).
export const WARDROBE_ROLLS = {
  basic: [['Common', 88], ['Rare', 10], ['Ultra', 2]],
  rare: [['Rare', 75], ['Ultra', 25]], // Common is 0%, so it is left out of the table
  ultra: [['Ultra', 100]]
};


// OFFSET_MAP: vertical pixel offset (in 48x48 sprite pixels, negative = up) applied to each layer per
// animation frame, so gear bobs with the body. Index = the body's frame index (frameCount = 6).
// >>> PLACEHOLDER VALUES - fine-tune these by hand against the real idle / walk art. <<<
// `eye` (eyepatch + eye emote) is locked to `head` below, and the head_alpha mask follows `head`,
// so aligning `head` aligns the whole face. Edit `eye` separately only if it must drift from `head`.
const OFFSET_IDLE_HEAD = [0, 1, 2, 2, 2, 1];

const OFFSET_IDLE_EYE  = [0, 1, 2, 3, 2, 1];

const OFFSET_WALK_HEAD = [0, -1, -2, 0, -1, -2];


export const OFFSET_MAP = {
  idle: {
    head: OFFSET_IDLE_HEAD,
    face: OFFSET_IDLE_EYE,
    eye:  OFFSET_IDLE_EYE,
    neck: [0, 0, 1, 1, 1, 0],
    back: [0, 0, 1, 1, 1, 0]
  },
  walk: {
    head: OFFSET_WALK_HEAD,
    face: OFFSET_WALK_HEAD,
    eye:  OFFSET_WALK_HEAD,
    neck: [0, -1, -2, 0, -1, -2],
    back: [0, -1, -2, 0, -1, -2]
  }
};


// Single-frame 48x48 head_alpha masks (shared by idle + walk), by deer rarity.
export const HEAD_MASKS = {
  Common: 'masks/head_alpha.webp',
  Uncommon: 'masks/head_alpha.webp',
  Rare: 'masks/head_alpha.webp',
  Epic: 'masks/head_alpha_epic.webp',
  Mythic: 'masks/head_alpha_mythic.webp'
};

export const EYEPATCH_DIR = 'eyepatch/eyepatch_'; // + lowercase rarity + '.webp' (covers the original eyes)

// Eye emotes drawn over the eyepatch (layer 4). The key is the Reindeer.emotion value that triggers it.
export const EYE_EMOTES = {
  heart: { src: 'emotes/eye_heart.webp', frames: 2, fps: 4.5 },   // ~220 ms per frame
  dizzy: { src: 'emotes/eye_dizzy.webp', frames: 1, fps: 1 }
};

export const HEART_MS = 3000;             // how long the heart emote lasts

export const HEART_FX_GAP_MS = 550;       // spacing of the floating hearts while it lasts

export const HEART_SQUASH_Y = 0.93;       // happy squash (scaleY) while the heart emote is active

export const TEST_TIP_KEY = '!test-tip';   // not a valid Twitch login, so it can never collide with a viewer

export const TIP_DEER_MS = 180000;         // a temporary tip / test deer walks off after 3 minutes

export const WARDROBE_ITEM_IDS = Object.keys(WARDROBE_ITEMS);


export const RARITIES = ['Common', 'Uncommon', 'Rare', 'Epic', 'Mythic'];

export const RARITY_SCORE = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Mythic: 4 };

export const RARITY_SCALE = { Common: 2.0, Uncommon: 2.0, Rare: 2.2, Epic: 2.2, Mythic: 2.2 };


export const GACHA = {
  FIVE_STAR: { BASE_RATE: 0.005, SOFT_PITY: 65, HARD_PITY: 80, INCREMENT: 0.06 }, // Mythic (5-star): 0.5% base
  FOUR_STAR: { HARD_PITY: 30 },                                                    // guarantees at least Epic every 30 rolls
  // Base weights (percent). Mythic's 0.5 is rolled separately above these, so
  // 58.0 + 30.0 + 9.5 + 2.0 (= 99.5) + Mythic 0.5 = 100.0.
  WEIGHTS: [['Common', 58.0], ['Uncommon', 30.0], ['Rare', 9.5], ['Epic', 2.0]]
};


export const BUBBLE_THEMES = {
  default: { fontColor: '#352520', bgColor: '#f4efee' },
  cloud: { fontColor: '#51779e', bgColor: '#e5f2ff' },
  chaos: { fontColor: '#ffffff', bgColor: '#48256d' },
  love: { fontColor: '#ff4b82', bgColor: '#facde4' },
  money: { fontColor: '#a7690d', bgColor: '#ffeca1' }
};


// Base URL of the wardrobe / mask / eyepatch / emote .webp files (jsDelivr by default). Always ends with "/".
// The default only works once the streamelements/assets folder is committed and pushed to GitHub.
// Optional Wardrobe Toast art (10 aligned 128x88 layers, relative to the Asset base URL).
// Missing files fail silently to null; if diorama is missing, the toast falls back to inline pixel SVG art.
export const TOAST_ART = {
  diorama: 'toast/diorama_bg.webp',
  capsuleShadow: 'toast/capsule_shadow.webp',
  capsuleBottom: 'toast/capsule_bottom.webp',
  capsuleUpperClosed: 'toast/capsule_upper_closed.webp',
  capsuleUpperOpened: 'toast/capsule_upper_opened.webp',
  bowCommon: 'toast/bow_common.webp',
  bowRare: 'toast/bow_rare.webp',
  bowUltra: 'toast/bow_ultra.webp',
  iconWardrobe: 'toast/icon_wardrobe.webp',
  iconReindeer: 'toast/icon_reindeer.webp'
};

const ASSET_CDN_TAG = 'v1.0.4'; // pinned release tag; bump it (and push the tag) when the assets change
const DEFAULT_ASSET_BASE = 'https://cdn.jsdelivr.net/gh/scenaire/xmas-reindeer-event-2025@' + ASSET_CDN_TAG + '/streamelements/assets/';


// Default sprite sheets and speech bubble images, relative to the Asset base URL (streamelements/assets/).
// A custom image in the matching fields.json image-input overrides the default.
const DEFAULT_SPRITES = {};
RARITIES.forEach((r) => {
  DEFAULT_SPRITES[r] = { idle: 'sprites/' + lc(r) + '_idle.png', walk: 'sprites/' + lc(r) + '_walk.png' };
});
const DEFAULT_BUBBLES = {};
Object.keys(BUBBLE_THEMES).forEach((t) => {
  DEFAULT_BUBBLES[t] = { box: 'bubbles/box_' + t + '.png', tail: 'bubbles/tail_' + t + '.png' };
});

export function buildConfig(fd) {
  const num = (k, d) => { const v = Number(fd[k]); return Number.isFinite(v) ? v : d; };
  const txt = (k, d) => (fd[k] === undefined || fd[k] === null ? d : String(fd[k]));
  const assetBase = assetBaseUrl(txt('assetBaseUrl', ''), DEFAULT_ASSET_BASE);
  const rawSupabaseUrl = txt('supabaseUrl', '').trim().replace(/\/+$/, '');
  // Custom URL from the field wins; an empty field falls back to assetBase + the default relative path.
  const urlOr = (key, relPath) => txt(key, '').trim() || assetBase + relPath;
  const bubbleUrls = {};
  Object.keys(BUBBLE_THEMES).forEach((t) => {
    bubbleUrls[t] = {
      box: urlOr('bubbleBox' + cap(t), DEFAULT_BUBBLES[t].box),
      tail: urlOr('bubbleTail' + cap(t), DEFAULT_BUBBLES[t].tail)
    };
  });
  const spriteUrls = {};
  RARITIES.forEach((r) => {
    spriteUrls[r] = {
      idle: urlOr(lc(r) + 'Idle', DEFAULT_SPRITES[r].idle),
      walk: urlOr(lc(r) + 'Walk', DEFAULT_SPRITES[r].walk)
    };
  });
  return {
    broadcasterId: txt('broadcasterId', '').trim(),
    clientId: txt('twitchClientId', '').trim(),
    token: txt('twitchOAuthToken', '').trim().replace(/^oauth:/i, ''),
    botUserId: txt('botUserId', '').trim(),
    botClientId: txt('botClientId', '').trim(),
    botToken: txt('botOAuthToken', '').trim().replace(/^oauth:/i, ''),
    botRefreshToken: txt('botRefreshToken', '').trim(),
    docsUrl: txt('docsUrl', 'https://scenaire.github.io/xmas-reindeer-event-2025/').trim(),
    supabaseUrl: /^https:\/\//i.test(rawSupabaseUrl) ? rawSupabaseUrl : '',
    supabasePublishableKey: txt('supabasePublishableKey', '').trim(),
    supabaseSyncSecret: txt('supabaseSyncSecret', '').trim(),
    isPrimary: fd.isPrimaryInstance !== false,
    storeKey: txt('storeKey', 'reindeerGacha').replace(/[^A-Za-z0-9]/g, '') || 'reindeerGacha',
    debug: fd.debugBadge === true,
    restoreOnLoad: fd.restoreOnLoad === true,
    inactivityMs: Math.max(0, num('inactivityMinutes', 60)) * 60000,
    maxWishLength: Math.max(1, num('maxWishLength', 200)),
    frameCount: Math.max(1, Math.floor(num('frameCount', 6))),
    wishMs: Math.max(1, num('wishSeconds', 15)) * 1000,
    tempMs: Math.max(1, num('tempMessageSeconds', 8)) * 1000,
    zeroGravityMs: Math.max(1, num('zeroGravitySeconds', 30)) * 1000,
    nameTagMs: Math.max(1, num('nameTagSeconds', 10)) * 1000,
    bubbleFontSize: Math.max(8, num('bubbleFontSize', 35)),
    actionCooldownMs: Math.max(0, num('actionCommandCooldown', 15)) * 1000,
    actionModOnly: fd.actionCommandsModOnly === true,
    statsCooldownMs: Math.max(0, num('statsCooldown', 10)) * 1000,
    dodgeChance: Math.min(100, Math.max(0, num('snowDodgePercent', 15))) / 100,
    critChance: Math.min(100, Math.max(0, num('snowCritPercent', 10))) / 100,
    raidParadeEnabled: fd.raidParadeEnabled !== false,
    raidMinCount: Math.max(1, Math.min(30, Math.floor(num('raidMinCount', 4)))),
    raidMaxCount: Math.max(1, Math.min(30, Math.floor(num('raidMaxCount', 12)))),
    testLayerRarity: RARITIES.includes(txt('testLayerRarity', 'Common')) ? txt('testLayerRarity', 'Common') : 'Common',
    wardrobeEnabled: fd.wardrobeEnabled !== false,
    wardrobeTipMin: Math.max(0, num('wardrobeTipMin', 20)),
    wardrobeTipRare: Math.max(Math.max(0, num('wardrobeTipMin', 20)), num('wardrobeTipRare', 150)),
    wardrobeTipUltra: Math.max(Math.max(0, num('wardrobeTipMin', 20)), num('wardrobeTipRare', 150), num('wardrobeTipUltra', 500)),
    feedTitle: lc(txt('feedRewardTitle', 'Feed Reindeer')).trim(),
    maxSnacks: Math.max(1, Math.floor(num('maxSnacksOnScreen', 12))),
    // Optional pixel-art reaction icons; an empty / non-https value keeps the text / emoji fallback.
    icons: {
      heart: reactionIconUrl(txt('heartIconUrl', '')),
      droplet: reactionIconUrl(txt('dropletIconUrl', '')),
      exclamation: reactionIconUrl(txt('exclamationIconUrl', ''))
    },
    wardrobeToast: {
      enabled: fd.wardrobeToastEnabled !== false,
      preview: fd.wardrobeToastPreview === true,
      posX: Math.min(100, Math.max(0, num('wardrobeToastPosX', 50))),
      posY: Math.min(100, Math.max(0, num('wardrobeToastPosY', 30))),
      scale: Math.min(2.5, Math.max(0.5, num('wardrobeToastScale', 1))),
      durationMs: Math.min(15, Math.max(2, num('wardrobeToastDuration', 5))) * 1000
    },
    toast: {
      posX: Math.min(100, Math.max(0, num('toastPosX', 50))),
      posY: Math.min(100, Math.max(0, num('toastPosY', 12))),
      scale: Math.min(6, Math.max(0.25, num('toastScale', 1))),
      fontSize: Math.min(64, Math.max(8, num('toastFontSize', 16))),
      durationMs: Math.min(30, Math.max(1, num('toastDuration', 3))) * 1000,
      preview: fd.toastPreview === true,
      iconUrl: /^(https?:|data:image\/)/i.test(txt('toastIconUrl', '').trim()) ? txt('toastIconUrl', '').trim() : '',
      colors: {
        bg: toastColor(txt('toastBgColor', ''), '#1b2a44'),
        border: toastColor(txt('toastBorderColor', ''), '#9fd8ff'),
        sender: toastColor(txt('toastSenderColor', ''), '#ffffff'),
        target: toastColor(txt('toastTargetColor', ''), '#ffb4a8'),
        accent: toastColor(txt('toastAccentColor', ''), '#9fd8ff')
      }
    },
    followMs: Math.max(1, num('followDuration', 60)) * 1000,
    sfxEnabled: fd.sfxEnabled !== false,
    sfxVolume: Math.min(100, Math.max(0, num('sfxVolume', 60))) / 100,
    sfxUrls: {
      Epic: normalizeUrl(txt('epicSfxUrl', '')),
      Mythic: normalizeUrl(txt('mythicSfxUrl', ''))
    },
    msg: {
      duplicate: txt('msgDuplicate', 'Salty deer!'),
      noRarity: txt('msgNoRarity', 'No {rarity} deer yet...'),
      wishDeleted: txt('msgWishDeleted', 'Wish deleted!'),
      noWish: txt('msgNoWish', "You haven't made a wish yet!"),
      bye: txt('msgBye', 'See you later...|So sleepy...|Bye bye!|ZZZzz..').split('|').filter(Boolean),
      comeback: txt('msgComeback', "I'm back!"),
      stats: txt('msgStats', 'Rolled {rolls} times, collected {collected}/5 deer ({pityLeft} rolls until guaranteed 5-star!)')
    },
    assetBase,
    spriteUrls,
    bubbleUrls
  };
}
