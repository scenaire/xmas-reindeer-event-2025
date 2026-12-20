/* Xmas Reindeer Gacha - StreamElements Custom Widget (JS tab)
 * 100% client-side: Twitch EventSub WebSocket + StreamElements chat + SE_API.store.
 * Rendering is plain DOM + requestAnimationFrame (no PixiJS, no external scripts).
 *
 * CHEAT SHEET
 * Chat commands (case-insensitive):
 *   !reindeer change <rarity>   switch to a rarity you own (common|uncommon|rare|epic|mythic)
 *   !reindeer deletewish        delete your wish bubble
 *   !reindeer stats             show your rolls, collection and rolls left until 5-star pity (per-user cooldown)
 *   !reindeer left | right      all reindeer run off-screen left / right   (cooldown applies)
 *   !reindeer jump              all reindeer jump                          (cooldown applies)
 *   !reindeer zero              zero gravity for everyone                  (cooldown applies)
 *   !reindeer hit <@user>       throw a snowball at that user's reindeer (queued: one throw per 5s, 1 pending per sender)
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
 *   and auto-equips it; slots: head / neck / back. Tips below wardrobeTipRare roll Common 88 / Rare 10 / Ultra 2,
 *   wardrobeTipRare+ roll Rare 75 / Ultra 25, wardrobeTipUltra+ is a guaranteed Ultra plus a big celebration.
 *   !equip <item_id> | !unequip <head|neck|back|all> | !wardrobe   (per-user, saved in SE_API.store)
 *   "Test Tip" settings buttons preview unlocks on a temporary deer without saving anything.
 * Snowballs: the target must have a reindeer on screen (leading @ ignored, case-insensitive), otherwise the
 *   command is silently ignored. The ball flies from the sender's deer (or a screen edge) along an arc that
 *   tracks the target, then the target is dizzy for 2.5s (movement paused, shake, orbiting stars).
 *   deer.emotion = 'normal' | 'dizzy' | 'happy' is the hook for future modular face layers (eye_dizzy).
 *   "Test Hit (Snowball)" settings button throws one right away at a random deer (bypasses the queue).
 * Settings buttons: "Reset All Data" wipes saved data and clears the screen;
 *   "Test Spawn Mythic" spawns the same temporary test deer (aura + star trail check).
 *   "Test Epic SFX" / "Test Mythic SFX" only play the sound (works even with SFX disabled).
 * Sound effects: a freshly rolled Epic / Mythic deer (and the Mythic test spawn) plays a sound
 *   when sfxEnabled is on. Restoring saved deer, switching rarity and re-entering are silent.
 */
