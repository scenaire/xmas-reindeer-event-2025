// World: owns all deer and visual systems, updates them every frame.
import { EXIT_ANIM_MS, FOLLOW_STATES, MAX_EMOTE_FX } from './config.js';
import { lc, pick } from './utils/helpers.js';
import { Reindeer } from './entities/reindeer.js';
import { Effects, ReactionFx } from './systems/effects.js';
import { SnackManager } from './systems/snacks.js';
import { SnowFx, ToastFx } from './systems/snowball.js';
import { RaidParade } from './systems/raid-parade.js';
import { WardrobeToast } from './systems/wardrobe-toast.js';
import { WardrobeCard } from './systems/wardrobe-card.js';


// ---------------------------------------------------------------------------
// World: owns all reindeer and applies game events / commands to them
// ---------------------------------------------------------------------------
export class World {
  constructor(layers, cfg, assets, sfx) {
    this.layers = layers;
    this.cfg = cfg;
    this.assets = assets;
    this.sfx = sfx;
    this.map = new Map();     // login -> Reindeer
    this.pending = new Map(); // login -> timeout id of a delayed replacement spawn
    this.sweatCount = 0;      // sweat drops currently on screen
    this.equippedFor = null;  // (login) => { head, neck, back } | null; set by GameLogic
    this.effects = new Effects(layers.fx);
    this.reactions = new ReactionFx(layers.icons);
    this.snacks = new SnackManager(layers.snacks, this);
    this.snow = new SnowFx(layers.snow, this);
    this.parade = new RaidParade(layers.deer, layers.emotes, assets, cfg);
    this.toasts = layers.toastOverlay ? new ToastFx(layers.toastOverlay, cfg.toast) : null;
    // Own fixed overlay outside the scaled stage; created here so widget.html does not need to change.
    let wtOverlay = document.getElementById('wardrobe-toast-overlay');
    if (!wtOverlay) {
      wtOverlay = document.createElement('div');
      wtOverlay.id = 'wardrobe-toast-overlay';
      document.body.appendChild(wtOverlay);
    }
    this.wardrobeToast = new WardrobeToast(wtOverlay, cfg.wardrobeToast, assets);
    let wcOverlay = document.getElementById('wardrobe-card-overlay');
    if (!wcOverlay) {
      wcOverlay = document.createElement('div');
      wcOverlay.id = 'wardrobe-card-overlay';
      document.body.appendChild(wcOverlay);
    }
    this.wardrobeCard = new WardrobeCard(wcOverlay, assets);
    this.emoteFx = new Map(); // transient emote-layer DOM effect -> removal timer id
  }

  // Appends a transient effect to the emotes layer with a tracked removal timer and a hard cap.
  addEmoteFx(el, ms) {
    const layer = this.layers.emotes;
    if (!layer || this.emoteFx.size >= MAX_EMOTE_FX) return false;
    layer.appendChild(el);
    const id = setTimeout(() => {
      this.emoteFx.delete(el);
      if (el.parentNode) el.parentNode.removeChild(el);
    }, ms);
    this.emoteFx.set(el, id);
    return true;
  }

  toast(sender, target, isSelfHit) {
    if (this.toasts) this.toasts.show(sender, target, isSelfHit);
  }

  showWardrobeCard(info) {
    if (this.wardrobeCard) this.wardrobeCard.show(info);
  }

  // Chain helpers (loops are impossible by construction; the cap is only a safety net).
  chainHead(deer) { let d = deer; for (let i = 0; d.leader && i < 200; i++) d = d.leader; return d; }
  chainTail(deer) { let d = deer; for (let i = 0; d.follower && i < 200; i++) d = d.follower; return d; }

  // Makes `follower` follow `target` (joining the tail of target's chain so trains stay in a line).
  // Returns false (nothing changes) for self, ineligible deer, an already shared chain, or a would-be loop.
  linkFollower(follower, target) {
    if (!this.isActiveDeer(follower) || !this.isActiveDeer(target) || follower === target) return false;
    if (follower.leaving || target.leaving || !FOLLOW_STATES.has(follower.state)) return false;
    if (follower.frozen || follower.emotion === 'dizzy' || target.frozen) return false;
    // Loop check: walk up the target's leader chain; the follower must not be an ancestor of the target.
    for (let d = target, i = 0; d && i < 200; d = d.leader, i++) if (d === follower) return false;
    // Already in the same chain below the target (target is the follower's ancestor, or vice versa): nothing to do.
    for (let d = target, i = 0; d && i < 200; d = d.follower, i++) if (d === follower) return false;
    follower.followLeader(this.chainTail(target));
    return true;
  }

  // Deer that can be hit / can throw: on screen and not already running off for good.
  isActiveDeer(deer) {
    return !!deer && !deer.destroyed && !deer.exiting;
  }

  activeDeer() {
    return Array.from(this.map.values()).filter((d) => this.isActiveDeer(d));
  }

  // Case-insensitive, leading "@" ignored; matches the login key or the display name. Returns the Reindeer or null.
  findTarget(raw) {
    const name = lc(raw).trim().replace(/^@+/, '');
    if (!name) return null;
    const direct = this.map.get(name);
    if (this.isActiveDeer(direct)) return direct;
    for (const deer of this.map.values()) {
      if (this.isActiveDeer(deer) && lc(deer.data.owner) === name) return deer;
    }
    return null;
  }

