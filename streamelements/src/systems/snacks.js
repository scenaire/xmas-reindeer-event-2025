// Snack drops, chasing and eating.
import { GROUND_Y, SNACK_BOUNCES, SNACK_EMPTY_STAGE_MS, SNACK_FADE_MS, SNACK_GRAVITY, SNACK_MAX_LIFE_MS, SNACK_POLL_MS, SNACK_SIZE, SNACK_TIERS, STAGE_W, SWEAT_MAX_PER_SNACK } from '../config.js';
import { cssUrl, pick } from '../utils/helpers.js';


// ---------------------------------------------------------------------------
// SnackManager: drops snacks from the sky, lets deer race for them (first come, first served),
// enforces the on-screen cap and cleans up uneaten snacks. Every timer is tracked so clear() is total.
// ---------------------------------------------------------------------------
export class SnackManager {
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
