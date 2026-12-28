// Gacha rolls and the GameLogic orchestrator (chat / redemptions / tips / raids).
import { EMOTE_WINDOW_MS, GACHA, RARITIES, RARITY_SCORE, SNOW_THROW_GAP_MS, STAGE_W, TEST_DEER_MS, TEST_KEY, TEST_TIP_KEY, TIP_DEER_MS, WARDROBE_ITEMS, WARDROBE_ITEM_IDS, WARDROBE_ROLLS, WARDROBE_SLOTS } from './config.js';
import { cap, isPlainObject, lc, pick } from './utils/helpers.js';
import { buildEmoteHtml, buildHtmlFromRendered, normalizeMatchText, stripInvisible } from './utils/emotes.js';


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


// Command and wardrobe slot aliases (full forms and short forms work identically).
const SUBCOMMAND_ALIASES = {
  h: 'help',
  s: 'stats',
  c: 'change',
  dw: 'deletewish',
  f: 'follow',
  w: 'wardrobe',
  eq: 'equip',
  uneq: 'unequip'
};

const SLOT_ALIASES = {
  h: 'head',
  f: 'face',
  n: 'neck',
  b: 'back'
};

export function resolveWardrobeSlot(raw) {
  const key = lc(raw).trim();
  const mapped = SLOT_ALIASES[key] || key;
  return WARDROBE_SLOTS.includes(mapped) ? mapped : '';
}

// Returns a user's owned items for one slot in WARDROBE_ITEM_IDS order.
export function ownedItemsForSlot(owned, slot) {
  if (!Array.isArray(owned) || !owned.length) return [];
  const ownedSet = new Set(owned);
  return WARDROBE_ITEM_IDS.filter((id) => WARDROBE_ITEMS[id].slot === slot && ownedSet.has(id));
}