  // Only called for freshly rolled deer, never for restored / re-entering ones.
  announce(rarity) {
    if (this.sfx) this.sfx.play(rarity, false);
  }

  spawn(data, forceSide) {
    const key = lc(data.login);
    data = Object.assign({}, data, { login: key });
    this.cancelPending(key);
    this.remove(key);
    const deer = new Reindeer(this, data, forceSide);
    this.map.set(key, deer);
    return deer;
  }

  remove(key, expected) {
    const deer = this.map.get(key);
    if (!deer || (expected && deer !== expected)) return;
    this.map.delete(key);
    deer.destroy();
  }

  cancelPending(key) {
    if (this.pending.has(key)) {
      clearTimeout(this.pending.get(key));
      this.pending.delete(key);
    }
  }

  // Old deer runs off-screen, then the new one enters from the same side.
  // `announce` = this is a fresh gacha roll, so Epic / Mythic may play their sound when the new deer enters.
  replaceDeer(key, direction, data, announce) {
    const old = this.map.get(key);
    if (!old) {
      this.spawn(data);
      if (announce) this.announce(data.rarity);
      return;
    }
    old.cancelLeaving();
    old.runAway(direction);
    this.cancelPending(key);
    this.pending.set(key, setTimeout(() => {
      this.pending.delete(key);
      this.spawn(data, direction);
      if (announce) this.announce(data.rarity);
    }, EXIT_ANIM_MS));
  }

  apply(evt) {
    const key = lc(evt.key);
    const deer = this.map.get(key);
    const msg = this.cfg.msg;

    switch (evt.type) {
      case 'DUPLICATE':
        if (deer) {
          deer.jump();
          deer.showNametag();
          deer.sayTemporary(msg.duplicate, 'cloud');
        }
        break;

      case 'SPAWN':
        if (evt.isUpgrade) {
          this.replaceDeer(key, 'right', evt.data, true);
        } else {
          this.spawn(evt.data);
          this.announce(evt.data.rarity);
        }
        break;

      case 'FIND_DEER':
        if (deer) {
          deer.jump();
          deer.showNametag();
          if (deer.wish) deer.restoreWish();
        }
        break;

      case 'WISH':
        if (deer) {
          deer.addWish(evt.wish, evt.bubbleType, evt.wishHtml);
        }
        break;

      case 'STATS':
        if (deer) {
          deer.jump();
          deer.showNametag();
          deer.sayTemporary(evt.text, 'cloud'); // saved wish is restored when it expires
        }
        break;

      case 'WISH_EMPTY':
        if (deer) {
          deer.jump();
          deer.showNametag();
          if (deer.wish) deer.restoreWish(); else deer.sayTemporary(msg.noWish, 'cloud');
        }
        break;

      case 'SWITCH_DEER':
        if (!evt.success) {
          if (deer) {
            deer.jump();
            deer.showNametag();
            deer.sayTemporary(msg.noRarity.replace('{rarity}', evt.targetRarity), 'cloud');
          }
        } else if (deer) {
          this.replaceDeer(key, evt.exitDirection, evt.data);
        } else {
          this.spawn(evt.data);
        }
        break;

      case 'DELETE_WISH':
        if (deer) {
          deer.showNametag();
          if (deer.wish) {
            deer.deleteWish();
            deer.sayTemporary(msg.wishDeleted, 'cloud', 3000);
          } else {
            deer.sayTemporary(msg.noWish, 'cloud', 3000);
          }
          deer.jump();
        }
        break;

      case 'USER_OFFLINE':
        if (deer && !deer.leaving) {
          deer.jump();
          deer.showNametag();
          deer.sayTemporary(pick(msg.bye), 'cloud');
          deer.leave(evt.exitDirection || 'left');
        }
        break;
    }
  }

  command(type) {
    this.map.forEach((deer) => {
      if (type === 'JUMP_ALL') deer.jump();
      else if (type === 'RUN_LEFT') deer.runAway('left');
      else if (type === 'RUN_RIGHT') deer.runAway('right');
      else if (type === 'ZERO_GRAVITY') deer.enableZeroGravity();
    });
  }

  // Removes every deer (sprite, name tag, bubble) and any delayed replacement spawn.
  clear() {
    this.pending.forEach((id) => clearTimeout(id));
    this.pending.clear();
    this.emoteFx.forEach((id, el) => {
      clearTimeout(id);
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    this.emoteFx.clear();
    this.map.forEach((deer) => deer.destroy());
    this.map.clear();
    this.effects.clear();
    this.reactions.clear();
    this.snacks.clear();
    this.snow.clear();
    this.parade.clear();
    if (this.toasts) this.toasts.clear();
    if (this.wardrobeToast) this.wardrobeToast.clear();
    if (this.wardrobeCard) this.wardrobeCard.clear();
    this.sweatCount = 0;
  }

  update(delta) {
    Array.from(this.map.values()).forEach((deer) => deer.update(delta));
    this.parade.update(delta);
    this.snacks.update(delta);
    this.snow.update(delta);
  }
}
