// Twitch EventSub websocket client (channel point redemptions).
import { EVENTSUB_URL, HELIX_SUBSCRIPTIONS, REDEMPTION_TYPE } from '../config.js';


// ---------------------------------------------------------------------------
// EventSub WebSocket client (channel point redemptions)
// ---------------------------------------------------------------------------
export class EventSubClient {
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
