/* Xmas Reindeer Gacha - StreamElements Custom Widget (JS tab)
 * 100% client-side: Twitch EventSub WebSocket + StreamElements chat + SE_API.store.
 * Rendering is plain DOM + requestAnimationFrame (no PixiJS, no external scripts).
 *
 * CHEAT SHEET
 * Chat commands (case-insensitive; prefix `!rd` works identically to `!reindeer`):
 *   !reindeer help (h)          post the Reindeer docs website link in Twitch chat (global cooldown; works without a deer)
 *   !reindeer change (c) <rarity>  switch to a rarity you own (common|uncommon|rare|epic|mythic)
 *   !reindeer deletewish (dw)   delete your wish bubble
 *   !reindeer stats (s)         show your rolls, collection and rolls left until 5-star pity (per-user cooldown)
 *   !reindeer left | right      all reindeer run off-screen left / right   (cooldown applies)
 *   !reindeer jump              all reindeer jump                          (cooldown applies)
 *   !reindeer zero              zero gravity for everyone                  (cooldown applies)
 *   !reindeer hit               throw at a random OTHER reindeer (self-toss if you are the only one on screen)
 *   !reindeer follow (f) [user] your reindeer joins a follow train for followDuration seconds (60): behind <user>, or
 *                               at the tail of an existing train, or behind a random reindeer. Broken by a snowball
 *                               hit, left / right / zero, timeout, or either deer leaving.
 *   !reindeer hit <user>        throw a snowball at <user>'s reindeer (leading @ optional). Unknown / off-screen
 *                               targets are ignored. FIFO queue, one throw every 5 s, 1 pending throw per sender.
 *                               The thrower winds up / releases (~0.5 s), a pixel-art toast ("sender -> target") shows in the fixed overlay (position / style in the "Snow Toast" settings group), and the
 *                               target is dizzy for 2.5 s (reindeer.emotion === 'dizzy'). "Test Hit (Snowball)"
 *                               settings button throws at a random deer immediately (bypasses the queue).
 *   The last four share one global cooldown (field: actionCommandCooldown) and can be
 *   limited to broadcaster/moderators (field: actionCommandsModOnly).
 * Channel point rewards (title only needs to CONTAIN the text, case-insensitive):
 *   "spawn reindeer"  gacha roll + spawn/upgrade   (optional text input = wish)
 *   "make a wish"     set your wish bubble         (text input)
 *   "find my deer"    your deer jumps and shows its tag/wish
 *   "run left" / "run right" / "jump all" / "zero gravity"   same as the chat actions
 *   !reindeer test mythic       BROADCASTER ONLY: spawns a temporary "Test Mythic" deer (never saved)
 *   "feed reindeer"  (field feedRewardTitle, non-text, 10 pts) drops a random snack; all deer race for it
 *     Snacks: Common 65% (hop + hearts), Uncommon 25% (hearts + 5s Sugar Rush), Rare 8% (sparkles + 10s
 *     Giant Mode 1.5x), Troll 2% (! + 3s zoomies). Buffs refresh, never stack. "Test Drop Snack" button drops one.
 * Wardrobe (StreamElements tips, `tip-latest`): a tip >= wardrobeTipMin unlocks one accessory (no duplicates)
 *   and auto-equips it; slots: head / face / neck / back (9-layer avatar, see WARDROBE_ITEMS / OFFSET_MAP). Tips below wardrobeTipRare roll Common 88 / Rare 10 / Ultra 2,
 *   wardrobeTipRare+ roll Rare 75 / Ultra 25, wardrobeTipUltra+ is a guaranteed Ultra plus a big celebration.
 *   !reindeer equip (eq) <slot> <number> | <item_id> | !reindeer unequip (uneq) <slot|all> | !reindeer wardrobe (w) [slot]   (slot aliases: h/f/n/b; per-user, saved in SE_API.store; broadcaster auto-owns all items)
 *   "Test Tip" settings buttons preview unlocks on a temporary deer without saving anything.
 * Settings buttons: "Reset All Data" wipes saved data and clears the screen;
 *   "Test Spawn Mythic" spawns the same temporary test deer (aura + star trail check).
 *   "Test Epic SFX" / "Test Mythic SFX" only play the sound (works even with SFX disabled).
 * Sound effects: a freshly rolled Epic / Mythic deer (and the Mythic test spawn) plays a sound
 *   when sfxEnabled is on. Restoring saved deer, switching rarity and re-entering are silent.
 */
