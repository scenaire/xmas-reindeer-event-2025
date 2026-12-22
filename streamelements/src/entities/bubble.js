// Chat speech bubble above a deer.
import { BUBBLE_THEMES } from '../config.js';
import { cssUrl } from '../utils/helpers.js';
import { fillWishContent } from '../utils/emotes.js';


// ---------------------------------------------------------------------------
// ChatBubble: DOM speech bubble (text is always inserted via textContent)
// ---------------------------------------------------------------------------
export class ChatBubble {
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