(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Constants
  // ---------------------------------------------------------------------------
  const STAGE_W = 1920;
  const STAGE_H = 1080;
  const GROUND_Y = 1030;
  const GRAVITY = 0.6;
  const JUMP_FORCE = -12;
  const ANIM_SPEED = 0.1;          // frames advanced per 60 fps tick
  const MAX_DELTA = 3;             // clamp so a throttled tab never teleports deer
  const EXIT_ANIM_MS = 2000;       // time a deer runs off-screen before it is replaced/removed
  const SWEEP_INTERVAL_MS = 15000; // inactivity check interval
  const SAVE_DEBOUNCE_MS = 2000;
  const EMOTE_WINDOW_MS = 5000;     // max gap between the EventSub redemption and the SE chat message
  const MAX_PARTICLES = 60;         // hard cap on live Mythic trail particles (OBS safety)
  const STAR_GLYPHS = ['\u2726', '\u2727', '\u22c6', '\u00b7']; // star glyphs: 4-point, outline, small, dot
  const STAR_COLORS = ['#fff4c2', '#ffe080', '#98e8ff', '#ffc4e1', '#ffffff'];
  // The test deer lives only on screen. Its key cannot be a Twitch login ("!" and "-" are not allowed
  // in logins), so it can never collide with a viewer or end up in the saved tables.
  const TEST_KEY = '!test-mythic';
  const TEST_DEER_MS = 120000;      // the test deer walks off by itself after 2 minutes
  const EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws';
  const HELIX_SUBSCRIPTIONS = 'https://api.twitch.tv/helix/eventsub/subscriptions';
  const REDEMPTION_TYPE = 'channel.channel_points_custom_reward_redemption.add';

  // ---- Feed / Snack Drop ----
  // Snack catalog. Each snack is { glyph } (emoji today). To switch to 16x16 pixel art later, add an
  // `img` https URL to a snack, e.g. { glyph: '🥕', img: 'https://.../carrot.png' }; when `img` is
  // set it is drawn (pixelated) instead of the emoji. `weight` values are percentages (sum = 100).
  const SNACK_TIERS = [
    { id: 'common', weight: 65, sfx: 'common', snacks: [{ glyph: '🥕' }, { glyph: '🍎' }, { glyph: '🍪' }] },
    { id: 'uncommon', weight: 25, sfx: 'uncommon', snacks: [{ glyph: '🍬' }, { glyph: '🧁' }, { glyph: '🍩' }] },
    { id: 'rare', weight: 8, sfx: 'rare', snacks: [{ glyph: '✨' }, { glyph: '☕' }] }, // golden treat, hot cocoa
    { id: 'troll', weight: 2, sfx: 'troll', snacks: [{ glyph: '🍋' }, { glyph: '🌶️' }] }
  ];
  const SNACK_SIZE = 36;             // px box of one snack (16x16 art is drawn at 2x+ with pixelated scaling)
  const SNACK_GRAVITY = 0.5;         // px/frame^2 while falling
  const SNACK_BOUNCES = 2;           // small bounces after the first impact
  const SNACK_EAT_RADIUS = 28;       // horizontal distance at which a deer eats a landed snack
  const SNACK_CHASE_SPEED = 3.5;     // px/frame; the SAME for every rarity so chases stay fair
  const SNACK_NOTICE_MIN_MS = 100;   // random reaction delay before a deer starts chasing
  const SNACK_NOTICE_MAX_MS = 300;
  const SNACK_POLL_MS = 250;         // how often idle/wandering deer look for snacks
  const SNACK_EMPTY_STAGE_MS = 8000; // an uneaten snack with no deer on screen fades after this long
  const SNACK_MAX_LIFE_MS = 60000;   // hard lifetime after landing (e.g. everyone is floating)
  const SNACK_FADE_MS = 450;
  const SNACK_MISSED_MS = 1000;      // "beaten to it" pause with a sweat drop
  // Reaction icon layout, as fractions of the deer's DISPLAYED size (sprite size x rarity scale x Giant Mode),
  // so icons keep the same pixel density as the sprite. Tune these if your sprite art differs.
  const ICON_HEAD_X = 0.18;          // head centre, forward of the body centre (toward the snout)
  const ICON_SWEAT_X = 0.08;         // sweat drop: back side of the head (head centre minus 0.10), toward the facing side
  const ICON_SWEAT_Y = 0.78;         // sweat drop height on the temple (fraction of displayed height above the feet)
  const ICON_TOP_Y = 0.92;           // hearts and "!" start near the top of the head / antlers
  const ICON_SWEAT_SIZE = 0.27;      // droplet height = 27% of the deer's displayed height
  const ICON_HEART_SIZE = 0.2;
  const ICON_BANG_SIZE = 0.28;
  const SWEAT_DRIP_PX = 8;           // manga drip: slides down this far while fading
  const SWEAT_MAX_PER_SNACK = 3;     // sweat drops per eaten snack (the closest losers win the icon)
  const SWEAT_COOLDOWN_MS = 5000;    // per-deer cooldown before it may show a sweat drop again
  const SWEAT_MAX_ON_SCREEN = 8;     // concurrent sweat drops allowed on screen (large herds stay clean)
  const SNACK_STATES = new Set(['chasing', 'snack_pause', 'zoomies']);
  const BUFF_RUSH = { ms: 5000, speedMul: 1.8 };   // Sugar Rush (Uncommon)
  const BUFF_GIANT = { ms: 10000, scale: 1.5 };    // Giant Mode (Rare); the multiplier is assigned, never stacked
  const ZOOMIES_MS = 3000;
  const ZOOMIES_SPEED = 9;
  const MAX_REACTION_FX = 40;        // hard cap on live floating hearts / sparkles (OBS safety)

  // ---- Snowball (!reindeer hit) ----
  const SNOW_INTERVAL_MS = 5000;     // spacing between queued throws
  const SNOW_FLIGHT_MIN_MS = 500;
  const SNOW_FLIGHT_MAX_MS = 700;
  const SNOW_ARC_PX = 140;           // arc height of a normal throw
  const SNOW_SELF_ARC_PX = 420;      // high lob when you hit yourself
  const SNOW_BALL_PX = 24;           // 8x8 pixel art drawn at 3x
  const SNOW_DIZZY_MS = 2500;
  const SNOW_SHAKE_MS = 400;
  const SNOW_SHAKE_PX = 6;
  const SNOW_PARTICLES_MIN = 6;
  const SNOW_PARTICLES_MAX = 10;
  const SNOW_PARTICLE_GRAVITY = 0.25; // px/frame^2 at 60 fps
  const SNOW_MAX_PARTICLES = 120;     // hard cap (OBS safety)
  const SNOW_MAX_BALLS = 12;          // queued throws are 5s apart, so this only guards test-button spam
  const SNOW_POLL_MS = 250;
  // 8x8 snowball and 5x5 star pixel art, as crisp SVG data URIs (drawn with image-rendering: pixelated).
  const pixelUri = (rows, colors) => {
    let body = '';
    rows.forEach((row, y) => [...row].forEach((c, x) => {
      if (colors[c]) body += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="' + colors[c] + '"/>';
    }));
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
      rows[0].length + ' ' + rows.length + '" shape-rendering="crispEdges">' + body + '</svg>');
  };
  const SNOW_BALL_URI = pixelUri(
    ['..dddd..', '.dwwwwd.', 'dwwwwwid', 'dwwwwiid', 'dwwwiiid', 'dwiiiiid', '.diiiid.', '..dddd..'],
    { w: '#ffffff', i: '#cfe8ff', d: '#8fb9e6' });
  const SNOW_STAR_URI = pixelUri(['..y..', '.yyy.', 'yyoyy', '.yyy.', '.y.y.'], { y: '#ffe14a', o: '#ffffff' });

  // ---- Wardrobe (tip accessories) ----
  // Each item: { slot, rarity, name, glyph | svg, imageUrl, frames, fps, layer, fx }.
  // Three asset modes, no code changes needed to switch:
  //  1. Placeholder (default): `glyph` (emoji) or `svg` data URI, anchored per slot (see .gear-ph-* in CSS).
  //  2. imageUrl = https URL of a single-frame 48x48 PNG, or an animated GIF / WebP: drawn over the WHOLE deer
  //     frame so it lines up with the sprite automatically.
  //  3. imageUrl + frames (> 1) + fps = horizontal sprite sheet (frames side by side, each 48x48): drawn
  //     pixelated and stepped with CSS steps() animation.
  //  - layer: 'front' (default; in front of the .sprite) or 'behind' (behind the .sprite).
  //  - fx: Ultra-only CSS animation: 'flutter' (wings) | 'float' (halo) | 'shimmer' (crown). Ignored on other rarities.
  // Local stacking inside one deer: behind < .sprite < back < neck < head (all below name tags and bubbles).
  const svgUri = (body) => 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" shape-rendering="crispEdges">' + body + '</svg>');
  const WARDROBE_SLOTS = ['head', 'neck', 'back'];
  const WARDROBE_ITEMS = {
    // head
    bow: { slot: 'head', rarity: 'Common', name: 'Bow', glyph: '🎀', imageUrl: '', layer: 'front' },
    orange: { slot: 'head', rarity: 'Common', name: 'Orange', glyph: '🍊', imageUrl: '', layer: 'front' },
    santa_hat: {
      slot: 'head', rarity: 'Rare', name: 'Santa Hat', imageUrl: '', layer: 'front',
      svg: svgUri('<polygon points="8,38 40,38 34,8 20,14" fill="#d8232a"/><rect x="6" y="36" width="36" height="8" fill="#fff"/><circle cx="34" cy="8" r="5" fill="#fff"/>')
    },
    headphones: { slot: 'head', rarity: 'Rare', name: 'Headphones', glyph: '🎧', imageUrl: '', layer: 'front' },
    crown: { slot: 'head', rarity: 'Ultra', name: 'Crown', glyph: '👑', imageUrl: '', frames: 1, fps: 8, fx: 'shimmer', layer: 'front' },
    halo: {
      slot: 'head', rarity: 'Ultra', name: 'Halo', imageUrl: '', frames: 1, fps: 8, fx: 'float', layer: 'front',
      svg: svgUri('<ellipse cx="24" cy="24" rx="16" ry="6" fill="none" stroke="#ffe27a" stroke-width="4"/><ellipse cx="24" cy="23" rx="16" ry="6" fill="none" stroke="#fff6c4" stroke-width="1.5"/>')
    },
    // neck
    scarf: { slot: 'neck', rarity: 'Common', name: 'Scarf', glyph: '🧣', imageUrl: '', layer: 'front' },
    bell: { slot: 'neck', rarity: 'Common', name: 'Bell', glyph: '🔔', imageUrl: '', layer: 'front' },
    bowtie: {
      slot: 'neck', rarity: 'Rare', name: 'Bowtie', imageUrl: '', layer: 'front',
      svg: svgUri('<polygon points="6,14 22,24 6,34" fill="#c0392b"/><polygon points="42,14 26,24 42,34" fill="#c0392b"/><rect x="21" y="19" width="6" height="10" fill="#7f1d1d"/>')
    },
    // back: wings sit BEHIND the sprite (they peek out past the back so they never cover the head or antlers);
    // the gift bag and cape stay in front
    gift_bag: { slot: 'back', rarity: 'Rare', name: 'Gift Bag', glyph: '🎁', imageUrl: '', layer: 'front' },
    cape: {
      slot: 'back', rarity: 'Rare', name: 'Cape', imageUrl: '', layer: 'front',
      svg: svgUri('<path d="M12 6 H36 L44 44 H4 Z" fill="#b3202a"/><path d="M12 6 H36 L38 14 H10 Z" fill="#e7b100"/>')
    },
    angel_wings: {
      slot: 'back', rarity: 'Ultra', name: 'Angel Wings', imageUrl: '', frames: 1, fps: 8, fx: 'flutter', layer: 'behind',
      svg: svgUri('<path d="M24 24 C20 6 6 4 2 8 C4 20 8 30 24 34 Z" fill="#fff" stroke="#cfd8e3" stroke-width="2"/><path d="M24 24 C28 6 42 4 46 8 C44 20 40 30 24 34 Z" fill="#fff" stroke="#cfd8e3" stroke-width="2"/>')
    },
    crystal_wings: {
      slot: 'back', rarity: 'Ultra', name: 'Crystal Wings', imageUrl: '', frames: 1, fps: 8, fx: 'flutter', layer: 'behind',
      svg: svgUri('<polygon points="24,26 4,4 8,28 18,38" fill="#7ee8ff" stroke="#2aa3c9" stroke-width="2"/><polygon points="24,26 44,4 40,28 30,38" fill="#c79bff" stroke="#7a4fd0" stroke-width="2"/>')
    }
  };
  // Tip tiers: [rarity, weight]. 'basic' = amount below wardrobeTipRare.
  const WARDROBE_ROLLS = {
    basic: [['Common', 88], ['Rare', 10], ['Ultra', 2]],
    rare: [['Rare', 75], ['Ultra', 25]], // Common is 0%, so it is left out of the table
    ultra: [['Ultra', 100]]
  };
  // Vertical offset (px in sprite-frame units, negative = up) per animation frame, so gear bobs with the
  // sprite. Defaults are 0 (no bob); e.g. walk: [0, -1, -2, -1, 0, -1] if your walk cycle bobs.
  const GEAR_FRAME_OFFSETS = { idle: [0], walk: [0] };
  const TEST_TIP_KEY = '!test-tip';   // not a valid Twitch login, so it can never collide with a viewer
  const TIP_DEER_MS = 180000;         // a temporary tip / test deer walks off after 3 minutes
  const WARDROBE_ITEM_IDS = Object.keys(WARDROBE_ITEMS);

  const RARITIES = ['Common', 'Uncommon', 'Rare', 'Epic', 'Mythic'];
  const RARITY_SCORE = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Mythic: 4 };
  const RARITY_SCALE = { Common: 2.0, Uncommon: 2.0, Rare: 2.2, Epic: 2.2, Mythic: 2.2 };

  const GACHA = {
    FIVE_STAR: { BASE_RATE: 0.005, SOFT_PITY: 65, HARD_PITY: 80, INCREMENT: 0.06 }, // Mythic (5-star): 0.5% base
    FOUR_STAR: { HARD_PITY: 30 },                                                    // guarantees at least Epic every 30 rolls
    // Base weights (percent). Mythic's 0.5 is rolled separately above these, so
    // 58.0 + 30.0 + 9.5 + 2.0 (= 99.5) + Mythic 0.5 = 100.0.
    WEIGHTS: [['Common', 58.0], ['Uncommon', 30.0], ['Rare', 9.5], ['Epic', 2.0]]
  };

  const BUBBLE_THEMES = {
    default: { fontColor: '#352520', bgColor: '#f4efee' },
    cloud: { fontColor: '#51779e', bgColor: '#e5f2ff' },
    chaos: { fontColor: '#ffffff', bgColor: '#48256d' },
    love: { fontColor: '#ff4b82', bgColor: '#facde4' },
    money: { fontColor: '#a7690d', bgColor: '#ffeca1' }
  };

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------
  const lc = (s) => String(s == null ? '' : s).toLowerCase();
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const cssUrl = (u) => 'url("' + String(u).replace(/\\/g, '%5C').replace(/"/g, '%22').replace(/[\r\n]/g, '') + '")';

  // ---------------------------------------------------------------------------
  // Emotes: build safe HTML from a chat message, and render stored HTML safely
  // ---------------------------------------------------------------------------
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Invisible characters Twitch/SE may add: combining grapheme joiner, zero-width spaces/joiners,
  // BOM, and the tag block used by the duplicate-message bypass.
  const INVISIBLE_RE = /[\u034f\u200b-\u200d\ufeff\u{E0000}-\u{E007F}]/gu;
  const stripInvisible = (str) => String(str == null ? '' : str).replace(INVISIBLE_RE, '');
  // Key text used to match the SE chat message with the EventSub redemption.
  const normalizeMatchText = (str) => stripInvisible(str).replace(/\s+/g, ' ').trim();

  // Real SE emote URLs are often protocol-relative ("//cdn...").
  function normalizeUrl(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    return trimmed.startsWith('//') ? 'https:' + trimmed : trimmed;
  }

  function isHttpsUrl(value) {
    if (typeof value !== 'string' || /\s/.test(value)) return false;
    try { return new URL(value).protocol === 'https:'; } catch (err) { return false; }
  }

  // Prefers 4x, 2x, 1x; otherwise the last (usually highest-res) usable value of `urls`.
  function pickEmoteUrl(emote) {
    const urls = emote.urls && typeof emote.urls === 'object' ? emote.urls : {};
    for (const size of ['4', '2', '1']) {
      const url = normalizeUrl(urls[size]);
      if (isHttpsUrl(url)) return url;
    }
    const values = Object.values(urls).filter((v) => typeof v === 'string');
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

  // Finds an emote inside `text`. SE gives start/end indices (end inclusive), but providers differ
  // on UTF-16 vs code-point counting, so each reading is checked against the emote name.
  function locateEmote(text, emote) {
    const start = Number(emote.start);
    const end = Number(emote.end);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return null;
    const name = typeof emote.name === 'string' ? emote.name : null;
    for (const inclusive of [1, 0]) {
      const sub = text.slice(start, end + inclusive);
      if (sub && (name === null || sub === name)) return { from: start, to: start + sub.length };
    }
    const cps = Array.from(text); // code-point indexing
    for (const inclusive of [1, 0]) {
      const sub = cps.slice(start, end + inclusive).join('');
      if (sub && name !== null && sub === name) {
        const from = cps.slice(0, start).join('').length;
        return { from, to: from + sub.length };
      }
    }
    return null;
  }

  // Returns safe HTML (escaped text + <img class="wish-emote">) or null when the message has no usable emote.
  function buildEmoteHtml(text, emotes) {
    if (typeof text !== 'string' || !Array.isArray(emotes) || emotes.length === 0) return null;
    const ranges = [];
    emotes.forEach((emote) => {
      if (!emote || typeof emote !== 'object') return;
      const src = pickEmoteUrl(emote);
      if (!src) return;
      const pos = locateEmote(text, emote);
      if (pos) ranges.push({ from: pos.from, to: pos.to, src, alt: text.slice(pos.from, pos.to) });
    });
    if (ranges.length === 0) return null;
    ranges.sort((a, b) => a.from - b.from);

    let html = '';
    let cursor = 0;
    ranges.forEach((r) => {
      if (r.from < cursor) return; // overlapping range: skip
      html += escapeHtml(stripInvisible(text.slice(cursor, r.from)));
      html += emoteImgHtml(r.src, r.alt);
      cursor = r.to;
    });
    html += escapeHtml(stripInvisible(text.slice(cursor)));
    return html.trim();
  }

  // Fallback: SE's `renderedText` already has emotes as <img>. Parsed in an inert document; only text
  // and https <img> are kept, and the result is re-serialized by the same escaping code as above.
  function buildHtmlFromRendered(rendered) {
    if (typeof rendered !== 'string' || !/<img/i.test(rendered)) return null;
    const doc = new DOMParser().parseFromString(rendered, 'text/html');
    let html = '';
    let images = 0;
    const walk = (parent) => {
      parent.childNodes.forEach((node) => {
        if (node.nodeType === 3) {
          html += escapeHtml(stripInvisible(node.nodeValue));
        } else if (node.nodeType === 1) {
          if (node.tagName === 'IMG') {
            const src = normalizeUrl(node.getAttribute('src'));
            if (isHttpsUrl(src)) {
              html += emoteImgHtml(src, node.getAttribute('alt') || node.getAttribute('title') || '');
              images++;
            }
          } else if (node.tagName !== 'SCRIPT' && node.tagName !== 'STYLE') {
            walk(node);
          }
        }
      });
    };
    walk(doc.body);
    return images > 0 ? html.trim() : null;
  }

  // Fills `target` from stored wish HTML WITHOUT innerHTML: the string is parsed in an inert document
  // and rebuilt node by node. Only text and https <img class="wish-emote"> survive, so even a
  // tampered store cannot inject markup. Plain-text wishes (no html) go through textContent.
  function fillWishContent(target, text, html) {
    target.textContent = '';
    if (!html) { target.textContent = text; return; }
    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    doc.body.childNodes.forEach((node) => {
      if (node.nodeType === 3) {
        target.appendChild(document.createTextNode(node.nodeValue));
      } else if (node.nodeType === 1 && node.tagName === 'IMG') {
        const src = normalizeUrl(node.getAttribute('src'));
        if (!isHttpsUrl(src)) return;
        const img = document.createElement('img');
        img.className = 'wish-emote';
        img.src = src;
        img.alt = node.getAttribute('alt') || '';
        img.referrerPolicy = 'no-referrer';
        img.draggable = false;
        target.appendChild(img);
      }
    });
    if (!target.firstChild) target.textContent = text;
  }

  // Builds one accessory. Structure (so animations never fight flipping or frame bobbing):
  //   .gear      positioned box; JS sets its translateY (frame bob). The whole .deer flips it with the facing.
  //   .gear-fx   inner wrapper; the only element a CSS keyframe `transform` / `filter` is ever applied to.
  //   content    <img> (png / gif / webp), sprite-sheet <div>, or an emoji / SVG placeholder.
  function buildGearEl(slot, item, id) {
    const el = document.createElement('div');
    el.className = 'gear gear-' + slot + ' gear-item-' + id + (item.layer === 'behind' ? ' layer-behind' : '');
    const fx = document.createElement('div');
    // Animations are exclusive to Ultra-rarity items.
    fx.className = 'gear-fx' + (item.rarity === 'Ultra' && item.fx ? ' fx-' + item.fx : '');
    el.appendChild(fx);
    const url = item.imageUrl ? normalizeUrl(item.imageUrl) : '';
    const placeholder = () => {
      el.classList.remove('gear-full');
      el.classList.add('gear-ph');
      fx.textContent = '';
      if (item.svg) {
        const img = document.createElement('img');
        img.className = 'gear-img';
        img.alt = '';
        img.draggable = false;
        img.src = item.svg;
        fx.appendChild(img);
      } else {
        const t = document.createElement('span');
        t.className = 'gear-glyph';
        t.textContent = item.glyph || '?';
        fx.appendChild(t);
      }
    };
    if (!isHttpsUrl(url)) { placeholder(); return el; }

    el.classList.add('gear-full');
    const frames = Math.floor(Number(item.frames));
    if (frames > 1) { // sprite sheet: N frames side by side, stepped with CSS (crisp, pixelated)
      const fps = Number(item.fps) > 0 ? Number(item.fps) : 8;
      const sheet = document.createElement('div');
      sheet.className = 'gear-sheet';
      sheet.style.backgroundImage = cssUrl(url);
      sheet.style.setProperty('--frames', String(frames));
      sheet.style.setProperty('--dur', (frames / fps).toFixed(3) + 's');
      fx.appendChild(sheet);
      const probe = new Image(); // a broken URL falls back to the placeholder
      probe.onerror = placeholder;
      probe.src = url;
    } else {
      const img = document.createElement('img');
      img.className = 'gear-img';
      img.alt = '';
      img.draggable = false;
      img.referrerPolicy = 'no-referrer';
      img.onerror = placeholder;
      img.src = url;
      fx.appendChild(img);
    }
    return el;
  }

  // Returns a usable https image URL, or '' (= use the glyph fallback).
  function reactionIconUrl(value) {
    const url = normalizeUrl(String(value || '').trim());
    return isHttpsUrl(url) ? url : '';
  }

  // Fills a reaction element with the glyph, or with <img class="reaction-icon-img"> when `url` is set.
  // If the image fails to load, the element falls back to the glyph so no icon is ever blank.
  function fillReactionIcon(el, glyph, url) {
    el.textContent = '';
    if (!url) { el.textContent = glyph; return; }
    const img = document.createElement('img');
    img.className = 'reaction-icon-img';
    img.alt = '';
    img.draggable = false;
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => { el.classList.remove('has-img'); el.textContent = glyph; };
    img.src = url;
    el.classList.add('has-img');
    el.appendChild(img);
  }

  function buildConfig(fd) {
    const num = (k, d) => { const v = Number(fd[k]); return Number.isFinite(v) ? v : d; };
    const txt = (k, d) => (fd[k] === undefined || fd[k] === null ? d : String(fd[k]));
    const bubbleUrls = {};
    Object.keys(BUBBLE_THEMES).forEach((t) => {
      bubbleUrls[t] = { box: txt('bubbleBox' + cap(t), '').trim(), tail: txt('bubbleTail' + cap(t), '').trim() };
    });
    const spriteUrls = {};
    RARITIES.forEach((r) => {
      spriteUrls[r] = { idle: txt(lc(r) + 'Idle', '').trim(), walk: txt(lc(r) + 'Walk', '').trim() };
    });
    return {
      broadcasterId: txt('broadcasterId', '').trim(),
      clientId: txt('twitchClientId', '').trim(),
      token: txt('twitchOAuthToken', '').trim().replace(/^oauth:/i, ''),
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
      spriteUrls,
      bubbleUrls
    };
  }

  // ---------------------------------------------------------------------------
  // Wish analyzer (keyword routing: chaos > money > love > default)
  // ---------------------------------------------------------------------------
  const CHAOS_WORDS = [
    'ผี', 'ghost', 'dead', 'ตาย', 'kill', 'ฆ่า', 'เลือด', 'blood',
    'บิด', 'scam', 'โกง', 'ขโมย', 'จก', 'จิ๊ก',
    'มีด', 'knife', 'แทง', 'ปืน', 'gun', 'ระเบิด',
    'error', 'bug', 'glitch', 'console.log', 'throw new',
    'ปวดหลัง', 'ทรมาน', 'เจ็บ', 'ป่วย', 'saab', 'สาป', 'แช่ง',
    'salt', 'เกลือ'
  ];
  const MONEY_WORDS = [
    'เงิน', 'money', 'รวย', 'rich', 'wealth',
    'หวย', 'lotto', 'ถูกรางวัล', 'โชค', 'luck',
    'กาชา', 'gacha', 'rate', 'เรท', 'divine', 'ssr', 'ur', 'drop',
    'เพชร', 'diamond', 'gem', 'ทอง', 'gold',
    'ทุน', 'profit', 'กำไร', 'หนี้'
  ];
  const LOVE_WORDS = [
    'รัก', 'love', 'ชอบ', 'like', 'ใจ', 'heart',
    'แฟน', 'boyfriend', 'girlfriend', 'gf', 'bf',
    'แต่งงาน', 'marry', 'โสด', 'single', 'จีบ',
    'น่ารัก', 'cute', 'สวย', 'หล่อ', 'beautiful', 'handsome',
    'ยิ้ม', 'smile', 'ความสุข', 'happy'
  ];

  function analyzeWish(text) {
    if (!text) return 'default';
    const t = String(text).toLowerCase();
    if (CHAOS_WORDS.some((w) => t.includes(w))) return 'chaos';
    if (MONEY_WORDS.some((w) => t.includes(w))) return 'money';
    if (LOVE_WORDS.some((w) => t.includes(w))) return 'love';
    return 'default';
  }

  // ---------------------------------------------------------------------------
  // Gacha (pity-based). Mutates `history[userKey]` in place.
  // ---------------------------------------------------------------------------
  // Mythic chance for this roll (rollNum = rolls since the last Mythic, including this one).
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
    if (rng() < mythicRate(rollNum5)) rarity = 'Mythic';
    else if (rollNum4 >= GACHA.FOUR_STAR.HARD_PITY) rarity = 'Epic';
    else rarity = pickWeighted(rng);

    data.pity5 = rarity === 'Mythic' ? 0 : rollNum5;
    data.pity4 = rarity === 'Mythic' || rarity === 'Epic' ? 0 : rollNum4;
    data.totalRolls = (data.totalRolls || 0) + 1;
    history[userKey] = data;
    return { rarity, pity4: data.pity4, pity5: data.pity5, totalRolls: data.totalRolls };
  }

  // ---------------------------------------------------------------------------
  // Persistence (SE_API.store): one key holding all three tables, debounced writes
  // ---------------------------------------------------------------------------
  const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  // Returns { state, ok }. A missing key (null) is a fresh start; a failed read is NOT,
  // because saving over it would wipe every viewer's progress.
  async function loadState(storeKey) {
    let raw;
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      try {
        raw = await SE_API.store.get(storeKey);
        ok = raw === null || raw === undefined || isPlainObject(raw);
      } catch (err) {
        ok = false;
      }
      if (!ok && attempt < 2) await new Promise((r) => setTimeout(r, 1500));
    }
    if (!ok) console.error('[Reindeer] Could not read saved data; saving is disabled for this session.');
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
      if (timer) { clearTimeout(timer); timer = null; }
      if (!enabled || !dirty) return;
      dirty = false;
      try {
        const p = SE_API.store.set(storeKey, JSON.parse(JSON.stringify(state)));
        if (p && typeof p.catch === 'function') p.catch((err) => console.error('[Reindeer] store.set failed', err));
      } catch (err) { console.error('[Reindeer] store.set failed', err); }
    }
    function save() {
      if (!enabled) return;
      dirty = true;
      if (!timer) timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
    }
    // Wipes the store immediately. Deliberately ignores `enabled` (editor preview / failed read),
    // because this is an explicit user action. Saving is re-enabled afterwards when allowed.
    function write(snapshot, allowSavingAfter) {
      if (timer) { clearTimeout(timer); timer = null; }
      dirty = false;
      return Promise.resolve(SE_API.store.set(storeKey, snapshot)).then(() => { enabled = allowSavingAfter; });
    }
    function reset(allowSavingAfter) {
      return write({ gameState: {}, collection: {}, gachaHistory: {}, wardrobe: {} }, allowSavingAfter);
    }
    window.addEventListener('pagehide', flush);
    return { save, flush, reset, write };
  }

  // ---------------------------------------------------------------------------
  // Assets: preload sprite sheets so the real frame size is known
  // ---------------------------------------------------------------------------
  class Assets {
    constructor(cfg) {
      this.cfg = cfg;
      this.sheets = new Map(); // url -> { url, w, h, frames, frameW, frameH }
    }

    async load() {
      const urls = new Set();
      RARITIES.forEach((r) => ['idle', 'walk'].forEach((t) => {
        const u = this.cfg.spriteUrls[r][t];
        if (u) urls.add(u);
      }));
      await Promise.all(Array.from(urls).map((u) => this.loadSheet(u)));
    }

    loadSheet(url) {
      return new Promise((resolve) => {
        const img = new Image();
        const done = (ok) => {
          clearTimeout(timeout);
          if (ok && img.naturalWidth > 0) {
            const frames = this.cfg.frameCount;
            this.sheets.set(url, {
              url, w: img.naturalWidth, h: img.naturalHeight, frames,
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

  // ---------------------------------------------------------------------------
  // ChatBubble: DOM speech bubble (text is always inserted via textContent)
  // ---------------------------------------------------------------------------
  class ChatBubble {
    constructor(container, assets, text, type, html) {
      const theme = BUBBLE_THEMES[type] || BUBBLE_THEMES.default;
      const imgs = assets.bubbleImages(BUBBLE_THEMES[type] ? type : 'default');
      const el = document.createElement('div');
      el.className = 'wish-bubble' + (imgs.box ? '' : ' no-box-img');
      // The inner span keeps text and emote images flowing inline inside the flex bubble.
      this.content = document.createElement('span');
      this.content.className = 'wish-text';
      el.appendChild(this.content);
      fillWishContent(this.content, text, html);
      el.style.setProperty('--box-bg', imgs.box ? cssUrl(imgs.box) : 'none');
      el.style.setProperty('--tail-bg', imgs.tail ? cssUrl(imgs.tail) : 'none');
      el.style.setProperty('--font-color', theme.fontColor);
      el.style.setProperty('--bg-color', theme.bgColor);
      container.appendChild(el);
      this.el = el;
      this.hideTimer = null;
      this.destroyed = false;
    }

    show() {
      requestAnimationFrame(() => { if (this.el) this.el.classList.add('show'); });
    }

    // Re-render in place (no re-creation, so the pop-in animation and timers are untouched).
    setContent(text, html) {
      if (this.el && this.content) fillWishContent(this.content, text, html);
    }

    hide() {
      if (!this.el || this.hideTimer) return;
      this.el.classList.remove('show');
      this.el.classList.add('fade-out');
      this.hideTimer = setTimeout(() => this.destroy(), 500);
    }

    setPosition(x, y) {
      if (!this.el) return;
      this.el.style.left = x.toFixed(1) + 'px';
      this.el.style.top = (y - 120).toFixed(1) + 'px';
    }

    destroy() {
      if (this.hideTimer) { clearTimeout(this.hideTimer); this.hideTimer = null; }
      if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
      this.el = null;
      this.destroyed = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Effects: short-lived DOM star particles for Mythic reindeer.
  // Each particle runs one Web Animation and removes itself when it ends; a timeout is a
  // safety net (e.g. paused animations), and `live` bounds how many exist at once.
  // ---------------------------------------------------------------------------
  class Effects {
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
  // Reindeer: one sprite + name tag + speech bubble, with its own state machine
  // States: moving | idle | running_left | running_right | zero_gravity | falling
  // ---------------------------------------------------------------------------
  class Reindeer {
    constructor(world, data, forceSide) {
      this.world = world;
      this.cfg = world.cfg;
      this.assets = world.assets;
      this.data = data;
      this.key = data.login;
      this.destroyed = false;
      this.timers = new Set();

      const startLeft = forceSide === 'right' ? false : forceSide === 'left' ? true : Math.random() < 0.5;
      this.x = startLeft ? -100 : STAGE_W + 100;
      this.y = GROUND_Y + Math.random() * 30;
      this.baseY = this.y;
      this.state = 'moving';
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

      // Snack feeding: chase target, buffs and the status icon (! / sweat drop) above the head.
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
      this.sweatReadyAt = 0;       // Date.now() after which a new sweat drop is allowed

      this.leaving = false;
      this.exiting = false;
      this.leaveTimer = null;

      // Emotion hook for future modular face layers (e.g. eye_dizzy): 'normal' | 'dizzy' | 'happy'.
      this.emotion = 'normal';
      this.emotionMs = 0;   // time left in a non-normal emotion
      this.shakeMs = 0;     // time left in the horizontal hit shake
      this.shakeX = 0;      // current shake offset in px (render only; never touches this.x)

      const fast = data.rarity === 'Mythic' || data.rarity === 'Epic';
      this.walkSpeed = 1.5 + Math.random() + (fast ? 0.5 : 0);
      this.scaleBase = RARITY_SCALE[data.rarity] || 2.0;

      this.frameAcc = 0;
      this.lastFrame = -1;
      this.anim = null;
      this.sheet = null;
      this.frameW = 48;
      this.frameH = 48;

      this.trailTimer = 0; // ms until the next star particle (Mythic only)
      this.nameTagTime = 0;
      this.nameTagAlpha = 0;
      this.bubble = null;
      this.wishTimer = null;
      this.tempTimer = null;
      this.wish = null;
      this.wishHtml = null;        // sanitized emote HTML for the wish, when it has emotes
      this.bubbleShowsWish = false;
      this.bubbleType = 'default';

      this.gear = { head: null, neck: null, back: null }; // equipped item ids
      this.gearEls = {};
      this.gearOffset = 0;

      this.buildDom();
      this.setGear(this.world.equippedFor ? this.world.equippedFor(this.key) : null);
      this.setAnimation('idle');
      if (data.wish) this.addWish(data.wish, data.bubbleType, data.wishHtml);
      this.showNametag();
      this.render();
    }

    buildDom() {
      this.el = document.createElement('div');
      this.isMythic = this.data.rarity === 'Mythic'; // gets the aura + star trail
      this.el.className = 'deer' + (this.isMythic ? ' mythic' : '');
      this.spriteEl = document.createElement('div');
      this.spriteEl.className = 'sprite';
      this.el.appendChild(this.spriteEl);
      this.tagEl = document.createElement('div');
      this.tagEl.className = 'name-tag';
      this.tagEl.textContent = this.data.owner;
      this.world.layers.deer.appendChild(this.el);
      this.world.layers.tags.appendChild(this.tagEl);
    }

    randomTargetX() { return 50 + Math.random() * (STAGE_W - 100); }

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
      if (id) { clearTimeout(id); this.timers.delete(id); }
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
        this.spriteEl.textContent = '';
        this.spriteEl.classList.remove('sprite-fallback');
        s.width = this.frameW + 'px';
        s.height = this.frameH + 'px';
        s.backgroundImage = cssUrl(this.sheet.url);
        s.backgroundSize = this.sheet.w + 'px ' + this.sheet.h + 'px';
      } else {
        this.frameW = 48;
        this.frameH = 48;
        this.spriteEl.textContent = '🦌'; // placeholder when no sprite URL is configured
        this.spriteEl.classList.add('sprite-fallback');
        s.width = '48px';
        s.height = '48px';
        s.backgroundImage = 'none';
      }
      this.el.style.width = this.frameW + 'px';
      this.el.style.height = this.frameH + 'px';
    }

    // -- actions --
    jump() {
      if (this.isJumping || this.state === 'zero_gravity' || this.state === 'falling') return;
      this.isJumping = true;
      this.vyJump = JUMP_FORCE;
    }

    runAway(direction) {
      this.clearSnackBehavior();
      this.idleTimer = this.cancel(this.idleTimer);
      if (this.state === 'zero_gravity' || this.state === 'falling') {
        // Drop to the ground first, then run once landed.
        this.zeroGravTimer = this.cancel(this.zeroGravTimer);
        this.pendingRun = direction;
        if (this.state === 'zero_gravity') this.returnToGround();
        return;
      }
      this.state = direction === 'left' ? 'running_left' : 'running_right';
    }

    startIdle() {
      this.state = 'idle';
      this.vx = 0;
      this.setAnimation('idle');
      this.idleTimer = this.cancel(this.idleTimer);
      this.idleTimer = this.later(3000 + Math.random() * 4000, () => {
        this.idleTimer = null;
        if (this.state !== 'idle') return; // zero gravity / running took over meanwhile
        this.targetX = this.randomTargetX();
        this.state = 'moving';
      });
    }

    enableZeroGravity() {
      this.clearSnackBehavior();
      this.idleTimer = this.cancel(this.idleTimer);
      this.zeroGravTimer = this.cancel(this.zeroGravTimer);
      this.isJumping = false;
      this.vyJump = 0;
      this.pendingRun = null;
      this.state = 'zero_gravity';
      this.liftProgress = 0;
      this.driftVx = (Math.random() - 0.5) * 3;
      this.driftVy = (Math.random() - 0.5) * 3;
      this.rotSpeed = Math.random() < 0.4 ? 0 : (Math.random() - 0.5) * 0.05;
      this.zeroGravTimer = this.later(this.cfg.zeroGravityMs, () => {
        this.zeroGravTimer = null;
        if (this.state === 'zero_gravity') this.returnToGround();
      });
    }

    returnToGround() {
      this.state = 'falling';
      this.liftProgress = 0;
      this.driftVx *= 0.5;
      this.driftVy = 0;
    }

    // -- snack feeding --
    currentScale() { return this.scaleBase * this.sizeMul; }
    displayH() { return this.frameH * this.currentScale(); }   // rendered height in stage px
    displayW() { return this.frameW * this.currentScale(); }

    // -- wardrobe --
    // Accessories live inside the .deer element, so they flip with the deer's facing automatically.
    // `equipped` = { head, neck, back } item ids (unknown / wrong-slot ids are ignored).
    setGear(equipped) {
      WARDROBE_SLOTS.forEach((slot) => {
        const wanted = equipped && equipped[slot];
        const item = wanted && WARDROBE_ITEMS[wanted];
        const id = item && item.slot === slot ? wanted : null;
        if (this.gear[slot] === id) return;
        const old = this.gearEls[slot];
        if (old && old.parentNode) old.parentNode.removeChild(old);
        delete this.gearEls[slot];
        this.gear[slot] = id;
        if (!id) return;
        const el = buildGearEl(slot, item, id);
        el.style.transform = 'translateY(' + this.gearOffset + 'px)';
        this.el.appendChild(el);
        this.gearEls[slot] = el;
      });
    }

    // Keeps accessories on the sprite's idle / walk bobbing (see GEAR_FRAME_OFFSETS).
    applyGearOffset(frame) {
      const list = GEAR_FRAME_OFFSETS[this.anim];
      const y = list && list.length ? (list[frame % list.length] || 0) : 0;
      if (y === this.gearOffset) return;
      this.gearOffset = y;
      WARDROBE_SLOTS.forEach((slot) => {
        if (this.gearEls[slot]) this.gearEls[slot].style.transform = 'translateY(' + y + 'px)';
      });
    }
    headX() { return this.x + this.facing * ICON_HEAD_X * this.displayW(); }

    // Drops any chase / pause / zoomies and returns to normal wandering. Buffs are kept.
    clearSnackBehavior() {
      this.noticeTimer = this.cancel(this.noticeTimer);
      this.pauseTimer = this.cancel(this.pauseTimer);
      this.zoomTimer = this.cancel(this.zoomTimer);
      this.chaseTarget = null;
      this.removeStatusIcon();
      if (SNACK_STATES.has(this.state)) {
        this.state = 'moving';
        this.targetX = this.randomTargetX();
      }
    }

    // Polled by the snack manager: after a short random delay, run to the nearest available snack.
    noticeSnack() {
      if (this.destroyed || this.leaving || this.noticeTimer) return;
      if (this.state !== 'moving' && this.state !== 'idle') return;
      if (!this.world.snacks.nearest(this.x)) return;
      const delay = SNACK_NOTICE_MIN_MS + Math.random() * (SNACK_NOTICE_MAX_MS - SNACK_NOTICE_MIN_MS);
      this.noticeTimer = this.later(delay, () => {
        this.noticeTimer = null;
        if (this.leaving || (this.state !== 'moving' && this.state !== 'idle')) return;
        const snack = this.world.snacks.nearest(this.x);
        if (snack) this.startChase(snack);
      });
    }

    startChase(snack) {
      this.idleTimer = this.cancel(this.idleTimer);
      this.chaseTarget = snack;
      this.state = 'chasing';
    }

    // True when this deer may show a sweat drop now: off cooldown, no other icon, screen not crowded.
    canShowSweat() {
      return Date.now() >= this.sweatReadyAt && !this.iconEl && this.world.sweatCount < SWEAT_MAX_ON_SCREEN;
    }

    // Another deer ate the snack this one was running to. `wantIcon` is false for losers beyond the
    // per-snack cap; they (and deer that fail the cooldown / clutter checks) just go back to normal quietly.
    missedOut(wantIcon) {
      if (this.destroyed || this.state !== 'chasing') return;
      this.chaseTarget = null;
      this.vx = 0;
      if (!wantIcon || !this.canShowSweat()) { this.startIdle(); return; }
      this.sweatReadyAt = Date.now() + SWEAT_COOLDOWN_MS;
      this.state = 'snack_pause';
      this.setAnimation('idle');
      this.setStatusIcon('💧', SNACK_MISSED_MS, this.cfg.icons.droplet);
      this.pauseTimer = this.cancel(this.pauseTimer);
      this.pauseTimer = this.later(SNACK_MISSED_MS, () => {
        this.pauseTimer = null;
        if (this.state === 'snack_pause') this.startIdle();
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
      if (tier.id === 'troll') {
        this.setStatusIcon('!', 900, this.cfg.icons.exclamation);
        this.jump();
        this.startZoomies();
        return;
      }
      this.startIdle();
      this.jump();
      if (tier.id === 'common') {
        fx.burst(headX, headY, '\u2661', 1 + Math.floor(Math.random() * 2), 'heart', this.cfg.icons.heart, H * ICON_HEART_SIZE, H / 96);
      } else if (tier.id === 'uncommon') {
        fx.burst(headX, headY, '\u2661', 6, 'heart', this.cfg.icons.heart, H * ICON_HEART_SIZE, H / 96);
        this.applyBuff('rush');
      } else if (tier.id === 'rare') {
        fx.burst(headX, headY, '\u2728', 7, 'sparkle', '', H * ICON_HEART_SIZE, H / 96);
        this.applyBuff('giant');
      }
    }

    // Buffs are assigned (not multiplied) and their timer is reset on every re-eat, so they never stack.
    applyBuff(kind) {
      this.buffTimers[kind] = this.cancel(this.buffTimers[kind]);
      const spec = kind === 'giant' ? BUFF_GIANT : BUFF_RUSH;
      if (kind === 'giant') this.sizeTarget = BUFF_GIANT.scale;
      else this.speedMul = BUFF_RUSH.speedMul;
      this.el.classList.add(kind);
      this.buffTimers[kind] = this.later(spec.ms, () => {
        this.buffTimers[kind] = null;
        if (kind === 'giant') this.sizeTarget = 1;
        else this.speedMul = 1;
        this.el.classList.remove(kind);
      });
    }

    startZoomies() {
      this.idleTimer = this.cancel(this.idleTimer);
      this.zoomTimer = this.cancel(this.zoomTimer);
      this.state = 'zoomies';
      this.pickZoomTarget();
      this.zoomTimer = this.later(ZOOMIES_MS, () => {
        this.zoomTimer = null;
        if (this.state === 'zoomies') this.startIdle();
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
      const el = document.createElement('div');
      el.className = 'status-icon' + (glyph === '!' ? ' bang' : '');
      fillReactionIcon(el, glyph, iconUrl);
      this.world.layers.icons.appendChild(el);
      this.iconEl = el;
      this.iconIsSweat = glyph === '💧';
      this.iconSize = 0;
      this.iconStartedAt = Date.now();
      this.iconMs = ms;
      if (this.iconIsSweat) this.world.sweatCount++;
      this.positionStatusIcon();
      this.iconTimer = this.later(ms, () => { this.iconTimer = null; this.removeStatusIcon(); });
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
        el.style.setProperty('--icon-size', size + 'px');
        el.style.fontSize = size + 'px'; // sizes the emoji / "!" fallback too
      }
      if (this.iconIsSweat) {
        const p = Math.min(1, (Date.now() - this.iconStartedAt) / Math.max(1, this.iconMs));
        const x = this.x + this.facing * ICON_SWEAT_X * this.displayW();
        const y = this.y - H * ICON_SWEAT_Y + SWEAT_DRIP_PX * p * p; // eases into the drip
        el.style.opacity = (p < 0.4 ? 1 : Math.max(0, 1 - (p - 0.4) / 0.6)).toFixed(2);
        el.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) translate(-50%,-50%)';
      } else {
        const y = this.y - H * ICON_TOP_Y;
        el.style.transform = 'translate(' + this.headX().toFixed(1) + 'px,' + y.toFixed(1) + 'px) translate(-50%,-100%)';
      }
    }

    // Hit by a snowball: dizzy (movement paused) for SNOW_DIZZY_MS, shaking for the first SNOW_SHAKE_MS.
    hitBySnowball() {
      this.clearSnackBehavior();
      this.emotion = 'dizzy';
      this.emotionMs = SNOW_DIZZY_MS;
      this.shakeMs = SNOW_SHAKE_MS;
      this.vx = 0;
      this.setAnimation('idle');
    }

    stepEmotion(delta) {
      const ms = delta * 16.667;
      if (this.emotion !== 'normal') {
        this.emotionMs -= ms;
        if (this.emotionMs <= 0) { this.emotion = 'normal'; this.emotionMs = 0; this.shakeMs = 0; }
      }
      if (this.shakeMs > 0) {
        this.shakeMs -= ms;
        const left = Math.max(0, this.shakeMs);
        this.shakeX = Math.sin((SNOW_SHAKE_MS - left) * 0.06) * SNOW_SHAKE_PX * (left / SNOW_SHAKE_MS);
      } else {
        this.shakeX = 0;
      }
    }

    // -- per-frame physics --
    update(delta) {
      if (this.destroyed) return;

      this.stepEmotion(delta);
      if (this.emotion === 'dizzy') {
        this.vx = 0; // dizzy: stand still (jumps already in the air still finish)
        this.setAnimation('idle');
      } else if (this.state === 'zero_gravity') this.stepFloating(delta);
      else if (this.state === 'falling') this.stepFalling(delta);
      else this.stepWalking(delta);

      if (this.isJumping) {
        this.vyJump += GRAVITY * delta;
        this.y += this.vyJump * delta;
        if (this.y >= this.baseY) {
          this.y = this.baseY;
          this.isJumping = false;
          this.vyJump = 0;
          this.setAnimation(this.state === 'idle' ? 'idle' : 'walk');
        }
      }

      if (this.vx !== 0 && this.state !== 'idle') this.facing = Math.sign(this.vx);

      this.frameAcc += ANIM_SPEED * delta;
      if (this.frameAcc > 100000) this.frameAcc = 0;

      if (this.sizeMul !== this.sizeTarget) { // smooth Giant Mode grow / shrink, never beyond the target
        this.sizeMul += (this.sizeTarget - this.sizeMul) * Math.min(1, 0.12 * delta);
        if (Math.abs(this.sizeTarget - this.sizeMul) < 0.003) this.sizeMul = this.sizeTarget;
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
      const walking = (this.state === 'moving' || this.state === 'running_left' || this.state === 'running_right') &&
        this.vx !== 0;
      if (!walking) { this.trailTimer = 0; return; }
      this.trailTimer -= delta * 16.667;
      if (this.trailTimer > 0) return;
      this.trailTimer = 100 + Math.random() * 40;

      const size = this.currentScale();
      const behind = this.frameW * size * 0.3; // rear of the body, opposite to the facing direction
      const x = this.x - this.facing * behind + (Math.random() - 0.5) * 10;
      const y = this.y - this.frameH * size * 0.3 + (Math.random() - 0.5) * 14;
      this.world.effects.star(x, y, this.facing);
    }

    stepWalking(delta) {
      if (this.state === 'moving') {
        const dx = this.targetX - this.x;
        if (Math.abs(dx) < 5) {
          this.x = this.targetX;
          this.startIdle();
        } else {
          this.vx = Math.sign(dx) * this.walkSpeed * this.speedMul;
          this.x += this.vx * delta;
          this.setAnimation('walk');
        }
      } else if (this.state === 'chasing') {
        this.stepChasing(delta);
      } else if (this.state === 'snack_pause') {
        this.vx = 0;
        this.setAnimation('idle');
      } else if (this.state === 'zoomies') {
        const dx = this.zoomTargetX - this.x;
        if (Math.abs(dx) < ZOOMIES_SPEED) this.pickZoomTarget();
        else {
          this.vx = Math.sign(dx) * ZOOMIES_SPEED;
          this.x += this.vx * delta;
        }
        this.setAnimation('walk');
      } else if (this.state === 'running_left' || this.state === 'running_right') {
        this.vx = this.state === 'running_left' ? -5 : 5;
        this.x += this.vx * delta;
        this.setAnimation('walk');
        if (this.x < -300 || this.x > STAGE_W + 300) {
          this.state = 'moving';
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
        else { this.chaseTarget = null; this.startIdle(); }
        return;
      }
      const dx = snack.x - this.x;
      if (Math.abs(dx) <= SNACK_EAT_RADIUS) {
        this.vx = 0;
        if (snack.landed) this.world.snacks.eat(snack, this);
        else this.setAnimation('idle'); // waits under a snack that is still falling
      } else {
        this.vx = Math.sign(dx) * SNACK_CHASE_SPEED * this.speedMul;
        this.x += this.vx * delta;
        this.setAnimation('walk');
      }
    }

    stepFloating(delta) {
      if (this.liftProgress < 1) {
        this.liftProgress += 0.02 * delta;
        this.y -= 2 * delta; // lift off the ground first
      }
      this.x += this.driftVx * delta;
      this.y += this.driftVy * delta;
      this.rotation += this.rotSpeed * delta;

      const pad = 50;
      if (this.x < pad) { this.x = pad; this.driftVx = Math.abs(this.driftVx); }
      else if (this.x > STAGE_W - pad) { this.x = STAGE_W - pad; this.driftVx = -Math.abs(this.driftVx); }
      if (this.y < pad) { this.y = pad; this.driftVy = Math.abs(this.driftVy); }
      else if (this.y > STAGE_H - pad) { this.y = STAGE_H - pad; this.driftVy = -Math.abs(this.driftVy); }

      this.setAnimation('idle');
      this.vx = 0;
    }

    stepFalling(delta) {
      this.driftVy += GRAVITY * delta;
      this.x += this.driftVx * delta;
      this.y += this.driftVy * delta;
      this.rotation *= 0.9;
      this.setAnimation('idle');

      if (this.y >= this.baseY) {
        this.y = this.baseY;
        this.rotation = 0;
        this.driftVy = 0;
        this.driftVx = 0;
        if (this.pendingRun) {
          const dir = this.pendingRun;
          this.pendingRun = null;
          this.state = dir === 'left' ? 'running_left' : 'running_right';
        } else {
          this.state = 'moving'; // resume walking (was an invalid state name before)
          this.targetX = this.randomTargetX();
        }
      }
    }

    // -- rendering --
    render() {
      const frames = this.sheet ? this.sheet.frames : 1;
      if (this.sheet) {
        const f = Math.floor(this.frameAcc) % frames;
        if (f !== this.lastFrame) {
          this.lastFrame = f;
          this.spriteEl.style.backgroundPosition = (-f * this.frameW) + 'px 0';
          this.applyGearOffset(f);
        }
      }
      const s = this.currentScale();
      this.positionStatusIcon();
      this.el.style.transform =
        'translate3d(' + (this.x + this.shakeX - this.frameW / 2).toFixed(1) + 'px,' + (this.y - this.frameH).toFixed(1) + 'px,0)' +
        ' rotate(' + this.rotation.toFixed(3) + 'rad) scale(' + (this.facing * s) + ',' + s + ')';
      this.el.style.zIndex = String(Math.round(this.y));

      if (this.nameTagAlpha > 0) {
        this.tagEl.style.visibility = 'visible';
        this.tagEl.style.opacity = this.nameTagAlpha.toFixed(2);
        this.tagEl.style.transform =
          'translate(' + this.x.toFixed(1) + 'px,' + (this.y + 10).toFixed(1) + 'px) translate(-50%,-50%)';
      } else {
        this.tagEl.style.visibility = 'hidden';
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

    addWish(text, type = 'default', html = null) {
      this.wish = text || null;
      this.wishHtml = this.wish ? (html || null) : null;
      this.bubbleType = type || 'default';
      if (this.wish) this.presentWish(); else this.fadeBubble();
    }

    restoreWish() {
      if (this.wish) this.presentWish(); else this.fadeBubble();
    }

    sayTemporary(text, type = 'cloud', duration = this.cfg.tempMs) {
      this.clearBubbleTimers(); // a temporary message replaces whatever timer was running
      this.showBubble(text, type);
      this.bubbleShowsWish = false;
      this.tempTimer = this.later(duration, () => {
        this.tempTimer = null;
        this.restoreWish(); // brings the saved wish back, or fades out when there is none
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
      this.bubbleType = 'default';
      this.fadeBubble();
    }

    // -- leaving the stage because the viewer went inactive --
    leave(direction) {
      if (this.leaving) return;
      this.leaving = true;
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
      if (this.bubble) this.bubble.destroy();
      if (this.el.parentNode) this.el.parentNode.removeChild(this.el);
      if (this.tagEl.parentNode) this.tagEl.parentNode.removeChild(this.tagEl);
    }
  }

  // ---------------------------------------------------------------------------
  // SoundFx: Epic / Mythic spawn sounds. A custom URL plays through <audio>; with no URL a
  // chime is synthesized with the Web Audio API (no external files). Every call is wrapped
  // in try/catch so autoplay restrictions or a bad URL can never throw out of the widget.
  // ---------------------------------------------------------------------------
  const SFX_MAX_VOICES = 6;        // overlapping sounds allowed at once (OBS safety)
  const SFX_RESUME_GRACE_MS = 1500; // drop a sound if the AudioContext took longer than this to wake

  class SoundFx {
    constructor(cfg) {
      this.cfg = cfg;
      this.ctx = null;
      this.master = null;
      this.active = 0;
    }

    // Plays the sound for a rarity. `force` ignores the sfxEnabled checkbox (preview buttons).
    play(rarity, force) {
      try {
        if (rarity !== 'Epic' && rarity !== 'Mythic') return;
        if (!force && !this.cfg.sfxEnabled) return;
        const volume = this.cfg.sfxVolume;
        if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
        const url = this.cfg.sfxUrls[rarity];
        if (url) this.playFile(url, volume);
        else this.playSynth(rarity, volume);
      } catch (err) {
        console.warn('[Reindeer] SFX failed', err);
      }
    }

    hold(ms) { // counts a sound as active for `ms`
      this.active++;
      setTimeout(() => { this.active = Math.max(0, this.active - 1); }, ms);
    }

    playFile(url, volume) {
      if (!isHttpsUrl(url)) { console.warn('[Reindeer] SFX URL must be an https URL'); return; }
      const audio = new Audio(url);
      audio.volume = volume;
      this.hold(8000);
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch((err) => console.warn('[Reindeer] SFX blocked or failed', err));
    }

    audioContext() {
      if (!this.ctx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor();
        // Shared limiter so overlapping spawns never clip.
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 6;
        comp.connect(this.ctx.destination);
        this.master = comp;
      }
      return this.ctx;
    }

    playSynth(rarity, volume) {
      this.synthWith(volume, (ctx, out, t0) => (rarity === 'Mythic' ? this.mythic(ctx, out, t0) : this.epic(ctx, out, t0)));
    }

    // Snack eating sounds (cozy, short). Respects sfxEnabled and sfxVolume; never throws.
    playSnack(kind) {
      try {
        if (!this.cfg.sfxEnabled) return;
        const volume = this.cfg.sfxVolume;
        if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
        this.synthWith(volume, (ctx, out, t0) => {
          if (kind === 'rare') return this.snackChime(ctx, out, t0);
          if (kind === 'troll') return this.snackBoing(ctx, out, t0);
          return this.snackPop(ctx, out, t0, kind === 'uncommon' ? 1.25 : 1);
        });
      } catch (err) {
        console.warn('[Reindeer] Snack SFX failed', err);
      }
    }

    // Snowball sounds: 'whoosh' on launch, 'thud' on impact. Respects sfxEnabled and sfxVolume; never throws.
    playSnow(kind) {
      try {
        if (!this.cfg.sfxEnabled) return;
        const volume = this.cfg.sfxVolume;
        if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
        this.synthWith(volume, (ctx, out, t0) => (kind === 'whoosh' ? this.snowWhoosh(ctx, out, t0) : this.snowThud(ctx, out, t0)));
      } catch (err) {
        console.warn('[Reindeer] Snowball SFX failed', err);
      }
    }

    noise(ctx, dest, t0, dur) {
      if (!this.noiseBuf) {
        this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.connect(dest);
      src.start(t0, Math.random() * 0.5, dur);
      src.onended = () => { try { src.disconnect(); } catch (e) { /* already gone */ } };
    }

    // Light airy whoosh: band-passed noise sweeping upward.
    snowWhoosh(ctx, dest, t0) {
      const dur = 0.35;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(500, t0);
      bp.frequency.exponentialRampToValueAtTime(2200, t0 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.5, t0 + 0.12);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      bp.connect(g);
      g.connect(dest);
      this.noise(ctx, bp, t0, dur);
      setTimeout(() => { try { bp.disconnect(); g.disconnect(); } catch (e) { /* already gone */ } }, dur * 1000 + 200);
      return dur;
    }

    // Soft punchy thud with a snowy poof on top.
    snowThud(ctx, dest, t0) {
      this.blip(ctx, dest, t0, 190, 55, 0.18, 0.9);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3000, t0);
      lp.frequency.exponentialRampToValueAtTime(500, t0 + 0.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.55, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.2);
      lp.connect(g);
      g.connect(dest);
      this.noise(ctx, lp, t0, 0.22);
      setTimeout(() => { try { lp.disconnect(); g.disconnect(); } catch (e) { /* already gone */ } }, 500);
      return 0.25;
    }

    // Wardrobe unlock chime. level: 'common' | 'rare' | 'ultra'. Respects sfxEnabled and sfxVolume.
    playWardrobe(level) {
      try {
        if (!this.cfg.sfxEnabled) return;
        const volume = this.cfg.sfxVolume;
        if (!(volume > 0) || this.active >= SFX_MAX_VOICES) return;
        this.synthWith(volume, (ctx, out, t0) => this.wardrobeChime(ctx, out, t0, level));
      } catch (err) {
        console.warn('[Reindeer] Wardrobe SFX failed', err);
      }
    }

    // Runs `build(ctx, out, t0)` (returns the sound length in seconds) once the AudioContext is awake.
    synthWith(volume, build) {
      const ctx = this.audioContext();
      if (!ctx) return;
      const asked = Date.now();
      const go = () => {
        try {
          if (Date.now() - asked > SFX_RESUME_GRACE_MS) return; // stale: autoplay unlocked much later
          const out = ctx.createGain();
          out.gain.value = volume * 0.9;
          out.connect(this.master);
          const t0 = ctx.currentTime + 0.03;
          const length = build(ctx, out, t0);
          this.hold(length * 1000 + 200);
          setTimeout(() => { try { out.disconnect(); } catch (e) { /* already gone */ } }, length * 1000 + 300);
        } catch (err) {
          console.warn('[Reindeer] SFX synth failed', err);
        }
      };
      if (ctx.state === 'suspended') {
        try {
          const r = ctx.resume();
          if (r && typeof r.then === 'function') r.then(go).catch(() => { /* autoplay still locked */ });
          else go();
        } catch (err) { /* autoplay still locked */ }
      } else {
        go();
      }
    }

    // One soft bell note: sine fundamental plus quiet upper partials, exponential decay.
    bell(ctx, dest, freq, start, dur, peak, detuneCents) {
      const partials = freq < 2000 ? [[1, 1], [2, 0.28], [3.01, 0.1]] : [[1, 1]];
      partials.forEach(([ratio, amp]) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq * ratio;
        if (detuneCents) osc.detune.value = detuneCents;
        const level = Math.max(0.0002, peak * amp);
        g.gain.setValueAtTime(0.0001, start);
        g.gain.exponentialRampToValueAtTime(level, start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, start + dur / ratio ** 0.35);
        osc.connect(g);
        g.connect(dest);
        osc.start(start);
        osc.stop(start + dur + 0.05);
        osc.onended = () => { try { osc.disconnect(); g.disconnect(); } catch (e) { /* already gone */ } };
      });
    }

    // One short pitched blip that glides f0 -> f1 (the building block of pop / chomp / boing).
    blip(ctx, dest, t0, f0, f1, dur, peak, type) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(f0, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(dest);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
      osc.onended = () => { try { osc.disconnect(); g.disconnect(); } catch (e) { /* already gone */ } };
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
      const notes = level === 'ultra' ? [783.99, 987.77, 1174.66, 1567.98, 1975.53]
        : level === 'rare' ? [880, 1108.73, 1318.51] : [1046.5, 1318.51];
      notes.forEach((f, i) => this.bell(ctx, dest, f, t0 + i * 0.1, 0.55, level === 'ultra' ? 0.16 : 0.12));
      if (level === 'ultra') {
        [2093, 2637.02, 3135.96].forEach((f, i) => this.bell(ctx, dest, f, t0 + 0.5 + i * 0.1, 0.5, 0.06));
        return 1.3;
      }
      return level === 'rare' ? 0.9 : 0.7;
    }

    // Troll / Spicy: comedic startled boing with a squeak on top.
    snackBoing(ctx, dest, t0) {
      this.blip(ctx, dest, t0, 260, 900, 0.14, 0.45, 'triangle');
      this.blip(ctx, dest, t0 + 0.14, 900, 160, 0.3, 0.4, 'triangle');
      this.blip(ctx, dest, t0 + 0.04, 1500, 2100, 0.1, 0.08, 'sawtooth');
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
        this.bell(ctx, dest, f, t0 + 0.4, 1.0, 0.1, -6);
        this.bell(ctx, dest, f, t0 + 0.4, 1.0, 0.1, 6); // detuned pair = slow shimmer
      });
      [2093, 2637.02, 3135.96, 2637.02, 4186].forEach((f, i) => this.bell(ctx, dest, f, t0 + 0.5 + i * 0.12, 0.3, 0.05));
      return 1.45;
    }
  }

  // ---------------------------------------------------------------------------
  // ReactionFx: floating hearts / sparkles that rise from a deer's head after eating a snack.
  // Same lifecycle rules as Effects: one Web Animation each, self-removing, hard-capped.
  // ---------------------------------------------------------------------------
  class ReactionFx {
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

  // ---------------------------------------------------------------------------
  // SnackManager: drops snacks from the sky, lets deer race for them (first come, first served),
  // enforces the on-screen cap and cleans up uneaten snacks. Every timer is tracked so clear() is total.
  // ---------------------------------------------------------------------------
  class SnackManager {
    constructor(layer, world) {
      this.layer = layer;
      this.world = world;
      this.snacks = new Set();   // live snack records (gone ones are removed after their fade)
      this.timers = new Set();   // pending removal timeouts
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
      const id = setTimeout(() => { this.timers.delete(id); fn(); }, ms);
      this.timers.add(id);
    }

    liveSnacks() {
      return Array.from(this.snacks).filter((s) => !s.gone); // Set order = oldest first
    }

    // Drops one random snack (optionally a given tier id) at a random x inside the stage.
    drop(tierId) {
      if (!this.layer) return;
      const tier = SNACK_TIERS.find((t) => t.id === tierId) || this.pickTier();
      const item = pick(tier.snacks);

      const live = this.liveSnacks();
      while (live.length >= this.world.cfg.maxSnacks) this.fade(live.shift()); // oldest uneaten snack goes first

      const el = document.createElement('div');
      el.className = 'snack';
      if (item.img) {
        el.classList.add('snack-img');
        el.style.backgroundImage = cssUrl(item.img);
      } else {
        el.textContent = item.glyph;
      }
      this.layer.appendChild(el);

      const snack = {
        el, tier, item,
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
        if (d < bestDist) { bestDist = d; best = s; }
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
      snack.el.classList.add('fade');
      this.after(SNACK_FADE_MS, () => this.discard(snack));
    }

    // First deer to call this wins; everyone else who was heading for the same snack is "missed out".
    eat(snack, deer) {
      if (snack.gone || deer.destroyed) return;
      snack.gone = true;
      snack.el.classList.add('eaten');
      this.after(250, () => this.discard(snack));
      // Every deer that was heading for this snack stops chasing, but only the closest few show a sweat drop.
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
      snack.el.style.transform =
        'translate3d(' + (snack.x - SNACK_SIZE / 2).toFixed(1) + 'px,' + (snack.y - SNACK_SIZE).toFixed(1) + 'px,0)';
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
          snack.emptyMs = deerCount === 0 ? snack.emptyMs + ms : 0; // a newly arrived deer resets the wait
          if (snack.emptyMs >= SNACK_EMPTY_STAGE_MS || snack.ageMs >= SNACK_MAX_LIFE_MS) this.fade(snack);
        }
      });

      // Idle / wandering deer look for snacks a few times per second.
      this.pollMs += ms;
      if (this.pollMs >= SNACK_POLL_MS) {
        this.pollMs = 0;
        this.world.map.forEach((deer) => deer.noticeSnack());
      }
    }

    clear() {
      this.timers.forEach((id) => clearTimeout(id));
      this.timers.clear();
      this.snacks.forEach((snack) => { if (snack.el.parentNode) snack.el.parentNode.removeChild(snack.el); });
      this.snacks.clear();
      this.pollMs = 0;
    }
  }

  // ---------------------------------------------------------------------------
  // SnowFx: snowball projectiles, impact particles and orbiting dizzy stars.
  // Everything is driven by World.update (one rAF loop), so a ball can track the target's live position.
  // Snowballs + particles live in #snow-layer; dizzy stars live in the top #emote-layer (fx_emotes).
  // ---------------------------------------------------------------------------
  class SnowFx {
    constructor(world, snowLayer, emoteLayer) {
      this.world = world;
      this.snowLayer = snowLayer;
      this.emoteLayer = emoteLayer;
      this.balls = [];
      this.particles = [];
      this.dizzy = new Map(); // Reindeer -> { el, stars, phase }
    }

    // Aim point: the head / upper body of a deer.
    static aim(deer) {
      return { x: deer.headX(), y: deer.y - deer.displayH() * 0.7 };
    }

    // Throws from `sender` (a Reindeer, or null = from a screen edge) at `target`. Returns false if refused.
    throwAt(target, sender) {
      if (!target || target.destroyed || this.balls.length >= SNOW_MAX_BALLS) return false;
      const self = sender === target;
      let from;
      if (sender && !sender.destroyed) from = SnowFx.aim(sender);
      else from = { x: Math.random() < 0.5 ? -20 : STAGE_W + 20, y: GROUND_Y - 80 };

      const el = document.createElement('div');
      el.className = 'snowball';
      el.style.backgroundImage = cssUrl(SNOW_BALL_URI);
      this.snowLayer.appendChild(el);
      this.balls.push({
        el, target, from, last: SnowFx.aim(target), t: 0, rot: 0,
        duration: SNOW_FLIGHT_MIN_MS + Math.random() * (SNOW_FLIGHT_MAX_MS - SNOW_FLIGHT_MIN_MS),
        arc: self ? SNOW_SELF_ARC_PX : SNOW_ARC_PX
      });
      if (this.world.sfx) this.world.sfx.playSnow('whoosh');
      return true;
    }

    impact(x, y, target) {
      if (this.world.sfx) this.world.sfx.playSnow('thud');
      const n = SNOW_PARTICLES_MIN + Math.floor(Math.random() * (SNOW_PARTICLES_MAX - SNOW_PARTICLES_MIN + 1));
      this.burst(x, y, n, 1);
      if (target && !target.destroyed) {
        target.hitBySnowball();
        this.attachDizzy(target);
        this.burst(x, y - 8, 4, 0.4); // brief snow specks
      }
    }

    burst(x, y, count, speed) {
      for (let i = 0; i < count; i++) {
        if (this.particles.length >= SNOW_MAX_PARTICLES) return;
        const el = document.createElement('div');
        el.className = 'snow-particle' + (Math.random() < 0.35 ? ' ice' : '');
        const size = 4 + Math.floor(Math.random() * 2) * 2;
        el.style.width = el.style.height = size + 'px';
        this.snowLayer.appendChild(el);
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.6; // mostly an upward fan
        const v = (2 + Math.random() * 4) * speed;
        this.particles.push({
          el, size, x, y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v, life: 0, max: 450 + Math.random() * 350
        });
      }
    }

    attachDizzy(deer) {
      if (this.dizzy.has(deer)) return; // already showing; hitBySnowball() refreshed the timer
      const el = document.createElement('div');
      el.className = 'dizzy-stars';
      const stars = [0, 1, 2].map(() => {
        const s = document.createElement('div');
        s.className = 'dizzy-star';
        s.style.backgroundImage = cssUrl(SNOW_STAR_URI);
        el.appendChild(s);
        return s;
      });
      this.emoteLayer.appendChild(el);
      this.dizzy.set(deer, { el, stars, phase: Math.random() * Math.PI * 2 });
    }

    removeDizzy(deer) {
      const fx = this.dizzy.get(deer);
      if (!fx) return;
      if (fx.el.parentNode) fx.el.parentNode.removeChild(fx.el);
      this.dizzy.delete(deer);
    }

    update(delta) {
      const ms = delta * 16.667;

      for (let i = this.balls.length - 1; i >= 0; i--) {
        const b = this.balls[i];
        b.t += ms;
        if (b.target && !b.target.destroyed) b.last = SnowFx.aim(b.target); // live tracking
        const u = Math.min(1, b.t / b.duration);
        const x = b.from.x + (b.last.x - b.from.x) * u;
        const y = b.from.y + (b.last.y - b.from.y) * u - 4 * b.arc * u * (1 - u);
        b.rot += ms * 0.9;
        b.el.style.transform = 'translate3d(' + (x - SNOW_BALL_PX / 2).toFixed(1) + 'px,' + (y - SNOW_BALL_PX / 2).toFixed(1) +
          'px,0) rotate(' + b.rot.toFixed(0) + 'deg)';
        if (u >= 1) {
          this.impact(b.last.x, b.last.y, b.target);
          if (b.el.parentNode) b.el.parentNode.removeChild(b.el);
          this.balls.splice(i, 1);
        }
      }

      const g = SNOW_PARTICLE_GRAVITY * delta;
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life += ms;
        if (p.life >= p.max) {
          if (p.el.parentNode) p.el.parentNode.removeChild(p.el);
          this.particles.splice(i, 1);
          continue;
        }
        p.vy += g;
        p.x += p.vx * delta;
        p.y += p.vy * delta;
        p.el.style.opacity = (1 - p.life / p.max).toFixed(2);
        p.el.style.transform = 'translate3d(' + (p.x - p.size / 2).toFixed(1) + 'px,' + (p.y - p.size / 2).toFixed(1) + 'px,0)';
      }

      Array.from(this.dizzy.entries()).forEach(([deer, fx]) => {
        if (deer.destroyed || deer.emotion !== 'dizzy') { this.removeDizzy(deer); return; }
        fx.phase += ms * 0.008;
        const cx = deer.x + deer.shakeX, cy = deer.y - deer.displayH() + 6; // just above the antlers
        fx.stars.forEach((star, i) => {
          const a = fx.phase + (i * Math.PI * 2) / fx.stars.length;
          star.style.opacity = (0.6 + 0.4 * Math.sin(a + 1.5)).toFixed(2);
          star.style.transform = 'translate3d(' + (cx + Math.cos(a) * 26 - 7).toFixed(1) + 'px,' +
            (cy + Math.sin(a) * 8 - 7).toFixed(1) + 'px,0)';
        });
      });
    }

    clear() {
      this.balls.forEach((b) => { if (b.el.parentNode) b.el.parentNode.removeChild(b.el); });
      this.particles.forEach((p) => { if (p.el.parentNode) p.el.parentNode.removeChild(p.el); });
      this.balls = [];
      this.particles = [];
      Array.from(this.dizzy.keys()).forEach((d) => this.removeDizzy(d));
    }
  }

  // ---------------------------------------------------------------------------
  // World: owns all reindeer and applies game events / commands to them
  // ---------------------------------------------------------------------------
  class World {
    constructor(layers, cfg, assets, sfx) {
      this.layers = layers;
      this.cfg = cfg;
      this.assets = assets;
      this.sfx = sfx;
      this.map = new Map();     // login -> Reindeer
      this.pending = new Map(); // login -> timeout id of a delayed replacement spawn
      this.sweatCount = 0;      // sweat drops currently on screen
      this.equippedFor = null;  // (login) => { head, neck, back } | null; set by GameLogic
      this.effects = new Effects(layers.fx);
      this.reactions = new ReactionFx(layers.icons);
      this.snacks = new SnackManager(layers.snacks, this);
      this.snow = new SnowFx(this, layers.snow, layers.emotes);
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
      if (!deer || (expected && deer !== expected)) return;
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
        case 'DUPLICATE':
          if (deer) {
            deer.jump();
            deer.showNametag();
            deer.sayTemporary(msg.duplicate, 'cloud');
          }
          break;

        case 'SPAWN':
          if (evt.isUpgrade) {
            this.replaceDeer(key, 'right', evt.data, true);
          } else {
            this.spawn(evt.data);
            this.announce(evt.data.rarity);
          }
          break;

        case 'FIND_DEER':
          if (deer) {
            deer.jump();
            deer.showNametag();
            if (deer.wish) deer.restoreWish();
          }
          break;

        case 'WISH':
          if (deer) {
            deer.addWish(evt.wish, evt.bubbleType, evt.wishHtml);
          }
          break;

        case 'STATS':
          if (deer) {
            deer.jump();
            deer.showNametag();
            deer.sayTemporary(evt.text, 'cloud'); // saved wish is restored when it expires
          }
          break;

        case 'WISH_EMPTY':
          if (deer) {
            deer.jump();
            deer.showNametag();
            if (deer.wish) deer.restoreWish(); else deer.sayTemporary(msg.noWish, 'cloud');
          }
          break;

        case 'SWITCH_DEER':
          if (!evt.success) {
            if (deer) {
              deer.jump();
              deer.showNametag();
              deer.sayTemporary(msg.noRarity.replace('{rarity}', evt.targetRarity), 'cloud');
            }
          } else if (deer) {
            this.replaceDeer(key, evt.exitDirection, evt.data);
          } else {
            this.spawn(evt.data);
          }
          break;

        case 'DELETE_WISH':
          if (deer) {
            deer.showNametag();
            if (deer.wish) {
              deer.deleteWish();
              deer.sayTemporary(msg.wishDeleted, 'cloud', 3000);
            } else {
              deer.sayTemporary(msg.noWish, 'cloud', 3000);
            }
            deer.jump();
          }
          break;

        case 'USER_OFFLINE':
          if (deer && !deer.leaving) {
            deer.jump();
            deer.showNametag();
            deer.sayTemporary(pick(msg.bye), 'cloud');
            deer.leave(evt.exitDirection || 'left');
          }
          break;
      }
    }

    command(type) {
      this.map.forEach((deer) => {
        if (type === 'JUMP_ALL') deer.jump();
        else if (type === 'RUN_LEFT') deer.runAway('left');
        else if (type === 'RUN_RIGHT') deer.runAway('right');
        else if (type === 'ZERO_GRAVITY') deer.enableZeroGravity();
      });
    }

    // Removes every deer (sprite, name tag, bubble) and any delayed replacement spawn.
    clear() {
      this.pending.forEach((id) => clearTimeout(id));
      this.pending.clear();
      this.map.forEach((deer) => deer.destroy());
      this.map.clear();
      this.effects.clear();
      this.reactions.clear();
      this.snacks.clear();
      this.snow.clear();
      this.sweatCount = 0;
    }

    update(delta) {
      Array.from(this.map.values()).forEach((deer) => deer.update(delta));
      this.snacks.update(delta);
      this.snow.update(delta);
    }
  }

  // ---------------------------------------------------------------------------
  // GameLogic: redemptions, chat commands, presence. Mutates `state`, drives `world`.
  // ---------------------------------------------------------------------------
  class GameLogic {
    constructor(state, world, cfg, persister) {
      this.state = state;
      this.world = world;
      this.cfg = cfg;
      this.persister = persister;
      this.lastSeen = {};
      this.seenRedemptions = new Set();
      // Order matters: the first key contained in the reward title wins.
      this.commands = [
        ['spawn reindeer', (e) => this.handleSpawn(e)],
        ['make a wish', (e) => this.handleWish(e)],
        ['run left', () => this.triggerAction('RUN_LEFT')],
        ['run right', () => this.triggerAction('RUN_RIGHT')],
        ['jump all', () => this.triggerAction('JUMP_ALL')],
        ['zero gravity', () => this.triggerAction('ZERO_GRAVITY')],
        ['find my deer', (e) => this.handleFindDeer(e)]
      ];
      // Chat subcommand -> the same action a channel point reward triggers.
      this.chatActions = { left: 'RUN_LEFT', right: 'RUN_RIGHT', jump: 'JUMP_ALL', zero: 'ZERO_GRAVITY' };
      this.lastActionAt = 0; // global cooldown for chat-triggered actions
      this.lastStatsAt = {}; // per-user cooldown for !reindeer stats
      this.emoteCache = new Map();    // "login|text" -> { html, at }  (SE chat message arrived first)
      this.pendingEmotes = new Map(); // "login|text" -> { at }        (EventSub redemption arrived first)
      this.testWardrobe = {};         // wardrobe of the temporary test deer (never saved)
      this.seenTips = new Set();      // tip ids already processed (SE may redeliver)
      this.lastWardrobeAt = {};       // per-user cooldown for !wardrobe
      this.world.equippedFor = (login) => this.equippedOf(login);
      this.hitQueue = [];        // FIFO of { sender, target } snowball throws
      this.hitPending = new Set(); // senders with a throw in the queue (anti-spam: max 1 each)
      this.lastHitAt = 0;        // Date.now() of the last queued throw
      setInterval(() => this.processHits(), SNOW_POLL_MS);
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
      if (typeof tagBadges === 'string') tagBadges.split(',').forEach((b) => badges.push(lc(b.split('/')[0])));
      return badges;
    }

    isModOrBroadcaster(data) {
      const badges = this.badgesOf(data);
      return badges.includes('broadcaster') || badges.includes('moderator');
    }

    // Strict: moderators and VIPs do NOT qualify.
    isBroadcaster(data) {
      return this.badgesOf(data).includes('broadcaster');
    }

    // Spawns a real Mythic deer (aura + star trail) outside the game tables: no gacha roll,
    // no collection, no pity, no saving. Spawning again replaces the previous test deer.
    spawnTestMythic() {
      this.lastSeen[TEST_KEY] = Date.now();
      const deer = this.world.spawn({
        owner: 'Test Mythic',
        login: TEST_KEY,
        wish: '',
        rarity: 'Mythic',
        bubbleType: 'default',
        timestamp: Date.now()
      });
      deer.later(TEST_DEER_MS, () => deer.leave('right'));
      this.world.announce('Mythic');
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

    // ---- snowballs: !reindeer hit <target> ----
    // Target must be a deer currently on screen (leading @ and case ignored); otherwise null.
    findHitTarget(raw) {
      const key = lc(stripInvisible(raw)).trim().replace(/^@+/, '');
      const deer = key ? this.world.map.get(key) : null;
      return deer && !deer.destroyed && !deer.exiting ? deer : null;
    }

    handleHit(sender, rawTarget) {
      const target = this.findHitTarget(rawTarget);
      if (!target) return;                    // missing / unknown target: silently ignore
      if (this.hitPending.has(sender)) return; // one pending throw per sender
      this.hitPending.add(sender);
      this.hitQueue.push({ sender, target: target.key });
      this.processHits();
    }

    // At most one throw per SNOW_INTERVAL_MS. Jobs whose target left meanwhile are dropped without using the slot.
    processHits() {
      if (Date.now() - this.lastHitAt < SNOW_INTERVAL_MS) return;
      while (this.hitQueue.length) {
        const job = this.hitQueue.shift();
        this.hitPending.delete(job.sender);
        const target = this.findHitTarget(job.target);
        if (!target) continue;
        const from = this.world.map.get(job.sender) || null;
        if (this.world.snow.throwAt(target, from && !from.destroyed ? from : null)) {
          this.lastHitAt = Date.now();
          return;
        }
      }
    }

    // Settings button: instant snowball at a random deer on screen, no queue / interval. Returns false when empty.
    testHit() {
      const deer = Array.from(this.world.map.values()).filter((d) => !d.destroyed && !d.exiting);
      if (!deer.length) return false;
      return this.world.snow.throwAt(pick(deer), null);
    }

    // ---- reset (settings button) ----
    resetAll() {
      this.hitQueue = [];
      this.hitPending.clear();
      Object.keys(this.state).forEach((table) => {
        Object.keys(this.state[table]).forEach((k) => delete this.state[table][k]);
      });
      this.lastSeen = {};
      this.seenRedemptions.clear();
      this.lastActionAt = 0;
      this.lastStatsAt = {};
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
      if (deer) { deer.cancelLeaving(); return; }
      const entry = this.state.gameState[login];
      if (entry && !this.world.pending.has(login)) this.world.spawn(Object.assign({}, entry, { login }));
    }

    sweep() {
      if (!this.cfg.inactivityMs) return;
      const now = Date.now();
      this.world.map.forEach((deer, key) => {
        if (deer.leaving) return;
        if (now - (this.lastSeen[key] || 0) > this.cfg.inactivityMs) {
          this.world.apply({ type: 'USER_OFFLINE', key, exitDirection: Math.random() < 0.5 ? 'left' : 'right' });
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
      if (login) this.touch(login); // any redemption counts as activity
      const title = lc(event.reward.title).trim();
      // Feed reward (non-text redemption): drops one random snack. Same CONTAINS matching as the others.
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
      const name = data.displayName || data.nick;
      this.touch(login);

      // Text-input reward messages carry the emote metadata EventSub lacks.
      const isReward = !!(data.tags && data.tags['custom-reward-id']);
      this.onEmoteMessage(login, data, renderedText, isReward);
      if (isReward) return; // a reward's text is a wish, never a command

      const parts = String(data.text || '').trim().split(/\s+/);
      const first = lc(parts[0]);
      if (first === '!equip' || first === '!unequip' || first === '!wardrobe') {
        this.handleWardrobeCommand(login, name, first, parts.slice(1));
        return;
      }
      if (first !== '!reindeer') return;
      const sub = lc(parts[1]);
      if (sub === 'change') this.handleChange(login, name, parts.slice(2).join(' '));
      else if (sub === 'deletewish') this.handleDeleteWish(login);
      else if (sub === 'stats') this.handleStats(login);
      else if (sub === 'test') {
        if (lc(parts[2]) === 'mythic' && this.isBroadcaster(data)) this.spawnTestMythic();
      }
      else if (sub === 'hit') this.handleHit(login, parts[2]);
      else if (this.chatActions[sub]) this.handleActionCommand(data, this.chatActions[sub]);
    }

    // ---- emotes: reconcile EventSub (plain text) with the SE chat message (emote metadata) ----
    emoteKey(login, text) { return login + '|' + text; }

    pruneEmotes() {
      const cutoff = Date.now() - EMOTE_WINDOW_MS;
      [this.emoteCache, this.pendingEmotes].forEach((map) => {
        map.forEach((v, k) => { if (v.at < cutoff) map.delete(k); });
      });
    }

    debugLog(...args) {
      if (this.cfg.debug) console.log('[EmoteDebug]', ...args);
    }

    onEmoteMessage(login, data, renderedText, isReward) {
      const text = normalizeMatchText(data.text);
      if (!text) return;
      this.pruneEmotes();
      const key = this.emoteKey(login, text);
      const pending = this.pendingEmotes.get(key);
      const hasEmotes = Array.isArray(data.emotes) && data.emotes.length > 0;
      const hasRenderedImg = typeof renderedText === 'string' && /<img/i.test(renderedText);

      if (this.cfg.debug && (hasEmotes || hasRenderedImg || isReward || pending)) {
        const clip = (v) => { const j = JSON.stringify(v); return j && j.length > 600 ? j.slice(0, 600) + '...' : j; };
        this.debugLog('SE message', {
          nick: data.nick,
          text: data.text,
          rewardId: data.tags && data.tags['custom-reward-id'],
          emotes: clip(data.emotes),
          renderedText: clip(renderedText),
          matchedPendingRedemption: !!pending
        });
      }
      if (!hasEmotes && !hasRenderedImg) return;

      const fromEmotes = buildEmoteHtml(String(data.text), data.emotes);
      const html = fromEmotes || buildHtmlFromRendered(renderedText);
      if (!html) { this.debugLog('no usable emote in message from', login); return; }
      this.debugLog('emote html built from', fromEmotes ? 'data.emotes' : 'renderedText', html);

      if (pending) { // EventSub came first: upgrade the wish that is already on screen / saved
        this.pendingEmotes.delete(key);
        this.applyWishHtml(login, pending.wish, html);
      } else {       // chat message came first (or unrelated chat): keep it briefly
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
        this.debugLog('redemption matched cached chat message for', login);
        return cached.html;
      }
      this.pendingEmotes.set(key, { at: Date.now(), wish: storedWish });
      this.debugLog('redemption waiting for chat message from', login, 'key=', key);
      return null;
    }

    applyWishHtml(login, storedWish, html) {
      const entry = this.state.gameState[login];
      if (!entry || entry.wish !== storedWish) return; // wish changed in the meantime
      entry.wishHtml = html;
      this.persister.save();
      const deer = this.world.map.get(login);
      if (deer && deer.wish === entry.wish) deer.upgradeWishHtml(html);
    }

    // ---- wardrobe (tips) ----
    wardrobeTable(login) { return login === TEST_TIP_KEY ? this.testWardrobe : this.state.wardrobe; }

    // The user's closet { owned: [ids], equipped: { head, neck, back } }, sanitized against the item config.
    wardrobeRecord(login, create) {
      const table = this.wardrobeTable(login);
      let rec = table[login];
      if (!isPlainObject(rec)) {
        if (!create) return null;
        rec = { owned: [], equipped: {} };
        table[login] = rec;
      }
      rec.owned = (Array.isArray(rec.owned) ? rec.owned : []).filter((id, i, a) => WARDROBE_ITEMS[id] && a.indexOf(id) === i);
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

    saveWardrobe(login) { if (login !== TEST_TIP_KEY) this.persister.save(); }

    // Tip name -> login: matches (case-insensitively) a deer on screen, a saved user, or a saved display name.
    resolveTipLogin(rawName) {
      const n = lc(rawName).trim();
      if (!n) return '';
      if (this.world.map.has(n) || this.state.gameState[n]) return n;
      let found = '';
      this.world.map.forEach((deer, key) => { if (!found && lc(deer.data.owner) === n) found = key; });
      if (found) return found;
      Object.keys(this.state.gameState).forEach((key) => {
        if (!found && lc(this.state.gameState[key].owner) === n) found = key;
      });
      return found || n;
    }

    // StreamElements tip. `isTest` = settings test button: ignores the enable checkbox, never saves.
    onTip(event, isTest) {
      if (!event || (!isTest && !this.cfg.wardrobeEnabled)) return;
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
      const rawName = String(event.name || event.username || event.displayName || '').trim().replace(/^@/, '');
      const login = isTest ? TEST_TIP_KEY : this.resolveTipLogin(rawName);
      if (!login) return;
      this.grantWardrobeItem(login, isTest ? 'Test Tip' : rawName, amount);
    }

    testTip(kind) {
      const amount = kind === 'ultra' ? this.cfg.wardrobeTipUltra : kind === 'rare' ? this.cfg.wardrobeTipRare : this.cfg.wardrobeTipMin;
      this.onTip({ name: 'Test Tip', amount }, true);
    }

    // Picks an unowned item: the rolled rarity first, then the tier's allowed rarities (keeps the Rare+/Ultra
    // guarantee), then anything unowned. Returns an item id, or null when the closet is complete.
    rollWardrobeItem(rec, tier, rng = Math.random) {
      const table = WARDROBE_ROLLS[tier] || WARDROBE_ROLLS.basic;
      let r = rng() * table.reduce((sum, t) => sum + t[1], 0);
      let rarity = table[table.length - 1][0];
      for (const [name, weight] of table) {
        if (r < weight) { rarity = name; break; }
        r -= weight;
      }
      const owned = new Set(rec.owned);
      const unowned = (rarities) => WARDROBE_ITEM_IDS.filter((id) =>
        !owned.has(id) && (!rarities || rarities.includes(WARDROBE_ITEMS[id].rarity)));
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
      if (deer) { deer.cancelLeaving(); return deer; }
      if (this.world.pending.has(login)) return null;
      deer = this.world.spawn({ owner: name, login, wish: '', rarity: 'Common', bubbleType: 'default', timestamp: Date.now() });
      deer.later(TIP_DEER_MS, () => deer.leave('right')); // temporary: not saved in gameState
      return deer;
    }

    // level: 'common' | 'rare' | 'ultra' | 'grand' (500+ tip or finished closet)
    celebrate(deer, level) {
      const H = deer.displayH();
      const x = deer.headX();
      const y = deer.y - H * 0.9;
      const count = { common: 6, rare: 9, ultra: 12, grand: 20 }[level] || 6;
      this.world.reactions.burst(x, y, '✨', count, 'sparkle', '', H * 0.2, H / 96);
      if (level === 'grand') {
        for (let i = 0; i < 14; i++) {
          this.world.effects.star(x + (Math.random() - 0.5) * H * 0.9, y + Math.random() * H * 0.6, deer.facing);
        }
      }
      deer.jump();
      deer.showNametag();
    }

    grantWardrobeItem(login, name, amount) {
      const tier = amount >= this.cfg.wardrobeTipUltra ? 'ultra' : amount >= this.cfg.wardrobeTipRare ? 'rare' : 'basic';
      const rec = this.wardrobeRecord(login, true);
      const id = this.rollWardrobeItem(rec, tier);
      const item = id ? WARDROBE_ITEMS[id] : null;
      if (item) {
        rec.owned.push(id);
        rec.equipped[item.slot] = id; // auto-equip (replaces whatever was in that slot)
        this.saveWardrobe(login);
      }
      const deer = this.ensureWardrobeDeer(login, name);
      const sfx = this.world.sfx;
      if (!item) { // everything owned: celebrate instead
        if (deer) {
          this.celebrate(deer, 'grand');
          deer.sayTemporary('👑 VIP! Wardrobe complete!', 'love', 6000);
        }
        if (sfx) sfx.playWardrobe('ultra');
        return;
      }
      const rarityKey = lc(item.rarity);
      if (deer) {
        deer.setGear(rec.equipped);
        this.celebrate(deer, tier === 'ultra' ? 'grand' : rarityKey);
        deer.sayTemporary('🎁 Unlocked ' + item.name + '!', 'cloud', 6000);
      }
      if (sfx) sfx.playWardrobe(rarityKey);
    }

    // !equip <item_id> | !unequip <head|neck|back|all> | !wardrobe
    handleWardrobeCommand(login, name, cmd, args) {
      if (!this.cfg.wardrobeEnabled) return;
      const rec = this.wardrobeRecord(login, false);
      let deer = this.world.map.get(login);
      if (!deer && rec && rec.owned.length) deer = this.ensureWardrobeDeer(login, name);
      if (!deer) return;

      if (cmd === '!wardrobe') {
        const now = Date.now();
        if (now - (this.lastWardrobeAt[login] || 0) < this.cfg.statsCooldownMs) return;
        this.lastWardrobeAt[login] = now;
        deer.jump();
        deer.showNametag();
        const text = rec && rec.owned.length
          ? 'Wardrobe ' + rec.owned.length + '/' + WARDROBE_ITEM_IDS.length + ': ' + rec.owned.join(', ')
          : 'No outfits yet - tips unlock accessories!';
        deer.sayTemporary(text, 'cloud', 10000);
        return;
      }

      if (cmd === '!equip') {
        const id = lc(args.join('_')).replace(/[\s-]+/g, '_');
        const item = WARDROBE_ITEMS[id];
        if (!item || !rec || !rec.owned.includes(id)) {
          if (id) deer.sayTemporary('Not unlocked: ' + id, 'cloud', 4000);
          return;
        }
        rec.equipped[item.slot] = id;
        this.saveWardrobe(login);
        deer.setGear(rec.equipped);
        this.celebrate(deer, 'common');
        deer.sayTemporary('Equipped ' + item.name + '!', 'cloud', 3000);
        return;
      }

      // !unequip
      const which = lc(args[0]);
      if (!rec || !(which === 'all' || WARDROBE_SLOTS.includes(which))) {
        deer.sayTemporary('Use: !unequip head|neck|back|all', 'cloud', 4000);
        return;
      }
      WARDROBE_SLOTS.forEach((slot) => { if (which === 'all' || which === slot) rec.equipped[slot] = null; });
      this.saveWardrobe(login);
      deer.setGear(rec.equipped);
      deer.sayTemporary('Outfit updated!', 'cloud', 3000);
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

      // "Beat your best": compare against the best rarity unlocked BEFORE this roll.
      const owned = this.state.collection[login] || [];
      const best = owned.reduce((m, r) => Math.max(m, RARITY_SCORE[r] || 0), 0);
      const score = RARITY_SCORE[result.rarity] || 0;
      const current = this.state.gameState[login];

      this.unlockRarity(login, result.rarity);

      if (current && score <= best) {
        this.persister.save();
        this.world.apply({ type: 'DUPLICATE', key: login });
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
      this.world.apply({ type: 'SPAWN', key: login, data: payload, isUpgrade: !!current });
    }

    handleFindDeer(event) {
      const { login } = this.userOf(event);
      if (!login) return;
      this.touch(login);
      const entry = this.state.gameState[login];
      this.world.apply({ type: 'FIND_DEER', key: login, wish: entry ? entry.wish : null });
    }

    handleWish(event) {
      const { login } = this.userOf(event);
      if (!login) return;
      this.touch(login);

      const wish = this.cleanInput(event.user_input);
      const entry = this.state.gameState[login];
      if (!entry) return;
      if (!wish) { // no text given: show the saved wish again (or hint that there is none)
        this.world.apply({ type: 'WISH_EMPTY', key: login });
        return;
      }

      entry.wish = wish;
      entry.wishHtml = this.resolveWishHtml(login, event.user_input, wish);
      entry.bubbleType = analyzeWish(wish);
      this.persister.save();
      this.world.apply({ type: 'WISH', key: login, wish, wishHtml: entry.wishHtml, bubbleType: entry.bubbleType });
    }

    handleChange(login, name, rawRarity) {
      const wanted = lc(rawRarity).trim();
      if (!wanted) return;
      const target = cap(wanted);
      if (!RARITIES.includes(target)) return;

      const owned = this.state.collection[login] || [];
      if (!owned.includes(target)) {
        this.world.apply({ type: 'SWITCH_DEER', key: login, success: false, targetRarity: target });
        return;
      }

      const current = this.state.gameState[login];
      const payload = {
        owner: current ? current.owner : name,
        login,
        wish: current ? current.wish : this.cfg.msg.comeback,
        wishHtml: current ? current.wishHtml || null : null,
        rarity: target,
        bubbleType: current ? current.bubbleType : 'default',
        timestamp: Date.now()
      };
      this.state.gameState[login] = payload;
      this.persister.save();
      this.world.apply({
        type: 'SWITCH_DEER',
        key: login,
        success: true,
        data: payload,
        exitDirection: Math.random() < 0.5 ? 'left' : 'right'
      });
    }

    handleStats(login) {
      // touch() already brought the viewer's deer back from saved data, so no deer = no deer yet.
      if (!this.world.map.has(login)) return;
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
      this.world.apply({ type: 'STATS', key: login, text });
    }

    handleDeleteWish(login) {
      const entry = this.state.gameState[login];
      // The deer (restored by touch() when needed) still holds the wish, so the world can report it.
      this.world.apply({ type: 'DELETE_WISH', key: login });
      if (entry) {
        entry.wish = null;
        entry.wishHtml = null;
        entry.bubbleType = 'default';
        this.persister.save();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // EventSub WebSocket client (channel point redemptions)
  // ---------------------------------------------------------------------------
  class EventSubClient {
    constructor(opts) {
      this.clientId = opts.clientId;
      this.token = opts.token;
      this.broadcasterId = opts.broadcasterId;
      this.onRedemption = opts.onRedemption;
      this.onStatus = opts.onStatus || (() => {});
      this.ws = null;          // active socket
      this.nextWs = null;      // socket being migrated to after session_reconnect
      this.stopped = false;
      this.retry = 0;
      this.reconnectTimer = null;
      this.watchdog = null;
      this.keepaliveMs = 10000;
      this.seenIds = new Set();
    }

    async start() {
      const problem = await this.validate();
      if (problem) { this.fail(problem); return; }
      this.connect();
    }

    stop() {
      this.stopped = true;
      clearTimeout(this.reconnectTimer);
      clearTimeout(this.watchdog);
      [this.ws, this.nextWs].forEach((s) => { if (s) { try { s.close(); } catch (e) { /* already closed */ } } });
    }

    fail(text) {
      console.error('[Reindeer] EventSub: ' + text);
      this.onStatus('error', text);
      this.stop();
    }

    async validate() {
      try {
        const res = await fetch('https://id.twitch.tv/oauth2/validate', { headers: { Authorization: 'OAuth ' + this.token } });
        if (res.status === 401) return 'OAuth token is invalid or expired.';
        if (!res.ok) return null;
        const info = await res.json();
        if (info.client_id && info.client_id !== this.clientId) return 'Token was issued for a different Client ID.';
        if (info.user_id && info.user_id !== this.broadcasterId) return 'Token does not belong to the configured Broadcaster ID.';
        if (Array.isArray(info.scopes) && !info.scopes.includes('channel:read:redemptions')) return 'Token is missing the channel:read:redemptions scope.';
      } catch (err) { /* offline or blocked: let the subscribe call decide */ }
      return null;
    }

    connect() {
      if (this.stopped) return;
      this.onStatus('connecting');
      this.open(EVENTSUB_URL, false);
    }

    open(url, migrating) {
      let ws;
      try { ws = new WebSocket(url); } catch (err) { this.scheduleReconnect(); return; }
      if (migrating) this.nextWs = ws; else this.ws = ws;
      ws.addEventListener('message', (ev) => this.onMessage(ws, ev.data, migrating));
      ws.addEventListener('close', () => this.onClose(ws));
      ws.addEventListener('error', () => { try { ws.close(); } catch (e) { /* already closed */ } });
    }

    armWatchdog() {
      clearTimeout(this.watchdog);
      this.watchdog = setTimeout(() => {
        // Nothing (not even a keepalive) arrived in time: treat the socket as dead.
        if (this.ws) { try { this.ws.close(); } catch (e) { /* already closed */ } }
      }, this.keepaliveMs + 5000);
    }

    onMessage(ws, raw, migrating) {
      let msg;
      try { msg = JSON.parse(raw); } catch (err) { return; }
      const meta = msg.metadata || {};
      if (meta.message_id) {
        if (this.seenIds.has(meta.message_id)) return; // Twitch may redeliver; never double-process
        this.seenIds.add(meta.message_id);
        if (this.seenIds.size > 200) this.seenIds.delete(this.seenIds.values().next().value);
      }
      if (ws === this.ws || ws === this.nextWs) this.armWatchdog();

      switch (meta.message_type) {
        case 'session_welcome': {
          const session = (msg.payload && msg.payload.session) || {};
          if (session.keepalive_timeout_seconds) this.keepaliveMs = session.keepalive_timeout_seconds * 1000;
          this.armWatchdog();
          if (migrating) {
            // Subscriptions carry over to the new session: swap sockets, do NOT resubscribe.
            const old = this.ws;
            this.ws = ws;
            this.nextWs = null;
            if (old) { try { old.close(); } catch (e) { /* already closed */ } }
            this.onStatus('connected');
          } else {
            this.subscribe(ws, session.id);
          }
          break;
        }
        case 'session_reconnect': {
          const url = msg.payload && msg.payload.session && msg.payload.session.reconnect_url;
          if (url && !this.nextWs) this.open(url, true);
          break;
        }
        case 'notification': {
          const p = msg.payload || {};
          if (p.subscription && p.subscription.type === REDEMPTION_TYPE) this.onRedemption(p.event);
          break;
        }
        case 'revocation':
          this.fail('Subscription was revoked by Twitch (token or permissions changed).');
          break;
        default: // session_keepalive and anything unknown: the watchdog re-arm above is all we need
          break;
      }
    }

    async subscribe(ws, sessionId) {
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), 8000); // Twitch closes the socket (4003) after ~10 s
      try {
        const res = await fetch(HELIX_SUBSCRIPTIONS, {
          method: 'POST',
          signal: abort.signal,
          headers: {
            Authorization: 'Bearer ' + this.token,
            'Client-Id': this.clientId,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            type: REDEMPTION_TYPE,
            version: '1',
            condition: { broadcaster_user_id: this.broadcasterId },
            transport: { method: 'websocket', session_id: sessionId }
          })
        });
        if (res.ok) {
          this.retry = 0;
          this.onStatus('connected');
        } else if (res.status === 400 || res.status === 401 || res.status === 403) {
          this.fail('Subscription rejected (HTTP ' + res.status + '). Check Client ID, token, scope and Broadcaster ID.');
        } else {
          throw new Error('HTTP ' + res.status);
        }
      } catch (err) {
        if (this.stopped) return;
        console.warn('[Reindeer] EventSub subscribe failed: ' + err.message);
        try { ws.close(); } catch (e) { /* already closed */ } // onClose schedules the retry
      } finally {
        clearTimeout(timeout);
      }
    }

    onClose(ws) {
      if (ws === this.nextWs) { this.nextWs = null; return; } // failed migration: old socket stays active
      if (ws !== this.ws || this.stopped) return; // an old socket we closed on purpose
      clearTimeout(this.watchdog);
      this.scheduleReconnect();
    }

    scheduleReconnect() {
      if (this.stopped || this.reconnectTimer) return;
      this.onStatus('reconnecting');
      const delay = Math.min(30000, 1000 * Math.pow(2, this.retry)) + Math.random() * 500;
      this.retry++;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connect();
      }, delay);
    }
  }

  // ---------------------------------------------------------------------------
  // Bootstrap
  // ---------------------------------------------------------------------------
  let started = false;
  let logic = null;
  let sfx = null;
  let persisterRef = null;
  let statusRef = null;
  let storeKeyRef = '';
  let allowSaving = false;
  let fieldDataRef = {};   // latest widget settings (the editor reloads the widget when a field changes)
  const queuedEvents = []; // chat events that arrive before the saved state has loaded
  const queuedTips = [];   // tip events that arrive before the saved state has loaded

  function fitStage() {
    const stage = document.getElementById('stage');
    if (!stage) return;
    const scale = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H);
    stage.style.transform = 'scale(' + scale + ')';
  }

  function makeStatusSetter(cfg) {
    const badge = document.getElementById('status');
    let note = ''; // sticky warning (e.g. saving disabled) that later status updates must not hide
    const render = (state, detail) => {
      if (!badge || !cfg.debug) return;
      badge.hidden = false;
      badge.className = state === 'error' || note ? 'error' : '';
      badge.textContent = 'EventSub: ' + state + (detail ? ' - ' + detail : '') + (note ? ' | ' + note : '');
    };
    render.setNote = (text) => { note = text; render('starting'); };
    // Short message that shows even when the debug badge is off.
    let flashTimer = null;
    render.flash = (text, isError) => {
      if (!badge) return;
      badge.hidden = false;
      badge.className = isError ? 'error' : '';
      badge.textContent = text;
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => { if (!cfg.debug) badge.hidden = true; }, 5000);
    };
    return render;
  }

  async function init(detail) {
    if (started) return;
    started = true;

    fieldDataRef = detail.fieldData || {};
    const cfg = buildConfig(detail.fieldData || {});
    sfx = new SoundFx(cfg); // created first so the preview buttons work even while data is loading
    let isEditor = !!(detail.overlay && detail.overlay.isEditorMode);
    try {
      const status = await SE_API.getOverlayStatus();
      if (status && status.isEditorMode) isEditor = true;
    } catch (err) { /* older SE builds: fall back to detail.overlay */ }
    // The SE editor preview and OBS share one fieldData, so the editor never writes or connects.
    const isPrimary = cfg.isPrimary && !isEditor;

    const stage = document.getElementById('stage');
    stage.style.setProperty('--bubble-font-size', cfg.bubbleFontSize + 'px');
    fitStage();
    window.addEventListener('resize', fitStage);

    const setStatus = makeStatusSetter(cfg);
    const assets = new Assets(cfg);
    const [loaded] = await Promise.all([loadState(cfg.storeKey), assets.load()]);
    const state = loaded.state;
    if (!loaded.ok) setStatus.setNote('could not read saved data - saving disabled');

    let fxLayer = document.getElementById('fx-layer');
    if (!fxLayer) {
      fxLayer = document.createElement('div');
      fxLayer.id = 'fx-layer';
      stage.appendChild(fxLayer);
    }
    // Snacks sit just above the deer; reaction icons sit above effects. Both stay below name tags (50)
    // and speech bubbles (100). Created here so widget.html does not need to change.
    const makeLayer = (id) => {
      let layer = document.getElementById(id);
      if (!layer) {
        layer = document.createElement('div');
        layer.id = id;
        stage.appendChild(layer);
      }
      return layer;
    };
    const world = new World({
      deer: document.getElementById('reindeer-layer'),
      tags: document.getElementById('tag-layer'),
      bubbles: document.getElementById('bubble-container'),
      fx: fxLayer,
      snacks: makeLayer('snack-layer'),
      icons: makeLayer('icon-layer'),
      snow: makeLayer('snow-layer'),
      emotes: makeLayer('emote-layer')
    }, cfg, assets, sfx);
    const persister = createPersister(cfg.storeKey, isPrimary && loaded.ok, state);
    persisterRef = persister;
    statusRef = setStatus;
    storeKeyRef = cfg.storeKey;
    allowSaving = isPrimary;
    logic = new GameLogic(state, world, cfg, persister);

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

    // State is loaded: flush chat events that arrived while loading.
    queuedEvents.splice(0).forEach((item) => logic.onChat(item.data, item.rendered));
    queuedTips.splice(0).forEach((tip) => logic.onTip(tip, false));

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
        console.error('[Reindeer] Broadcaster ID, Client ID and OAuth token are required for channel point redemptions.');
        setStatus('error', 'missing Broadcaster ID / Client ID / OAuth token');
      }
    } else {
      setStatus('idle', isEditor ? 'editor preview does not connect' : 'not the primary instance');
    }
  }

  window.addEventListener('onWidgetLoad', (obj) => { init(obj.detail); });

  // "Export Backup (JSON)" settings button. STRICTLY READ-ONLY: it only reads the saved data (falling back to
  // the in-memory copy) and never calls store.set, resets, or mutates any table. Every step has its own
  // try/catch so a blocked download or clipboard (SE editor iframe) cannot break the others.
  async function exportBackup() {
    try {
      if (!logic) { console.warn('[Reindeer] Backup ignored: widget has not finished loading.'); return; }
      const tables = ['gameState', 'collection', 'gachaHistory', 'wardrobe'];
      let source = null;
      try {
        const saved = await SE_API.store.get(storeKeyRef);
        if (isPlainObject(saved)) source = saved; // what is actually stored (read only)
      } catch (err) { /* fall back to the in-memory copy below */ }
      if (!source) source = logic.state;
      const data = {};
      // The four known tables are always present; any other key found in the stored object is exported too,
      // so the snapshot stays complete even if a future version adds a table.
      tables.concat(Object.keys(source).filter((k) => !tables.includes(k))).forEach((t) => {
        data[t] = isPlainObject(source[t]) ? JSON.parse(JSON.stringify(source[t])) : (tables.includes(t) ? {} : JSON.parse(JSON.stringify(source[t] === undefined ? null : source[t])));
      });
      const backup = {
        version: 1,
        exportedAt: new Date().toISOString(),
        storeKey: storeKeyRef,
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
      const json = JSON.stringify(backup, null, 2);

      try { // 1) file download via a temporary Blob link
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        const name = 'reindeer-backup-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.json';
        const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) { /* already gone */ } }, 1500);
      } catch (err) { console.warn('[Reindeer] Backup download blocked', err); }

      try { // 2) console fallback: ONE compact string, so DevTools "Copy string contents" copies everything
        console.log(JSON.stringify(backup));
      } catch (err) { /* console unavailable */ }

      try { // 3) clipboard fallback (often blocked inside the SE editor iframe)
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(json).catch((err) => console.warn('[Reindeer] Backup clipboard blocked', err));
        }
      } catch (err) { console.warn('[Reindeer] Backup clipboard unavailable', err); }

      if (statusRef) statusRef.flash('Backup exported (download / console / clipboard).', false);
    } catch (err) {
      console.error('[Reindeer] Backup failed', err);
      if (statusRef) statusRef.flash('Backup failed - see the console.', true);
    }
  }

  // "Reset All Data" settings button. Works from the SE editor too (bypasses the editor save guard).
  function resetAllData() {
    if (!logic || !persisterRef) {
      console.warn('[Reindeer] Reset ignored: widget has not finished loading.');
      return;
    }
    logic.resetAll(); // in-memory tables, lastSeen and every sprite / name tag / bubble
    persisterRef.reset(allowSaving).then(() => {
      console.info('[Reindeer] All data reset.');
      statusRef.flash('Reindeer data reset: saved data wiped.', false);
    }).catch((err) => {
      console.error('[Reindeer] Reset failed to write the store', err);
      statusRef.flash('Reset cleared the screen but saving the empty data failed.', true);
    });
  }

  // Accepts a backup made by "Export Backup" (v1: tables under `data`), or a bare tables object (the raw
  // stored shape, older backups). Missing tables become empty, so backups made before the Wardrobe existed
  // still load. Returns the four tables, or throws a readable error. Nothing is changed here.
  function parseBackup(text) {
    let parsed;
    try { parsed = JSON.parse(String(text).trim()); } catch (err) { throw new Error('the pasted text is not valid JSON'); }
    if (!isPlainObject(parsed)) throw new Error('the backup must be a JSON object');
    const tables = ['gameState', 'collection', 'gachaHistory', 'wardrobe'];
    const src = isPlainObject(parsed.data) ? parsed.data : parsed;
    if (!tables.some((t) => isPlainObject(src[t]))) throw new Error('no reindeer tables found in the backup');
    const out = {};
    tables.forEach((t) => { out[t] = isPlainObject(src[t]) ? JSON.parse(JSON.stringify(src[t])) : {}; });
    return out;
  }

  // "Restore Backup" settings button: REPLACES all saved data with the pasted backup (needs the confirm checkbox).
  function restoreBackup() {
    if (!logic || !persisterRef) { console.warn('[Reindeer] Restore ignored: widget has not finished loading.'); return; }
    const fail = (msg) => { console.warn('[Reindeer] Restore: ' + msg); if (statusRef) statusRef.flash('Restore: ' + msg, true); };
    if (fieldDataRef.restoreConfirm !== true) return fail('tick "Yes, overwrite all data" first.');
    let tables;
    try { tables = parseBackup(fieldDataRef.restoreJson || ''); } catch (err) { return fail(err.message + '.'); }
    logic.resetAll(); // clears tables, sprites and caches in memory (the saved copy is replaced below)
    Object.keys(tables).forEach((t) => Object.assign(logic.state[t], tables[t]));
    persisterRef.write(JSON.parse(JSON.stringify(logic.state)), allowSaving).then(() => {
      logic.restoreAll(); // bring the saved deer back on screen
      console.info('[Reindeer] Backup restored.');
      statusRef.flash('Backup restored: ' + Object.keys(tables.gameState).length + ' reindeer, ' +
        Object.keys(tables.wardrobe).length + ' wardrobes.', false);
    }).catch((err) => {
      console.error('[Reindeer] Restore failed to write the store', err);
      statusRef.flash('Restore loaded on screen but saving failed.', true);
    });
  }

  window.addEventListener('onEventReceived', (obj) => {
    const d = obj.detail;
    if (d && d.listener === 'event:test' && d.event && d.event.listener === 'widget-button') {
      // SFX previews: sound only (ignores the sfxEnabled checkbox); no spawn, particles, stats or pity.
      if (d.event.field === 'testEpicSfx' || d.event.value === 'Play Epic Sound') {
        if (sfx) sfx.play('Epic', true);
      } else if (d.event.field === 'testMythicSfx' || d.event.value === 'Play Mythic Sound') {
        if (sfx) sfx.play('Mythic', true);
      } else if (d.event.field === 'resetDataBtn' || d.event.value === 'resetAllData') resetAllData();
      else if (d.event.field === 'testMythicBtn' || d.event.value === 'testSpawnMythic') {
        if (logic) logic.spawnTestMythic();
      } else if (d.event.field === 'testHitBtn' || d.event.value === 'testSnowballHit') {
        if (logic && !logic.testHit() && statusRef) statusRef.flash('Test Hit: no reindeer on screen yet.', true);
      } else if (d.event.field === 'testDropSnack' || d.event.value === 'Drop Random Snack') {
        if (logic) logic.dropSnack(); // OBS / editor test: no gacha, no saving
      } else if (d.event.field === 'exportBackup' || d.event.value === 'Export Backup JSON') {
        exportBackup();
      } else if (d.event.field === 'restoreBackup' || d.event.value === 'Restore Backup JSON') {
        restoreBackup();
      } else if (d.event.field === 'testTip20' || d.event.value === 'testTip20') {
        if (logic) logic.testTip('basic'); // wardrobe previews: temporary deer, nothing saved
      } else if (d.event.field === 'testTip150' || d.event.value === 'testTip150') {
        if (logic) logic.testTip('rare');
      } else if (d.event.field === 'testTip500' || d.event.value === 'testTip500') {
        if (logic) logic.testTip('ultra');
      }
      return;
    }
    // Real tips only. SE's editor "test" tip arrives as `event:test` and is ignored so it never saves items.
    if (d && d.listener === 'tip-latest' && d.event) {
      if (logic) logic.onTip(d.event, false);
      else queuedTips.push(d.event);
      return;
    }
    if (!d || d.listener !== 'message' || !d.event || !d.event.data) return;
    if (logic) logic.onChat(d.event.data, d.event.renderedText);
    else queuedEvents.push({ data: d.event.data, rendered: d.event.renderedText });
  });
})();
