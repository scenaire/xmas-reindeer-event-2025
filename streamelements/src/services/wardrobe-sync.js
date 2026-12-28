// Fire-and-forget Supabase wardrobe sync via the sync_reindeer_wardrobe RPC.
// Never throws and never blocks widget gameplay or SE_API.store persistence.
import { TEST_TIP_KEY, WARDROBE_ITEMS, WARDROBE_ITEM_IDS, WARDROBE_SLOTS } from '../config.js';
import { isPlainObject, lc } from '../utils/helpers.js';

const BATCH_SIZE = 500;
const REQUEST_TIMEOUT_MS = 5000;

export class WardrobeSync {
  constructor(cfg, isPrimary) {
    this.cfg = cfg || {};
    this.isPrimary = !!isPrimary;
  }

  hasCredentials() {
    return (
      /^https:\/\//i.test(this.cfg.supabaseUrl || '') &&
      !!this.cfg.supabasePublishableKey &&
      !!this.cfg.supabaseSyncSecret
    );
  }

  isConfigured() {
    return this.isPrimary && this.hasCredentials();
  }

  buildHeaders() {
    const key = this.cfg.supabasePublishableKey;
    const headers = {
      'Content-Type': 'application/json',
      apikey: key
    };
    // Only include Authorization: Bearer for legacy JWT keys; never send sb_publishable_... as Bearer.
    if (key.startsWith('eyJ')) {
      headers.Authorization = 'Bearer ' + key;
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
        return { ok: false, count: 0, error: 'not configured' };
      }

      const url = this.cfg.supabaseUrl + '/rest/v1/rpc/sync_reindeer_wardrobe';
      const headers = this.buildHeaders();
      let totalCount = 0;

      for (let i = 0; i < entries.length; i += BATCH_SIZE) {
        const batch = entries.slice(i, i + BATCH_SIZE);
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

        try {
          const res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              p_secret: this.cfg.supabaseSyncSecret,
              p_entries: batch
            }),
            signal: controller ? controller.signal : undefined
          });

          if (!res.ok) {
            console.warn('[WardrobeSync] RPC failed with HTTP ' + res.status);
            return { ok: false, count: totalCount, error: 'HTTP ' + res.status };
          }

          let upserted = batch.length;
          try {
            const data = await res.json();
            if (typeof data === 'number' && Number.isFinite(data)) upserted = data;
          } catch (parseErr) {
            // Treat non-JSON 2xx response as successful for the batch length.
          }
          totalCount += upserted;
        } finally {
          if (timer !== null) clearTimeout(timer);
        }
      }

      return { ok: true, count: totalCount };
    } catch (err) {
      const reason = err && err.name === 'AbortError' ? 'request timed out' : (err && err.message ? err.message : 'network error');
      console.warn('[WardrobeSync] sync failed: ' + reason);
      return { ok: false, count: 0, error: reason };
    }
  }

  syncOne(entry) {
    try {
      if (!this.isConfigured() || !entry) return;
      const login = lc(entry.login).trim();
      if (!login || login === TEST_TIP_KEY) return;
      void this.sendEntries([{ ...entry, login }]).catch(() => {});
    } catch (err) {
      console.warn('[WardrobeSync] syncOne error');
    }
  }

  async syncAll(state, broadcasterLogin = '') {
    try {
      if (!this.hasCredentials()) {
        return { ok: false, count: 0, error: 'Supabase sync not configured' };
      }

      const wardrobe = isPlainObject(state && state.wardrobe) ? state.wardrobe : {};
      const gameState = isPlainObject(state && state.gameState) ? state.gameState : {};
      const bcLogin = lc(broadcasterLogin).trim();

      const logins = new Set();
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
        const owned = isBroadcaster
          ? WARDROBE_ITEM_IDS.slice()
          : (Array.isArray(rawRec.owned) ? rawRec.owned : []).filter((id, idx, arr) => WARDROBE_ITEMS[id] && arr.indexOf(id) === idx);

        const rawEquipped = isPlainObject(rawRec.equipped) ? rawRec.equipped : {};
        const equipped = {};
        WARDROBE_SLOTS.forEach((slot) => {
          const id = rawEquipped[slot];
          equipped[slot] = id && WARDROBE_ITEMS[id] && WARDROBE_ITEMS[id].slot === slot && owned.includes(id) ? id : null;
        });

        const gs = isPlainObject(gameState[login]) ? gameState[login] : null;
        entries.push({
          login,
          display_name: (gs && gs.owner) || login,
          rarity: (gs && gs.rarity) || 'Common',
          owned,
          equipped
        });
      });

      return await this.sendEntries(entries, true);
    } catch (err) {
      const reason = err && err.message ? err.message : 'unexpected error';
      console.warn('[WardrobeSync] syncAll failed: ' + reason);
      return { ok: false, count: 0, error: reason };
    }
  }
}
