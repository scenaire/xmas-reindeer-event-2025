// Chat emote parsing and safe HTML rendering.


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

export const stripInvisible = (str) => String(str == null ? '' : str).replace(INVISIBLE_RE, '');

// Key text used to match the SE chat message with the EventSub redemption.
export const normalizeMatchText = (str) => stripInvisible(str).replace(/\s+/g, ' ').trim();


// Real SE emote URLs are often protocol-relative ("//cdn...").
export function normalizeUrl(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.startsWith('//') ? 'https:' + trimmed : trimmed;
}


export function isHttpsUrl(value) {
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
export function buildEmoteHtml(text, emotes) {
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
export function buildHtmlFromRendered(rendered) {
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
export function fillWishContent(target, text, html) {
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
