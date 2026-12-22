// Small shared helpers.
import { isHttpsUrl, normalizeUrl } from './emotes.js';


// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
export const lc = (s) => String(s == null ? '' : s).toLowerCase();

export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export const pick = (list) => list[Math.floor(Math.random() * list.length)];

export const cssUrl = (u) => 'url("' + String(u).replace(/\\/g, '%5C').replace(/"/g, '%22').replace(/[\r\n]/g, '') + '")';


// Returns a usable https image URL, or '' (= use the glyph fallback).
export function reactionIconUrl(value) {
  const url = normalizeUrl(String(value || '').trim());
  return isHttpsUrl(url) ? url : '';
}


// Fills a reaction element with the glyph, or with <img class="reaction-icon-img"> when `url` is set.
// If the image fails to load, the element falls back to the glyph so no icon is ever blank.
export function fillReactionIcon(el, glyph, url) {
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

export function assetBaseUrl(value, fallback) {
  const url = normalizeUrl(String(value || '').trim());
  // https only, except a local dev server (http://localhost / 127.0.0.1) for previewing unpublished assets.
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(url);
  const base = isHttpsUrl(url) || local ? url : fallback;
  return base.endsWith('/') ? base : base + '/';
}


export function toastColor(v, fallback) {
  return /^#[0-9a-f]{3,8}$/i.test(String(v || '').trim()) ? String(v).trim() : fallback;
}

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