// ---------------------------------------------------------------------------
// GameLogic: redemptions, chat commands, presence. Mutates `state`, drives `world`.
// ---------------------------------------------------------------------------
export class GameLogic {
  constructor(state, world, cfg, persister, broadcasterLogin = '', bot = null, wardrobeSync = null) {
    this.state = state;
    this.world = world;
    this.cfg = cfg;
    this.persister = persister;
    this.broadcasterLogin = lc(broadcasterLogin).trim(); // lowercase channel owner login (auto-unlocks all wardrobe items)
    this.bot = bot;
    this.wardrobeSync = wardrobeSync;
    this.lastSeen = {};
    this.seenRedemptions = new Set();
    this.hitQueue = [];      // FIFO of { sender, targetKey } snowball throws
    this.hitPending = new Set(); // senders that already have a throw queued
    this.hitTimer = null;
    this.nextHitAt = 0;      // earliest time the next queued throw may happen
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
    this.lastHelpAt = 0;   // global cooldown for !reindeer help
    this.emoteCache = new Map();    // "login|text" -> { html, at }  (SE chat message arrived first)
    this.pendingEmotes = new Map(); // "login|text" -> { at }        (EventSub redemption arrived first)
    this.testWardrobe = {};         // wardrobe of the temporary test deer (never saved)
    this.testOutfitIdx = 0;         // cycles the head / face items of the "Test Outfit" button
    this.seenTips = new Set();      // tip ids already processed (SE may redeliver)
    this.lastWardrobeAt = {};       // per-user cooldown for !wardrobe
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

  isBroadcasterLogin(login) {
    return !!this.broadcasterLogin && login === this.broadcasterLogin;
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

  // ---- snowball hit ----
  handleHit(sender, senderName, rawTarget) {
    if (this.hitPending.has(sender)) return;      // one pending throw per sender
    let targetKey = null;
    const random = rawTarget === undefined;       // "!reindeer hit" with no target: pick one when the throw runs
    if (random) {
      if (!this.world.activeDeer().length) return; // nobody on screen
    } else {
      const target = this.world.findTarget(rawTarget);
      if (!target) return;                        // explicit but unknown target: ignore silently, never random
      targetKey = target.key;
    }
    this.hitPending.add(sender);
    this.hitQueue.push({ sender, senderName, targetKey, random });
    this.pumpHits();
  }

  // ---- reindeer train ----
  handleFollow(sender, rawTarget) {
    const me = this.world.map.get(sender);
    if (!this.world.isActiveDeer(me) || me.leaving) return; // needs a deer on screen
    if (rawTarget !== undefined) {
      const target = this.world.findTarget(rawTarget);
      if (target) this.world.linkFollower(me, target); // not found / self / loop: ignored
      return;
    }
    // No target: join the tail of an existing train (not our own chain), else follow a random other deer.
    const myHead = this.world.chainHead(me);
    const eligible = this.world.activeDeer().filter((d) => !d.leaving && !d.frozen && this.world.chainHead(d) !== myHead);
    const trainHeads = [];
    eligible.forEach((d) => { if (!d.leader && d.follower) trainHeads.push(d); });
    const goal = trainHeads.length ? pick(trainHeads) : (eligible.length ? pick(eligible) : null);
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
    this.hitTimer = setTimeout(() => { this.hitTimer = null; this.runNextHit(); }, wait);
  }

  runNextHit() {
    const job = this.hitQueue.shift();
    if (job) {
      this.hitPending.delete(job.sender);
      const senderDeer = this.world.map.get(job.sender);
      const thrower = this.world.isActiveDeer(senderDeer) ? senderDeer : null;
      let target;
      if (job.random) { // any other deer; the thrower's own deer only when it is alone on screen
        const others = this.world.activeDeer().filter((d) => d !== thrower);
        target = others.length ? pick(others) : thrower;
      } else {
        target = this.world.map.get(job.targetKey);
      }
      // A target that left the screen meanwhile is skipped without using up the 5 s slot.
      if (this.world.isActiveDeer(target)) {
        const self = target === thrower;
        const fire = () => {
          if (this.world.snow.launch(thrower, target)) this.world.toast(job.senderName, target.data.owner, self);
        };
        if (thrower) { // wind-up first; the ball launches ~0.2 s later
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
    if (this.world.snow.launch(null, deer, outcome)) this.world.toast('Test', deer.data.owner, false);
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
    this.onRaid({ name: 'FriendChannel', amount: 15 }, true);
  }

  // "Test Hit (Snowball)" button: throws at a random deer right now (no queue, no spacing).
  testHit() {
    const deer = this.world.activeDeer();
    if (!deer.length) return;
    const target = pick(deer);
    if (this.world.snow.launch(null, target)) this.world.toast('Test', target.data.owner, false);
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
    if (this.isBroadcaster(data)) this.broadcasterLogin = login;
    const name = data.displayName || data.nick;
    this.touch(login);

    // Text-input reward messages carry the emote metadata EventSub lacks.
    const isReward = !!(data.tags && data.tags['custom-reward-id']);
    this.onEmoteMessage(login, data, renderedText, isReward);
    if (isReward) return; // a reward's text is a wish, never a command

    const parts = String(data.text || '').trim().split(/\s+/);
    const first = lc(parts[0]);
    if (first !== '!reindeer' && first !== '!rd') return;
    const rawSub = lc(parts[1]);
    const sub = SUBCOMMAND_ALIASES[rawSub] || rawSub;
    if (sub === 'change') this.handleChange(login, name, parts.slice(2).join(' '));
    else if (sub === 'deletewish') this.handleDeleteWish(login);
    else if (sub === 'stats') this.handleStats(login, name);
    else if (sub === 'help') this.handleHelp(login, name);
    else if (sub === 'hit') this.handleHit(login, name, parts[2]);
    else if (sub === 'follow') this.handleFollow(login, parts[2]);
    else if (sub === 'wardrobe' || sub === 'equip' || sub === 'unequip') {
      this.handleWardrobeCommand(login, name, sub, parts.slice(2));
    }
    else if (sub === 'test') {
      if (lc(parts[2]) === 'mythic' && this.isBroadcaster(data)) this.spawnTestMythic();
    }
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
    rec.owned = isBroadcaster
      ? WARDROBE_ITEM_IDS.slice()
      : (Array.isArray(rec.owned) ? rec.owned : []).filter((id, i, a) => WARDROBE_ITEMS[id] && a.indexOf(id) === i);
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
    WARDROBE_SLOTS.forEach((slot) => { equipped[slot] = (rec.equipped && rec.equipped[slot]) || null; });
    this.wardrobeSync.syncOne({
      login,
      display_name: (gs && gs.owner) || login,
      rarity: (gs && gs.rarity) || 'Common',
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
      deer = this.world.spawn({ owner: 'Layer Test', login, wish: '', rarity, bubbleType: 'default', timestamp: Date.now() });
      deer.later(TIP_DEER_MS, () => deer.leave('right'));
      deer.x = STAGE_W / 2;
      deer.startIdle(); // stand still mid-stage so the layers can be inspected
    }
    deer.cancelLeaving();
    return { deer, rec };
  }

  // "Test Outfit": Royal Cape + the next head item + the next face item (cycles on every press).
  testOutfit() {
    const { deer, rec } = this.layerTestDeer();
    const heads = WARDROBE_ITEM_IDS.filter((id) => WARDROBE_ITEMS[id].slot === 'head');
    const faces = WARDROBE_ITEM_IDS.filter((id) => WARDROBE_ITEMS[id].slot === 'face');
    const i = this.testOutfitIdx++;
    rec.equipped.neck = 'royal_cape';
    rec.equipped.head = heads[i % heads.length] || null;
    rec.equipped.face = faces[i % faces.length] || null;
    deer.setGear(rec.equipped);
    deer.sayTemporary('Outfit: ' + [rec.equipped.neck, rec.equipped.head, rec.equipped.face].filter(Boolean).join(' + '), 'cloud', 4000);
  }

  // Cycles one slot through its items, e.g. the next neck piece (single-layer neck items test the mask too).
  testCycleSlot(slot) {
    const { deer, rec } = this.layerTestDeer();
    const ids = WARDROBE_ITEM_IDS.filter((id) => WARDROBE_ITEMS[id].slot === slot);
    if (!ids.length) return;
    const next = ids[(ids.indexOf(rec.equipped[slot]) + 1) % ids.length];
    rec.equipped[slot] = next;
    deer.setGear(rec.equipped);
    deer.sayTemporary(slot + ': ' + next, 'cloud', 3000);
  }

  testClearOutfit() {
    const { deer, rec } = this.layerTestDeer();
    WARDROBE_SLOTS.forEach((slot) => { rec.equipped[slot] = null; });
    deer.setGear(rec.equipped);
  }

  // kind: 'heart' | 'dizzy' (dizzy runs the real snowball-hit reaction without a ball)
  testEmote(kind) {
    const { deer } = this.layerTestDeer();
    if (kind === 'heart') deer.startHeart();
    else deer.hit();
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
    // Silent: StreamElements already plays its own tip alert, so no wardrobe sound here.
    const toast = this.world.wardrobeToast;
    const deerRarity = deer && deer.data && deer.data.rarity ? deer.data.rarity : 'Common';
    if (!item) { // everything owned: celebrate instead
      if (deer) {
        this.celebrate(deer, 'grand');
        if (!this.cfg.wardrobeToast.enabled) deer.sayTemporary('👑 VIP! Wardrobe complete!', 'love', 6000); // the toast says it otherwise
      }
      if (toast) toast.show({ user: name, itemName: '', rarity: 'Ultra', ownedCount: rec.owned.length, totalCount: WARDROBE_ITEM_IDS.length, isComplete: true });
      return;
    }
    const rarityKey = lc(item.rarity);
    if (deer) {
      deer.setGear(rec.equipped);
      this.celebrate(deer, tier === 'ultra' ? 'grand' : rarityKey);
      if (!this.cfg.wardrobeToast.enabled) deer.sayTemporary('🎁 Unlocked ' + item.name + '!', 'cloud', 6000);
    }
    if (toast) {
      toast.show({
        user: name, itemName: item.name, itemId: id, assets: this.world.assets, deerRarity,
        rarity: item.rarity, ownedCount: rec.owned.length, totalCount: WARDROBE_ITEM_IDS.length, isComplete: false
      });
    }
  }

  // Formats a compact wardrobe slot count summary for `!reindeer wardrobe`.
  formatWardrobeSummary(displayName, owned) {
    const counts = [];
    WARDROBE_SLOTS.forEach((slot) => {
      const n = owned.filter((id) => WARDROBE_ITEMS[id] && WARDROBE_ITEMS[id].slot === slot).length;
      if (n > 0) counts.push(cap(slot) + ': ' + n);
    });
    return '@' + displayName + ' Wardrobe (' + owned.length + '/' + WARDROBE_ITEM_IDS.length + ') | ' +
      counts.join(' • ') + ' — View items: !reindeer wardrobe <head|face|neck|back>';
  }

  // Formats one wardrobe slot's owned items numbered 1..N per slot, with ★ on the equipped item.
  formatWardrobeSlot(displayName, slot, slotItems, equippedId) {
    const entries = slotItems.map((id, i) => {
      const mark = id === equippedId ? '★' : '';
      return (i + 1) + '. ' + mark + id.replace(/_/g, ' ');
    });
    const prefix = '@' + displayName + ' ' + cap(slot) + ' (' + slotItems.length + '): ';
    const suffix = ' — Equip: !reindeer equip ' + slot + ' <number> or <name>';
    const single = prefix + entries.join(' • ') + suffix;
    if (single.length <= 500 || entries.length <= 1) return single;

    // Split cleanly across two messages at an item boundary if a slot grows past 500 chars.
    const first = [];
    const second = [];
    entries.forEach((entry) => {
      const candidate = prefix + first.concat(entry).join(' • ');
      if (!second.length && (!first.length || candidate.length <= 500)) first.push(entry);
      else second.push(entry);
    });
    if (!second.length) return single;
    return [
      prefix + first.join(' • '),
      '@' + displayName + ' ' + second.join(' • ') + suffix
    ];
  }

  // !reindeer equip <slot> <number> | <item_id> | !reindeer unequip <head|face|neck|back|all> | !reindeer wardrobe [slot]
  handleWardrobeCommand(login, name, cmd, args) {
    if (!this.cfg.wardrobeEnabled) return;
    const rec = this.wardrobeRecord(login, this.isBroadcasterLogin(login) && cmd !== 'wardrobe');
    let deer = this.world.map.get(login);
    if (!deer && rec && rec.owned.length) deer = this.ensureWardrobeDeer(login, name);
    if (!deer) return;

    if (cmd === 'wardrobe') {
      const now = Date.now();
      if (now - (this.lastWardrobeAt[login] || 0) < this.cfg.statsCooldownMs) return;
      this.lastWardrobeAt[login] = now;
      deer.jump();
      deer.showNametag();
      if (!rec || !rec.owned.length) {
        if (this.bot && this.bot.isConfigured()) {
          this.bot.send('@' + name + ' No outfits yet — tips unlock accessories!');
        } else {
          deer.sayTemporary('No outfits yet - tips unlock accessories!', 'cloud', 10000);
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
            this.bot.send('@' + name + ' No ' + slot + ' items unlocked yet.');
          } else {
            this.bot.send(this.formatWardrobeSlot(name, slot, slotItems, rec.equipped[slot]));
          }
        } else {
          this.bot.send('@' + name + ' Use: !reindeer wardrobe [head|face|neck|back]');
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

    if (cmd === 'equip') {
      const chunks = args.join(' ').split(',').map((s) => s.trim()).filter(Boolean);
      if (!chunks.length) {
        deer.sayTemporary('Use: !reindeer equip <slot> <number> or <name>', 'cloud', 4000);
        return;
      }

      const equippedItems = [];
      let firstMissing = '';
      let sawBareNumber = false;

      chunks.forEach((chunk) => {
        const parts = chunk.split(/\s+/);
        const first = lc(parts[0]).trim();
        const second = String(parts[1] || '').trim();
        if (parts.length === 1 && /^\d+$/.test(first)) {
          sawBareNumber = true;
          return;
        }
        let id = '';
        let missingLabel = '';
        const slot = resolveWardrobeSlot(first);
        if (slot && parts.length === 2 && /^\d+$/.test(second)) {
          const slotItems = rec ? ownedItemsForSlot(rec.owned, slot) : [];
          const num = parseInt(second, 10);
          id = num >= 1 && num <= slotItems.length ? slotItems[num - 1] : '';
          missingLabel = slot + ' ' + second;
        } else {
          id = lc(parts.join('_')).replace(/[\s-]+/g, '_');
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
          deer.sayTemporary('Use: !reindeer equip <slot> <number> or <name>', 'cloud', 4000);
        } else if (firstMissing) {
          deer.sayTemporary('Not unlocked: ' + firstMissing, 'cloud', 4000);
        }
        return;
      }

      this.saveWardrobe(login);
      deer.setGear(rec.equipped);
      this.celebrate(deer, 'common');
      const msg = equippedItems.length === 1
        ? 'Equipped ' + equippedItems[0].name + '!'
        : 'Equipped ' + equippedItems.length + ' items!';
      deer.sayTemporary(msg, 'cloud', 3000);
      return;
    }

    // unequip
    const rawWhich = lc(args[0]).trim();
    const which = rawWhich === 'all' ? 'all' : resolveWardrobeSlot(rawWhich);
    if (!rec || !which) {
      deer.sayTemporary('Use: !reindeer unequip head|face|neck|back|all', 'cloud', 4000);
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
    if (this.state.wardrobe[login] || this.isBroadcasterLogin(login)) this.syncWardrobeEntry(login);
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
    if (this.state.wardrobe[login] || this.isBroadcasterLogin(login)) this.syncWardrobeEntry(login);
    this.world.apply({
      type: 'SWITCH_DEER',
      key: login,
      success: true,
      data: payload,
      exitDirection: Math.random() < 0.5 ? 'left' : 'right'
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
        this.bot.send('@' + name + ' 🦌 View all Reindeer commands, rarities, and wardrobe items here: ' + this.cfg.docsUrl);
        return;
      }
      let msg = '@' + name + ' 🦌 Commands: !reindeer stats • change <rarity> • deletewish • hit [user] • follow [user]';
      if (!this.cfg.actionModOnly) msg += ' • left/right/jump/zero';
      if (this.cfg.wardrobeEnabled) {
        msg += ' | 🎀 Wardrobe: !reindeer wardrobe [head|face|neck|back] • equip <slot> <#> or <name> • unequip <slot|all>';
      }
      this.bot.send(msg);
      return;
    }

    if (deer) {
      deer.jump();
      deer.showNametag();
      if (this.cfg.docsUrl) {
        deer.sayTemporary('Guide: ' + this.cfg.docsUrl, 'cloud', 10000);
        return;
      }
      let shortHelp = '!reindeer stats | change | deletewish | hit | follow';
      if (this.cfg.wardrobeEnabled) shortHelp += ' | wardrobe | equip | unequip';
      deer.sayTemporary(shortHelp, 'cloud', 10000);
    }
  }

  handleStats(login, name) {
    // touch() already brought the viewer's deer back from saved data, so no deer = no deer yet.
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
      const displayName = name || (deer.data && deer.data.owner) || login;
      this.bot.send('@' + displayName + ' ' + text);
      return;
    }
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