(() => {
  // streamelements/src/utils/emotes.js
  function escapeHtml(str) {
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  var INVISIBLE_RE = /[\u034f\u200b-\u200d\ufeff\u{E0000}-\u{E007F}]/gu;
  var stripInvisible = (str) => String(str == null ? "" : str).replace(INVISIBLE_RE, "");
  var normalizeMatchText = (str) => stripInvisible(str).replace(/\s+/g, " ").trim();
  function normalizeUrl(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    return trimmed.startsWith("//") ? "https:" + trimmed : trimmed;
  }
  function isHttpsUrl(value) {
    if (typeof value !== "string" || /\s/.test(value)) return false;
    try {
      return new URL(value).protocol === "https:";
    } catch (err) {
      return false;
    }
  }
  function pickEmoteUrl(emote) {
    const urls = emote.urls && typeof emote.urls === "object" ? emote.urls : {};
    for (const size of ["4", "2", "1"]) {
      const url = normalizeUrl(urls[size]);
      if (isHttpsUrl(url)) return url;
    }
    const values = Object.values(urls).filter((v) => typeof v === "string");
    for (let i = values.length - 1; i >= 0; i--) {
      const url = normalizeUrl(values[i]);
      if (isHttpsUrl(url)) return url;
    }
    const single = normalizeUrl(emote.url);
    return isHttpsUrl(single) ? single : null;
  }
  function emoteImgHtml(src, alt) {
    return '<img class="wish-emote" src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '" />';
  }
  function locateEmote(text, emote) {
    const start = Number(emote.start);
    const end = Number(emote.end);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return null;
    const name = typeof emote.name === "string" ? emote.name : null;
    for (const inclusive of [1, 0]) {
      const sub = text.slice(start, end + inclusive);
      if (sub && (name === null || sub === name)) return { from: start, to: start + sub.length };
    }
    const cps = Array.from(text);
    for (const inclusive of [1, 0]) {
      const sub = cps.slice(start, end + inclusive).join("");
      if (sub && name !== null && sub === name) {
        const from = cps.slice(0, start).join("").length;
        return { from, to: from + sub.length };
      }
    }
    return null;
  }
  function buildEmoteHtml(text, emotes) {
    if (typeof text !== "string" || !Array.isArray(emotes) || emotes.length === 0) return null;
    const ranges = [];
    emotes.forEach((emote) => {
      if (!emote || typeof emote !== "object") return;
      const src = pickEmoteUrl(emote);
      if (!src) return;
      const pos = locateEmote(text, emote);
      if (pos) ranges.push({ from: pos.from, to: pos.to, src, alt: text.slice(pos.from, pos.to) });
    });
    if (ranges.length === 0) return null;
    ranges.sort((a, b) => a.from - b.from);
    let html = "";
    let cursor = 0;
    ranges.forEach((r) => {
      if (r.from < cursor) return;
      html += escapeHtml(stripInvisible(text.slice(cursor, r.from)));
      html += emoteImgHtml(r.src, r.alt);
      cursor = r.to;
    });
    html += escapeHtml(stripInvisible(text.slice(cursor)));
    return html.trim();
  }
  function buildHtmlFromRendered(rendered) {
    if (typeof rendered !== "string" || !/<img/i.test(rendered)) return null;
    const doc = new DOMParser().parseFromString(rendered, "text/html");
    let html = "";
    let images = 0;
    const walk = (parent) => {
      parent.childNodes.forEach((node) => {
        if (node.nodeType === 3) {
          html += escapeHtml(stripInvisible(node.nodeValue));
        } else if (node.nodeType === 1) {
          if (node.tagName === "IMG") {
            const src = normalizeUrl(node.getAttribute("src"));
            if (isHttpsUrl(src)) {
              html += emoteImgHtml(src, node.getAttribute("alt") || node.getAttribute("title") || "");
              images++;
            }
          } else if (node.tagName !== "SCRIPT" && node.tagName !== "STYLE") {
            walk(node);
          }
        }
      });
    };
    walk(doc.body);
    return images > 0 ? html.trim() : null;
  }
  function fillWishContent(target, text, html) {
    target.textContent = "";
    if (!html) {
      target.textContent = text;
      return;
    }
    const doc = new DOMParser().parseFromString(String(html), "text/html");
    doc.body.childNodes.forEach((node) => {
      if (node.nodeType === 3) {
        target.appendChild(document.createTextNode(node.nodeValue));
      } else if (node.nodeType === 1 && node.tagName === "IMG") {
        const src = normalizeUrl(node.getAttribute("src"));
        if (!isHttpsUrl(src)) return;
        const img = document.createElement("img");
        img.className = "wish-emote";
        img.src = src;
        img.alt = node.getAttribute("alt") || "";
        img.referrerPolicy = "no-referrer";
        img.draggable = false;
        target.appendChild(img);
      }
    });
    if (!target.firstChild) target.textContent = text;
  }

  // streamelements/src/utils/helpers.js
  var lc = (s) => String(s == null ? "" : s).toLowerCase();
  var cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  var pick = (list) => list[Math.floor(Math.random() * list.length)];
  var cssUrl = (u) => 'url("' + String(u).replace(/\\/g, "%5C").replace(/"/g, "%22").replace(/[\r\n]/g, "") + '")';
  function reactionIconUrl(value) {
    const url = normalizeUrl(String(value || "").trim());
    return isHttpsUrl(url) ? url : "";
  }
  function fillReactionIcon(el, glyph, url) {
    el.textContent = "";
    if (!url) {
      el.textContent = glyph;
      return;
    }
    const img = document.createElement("img");
    img.className = "reaction-icon-img";
    img.alt = "";
    img.draggable = false;
    img.referrerPolicy = "no-referrer";
    img.onerror = () => {
      el.classList.remove("has-img");
      el.textContent = glyph;
    };
    img.src = url;
    el.classList.add("has-img");
    el.appendChild(img);
  }
  function assetBaseUrl(value, fallback) {
    const url = normalizeUrl(String(value || "").trim());
    const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(url);
    const base = isHttpsUrl(url) || local ? url : fallback;
    return base.endsWith("/") ? base : base + "/";
  }
  function toastColor(v, fallback) {
    return /^#[0-9a-f]{3,8}$/i.test(String(v || "").trim()) ? String(v).trim() : fallback;
  }
  var isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

  // streamelements/src/config.js
  var STAGE_W = 1920;
  var STAGE_H = 1080;
  var GROUND_Y = 1030;
  var FLOOR_PAD = 8;
  var GRAVITY = 0.6;
  var JUMP_FORCE = -12;
  var ANIM_SPEED = 0.1;
  var MAX_DELTA = 3;
  var EXIT_ANIM_MS = 2e3;
  var SWEEP_INTERVAL_MS = 15e3;
  var SAVE_DEBOUNCE_MS = 2e3;
  var EMOTE_WINDOW_MS = 5e3;
  var MAX_PARTICLES = 60;
  var STAR_GLYPHS = ["\u2726", "\u2727", "\u22C6", "\xB7"];
  var STAR_COLORS = ["#fff4c2", "#ffe080", "#98e8ff", "#ffc4e1", "#ffffff"];
  var TEST_KEY = "!test-mythic";
  var TEST_DEER_MS = 12e4;
  var EVENTSUB_URL = "wss://eventsub.wss.twitch.tv/ws";
  var HELIX_SUBSCRIPTIONS = "https://api.twitch.tv/helix/eventsub/subscriptions";
  var HELIX_CHAT_MESSAGES = "https://api.twitch.tv/helix/chat/messages";
  var TTG_REFRESH_URL = "https://twitchtokengenerator.com/api/v2/tokens/refresh";
  var REDEMPTION_TYPE = "channel.channel_points_custom_reward_redemption.add";
  var SNACK_TIERS = [
    { id: "common", weight: 65, sfx: "common", snacks: [{ glyph: "\u{1F955}" }, { glyph: "\u{1F34E}" }, { glyph: "\u{1F36A}" }] },
    { id: "uncommon", weight: 25, sfx: "uncommon", snacks: [{ glyph: "\u{1F36C}" }, { glyph: "\u{1F9C1}" }, { glyph: "\u{1F369}" }] },
    { id: "rare", weight: 8, sfx: "rare", snacks: [{ glyph: "\u2728" }, { glyph: "\u2615" }] },
    // golden treat, hot cocoa
    { id: "troll", weight: 2, sfx: "troll", snacks: [{ glyph: "\u{1F34B}" }, { glyph: "\u{1F336}\uFE0F" }] }
  ];
  var SNACK_SIZE = 36;
  var SNACK_GRAVITY = 0.5;
  var SNACK_BOUNCES = 2;
  var SNACK_EAT_RADIUS = 28;
  var SNACK_CHASE_SPEED = 3.5;
  var SNACK_NOTICE_MIN_MS = 100;
  var SNACK_NOTICE_MAX_MS = 300;
  var SNACK_POLL_MS = 250;
  var SNACK_EMPTY_STAGE_MS = 8e3;
  var SNACK_MAX_LIFE_MS = 6e4;
  var SNACK_FADE_MS = 450;
  var SNACK_MISSED_MS = 1e3;
  var ICON_HEAD_X = 0.18;
  var ICON_SWEAT_X = 0.08;
  var ICON_SWEAT_Y = 0.78;
  var ICON_TOP_Y = 0.92;
  var ICON_SWEAT_SIZE = 0.27;
  var ICON_HEART_SIZE = 0.2;
  var ICON_BANG_SIZE = 0.28;
  var SWEAT_DRIP_PX = 8;
  var SWEAT_MAX_PER_SNACK = 3;
  var SWEAT_COOLDOWN_MS = 5e3;
  var SWEAT_MAX_ON_SCREEN = 8;
  var SNACK_STATES = /* @__PURE__ */ new Set(["chasing", "snack_pause", "zoomies"]);
  var BUFF_RUSH = { ms: 5e3, speedMul: 1.8 };
  var BUFF_GIANT = { ms: 1e4, scale: 1.5 };
  var ZOOMIES_MS = 3e3;
  var ZOOMIES_SPEED = 9;
  var SNOW_THROW_GAP_MS = 5e3;
  var SNOW_FLIGHT_MS = 600;
  var SNOW_SELF_FLIGHT_MS = 700;
  var SNOW_MAX_PARTICLES = 80;
  var THROW_WINDUP_MS = 200;
  var THROW_RELEASE_MS = 250;
  var IDLE_LOCK_FRAME = 2;
  var TOAST_OUT_MS = 350;
  var TOAST_PX = 3;
  var TOAST_SNOWFLAKE = [
    "....#....",
    ".#..#..#.",
    "..#.#.#..",
    "...###...",
    "#########",
    "...###...",
    "..#.#.#..",
    ".#..#..#.",
    "....#...."
  ];
  var TOAST_ARROW = [
    "......#..",
    ".......#.",
    "#########",
    ".......#.",
    "......#.."
  ];
  var FOLLOW_GAP_MIN = 50;
  var FOLLOW_GAP_RANGE = 15;
  var MAX_EMOTE_FX = 40;
  var FOLLOW_STATES = /* @__PURE__ */ new Set(["moving", "idle", "following", "chasing", "snack_pause", "zoomies"]);
  var DIZZY_MS = 2500;
  var DIZZY_SHAKE_MS = 400;
  var DIZZY_SHAKE_AMP = 7;
  var CRIT_SHAKE_MS = 650;
  var CRIT_SHAKE_AMP = 14;
  var CRIT_BALL_SCALE = 1.6;
  var CRIT_FLIGHT_MUL = 0.8;
  var DODGE_REACT_P = 0.8;
  var DODGE_OVERSHOOT_P = 1.45;
  var FREEZE_HITS = 3;
  var FREEZE_WINDOW_MS = 15e3;
  var FREEZE_MS = 5e3;
  var FREEZE_IMMUNE_MS = 1e4;
  var FREEZE_FLAKE_GAP_MS = 260;
  var MAX_REACTION_FX = 40;
  var WARDROBE_SLOTS = ["head", "face", "neck", "back"];
  var WARDROBE_FRAME_SIZE = 48;
  var DEFAULT_ITEM_FPS = 8;
  var FAIRY_WINGS_FPS = 9;
  var wardrobeDir = (tier, slot) => "wardrobe/" + tier + "/" + slot + "/";
  var WARDROBE_ITEMS = {
    // common / face
    eyepatch: { slot: "face", rarity: "Common", name: "Eyepatch", src: wardrobeDir("common", "face") + "eyepatch.webp" },
    round_glasses: { slot: "face", rarity: "Common", name: "Round Glasses", src: wardrobeDir("common", "face") + "roundGlasses.webp" },
    sunglasses: { slot: "face", rarity: "Common", name: "Sunglasses", src: wardrobeDir("common", "face") + "sunglasses.webp" },
    // common / head
    flower_hair_pin: { slot: "head", rarity: "Common", name: "Flower Hair Pin", src: wardrobeDir("common", "head") + "flowerHairPin.webp" },
    fried_egg: { slot: "head", rarity: "Common", name: "Fried Egg", src: wardrobeDir("common", "head") + "friedEgg.webp" },
    lotus_leaf: { slot: "head", rarity: "Common", name: "Lotus Leaf", src: wardrobeDir("common", "head") + "lotusLeaf.webp" },
    orange: { slot: "head", rarity: "Common", name: "Orange", src: wardrobeDir("common", "head") + "orange.webp" },
    party_hat: { slot: "head", rarity: "Common", name: "Party Hat", src: wardrobeDir("common", "head") + "partyHat.webp" },
    red_bow: { slot: "head", rarity: "Common", name: "Red Bow", src: wardrobeDir("common", "head") + "redBow.webp" },
    rubber_duck: { slot: "head", rarity: "Common", name: "Rubber Duck", src: wardrobeDir("common", "head") + "rubberDuck.webp" },
    sprout: { slot: "head", rarity: "Common", name: "Sprout", src: wardrobeDir("common", "head") + "sprout.webp" },
    star_hair_pin: { slot: "head", rarity: "Common", name: "Star Hair Pin", src: wardrobeDir("common", "head") + "starHairPin.webp" },
    // common / neck
    bandana: { slot: "neck", rarity: "Common", name: "Bandana", src: wardrobeDir("common", "neck") + "bandana.webp" },
    bell: { slot: "neck", rarity: "Common", name: "Bell", src: wardrobeDir("common", "neck") + "bell.webp" },
    bowtie: { slot: "neck", rarity: "Common", name: "Bowtie", src: wardrobeDir("common", "neck") + "bowtie.webp" },
    necktie: { slot: "neck", rarity: "Common", name: "Necktie", src: wardrobeDir("common", "neck") + "necktie.webp" },
    scarf: { slot: "neck", rarity: "Common", name: "Scarf", src: wardrobeDir("common", "neck") + "scarf.webp" },
    // rare / head
    antlers_light: { slot: "head", rarity: "Rare", name: "Light Antlers", src: wardrobeDir("rare", "head") + "antlersLight.webp" },
    blue_headphone: { slot: "head", rarity: "Rare", name: "Blue Headphones", src: wardrobeDir("rare", "head") + "blueHeadphone.webp" },
    earmuff: { slot: "head", rarity: "Rare", name: "Earmuffs", src: wardrobeDir("rare", "head") + "earmuff.webp" },
    pink_headphone: { slot: "head", rarity: "Rare", name: "Pink Headphones", src: wardrobeDir("rare", "head") + "pinkHeadphone.webp" },
    wizard_hat: { slot: "head", rarity: "Rare", name: "Wizard Hat", src: wardrobeDir("rare", "head") + "wizardHat.webp" },
    // rare / neck (paired dual-layer item)
    royal_cape: {
      slot: "neck",
      rarity: "Rare",
      name: "Royal Cape",
      backSrc: wardrobeDir("rare", "neck") + "royalCape_back.webp",
      frontSrc: wardrobeDir("rare", "neck") + "royalCape_front.webp"
    },
    // ultra / back (animated 5-frame dual-layer item)
    fairy_wings: {
      slot: "back",
      rarity: "Ultra",
      name: "Fairy Wings",
      backSrc: wardrobeDir("ultra", "back") + "fairyWing_back.webp",
      frontSrc: wardrobeDir("ultra", "back") + "fairyWing_front.webp",
      frames: 5,
      fps: FAIRY_WINGS_FPS
    }
    // Empty for now (drop files in and add entries): common/back, rare/back, rare/face
  };
  var WARDROBE_ROLLS = {
    basic: [["Common", 88], ["Rare", 10], ["Ultra", 2]],
    rare: [["Rare", 75], ["Ultra", 25]],
    // Common is 0%, so it is left out of the table
    ultra: [["Ultra", 100]]
  };
  var OFFSET_IDLE_HEAD = [0, 1, 2, 2, 2, 1];
  var OFFSET_IDLE_EYE = [0, 1, 2, 3, 2, 1];
  var OFFSET_WALK_HEAD = [0, -1, -2, 0, -1, -2];
  var OFFSET_MAP = {
    idle: {
      head: OFFSET_IDLE_HEAD,
      face: OFFSET_IDLE_EYE,
      eye: OFFSET_IDLE_EYE,
      neck: [0, 0, 1, 1, 1, 0],
      back: [0, 0, 1, 1, 1, 0]
    },
    walk: {
      head: OFFSET_WALK_HEAD,
      face: OFFSET_WALK_HEAD,
      eye: OFFSET_WALK_HEAD,
      neck: [0, -1, -2, 0, -1, -2],
      back: [0, -1, -2, 0, -1, -2]
    }
  };
  var HEAD_MASKS = {
    Common: "masks/head_alpha.webp",
    Uncommon: "masks/head_alpha.webp",
    Rare: "masks/head_alpha.webp",
    Epic: "masks/head_alpha_epic.webp",
    Mythic: "masks/head_alpha_mythic.webp"
  };
  var EYEPATCH_DIR = "eyepatch/eyepatch_";
  var EYE_EMOTES = {
    heart: { src: "emotes/eye_heart.webp", frames: 2, fps: 4.5 },
    // ~220 ms per frame
    dizzy: { src: "emotes/eye_dizzy.webp", frames: 1, fps: 1 }
  };
  var HEART_MS = 3e3;
  var HEART_FX_GAP_MS = 550;
  var HEART_SQUASH_Y = 0.93;
  var TEST_TIP_KEY = "!test-tip";
  var TIP_DEER_MS = 18e4;
  var WARDROBE_ITEM_IDS = Object.keys(WARDROBE_ITEMS);
  var RARITIES = ["Common", "Uncommon", "Rare", "Epic", "Mythic"];
  var RARITY_SCORE = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Mythic: 4 };
  var RARITY_SCALE = { Common: 2, Uncommon: 2, Rare: 2.2, Epic: 2.2, Mythic: 2.2 };
  var GACHA = {
    FIVE_STAR: { BASE_RATE: 5e-3, SOFT_PITY: 65, HARD_PITY: 80, INCREMENT: 0.06 },
    // Mythic (5-star): 0.5% base
    FOUR_STAR: { HARD_PITY: 30 },
    // guarantees at least Epic every 30 rolls
    // Base weights (percent). Mythic's 0.5 is rolled separately above these, so
    // 58.0 + 30.0 + 9.5 + 2.0 (= 99.5) + Mythic 0.5 = 100.0.
    WEIGHTS: [["Common", 58], ["Uncommon", 30], ["Rare", 9.5], ["Epic", 2]]
  };
  var BUBBLE_THEMES = {
    default: { fontColor: "#352520", bgColor: "#f4efee" },
    cloud: { fontColor: "#51779e", bgColor: "#e5f2ff" },
    chaos: { fontColor: "#ffffff", bgColor: "#48256d" },
    love: { fontColor: "#ff4b82", bgColor: "#facde4" },
    money: { fontColor: "#a7690d", bgColor: "#ffeca1" }
  };
  var TOAST_ART = {
    diorama: "toast/diorama_bg.webp",
    capsuleShadow: "toast/capsule_shadow.webp",
    capsuleBottom: "toast/capsule_bottom.webp",
    capsuleUpperClosed: "toast/capsule_upper_closed.webp",
    capsuleUpperOpened: "toast/capsule_upper_opened.webp",
    bowCommon: "toast/bow_common.webp",
    bowRare: "toast/bow_rare.webp",
    bowUltra: "toast/bow_ultra.webp",
    iconWardrobe: "toast/icon_wardrobe.webp",
    iconReindeer: "toast/icon_reindeer.webp"
  };
  var ASSET_CDN_TAG = "v1.0.4";
  var DEFAULT_ASSET_BASE = "https://cdn.jsdelivr.net/gh/scenaire/xmas-reindeer-event-2025@" + ASSET_CDN_TAG + "/streamelements/assets/";
  var DEFAULT_SPRITES = {};
  RARITIES.forEach((r) => {
    DEFAULT_SPRITES[r] = { idle: "sprites/" + lc(r) + "_idle.png", walk: "sprites/" + lc(r) + "_walk.png" };
  });
  var DEFAULT_BUBBLES = {};
  Object.keys(BUBBLE_THEMES).forEach((t) => {
    DEFAULT_BUBBLES[t] = { box: "bubbles/box_" + t + ".png", tail: "bubbles/tail_" + t + ".png" };
  });
  function buildConfig(fd) {
    const num = (k, d) => {
      const v = Number(fd[k]);
      return Number.isFinite(v) ? v : d;
    };
    const txt = (k, d) => fd[k] === void 0 || fd[k] === null ? d : String(fd[k]);
    const assetBase = assetBaseUrl(txt("assetBaseUrl", ""), DEFAULT_ASSET_BASE);
    const rawSupabaseUrl = txt("supabaseUrl", "").trim().replace(/\/+$/, "");
    const urlOr = (key, relPath) => txt(key, "").trim() || assetBase + relPath;
    const bubbleUrls = {};
    Object.keys(BUBBLE_THEMES).forEach((t) => {
      bubbleUrls[t] = {
        box: urlOr("bubbleBox" + cap(t), DEFAULT_BUBBLES[t].box),
        tail: urlOr("bubbleTail" + cap(t), DEFAULT_BUBBLES[t].tail)
      };
    });
    const spriteUrls = {};
    RARITIES.forEach((r) => {
      spriteUrls[r] = {
        idle: urlOr(lc(r) + "Idle", DEFAULT_SPRITES[r].idle),
        walk: urlOr(lc(r) + "Walk", DEFAULT_SPRITES[r].walk)
      };
    });
    return {
      broadcasterId: txt("broadcasterId", "").trim(),
      clientId: txt("twitchClientId", "").trim(),
      token: txt("twitchOAuthToken", "").trim().replace(/^oauth:/i, ""),
      botUserId: txt("botUserId", "").trim(),
      botClientId: txt("botClientId", "").trim(),
      botToken: txt("botOAuthToken", "").trim().replace(/^oauth:/i, ""),
      botRefreshToken: txt("botRefreshToken", "").trim(),
      docsUrl: txt("docsUrl", "https://scenaire.github.io/xmas-reindeer-event-2025/").trim(),
      supabaseUrl: /^https:\/\//i.test(rawSupabaseUrl) ? rawSupabaseUrl : "",
      supabasePublishableKey: txt("supabasePublishableKey", "").trim(),
      supabaseSyncSecret: txt("supabaseSyncSecret", "").trim(),
      isPrimary: fd.isPrimaryInstance !== false,
      storeKey: txt("storeKey", "reindeerGacha").replace(/[^A-Za-z0-9]/g, "") || "reindeerGacha",
      debug: fd.debugBadge === true,
      restoreOnLoad: fd.restoreOnLoad === true,
      inactivityMs: Math.max(0, num("inactivityMinutes", 60)) * 6e4,
      maxWishLength: Math.max(1, num("maxWishLength", 200)),
      frameCount: Math.max(1, Math.floor(num("frameCount", 6))),
      wishMs: Math.max(1, num("wishSeconds", 15)) * 1e3,
      tempMs: Math.max(1, num("tempMessageSeconds", 8)) * 1e3,
      zeroGravityMs: Math.max(1, num("zeroGravitySeconds", 30)) * 1e3,
      nameTagMs: Math.max(1, num("nameTagSeconds", 10)) * 1e3,
      bubbleFontSize: Math.max(8, num("bubbleFontSize", 35)),
      actionCooldownMs: Math.max(0, num("actionCommandCooldown", 15)) * 1e3,
      actionModOnly: fd.actionCommandsModOnly === true,
      statsCooldownMs: Math.max(0, num("statsCooldown", 10)) * 1e3,
      dodgeChance: Math.min(100, Math.max(0, num("snowDodgePercent", 15))) / 100,
      critChance: Math.min(100, Math.max(0, num("snowCritPercent", 10))) / 100,
      raidParadeEnabled: fd.raidParadeEnabled !== false,
      raidMinCount: Math.max(1, Math.min(30, Math.floor(num("raidMinCount", 4)))),
      raidMaxCount: Math.max(1, Math.min(30, Math.floor(num("raidMaxCount", 12)))),
      testLayerRarity: RARITIES.includes(txt("testLayerRarity", "Common")) ? txt("testLayerRarity", "Common") : "Common",
      wardrobeEnabled: fd.wardrobeEnabled !== false,
      wardrobeTipMin: Math.max(0, num("wardrobeTipMin", 20)),
      wardrobeTipRare: Math.max(Math.max(0, num("wardrobeTipMin", 20)), num("wardrobeTipRare", 150)),
      wardrobeTipUltra: Math.max(Math.max(0, num("wardrobeTipMin", 20)), num("wardrobeTipRare", 150), num("wardrobeTipUltra", 500)),
      feedTitle: lc(txt("feedRewardTitle", "Feed Reindeer")).trim(),
      maxSnacks: Math.max(1, Math.floor(num("maxSnacksOnScreen", 12))),
      // Optional pixel-art reaction icons; an empty / non-https value keeps the text / emoji fallback.
      icons: {
        heart: reactionIconUrl(txt("heartIconUrl", "")),
        droplet: reactionIconUrl(txt("dropletIconUrl", "")),
        exclamation: reactionIconUrl(txt("exclamationIconUrl", ""))
      },
      wardrobeToast: {
        enabled: fd.wardrobeToastEnabled !== false,
        preview: fd.wardrobeToastPreview === true,
        posX: Math.min(100, Math.max(0, num("wardrobeToastPosX", 50))),
        posY: Math.min(100, Math.max(0, num("wardrobeToastPosY", 30))),
        scale: Math.min(2.5, Math.max(0.5, num("wardrobeToastScale", 1))),
        durationMs: Math.min(15, Math.max(2, num("wardrobeToastDuration", 5))) * 1e3
      },
      toast: {
        posX: Math.min(100, Math.max(0, num("toastPosX", 50))),
        posY: Math.min(100, Math.max(0, num("toastPosY", 12))),
        scale: Math.min(6, Math.max(0.25, num("toastScale", 1))),
        fontSize: Math.min(64, Math.max(8, num("toastFontSize", 16))),
        durationMs: Math.min(30, Math.max(1, num("toastDuration", 3))) * 1e3,
        preview: fd.toastPreview === true,
        iconUrl: /^(https?:|data:image\/)/i.test(txt("toastIconUrl", "").trim()) ? txt("toastIconUrl", "").trim() : "",
        colors: {
          bg: toastColor(txt("toastBgColor", ""), "#1b2a44"),
          border: toastColor(txt("toastBorderColor", ""), "#9fd8ff"),
          sender: toastColor(txt("toastSenderColor", ""), "#ffffff"),
          target: toastColor(txt("toastTargetColor", ""), "#ffb4a8"),
          accent: toastColor(txt("toastAccentColor", ""), "#9fd8ff")
        }
      },
      followMs: Math.max(1, num("followDuration", 60)) * 1e3,
      sfxEnabled: fd.sfxEnabled !== false,
      sfxVolume: Math.min(100, Math.max(0, num("sfxVolume", 60))) / 100,
      sfxUrls: {
        Epic: normalizeUrl(txt("epicSfxUrl", "")),
        Mythic: normalizeUrl(txt("mythicSfxUrl", ""))
      },
      msg: {
        duplicate: txt("msgDuplicate", "Salty deer!"),
        noRarity: txt("msgNoRarity", "No {rarity} deer yet..."),
        wishDeleted: txt("msgWishDeleted", "Wish deleted!"),
        noWish: txt("msgNoWish", "You haven't made a wish yet!"),
        bye: txt("msgBye", "See you later...|So sleepy...|Bye bye!|ZZZzz..").split("|").filter(Boolean),
        comeback: txt("msgComeback", "I'm back!"),
        stats: txt("msgStats", "Rolled {rolls} times, collected {collected}/5 deer ({pityLeft} rolls until guaranteed 5-star!)")
      },
      assetBase,
      spriteUrls,
      bubbleUrls
    };
  }

  // streamelements/src/services/store.js
  async function loadState(storeKey) {
    let raw;
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      try {
        raw = await SE_API.store.get(storeKey);
        ok = raw === null || raw === void 0 || isPlainObject(raw);
      } catch (err) {
        ok = false;
      }
      if (!ok && attempt < 2) await new Promise((r) => setTimeout(r, 1500));
    }
    if (!ok) console.error("[Reindeer] Could not read saved data; saving is disabled for this session.");
    raw = isPlainObject(raw) ? raw : {};
    return {
      ok,
      state: {
        gameState: isPlainObject(raw.gameState) ? raw.gameState : {},
        collection: isPlainObject(raw.collection) ? raw.collection : {},
        gachaHistory: isPlainObject(raw.gachaHistory) ? raw.gachaHistory : {},
        wardrobe: isPlainObject(raw.wardrobe) ? raw.wardrobe : {}
      }
    };
  }
  function createPersister(storeKey, enabledAtStart, state) {
    let enabled = enabledAtStart;
    let timer = null;
    let dirty = false;
    function flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!enabled || !dirty) return;
      dirty = false;
      try {
        const p = SE_API.store.set(storeKey, JSON.parse(JSON.stringify(state)));
        if (p && typeof p.catch === "function") p.catch((err) => console.error("[Reindeer] store.set failed", err));
      } catch (err) {
        console.error("[Reindeer] store.set failed", err);
      }
    }
    function save() {
      if (!enabled) return;
      dirty = true;
      if (!timer) timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
    }
    function write(snapshot, allowSavingAfter) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      dirty = false;
      return Promise.resolve(SE_API.store.set(storeKey, snapshot)).then(() => {
        enabled = allowSavingAfter;
      });
    }
    function reset(allowSavingAfter) {
      return write({ gameState: {}, collection: {}, gachaHistory: {}, wardrobe: {} }, allowSavingAfter);
    }
    window.addEventListener("pagehide", flush);
    return { save, flush, reset, write };
  }
  function buildBackup(source, storeKey) {
    const tables = ["gameState", "collection", "gachaHistory", "wardrobe"];
    const data = {};
    tables.concat(Object.keys(source).filter((k) => !tables.includes(k))).forEach((t) => {
      data[t] = isPlainObject(source[t]) ? JSON.parse(JSON.stringify(source[t])) : tables.includes(t) ? {} : JSON.parse(JSON.stringify(source[t] === void 0 ? null : source[t]));
    });
    return {
      version: 1,
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      storeKey,
      summary: {
        reindeer: Object.keys(data.gameState).length,
        collections: Object.keys(data.collection).length,
        gachaProfiles: Object.keys(data.gachaHistory).length,
        wardrobes: Object.keys(data.wardrobe).length
      },
      // Same shape as the stored object: gameState (deer / wish / rarity), collection (unlocked rarities),
      // gachaHistory (rolls + pity counters), wardrobe (owned + equipped items).
      data
    };
  }
  function parseBackup(text) {
    let parsed;
    try {
      parsed = JSON.parse(String(text).trim());
    } catch (err) {
      throw new Error("the pasted text is not valid JSON");
    }
    if (!isPlainObject(parsed)) throw new Error("the backup must be a JSON object");
    const tables = ["gameState", "collection", "gachaHistory", "wardrobe"];
    const src = isPlainObject(parsed.data) ? parsed.data : parsed;
    if (!tables.some((t) => isPlainObject(src[t]))) throw new Error("no reindeer tables found in the backup");
    const out = {};
    tables.forEach((t) => {
      out[t] = isPlainObject(src[t]) ? JSON.parse(JSON.stringify(src[t])) : {};
    });
    return out;
  }

  // streamelements/src/services/assets.js
  var Assets = class {
    constructor(cfg) {
      this.cfg = cfg;
      this.sheets = /* @__PURE__ */ new Map();
      this.gearImages = /* @__PURE__ */ new Map();
    }
    async load() {
      const urls = /* @__PURE__ */ new Set();
      RARITIES.forEach((r) => ["idle", "walk"].forEach((t) => {
        const u = this.cfg.spriteUrls[r][t];
        if (u) urls.add(u);
      }));
      await Promise.all(Array.from(urls).map((u) => this.loadSheet(u)).concat(this.loadGearAssets()));
    }
    // Every layered-avatar file: masks, eyepatches, eye emotes and all registered wardrobe art.
    gearAssetPaths() {
      const paths = new Set(Object.values(HEAD_MASKS));
      RARITIES.forEach((r) => paths.add(EYEPATCH_DIR + lc(r) + ".webp"));
      Object.values(EYE_EMOTES).forEach((e) => paths.add(e.src));
      Object.values(TOAST_ART).forEach((p) => paths.add(p));
      Object.values(WARDROBE_ITEMS).forEach((it) => [it.src, it.frontSrc, it.backSrc].forEach((p) => {
        if (p) paths.add(p);
      }));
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
        const timeout = setTimeout(() => done(false), 15e3);
        img.onload = () => done(true);
        img.onerror = () => done(false);
        img.src = this.cfg.assetBase + path;
      });
    }
    // Synchronous lookup used by the draw loop; null until loaded (or when the file does not exist).
    gearImage(path) {
      return path && this.gearImages.get(path) || null;
    }
    loadSheet(url) {
      return new Promise((resolve) => {
        const img = new Image();
        const done = (ok) => {
          clearTimeout(timeout);
          if (ok && img.naturalWidth > 0) {
            const frames = this.cfg.frameCount;
            this.sheets.set(url, {
              url,
              img,
              w: img.naturalWidth,
              h: img.naturalHeight,
              frames,
              frameW: img.naturalWidth / frames,
              frameH: img.naturalHeight
            });
          } else {
            console.warn("[Reindeer] sprite failed to load: " + url);
          }
          resolve();
        };
        const timeout = setTimeout(() => done(false), 15e3);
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
      return common && this.sheets.get(common) || null;
    }
    bubbleImages(type) {
      const own = this.cfg.bubbleUrls[type] || {};
      const base = this.cfg.bubbleUrls.default;
      return { box: own.box || base.box, tail: own.tail || base.tail };
    }
  };

  // streamelements/src/services/sfx.js
  var SFX_MAX_VOICES = 6;
  var SFX_RESUME_GRACE_MS = 1500;
  var SoundFx = class {
    constructor(cfg) {
      this.cfg = cfg;
      this.ctx = null;
      this.master = null;
      this.active = 0;
    }
    // Plays the sound for a rarity. `force` ignores the sfxEnabled checkbox (preview buttons).
    play(rarity, force) {
      try {
        if (rarity !== "Epic" && rarity !== "Mythic") return;
        if (!force && !this.cfg.sfxEnabled) return;
        const volume = this.cfg.sfxVolume;
        if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
        const url = this.cfg.sfxUrls[rarity];
        if (url) this.playFile(url, volume);
        else this.playSynth(rarity, volume);
      } catch (err) {
        console.warn("[Reindeer] SFX failed", err);
      }
    }
    hold(ms) {
      this.active++;
      setTimeout(() => {
        this.active = Math.max(0, this.active - 1);
      }, ms);
    }
    playFile(url, volume) {
      if (!isHttpsUrl(url)) {
        console.warn("[Reindeer] SFX URL must be an https URL");
        return;
      }
      const audio = new Audio(url);
      audio.volume = volume;
      this.hold(8e3);
      const p = audio.play();
      if (p && typeof p.catch === "function") p.catch((err) => console.warn("[Reindeer] SFX blocked or failed", err));
    }
    audioContext() {
      if (!this.ctx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 6;
        comp.connect(this.ctx.destination);
        this.master = comp;
      }
      return this.ctx;
    }
    playSynth(rarity, volume) {
      this.synthWith(volume, (ctx, out, t0) => rarity === "Mythic" ? this.mythic(ctx, out, t0) : this.epic(ctx, out, t0));
    }
    // Snack eating sounds (cozy, short). Respects sfxEnabled and sfxVolume; never throws.
    playSnack(kind) {
      try {
        if (!this.cfg.sfxEnabled) return;
        const volume = this.cfg.sfxVolume;
        if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
        this.synthWith(volume, (ctx, out, t0) => {
          if (kind === "rare") return this.snackChime(ctx, out, t0);
          if (kind === "troll") return this.snackBoing(ctx, out, t0);
          return this.snackPop(ctx, out, t0, kind === "uncommon" ? 1.25 : 1);
        });
      } catch (err) {
        console.warn("[Reindeer] Snack SFX failed", err);
      }
    }
    // Snowball sounds. kind: 'throw' (whoosh) | 'impact' (soft thud / poof). Respects sfxEnabled and sfxVolume.
    playSnow(kind) {
      try {
        if (!this.cfg.sfxEnabled) return;
        const volume = this.cfg.sfxVolume;
        if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
        this.synthWith(volume, (ctx, out, t0) => kind === "throw" ? this.whoosh(ctx, out, t0) : this.thud(ctx, out, t0));
      } catch (err) {
        console.warn("[Reindeer] Snow SFX failed", err);
      }
    }
    noiseBuffer(ctx) {
      if (!this.noise || this.noiseCtx !== ctx) {
        const len = Math.floor(ctx.sampleRate * 0.5);
        const buf = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        this.noise = buf;
        this.noiseCtx = ctx;
      }
      return this.noise;
    }
    // Filtered noise burst with a gain envelope; `sweep` = [f0, f1] glides the filter.
    noiseBurst(ctx, dest, t0, type, sweep, dur, peak, attack) {
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const g = ctx.createGain();
      src.buffer = this.noiseBuffer(ctx);
      filter.type = type;
      filter.Q.value = 1.1;
      filter.frequency.setValueAtTime(sweep[0], t0);
      filter.frequency.exponentialRampToValueAtTime(sweep[1], t0 + dur);
      g.gain.setValueAtTime(1e-4, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(2e-4, peak), t0 + attack);
      g.gain.exponentialRampToValueAtTime(1e-4, t0 + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(dest);
      src.start(t0);
      src.stop(t0 + dur + 0.03);
      src.onended = () => {
        try {
          src.disconnect();
          filter.disconnect();
          g.disconnect();
        } catch (e) {
        }
      };
    }
    // Light airy whoosh: band-passed noise sweeping upward.
    whoosh(ctx, dest, t0) {
      this.noiseBurst(ctx, dest, t0, "bandpass", [500, 2400], 0.3, 0.45, 0.12);
      return 0.35;
    }
    // Soft punchy thud with a short "poof" of low-passed noise.
    thud(ctx, dest, t0) {
      this.blip(ctx, dest, t0, 180, 55, 0.14, 0.7, "sine");
      this.noiseBurst(ctx, dest, t0, "lowpass", [1400, 400], 0.14, 0.5, 0.01);
      return 0.2;
    }
    // Wardrobe unlock chime. level: 'common' | 'rare' | 'ultra'. Respects sfxEnabled and sfxVolume.
    playWardrobe(level) {
      try {
        if (!this.cfg.sfxEnabled) return;
        const volume = this.cfg.sfxVolume;
        if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
        this.synthWith(volume, (ctx, out, t0) => this.wardrobeChime(ctx, out, t0, level));
      } catch (err) {
        console.warn("[Reindeer] Wardrobe SFX failed", err);
      }
    }
    // Runs `build(ctx, out, t0)` (returns the sound length in seconds) once the AudioContext is awake.
    synthWith(volume, build) {
      const ctx = this.audioContext();
      if (!ctx) return;
      const asked = Date.now();
      const go = () => {
        try {
          if (Date.now() - asked > SFX_RESUME_GRACE_MS) return;
          const out = ctx.createGain();
          out.gain.value = volume * 0.9;
          out.connect(this.master);
          const t0 = ctx.currentTime + 0.03;
          const length = build(ctx, out, t0);
          this.hold(length * 1e3 + 200);
          setTimeout(() => {
            try {
              out.disconnect();
            } catch (e) {
            }
          }, length * 1e3 + 300);
        } catch (err) {
          console.warn("[Reindeer] SFX synth failed", err);
        }
      };
      if (ctx.state === "suspended") {
        try {
          const r = ctx.resume();
          if (r && typeof r.then === "function") r.then(go).catch(() => {
          });
          else go();
        } catch (err) {
        }
      } else {
        go();
      }
    }
    // One soft bell note: sine fundamental plus quiet upper partials, exponential decay.
    bell(ctx, dest, freq, start, dur, peak, detuneCents) {
      const partials = freq < 2e3 ? [[1, 1], [2, 0.28], [3.01, 0.1]] : [[1, 1]];
      partials.forEach(([ratio, amp]) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq * ratio;
        if (detuneCents) osc.detune.value = detuneCents;
        const level = Math.max(2e-4, peak * amp);
        g.gain.setValueAtTime(1e-4, start);
        g.gain.exponentialRampToValueAtTime(level, start + 0.012);
        g.gain.exponentialRampToValueAtTime(1e-4, start + dur / ratio ** 0.35);
        osc.connect(g);
        g.connect(dest);
        osc.start(start);
        osc.stop(start + dur + 0.05);
        osc.onended = () => {
          try {
            osc.disconnect();
            g.disconnect();
          } catch (e) {
          }
        };
      });
    }
    // One short pitched blip that glides f0 -> f1 (the building block of pop / chomp / boing).
    blip(ctx, dest, t0, f0, f1, dur, peak, type) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(f0, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
      g.gain.setValueAtTime(1e-4, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(2e-4, peak), t0 + 8e-3);
      g.gain.exponentialRampToValueAtTime(1e-4, t0 + dur);
      osc.connect(g);
      g.connect(dest);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
      osc.onended = () => {
        try {
          osc.disconnect();
          g.disconnect();
        } catch (e) {
        }
      };
    }
    // Common / Uncommon: soft cute pop followed by a tiny chomp.
    snackPop(ctx, dest, t0, pitch) {
      this.blip(ctx, dest, t0, 640 * pitch, 240 * pitch, 0.09, 0.5);
      this.blip(ctx, dest, t0 + 0.1, 520 * pitch, 200 * pitch, 0.08, 0.32);
      return 0.3;
    }
    // Rare: brief bright chime (three rising bells plus a sparkle).
    snackChime(ctx, dest, t0) {
      [1318.51, 1760, 2349.32].forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.07, 0.55, 0.16));
      this.bell(ctx, dest, 3135.96, t0 + 0.22, 0.4, 0.07);
      return 0.85;
    }
    // Festive unlock chime: 2 soft bells (common), a 3-note arpeggio (rare), a rising 5-note chime with shimmer (ultra).
    wardrobeChime(ctx, dest, t0, level) {
      const notes = level === "ultra" ? [783.99, 987.77, 1174.66, 1567.98, 1975.53] : level === "rare" ? [880, 1108.73, 1318.51] : [1046.5, 1318.51];
      notes.forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.1, 0.55, level === "ultra" ? 0.16 : 0.12));
      if (level === "ultra") {
        [2093, 2637.02, 3135.96].forEach((f, i) => this.bell(ctx, dest, f, t0 + 0.5 + i * 0.1, 0.5, 0.06));
        return 1.3;
      }
      return level === "rare" ? 0.9 : 0.7;
    }
    // Troll / Spicy: comedic startled boing with a squeak on top.
    snackBoing(ctx, dest, t0) {
      this.blip(ctx, dest, t0, 260, 900, 0.14, 0.45, "triangle");
      this.blip(ctx, dest, t0 + 0.14, 900, 160, 0.3, 0.4, "triangle");
      this.blip(ctx, dest, t0 + 0.04, 1500, 2100, 0.1, 0.08, "sawtooth");
      return 0.6;
    }
    // Epic: warm 3-note bell arpeggio (C5 E5 G5), about 0.75s.
    epic(ctx, dest, t0) {
      [523.25, 659.25, 783.99].forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.14, 0.5, 0.2));
      return 0.8;
    }
    // Mythic: five rising harp-bell notes (one per star), a shimmering detuned chord and
    // high sparkle overtones, about 1.4s. Richer, higher and longer than Epic.
    mythic(ctx, dest, t0) {
      [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.09, 0.7, 0.14));
      [523.25, 783.99, 1046.5, 1318.51].forEach((f) => {
        this.bell(ctx, dest, f, t0 + 0.4, 1, 0.1, -6);
        this.bell(ctx, dest, f, t0 + 0.4, 1, 0.1, 6);
      });
      [2093, 2637.02, 3135.96, 2637.02, 4186].forEach((f, i) => this.bell(ctx, dest, f, t0 + 0.5 + i * 0.12, 0.3, 0.05));
      return 1.45;
    }
  };

  // streamelements/src/services/eventsub.js
  var EventSubClient = class {
    constructor(opts) {
      this.clientId = opts.clientId;
      this.token = opts.token;
      this.broadcasterId = opts.broadcasterId;
      this.onRedemption = opts.onRedemption;
      this.onStatus = opts.onStatus || (() => {
      });
      this.ws = null;
      this.nextWs = null;
      this.stopped = false;
      this.retry = 0;
      this.reconnectTimer = null;
      this.watchdog = null;
      this.keepaliveMs = 1e4;
      this.seenIds = /* @__PURE__ */ new Set();
    }
    async start() {
      const problem = await this.validate();
      if (problem) {
        this.fail(problem);
        return;
      }
      this.connect();
    }
    stop() {
      this.stopped = true;
      clearTimeout(this.reconnectTimer);
      clearTimeout(this.watchdog);
      [this.ws, this.nextWs].forEach((s) => {
        if (s) {
          try {
            s.close();
          } catch (e) {
          }
        }
      });
    }
    fail(text) {
      console.error("[Reindeer] EventSub: " + text);
      this.onStatus("error", text);
      this.stop();
    }
    async validate() {
      try {
        const res = await fetch("https://id.twitch.tv/oauth2/validate", { headers: { Authorization: "OAuth " + this.token } });
        if (res.status === 401) return "OAuth token is invalid or expired.";
        if (!res.ok) return null;
        const info = await res.json();
        if (info.client_id && info.client_id !== this.clientId) return "Token was issued for a different Client ID.";
        if (info.user_id && info.user_id !== this.broadcasterId) return "Token does not belong to the configured Broadcaster ID.";
        if (Array.isArray(info.scopes) && !info.scopes.includes("channel:read:redemptions")) return "Token is missing the channel:read:redemptions scope.";
      } catch (err) {
      }
      return null;
    }
    connect() {
      if (this.stopped) return;
      this.onStatus("connecting");
      this.open(EVENTSUB_URL, false);
    }
    open(url, migrating) {
      let ws;
      try {
        ws = new WebSocket(url);
      } catch (err) {
        this.scheduleReconnect();
        return;
      }
      if (migrating) this.nextWs = ws;
      else this.ws = ws;
      ws.addEventListener("message", (ev) => this.onMessage(ws, ev.data, migrating));
      ws.addEventListener("close", () => this.onClose(ws));
      ws.addEventListener("error", () => {
        try {
          ws.close();
        } catch (e) {
        }
      });
    }
    armWatchdog() {
      clearTimeout(this.watchdog);
      this.watchdog = setTimeout(() => {
        if (this.ws) {
          try {
            this.ws.close();
          } catch (e) {
          }
        }
      }, this.keepaliveMs + 5e3);
    }
    onMessage(ws, raw, migrating) {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch (err) {
        return;
      }
      const meta = msg.metadata || {};
      if (meta.message_id) {
        if (this.seenIds.has(meta.message_id)) return;
        this.seenIds.add(meta.message_id);
        if (this.seenIds.size > 200) this.seenIds.delete(this.seenIds.values().next().value);
      }
      if (ws === this.ws || ws === this.nextWs) this.armWatchdog();
      switch (meta.message_type) {
        case "session_welcome": {
          const session = msg.payload && msg.payload.session || {};
          if (session.keepalive_timeout_seconds) this.keepaliveMs = session.keepalive_timeout_seconds * 1e3;
          this.armWatchdog();
          if (migrating) {
            const old = this.ws;
            this.ws = ws;
            this.nextWs = null;
            if (old) {
              try {
                old.close();
              } catch (e) {
              }
            }
            this.onStatus("connected");
          } else {
            this.subscribe(ws, session.id);
          }
          break;
        }
        case "session_reconnect": {
          const url = msg.payload && msg.payload.session && msg.payload.session.reconnect_url;
          if (url && !this.nextWs) this.open(url, true);
          break;
        }
        case "notification": {
          const p = msg.payload || {};
          if (p.subscription && p.subscription.type === REDEMPTION_TYPE) this.onRedemption(p.event);
          break;
        }
        case "revocation":
          this.fail("Subscription was revoked by Twitch (token or permissions changed).");
          break;
        default:
          break;
      }
    }
    async subscribe(ws, sessionId) {
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), 8e3);
      try {
        const res = await fetch(HELIX_SUBSCRIPTIONS, {
          method: "POST",
          signal: abort.signal,
          headers: {
            Authorization: "Bearer " + this.token,
            "Client-Id": this.clientId,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            type: REDEMPTION_TYPE,
            version: "1",
            condition: { broadcaster_user_id: this.broadcasterId },
            transport: { method: "websocket", session_id: sessionId }
          })
        });
        if (res.ok) {
          this.retry = 0;
          this.onStatus("connected");
        } else if (res.status === 400 || res.status === 401 || res.status === 403) {
          this.fail("Subscription rejected (HTTP " + res.status + "). Check Client ID, token, scope and Broadcaster ID.");
        } else {
          throw new Error("HTTP " + res.status);
        }
      } catch (err) {
        if (this.stopped) return;
        console.warn("[Reindeer] EventSub subscribe failed: " + err.message);
        try {
          ws.close();
        } catch (e) {
        }
      } finally {
        clearTimeout(timeout);
      }
    }
    onClose(ws) {
      if (ws === this.nextWs) {
        this.nextWs = null;
        return;
      }
      if (ws !== this.ws || this.stopped) return;
      clearTimeout(this.watchdog);
      this.scheduleReconnect();
    }
    scheduleReconnect() {
      if (this.stopped || this.reconnectTimer) return;
      this.onStatus("reconnecting");
      const delay = Math.min(3e4, 1e3 * Math.pow(2, this.retry)) + Math.random() * 500;
      this.retry++;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, delay);
    }
  };

  // streamelements/src/services/chat-bot.js
  var MAX_CHAT_LEN = 500;
  function splitChatMessage(raw, maxLen = MAX_CHAT_LEN) {
    const text = String(raw || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
    if (!text) return [];
    if (text.length <= maxLen) return [text];
    const findSplit = (str, limit) => {
      const seps = [" | ", " \u2022 ", ", ", " "];
      for (const sep of seps) {
        const idx2 = str.lastIndexOf(sep, limit);
        if (idx2 > Math.floor(limit * 0.35)) return { idx: idx2, skip: sep.length };
      }
      return { idx: limit, skip: 0 };
    };
    const { idx, skip } = findSplit(text, maxLen);
    const first = text.slice(0, idx).trim();
    let second = text.slice(idx + skip).trim();
    if (!second) return [first.slice(0, maxLen)];
    if (second.length > maxLen) {
      second = second.slice(0, Math.max(1, maxLen - 3)).trimEnd() + "...";
    }
    return [first, second];
  }
  var ChatBot = class {
    constructor(cfg, isPrimary) {
      this.broadcasterId = cfg.broadcasterId || "";
      this.botUserId = cfg.botUserId || "";
      this.clientId = cfg.botClientId || "";
      this.sourceToken = cfg.botToken || "";
      this.accessToken = cfg.botToken || "";
      this.refreshToken = cfg.botRefreshToken || "";
      this.isPrimary = !!isPrimary;
      this.storeKey = (cfg.storeKey || "reindeerGacha") + "BotAuth";
      this.refreshPromise = null;
    }
    isConfigured() {
      return Boolean(this.broadcasterId && this.botUserId && this.clientId && this.accessToken);
    }
    // Loads previously refreshed tokens from SE_API.store if the widget fields haven't changed.
    async loadStoredTokens() {
      if (!this.isPrimary || !this.sourceToken || !this.refreshToken) return;
      if (typeof SE_API === "undefined" || !SE_API.store || typeof SE_API.store.get !== "function") return;
      try {
        const saved = await SE_API.store.get(this.storeKey);
        if (!isPlainObject(saved)) return;
        if (saved.sourceToken !== this.sourceToken) return;
        if (typeof saved.accessToken === "string" && saved.accessToken.trim()) {
          this.accessToken = saved.accessToken.trim();
        }
        if (typeof saved.refreshToken === "string" && saved.refreshToken.trim()) {
          this.refreshToken = saved.refreshToken.trim();
        }
      } catch (err) {
        console.warn("[ChatBot] Could not load stored bot tokens:", err && err.message ? err.message : err);
      }
    }
    persistTokens() {
      if (!this.isPrimary || !this.sourceToken) return;
      if (typeof SE_API === "undefined" || !SE_API.store || typeof SE_API.store.set !== "function") return;
      try {
        const p = SE_API.store.set(this.storeKey, {
          sourceToken: this.sourceToken,
          accessToken: this.accessToken,
          refreshToken: this.refreshToken
        });
        if (p && typeof p.catch === "function") {
          p.catch((err) => console.warn("[ChatBot] Could not persist refreshed tokens:", err && err.message ? err.message : err));
        }
      } catch (err) {
        console.warn("[ChatBot] Could not persist refreshed tokens:", err && err.message ? err.message : err);
      }
    }
    async refreshAccessToken() {
      if (!this.refreshToken) return false;
      if (this.refreshPromise) return this.refreshPromise;
      this.refreshPromise = (async () => {
        try {
          const res = await fetch(TTG_REFRESH_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refresh_token: this.refreshToken })
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || !data.success || !data.access_token) {
            console.warn("[ChatBot] Token refresh failed (HTTP " + res.status + ").");
            return false;
          }
          this.accessToken = String(data.access_token).trim();
          if (data.refresh_token) {
            this.refreshToken = String(data.refresh_token).trim();
          }
          this.persistTokens();
          return true;
        } catch (err) {
          console.warn("[ChatBot] Token refresh error:", err && err.message ? err.message : err);
          return false;
        } finally {
          this.refreshPromise = null;
        }
      })();
      return this.refreshPromise;
    }
    async sendOne(message, allowRefresh = true) {
      try {
        const res = await fetch(HELIX_CHAT_MESSAGES, {
          method: "POST",
          headers: {
            "Client-Id": this.clientId,
            "Authorization": "Bearer " + this.accessToken,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            broadcaster_id: this.broadcasterId,
            sender_id: this.botUserId,
            message
          })
        });
        if (res.status === 401 && allowRefresh && this.refreshToken) {
          const refreshed = await this.refreshAccessToken();
          if (refreshed) return this.sendOne(message, false);
          return false;
        }
        if (!res.ok) {
          const body = await res.text().catch(() => "");
          console.warn("[ChatBot] Helix chat send failed (HTTP " + res.status + "): " + body.slice(0, 200));
          return false;
        }
        return true;
      } catch (err) {
        console.warn("[ChatBot] Helix chat send error:", err && err.message ? err.message : err);
        return false;
      }
    }
    // Sends one string (auto-split if > 500 chars) or an array of pre-formatted messages.
    // No-op on non-primary instances (e.g. StreamElements editor preview).
    async send(input) {
      if (!this.isPrimary || !this.isConfigured()) return false;
      const parts = Array.isArray(input) ? input.flatMap((m) => splitChatMessage(m)) : splitChatMessage(input);
      if (!parts.length) return false;
      let allOk = true;
      for (const part of parts) {
        const ok = await this.sendOne(part, true);
        if (!ok) allOk = false;
      }
      return allOk;
    }
  };

  // streamelements/src/services/wardrobe-sync.js
  var BATCH_SIZE = 500;
  var REQUEST_TIMEOUT_MS = 5e3;
  var WardrobeSync = class {
    constructor(cfg, isPrimary) {
      this.cfg = cfg || {};
      this.isPrimary = !!isPrimary;
    }
    hasCredentials() {
      return /^https:\/\//i.test(this.cfg.supabaseUrl || "") && !!this.cfg.supabasePublishableKey && !!this.cfg.supabaseSyncSecret;
    }
    isConfigured() {
      return this.isPrimary && this.hasCredentials();
    }
    buildHeaders() {
      const key = this.cfg.supabasePublishableKey;
      const headers = {
        "Content-Type": "application/json",
        apikey: key
      };
      if (key.startsWith("eyJ")) {
        headers.Authorization = "Bearer " + key;
      }
      return headers;
    }
    async sendEntries(entries, allowNonPrimary = false) {
      try {
        if (!Array.isArray(entries) || !entries.length) {
          return { ok: true, count: 0 };
        }
        const allowed = allowNonPrimary ? this.hasCredentials() : this.isConfigured();
        if (!allowed) {
          return { ok: false, count: 0, error: "not configured" };
        }
        const url = this.cfg.supabaseUrl + "/rest/v1/rpc/sync_reindeer_wardrobe";
        const headers = this.buildHeaders();
        let totalCount = 0;
        for (let i = 0; i < entries.length; i += BATCH_SIZE) {
          const batch = entries.slice(i, i + BATCH_SIZE);
          const controller = typeof AbortController === "function" ? new AbortController() : null;
          const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
          try {
            const res = await fetch(url, {
              method: "POST",
              headers,
              body: JSON.stringify({
                p_secret: this.cfg.supabaseSyncSecret,
                p_entries: batch
              }),
              signal: controller ? controller.signal : void 0
            });
            if (!res.ok) {
              console.warn("[WardrobeSync] RPC failed with HTTP " + res.status);
              return { ok: false, count: totalCount, error: "HTTP " + res.status };
            }
            let upserted = batch.length;
            try {
              const data = await res.json();
              if (typeof data === "number" && Number.isFinite(data)) upserted = data;
            } catch (parseErr) {
            }
            totalCount += upserted;
          } finally {
            if (timer !== null) clearTimeout(timer);
          }
        }
        return { ok: true, count: totalCount };
      } catch (err) {
        const reason = err && err.name === "AbortError" ? "request timed out" : err && err.message ? err.message : "network error";
        console.warn("[WardrobeSync] sync failed: " + reason);
        return { ok: false, count: 0, error: reason };
      }
    }
    syncOne(entry) {
      try {
        if (!this.isConfigured() || !entry) return;
        const login = lc(entry.login).trim();
        if (!login || login === TEST_TIP_KEY) return;
        void this.sendEntries([{ ...entry, login }]).catch(() => {
        });
      } catch (err) {
        console.warn("[WardrobeSync] syncOne error");
      }
    }
    async syncAll(state, broadcasterLogin = "") {
      try {
        if (!this.hasCredentials()) {
          return { ok: false, count: 0, error: "Supabase sync not configured" };
        }
        const wardrobe = isPlainObject(state && state.wardrobe) ? state.wardrobe : {};
        const gameState = isPlainObject(state && state.gameState) ? state.gameState : {};
        const bcLogin = lc(broadcasterLogin).trim();
        const logins = /* @__PURE__ */ new Set();
        Object.keys(wardrobe).forEach((raw) => {
          const key = lc(raw).trim();
          if (key && key !== TEST_TIP_KEY) logins.add(key);
        });
        if (bcLogin && bcLogin !== TEST_TIP_KEY) {
          logins.add(bcLogin);
        }
        const entries = [];
        logins.forEach((login) => {
          const isBroadcaster = !!bcLogin && login === bcLogin;
          const rawRec = isPlainObject(wardrobe[login]) ? wardrobe[login] : {};
          const owned = isBroadcaster ? WARDROBE_ITEM_IDS.slice() : (Array.isArray(rawRec.owned) ? rawRec.owned : []).filter((id, idx, arr) => WARDROBE_ITEMS[id] && arr.indexOf(id) === idx);
          const rawEquipped = isPlainObject(rawRec.equipped) ? rawRec.equipped : {};
          const equipped = {};
          WARDROBE_SLOTS.forEach((slot) => {
            const id = rawEquipped[slot];
            equipped[slot] = id && WARDROBE_ITEMS[id] && WARDROBE_ITEMS[id].slot === slot && owned.includes(id) ? id : null;
          });
          const gs = isPlainObject(gameState[login]) ? gameState[login] : null;
          entries.push({
            login,
            display_name: gs && gs.owner || login,
            rarity: gs && gs.rarity || "Common",
            owned,
            equipped
          });
        });
        return await this.sendEntries(entries, true);
      } catch (err) {
        const reason = err && err.message ? err.message : "unexpected error";
        console.warn("[WardrobeSync] syncAll failed: " + reason);
        return { ok: false, count: 0, error: reason };
      }
    }
  };

  // streamelements/src/entities/bubble.js
  var ChatBubble = class {
    constructor(container, assets, text, type, html) {
      const theme = BUBBLE_THEMES[type] || BUBBLE_THEMES.default;
      const imgs = assets.bubbleImages(BUBBLE_THEMES[type] ? type : "default");
      const el = document.createElement("div");
      el.className = "wish-bubble" + (imgs.box ? "" : " no-box-img");
      this.content = document.createElement("span");
      this.content.className = "wish-text";
      el.appendChild(this.content);
      fillWishContent(this.content, text, html);
      el.style.setProperty("--box-bg", imgs.box ? cssUrl(imgs.box) : "none");
      el.style.setProperty("--tail-bg", imgs.tail ? cssUrl(imgs.tail) : "none");
      el.style.setProperty("--font-color", theme.fontColor);
      el.style.setProperty("--bg-color", theme.bgColor);
      container.appendChild(el);
      this.el = el;
      this.hideTimer = null;
      this.destroyed = false;
    }
    show() {
      requestAnimationFrame(() => {
        if (this.el) this.el.classList.add("show");
      });
    }
    // Re-render in place (no re-creation, so the pop-in animation and timers are untouched).
    setContent(text, html) {
      if (this.el && this.content) fillWishContent(this.content, text, html);
    }
    hide() {
      if (!this.el || this.hideTimer) return;
      this.el.classList.remove("show");
      this.el.classList.add("fade-out");
      this.hideTimer = setTimeout(() => this.destroy(), 500);
    }
    setPosition(x, y) {
      if (!this.el) return;
      this.el.style.left = x.toFixed(1) + "px";
      this.el.style.top = (y - 120).toFixed(1) + "px";
    }
    destroy() {
      if (this.hideTimer) {
        clearTimeout(this.hideTimer);
        this.hideTimer = null;
      }
      if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
      this.el = null;
      this.destroyed = true;
    }
  };

  // streamelements/src/entities/avatar-renderer.js
  var layerScratchState = { cv: null, ctx: null };
  function layerScratch(w, h) {
    if (!layerScratchState.cv) {
      layerScratchState.cv = document.createElement("canvas");
      layerScratchState.ctx = layerScratchState.cv.getContext("2d");
    }
    const cv = layerScratchState.cv;
    if (cv.width !== w) cv.width = w;
    if (cv.height !== h) cv.height = h;
    return layerScratchState;
  }
  function layerOffset(deer, part, frame) {
    const table = OFFSET_MAP[deer.anim] || OFFSET_MAP.idle;
    const list = table[part];
    return list && list.length ? Number(list[frame % list.length]) || 0 : 0;
  }
  function resolveSheetFrames(img, declaredFrames, frameSize = WARDROBE_FRAME_SIZE) {
    const declared = Math.floor(Number(declaredFrames));
    if (img && img.naturalWidth > 0) {
      const fw = Math.min(frameSize, img.naturalWidth);
      const detected = Math.max(1, Math.round(img.naturalWidth / fw));
      return declared > 0 ? Math.min(declared, detected) : detected;
    }
    return declared > 0 ? declared : 1;
  }
  function itemFrameCount(item, assets) {
    if (!item) return 1;
    const declared = Math.floor(Number(item.frames));
    const img = assets ? assets.gearImage(item.frontSrc) || assets.gearImage(item.src) || assets.gearImage(item.backSrc) : null;
    return resolveSheetFrames(img, declared > 0 ? declared : void 0);
  }
  function itemFrame(item, now, assets) {
    const frames = itemFrameCount(item, assets);
    if (frames <= 1) return 0;
    const fps = Number(item.fps) > 0 ? Number(item.fps) : DEFAULT_ITEM_FPS;
    const idx = Math.floor(now / 1e3 * fps) % frames;
    return idx < 0 ? idx + frames : idx;
  }
  function drawSheet(ctx, img, frames, frame, dy) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const fw = Math.min(WARDROBE_FRAME_SIZE, img.naturalWidth);
    const fh = Math.min(WARDROBE_FRAME_SIZE, img.naturalHeight);
    const n = resolveSheetFrames(img, frames, fw);
    const idx = ((Math.floor(Number(frame)) || 0) % n + n) % n;
    const sx = idx * fw;
    if (sx + fw > img.naturalWidth) return;
    ctx.drawImage(img, sx, 0, fw, fh, 0, dy, fw, fh);
  }
  function hasVisibleLayers(deer) {
    return WARDROBE_SLOTS.some((slot) => !!deer.gear[slot]) || !!EYE_EMOTES[deer.emotion];
  }
  function ensureLayerCanvas(deer, which) {
    const key = which + "Cv";
    if (!deer[key]) {
      const cv = document.createElement("canvas");
      cv.className = "layer-cv layer-" + which;
      cv.width = 48;
      cv.height = 48;
      if (which === "back") deer.el.insertBefore(cv, deer.spriteEl);
      else deer.el.appendChild(cv);
      deer[key] = cv;
      deer[which + "Ctx"] = cv.getContext("2d");
    }
    return deer[key];
  }
  function hideLayerCanvas(deer, which, W, H) {
    const cv = deer[which + "Cv"];
    if (!cv || cv.style.display === "none") return;
    deer[which + "Ctx"].clearRect(0, 0, cv.width || W, cv.height || H);
    cv.style.display = "none";
  }
  function drawLayers(deer, frame, now) {
    const assets = deer.assets;
    const W = deer.frameW;
    const H = deer.frameH;
    const items = {};
    WARDROBE_SLOTS.forEach((slot) => {
      items[slot] = deer.gear[slot] ? WARDROBE_ITEMS[deer.gear[slot]] : null;
    });
    if (!hasVisibleLayers(deer)) {
      hideLayerCanvas(deer, "back", W, H);
      hideLayerCanvas(deer, "front", W, H);
      return;
    }
    const needBack = !!(items.back && items.back.backSrc || items.neck && items.neck.backSrc);
    const canvases = [ensureLayerCanvas(deer, "front")];
    if (needBack) canvases.push(ensureLayerCanvas(deer, "back"));
    else hideLayerCanvas(deer, "back", W, H);
    canvases.forEach((cv) => {
      cv.style.display = "";
      if (cv.width !== W) cv.width = W;
      if (cv.height !== H) cv.height = H;
    });
    const back = needBack ? deer.backCtx : { imageSmoothingEnabled: false, clearRect() {
    }, drawImage() {
    } };
    const front = deer.frontCtx;
    back.imageSmoothingEnabled = false;
    front.imageSmoothingEnabled = false;
    back.clearRect(0, 0, W, H);
    front.clearRect(0, 0, W, H);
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
    if (items.back && items.back.backSrc) draw(back, items.back.backSrc, "back", layerOffset(deer, "back", frame));
    if (items.neck && items.neck.backSrc) draw(back, items.neck.backSrc, "neck", layerOffset(deer, "neck", frame));
    const emote = EYE_EMOTES[deer.emotion];
    if (emote) {
      const eyeY = layerOffset(deer, "eye", frame);
      drawSheet(front, assets.gearImage(EYEPATCH_DIR + lc(deer.data.rarity) + ".webp"), 1, 0, eyeY);
      const eyeFrame = Math.floor(now / 1e3 * emote.fps) % emote.frames;
      drawSheet(front, assets.gearImage(emote.src), emote.frames, eyeFrame, eyeY);
    }
    if (items.neck) {
      const neckSrc = items.neck.frontSrc || items.neck.src;
      const neckImg = assets.gearImage(neckSrc);
      if (neckImg) {
        const mask = assets.gearImage(HEAD_MASKS[deer.data.rarity] || HEAD_MASKS.Common);
        const m = layerScratch(W, H);
        m.ctx.imageSmoothingEnabled = false;
        m.ctx.globalCompositeOperation = "source-over";
        m.ctx.clearRect(0, 0, W, H);
        drawSheet(m.ctx, neckImg, slotFrames.neck, slotFrameIdx.neck, layerOffset(deer, "neck", frame));
        if (mask) {
          m.ctx.globalCompositeOperation = "destination-out";
          m.ctx.drawImage(mask, 0, layerOffset(deer, "head", frame));
          m.ctx.globalCompositeOperation = "source-over";
        }
        front.drawImage(m.cv, 0, 0);
      }
    }
    if (items.back) draw(front, items.back.frontSrc || items.back.src, "back", layerOffset(deer, "back", frame));
    if (items.head) draw(front, items.head.src, "head", layerOffset(deer, "head", frame));
    if (items.face) draw(front, items.face.src, "face", layerOffset(deer, "face", frame));
  }
  function layerStateKey(deer, frame, now) {
    let key = deer.anim + "|" + frame + "|" + deer.emotion + "|" + deer.frameW + "|";
    const emote = EYE_EMOTES[deer.emotion];
    if (emote) key += Math.floor(now / 1e3 * emote.fps) % emote.frames;
    WARDROBE_SLOTS.forEach((slot) => {
      const item = deer.gear[slot] && WARDROBE_ITEMS[deer.gear[slot]];
      key += "|" + (item ? deer.gear[slot] + ":" + itemFrame(item, now, deer.assets) : "-");
    });
    return key;
  }

  // streamelements/src/entities/reindeer.js
  var Reindeer = class {
    constructor(world, data, forceSide) {
      this.world = world;
      this.cfg = world.cfg;
      this.assets = world.assets;
      this.data = data;
      this.key = data.login;
      this.destroyed = false;
      this.timers = /* @__PURE__ */ new Set();
      const startLeft = forceSide === "right" ? false : forceSide === "left" ? true : Math.random() < 0.5;
      this.x = startLeft ? -100 : STAGE_W + 100;
      this.y = Math.min(GROUND_Y + Math.random() * 30, STAGE_H - FLOOR_PAD);
      this.baseY = this.y;
      this.state = "moving";
      this.targetX = this.randomTargetX();
      this.vx = 0;
      this.facing = 1;
      this.rotation = 0;
      this.vyJump = 0;
      this.isJumping = false;
      this.driftVx = 0;
      this.driftVy = 0;
      this.rotSpeed = 0;
      this.liftProgress = 0;
      this.pendingRun = null;
      this.idleTimer = null;
      this.zeroGravTimer = null;
      this.chaseTarget = null;
      this.noticeTimer = null;
      this.pauseTimer = null;
      this.zoomTimer = null;
      this.zoomTargetX = 0;
      this.speedMul = 1;
      this.sizeMul = 1;
      this.sizeTarget = 1;
      this.buffTimers = {};
      this.iconEl = null;
      this.iconTimer = null;
      this.iconIsSweat = false;
      this.iconSize = 0;
      this.iconStartedAt = 0;
      this.iconMs = 1;
      this.sweatReadyAt = 0;
      this.leaving = false;
      this.exiting = false;
      this.leaveTimer = null;
      this.emotion = "normal";
      this.dizzyT = 0;
      this.shakeAmp = DIZZY_SHAKE_AMP;
      this.shakeMs = DIZZY_SHAKE_MS;
      this.clockMs = 0;
      this.hitLog = [];
      this.frozen = false;
      this.frozenT = 0;
      this.freezeImmuneT = 0;
      this.flakeT = 0;
      this.dizzyStars = [];
      this.dizzyStarSize = 0;
      this.throwing = null;
      this.lockFrame = null;
      this.pose = { lean: 0, sq: 1, hop: 0 };
      this.leader = null;
      this.follower = null;
      this.followT = 0;
      this.followGap = FOLLOW_GAP_MIN;
      this.followMoving = false;
      const fast = data.rarity === "Mythic" || data.rarity === "Epic";
      this.walkSpeed = 1.5 + Math.random() + (fast ? 0.5 : 0);
      this.scaleBase = RARITY_SCALE[data.rarity] || 2;
      this.frameAcc = 0;
      this.lastFrame = -1;
      this.anim = null;
      this.sheet = null;
      this.frameW = 48;
      this.frameH = 48;
      this.trailTimer = 0;
      this.nameTagTime = 0;
      this.nameTagAlpha = 0;
      this.bubble = null;
      this.wishTimer = null;
      this.tempTimer = null;
      this.wish = null;
      this.wishHtml = null;
      this.bubbleShowsWish = false;
      this.bubbleType = "default";
      this.gear = { head: null, face: null, neck: null, back: null };
      this.layerKey = "";
      this.heartT = 0;
      this.heartFxT = 0;
      this.buildDom();
      this.setGear(this.world.equippedFor ? this.world.equippedFor(this.key) : null);
      this.setAnimation("idle");
      if (data.wish) this.addWish(data.wish, data.bubbleType, data.wishHtml);
      this.showNametag();
      this.render();
    }
    buildDom() {
      this.el = document.createElement("div");
      this.isMythic = this.data.rarity === "Mythic";
      this.el.className = "deer" + (this.isMythic ? " mythic" : "");
      this.backCv = null;
      this.frontCv = null;
      this.backCtx = null;
      this.frontCtx = null;
      this.spriteEl = document.createElement("div");
      this.spriteEl.className = "sprite";
      this.el.appendChild(this.spriteEl);
      this.tagEl = document.createElement("div");
      this.tagEl.className = "name-tag";
      this.tagEl.textContent = this.data.owner;
      this.world.layers.deer.appendChild(this.el);
      this.world.layers.tags.appendChild(this.tagEl);
    }
    randomTargetX() {
      return 50 + Math.random() * (STAGE_W - 100);
    }
    // -- timers (all cleared on destroy) --
    later(ms, fn) {
      const id = setTimeout(() => {
        this.timers.delete(id);
        if (!this.destroyed) fn();
      }, ms);
      this.timers.add(id);
      return id;
    }
    cancel(id) {
      if (id) {
        clearTimeout(id);
        this.timers.delete(id);
      }
      return null;
    }
    // -- animation --
    setAnimation(type) {
      if (this.anim === type) return;
      this.anim = type;
      this.sheet = this.assets.getSheet(this.data.rarity, type);
      this.lastFrame = -1;
      const s = this.spriteEl.style;
      if (this.sheet) {
        this.frameW = this.sheet.frameW;
        this.frameH = this.sheet.frameH;
        this.spriteEl.textContent = "";
        this.spriteEl.classList.remove("sprite-fallback");
        s.width = this.frameW + "px";
        s.height = this.frameH + "px";
        s.backgroundImage = cssUrl(this.sheet.url);
        s.backgroundSize = this.sheet.w + "px " + this.sheet.h + "px";
      } else {
        this.frameW = 48;
        this.frameH = 48;
        this.spriteEl.textContent = "\u{1F98C}";
        this.spriteEl.classList.add("sprite-fallback");
        s.width = "48px";
        s.height = "48px";
        s.backgroundImage = "none";
      }
      this.el.style.width = this.frameW + "px";
      this.el.style.height = this.frameH + "px";
    }
    // -- actions --
    jump() {
      if (this.isJumping || this.state === "zero_gravity" || this.state === "falling") return;
      this.isJumping = true;
      this.vyJump = JUMP_FORCE;
    }
    runAway(direction) {
      this.unlinkFollow();
      this.clearSnackBehavior();
      this.idleTimer = this.cancel(this.idleTimer);
      if (this.state === "zero_gravity" || this.state === "falling") {
        this.zeroGravTimer = this.cancel(this.zeroGravTimer);
        this.pendingRun = direction;
        if (this.state === "zero_gravity") this.returnToGround();
        return;
      }
      this.state = direction === "left" ? "running_left" : "running_right";
    }
    startIdle() {
      this.state = "idle";
      this.vx = 0;
      this.setAnimation("idle");
      this.idleTimer = this.cancel(this.idleTimer);
      this.idleTimer = this.later(3e3 + Math.random() * 4e3, () => {
        this.idleTimer = null;
        if (this.state !== "idle") return;
        this.targetX = this.randomTargetX();
        this.state = "moving";
      });
    }
    enableZeroGravity() {
      this.unlinkFollow();
      this.clearSnackBehavior();
      this.idleTimer = this.cancel(this.idleTimer);
      this.zeroGravTimer = this.cancel(this.zeroGravTimer);
      this.isJumping = false;
      this.vyJump = 0;
      this.pendingRun = null;
      this.state = "zero_gravity";
      this.liftProgress = 0;
      this.driftVx = (Math.random() - 0.5) * 3;
      this.driftVy = (Math.random() - 0.5) * 3;
      this.rotSpeed = Math.random() < 0.4 ? 0 : (Math.random() - 0.5) * 0.05;
      this.zeroGravTimer = this.later(this.cfg.zeroGravityMs, () => {
        this.zeroGravTimer = null;
        if (this.state === "zero_gravity") this.returnToGround();
      });
    }
    returnToGround() {
      this.state = "falling";
      this.liftProgress = 0;
      this.driftVx *= 0.5;
      this.driftVy = 0;
    }
    // -- snack feeding --
    currentScale() {
      return this.scaleBase * this.sizeMul;
    }
    displayH() {
      return this.frameH * this.currentScale();
    }
    // rendered height in stage px
    displayW() {
      return this.frameW * this.currentScale();
    }
    // -- wardrobe / layered rendering --
    // `equipped` = { head, face, neck, back } item ids (unknown / wrong-slot ids are ignored).
    setGear(equipped) {
      WARDROBE_SLOTS.forEach((slot) => {
        const wanted = equipped && equipped[slot];
        const item = wanted && WARDROBE_ITEMS[wanted];
        this.gear[slot] = item && item.slot === slot ? wanted : null;
      });
      this.layerKey = "";
    }
    headX() {
      return this.x + this.facing * ICON_HEAD_X * this.displayW();
    }
    // Drops any chase / pause / zoomies and returns to normal wandering. Buffs are kept.
    clearSnackBehavior() {
      this.noticeTimer = this.cancel(this.noticeTimer);
      this.pauseTimer = this.cancel(this.pauseTimer);
      this.zoomTimer = this.cancel(this.zoomTimer);
      this.chaseTarget = null;
      this.removeStatusIcon();
      if (SNACK_STATES.has(this.state)) {
        this.state = "moving";
        this.targetX = this.randomTargetX();
      }
    }
    // Polled by the snack manager: after a short random delay, run to the nearest available snack.
    noticeSnack() {
      if (this.destroyed || this.leaving || this.noticeTimer) return;
      if (this.state !== "moving" && this.state !== "idle") return;
      if (!this.world.snacks.nearest(this.x)) return;
      const delay = SNACK_NOTICE_MIN_MS + Math.random() * (SNACK_NOTICE_MAX_MS - SNACK_NOTICE_MIN_MS);
      this.noticeTimer = this.later(delay, () => {
        this.noticeTimer = null;
        if (this.leaving || this.state !== "moving" && this.state !== "idle") return;
        const snack = this.world.snacks.nearest(this.x);
        if (snack) this.startChase(snack);
      });
    }
    startChase(snack) {
      this.idleTimer = this.cancel(this.idleTimer);
      this.chaseTarget = snack;
      this.state = "chasing";
    }
    // True when this deer may show a sweat drop now: off cooldown, no other icon, screen not crowded.
    canShowSweat() {
      return Date.now() >= this.sweatReadyAt && !this.iconEl && this.world.sweatCount < SWEAT_MAX_ON_SCREEN;
    }
    // Another deer ate the snack this one was running to. `wantIcon` is false for losers beyond the
    // per-snack cap; they (and deer that fail the cooldown / clutter checks) just go back to normal quietly.
    missedOut(wantIcon) {
      if (this.destroyed || this.state !== "chasing") return;
      this.chaseTarget = null;
      this.vx = 0;
      if (!wantIcon || !this.canShowSweat()) {
        this.startIdle();
        return;
      }
      this.sweatReadyAt = Date.now() + SWEAT_COOLDOWN_MS;
      this.state = "snack_pause";
      this.setAnimation("idle");
      this.setStatusIcon("\u{1F4A7}", SNACK_MISSED_MS, this.cfg.icons.droplet);
      this.pauseTimer = this.cancel(this.pauseTimer);
      this.pauseTimer = this.later(SNACK_MISSED_MS, () => {
        this.pauseTimer = null;
        if (this.state === "snack_pause") this.startIdle();
      });
    }
    // This deer won the snack: react according to the snack tier.
    eatSnack(tier) {
      this.noticeTimer = this.cancel(this.noticeTimer);
      this.chaseTarget = null;
      this.removeStatusIcon();
      const fx = this.world.reactions;
      const H = this.displayH();
      const headX = this.headX();
      const headY = this.y - H * ICON_TOP_Y;
      if (tier.id === "troll") {
        this.setStatusIcon("!", 900, this.cfg.icons.exclamation);
        this.jump();
        this.startZoomies();
        return;
      }
      this.startIdle();
      this.jump();
      if (tier.id === "common") {
        fx.burst(headX, headY, "\u2661", 1 + Math.floor(Math.random() * 2), "heart", this.cfg.icons.heart, H * ICON_HEART_SIZE, H / 96);
      } else if (tier.id === "uncommon") {
        fx.burst(headX, headY, "\u2661", 6, "heart", this.cfg.icons.heart, H * ICON_HEART_SIZE, H / 96);
        this.applyBuff("rush");
      } else if (tier.id === "rare") {
        fx.burst(headX, headY, "\u2728", 7, "sparkle", "", H * ICON_HEART_SIZE, H / 96);
        this.applyBuff("giant");
      }
    }
    // Buffs are assigned (not multiplied) and their timer is reset on every re-eat, so they never stack.
    applyBuff(kind) {
      this.buffTimers[kind] = this.cancel(this.buffTimers[kind]);
      const spec = kind === "giant" ? BUFF_GIANT : BUFF_RUSH;
      if (kind === "giant") this.sizeTarget = BUFF_GIANT.scale;
      else this.speedMul = BUFF_RUSH.speedMul;
      this.el.classList.add(kind);
      this.buffTimers[kind] = this.later(spec.ms, () => {
        this.buffTimers[kind] = null;
        if (kind === "giant") this.sizeTarget = 1;
        else this.speedMul = 1;
        this.el.classList.remove(kind);
      });
    }
    startZoomies() {
      this.idleTimer = this.cancel(this.idleTimer);
      this.zoomTimer = this.cancel(this.zoomTimer);
      this.state = "zoomies";
      this.pickZoomTarget();
      this.zoomTimer = this.later(ZOOMIES_MS, () => {
        this.zoomTimer = null;
        if (this.state === "zoomies") this.startIdle();
      });
    }
    // Darts to the opposite side of the current spot, clamped to the stage.
    pickZoomTarget() {
      const dir = this.x > STAGE_W / 2 ? -1 : 1;
      const dist = 120 + Math.random() * 160;
      this.zoomTargetX = Math.max(50, Math.min(STAGE_W - 50, this.x + dir * dist));
    }
    // One floating icon above the head ('!' or a sweat drop) that follows the deer.
    setStatusIcon(glyph, ms, iconUrl) {
      this.removeStatusIcon();
      const el = document.createElement("div");
      el.className = "status-icon" + (glyph === "!" ? " bang" : "");
      fillReactionIcon(el, glyph, iconUrl);
      this.world.layers.icons.appendChild(el);
      this.iconEl = el;
      this.iconIsSweat = glyph === "\u{1F4A7}";
      this.iconSize = 0;
      this.iconStartedAt = Date.now();
      this.iconMs = ms;
      if (this.iconIsSweat) this.world.sweatCount++;
      this.positionStatusIcon();
      this.iconTimer = this.later(ms, () => {
        this.iconTimer = null;
        this.removeStatusIcon();
      });
    }
    removeStatusIcon() {
      this.iconTimer = this.cancel(this.iconTimer);
      if (this.iconEl && this.iconEl.parentNode) this.iconEl.parentNode.removeChild(this.iconEl);
      if (this.iconIsSweat) this.world.sweatCount = Math.max(0, this.world.sweatCount - 1);
      this.iconIsSweat = false;
      this.iconEl = null;
    }
    // Runs every frame, so the icon tracks the head and rescales smoothly with Giant Mode.
    // Sweat drop: manga style on the back temple, dripping down ~8px while fading. "!": above the head.
    positionStatusIcon() {
      const el = this.iconEl;
      if (!el) return;
      const H = this.displayH();
      const size = Math.max(12, Math.round(H * (this.iconIsSweat ? ICON_SWEAT_SIZE : ICON_BANG_SIZE)));
      if (size !== this.iconSize) {
        this.iconSize = size;
        el.style.setProperty("--icon-size", size + "px");
        el.style.fontSize = size + "px";
      }
      if (this.iconIsSweat) {
        const p = Math.min(1, (Date.now() - this.iconStartedAt) / Math.max(1, this.iconMs));
        const x = this.x + this.facing * ICON_SWEAT_X * this.displayW();
        const y = this.y - H * ICON_SWEAT_Y + SWEAT_DRIP_PX * p * p;
        el.style.opacity = (p < 0.4 ? 1 : Math.max(0, 1 - (p - 0.4) / 0.6)).toFixed(2);
        el.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px) translate(-50%,-50%)";
      } else {
        const y = this.y - H * ICON_TOP_Y;
        el.style.transform = "translate(" + this.headX().toFixed(1) + "px," + y.toFixed(1) + "px) translate(-50%,-100%)";
      }
    }
    // -- reindeer train --
    // Joins `leader`'s chain (the caller has already validated loops and picked the chain's tail).
    followLeader(leader) {
      this.unlinkLeader();
      this.leader = leader;
      leader.follower = this;
      this.followT = 0;
      this.followGap = FOLLOW_GAP_MIN + Math.random() * FOLLOW_GAP_RANGE;
      this.followMoving = false;
      this.clearSnackBehavior();
      this.idleTimer = this.cancel(this.idleTimer);
      this.state = "following";
      this.showNametag();
    }
    // Back to normal wandering when a follower loses its leader.
    releaseFollow() {
      if (this.state === "following") {
        this.vx = 0;
        this.state = "moving";
        this.targetX = this.randomTargetX();
      }
    }
    unlinkLeader() {
      const l = this.leader;
      this.leader = null;
      if (l && l.follower === this) l.follower = null;
      this.releaseFollow();
    }
    unlinkFollower() {
      const f = this.follower;
      this.follower = null;
      if (f && f.leader === this) {
        f.leader = null;
        f.releaseFollow();
      }
    }
    unlinkFollow() {
      this.unlinkLeader();
      this.unlinkFollower();
    }
    // Walks to ~50-65 px behind the leader (its trailing side), then idles facing the leader's direction.
    stepFollowing(delta) {
      const L = this.leader;
      if (!L || L.destroyed) {
        this.unlinkLeader();
        return;
      }
      this.followT += delta * 16.667;
      if (this.followT >= this.cfg.followMs) {
        this.unlinkLeader();
        return;
      }
      const goal = Math.max(40, Math.min(STAGE_W - 40, L.x - L.facing * this.followGap));
      const dx = goal - this.x;
      const dist = Math.abs(dx);
      if (this.followMoving ? dist > 4 : dist > 12) {
        this.followMoving = true;
        const speed = this.walkSpeed * this.speedMul * (dist > 120 ? 1.6 : 1);
        this.vx = Math.sign(dx) * Math.min(speed, dist);
        this.x += this.vx * delta;
        this.setAnimation("walk");
      } else {
        this.followMoving = false;
        this.vx = 0;
        this.facing = L.facing;
        this.setAnimation("idle");
      }
    }
    // -- emotion / snowball hit --
    // 'normal' | 'dizzy' | 'heart'. 'dizzy' and 'heart' also switch on the eye layer (eyepatch + eye emote).
    setEmotion(emotion) {
      this.emotion = emotion;
      this.el.dataset.emotion = emotion;
    }
    // Heart emote (eye hearts + floating hearts + happy squash / bounce). A snowball hit overrides it.
    startHeart() {
      if (this.destroyed || this.emotion === "dizzy") return;
      this.heartT = 0;
      this.heartFxT = 0;
      this.setEmotion("heart");
      this.showNametag();
    }
    endHeart() {
      if (this.emotion === "heart") this.setEmotion("normal");
    }
    stepHeart(delta) {
      const ms = delta * 16.667;
      this.heartT += ms;
      this.nameTagTime = Math.max(this.nameTagTime, 200);
      this.heartFxT -= ms;
      if (this.heartFxT <= 0) {
        this.heartFxT = HEART_FX_GAP_MS;
        const H = this.displayH();
        this.world.reactions.burst(this.headX(), this.y - H * ICON_TOP_Y, "\u2661", 1, "heart", this.cfg.icons.heart, H * ICON_HEART_SIZE, H / 96);
      }
      if (this.heartT >= HEART_MS) this.endHeart();
    }
    // Snowball impact: dizzy for DIZZY_MS (walking pauses, brief shake, stars orbit the head). A second hit restarts it.
    // crit: stronger / longer shake + CRIT! text, counts as 2 hits toward the freeze counter.
    hit(crit = false) {
      if (this.destroyed) return;
      this.dizzyT = 0;
      this.shakeAmp = crit ? CRIT_SHAKE_AMP : DIZZY_SHAKE_AMP;
      this.shakeMs = crit ? CRIT_SHAKE_MS : DIZZY_SHAKE_MS;
      if (crit) this.floatText("CRIT!", "crit");
      this.showNametag();
      this.unlinkFollow();
      if (this.emotion !== "dizzy") {
        this.setEmotion("dizzy");
        this.tagEl.classList.add("hl-hit");
        const layer = this.world.layers.emotes;
        for (let i = 0; i < 3 && layer; i++) {
          const el = document.createElement("div");
          el.className = "dizzy-star";
          layer.appendChild(el);
          this.dizzyStars.push(el);
        }
      }
      this.world.snow.specks(this.headX(), this.y - this.displayH() * ICON_TOP_Y * 0.9);
      this.registerHit(crit ? 2 : 1);
    }
    // Floating combat text above the head (DOM in the emotes layer; the CSS animation rises + fades it).
    floatText(text, cls) {
      const layer = this.world.layers.emotes;
      if (!layer || this.destroyed) return;
      const el = document.createElement("div");
      el.className = "fx-float";
      el.style.transform = "translate(" + this.headX().toFixed(1) + "px," + (this.y - this.displayH() * ICON_TOP_Y - 8).toFixed(1) + "px) translate(-50%,-100%)";
      const span = document.createElement("span");
      span.className = "fx-float-text " + cls;
      span.textContent = text;
      el.appendChild(span);
      this.world.addEmoteFx(el, 1200);
    }
    // Dodge: the ball is about to land. Jump (existing animation), show MISS!; no dizzy, no shake, no freeze count.
    dodge() {
      if (this.destroyed) return;
      this.jump();
      this.showNametag();
      this.floatText("MISS!", "miss");
    }
    // Rolling 15 s hit counter. Hits are ignored while frozen or immune.
    registerHit(weight) {
      if (this.frozen || this.freezeImmuneT > 0) return;
      this.hitLog.push({ t: this.clockMs, w: weight });
      this.hitLog = this.hitLog.filter((h) => this.clockMs - h.t <= FREEZE_WINDOW_MS);
      if (this.hitLog.reduce((sum, h) => sum + h.w, 0) >= FREEZE_HITS) this.freeze();
    }
    freeze() {
      if (this.destroyed || this.frozen) return;
      this.frozen = true;
      this.frozenT = 0;
      this.flakeT = 0;
      this.hitLog = [];
      this.vx = 0;
      this.el.classList.add("frozen");
      this.showNametag();
      this.unlinkFollow();
      this.world.snow.burst(this.headX(), this.y - this.displayH() * 0.5);
    }
    thaw() {
      if (!this.frozen) return;
      this.frozen = false;
      this.frozenT = 0;
      this.hitLog = [];
      this.freezeImmuneT = FREEZE_IMMUNE_MS;
      this.el.classList.remove("frozen");
      this.world.snow.burst(this.headX(), this.y - this.displayH() * 0.5);
    }
    // Floating snowflake: static spawn point around the body, the CSS animation drifts it up and fades it.
    spawnFlake() {
      const layer = this.world.layers.emotes;
      if (!layer) return;
      const H = this.displayH();
      const W = this.displayW();
      const el = document.createElement("div");
      el.className = "fx-flake";
      el.style.transform = "translate(" + (this.x + (Math.random() - 0.5) * W * 0.9).toFixed(1) + "px," + (this.y - H * (0.15 + Math.random() * 0.7)).toFixed(1) + "px)";
      const span = document.createElement("span");
      span.textContent = "\u2744\uFE0F";
      span.style.fontSize = Math.max(10, Math.round(H * (0.12 + Math.random() * 0.08))) + "px";
      el.appendChild(span);
      this.world.addEmoteFx(el, 1500);
    }
    endDizzy() {
      this.setEmotion("normal");
      this.tagEl.classList.remove("hl-hit");
      this.removeDizzyStars();
    }
    removeDizzyStars() {
      this.dizzyStars.forEach((el) => {
        if (el.parentNode) el.parentNode.removeChild(el);
      });
      this.dizzyStars = [];
      this.dizzyStarSize = 0;
    }
    // -- thrower animation (~0.45 s): wind-up (hold idle frame 3, lean back, squash) then release (lean forward, hop) --
    // `fire` launches the ball (and shows the toast); it runs exactly once, at the start of the release.
    beginThrow(target, fire) {
      if (this.destroyed || this.throwing) {
        fire();
        return;
      }
      const dx = target.x - this.x;
      const self = target === this;
      if (!self && Math.abs(dx) > 1) this.facing = Math.sign(dx);
      this.clearSnackBehavior();
      this.idleTimer = this.cancel(this.idleTimer);
      this.showNametag();
      this.tagEl.classList.add("hl-throw");
      const held = document.createElement("div");
      held.className = "snowball";
      this.world.layers.snow.appendChild(held);
      this.throwing = { target, dir: self ? this.facing : this.facing || 1, t: 0, fired: false, fire, held };
      this.positionHeld();
    }
    // Where a ball is held / launched from: raised just behind the head (above it for a self-toss).
    holdPos() {
      const H = this.displayH();
      const back = this.throwing && this.throwing.target === this ? 0 : 0.1;
      return { x: this.x + this.facing * (ICON_HEAD_X - back) * this.displayW(), y: this.y - H * 0.95 };
    }
    positionHeld() {
      const th = this.throwing;
      if (!th || !th.held) return;
      const pos = this.holdPos();
      th.held.style.transform = "translate3d(" + pos.x.toFixed(1) + "px," + (pos.y - this.pose.hop).toFixed(1) + "px,0)";
    }
    removeHeld() {
      const th = this.throwing;
      if (th && th.held && th.held.parentNode) th.held.parentNode.removeChild(th.held);
      if (th) th.held = null;
    }
    endThrow() {
      this.removeHeld();
      this.throwing = null;
      this.tagEl.classList.remove("hl-throw");
      this.pose.lean = 0;
      this.pose.sq = 1;
      this.pose.hop = 0;
    }
    stepThrow(delta) {
      const th = this.throwing;
      th.t += delta * 16.667;
      const ease = (p) => p * p * (3 - 2 * p);
      const out = (p) => 1 - (1 - p) * (1 - p);
      let lean;
      let sq;
      let hop = 0;
      if (th.t < THROW_WINDUP_MS) {
        const e = ease(th.t / THROW_WINDUP_MS);
        lean = -10 * e;
        sq = 1 - 0.08 * e;
      } else {
        if (!th.fired) {
          th.fired = true;
          this.removeHeld();
          th.fire();
        }
        const p = Math.min(1, (th.t - THROW_WINDUP_MS) / THROW_RELEASE_MS);
        lean = p < 0.4 ? -10 + 22 * out(p / 0.4) : 12 * (1 - ease((p - 0.4) / 0.6));
        sq = 0.92 + 0.08 * out(Math.min(1, p * 2));
        hop = 3.5 * Math.sin(Math.PI * p);
        if (p >= 1) {
          this.endThrow();
          return;
        }
      }
      this.pose.lean = lean * th.dir * Math.PI / 180;
      this.pose.sq = sq;
      this.pose.hop = hop;
    }
    // Three pixel stars orbiting above the head (elliptical orbit; the "back" half is dimmer and smaller).
    positionDizzyStars() {
      if (!this.dizzyStars.length) return;
      const H = this.displayH();
      const size = Math.max(10, Math.round(H * 0.16));
      const hx = this.headX();
      const hy = this.y - H * ICON_TOP_Y - H * 0.02;
      const r = H * 0.24;
      this.dizzyStars.forEach((el, i) => {
        if (size !== this.dizzyStarSize) {
          el.style.width = size + "px";
          el.style.height = size + "px";
        }
        const a = this.dizzyT * 8e-3 + i * (Math.PI * 2 / 3);
        const depth = Math.sin(a);
        el.style.opacity = depth < 0 ? "0.6" : "1";
        el.style.transform = "translate(" + (hx + Math.cos(a) * r).toFixed(1) + "px," + (hy + depth * r * 0.35).toFixed(1) + "px) translate(-50%,-50%) scale(" + (0.85 + depth * 0.2).toFixed(2) + ")";
      });
      this.dizzyStarSize = size;
    }
    // -- per-frame physics --
    update(delta) {
      if (this.destroyed) return;
      this.clockMs += delta * 16.667;
      if (this.freezeImmuneT > 0) this.freezeImmuneT = Math.max(0, this.freezeImmuneT - delta * 16.667);
      if (this.frozen) {
        this.frozenT += delta * 16.667;
        this.flakeT -= delta * 16.667;
        if (this.flakeT <= 0) {
          this.flakeT = FREEZE_FLAKE_GAP_MS;
          this.spawnFlake();
        }
        this.nameTagTime = Math.max(this.nameTagTime, 200);
        if (this.frozenT >= FREEZE_MS) this.thaw();
      }
      if (this.emotion === "dizzy") {
        this.dizzyT += delta * 16.667;
        if (this.dizzyT >= DIZZY_MS) this.endDizzy();
      }
      if (this.emotion === "heart") this.stepHeart(delta);
      if (this.throwing) this.stepThrow(delta);
      const dizzyPause = (this.emotion === "dizzy" || this.frozen || !!this.throwing) && this.state !== "running_left" && this.state !== "running_right";
      const winding = this.throwing && !this.throwing.fired;
      this.lockFrame = dizzyPause && (this.emotion === "dizzy" || this.frozen || winding) ? IDLE_LOCK_FRAME : null;
      if (this.emotion === "dizzy" || this.throwing) this.nameTagTime = Math.max(this.nameTagTime, 200);
      if (this.state === "zero_gravity") this.stepFloating(delta);
      else if (this.state === "falling") this.stepFalling(delta);
      else if (dizzyPause) {
        this.vx = 0;
        this.setAnimation("idle");
        this.rotation = 0;
      } else this.stepWalking(delta);
      if (this.isJumping) {
        this.vyJump += GRAVITY * delta;
        this.y += this.vyJump * delta;
        if (this.y >= this.baseY) {
          this.y = this.baseY;
          this.isJumping = false;
          this.vyJump = 0;
          this.setAnimation(this.state === "idle" ? "idle" : "walk");
        }
      }
      if (this.vx !== 0 && this.state !== "idle") this.facing = Math.sign(this.vx);
      this.frameAcc += ANIM_SPEED * delta;
      if (this.frameAcc > 1e5) this.frameAcc = 0;
      if (this.sizeMul !== this.sizeTarget) {
        this.sizeMul += (this.sizeTarget - this.sizeMul) * Math.min(1, 0.12 * delta);
        if (Math.abs(this.sizeTarget - this.sizeMul) < 3e-3) this.sizeMul = this.sizeTarget;
        this.sizeMul = Math.min(this.sizeMul, BUFF_GIANT.scale);
      }
      if (this.isMythic) this.stepTrail(delta);
      this.updateNameTag(delta);
      this.syncBubble();
      this.render();
    }
    // Star trail: only while actually walking/running on the ground (walk sheet), never while idle,
    // floating or falling. Emission is throttled to one particle every ~100-140 ms.
    stepTrail(delta) {
      const walking = (this.state === "moving" || this.state === "running_left" || this.state === "running_right") && this.vx !== 0;
      if (!walking) {
        this.trailTimer = 0;
        return;
      }
      this.trailTimer -= delta * 16.667;
      if (this.trailTimer > 0) return;
      this.trailTimer = 100 + Math.random() * 40;
      const size = this.currentScale();
      const behind = this.frameW * size * 0.3;
      const x = this.x - this.facing * behind + (Math.random() - 0.5) * 10;
      const y = this.y - this.frameH * size * 0.3 + (Math.random() - 0.5) * 14;
      this.world.effects.star(x, y, this.facing);
    }
    stepWalking(delta) {
      if (this.state === "moving") {
        const dx = this.targetX - this.x;
        if (Math.abs(dx) < 5) {
          this.x = this.targetX;
          this.startIdle();
        } else {
          this.vx = Math.sign(dx) * this.walkSpeed * this.speedMul;
          this.x += this.vx * delta;
          this.setAnimation("walk");
        }
      } else if (this.state === "following") {
        this.stepFollowing(delta);
      } else if (this.state === "chasing") {
        this.stepChasing(delta);
      } else if (this.state === "snack_pause") {
        this.vx = 0;
        this.setAnimation("idle");
      } else if (this.state === "zoomies") {
        const dx = this.zoomTargetX - this.x;
        if (Math.abs(dx) < ZOOMIES_SPEED) this.pickZoomTarget();
        else {
          this.vx = Math.sign(dx) * ZOOMIES_SPEED;
          this.x += this.vx * delta;
        }
        this.setAnimation("walk");
      } else if (this.state === "running_left" || this.state === "running_right") {
        this.vx = this.state === "running_left" ? -5 : 5;
        this.x += this.vx * delta;
        this.setAnimation("walk");
        if (this.x < -300 || this.x > STAGE_W + 300) {
          this.state = "moving";
          this.targetX = this.randomTargetX();
        }
      }
      this.rotation = 0;
    }
    // Run toward the chosen snack at the shared fair speed (Sugar Rush may boost it); the first deer
    // within reach of a LANDED snack eats it. A vanished target (faded / eaten) means: pick the next one.
    stepChasing(delta) {
      const snack = this.chaseTarget;
      if (this.leaving || !snack || snack.gone) {
        const next = this.leaving ? null : this.world.snacks.nearest(this.x);
        if (next) this.chaseTarget = next;
        else {
          this.chaseTarget = null;
          this.startIdle();
        }
        return;
      }
      const dx = snack.x - this.x;
      if (Math.abs(dx) <= SNACK_EAT_RADIUS) {
        this.vx = 0;
        if (snack.landed) this.world.snacks.eat(snack, this);
        else this.setAnimation("idle");
      } else {
        this.vx = Math.sign(dx) * SNACK_CHASE_SPEED * this.speedMul;
        this.x += this.vx * delta;
        this.setAnimation("walk");
      }
    }
    stepFloating(delta) {
      if (this.liftProgress < 1) {
        this.liftProgress += 0.02 * delta;
        this.y -= 2 * delta;
      }
      this.x += this.driftVx * delta;
      this.y += this.driftVy * delta;
      this.rotation += this.rotSpeed * delta;
      const pad = 50;
      if (this.x < pad) {
        this.x = pad;
        this.driftVx = Math.abs(this.driftVx);
      } else if (this.x > STAGE_W - pad) {
        this.x = STAGE_W - pad;
        this.driftVx = -Math.abs(this.driftVx);
      }
      if (this.y < pad) {
        this.y = pad;
        this.driftVy = Math.abs(this.driftVy);
      } else if (this.y > STAGE_H - pad) {
        this.y = STAGE_H - pad;
        this.driftVy = -Math.abs(this.driftVy);
      }
      this.setAnimation("idle");
      this.vx = 0;
    }
    stepFalling(delta) {
      this.driftVy += GRAVITY * delta;
      this.x += this.driftVx * delta;
      this.y += this.driftVy * delta;
      this.rotation *= 0.9;
      this.setAnimation("idle");
      if (this.y >= this.baseY) {
        this.y = this.baseY;
        this.rotation = 0;
        this.driftVy = 0;
        this.driftVx = 0;
        if (this.pendingRun) {
          const dir = this.pendingRun;
          this.pendingRun = null;
          this.state = dir === "left" ? "running_left" : "running_right";
        } else {
          this.state = "moving";
          this.targetX = this.randomTargetX();
        }
      }
    }
    // -- rendering --
    render() {
      const frames = this.sheet ? this.sheet.frames : 1;
      let f = 0;
      if (this.sheet) {
        const locked = this.lockFrame !== null && this.anim === "idle";
        f = locked ? Math.min(this.lockFrame, frames - 1) : Math.floor(this.frameAcc) % frames;
        if (f !== this.lastFrame) {
          this.lastFrame = f;
          this.spriteEl.style.backgroundPosition = -f * this.frameW + "px 0";
        }
      }
      const now = performance.now();
      const layerKey = layerStateKey(this, f, now);
      if (layerKey !== this.layerKey) {
        this.layerKey = layerKey;
        drawLayers(this, f, now);
      }
      const s = this.currentScale();
      this.positionStatusIcon();
      this.positionDizzyStars();
      this.positionHeld();
      const shakeX = this.emotion === "dizzy" && this.dizzyT < this.shakeMs ? Math.sin(this.dizzyT * 0.09) * this.shakeAmp * (1 - this.dizzyT / this.shakeMs) : 0;
      const happy = this.emotion === "heart";
      const sq = this.pose.sq * (happy ? HEART_SQUASH_Y : 1);
      const hop = this.pose.hop + (happy ? Math.abs(Math.sin(this.heartT * 8e-3)) * 3 : 0);
      this.el.style.transform = "translate3d(" + (this.x + shakeX - this.frameW / 2).toFixed(1) + "px," + (this.y - hop - this.frameH).toFixed(1) + "px,0) rotate(" + (this.rotation + this.pose.lean).toFixed(3) + "rad) scale(" + this.facing * s + "," + (s * sq).toFixed(3) + ")";
      this.el.style.zIndex = String(Math.round(this.y));
      if (this.nameTagAlpha > 0) {
        this.tagEl.style.visibility = "visible";
        this.tagEl.classList.add("visible");
        this.tagEl.style.opacity = this.nameTagAlpha.toFixed(2);
        this.tagEl.style.transform = "translate(" + this.x.toFixed(1) + "px," + (this.y + 10).toFixed(1) + "px) translate(-50%,-50%)";
      } else {
        this.tagEl.style.visibility = "hidden";
        this.tagEl.classList.remove("visible");
      }
    }
    // -- name tag --
    showNametag() {
      this.nameTagAlpha = 1;
      this.nameTagTime = this.cfg.nameTagMs;
    }
    updateNameTag(delta) {
      if (this.nameTagAlpha <= 0) return;
      if (this.nameTagTime > 0) {
        this.nameTagTime -= delta * 16.66;
      } else {
        this.nameTagAlpha = Math.max(0, this.nameTagAlpha - 0.02 * delta);
      }
    }
    // -- speech bubble: one bubble, one timer pair, wish is the "resting" message --
    syncBubble() {
      if (this.bubble && !this.bubble.destroyed) this.bubble.setPosition(this.x, this.y);
    }
    clearBubbleTimers() {
      this.wishTimer = this.cancel(this.wishTimer);
      this.tempTimer = this.cancel(this.tempTimer);
    }
    showBubble(text, type, html) {
      if (this.bubble) this.bubble.destroy();
      this.bubble = new ChatBubble(this.world.layers.bubbles, this.assets, text, type, html);
      this.syncBubble();
      this.bubble.show();
    }
    fadeBubble() {
      this.bubbleShowsWish = false;
      this.clearBubbleTimers();
      if (this.bubble) this.bubble.hide();
    }
    presentWish() {
      this.clearBubbleTimers();
      this.showBubble(this.wish, this.bubbleType, this.wishHtml);
      this.bubbleShowsWish = true;
      this.wishTimer = this.later(this.cfg.wishMs, () => {
        this.wishTimer = null;
        this.fadeBubble();
      });
    }
    addWish(text, type = "default", html = null) {
      this.wish = text || null;
      this.wishHtml = this.wish ? html || null : null;
      this.bubbleType = type || "default";
      if (this.wish) this.presentWish();
      else this.fadeBubble();
    }
    restoreWish() {
      if (this.wish) this.presentWish();
      else this.fadeBubble();
    }
    sayTemporary(text, type = "cloud", duration = this.cfg.tempMs) {
      this.clearBubbleTimers();
      this.showBubble(text, type);
      this.bubbleShowsWish = false;
      this.tempTimer = this.later(duration, () => {
        this.tempTimer = null;
        this.restoreWish();
      });
    }
    // Emote data arrived after the wish was shown: swap the content without touching any timer.
    upgradeWishHtml(html) {
      this.wishHtml = html || null;
      if (this.bubbleShowsWish && this.bubble) this.bubble.setContent(this.wish, this.wishHtml);
    }
    deleteWish() {
      this.wish = null;
      this.wishHtml = null;
      this.bubbleType = "default";
      this.fadeBubble();
    }
    // -- leaving the stage because the viewer went inactive --
    leave(direction) {
      if (this.leaving) return;
      this.leaving = true;
      this.unlinkFollow();
      this.clearSnackBehavior();
      this.leaveTimer = this.later(2500, () => {
        this.exiting = true;
        this.runAway(direction);
        this.leaveTimer = this.later(EXIT_ANIM_MS, () => this.world.remove(this.key, this));
      });
    }
    cancelLeaving() {
      if (!this.leaving || this.exiting) return;
      this.leaveTimer = this.cancel(this.leaveTimer);
      this.leaving = false;
    }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.timers.forEach((id) => clearTimeout(id));
      this.timers.clear();
      this.chaseTarget = null;
      this.buffTimers = {};
      this.removeStatusIcon();
      this.removeDizzyStars();
      this.unlinkFollow();
      if (this.throwing) {
        const th = this.throwing;
        this.removeHeld();
        this.throwing = null;
        if (!th.fired) th.fire();
      }
      if (this.bubble) this.bubble.destroy();
      if (this.el.parentNode) this.el.parentNode.removeChild(this.el);
      if (this.tagEl.parentNode) this.tagEl.parentNode.removeChild(this.tagEl);
    }
  };

  // streamelements/src/systems/effects.js
  var Effects = class {
    constructor(layer) {
      this.layer = layer;
      this.live = /* @__PURE__ */ new Set();
    }
    star(x, y, facing) {
      if (!this.layer || this.live.size >= MAX_PARTICLES || typeof Element.prototype.animate !== "function") return;
      const el = document.createElement("span");
      el.className = "star-particle";
      el.textContent = pick(STAR_GLYPHS);
      el.style.color = pick(STAR_COLORS);
      el.style.fontSize = (14 + Math.random() * 8).toFixed(0) + "px";
      this.layer.appendChild(el);
      const duration = 600 + Math.random() * 450;
      const driftX = -facing * (10 + Math.random() * 22);
      const riseY = -(22 + Math.random() * 28);
      const rot0 = (Math.random() - 0.5) * 40;
      const rot1 = rot0 + (Math.random() - 0.5) * 120;
      const s0 = 0.55 + Math.random() * 0.25;
      const s1 = 0.85 + Math.random() * 0.4;
      const at = (dx, dy, rot, scale) => "translate(" + (x + dx).toFixed(1) + "px," + (y + dy).toFixed(1) + "px) translate(-50%,-50%) rotate(" + rot.toFixed(0) + "deg) scale(" + scale.toFixed(2) + ")";
      const anim = el.animate([
        { opacity: 0, transform: at(0, 0, rot0, s0) },
        { opacity: 1, transform: at(driftX * 0.25, riseY * 0.25, rot0 + (rot1 - rot0) * 0.25, s1), offset: 0.18 },
        { opacity: 0, transform: at(driftX, riseY, rot1, s0 * 0.8) }
      ], { duration, easing: "ease-out", fill: "forwards" });
      const entry = { el, anim, timeout: null };
      const remove = () => {
        clearTimeout(entry.timeout);
        try {
          anim.cancel();
        } catch (err) {
        }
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
        try {
          entry.anim.cancel();
        } catch (err) {
        }
        if (entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
      });
      this.live.clear();
    }
  };
  var ReactionFx = class {
    constructor(layer) {
      this.layer = layer;
      this.live = /* @__PURE__ */ new Set();
    }
    // `size` = icon height in px and `unit` = deer height / 96 (scales spread and rise with the deer).
    burst(x, y, glyph, count, kind, iconUrl, size, unit) {
      for (let i = 0; i < count; i++) this.float(x, y, glyph, kind, i * 70, iconUrl, size, unit);
    }
    float(x, y, glyph, kind, delay, iconUrl, size, unit) {
      if (!this.layer || this.live.size >= MAX_REACTION_FX || typeof Element.prototype.animate !== "function") return;
      const el = document.createElement("span");
      el.className = "reaction-fx " + kind;
      fillReactionIcon(el, glyph, iconUrl);
      el.style.opacity = "0";
      const u = unit > 0 ? unit : 1;
      if (size > 0) {
        el.style.setProperty("--icon-size", Math.max(12, Math.round(size)) + "px");
        el.style.fontSize = Math.max(12, Math.round(size)) + "px";
      }
      this.layer.appendChild(el);
      const duration = 900 + Math.random() * 400;
      const sx = x + (Math.random() - 0.5) * 50 * u;
      const dx = (Math.random() - 0.5) * 40 * u;
      const rise = (45 + Math.random() * 35) * u;
      const at = (px, py, scale) => "translate(" + px.toFixed(1) + "px," + py.toFixed(1) + "px) translate(-50%,-100%) scale(" + scale.toFixed(2) + ")";
      const anim = el.animate([
        { opacity: 0, transform: at(sx, y, 0.5) },
        { opacity: 1, transform: at(sx + dx * 0.3, y - rise * 0.3, 1), offset: 0.2 },
        { opacity: 0, transform: at(sx + dx, y - rise, 0.9) }
      ], { duration, delay, easing: "ease-out", fill: "both" });
      const entry = { el, anim, timeout: null };
      const remove = () => {
        clearTimeout(entry.timeout);
        try {
          anim.cancel();
        } catch (err) {
        }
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
        try {
          entry.anim.cancel();
        } catch (err) {
        }
        if (entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
      });
      this.live.clear();
    }
  };

  // streamelements/src/systems/snacks.js
  var SnackManager = class {
    constructor(layer, world) {
      this.layer = layer;
      this.world = world;
      this.snacks = /* @__PURE__ */ new Set();
      this.timers = /* @__PURE__ */ new Set();
      this.pollMs = 0;
    }
    pickTier() {
      let r = Math.random() * SNACK_TIERS.reduce((sum, t) => sum + t.weight, 0);
      for (const tier of SNACK_TIERS) {
        if (r < tier.weight) return tier;
        r -= tier.weight;
      }
      return SNACK_TIERS[0];
    }
    after(ms, fn) {
      const id = setTimeout(() => {
        this.timers.delete(id);
        fn();
      }, ms);
      this.timers.add(id);
    }
    liveSnacks() {
      return Array.from(this.snacks).filter((s) => !s.gone);
    }
    // Drops one random snack (optionally a given tier id) at a random x inside the stage.
    drop(tierId) {
      if (!this.layer) return;
      const tier = SNACK_TIERS.find((t) => t.id === tierId) || this.pickTier();
      const item = pick(tier.snacks);
      const live = this.liveSnacks();
      while (live.length >= this.world.cfg.maxSnacks) this.fade(live.shift());
      const el = document.createElement("div");
      el.className = "snack";
      if (item.img) {
        el.classList.add("snack-img");
        el.style.backgroundImage = cssUrl(item.img);
      } else {
        el.textContent = item.glyph;
      }
      this.layer.appendChild(el);
      const snack = {
        el,
        tier,
        item,
        x: 80 + Math.random() * (STAGE_W - 160),
        y: -SNACK_SIZE,
        vy: 0,
        groundY: GROUND_Y + Math.random() * 20,
        bounces: 0,
        landed: false,
        gone: false,
        ageMs: 0,
        emptyMs: 0
      };
      this.snacks.add(snack);
      this.render(snack);
    }
    // Nearest snack (falling or landed) that nobody has eaten and that is not fading out.
    nearest(x) {
      let best = null;
      let bestDist = Infinity;
      this.snacks.forEach((s) => {
        if (s.gone) return;
        const d = Math.abs(s.x - x);
        if (d < bestDist) {
          bestDist = d;
          best = s;
        }
      });
      return best;
    }
    discard(snack) {
      this.snacks.delete(snack);
      if (snack.el.parentNode) snack.el.parentNode.removeChild(snack.el);
    }
    fade(snack) {
      if (!snack || snack.gone) return;
      snack.gone = true;
      snack.el.classList.add("fade");
      this.after(SNACK_FADE_MS, () => this.discard(snack));
    }
    // First deer to call this wins; everyone else who was heading for the same snack is "missed out".
    eat(snack, deer) {
      if (snack.gone || deer.destroyed) return;
      snack.gone = true;
      snack.el.classList.add("eaten");
      this.after(250, () => this.discard(snack));
      const losers = [];
      this.world.map.forEach((other) => {
        if (other !== deer && other.chaseTarget === snack) losers.push(other);
      });
      losers.sort((a, b) => Math.abs(a.x - snack.x) - Math.abs(b.x - snack.x));
      losers.forEach((other, i) => other.missedOut(i < SWEAT_MAX_PER_SNACK));
      deer.eatSnack(snack.tier);
      if (this.world.sfx) this.world.sfx.playSnack(snack.tier.sfx);
    }
    render(snack) {
      snack.el.style.transform = "translate3d(" + (snack.x - SNACK_SIZE / 2).toFixed(1) + "px," + (snack.y - SNACK_SIZE).toFixed(1) + "px,0)";
    }
    update(delta) {
      if (this.snacks.size === 0) return;
      const ms = delta * 16.667;
      const deerCount = this.world.map.size;
      this.snacks.forEach((snack) => {
        if (snack.gone) return;
        if (!snack.landed) {
          snack.vy += SNACK_GRAVITY * delta;
          snack.y += snack.vy * delta;
          if (snack.y >= snack.groundY) {
            snack.y = snack.groundY;
            if (snack.bounces < SNACK_BOUNCES) {
              snack.vy = -Math.abs(snack.vy) * 0.42;
              snack.bounces++;
            } else {
              snack.vy = 0;
              snack.landed = true;
            }
          }
          this.render(snack);
        } else {
          snack.ageMs += ms;
          snack.emptyMs = deerCount === 0 ? snack.emptyMs + ms : 0;
          if (snack.emptyMs >= SNACK_EMPTY_STAGE_MS || snack.ageMs >= SNACK_MAX_LIFE_MS) this.fade(snack);
        }
      });
      this.pollMs += ms;
      if (this.pollMs >= SNACK_POLL_MS) {
        this.pollMs = 0;
        this.world.map.forEach((deer) => deer.noticeSnack());
      }
    }
    clear() {
      this.timers.forEach((id) => clearTimeout(id));
      this.timers.clear();
      this.snacks.forEach((snack) => {
        if (snack.el.parentNode) snack.el.parentNode.removeChild(snack.el);
      });
      this.snacks.clear();
      this.pollMs = 0;
    }
  };

  // streamelements/src/systems/snowball.js
  var ToastFx = class {
    constructor(overlay, tcfg) {
      this.cfg = tcfg;
      this.timers = [];
      this.overlay = overlay;
      const o = overlay.style;
      const c = tcfg.colors;
      o.setProperty("--toast-bg", c.bg);
      o.setProperty("--toast-border", c.border);
      o.setProperty("--toast-sender", c.sender);
      o.setProperty("--toast-target", c.target);
      o.setProperty("--toast-accent", c.accent);
      o.setProperty("--toast-font-size", tcfg.fontSize + "px");
      this.anchor = document.createElement("div");
      this.anchor.id = "toast-anchor";
      this.anchor.style.left = tcfg.posX + "%";
      this.anchor.style.top = tcfg.posY + "%";
      this.anchor.style.transform = "translate(-50%, -50%) scale(" + tcfg.scale + ")";
      overlay.appendChild(this.anchor);
      this.showPreview();
    }
    // Builds a crisp inline SVG from a bitmap: one <rect> per horizontal run, fill = currentColor.
    pixelSvg(rows, className) {
      const w = rows[0].length;
      const h = rows.length;
      let rects = "";
      rows.forEach((row, y) => {
        const re = /#+/g;
        let m;
        while (m = re.exec(row)) rects += '<rect x="' + m.index + '" y="' + y + '" width="' + m[0].length + '" height="1"/>';
      });
      const wrap = document.createElement("span");
      wrap.innerHTML = '<svg class="' + className + '" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + " " + h + '" width="' + w * TOAST_PX + '" height="' + h * TOAST_PX + '" shape-rendering="crispEdges" fill="currentColor">' + rects + "</svg>";
      return wrap.firstChild;
    }
    textEl(cls, text) {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      return span;
    }
    build(sender, target, isSelfHit) {
      const el = document.createElement("div");
      el.className = "toast";
      try {
        if (this.cfg.iconUrl) {
          const img = document.createElement("img");
          img.className = "icon";
          img.alt = "";
          img.src = this.cfg.iconUrl;
          el.appendChild(img);
        } else {
          el.appendChild(this.pixelSvg(TOAST_SNOWFLAKE, "icon"));
        }
      } catch (err) {
      }
      el.appendChild(this.textEl("who sender", sender));
      if (isSelfHit) {
        el.appendChild(this.textEl("self-msg", "hit themselves!"));
      } else {
        try {
          el.appendChild(this.pixelSvg(TOAST_ARROW, "arrow"));
        } catch (err) {
        }
        el.appendChild(this.textEl("who target", target));
      }
      return el;
    }
    clearTimers() {
      this.timers.forEach((id) => clearTimeout(id));
      this.timers = [];
    }
    showPreview() {
      this.anchor.textContent = "";
      if (!this.cfg.preview) return;
      const el = this.build("Sender", "Target", false);
      el.style.animation = "none";
      this.anchor.appendChild(el);
    }
    show(sender, target, isSelfHit) {
      try {
        this.clearTimers();
        this.anchor.textContent = "";
        const el = this.build(String(sender), String(target), !!isSelfHit);
        this.anchor.appendChild(el);
        void el.offsetWidth;
        this.timers.push(setTimeout(() => el.classList.add("out"), Math.max(0, this.cfg.durationMs - TOAST_OUT_MS)));
        this.timers.push(setTimeout(() => {
          if (el.parentNode) el.parentNode.removeChild(el);
          this.showPreview();
        }, this.cfg.durationMs));
      } catch (err) {
        console.warn("[Reindeer] Toast failed", err);
      }
    }
    test() {
      this.show("Sender", "Target", false);
    }
    clear() {
      this.clearTimers();
      this.showPreview();
    }
  };
  var SnowFx = class {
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
        if (!selfHit && !target.frozen && Math.random() < c.dodgeChance) outcome = "dodge";
        else outcome = Math.random() < c.critChance ? "crit" : "normal";
      }
      if (outcome === "dodge" && (selfHit || target.frozen)) outcome = "normal";
      const crit = outcome === "crit";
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
      const el = document.createElement("div");
      el.className = "snowball" + (crit ? " crit" : "");
      el.style.transform = "translate3d(" + sx.toFixed(1) + "px," + sy.toFixed(1) + "px,0)" + (crit ? " scale(" + CRIT_BALL_SCALE + ")" : "");
      this.layer.appendChild(el);
      this.balls.push({
        el,
        sx,
        sy,
        t: 0,
        target,
        outcome,
        crit,
        locked: false,
        dur: (selfHit ? SNOW_SELF_FLIGHT_MS : SNOW_FLIGHT_MS) * (crit ? CRIT_FLIGHT_MUL : 1),
        arc: selfHit ? 380 : 110 + dist * 0.12,
        lx: target.x,
        ly: target.y
      });
      if (this.world.sfx) this.world.sfx.playSnow("throw");
      return true;
    }
    particle(x, y, vx, vy, size, life, ice) {
      if (this.parts.length >= SNOW_MAX_PARTICLES) return;
      const el = document.createElement("div");
      el.className = "snow-px" + (ice ? " ice" : "");
      el.style.width = size + "px";
      el.style.height = size + "px";
      this.layer.appendChild(el);
      this.parts.push({ el, x, y, vx, vy, t: 0, life });
    }
    // Impact burst: 6-10 pixel snow particles scattering outward with light gravity.
    burst(x, y) {
      const n = 6 + Math.floor(Math.random() * 5);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 2 + Math.random() * 3.5;
        this.particle(
          x,
          y,
          Math.cos(a) * sp,
          Math.sin(a) * sp - 1.5,
          4 + Math.floor(Math.random() * 3) * 2,
          450 + Math.random() * 250,
          Math.random() < 0.35
        );
      }
    }
    // A few tiny short-lived specks drifting off the target's head.
    specks(x, y) {
      for (let i = 0; i < 4; i++) {
        this.particle(
          x + (Math.random() - 0.5) * 24,
          y,
          (Math.random() - 0.5) * 1.6,
          -0.6 - Math.random() * 0.8,
          3,
          350 + Math.random() * 150,
          true
        );
      }
    }
    update(delta) {
      if (!this.balls.length && !this.parts.length) return;
      const ms = delta * 16.667;
      for (let i = this.balls.length - 1; i >= 0; i--) {
        const b = this.balls[i];
        b.t += ms;
        const dodged = b.outcome === "dodge";
        const raw = b.t / b.dur;
        const p = Math.min(dodged ? DODGE_OVERSHOOT_P : 1, raw);
        if (dodged && !b.locked && raw >= DODGE_REACT_P) {
          b.locked = true;
          if (!b.target.destroyed) b.target.dodge();
        }
        if (!b.locked && !b.target.destroyed) {
          b.lx = b.target.x;
          b.ly = b.target.y - b.target.displayH() * 0.7;
        }
        const x = b.sx + (b.lx - b.sx) * p;
        const y = b.sy + (b.ly - b.sy) * p - 4 * b.arc * p * (1 - p);
        b.el.style.transform = "translate3d(" + x.toFixed(1) + "px," + y.toFixed(1) + "px,0) rotate(" + (p * 540).toFixed(0) + "deg)" + (b.crit ? " scale(" + CRIT_BALL_SCALE + ")" : "");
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
          if (this.world.sfx) this.world.sfx.playSnow("impact");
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
        q.vy += 0.18 * delta;
        q.x += q.vx * delta;
        q.y += q.vy * delta;
        q.vx *= 0.985;
        q.el.style.opacity = (1 - q.t / q.life).toFixed(2);
        q.el.style.transform = "translate3d(" + q.x.toFixed(1) + "px," + q.y.toFixed(1) + "px,0)";
      }
    }
    clear() {
      this.balls.forEach((b) => {
        if (b.el.parentNode) b.el.parentNode.removeChild(b.el);
      });
      this.parts.forEach((q) => {
        if (q.el.parentNode) q.el.parentNode.removeChild(q.el);
      });
      this.balls = [];
      this.parts = [];
    }
  };

  // streamelements/src/systems/raid-parade.js
  var RAID_RARITIES = ["Common", "Common", "Uncommon", "Uncommon", "Rare", "Rare", "Epic", "Mythic"];
  var PIXEL_FONT_5X7 = {
    A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
    B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
    C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
    D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
    E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
    F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
    G: [".####", "#....", "#....", "#..##", "#...#", "#...#", ".###."],
    H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
    I: ["###", ".#.", ".#.", ".#.", ".#.", ".#.", "###"],
    J: ["..###", "...#.", "...#.", "...#.", "#..#.", "#..#.", ".##.."],
    K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
    L: ["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
    M: ["#...#", "##.##", "#.#.#", "#...#", "#...#", "#...#", "#...#"],
    N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
    O: [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    P: ["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
    Q: [".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
    R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
    S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
    T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
    U: ["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    V: ["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
    W: ["#...#", "#...#", "#...#", "#...#", "#.#.#", "##.##", "#...#"],
    X: ["#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"],
    Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
    Z: ["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
    0: [".###.", "#..##", "#.#.#", "#.#.#", "##..#", "#...#", ".###."],
    1: [".#.", "##.", ".#.", ".#.", ".#.", ".#.", "###"],
    2: [".###.", "#...#", "....#", "..##.", ".#...", "#....", "#####"],
    3: ["####.", "....#", "....#", ".###.", "....#", "....#", "####."],
    4: ["#..#.", "#..#.", "#..#.", "#####", "...#.", "...#.", "...#."],
    5: ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
    6: [".###.", "#....", "####.", "#...#", "#...#", "#...#", ".###."],
    7: ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
    8: [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
    9: [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
    " ": ["...", "...", "...", "...", "...", "...", "..."],
    "!": ["#", "#", "#", "#", "#", ".", "#"],
    ",": ["..", "..", "..", "..", "..", ".#", "#."],
    ".": [".", ".", ".", ".", ".", ".", "#"],
    "_": ["....", "....", "....", "....", "....", "....", "####"],
    "-": ["...", "...", "...", "###", "...", "...", "..."],
    "'": ["#", "#", ".", ".", ".", ".", "."],
    ":": [".", ".", "#", ".", ".", "#", "."],
    "?": [".###.", "#...#", "...#.", "..#..", "..#..", ".....", "..#.."],
    "/": ["....#", "...#.", "...#.", "..#..", ".#...", ".#...", "#...."],
    "+": [".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."]
  };
  var RaidParade = class {
    constructor(deerLayer, fxLayer, assets, cfg) {
      this.deerLayer = deerLayer;
      this.fxLayer = fxLayer;
      this.assets = assets;
      this.cfg = cfg;
      this.runners = [];
      this.timers = /* @__PURE__ */ new Set();
    }
    // Picks a banner-safe name: prefers the ASCII Twitch login, falls back to a stripped display name,
    // then 'Raider' when nothing alphanumeric survives.
    sanitizeBannerName(event) {
      const candidates = [event.name, event.username, event.login, event.displayName].filter((s) => typeof s === "string" && s.trim());
      const strip = (s) => Array.from(s).filter((ch) => ch !== "?" && PIXEL_FONT_5X7[ch.toUpperCase()]).join("").trim();
      const usable = (s) => /[A-Z0-9]/i.test(s);
      for (const c of candidates) if (strip(c) === c.trim() && usable(c)) return c.trim();
      for (const c of candidates) {
        const s = strip(c);
        if (usable(s)) return s;
      }
      return "Raider";
    }
    // Builds the offscreen flat banner buffer (warm festive red cloth + #593a2b 1px pixel-rounded
    // outline + crisp 5x7 pixel bitmap text) for column-slice waving.
    bakeBannerBuffer(text) {
      const upper = String(text || "").toUpperCase();
      const glyphs = [];
      const letterGap = 1;
      let textW = 0;
      for (let i = 0; i < upper.length; i++) {
        const g = PIXEL_FONT_5X7[upper[i]] || PIXEL_FONT_5X7["?"];
        glyphs.push(g);
        textW += g[0].length + (i > 0 ? letterGap : 0);
      }
      const padX = 6;
      const flagW = Math.max(48, textW + padX * 2);
      const flagH = 21;
      const buf = document.createElement("canvas");
      buf.width = flagW;
      buf.height = flagH;
      const bctx = buf.getContext("2d");
      bctx.imageSmoothingEnabled = false;
      bctx.fillStyle = "#d63a3a";
      bctx.fillRect(1, 1, flagW - 2, flagH - 2);
      bctx.fillStyle = "#ee635c";
      bctx.fillRect(2, 2, flagW - 4, 1);
      bctx.fillStyle = "#b0272b";
      bctx.fillRect(2, flagH - 3, flagW - 4, 1);
      bctx.fillStyle = "#593a2b";
      bctx.fillRect(1, 0, flagW - 2, 1);
      bctx.fillRect(1, flagH - 1, flagW - 2, 1);
      bctx.fillRect(0, 1, 1, flagH - 2);
      bctx.fillRect(flagW - 1, 1, 1, flagH - 2);
      bctx.fillRect(1, 1, 1, 1);
      bctx.fillRect(flagW - 2, 1, 1, 1);
      bctx.fillRect(1, flagH - 2, 1, 1);
      bctx.fillRect(flagW - 2, flagH - 2, 1, 1);
      bctx.clearRect(0, 0, 1, 1);
      bctx.clearRect(flagW - 1, 0, 1, 1);
      bctx.clearRect(0, flagH - 1, 1, 1);
      bctx.clearRect(flagW - 1, flagH - 1, 1, 1);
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
              if (line[col] === "#") bctx.fillRect(cx + col + dx, startY + row + dy, 1, 1);
            }
          }
          cx += gw + letterGap;
        }
      };
      stamp("#593a2b", 0, 1);
      stamp("#593a2b", 1, 1);
      stamp("#fff8ee", 0, 0);
      return { buf, flagW, flagH };
    }
    // Creates the low-resolution visible <canvas> for the straight pixel pole + waving cloth banner.
    createFlagCanvas(text, scale) {
      const baked = this.bakeBannerBuffer(text);
      const poleBottom = 78;
      const flagStartX = 4;
      const flagStartY = 6;
      const cw = flagStartX + baked.flagW + 1;
      const ch = poleBottom + 2;
      const cv = document.createElement("canvas");
      cv.className = "raid-flag-canvas";
      cv.width = cw;
      cv.height = ch;
      cv.style.position = "absolute";
      cv.style.top = "0";
      cv.style.left = "0";
      cv.style.pointerEvents = "none";
      cv.style.imageRendering = "pixelated";
      cv.style.width = (cw * scale).toFixed(1) + "px";
      cv.style.height = (ch * scale).toFixed(1) + "px";
      const ctx = cv.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      const flag = {
        cv,
        ctx,
        text,
        scale,
        buf: baked.buf,
        flagW: baked.flagW,
        flagH: baked.flagH,
        cw,
        ch,
        poleBottom,
        flagStartX,
        flagStartY,
        phase: 0,
        accMs: 0
      };
      this.drawFlagCanvas(flag);
      return flag;
    }
    // Renders straight vertical pixel wood pole + tiny round finial + 1px column-slice waving cloth.
    drawFlagCanvas(flag) {
      const { ctx, buf, flagW, flagH, cw, ch, poleBottom, flagStartX, flagStartY, phase } = flag;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, cw, ch);
      ctx.fillStyle = "#593a2b";
      ctx.fillRect(2, 0, 2, 1);
      ctx.fillRect(1, 1, 1, 2);
      ctx.fillRect(4, 1, 1, 2);
      ctx.fillRect(2, 3, 2, 1);
      ctx.fillStyle = "#fff0b3";
      ctx.fillRect(2, 1, 1, 1);
      ctx.fillStyle = "#e0ac52";
      ctx.fillRect(3, 1, 1, 1);
      ctx.fillRect(2, 2, 1, 1);
      ctx.fillStyle = "#c48836";
      ctx.fillRect(3, 2, 1, 1);
      const shaftH = poleBottom - 4;
      ctx.fillStyle = "#593a2b";
      ctx.fillRect(1, 4, 1, shaftH);
      ctx.fillRect(4, 4, 1, shaftH);
      ctx.fillRect(2, poleBottom, 2, 1);
      ctx.fillStyle = "#b87c4b";
      ctx.fillRect(2, 4, 1, shaftH);
      ctx.fillStyle = "#915832";
      ctx.fillRect(3, 4, 1, shaftH);
      const denom = Math.max(1, flagW - 1);
      const maxAmp = 1.8;
      const freq = 0.065;
      for (let sx = 0; sx < flagW; sx++) {
        const t = sx / denom;
        const angle = sx * freq - phase;
        const dy = Math.round(Math.sin(angle) * maxAmp * t);
        ctx.drawImage(buf, sx, 0, 1, flagH, flagStartX + sx, flagStartY + dy, 1, flagH);
        if (t > 0.15 && sx < flagW - 1) {
          const slope = Math.cos(angle) * t;
          if (slope > 0.35) {
            ctx.fillStyle = "rgba(255, 245, 220, 0.14)";
            ctx.fillRect(flagStartX + sx, flagStartY + dy + 1, 1, flagH - 2);
          } else if (slope < -0.35) {
            ctx.fillStyle = "rgba(89, 58, 43, 0.18)";
            ctx.fillRect(flagStartX + sx, flagStartY + dy + 1, 1, flagH - 2);
          }
        }
      }
    }
    start(raiderName, amount) {
      if (!this.deerLayer) return;
      const cleanName = String(raiderName || "Raider").trim().slice(0, 32) || "Raider";
      const viewers = Math.max(1, Math.floor(Number(amount) || 1));
      const minC = Math.min(this.cfg.raidMinCount, this.cfg.raidMaxCount);
      const maxC = Math.max(this.cfg.raidMinCount, this.cfg.raidMaxCount);
      const followerCount = Math.min(maxC, Math.max(minC, Math.ceil(viewers / 5)));
      this.spawnRunner({
        rarity: "Mythic",
        isLeader: true,
        bannerText: "Welcome, " + cleanName + "!",
        speed: 5,
        y: Math.min(GROUND_Y + 12, STAGE_H - FLOOR_PAD)
      });
      const spreadMs = Math.min(2300, Math.max(1100, followerCount * 190));
      for (let i = 0; i < followerCount; i++) {
        const baseDelay = 380 + (followerCount > 1 ? i / (followerCount - 1) * spreadMs : 0);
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
      const sheet = this.assets.getSheet(opts.rarity, "walk");
      const frameW = sheet ? sheet.frameW : 48;
      const frameH = sheet ? sheet.frameH : 48;
      const scale = RARITY_SCALE[opts.rarity] || 2;
      const el = document.createElement("div");
      el.className = "deer raid-deer" + (opts.rarity === "Mythic" ? " mythic" : "");
      el.style.width = frameW + "px";
      el.style.height = frameH + "px";
      const spriteEl = document.createElement("div");
      spriteEl.className = "sprite" + (sheet ? "" : " sprite-fallback");
      spriteEl.style.width = frameW + "px";
      spriteEl.style.height = frameH + "px";
      if (sheet) {
        spriteEl.style.backgroundImage = cssUrl(sheet.url);
        spriteEl.style.backgroundSize = sheet.w + "px " + sheet.h + "px";
      } else {
        spriteEl.textContent = "\u{1F98C}";
      }
      el.appendChild(spriteEl);
      this.deerLayer.appendChild(el);
      let flag = null;
      if (opts.isLeader) {
        flag = this.createFlagCanvas(opts.bannerText, scale);
        this.deerLayer.appendChild(flag.cv);
      }
      const runner = {
        el,
        spriteEl,
        flag,
        sheet,
        frameW,
        frameH,
        scale,
        isLeader: !!opts.isLeader,
        x: STAGE_W + frameW * scale * 0.7 + 40,
        baseY: opts.y,
        y: opts.y,
        vyJump: 0,
        isJumping: false,
        hopTimer: opts.isLeader ? 999999 : 450 + Math.random() * 1400,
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
          r.spriteEl.style.backgroundPosition = -f * r.frameW + "px 0";
        }
      }
      r.el.style.transform = "translate3d(" + (r.x - r.frameW / 2).toFixed(1) + "px," + (r.y - r.frameH).toFixed(1) + "px,0) scale(" + -r.scale + "," + r.scale + ")";
      const z = Math.round(r.y);
      r.el.style.zIndex = String(z);
      if (r.flag) {
        const dispW = r.frameW * r.scale;
        const dispH = r.frameH * r.scale;
        const fx = r.x + dispW * 0.08 - 3 * r.scale;
        const fy = r.y - dispH * 0.44 - r.flag.poleBottom * r.scale;
        r.flag.cv.style.transform = "translate3d(" + fx.toFixed(1) + "px," + fy.toFixed(1) + "px,0)";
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
        if (r.frameAcc > 1e5) r.frameAcc = 0;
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
            r.vyJump = -(6 + Math.random() * 2.5);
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
  };

  // streamelements/src/systems/wardrobe-toast.js
  var SVG_NS = "http://www.w3.org/2000/svg";
  var OUT_MS = 350;
  var CAPSULE_ROWS = [
    "....oooooooo....",
    "..ooRRRRRRRRoo..",
    ".oRhhRRccRRRRRo.",
    ".oRhRRRccRRRRRo.",
    "oRRRRRRccRRRRRRo",
    "oRRRRRRccRRRRRRo",
    "oRRRRRRccRRRRRRo",
    "oooooooooooooooo",
    "occcccccccccccco",
    "occRRccccccRRcco",
    "occRRccccccRRcco",
    "occcccccccccccso",
    ".occcccccccccso.",
    ".ooccccccccsoo..",
    "...oooooooooo..."
  ];
  var BASE_ROWS = [
    ".oooooooooooooooooo.",
    "oWWWWWWWWWWWWWWWWWWo",
    "oBBBBBBBBBBBBBBBBBBo",
    "oBDBBBBBBBBBBBBBBDBo",
    "oDDDDDDDDDDDDDDDDDDo",
    ".oooooooooooooooooo."
  ];
  var CROWN_ROWS = [
    "o.....o.....o",
    "oo...ooo...oo",
    "oGo.oGGGo.oGo",
    "oGGoGGGGGoGGo",
    "oGGGGGGGGGGGo",
    "oGGGGGGGGGGGo",
    "oGGGGGGGGGGGo",
    "ooooooooooooo"
  ];
  var TAIL_ROWS = [16, 14, 12, 10, 8, 6, 4, 2].map((w) => {
    const pad = ".".repeat((16 - w) / 2);
    return pad + "o" + "c".repeat(w - 2) + "o" + pad;
  });
  var DIORAMA_PX = 3;
  var SPARKLE_ROWS = ["..#..", "..#..", "#####", "..#..", "..#.."];
  var FLAKE_ROWS = [".#.", "###", ".#."];
  var PALETTE = {
    o: "#352520",
    R: "#c8505c",
    h: "#f7f4f0",
    c: "#f7f4f0",
    s: "#e3d6c4",
    W: "#f7f4f0",
    B: "#b87c4b",
    D: "#915832",
    G: "#ffd84d",
    "#": "currentColor"
  };
  var RARITY_CLASS = { common: "common", rare: "rare", ultra: "ultra" };
  var BOW_BY_RARITY = { common: TOAST_ART.bowCommon, rare: TOAST_ART.bowRare, ultra: TOAST_ART.bowUltra };
  var WardrobeToast = class {
    // overlay: the fixed #wardrobe-toast-overlay element; wcfg: cfg.wardrobeToast; assets: the preloaded Assets.
    constructor(overlay, wcfg, assets) {
      this.cfg = wcfg;
      this.assets = assets;
      this.overlay = overlay;
      this.queue = [];
      this.timers = [];
      this.current = null;
      this.previewEl = null;
      this.anchor = document.createElement("div");
      this.anchor.id = "wardrobe-toast-anchor";
      this.anchor.style.left = wcfg.posX + "%";
      this.anchor.style.top = wcfg.posY + "%";
      this.anchor.style.transform = "translate(-50%, -50%) scale(" + wcfg.scale + ")";
      overlay.appendChild(this.anchor);
      this.showPreview();
    }
    // Crisp inline SVG from a bitmap: one <rect> per horizontal run of the same character.
    pixelSvg(rows, px, className) {
      const w = rows[0].length;
      const h = rows.length;
      const svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("class", className);
      svg.setAttribute("viewBox", "0 0 " + w + " " + h);
      svg.setAttribute("width", String(w * px));
      svg.setAttribute("height", String(h * px));
      svg.setAttribute("shape-rendering", "crispEdges");
      rows.forEach((row, y) => {
        const re = /([^.])\1*/g;
        let m;
        while (m = re.exec(row)) {
          const rect = document.createElementNS(SVG_NS, "rect");
          rect.setAttribute("x", String(m.index));
          rect.setAttribute("y", String(y));
          rect.setAttribute("width", String(m[0].length));
          rect.setAttribute("height", "1");
          rect.setAttribute("fill", PALETTE[m[1]] || "currentColor");
          svg.appendChild(rect);
        }
      });
      return svg;
    }
    div(cls, text) {
      const el = document.createElement("div");
      el.className = cls;
      if (text !== void 0) el.textContent = text;
      return el;
    }
    // Draws the idle frame 0 of the tipper's reindeer wearing the unlocked item on a 48x48 canvas, in the same
    // layer order as avatar-renderer.js (back art, body, neck front with head mask / back front / head / face).
    // Everything comes from the preloaded Assets, so the first paint is already complete. Null = nothing to draw.
    renderAvatar(info) {
      const assets = info.assets || this.assets;
      const item = WARDROBE_ITEMS[info.itemId];
      if (!assets || !item) return null;
      const rarity = info.deerRarity || "Common";
      const sheet = assets.getSheet(rarity, "idle");
      const W = sheet && sheet.frameW || 48;
      const H = sheet && sheet.frameH || 48;
      const cv = document.createElement("canvas");
      cv.className = "wt-avatar";
      cv.width = W;
      cv.height = H;
      const ctx = cv.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      const off = (part) => Number(OFFSET_MAP.idle[part][0]) || 0;
      const draw = (c, path, dy) => {
        if (path) drawSheet(c, assets.gearImage(path), item.frames, 0, dy);
      };
      if (item.slot === "back" || item.slot === "neck") draw(ctx, item.backSrc, off(item.slot));
      if (sheet && sheet.img) ctx.drawImage(sheet.img, 0, 0, W, H, 0, 0, W, H);
      if (item.slot === "neck") {
        const neckImg = assets.gearImage(item.frontSrc || item.src);
        if (neckImg) {
          const mask = assets.gearImage(HEAD_MASKS[rarity] || HEAD_MASKS.Common);
          const m = layerScratch(W, H);
          m.ctx.imageSmoothingEnabled = false;
          m.ctx.globalCompositeOperation = "source-over";
          m.ctx.clearRect(0, 0, W, H);
          drawSheet(m.ctx, neckImg, item.frames, 0, off("neck"));
          if (mask) {
            m.ctx.globalCompositeOperation = "destination-out";
            m.ctx.drawImage(mask, 0, off("head"));
            m.ctx.globalCompositeOperation = "source-over";
          }
          ctx.drawImage(m.cv, 0, 0);
        }
      } else if (item.slot === "back") {
        draw(ctx, item.frontSrc || item.src, off("back"));
      } else {
        draw(ctx, item.src, off(item.slot));
      }
      return cv;
    }
    // Copies a preloaded art image onto a canvas (synchronous, so the first paint is complete), shown at 3x.
    artCanvas(img, cls) {
      const cv = document.createElement("canvas");
      cv.className = cls;
      cv.width = img.naturalWidth;
      cv.height = img.naturalHeight;
      cv.getContext("2d").drawImage(img, 0, 0);
      cv.style.width = img.naturalWidth * DIORAMA_PX + "px";
      cv.style.height = img.naturalHeight * DIORAMA_PX + "px";
      return cv;
    }
    // Builds one card. `play` = animated reveal; false = the static positioning sample.
    // `info.mode` ('wardrobe' | 'reindeer', default 'wardrobe') picks the left-plaque icon.
    build(info, play) {
      const rarity = info.isComplete ? "ultra" : RARITY_CLASS[String(info.rarity || "common").toLowerCase()] || "common";
      const mode = info.mode === "reindeer" ? "reindeer" : "wardrobe";
      const card = this.div("wt-card" + (play ? " play" : " static"));
      const assets = info.assets || this.assets;
      const gear = (path) => assets ? assets.gearImage(path) : null;
      const dioramaImg = gear(TOAST_ART.diorama);
      if (dioramaImg) card.classList.add("has-diorama");
      const bubbleWrap = this.div("wt-bubble-wrap");
      const bubble = this.div("wt-bubble");
      const inner = this.div("wt-bubble-in");
      inner.appendChild(this.div("wt-user", info.user));
      inner.appendChild(this.div("wt-line", info.isComplete ? "VIP! Wardrobe complete!" : "unlocked " + info.itemName + "!"));
      bubble.appendChild(inner);
      bubbleWrap.appendChild(bubble);
      bubbleWrap.appendChild(this.pixelSvg(TAIL_ROWS, 4, "wt-tail"));
      card.appendChild(bubbleWrap);
      const stage = this.div("wt-stage");
      const rays = this.div("wt-rays");
      const appendLayer = (path, cls) => {
        const img = gear(path);
        if (img) stage.appendChild(this.artCanvas(img, "wt-layer " + cls));
      };
      const reveal = this.div("wt-reveal");
      const avatar = info.isComplete ? null : this.renderAvatar(info);
      if (avatar) {
        reveal.appendChild(avatar);
      } else {
        reveal.appendChild(this.pixelSvg(CROWN_ROWS, 10, "wt-crown"));
      }
      if (dioramaImg) {
        stage.style.width = dioramaImg.naturalWidth * DIORAMA_PX + "px";
        stage.style.height = dioramaImg.naturalHeight * DIORAMA_PX + "px";
        stage.appendChild(this.artCanvas(dioramaImg, "wt-layer wt-diorama"));
        appendLayer(TOAST_ART.capsuleShadow, "wt-cap-shadow");
        appendLayer(mode === "reindeer" ? TOAST_ART.iconReindeer : TOAST_ART.iconWardrobe, "wt-plaque-icon");
        appendLayer(TOAST_ART.capsuleUpperOpened, "wt-cap-open");
        appendLayer(TOAST_ART.capsuleBottom, "wt-cap-bottom");
        appendLayer(TOAST_ART.capsuleUpperClosed, "wt-cap-closed");
        appendLayer(BOW_BY_RARITY[rarity] || TOAST_ART.bowCommon, "wt-cap-bow");
        stage.appendChild(rays);
        stage.appendChild(reveal);
      } else {
        stage.appendChild(rays);
        stage.appendChild(this.pixelSvg(BASE_ROWS, 12, "wt-base"));
        const capsule = this.div("wt-capsule");
        const capW = CAPSULE_ROWS[0].length * 8;
        const capH = CAPSULE_ROWS.length * 8;
        capsule.style.width = capW + "px";
        capsule.style.height = capH + "px";
        capsule.style.marginLeft = -capW / 2 + "px";
        capsule.appendChild(this.pixelSvg(CAPSULE_ROWS, 8, "wt-capsule-art"));
        stage.appendChild(capsule);
        stage.appendChild(reveal);
      }
      [
        ["wt-sp1", SPARKLE_ROWS, 5, "wt-sparkle"],
        ["wt-sp2", SPARKLE_ROWS, 4, "wt-sparkle"],
        ["wt-sp3", SPARKLE_ROWS, 3, "wt-sparkle"],
        ["wt-fl1", FLAKE_ROWS, 4, "wt-flake"],
        ["wt-fl2", FLAKE_ROWS, 3, "wt-flake"],
        ["wt-fl3", FLAKE_ROWS, 3, "wt-flake"]
      ].forEach(([cls, rows, px, base]) => {
        const svg = this.pixelSvg(rows, px, base + " " + cls);
        stage.appendChild(svg);
      });
      card.appendChild(stage);
      const plaques = this.div("wt-plaques");
      plaques.appendChild(this.div("wt-plaque wt-progress", info.ownedCount + " / " + info.totalCount));
      plaques.appendChild(this.div("wt-plaque wt-rarity wt-r-" + rarity, rarity.toUpperCase()));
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
      if (!info) {
        this.current = null;
        this.showPreview();
        return;
      }
      this.hidePreview();
      const el = this.build(info, true);
      this.current = el;
      this.anchor.appendChild(el);
      const total = this.cfg.durationMs;
      this.timers.push(setTimeout(() => el.classList.add("out"), Math.max(0, total - OUT_MS)));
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
        user: "Viewer",
        itemName: "Blue Headphones",
        itemId: "blue_headphone",
        deerRarity: "Common",
        rarity: "Rare",
        ownedCount: 12,
        totalCount: 23,
        isComplete: false,
        mode: "wardrobe"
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
  };

  // streamelements/src/systems/wardrobe-card.js
  var DURATION_MS = 1e4;
  var OUT_MS2 = 300;
  var ICON_SIZE = 24;
  var WardrobeCard = class {
    constructor(overlay, assets) {
      this.overlay = overlay;
      this.assets = assets;
      this.current = null;
      this.timers = [];
      this.anchor = document.createElement("div");
      this.anchor.id = "wardrobe-card-anchor";
      overlay.appendChild(this.anchor);
    }
    el(tag, cls, text) {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== void 0) node.textContent = text;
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
      const cv = document.createElement("canvas");
      cv.className = "wc-icon";
      cv.width = fw;
      cv.height = fh;
      const ctx = cv.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      if (backImg) drawSheet(ctx, backImg, item.frames, 0, 0);
      if (frontImg) drawSheet(ctx, frontImg, item.frames, 0, 0);
      cv.style.width = ICON_SIZE + "px";
      cv.style.height = ICON_SIZE + "px";
      return cv;
    }
    build({ user, owned, equipped, totalCount }) {
      const card = this.el("div", "wc-card");
      const header = this.el("div", "wc-header");
      header.appendChild(this.el("div", "wc-title", user + "'s Wardrobe"));
      header.appendChild(this.el("div", "wc-count", owned.length + " / " + totalCount));
      card.appendChild(header);
      const bySlot = {};
      WARDROBE_SLOTS.forEach((slot) => {
        bySlot[slot] = [];
      });
      owned.forEach((id) => {
        const item = WARDROBE_ITEMS[id];
        if (item && bySlot[item.slot]) bySlot[item.slot].push(id);
      });
      const body = this.el("div", "wc-body");
      WARDROBE_SLOTS.forEach((slot) => {
        const ids = bySlot[slot];
        if (!ids.length) return;
        const group = this.el("div", "wc-group");
        group.appendChild(this.el("div", "wc-slot-label", slot.toUpperCase()));
        const chips = this.el("div", "wc-chips");
        ids.forEach((id) => {
          const item = WARDROBE_ITEMS[id];
          const isEquipped = !!(equipped && equipped[slot] === id);
          const rarityCls = "wc-r-" + lc(item.rarity || "common");
          const chip = this.el("div", "wc-chip " + rarityCls + (isEquipped ? " equipped" : ""));
          const icon = this.renderItemIcon(item);
          if (icon) chip.appendChild(icon);
          chip.appendChild(this.el("span", "wc-chip-id", id));
          if (isEquipped) chip.appendChild(this.el("span", "wc-check", "\u2713"));
          chips.appendChild(chip);
        });
        group.appendChild(chips);
        body.appendChild(group);
      });
      card.appendChild(body);
      card.appendChild(this.el("div", "wc-footer", "Tip: !reindeer equip <id>  \u2022  !reindeer unequip <slot|all>"));
      return card;
    }
    // Shows the card, replacing any currently visible card and resetting the 10 s auto-hide timer.
    show(info) {
      if (!info || !Array.isArray(info.owned) || !info.owned.length) return;
      this.clear();
      const card = this.build(info);
      this.current = card;
      this.anchor.appendChild(card);
      this.timers.push(setTimeout(() => card.classList.add("out"), DURATION_MS - OUT_MS2));
      this.timers.push(setTimeout(() => this.clear(), DURATION_MS));
    }
    // Cancels timers and removes the card immediately (World.clear / Reset All Data).
    clear() {
      this.timers.forEach((id) => clearTimeout(id));
      this.timers = [];
      if (this.current && this.current.parentNode) this.current.parentNode.removeChild(this.current);
      this.current = null;
    }
  };

  // streamelements/src/world.js
  var World = class {
    constructor(layers, cfg, assets, sfx2) {
      this.layers = layers;
      this.cfg = cfg;
      this.assets = assets;
      this.sfx = sfx2;
      this.map = /* @__PURE__ */ new Map();
      this.pending = /* @__PURE__ */ new Map();
      this.sweatCount = 0;
      this.equippedFor = null;
      this.effects = new Effects(layers.fx);
      this.reactions = new ReactionFx(layers.icons);
      this.snacks = new SnackManager(layers.snacks, this);
      this.snow = new SnowFx(layers.snow, this);
      this.parade = new RaidParade(layers.deer, layers.emotes, assets, cfg);
      this.toasts = layers.toastOverlay ? new ToastFx(layers.toastOverlay, cfg.toast) : null;
      let wtOverlay = document.getElementById("wardrobe-toast-overlay");
      if (!wtOverlay) {
        wtOverlay = document.createElement("div");
        wtOverlay.id = "wardrobe-toast-overlay";
        document.body.appendChild(wtOverlay);
      }
      this.wardrobeToast = new WardrobeToast(wtOverlay, cfg.wardrobeToast, assets);
      let wcOverlay = document.getElementById("wardrobe-card-overlay");
      if (!wcOverlay) {
        wcOverlay = document.createElement("div");
        wcOverlay.id = "wardrobe-card-overlay";
        document.body.appendChild(wcOverlay);
      }
      this.wardrobeCard = new WardrobeCard(wcOverlay, assets);
      this.emoteFx = /* @__PURE__ */ new Map();
    }
    // Appends a transient effect to the emotes layer with a tracked removal timer and a hard cap.
    addEmoteFx(el, ms) {
      const layer = this.layers.emotes;
      if (!layer || this.emoteFx.size >= MAX_EMOTE_FX) return false;
      layer.appendChild(el);
      const id = setTimeout(() => {
        this.emoteFx.delete(el);
        if (el.parentNode) el.parentNode.removeChild(el);
      }, ms);
      this.emoteFx.set(el, id);
      return true;
    }
    toast(sender, target, isSelfHit) {
      if (this.toasts) this.toasts.show(sender, target, isSelfHit);
    }
    showWardrobeCard(info) {
      if (this.wardrobeCard) this.wardrobeCard.show(info);
    }
    // Chain helpers (loops are impossible by construction; the cap is only a safety net).
    chainHead(deer) {
      let d = deer;
      for (let i = 0; d.leader && i < 200; i++) d = d.leader;
      return d;
    }
    chainTail(deer) {
      let d = deer;
      for (let i = 0; d.follower && i < 200; i++) d = d.follower;
      return d;
    }
    // Makes `follower` follow `target` (joining the tail of target's chain so trains stay in a line).
    // Returns false (nothing changes) for self, ineligible deer, an already shared chain, or a would-be loop.
    linkFollower(follower, target) {
      if (!this.isActiveDeer(follower) || !this.isActiveDeer(target) || follower === target) return false;
      if (follower.leaving || target.leaving || !FOLLOW_STATES.has(follower.state)) return false;
      if (follower.frozen || follower.emotion === "dizzy" || target.frozen) return false;
      for (let d = target, i = 0; d && i < 200; d = d.leader, i++) if (d === follower) return false;
      for (let d = target, i = 0; d && i < 200; d = d.follower, i++) if (d === follower) return false;
      follower.followLeader(this.chainTail(target));
      return true;
    }
    // Deer that can be hit / can throw: on screen and not already running off for good.
    isActiveDeer(deer) {
      return !!deer && !deer.destroyed && !deer.exiting;
    }
    activeDeer() {
      return Array.from(this.map.values()).filter((d) => this.isActiveDeer(d));
    }
    // Case-insensitive, leading "@" ignored; matches the login key or the display name. Returns the Reindeer or null.
    findTarget(raw) {
      const name = lc(raw).trim().replace(/^@+/, "");
      if (!name) return null;
      const direct = this.map.get(name);
      if (this.isActiveDeer(direct)) return direct;
      for (const deer of this.map.values()) {
        if (this.isActiveDeer(deer) && lc(deer.data.owner) === name) return deer;
      }
      return null;
    }
    // Only called for freshly rolled deer, never for restored / re-entering ones.
    announce(rarity) {
      if (this.sfx) this.sfx.play(rarity, false);
    }
    spawn(data, forceSide) {
      const key = lc(data.login);
      data = Object.assign({}, data, { login: key });
      this.cancelPending(key);
      this.remove(key);
      const deer = new Reindeer(this, data, forceSide);
      this.map.set(key, deer);
      return deer;
    }
    remove(key, expected) {
      const deer = this.map.get(key);
      if (!deer || expected && deer !== expected) return;
      this.map.delete(key);
      deer.destroy();
    }
    cancelPending(key) {
      if (this.pending.has(key)) {
        clearTimeout(this.pending.get(key));
        this.pending.delete(key);
      }
    }
    // Old deer runs off-screen, then the new one enters from the same side.
    // `announce` = this is a fresh gacha roll, so Epic / Mythic may play their sound when the new deer enters.
    replaceDeer(key, direction, data, announce) {
      const old = this.map.get(key);
      if (!old) {
        this.spawn(data);
        if (announce) this.announce(data.rarity);
        return;
      }
      old.cancelLeaving();
      old.runAway(direction);
      this.cancelPending(key);
      this.pending.set(key, setTimeout(() => {
        this.pending.delete(key);
        this.spawn(data, direction);
        if (announce) this.announce(data.rarity);
      }, EXIT_ANIM_MS));
    }
    apply(evt) {
      const key = lc(evt.key);
      const deer = this.map.get(key);
      const msg = this.cfg.msg;
      switch (evt.type) {
        case "DUPLICATE":
          if (deer) {
            deer.jump();
            deer.showNametag();
            deer.sayTemporary(msg.duplicate, "cloud");
          }
          break;
        case "SPAWN":
          if (evt.isUpgrade) {
            this.replaceDeer(key, "right", evt.data, true);
          } else {
            this.spawn(evt.data);
            this.announce(evt.data.rarity);
          }
          break;
        case "FIND_DEER":
          if (deer) {
            deer.jump();
            deer.showNametag();
            if (deer.wish) deer.restoreWish();
          }
          break;
        case "WISH":
          if (deer) {
            deer.addWish(evt.wish, evt.bubbleType, evt.wishHtml);
          }
          break;
        case "STATS":
          if (deer) {
            deer.jump();
            deer.showNametag();
            deer.sayTemporary(evt.text, "cloud");
          }
          break;
        case "WISH_EMPTY":
          if (deer) {
            deer.jump();
            deer.showNametag();
            if (deer.wish) deer.restoreWish();
            else deer.sayTemporary(msg.noWish, "cloud");
          }
          break;
        case "SWITCH_DEER":
          if (!evt.success) {
            if (deer) {
              deer.jump();
              deer.showNametag();
              deer.sayTemporary(msg.noRarity.replace("{rarity}", evt.targetRarity), "cloud");
            }
          } else if (deer) {
            this.replaceDeer(key, evt.exitDirection, evt.data);
          } else {
            this.spawn(evt.data);
          }
          break;
        case "DELETE_WISH":
          if (deer) {
            deer.showNametag();
            if (deer.wish) {
              deer.deleteWish();
              deer.sayTemporary(msg.wishDeleted, "cloud", 3e3);
            } else {
              deer.sayTemporary(msg.noWish, "cloud", 3e3);
            }
            deer.jump();
          }
          break;
        case "USER_OFFLINE":
          if (deer && !deer.leaving) {
            deer.jump();
            deer.showNametag();
            deer.sayTemporary(pick(msg.bye), "cloud");
            deer.leave(evt.exitDirection || "left");
          }
          break;
      }
    }
    command(type) {
      this.map.forEach((deer) => {
        if (type === "JUMP_ALL") deer.jump();
        else if (type === "RUN_LEFT") deer.runAway("left");
        else if (type === "RUN_RIGHT") deer.runAway("right");
        else if (type === "ZERO_GRAVITY") deer.enableZeroGravity();
      });
    }
    // Removes every deer (sprite, name tag, bubble) and any delayed replacement spawn.
    clear() {
      this.pending.forEach((id) => clearTimeout(id));
      this.pending.clear();
      this.emoteFx.forEach((id, el) => {
        clearTimeout(id);
        if (el.parentNode) el.parentNode.removeChild(el);
      });
      this.emoteFx.clear();
      this.map.forEach((deer) => deer.destroy());
      this.map.clear();
      this.effects.clear();
      this.reactions.clear();
      this.snacks.clear();
      this.snow.clear();
      this.parade.clear();
      if (this.toasts) this.toasts.clear();
      if (this.wardrobeToast) this.wardrobeToast.clear();
      if (this.wardrobeCard) this.wardrobeCard.clear();
      this.sweatCount = 0;
    }
    update(delta) {
      Array.from(this.map.values()).forEach((deer) => deer.update(delta));
      this.parade.update(delta);
      this.snacks.update(delta);
      this.snow.update(delta);
    }
  };

  // streamelements/src/game.js
  var CHAOS_WORDS = [
    "\u0E1C\u0E35",
    "ghost",
    "dead",
    "\u0E15\u0E32\u0E22",
    "kill",
    "\u0E06\u0E48\u0E32",
    "\u0E40\u0E25\u0E37\u0E2D\u0E14",
    "blood",
    "\u0E1A\u0E34\u0E14",
    "scam",
    "\u0E42\u0E01\u0E07",
    "\u0E02\u0E42\u0E21\u0E22",
    "\u0E08\u0E01",
    "\u0E08\u0E34\u0E4A\u0E01",
    "\u0E21\u0E35\u0E14",
    "knife",
    "\u0E41\u0E17\u0E07",
    "\u0E1B\u0E37\u0E19",
    "gun",
    "\u0E23\u0E30\u0E40\u0E1A\u0E34\u0E14",
    "error",
    "bug",
    "glitch",
    "console.log",
    "throw new",
    "\u0E1B\u0E27\u0E14\u0E2B\u0E25\u0E31\u0E07",
    "\u0E17\u0E23\u0E21\u0E32\u0E19",
    "\u0E40\u0E08\u0E47\u0E1A",
    "\u0E1B\u0E48\u0E27\u0E22",
    "saab",
    "\u0E2A\u0E32\u0E1B",
    "\u0E41\u0E0A\u0E48\u0E07",
    "salt",
    "\u0E40\u0E01\u0E25\u0E37\u0E2D"
  ];
  var MONEY_WORDS = [
    "\u0E40\u0E07\u0E34\u0E19",
    "money",
    "\u0E23\u0E27\u0E22",
    "rich",
    "wealth",
    "\u0E2B\u0E27\u0E22",
    "lotto",
    "\u0E16\u0E39\u0E01\u0E23\u0E32\u0E07\u0E27\u0E31\u0E25",
    "\u0E42\u0E0A\u0E04",
    "luck",
    "\u0E01\u0E32\u0E0A\u0E32",
    "gacha",
    "rate",
    "\u0E40\u0E23\u0E17",
    "divine",
    "ssr",
    "ur",
    "drop",
    "\u0E40\u0E1E\u0E0A\u0E23",
    "diamond",
    "gem",
    "\u0E17\u0E2D\u0E07",
    "gold",
    "\u0E17\u0E38\u0E19",
    "profit",
    "\u0E01\u0E33\u0E44\u0E23",
    "\u0E2B\u0E19\u0E35\u0E49"
  ];
  var LOVE_WORDS = [
    "\u0E23\u0E31\u0E01",
    "love",
    "\u0E0A\u0E2D\u0E1A",
    "like",
    "\u0E43\u0E08",
    "heart",
    "\u0E41\u0E1F\u0E19",
    "boyfriend",
    "girlfriend",
    "gf",
    "bf",
    "\u0E41\u0E15\u0E48\u0E07\u0E07\u0E32\u0E19",
    "marry",
    "\u0E42\u0E2A\u0E14",
    "single",
    "\u0E08\u0E35\u0E1A",
    "\u0E19\u0E48\u0E32\u0E23\u0E31\u0E01",
    "cute",
    "\u0E2A\u0E27\u0E22",
    "\u0E2B\u0E25\u0E48\u0E2D",
    "beautiful",
    "handsome",
    "\u0E22\u0E34\u0E49\u0E21",
    "smile",
    "\u0E04\u0E27\u0E32\u0E21\u0E2A\u0E38\u0E02",
    "happy"
  ];
  function analyzeWish(text) {
    if (!text) return "default";
    const t = String(text).toLowerCase();
    if (CHAOS_WORDS.some((w) => t.includes(w))) return "chaos";
    if (MONEY_WORDS.some((w) => t.includes(w))) return "money";
    if (LOVE_WORDS.some((w) => t.includes(w))) return "love";
    return "default";
  }
  function mythicRate(rollNum) {
    const { BASE_RATE, SOFT_PITY, HARD_PITY, INCREMENT } = GACHA.FIVE_STAR;
    if (rollNum >= HARD_PITY) return 1;
    if (rollNum >= SOFT_PITY) return Math.min(1, BASE_RATE + (rollNum - SOFT_PITY + 1) * INCREMENT);
    return BASE_RATE;
  }
  function pickWeighted(rng) {
    const total = GACHA.WEIGHTS.reduce((sum, w) => sum + w[1], 0);
    let r = rng() * total;
    for (const [rarity, weight] of GACHA.WEIGHTS) {
      if (r < weight) return rarity;
      r -= weight;
    }
    return GACHA.WEIGHTS[GACHA.WEIGHTS.length - 1][0];
  }
  function rollGacha(history, userKey, rng = Math.random) {
    const data = history[userKey] || { pity4: 0, pity5: 0, totalRolls: 0 };
    const rollNum5 = (data.pity5 || 0) + 1;
    const rollNum4 = (data.pity4 || 0) + 1;
    let rarity;
    if (rng() < mythicRate(rollNum5)) rarity = "Mythic";
    else if (rollNum4 >= GACHA.FOUR_STAR.HARD_PITY) rarity = "Epic";
    else rarity = pickWeighted(rng);
    data.pity5 = rarity === "Mythic" ? 0 : rollNum5;
    data.pity4 = rarity === "Mythic" || rarity === "Epic" ? 0 : rollNum4;
    data.totalRolls = (data.totalRolls || 0) + 1;
    history[userKey] = data;
    return { rarity, pity4: data.pity4, pity5: data.pity5, totalRolls: data.totalRolls };
  }
  var SUBCOMMAND_ALIASES = {
    h: "help",
    s: "stats",
    c: "change",
    dw: "deletewish",
    f: "follow",
    w: "wardrobe",
    eq: "equip",
    uneq: "unequip"
  };
  var SLOT_ALIASES = {
    h: "head",
    f: "face",
    n: "neck",
    b: "back"
  };
  function resolveWardrobeSlot(raw) {
    const key = lc(raw).trim();
    const mapped = SLOT_ALIASES[key] || key;
    return WARDROBE_SLOTS.includes(mapped) ? mapped : "";
  }
  function ownedItemsForSlot(owned, slot) {
    if (!Array.isArray(owned) || !owned.length) return [];
    const ownedSet = new Set(owned);
    return WARDROBE_ITEM_IDS.filter((id) => WARDROBE_ITEMS[id].slot === slot && ownedSet.has(id));
  }
  var GameLogic = class {
    constructor(state, world, cfg, persister, broadcasterLogin = "", bot = null, wardrobeSync = null) {
      this.state = state;
      this.world = world;
      this.cfg = cfg;
      this.persister = persister;
      this.broadcasterLogin = lc(broadcasterLogin).trim();
      this.bot = bot;
      this.wardrobeSync = wardrobeSync;
      this.lastSeen = {};
      this.seenRedemptions = /* @__PURE__ */ new Set();
      this.hitQueue = [];
      this.hitPending = /* @__PURE__ */ new Set();
      this.hitTimer = null;
      this.nextHitAt = 0;
      this.commands = [
        ["spawn reindeer", (e) => this.handleSpawn(e)],
        ["make a wish", (e) => this.handleWish(e)],
        ["run left", () => this.triggerAction("RUN_LEFT")],
        ["run right", () => this.triggerAction("RUN_RIGHT")],
        ["jump all", () => this.triggerAction("JUMP_ALL")],
        ["zero gravity", () => this.triggerAction("ZERO_GRAVITY")],
        ["find my deer", (e) => this.handleFindDeer(e)]
      ];
      this.chatActions = { left: "RUN_LEFT", right: "RUN_RIGHT", jump: "JUMP_ALL", zero: "ZERO_GRAVITY" };
      this.lastActionAt = 0;
      this.lastStatsAt = {};
      this.lastHelpAt = 0;
      this.emoteCache = /* @__PURE__ */ new Map();
      this.pendingEmotes = /* @__PURE__ */ new Map();
      this.testWardrobe = {};
      this.testOutfitIdx = 0;
      this.seenTips = /* @__PURE__ */ new Set();
      this.lastWardrobeAt = {};
      this.world.equippedFor = (login) => this.equippedOf(login);
    }
    // Single entry point for all-reindeer actions (redemptions and chat commands).
    triggerAction(type) {
      this.world.command(type);
    }
    // Badge names from either shape SE uses: data.badges [{type}] and data.tags.badges "name/version,...".
    badgesOf(data) {
      const badges = [];
      if (Array.isArray(data.badges)) data.badges.forEach((b) => badges.push(lc(b && b.type)));
      const tagBadges = data.tags && data.tags.badges;
      if (typeof tagBadges === "string") tagBadges.split(",").forEach((b) => badges.push(lc(b.split("/")[0])));
      return badges;
    }
    isModOrBroadcaster(data) {
      const badges = this.badgesOf(data);
      return badges.includes("broadcaster") || badges.includes("moderator");
    }
    // Strict: moderators and VIPs do NOT qualify.
    isBroadcaster(data) {
      return this.badgesOf(data).includes("broadcaster");
    }
    isBroadcasterLogin(login) {
      return !!this.broadcasterLogin && login === this.broadcasterLogin;
    }
    // Spawns a real Mythic deer (aura + star trail) outside the game tables: no gacha roll,
    // no collection, no pity, no saving. Spawning again replaces the previous test deer.
    spawnTestMythic() {
      this.lastSeen[TEST_KEY] = Date.now();
      const deer = this.world.spawn({
        owner: "Test Mythic",
        login: TEST_KEY,
        wish: "",
        rarity: "Mythic",
        bubbleType: "default",
        timestamp: Date.now()
      });
      deer.later(TEST_DEER_MS, () => deer.leave("right"));
      this.world.announce("Mythic");
    }
    // ---- snowball hit ----
    handleHit(sender, senderName, rawTarget) {
      if (this.hitPending.has(sender)) return;
      let targetKey = null;
      const random = rawTarget === void 0;
      if (random) {
        if (!this.world.activeDeer().length) return;
      } else {
        const target = this.world.findTarget(rawTarget);
        if (!target) return;
        targetKey = target.key;
      }
      this.hitPending.add(sender);
      this.hitQueue.push({ sender, senderName, targetKey, random });
      this.pumpHits();
    }
    // ---- reindeer train ----
    handleFollow(sender, rawTarget) {
      const me = this.world.map.get(sender);
      if (!this.world.isActiveDeer(me) || me.leaving) return;
      if (rawTarget !== void 0) {
        const target = this.world.findTarget(rawTarget);
        if (target) this.world.linkFollower(me, target);
        return;
      }
      const myHead = this.world.chainHead(me);
      const eligible = this.world.activeDeer().filter((d) => !d.leaving && !d.frozen && this.world.chainHead(d) !== myHead);
      const trainHeads = [];
      eligible.forEach((d) => {
        if (!d.leader && d.follower) trainHeads.push(d);
      });
      const goal = trainHeads.length ? pick(trainHeads) : eligible.length ? pick(eligible) : null;
      if (goal) this.world.linkFollower(me, goal);
    }
    // "Test Follow Train" button: links up to 4 random deer into one train.
    testFollowTrain() {
      const deer = this.world.activeDeer().filter((d) => !d.leaving);
      if (deer.length < 2) return;
      deer.forEach((d) => d.unlinkFollow());
      const picked = deer.sort(() => Math.random() - 0.5).slice(0, 4);
      for (let i = 1; i < picked.length; i++) this.world.linkFollower(picked[i], picked[i - 1]);
    }
    pumpHits() {
      if (this.hitTimer || !this.hitQueue.length) return;
      const wait = Math.max(0, this.nextHitAt - Date.now());
      this.hitTimer = setTimeout(() => {
        this.hitTimer = null;
        this.runNextHit();
      }, wait);
    }
    runNextHit() {
      const job = this.hitQueue.shift();
      if (job) {
        this.hitPending.delete(job.sender);
        const senderDeer = this.world.map.get(job.sender);
        const thrower = this.world.isActiveDeer(senderDeer) ? senderDeer : null;
        let target;
        if (job.random) {
          const others = this.world.activeDeer().filter((d) => d !== thrower);
          target = others.length ? pick(others) : thrower;
        } else {
          target = this.world.map.get(job.targetKey);
        }
        if (this.world.isActiveDeer(target)) {
          const self = target === thrower;
          const fire = () => {
            if (this.world.snow.launch(thrower, target)) this.world.toast(job.senderName, target.data.owner, self);
          };
          if (thrower) {
            thrower.beginThrow(target, fire);
          } else {
            fire();
          }
          this.nextHitAt = Date.now() + SNOW_THROW_GAP_MS;
        }
      }
      this.pumpHits();
    }
    // Deterministic snowball test on the layer-test deer. outcome: 'dodge' | 'crit'.
    testSnow(outcome) {
      const { deer } = this.layerTestDeer();
      if (this.world.snow.launch(null, deer, outcome)) this.world.toast("Test", deer.data.owner, false);
    }
    // "Test Freeze": forces the frozen state (5 s, then thaw + immunity) on the layer-test deer.
    testFreeze() {
      const { deer } = this.layerTestDeer();
      deer.freezeImmuneT = 0;
      deer.freeze();
    }
    // StreamElements raid-latest event -> temporary right-to-left reindeer stampede parade.
    onRaid(event, isTest) {
      if (!event) return;
      if (!isTest && !this.cfg.raidParadeEnabled) return;
      const name = this.world.parade.sanitizeBannerName(event);
      const amount = Math.max(1, Number(event.amount) || 1);
      this.world.parade.start(name, amount);
    }
    testRaid() {
      this.onRaid({ name: "FriendChannel", amount: 15 }, true);
    }
    // "Test Hit (Snowball)" button: throws at a random deer right now (no queue, no spacing).
    testHit() {
      const deer = this.world.activeDeer();
      if (!deer.length) return;
      const target = pick(deer);
      if (this.world.snow.launch(null, target)) this.world.toast("Test", target.data.owner, false);
    }
    // Drops one random snack (used by the Feed reward and the "Test Drop Snack" settings button).
    dropSnack() {
      this.world.snacks.drop();
    }
    handleActionCommand(data, type) {
      if (this.cfg.actionModOnly && !this.isModOrBroadcaster(data)) return;
      const now = Date.now();
      if (now - this.lastActionAt < this.cfg.actionCooldownMs) return;
      this.lastActionAt = now;
      this.triggerAction(type);
    }
    // ---- reset (settings button) ----
    resetAll() {
      Object.keys(this.state).forEach((table) => {
        Object.keys(this.state[table]).forEach((k) => delete this.state[table][k]);
      });
      this.lastSeen = {};
      this.seenRedemptions.clear();
      clearTimeout(this.hitTimer);
      this.hitTimer = null;
      this.hitQueue = [];
      this.hitPending.clear();
      this.nextHitAt = 0;
      this.lastActionAt = 0;
      this.lastStatsAt = {};
      this.lastHelpAt = 0;
      this.emoteCache.clear();
      this.pendingEmotes.clear();
      this.testWardrobe = {};
      this.seenTips.clear();
      this.lastWardrobeAt = {};
      this.world.clear();
    }
    // ---- presence ----
    touch(login) {
      this.lastSeen[login] = Date.now();
      const deer = this.world.map.get(login);
      if (deer) {
        deer.cancelLeaving();
        return;
      }
      const entry = this.state.gameState[login];
      if (entry && !this.world.pending.has(login)) this.world.spawn(Object.assign({}, entry, { login }));
    }
    sweep() {
      if (!this.cfg.inactivityMs) return;
      const now = Date.now();
      this.world.map.forEach((deer, key) => {
        if (deer.leaving) return;
        if (now - (this.lastSeen[key] || 0) > this.cfg.inactivityMs) {
          this.world.apply({ type: "USER_OFFLINE", key, exitDirection: Math.random() < 0.5 ? "left" : "right" });
        }
      });
    }
    restoreAll() {
      const now = Date.now();
      Object.keys(this.state.gameState).forEach((login) => {
        this.lastSeen[login] = now;
        this.world.spawn(Object.assign({}, this.state.gameState[login], { login }));
      });
    }
    // ---- inbound: channel point redemption ----
    onRedemption(event) {
      if (!event || !event.reward || !event.reward.title) return;
      if (event.id) {
        if (this.seenRedemptions.has(event.id)) return;
        this.seenRedemptions.add(event.id);
        if (this.seenRedemptions.size > 200) this.seenRedemptions.delete(this.seenRedemptions.values().next().value);
      }
      const login = lc(event.user_login || event.user_name);
      if (login) this.touch(login);
      const title = lc(event.reward.title).trim();
      if (this.cfg.feedTitle && title.includes(this.cfg.feedTitle)) {
        this.dropSnack();
        return;
      }
      const hit = this.commands.find(([key]) => title.includes(key));
      if (hit) hit[1](event);
    }
    // ---- inbound: chat message from StreamElements ----
    onChat(data, renderedText) {
      const login = lc(data && data.nick);
      if (!login) return;
      if (this.isBroadcaster(data)) this.broadcasterLogin = login;
      const name = data.displayName || data.nick;
      this.touch(login);
      const isReward = !!(data.tags && data.tags["custom-reward-id"]);
      this.onEmoteMessage(login, data, renderedText, isReward);
      if (isReward) return;
      const parts = String(data.text || "").trim().split(/\s+/);
      const first = lc(parts[0]);
      if (first !== "!reindeer" && first !== "!rd") return;
      const rawSub = lc(parts[1]);
      const sub = SUBCOMMAND_ALIASES[rawSub] || rawSub;
      if (sub === "change") this.handleChange(login, name, parts.slice(2).join(" "));
      else if (sub === "deletewish") this.handleDeleteWish(login);
      else if (sub === "stats") this.handleStats(login, name);
      else if (sub === "help") this.handleHelp(login, name);
      else if (sub === "hit") this.handleHit(login, name, parts[2]);
      else if (sub === "follow") this.handleFollow(login, parts[2]);
      else if (sub === "wardrobe" || sub === "equip" || sub === "unequip") {
        this.handleWardrobeCommand(login, name, sub, parts.slice(2));
      } else if (sub === "test") {
        if (lc(parts[2]) === "mythic" && this.isBroadcaster(data)) this.spawnTestMythic();
      } else if (this.chatActions[sub]) this.handleActionCommand(data, this.chatActions[sub]);
    }
    // ---- emotes: reconcile EventSub (plain text) with the SE chat message (emote metadata) ----
    emoteKey(login, text) {
      return login + "|" + text;
    }
    pruneEmotes() {
      const cutoff = Date.now() - EMOTE_WINDOW_MS;
      [this.emoteCache, this.pendingEmotes].forEach((map) => {
        map.forEach((v, k) => {
          if (v.at < cutoff) map.delete(k);
        });
      });
    }
    debugLog(...args) {
      if (this.cfg.debug) console.log("[EmoteDebug]", ...args);
    }
    onEmoteMessage(login, data, renderedText, isReward) {
      const text = normalizeMatchText(data.text);
      if (!text) return;
      this.pruneEmotes();
      const key = this.emoteKey(login, text);
      const pending = this.pendingEmotes.get(key);
      const hasEmotes = Array.isArray(data.emotes) && data.emotes.length > 0;
      const hasRenderedImg = typeof renderedText === "string" && /<img/i.test(renderedText);
      if (this.cfg.debug && (hasEmotes || hasRenderedImg || isReward || pending)) {
        const clip = (v) => {
          const j = JSON.stringify(v);
          return j && j.length > 600 ? j.slice(0, 600) + "..." : j;
        };
        this.debugLog("SE message", {
          nick: data.nick,
          text: data.text,
          rewardId: data.tags && data.tags["custom-reward-id"],
          emotes: clip(data.emotes),
          renderedText: clip(renderedText),
          matchedPendingRedemption: !!pending
        });
      }
      if (!hasEmotes && !hasRenderedImg) return;
      const fromEmotes = buildEmoteHtml(String(data.text), data.emotes);
      const html = fromEmotes || buildHtmlFromRendered(renderedText);
      if (!html) {
        this.debugLog("no usable emote in message from", login);
        return;
      }
      this.debugLog("emote html built from", fromEmotes ? "data.emotes" : "renderedText", html);
      if (pending) {
        this.pendingEmotes.delete(key);
        this.applyWishHtml(login, pending.wish, html);
      } else {
        this.emoteCache.set(key, { html, at: Date.now() });
        if (this.emoteCache.size > 300) this.emoteCache.delete(this.emoteCache.keys().next().value);
      }
    }
    // Emote HTML for a fresh wish, or null (and a pending marker) when it may still arrive.
    resolveWishHtml(login, rawInput, storedWish) {
      const text = normalizeMatchText(rawInput);
      if (!text || String(rawInput).trim().length > this.cfg.maxWishLength) return null;
      this.pruneEmotes();
      const key = this.emoteKey(login, text);
      const cached = this.emoteCache.get(key);
      if (cached) {
        this.emoteCache.delete(key);
        this.debugLog("redemption matched cached chat message for", login);
        return cached.html;
      }
      this.pendingEmotes.set(key, { at: Date.now(), wish: storedWish });
      this.debugLog("redemption waiting for chat message from", login, "key=", key);
      return null;
    }
    applyWishHtml(login, storedWish, html) {
      const entry = this.state.gameState[login];
      if (!entry || entry.wish !== storedWish) return;
      entry.wishHtml = html;
      this.persister.save();
      const deer = this.world.map.get(login);
      if (deer && deer.wish === entry.wish) deer.upgradeWishHtml(html);
    }
    // ---- wardrobe (tips) ----
    wardrobeTable(login) {
      return login === TEST_TIP_KEY ? this.testWardrobe : this.state.wardrobe;
    }
    // The user's closet { owned: [ids], equipped: { head, face, neck, back } }, sanitized against the item config.
    // The channel broadcaster automatically owns every item in WARDROBE_ITEM_IDS.
    wardrobeRecord(login, create) {
      const table = this.wardrobeTable(login);
      const isBroadcaster = this.isBroadcasterLogin(login);
      let rec = table[login];
      if (!isPlainObject(rec)) {
        if (!create) return isBroadcaster ? { owned: WARDROBE_ITEM_IDS.slice(), equipped: {} } : null;
        rec = { owned: [], equipped: {} };
        table[login] = rec;
      }
      rec.owned = isBroadcaster ? WARDROBE_ITEM_IDS.slice() : (Array.isArray(rec.owned) ? rec.owned : []).filter((id, i, a) => WARDROBE_ITEMS[id] && a.indexOf(id) === i);
      if (!isPlainObject(rec.equipped)) rec.equipped = {};
      WARDROBE_SLOTS.forEach((slot) => {
        const id = rec.equipped[slot];
        rec.equipped[slot] = id && WARDROBE_ITEMS[id] && WARDROBE_ITEMS[id].slot === slot && rec.owned.includes(id) ? id : null;
      });
      return rec;
    }
    equippedOf(login) {
      const rec = this.wardrobeRecord(login, false);
      return rec ? rec.equipped : null;
    }
    syncWardrobeEntry(login) {
      if (!this.wardrobeSync || !login || login === TEST_TIP_KEY) return;
      const rec = this.wardrobeRecord(login, false);
      if (!rec) return;
      const gs = this.state.gameState[login];
      const equipped = {};
      WARDROBE_SLOTS.forEach((slot) => {
        equipped[slot] = rec.equipped && rec.equipped[slot] || null;
      });
      this.wardrobeSync.syncOne({
        login,
        display_name: gs && gs.owner || login,
        rarity: gs && gs.rarity || "Common",
        owned: rec.owned.slice(),
        equipped
      });
    }
    saveWardrobe(login) {
      if (login === TEST_TIP_KEY) return;
      this.persister.save();
      this.syncWardrobeEntry(login);
    }
    // Tip name -> login: matches (case-insensitively) a deer on screen, a saved user, or a saved display name.
    resolveTipLogin(rawName) {
      const n = lc(rawName).trim();
      if (!n) return "";
      if (this.world.map.has(n) || this.state.gameState[n]) return n;
      let found = "";
      this.world.map.forEach((deer, key) => {
        if (!found && lc(deer.data.owner) === n) found = key;
      });
      if (found) return found;
      Object.keys(this.state.gameState).forEach((key) => {
        if (!found && lc(this.state.gameState[key].owner) === n) found = key;
      });
      return found || n;
    }
    // StreamElements tip. `isTest` = settings test button: ignores the enable checkbox, never saves.
    onTip(event, isTest) {
      if (!event || !isTest && !this.cfg.wardrobeEnabled) return;
      if (!isTest) {
        const id = event.tipId || event._id || event.providerId || event.eventId;
        if (id) {
          if (this.seenTips.has(id)) return;
          this.seenTips.add(id);
          if (this.seenTips.size > 200) this.seenTips.delete(this.seenTips.values().next().value);
        }
      }
      const amount = Number(event.amount);
      if (!Number.isFinite(amount) || amount < this.cfg.wardrobeTipMin) return;
      const rawName = String(event.name || event.username || event.displayName || "").trim().replace(/^@/, "");
      const login = isTest ? TEST_TIP_KEY : this.resolveTipLogin(rawName);
      if (!login) return;
      this.grantWardrobeItem(login, isTest ? "Test Tip" : rawName, amount);
    }
    testTip(kind) {
      const amount = kind === "ultra" ? this.cfg.wardrobeTipUltra : kind === "rare" ? this.cfg.wardrobeTipRare : this.cfg.wardrobeTipMin;
      this.onTip({ name: "Test Tip", amount }, true);
    }
    // ---- layered avatar previews (settings buttons; temporary deer, nothing saved) ----
    // Returns the on-screen test deer (spawned mid-stage in the configured rarity) and its wardrobe record,
    // which owns every registered item so any of them can be equipped.
    layerTestDeer() {
      const login = TEST_TIP_KEY;
      const rarity = this.cfg.testLayerRarity;
      this.lastSeen[login] = Date.now();
      const rec = this.wardrobeRecord(login, true);
      rec.owned = WARDROBE_ITEM_IDS.slice();
      let deer = this.world.map.get(login);
      if (!deer || deer.data.rarity !== rarity) {
        deer = this.world.spawn({ owner: "Layer Test", login, wish: "", rarity, bubbleType: "default", timestamp: Date.now() });
        deer.later(TIP_DEER_MS, () => deer.leave("right"));
        deer.x = STAGE_W / 2;
        deer.startIdle();
      }
      deer.cancelLeaving();
      return { deer, rec };
    }
    // "Test Outfit": Royal Cape + the next head item + the next face item (cycles on every press).
    testOutfit() {
      const { deer, rec } = this.layerTestDeer();
      const heads = WARDROBE_ITEM_IDS.filter((id) => WARDROBE_ITEMS[id].slot === "head");
      const faces = WARDROBE_ITEM_IDS.filter((id) => WARDROBE_ITEMS[id].slot === "face");
      const i = this.testOutfitIdx++;
      rec.equipped.neck = "royal_cape";
      rec.equipped.head = heads[i % heads.length] || null;
      rec.equipped.face = faces[i % faces.length] || null;
      deer.setGear(rec.equipped);
      deer.sayTemporary("Outfit: " + [rec.equipped.neck, rec.equipped.head, rec.equipped.face].filter(Boolean).join(" + "), "cloud", 4e3);
    }
    // Cycles one slot through its items, e.g. the next neck piece (single-layer neck items test the mask too).
    testCycleSlot(slot) {
      const { deer, rec } = this.layerTestDeer();
      const ids = WARDROBE_ITEM_IDS.filter((id) => WARDROBE_ITEMS[id].slot === slot);
      if (!ids.length) return;
      const next = ids[(ids.indexOf(rec.equipped[slot]) + 1) % ids.length];
      rec.equipped[slot] = next;
      deer.setGear(rec.equipped);
      deer.sayTemporary(slot + ": " + next, "cloud", 3e3);
    }
    testClearOutfit() {
      const { deer, rec } = this.layerTestDeer();
      WARDROBE_SLOTS.forEach((slot) => {
        rec.equipped[slot] = null;
      });
      deer.setGear(rec.equipped);
    }
    // kind: 'heart' | 'dizzy' (dizzy runs the real snowball-hit reaction without a ball)
    testEmote(kind) {
      const { deer } = this.layerTestDeer();
      if (kind === "heart") deer.startHeart();
      else deer.hit();
    }
    // Picks an unowned item: the rolled rarity first, then the tier's allowed rarities (keeps the Rare+/Ultra
    // guarantee), then anything unowned. Returns an item id, or null when the closet is complete.
    rollWardrobeItem(rec, tier, rng = Math.random) {
      const table = WARDROBE_ROLLS[tier] || WARDROBE_ROLLS.basic;
      let r = rng() * table.reduce((sum, t) => sum + t[1], 0);
      let rarity = table[table.length - 1][0];
      for (const [name, weight] of table) {
        if (r < weight) {
          rarity = name;
          break;
        }
        r -= weight;
      }
      const owned = new Set(rec.owned);
      const unowned = (rarities) => WARDROBE_ITEM_IDS.filter((id) => !owned.has(id) && (!rarities || rarities.includes(WARDROBE_ITEMS[id].rarity)));
      let pool = unowned([rarity]);
      if (!pool.length) pool = unowned(table.map((t) => t[0]));
      if (!pool.length) pool = unowned();
      return pool.length ? pick(pool) : null;
    }
    // Finds the user's deer, restoring a saved one or creating a temporary Common deer so a tipper
    // always sees feedback. Returns null while a replacement deer is about to spawn (it wears the gear itself).
    ensureWardrobeDeer(login, name) {
      this.lastSeen[login] = Date.now();
      this.touch(login);
      let deer = this.world.map.get(login);
      if (deer) {
        deer.cancelLeaving();
        return deer;
      }
      if (this.world.pending.has(login)) return null;
      deer = this.world.spawn({ owner: name, login, wish: "", rarity: "Common", bubbleType: "default", timestamp: Date.now() });
      deer.later(TIP_DEER_MS, () => deer.leave("right"));
      return deer;
    }
    // level: 'common' | 'rare' | 'ultra' | 'grand' (500+ tip or finished closet)
    celebrate(deer, level) {
      const H = deer.displayH();
      const x = deer.headX();
      const y = deer.y - H * 0.9;
      const count = { common: 6, rare: 9, ultra: 12, grand: 20 }[level] || 6;
      this.world.reactions.burst(x, y, "\u2728", count, "sparkle", "", H * 0.2, H / 96);
      if (level === "grand") {
        for (let i = 0; i < 14; i++) {
          this.world.effects.star(x + (Math.random() - 0.5) * H * 0.9, y + Math.random() * H * 0.6, deer.facing);
        }
      }
      deer.jump();
      deer.showNametag();
    }
    grantWardrobeItem(login, name, amount) {
      const tier = amount >= this.cfg.wardrobeTipUltra ? "ultra" : amount >= this.cfg.wardrobeTipRare ? "rare" : "basic";
      const rec = this.wardrobeRecord(login, true);
      const id = this.rollWardrobeItem(rec, tier);
      const item = id ? WARDROBE_ITEMS[id] : null;
      if (item) {
        rec.owned.push(id);
        rec.equipped[item.slot] = id;
        this.saveWardrobe(login);
      }
      const deer = this.ensureWardrobeDeer(login, name);
      const toast = this.world.wardrobeToast;
      const deerRarity = deer && deer.data && deer.data.rarity ? deer.data.rarity : "Common";
      if (!item) {
        if (deer) {
          this.celebrate(deer, "grand");
          if (!this.cfg.wardrobeToast.enabled) deer.sayTemporary("\u{1F451} VIP! Wardrobe complete!", "love", 6e3);
        }
        if (toast) toast.show({ user: name, itemName: "", rarity: "Ultra", ownedCount: rec.owned.length, totalCount: WARDROBE_ITEM_IDS.length, isComplete: true });
        return;
      }
      const rarityKey = lc(item.rarity);
      if (deer) {
        deer.setGear(rec.equipped);
        this.celebrate(deer, tier === "ultra" ? "grand" : rarityKey);
        if (!this.cfg.wardrobeToast.enabled) deer.sayTemporary("\u{1F381} Unlocked " + item.name + "!", "cloud", 6e3);
      }
      if (toast) {
        toast.show({
          user: name,
          itemName: item.name,
          itemId: id,
          assets: this.world.assets,
          deerRarity,
          rarity: item.rarity,
          ownedCount: rec.owned.length,
          totalCount: WARDROBE_ITEM_IDS.length,
          isComplete: false
        });
      }
    }
    // Formats a compact wardrobe slot count summary for `!reindeer wardrobe`.
    formatWardrobeSummary(displayName, owned) {
      const counts = [];
      WARDROBE_SLOTS.forEach((slot) => {
        const n = owned.filter((id) => WARDROBE_ITEMS[id] && WARDROBE_ITEMS[id].slot === slot).length;
        if (n > 0) counts.push(cap(slot) + ": " + n);
      });
      return "@" + displayName + " Wardrobe (" + owned.length + "/" + WARDROBE_ITEM_IDS.length + ") | " + counts.join(" \u2022 ") + " \u2014 View items: !reindeer wardrobe <head|face|neck|back>";
    }
    // Formats one wardrobe slot's owned items numbered 1..N per slot, with ★ on the equipped item.
    formatWardrobeSlot(displayName, slot, slotItems, equippedId) {
      const entries = slotItems.map((id, i) => {
        const mark = id === equippedId ? "\u2605" : "";
        return i + 1 + ". " + mark + id.replace(/_/g, " ");
      });
      const prefix = "@" + displayName + " " + cap(slot) + " (" + slotItems.length + "): ";
      const suffix = " \u2014 Equip: !reindeer equip " + slot + " <number> or <name>";
      const single = prefix + entries.join(" \u2022 ") + suffix;
      if (single.length <= 500 || entries.length <= 1) return single;
      const first = [];
      const second = [];
      entries.forEach((entry) => {
        const candidate = prefix + first.concat(entry).join(" \u2022 ");
        if (!second.length && (!first.length || candidate.length <= 500)) first.push(entry);
        else second.push(entry);
      });
      if (!second.length) return single;
      return [
        prefix + first.join(" \u2022 "),
        "@" + displayName + " " + second.join(" \u2022 ") + suffix
      ];
    }
    // !reindeer equip <slot> <number> | <item_id> | !reindeer unequip <head|face|neck|back|all> | !reindeer wardrobe [slot]
    handleWardrobeCommand(login, name, cmd, args) {
      if (!this.cfg.wardrobeEnabled) return;
      const rec = this.wardrobeRecord(login, this.isBroadcasterLogin(login) && cmd !== "wardrobe");
      let deer = this.world.map.get(login);
      if (!deer && rec && rec.owned.length) deer = this.ensureWardrobeDeer(login, name);
      if (!deer) return;
      if (cmd === "wardrobe") {
        const now = Date.now();
        if (now - (this.lastWardrobeAt[login] || 0) < this.cfg.statsCooldownMs) return;
        this.lastWardrobeAt[login] = now;
        deer.jump();
        deer.showNametag();
        if (!rec || !rec.owned.length) {
          if (this.bot && this.bot.isConfigured()) {
            this.bot.send("@" + name + " No outfits yet \u2014 tips unlock accessories!");
          } else {
            deer.sayTemporary("No outfits yet - tips unlock accessories!", "cloud", 1e4);
          }
          return;
        }
        if (this.bot && this.bot.isConfigured()) {
          const rawSlot = lc(args[0]).trim();
          const slot = resolveWardrobeSlot(rawSlot);
          if (!rawSlot) {
            this.bot.send(this.formatWardrobeSummary(name, rec.owned));
          } else if (slot) {
            const slotItems = ownedItemsForSlot(rec.owned, slot);
            if (!slotItems.length) {
              this.bot.send("@" + name + " No " + slot + " items unlocked yet.");
            } else {
              this.bot.send(this.formatWardrobeSlot(name, slot, slotItems, rec.equipped[slot]));
            }
          } else {
            this.bot.send("@" + name + " Use: !reindeer wardrobe [head|face|neck|back]");
          }
          return;
        }
        this.world.showWardrobeCard({
          user: name,
          owned: rec.owned,
          equipped: rec.equipped,
          totalCount: WARDROBE_ITEM_IDS.length
        });
        return;
      }
      if (cmd === "equip") {
        const chunks = args.join(" ").split(",").map((s) => s.trim()).filter(Boolean);
        if (!chunks.length) {
          deer.sayTemporary("Use: !reindeer equip <slot> <number> or <name>", "cloud", 4e3);
          return;
        }
        const equippedItems = [];
        let firstMissing = "";
        let sawBareNumber = false;
        chunks.forEach((chunk) => {
          const parts = chunk.split(/\s+/);
          const first = lc(parts[0]).trim();
          const second = String(parts[1] || "").trim();
          if (parts.length === 1 && /^\d+$/.test(first)) {
            sawBareNumber = true;
            return;
          }
          let id = "";
          let missingLabel = "";
          const slot = resolveWardrobeSlot(first);
          if (slot && parts.length === 2 && /^\d+$/.test(second)) {
            const slotItems = rec ? ownedItemsForSlot(rec.owned, slot) : [];
            const num = parseInt(second, 10);
            id = num >= 1 && num <= slotItems.length ? slotItems[num - 1] : "";
            missingLabel = slot + " " + second;
          } else {
            id = lc(parts.join("_")).replace(/[\s-]+/g, "_");
            missingLabel = id;
          }
          const item = WARDROBE_ITEMS[id];
          if (item && rec && rec.owned.includes(id)) {
            rec.equipped[item.slot] = id;
            equippedItems.push(item);
          } else if (!firstMissing && missingLabel) {
            firstMissing = missingLabel;
          }
        });
        if (!equippedItems.length) {
          if (sawBareNumber && !firstMissing) {
            deer.sayTemporary("Use: !reindeer equip <slot> <number> or <name>", "cloud", 4e3);
          } else if (firstMissing) {
            deer.sayTemporary("Not unlocked: " + firstMissing, "cloud", 4e3);
          }
          return;
        }
        this.saveWardrobe(login);
        deer.setGear(rec.equipped);
        this.celebrate(deer, "common");
        const msg = equippedItems.length === 1 ? "Equipped " + equippedItems[0].name + "!" : "Equipped " + equippedItems.length + " items!";
        deer.sayTemporary(msg, "cloud", 3e3);
        return;
      }
      const rawWhich = lc(args[0]).trim();
      const which = rawWhich === "all" ? "all" : resolveWardrobeSlot(rawWhich);
      if (!rec || !which) {
        deer.sayTemporary("Use: !reindeer unequip head|face|neck|back|all", "cloud", 4e3);
        return;
      }
      WARDROBE_SLOTS.forEach((slot) => {
        if (which === "all" || which === slot) rec.equipped[slot] = null;
      });
      this.saveWardrobe(login);
      deer.setGear(rec.equipped);
      deer.sayTemporary("Outfit updated!", "cloud", 3e3);
    }
    // ---- handlers ----
    userOf(event) {
      const login = lc(event.user_login || event.user_name);
      return { login, name: event.user_name || event.user_login || login };
    }
    cleanInput(text) {
      return stripInvisible(text).trim().slice(0, this.cfg.maxWishLength);
    }
    unlockRarity(login, rarity) {
      const list = this.state.collection[login] || (this.state.collection[login] = []);
      if (!list.includes(rarity)) list.push(rarity);
    }
    handleSpawn(event) {
      const { login, name } = this.userOf(event);
      if (!login) return;
      this.touch(login);
      const input = this.cleanInput(event.user_input);
      const result = rollGacha(this.state.gachaHistory, login);
      const owned = this.state.collection[login] || [];
      const best = owned.reduce((m, r) => Math.max(m, RARITY_SCORE[r] || 0), 0);
      const score = RARITY_SCORE[result.rarity] || 0;
      const current = this.state.gameState[login];
      this.unlockRarity(login, result.rarity);
      if (current && score <= best) {
        this.persister.save();
        this.world.apply({ type: "DUPLICATE", key: login });
        return;
      }
      const payload = {
        owner: name,
        login,
        wish: input,
        wishHtml: this.resolveWishHtml(login, event.user_input, input),
        rarity: result.rarity,
        bubbleType: analyzeWish(input),
        timestamp: Date.now()
      };
      this.state.gameState[login] = payload;
      this.persister.save();
      if (this.state.wardrobe[login] || this.isBroadcasterLogin(login)) this.syncWardrobeEntry(login);
      this.world.apply({ type: "SPAWN", key: login, data: payload, isUpgrade: !!current });
    }
    handleFindDeer(event) {
      const { login } = this.userOf(event);
      if (!login) return;
      this.touch(login);
      const entry = this.state.gameState[login];
      this.world.apply({ type: "FIND_DEER", key: login, wish: entry ? entry.wish : null });
    }
    handleWish(event) {
      const { login } = this.userOf(event);
      if (!login) return;
      this.touch(login);
      const wish = this.cleanInput(event.user_input);
      const entry = this.state.gameState[login];
      if (!entry) return;
      if (!wish) {
        this.world.apply({ type: "WISH_EMPTY", key: login });
        return;
      }
      entry.wish = wish;
      entry.wishHtml = this.resolveWishHtml(login, event.user_input, wish);
      entry.bubbleType = analyzeWish(wish);
      this.persister.save();
      this.world.apply({ type: "WISH", key: login, wish, wishHtml: entry.wishHtml, bubbleType: entry.bubbleType });
    }
    handleChange(login, name, rawRarity) {
      const wanted = lc(rawRarity).trim();
      if (!wanted) return;
      const target = cap(wanted);
      if (!RARITIES.includes(target)) return;
      const owned = this.state.collection[login] || [];
      if (!owned.includes(target)) {
        this.world.apply({ type: "SWITCH_DEER", key: login, success: false, targetRarity: target });
        return;
      }
      const current = this.state.gameState[login];
      const payload = {
        owner: current ? current.owner : name,
        login,
        wish: current ? current.wish : this.cfg.msg.comeback,
        wishHtml: current ? current.wishHtml || null : null,
        rarity: target,
        bubbleType: current ? current.bubbleType : "default",
        timestamp: Date.now()
      };
      this.state.gameState[login] = payload;
      this.persister.save();
      if (this.state.wardrobe[login] || this.isBroadcasterLogin(login)) this.syncWardrobeEntry(login);
      this.world.apply({
        type: "SWITCH_DEER",
        key: login,
        success: true,
        data: payload,
        exitDirection: Math.random() < 0.5 ? "left" : "right"
      });
    }
    handleHelp(login, name) {
      const now = Date.now();
      if (now - this.lastHelpAt < this.cfg.statsCooldownMs) return;
      this.lastHelpAt = now;
      const deer = this.world.map.get(login);
      if (this.bot && this.bot.isConfigured()) {
        if (deer) {
          deer.jump();
          deer.showNametag();
        }
        if (this.cfg.docsUrl) {
          this.bot.send("@" + name + " \u{1F98C} View all Reindeer commands, rarities, and wardrobe items here: " + this.cfg.docsUrl);
          return;
        }
        let msg = "@" + name + " \u{1F98C} Commands: !reindeer stats \u2022 change <rarity> \u2022 deletewish \u2022 hit [user] \u2022 follow [user]";
        if (!this.cfg.actionModOnly) msg += " \u2022 left/right/jump/zero";
        if (this.cfg.wardrobeEnabled) {
          msg += " | \u{1F380} Wardrobe: !reindeer wardrobe [head|face|neck|back] \u2022 equip <slot> <#> or <name> \u2022 unequip <slot|all>";
        }
        this.bot.send(msg);
        return;
      }
      if (deer) {
        deer.jump();
        deer.showNametag();
        if (this.cfg.docsUrl) {
          deer.sayTemporary("Guide: " + this.cfg.docsUrl, "cloud", 1e4);
          return;
        }
        let shortHelp = "!reindeer stats | change | deletewish | hit | follow";
        if (this.cfg.wardrobeEnabled) shortHelp += " | wardrobe | equip | unequip";
        deer.sayTemporary(shortHelp, "cloud", 1e4);
      }
    }
    handleStats(login, name) {
      const deer = this.world.map.get(login);
      if (!deer) return;
      const now = Date.now();
      if (now - (this.lastStatsAt[login] || 0) < this.cfg.statsCooldownMs) return;
      this.lastStatsAt[login] = now;
      const history = this.state.gachaHistory[login] || {};
      const owned = (this.state.collection[login] || []).filter((r) => RARITIES.includes(r));
      const values = {
        rolls: history.totalRolls || 0,
        collected: new Set(owned).size,
        pityLeft: Math.max(0, GACHA.FIVE_STAR.HARD_PITY - (history.pity5 || 0))
      };
      const text = this.cfg.msg.stats.replace(/\{(rolls|collected|pityLeft)\}/g, (m, k) => values[k]);
      if (this.bot && this.bot.isConfigured()) {
        deer.jump();
        deer.showNametag();
        const displayName = name || deer.data && deer.data.owner || login;
        this.bot.send("@" + displayName + " " + text);
        return;
      }
      this.world.apply({ type: "STATS", key: login, text });
    }
    handleDeleteWish(login) {
      const entry = this.state.gameState[login];
      this.world.apply({ type: "DELETE_WISH", key: login });
      if (entry) {
        entry.wish = null;
        entry.wishHtml = null;
        entry.bubbleType = "default";
        this.persister.save();
      }
    }
  };

  // streamelements/src/main.js
  var started = false;
  var logic = null;
  var sfx = null;
  var persisterRef = null;
  var statusRef = null;
  var storeKeyRef = "";
  var allowSaving = false;
  var wardrobeSyncRef = null;
  var broadcasterLoginRef = "";
  var fieldDataRef = {};
  var queuedEvents = [];
  var queuedTips = [];
  var queuedRaids = [];
  function fitStage() {
    const stage = document.getElementById("stage");
    if (!stage) return;
    if (!(window.innerWidth > 0) || !(window.innerHeight > 0)) return;
    const scale = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H);
    stage.style.transform = "scale(" + scale + ")";
  }
  function makeStatusSetter(cfg) {
    const badge = document.getElementById("status");
    let note = "";
    const render = (state, detail) => {
      if (!badge || !cfg.debug) return;
      badge.hidden = false;
      badge.className = state === "error" || note ? "error" : "";
      badge.textContent = "EventSub: " + state + (detail ? " - " + detail : "") + (note ? " | " + note : "");
    };
    render.setNote = (text) => {
      note = text;
      render("starting");
    };
    let flashTimer = null;
    render.flash = (text, isError) => {
      if (!badge) return;
      badge.hidden = false;
      badge.className = isError ? "error" : "";
      badge.textContent = text;
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        if (!cfg.debug) badge.hidden = true;
      }, 5e3);
    };
    return render;
  }
  async function init(detail) {
    if (started) return;
    started = true;
    fieldDataRef = detail.fieldData || {};
    const cfg = buildConfig(detail.fieldData || {});
    sfx = new SoundFx(cfg);
    let isEditor = !!(detail.overlay && detail.overlay.isEditorMode);
    try {
      const status = await SE_API.getOverlayStatus();
      if (status && status.isEditorMode) isEditor = true;
    } catch (err) {
    }
    const isPrimary = cfg.isPrimary && !isEditor;
    const stage = document.getElementById("stage");
    stage.style.setProperty("--bubble-font-size", cfg.bubbleFontSize + "px");
    fitStage();
    window.addEventListener("resize", fitStage);
    if (typeof ResizeObserver === "function") new ResizeObserver(fitStage).observe(document.documentElement);
    const setStatus = makeStatusSetter(cfg);
    const assets = new Assets(cfg);
    const bot = new ChatBot(cfg, isPrimary);
    const [loaded] = await Promise.all([loadState(cfg.storeKey), assets.load(), bot.loadStoredTokens()]);
    const state = loaded.state;
    if (!loaded.ok) setStatus.setNote("could not read saved data - saving disabled");
    let fxLayer = document.getElementById("fx-layer");
    if (!fxLayer) {
      fxLayer = document.createElement("div");
      fxLayer.id = "fx-layer";
      stage.appendChild(fxLayer);
    }
    const makeLayer = (id) => {
      let layer = document.getElementById(id);
      if (!layer) {
        layer = document.createElement("div");
        layer.id = id;
        stage.appendChild(layer);
      }
      return layer;
    };
    const world = new World({
      deer: document.getElementById("reindeer-layer"),
      tags: document.getElementById("tag-layer"),
      bubbles: document.getElementById("bubble-container"),
      fx: fxLayer,
      snacks: makeLayer("snack-layer"),
      icons: makeLayer("icon-layer"),
      snow: makeLayer("snow-layer"),
      toastOverlay: (() => {
        let overlay = document.getElementById("toast-overlay");
        if (!overlay) {
          overlay = document.createElement("div");
          overlay.id = "toast-overlay";
          document.body.appendChild(overlay);
        }
        return overlay;
      })(),
      emotes: makeLayer("fx-emotes")
      // topmost effects layer (dizzy stars)
    }, cfg, assets, sfx);
    const persister = createPersister(cfg.storeKey, isPrimary && loaded.ok, state);
    persisterRef = persister;
    statusRef = setStatus;
    storeKeyRef = cfg.storeKey;
    allowSaving = isPrimary;
    const broadcasterLogin = lc(detail.channel && detail.channel.username).trim();
    const wardrobeSync = new WardrobeSync(cfg, isPrimary);
    wardrobeSyncRef = wardrobeSync;
    broadcasterLoginRef = broadcasterLogin;
    logic = new GameLogic(state, world, cfg, persister, broadcasterLogin, bot, wardrobeSync);
    if (cfg.restoreOnLoad || isEditor) logic.restoreAll();
    let last = performance.now();
    const tick = (now) => {
      const delta = Math.min((now - last) / 16.667, MAX_DELTA);
      last = now;
      world.update(delta);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setInterval(() => logic.sweep(), SWEEP_INTERVAL_MS);
    queuedEvents.splice(0).forEach((item) => logic.onChat(item.data, item.rendered));
    queuedTips.splice(0).forEach((tip) => logic.onTip(tip, false));
    queuedRaids.splice(0).forEach((item) => logic.onRaid(item.event, item.isTest));
    if (isPrimary) {
      if (cfg.broadcasterId && cfg.clientId && cfg.token) {
        const client = new EventSubClient({
          broadcasterId: cfg.broadcasterId,
          clientId: cfg.clientId,
          token: cfg.token,
          onRedemption: (event) => logic.onRedemption(event),
          onStatus: setStatus
        });
        client.start();
      } else {
        console.error("[Reindeer] Broadcaster ID, Client ID and OAuth token are required for channel point redemptions.");
        setStatus("error", "missing Broadcaster ID / Client ID / OAuth token");
      }
    } else {
      setStatus("idle", isEditor ? "editor preview does not connect" : "not the primary instance");
    }
  }
  async function exportBackup() {
    try {
      if (!logic) {
        console.warn("[Reindeer] Backup ignored: widget has not finished loading.");
        return;
      }
      let source = null;
      try {
        const saved = await SE_API.store.get(storeKeyRef);
        if (isPlainObject(saved)) source = saved;
      } catch (err) {
      }
      if (!source) source = logic.state;
      const backup = buildBackup(source, storeKeyRef);
      const json = JSON.stringify(backup, null, 2);
      try {
        const d = /* @__PURE__ */ new Date();
        const p = (n) => String(n).padStart(2, "0");
        const name = "reindeer-backup-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + ".json";
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
          } catch (e) {
          }
        }, 1500);
      } catch (err) {
        console.warn("[Reindeer] Backup download blocked", err);
      }
      try {
        console.log(JSON.stringify(backup));
      } catch (err) {
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(json).catch((err) => console.warn("[Reindeer] Backup clipboard blocked", err));
        }
      } catch (err) {
        console.warn("[Reindeer] Backup clipboard unavailable", err);
      }
      if (statusRef) statusRef.flash("Backup exported (download / console / clipboard).", false);
    } catch (err) {
      console.error("[Reindeer] Backup failed", err);
      if (statusRef) statusRef.flash("Backup failed - see the console.", true);
    }
  }
  function resetAllData() {
    if (!logic || !persisterRef) {
      console.warn("[Reindeer] Reset ignored: widget has not finished loading.");
      return;
    }
    logic.resetAll();
    persisterRef.reset(allowSaving).then(() => {
      console.info("[Reindeer] All data reset.");
      statusRef.flash("Reindeer data reset: saved data wiped.", false);
    }).catch((err) => {
      console.error("[Reindeer] Reset failed to write the store", err);
      statusRef.flash("Reset cleared the screen but saving the empty data failed.", true);
    });
  }
  function restoreBackup() {
    if (!logic || !persisterRef) {
      console.warn("[Reindeer] Restore ignored: widget has not finished loading.");
      return;
    }
    const fail = (msg) => {
      console.warn("[Reindeer] Restore: " + msg);
      if (statusRef) statusRef.flash("Restore: " + msg, true);
    };
    if (fieldDataRef.restoreConfirm !== true) return fail('tick "Yes, overwrite all data" first.');
    let tables;
    try {
      tables = parseBackup(fieldDataRef.restoreJson || "");
    } catch (err) {
      return fail(err.message + ".");
    }
    logic.resetAll();
    Object.keys(tables).forEach((t) => Object.assign(logic.state[t], tables[t]));
    persisterRef.write(JSON.parse(JSON.stringify(logic.state)), allowSaving).then(() => {
      logic.restoreAll();
      console.info("[Reindeer] Backup restored.");
      statusRef.flash("Backup restored: " + Object.keys(tables.gameState).length + " reindeer, " + Object.keys(tables.wardrobe).length + " wardrobes.", false);
    }).catch((err) => {
      console.error("[Reindeer] Restore failed to write the store", err);
      statusRef.flash("Restore loaded on screen but saving failed.", true);
    });
  }
  async function syncAllWardrobe() {
    if (!logic || !wardrobeSyncRef) {
      console.warn("[WardrobeSync] Sync ignored: widget has not finished loading.");
      return;
    }
    if (!wardrobeSyncRef.hasCredentials()) {
      if (statusRef) statusRef.flash("Supabase sync not configured.", true);
      return;
    }
    if (statusRef) statusRef.flash("Syncing all wardrobe data to Supabase...", false);
    const res = await wardrobeSyncRef.syncAll(logic.state, broadcasterLoginRef);
    if (res.ok) {
      if (statusRef) statusRef.flash("Synced " + res.count + " wardrobe record(s) to Supabase.", false);
    } else {
      if (statusRef) statusRef.flash("Supabase sync failed: " + (res.error || "unknown error"), true);
    }
  }
  window.addEventListener("onWidgetLoad", (obj) => {
    init(obj.detail);
  });
  var withLogic = (fn) => () => {
    if (logic) fn(logic);
  };
  var BUTTON_ACTIONS = [
    // SFX previews: sound only (ignores the sfxEnabled checkbox); no spawn, particles, stats or pity.
    ["testEpicSfx", "Play Epic Sound", () => {
      if (sfx) sfx.play("Epic", true);
    }],
    ["testMythicSfx", "Play Mythic Sound", () => {
      if (sfx) sfx.play("Mythic", true);
    }],
    ["resetDataBtn", "resetAllData", resetAllData],
    ["testMythicBtn", "testSpawnMythic", withLogic((l) => l.spawnTestMythic())],
    ["testDropSnack", "Drop Random Snack", withLogic((l) => l.dropSnack())],
    // OBS / editor test: no gacha, no saving
    ["exportBackup", "Export Backup JSON", exportBackup],
    ["restoreBackup", "Restore Backup JSON", restoreBackup],
    ["testToastBtn", "testToast", withLogic((l) => l.world.toast("Sender", "Target", false))],
    // sample toast only, no snowball
    ["testFollowTrainBtn", "testFollowTrain", withLogic((l) => l.testFollowTrain())],
    ["testHitBtn", "testHitSnowball", withLogic((l) => l.testHit())],
    // random deer, immediate, no queue
    ["testDodgeBtn", "testSnowDodge", withLogic((l) => l.testSnow("dodge"))],
    ["testCritBtn", "testSnowCrit", withLogic((l) => l.testSnow("crit"))],
    ["testFreezeBtn", "testSnowFreeze", withLogic((l) => l.testFreeze())],
    ["testOutfitBtn", "testOutfit", withLogic((l) => l.testOutfit())],
    ["testNeckBtn", "testNeckNext", withLogic((l) => l.testCycleSlot("neck"))],
    ["testHeartBtn", "testEmoteHeart", withLogic((l) => l.testEmote("heart"))],
    ["testDizzyBtn", "testEmoteDizzy", withLogic((l) => l.testEmote("dizzy"))],
    ["testClearOutfitBtn", "testClearOutfit", withLogic((l) => l.testClearOutfit())],
    ["testTip20", "testTip20", withLogic((l) => l.testTip("basic"))],
    // wardrobe previews: temporary deer, nothing saved
    ["testTip150", "testTip150", withLogic((l) => l.testTip("rare"))],
    ["testTip500", "testTip500", withLogic((l) => l.testTip("ultra"))],
    ["testRaidBtn", "testRaidParade", withLogic((l) => l.testRaid())],
    ["syncWardrobeBtn", "syncAllWardrobe", syncAllWardrobe]
  ];
  window.addEventListener("onEventReceived", (obj) => {
    const d = obj.detail;
    if (d && d.listener === "event:test" && d.event && d.event.listener === "widget-button") {
      const entry = BUTTON_ACTIONS.find(([field, value]) => d.event.field === field || d.event.value === value);
      if (entry) entry[2]();
      return;
    }
    if (d && (d.listener === "raid-latest" || d.listener === "event:test" && d.event && d.event.listener === "raid-latest") && d.event) {
      const isTest = d.listener === "event:test";
      if (logic) logic.onRaid(d.event, isTest);
      else queuedRaids.push({ event: d.event, isTest });
      return;
    }
    if (d && d.listener === "tip-latest" && d.event) {
      if (logic) logic.onTip(d.event, false);
      else queuedTips.push(d.event);
      return;
    }
    if (!d || d.listener !== "message" || !d.event || !d.event.data) return;
    if (logic) logic.onChat(d.event.data, d.event.renderedText);
    else queuedEvents.push({ data: d.event.data, rendered: d.event.renderedText });
  });
})();
