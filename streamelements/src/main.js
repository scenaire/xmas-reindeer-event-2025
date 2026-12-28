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
import { MAX_DELTA, STAGE_H, STAGE_W, SWEEP_INTERVAL_MS, buildConfig } from './config.js';
import { isPlainObject, lc } from './utils/helpers.js';
import { buildBackup, createPersister, loadState, parseBackup } from './services/store.js';
import { Assets } from './services/assets.js';
import { SoundFx } from './services/sfx.js';
import { EventSubClient } from './services/eventsub.js';
import { ChatBot } from './services/chat-bot.js';
import { WardrobeSync } from './services/wardrobe-sync.js';
import { World } from './world.js';
import { GameLogic } from './game.js';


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
let wardrobeSyncRef = null;
let broadcasterLoginRef = '';
let fieldDataRef = {};   // latest widget settings (the editor reloads the widget when a field changes)
const queuedEvents = []; // chat events that arrive before the saved state has loaded
const queuedTips = [];   // tip events that arrive before the saved state has loaded
const queuedRaids = [];  // raid events that arrive before the saved state has loaded


function fitStage() {
  const stage = document.getElementById('stage');
  if (!stage) return;
  if (!(window.innerWidth > 0) || !(window.innerHeight > 0)) return; // iframe not laid out yet: keep the last scale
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
  // SE / OBS can resize the iframe without a window resize event (or lay it out after load): refit then too.
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitStage).observe(document.documentElement);

  const setStatus = makeStatusSetter(cfg);
  const assets = new Assets(cfg);
  const bot = new ChatBot(cfg, isPrimary);
  const [loaded] = await Promise.all([loadState(cfg.storeKey), assets.load(), bot.loadStoredTokens()]);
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
    toastOverlay: (() => { // fixed overlay OUTSIDE the scaled stage; created here if widget.html lacks it
      let overlay = document.getElementById('toast-overlay');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'toast-overlay';
        document.body.appendChild(overlay);
      }
      return overlay;
    })(),
    emotes: makeLayer('fx-emotes') // topmost effects layer (dizzy stars)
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

  // State is loaded: flush chat events that arrived while loading.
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
      console.error('[Reindeer] Broadcaster ID, Client ID and OAuth token are required for channel point redemptions.');
      setStatus('error', 'missing Broadcaster ID / Client ID / OAuth token');
    }
  } else {
    setStatus('idle', isEditor ? 'editor preview does not connect' : 'not the primary instance');
  }
}


