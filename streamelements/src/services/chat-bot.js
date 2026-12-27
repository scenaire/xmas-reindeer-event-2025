// Twitch Helix chat bot client (POST /helix/chat/messages) with optional TTG auto-refresh.
import { HELIX_CHAT_MESSAGES, TTG_REFRESH_URL } from '../config.js';
import { isPlainObject } from '../utils/helpers.js';

const MAX_CHAT_LEN = 500;

// Splits a message into at most 2 Twitch-safe chunks (<= 500 chars each).
export function splitChatMessage(raw, maxLen = MAX_CHAT_LEN) {
  const text = String(raw || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  if (text.length <= maxLen) return [text];

  const findSplit = (str, limit) => {
    const seps = [' | ', ' • ', ', ', ' '];
    for (const sep of seps) {
      const idx = str.lastIndexOf(sep, limit);
      if (idx > Math.floor(limit * 0.35)) return { idx, skip: sep.length };
    }
    return { idx: limit, skip: 0 };
  };

  const { idx, skip } = findSplit(text, maxLen);
  const first = text.slice(0, idx).trim();
  let second = text.slice(idx + skip).trim();
  if (!second) return [first.slice(0, maxLen)];
  if (second.length > maxLen) {
    second = second.slice(0, Math.max(1, maxLen - 3)).trimEnd() + '...';
  }
  return [first, second];
}

export class ChatBot {
  constructor(cfg, isPrimary) {
    this.broadcasterId = cfg.broadcasterId || '';
    this.botUserId = cfg.botUserId || '';
    this.clientId = cfg.botClientId || '';
    this.sourceToken = cfg.botToken || '';
    this.accessToken = cfg.botToken || '';
    this.refreshToken = cfg.botRefreshToken || '';
    this.isPrimary = !!isPrimary;
    this.storeKey = (cfg.storeKey || 'reindeerGacha') + 'BotAuth';
    this.refreshPromise = null;
  }

  isConfigured() {
    return Boolean(this.broadcasterId && this.botUserId && this.clientId && this.accessToken);
  }

  // Loads previously refreshed tokens from SE_API.store if the widget fields haven't changed.
  async loadStoredTokens() {
    if (!this.isPrimary || !this.sourceToken || !this.refreshToken) return;
    if (typeof SE_API === 'undefined' || !SE_API.store || typeof SE_API.store.get !== 'function') return;
    try {
      const saved = await SE_API.store.get(this.storeKey);
      if (!isPlainObject(saved)) return;
      if (saved.sourceToken !== this.sourceToken) return; // user updated the field token; prefer the new value
      if (typeof saved.accessToken === 'string' && saved.accessToken.trim()) {
        this.accessToken = saved.accessToken.trim();
      }
      if (typeof saved.refreshToken === 'string' && saved.refreshToken.trim()) {
        this.refreshToken = saved.refreshToken.trim();
      }
    } catch (err) {
      console.warn('[ChatBot] Could not load stored bot tokens:', err && err.message ? err.message : err);
    }
  }

  persistTokens() {
    if (!this.isPrimary || !this.sourceToken) return;
    if (typeof SE_API === 'undefined' || !SE_API.store || typeof SE_API.store.set !== 'function') return;
    try {
      const p = SE_API.store.set(this.storeKey, {
        sourceToken: this.sourceToken,
        accessToken: this.accessToken,
        refreshToken: this.refreshToken
      });
      if (p && typeof p.catch === 'function') {
        p.catch((err) => console.warn('[ChatBot] Could not persist refreshed tokens:', err && err.message ? err.message : err));
      }
    } catch (err) {
      console.warn('[ChatBot] Could not persist refreshed tokens:', err && err.message ? err.message : err);
    }
  }

  async refreshAccessToken() {
    if (!this.refreshToken) return false;
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = (async () => {
      try {
        const res = await fetch(TTG_REFRESH_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: this.refreshToken })
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || !data.success || !data.access_token) {
          console.warn('[ChatBot] Token refresh failed (HTTP ' + res.status + ').');
          return false;
        }
        this.accessToken = String(data.access_token).trim();
        if (data.refresh_token) {
          this.refreshToken = String(data.refresh_token).trim();
        }
        this.persistTokens();
        return true;
      } catch (err) {
        console.warn('[ChatBot] Token refresh error:', err && err.message ? err.message : err);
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
        method: 'POST',
        headers: {
          'Client-Id': this.clientId,
          'Authorization': 'Bearer ' + this.accessToken,
          'Content-Type': 'application/json'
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
        const body = await res.text().catch(() => '');
        console.warn('[ChatBot] Helix chat send failed (HTTP ' + res.status + '): ' + body.slice(0, 200));
        return false;
      }
      return true;
    } catch (err) {
      console.warn('[ChatBot] Helix chat send error:', err && err.message ? err.message : err);
      return false;
    }
  }

  // Sends one string (auto-split if > 500 chars) or an array of pre-formatted messages.
  // No-op on non-primary instances (e.g. StreamElements editor preview).
  async send(input) {
    if (!this.isPrimary || !this.isConfigured()) return false;
    const parts = Array.isArray(input)
      ? input.flatMap((m) => splitChatMessage(m))
      : splitChatMessage(input);
    if (!parts.length) return false;

    let allOk = true;
    for (const part of parts) {
      const ok = await this.sendOne(part, true);
      if (!ok) allOk = false;
    }
    return allOk;
  }
}
