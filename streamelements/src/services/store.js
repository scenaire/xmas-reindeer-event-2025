// Persistence: load / debounce-save the SE_API.store state, plus backup helpers.
import { SAVE_DEBOUNCE_MS } from '../config.js';
import { isPlainObject } from '../utils/helpers.js';

// ---------------------------------------------------------------------------
// Persistence (SE_API.store): one key holding all three tables, debounced writes
// ---------------------------------------------------------------------------

// Returns { state, ok }. A missing key (null) is a fresh start; a failed read is NOT,
// because saving over it would wipe every viewer's progress.
export async function loadState(storeKey) {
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


export function createPersister(storeKey, enabledAtStart, state) {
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

// Builds the "Export Backup" snapshot from the stored object (or the in-memory state). Pure: never mutates `source`.
export function buildBackup(source, storeKey) {
  const tables = ['gameState', 'collection', 'gachaHistory', 'wardrobe'];
  const data = {};
  // The four known tables are always present; any other key found in the stored object is exported too,
  // so the snapshot stays complete even if a future version adds a table.
  tables.concat(Object.keys(source).filter((k) => !tables.includes(k))).forEach((t) => {
    data[t] = isPlainObject(source[t]) ? JSON.parse(JSON.stringify(source[t])) : (tables.includes(t) ? {} : JSON.parse(JSON.stringify(source[t] === undefined ? null : source[t])));
  });
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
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

// Accepts a backup made by "Export Backup" (v1: tables under `data`), or a bare tables object (the raw
// stored shape, older backups). Missing tables become empty, so backups made before the Wardrobe existed
// still load. Returns the four tables, or throws a readable error. Nothing is changed here.
export function parseBackup(text) {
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