// "Export Backup (JSON)" settings button. STRICTLY READ-ONLY: it only reads the saved data (falling back to
// the in-memory copy) and never calls store.set, resets, or mutates any table. Every step has its own
// try/catch so a blocked download or clipboard (SE editor iframe) cannot break the others.
async function exportBackup() {
  try {
    if (!logic) { console.warn('[Reindeer] Backup ignored: widget has not finished loading.'); return; }
    let source = null;
    try {
      const saved = await SE_API.store.get(storeKeyRef);
      if (isPlainObject(saved)) source = saved; // what is actually stored (read only)
    } catch (err) { /* fall back to the in-memory copy below */ }
    if (!source) source = logic.state;
    const backup = buildBackup(source, storeKeyRef);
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

// "Sync All Wardrobe to Supabase" settings button.
async function syncAllWardrobe() {
  if (!logic || !wardrobeSyncRef) {
    console.warn('[WardrobeSync] Sync ignored: widget has not finished loading.');
    return;
  }
  if (!wardrobeSyncRef.isConfigured()) {
    if (statusRef) statusRef.flash('Supabase sync not configured (or running in editor preview).', true);
    return;
  }
  if (statusRef) statusRef.flash('Syncing all wardrobe data to Supabase...', false);
  const res = await wardrobeSyncRef.syncAll(logic.state, broadcasterLoginRef);
  if (res.ok) {
    if (statusRef) statusRef.flash('Synced ' + res.count + ' wardrobe record(s) to Supabase.', false);
  } else {
    if (statusRef) statusRef.flash('Supabase sync failed: ' + (res.error || 'unknown error'), true);
  }
}


window.addEventListener('onWidgetLoad', (obj) => { init(obj.detail); });

// Settings-panel test buttons. Each entry is [field key, button value, action]; either one matches
// (older SE builds send only the value). Adding a test button = adding one line here.
const withLogic = (fn) => () => { if (logic) fn(logic); };
const BUTTON_ACTIONS = [
  // SFX previews: sound only (ignores the sfxEnabled checkbox); no spawn, particles, stats or pity.
  ['testEpicSfx', 'Play Epic Sound', () => { if (sfx) sfx.play('Epic', true); }],
  ['testMythicSfx', 'Play Mythic Sound', () => { if (sfx) sfx.play('Mythic', true); }],
  ['resetDataBtn', 'resetAllData', resetAllData],
  ['testMythicBtn', 'testSpawnMythic', withLogic((l) => l.spawnTestMythic())],
  ['testDropSnack', 'Drop Random Snack', withLogic((l) => l.dropSnack())], // OBS / editor test: no gacha, no saving
  ['exportBackup', 'Export Backup JSON', exportBackup],
  ['restoreBackup', 'Restore Backup JSON', restoreBackup],
  ['testToastBtn', 'testToast', withLogic((l) => l.world.toast('Sender', 'Target', false))], // sample toast only, no snowball
  ['testFollowTrainBtn', 'testFollowTrain', withLogic((l) => l.testFollowTrain())],
  ['testHitBtn', 'testHitSnowball', withLogic((l) => l.testHit())], // random deer, immediate, no queue
  ['testDodgeBtn', 'testSnowDodge', withLogic((l) => l.testSnow('dodge'))],
  ['testCritBtn', 'testSnowCrit', withLogic((l) => l.testSnow('crit'))],
  ['testFreezeBtn', 'testSnowFreeze', withLogic((l) => l.testFreeze())],
  ['testOutfitBtn', 'testOutfit', withLogic((l) => l.testOutfit())],
  ['testNeckBtn', 'testNeckNext', withLogic((l) => l.testCycleSlot('neck'))],
  ['testHeartBtn', 'testEmoteHeart', withLogic((l) => l.testEmote('heart'))],
  ['testDizzyBtn', 'testEmoteDizzy', withLogic((l) => l.testEmote('dizzy'))],
  ['testClearOutfitBtn', 'testClearOutfit', withLogic((l) => l.testClearOutfit())],
  ['testTip20', 'testTip20', withLogic((l) => l.testTip('basic'))], // wardrobe previews: temporary deer, nothing saved
  ['testTip150', 'testTip150', withLogic((l) => l.testTip('rare'))],
  ['testTip500', 'testTip500', withLogic((l) => l.testTip('ultra'))],
  ['testRaidBtn', 'testRaidParade', withLogic((l) => l.testRaid())],
  ['syncWardrobeBtn', 'syncAllWardrobe', syncAllWardrobe]
];

window.addEventListener('onEventReceived', (obj) => {
  const d = obj.detail;
  if (d && d.listener === 'event:test' && d.event && d.event.listener === 'widget-button') {
    const entry = BUTTON_ACTIONS.find(([field, value]) => d.event.field === field || d.event.value === value);
    if (entry) entry[2]();
    return;
  }
  // StreamElements raid-latest (including SE's built-in "Emulate Raid" test, since raids never save data).
  if (d && (d.listener === 'raid-latest' || (d.listener === 'event:test' && d.event && d.event.listener === 'raid-latest')) && d.event) {
    const isTest = d.listener === 'event:test';
    if (logic) logic.onRaid(d.event, isTest);
    else queuedRaids.push({ event: d.event, isTest });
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
