// One reindeer: sprite, movement, states, effects.
import { ANIM_SPEED, BUFF_GIANT, BUFF_RUSH, CRIT_SHAKE_AMP, CRIT_SHAKE_MS, DIZZY_MS, DIZZY_SHAKE_AMP, DIZZY_SHAKE_MS, EXIT_ANIM_MS, FLOOR_PAD, FOLLOW_GAP_MIN, FOLLOW_GAP_RANGE, FREEZE_FLAKE_GAP_MS, FREEZE_HITS, FREEZE_IMMUNE_MS, FREEZE_MS, FREEZE_WINDOW_MS, GRAVITY, GROUND_Y, HEART_FX_GAP_MS, HEART_MS, HEART_SQUASH_Y, ICON_BANG_SIZE, ICON_HEAD_X, ICON_HEART_SIZE, ICON_SWEAT_SIZE, ICON_SWEAT_X, ICON_SWEAT_Y, ICON_TOP_Y, IDLE_LOCK_FRAME, JUMP_FORCE, RARITY_SCALE, SNACK_CHASE_SPEED, SNACK_EAT_RADIUS, SNACK_MISSED_MS, SNACK_NOTICE_MAX_MS, SNACK_NOTICE_MIN_MS, SNACK_STATES, STAGE_H, STAGE_W, SWEAT_COOLDOWN_MS, SWEAT_DRIP_PX, SWEAT_MAX_ON_SCREEN, THROW_RELEASE_MS, THROW_WINDUP_MS, WARDROBE_ITEMS, WARDROBE_SLOTS, ZOOMIES_MS, ZOOMIES_SPEED } from '../config.js';
import { cssUrl, fillReactionIcon } from '../utils/helpers.js';
import { ChatBubble } from './bubble.js';
import { drawLayers, layerStateKey } from './avatar-renderer.js';


// ---------------------------------------------------------------------------
// Reindeer: one sprite + name tag + speech bubble, with its own state machine
// States: moving | idle | running_left | running_right | zero_gravity | falling
// ---------------------------------------------------------------------------
export class Reindeer {
  constructor(world, data, forceSide) {
    this.world = world;
    this.cfg = world.cfg;
    this.assets = world.assets;
    this.data = data;
    this.key = data.login;
    this.destroyed = false;
    this.timers = new Set();

    const startLeft = forceSide === 'right' ? false : forceSide === 'left' ? true : Math.random() < 0.5;
    this.x = startLeft ? -100 : STAGE_W + 100;
    this.y = Math.min(GROUND_Y + Math.random() * 30, STAGE_H - FLOOR_PAD);
    this.baseY = this.y;
    this.state = 'moving';
    this.targetX = this.randomTargetX();
    this.vx = 0;
    this.facing = 1;
    this.rotation = 0;
    this.vyJump = 0;
    this.isJumping = false;
    this.driftVx = 0;
    this.driftVy = 0;
    this.rotSpeed = 0;
    this.liftProgress = 0;
    this.pendingRun = null;
    this.idleTimer = null;
    this.zeroGravTimer = null;

    // Snack feeding: chase target, buffs and the status icon (! / sweat drop) above the head.
    this.chaseTarget = null;
    this.noticeTimer = null;
    this.pauseTimer = null;
    this.zoomTimer = null;
    this.zoomTargetX = 0;
    this.speedMul = 1;
    this.sizeMul = 1;
    this.sizeTarget = 1;
    this.buffTimers = {};
    this.iconEl = null;
    this.iconTimer = null;
    this.iconIsSweat = false;
    this.iconSize = 0;
    this.iconStartedAt = 0;
    this.iconMs = 1;
    this.sweatReadyAt = 0;       // Date.now() after which a new sweat drop is allowed

    this.leaving = false;
    this.exiting = false;
    this.leaveTimer = null;

    // Emotion hook for future modular eye sprites (e.g. eye_dizzy): 'normal' | 'dizzy' | 'happy'.
    // Mirrored to the .deer element as data-emotion.
    this.emotion = 'normal';
    this.dizzyT = 0;          // ms since the hit
    this.shakeAmp = DIZZY_SHAKE_AMP; // shake of the latest hit (crit = stronger / longer)
    this.shakeMs = DIZZY_SHAKE_MS;
    this.clockMs = 0;         // deer-local clock (ms) driving the freeze window
    this.hitLog = [];         // recent snowball hits: { t, w } (normal w=1, crit w=2)
    this.frozen = false;
    this.frozenT = 0;
    this.freezeImmuneT = 0;   // ms of freeze immunity left
    this.flakeT = 0;
    this.dizzyStars = [];
    this.dizzyStarSize = 0;
    this.throwing = null;     // { target, dir, t, fired, fire, held } while the throw animation runs
    this.lockFrame = null;    // idle frame index to hold, or null for normal cycling
    this.pose = { lean: 0, sq: 1, hop: 0 };

    // Reindeer train: a linear chain (each deer has at most one leader and one follower).
    this.leader = null;
    this.follower = null;
    this.followT = 0;         // ms spent following the current leader
    this.followGap = FOLLOW_GAP_MIN;
    this.followMoving = false;

    const fast = data.rarity === 'Mythic' || data.rarity === 'Epic';
    this.walkSpeed = 1.5 + Math.random() + (fast ? 0.5 : 0);
    this.scaleBase = RARITY_SCALE[data.rarity] || 2.0;

    this.frameAcc = 0;
    this.lastFrame = -1;
    this.anim = null;
    this.sheet = null;
    this.frameW = 48;
    this.frameH = 48;

    this.trailTimer = 0; // ms until the next star particle (Mythic only)
    this.nameTagTime = 0;
    this.nameTagAlpha = 0;
    this.bubble = null;
    this.wishTimer = null;
    this.tempTimer = null;
    this.wish = null;
    this.wishHtml = null;        // sanitized emote HTML for the wish, when it has emotes
    this.bubbleShowsWish = false;
    this.bubbleType = 'default';

    this.gear = { head: null, face: null, neck: null, back: null }; // equipped item ids
    this.layerKey = '';       // last drawn layer state; the canvases are only redrawn when it changes
    this.heartT = 0;          // ms since the heart emote started
    this.heartFxT = 0;        // ms until the next floating heart

    this.buildDom();
    this.setGear(this.world.equippedFor ? this.world.equippedFor(this.key) : null);
    this.setAnimation('idle');
    if (data.wish) this.addWish(data.wish, data.bubbleType, data.wishHtml);
    this.showNametag();
    this.render();
  }

  buildDom() {
    this.el = document.createElement('div');
    this.isMythic = this.data.rarity === 'Mythic'; // gets the aura + star trail
    this.el.className = 'deer' + (this.isMythic ? ' mythic' : '');
    // Back canvas (wing_back, neck_back) < body sprite < front canvas (eye, neck_front, wing_front, head, face).
    // Both are created lazily by avatar-renderer.js, only when the deer actually has something to draw.
    this.backCv = null;
    this.frontCv = null;
    this.backCtx = null;
    this.frontCtx = null;
    this.spriteEl = document.createElement('div');
    this.spriteEl.className = 'sprite';
    this.el.appendChild(this.spriteEl);
    this.tagEl = document.createElement('div');
    this.tagEl.className = 'name-tag';
    this.tagEl.textContent = this.data.owner;
    this.world.layers.deer.appendChild(this.el);
    this.world.layers.tags.appendChild(this.tagEl);
  }

  randomTargetX() { return 50 + Math.random() * (STAGE_W - 100); }

  // -- timers (all cleared on destroy) --
  later(ms, fn) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (!this.destroyed) fn();
    }, ms);
    this.timers.add(id);
    return id;
  }

  cancel(id) {
    if (id) { clearTimeout(id); this.timers.delete(id); }
    return null;
  }

  // -- animation --
  setAnimation(type) {
    if (this.anim === type) return;
    this.anim = type;
    this.sheet = this.assets.getSheet(this.data.rarity, type);
    this.lastFrame = -1;
    const s = this.spriteEl.style;
    if (this.sheet) {
      this.frameW = this.sheet.frameW;
      this.frameH = this.sheet.frameH;
      this.spriteEl.textContent = '';
      this.spriteEl.classList.remove('sprite-fallback');
      s.width = this.frameW + 'px';
      s.height = this.frameH + 'px';
      s.backgroundImage = cssUrl(this.sheet.url);
      s.backgroundSize = this.sheet.w + 'px ' + this.sheet.h + 'px';
    } else {
      this.frameW = 48;
      this.frameH = 48;
      this.spriteEl.textContent = '🦌'; // placeholder when no sprite URL is configured
      this.spriteEl.classList.add('sprite-fallback');
      s.width = '48px';
      s.height = '48px';
      s.backgroundImage = 'none';
    }
    this.el.style.width = this.frameW + 'px';
    this.el.style.height = this.frameH + 'px';
  }

  // -- actions --
  jump() {
    if (this.isJumping || this.state === 'zero_gravity' || this.state === 'falling') return;
    this.isJumping = true;
    this.vyJump = JUMP_FORCE;
  }

  runAway(direction) {
    this.unlinkFollow();
    this.clearSnackBehavior();
    this.idleTimer = this.cancel(this.idleTimer);
    if (this.state === 'zero_gravity' || this.state === 'falling') {
      // Drop to the ground first, then run once landed.
      this.zeroGravTimer = this.cancel(this.zeroGravTimer);
      this.pendingRun = direction;
      if (this.state === 'zero_gravity') this.returnToGround();
      return;
    }
    this.state = direction === 'left' ? 'running_left' : 'running_right';
  }

  startIdle() {
    this.state = 'idle';
    this.vx = 0;
    this.setAnimation('idle');
    this.idleTimer = this.cancel(this.idleTimer);
    this.idleTimer = this.later(3000 + Math.random() * 4000, () => {
      this.idleTimer = null;
      if (this.state !== 'idle') return; // zero gravity / running took over meanwhile
      this.targetX = this.randomTargetX();
      this.state = 'moving';
    });
  }

  enableZeroGravity() {
    this.unlinkFollow();
    this.clearSnackBehavior();
    this.idleTimer = this.cancel(this.idleTimer);
    this.zeroGravTimer = this.cancel(this.zeroGravTimer);
    this.isJumping = false;
    this.vyJump = 0;
    this.pendingRun = null;
    this.state = 'zero_gravity';
    this.liftProgress = 0;
    this.driftVx = (Math.random() - 0.5) * 3;
    this.driftVy = (Math.random() - 0.5) * 3;
    this.rotSpeed = Math.random() < 0.4 ? 0 : (Math.random() - 0.5) * 0.05;
    this.zeroGravTimer = this.later(this.cfg.zeroGravityMs, () => {
      this.zeroGravTimer = null;
      if (this.state === 'zero_gravity') this.returnToGround();
    });
  }

  returnToGround() {
    this.state = 'falling';
    this.liftProgress = 0;
    this.driftVx *= 0.5;
    this.driftVy = 0;
  }

  // -- snack feeding --
  currentScale() { return this.scaleBase * this.sizeMul; }
  displayH() { return this.frameH * this.currentScale(); }   // rendered height in stage px
  displayW() { return this.frameW * this.currentScale(); }

  // -- wardrobe / layered rendering --
  // `equipped` = { head, face, neck, back } item ids (unknown / wrong-slot ids are ignored).
  setGear(equipped) {
    WARDROBE_SLOTS.forEach((slot) => {
      const wanted = equipped && equipped[slot];
      const item = wanted && WARDROBE_ITEMS[wanted];
      this.gear[slot] = item && item.slot === slot ? wanted : null;
    });
    this.layerKey = ''; // force a redraw on the next render()
  }

  headX() { return this.x + this.facing * ICON_HEAD_X * this.displayW(); }

  // Drops any chase / pause / zoomies and returns to normal wandering. Buffs are kept.
  clearSnackBehavior() {
    this.noticeTimer = this.cancel(this.noticeTimer);
    this.pauseTimer = this.cancel(this.pauseTimer);
    this.zoomTimer = this.cancel(this.zoomTimer);
    this.chaseTarget = null;
    this.removeStatusIcon();
    if (SNACK_STATES.has(this.state)) {
      this.state = 'moving';
      this.targetX = this.randomTargetX();
    }
  }

  // Polled by the snack manager: after a short random delay, run to the nearest available snack.
  noticeSnack() {
    if (this.destroyed || this.leaving || this.noticeTimer) return;
    if (this.state !== 'moving' && this.state !== 'idle') return;
    if (!this.world.snacks.nearest(this.x)) return;
    const delay = SNACK_NOTICE_MIN_MS + Math.random() * (SNACK_NOTICE_MAX_MS - SNACK_NOTICE_MIN_MS);
    this.noticeTimer = this.later(delay, () => {
      this.noticeTimer = null;
      if (this.leaving || (this.state !== 'moving' && this.state !== 'idle')) return;
      const snack = this.world.snacks.nearest(this.x);
      if (snack) this.startChase(snack);
    });
  }

  startChase(snack) {
    this.idleTimer = this.cancel(this.idleTimer);
    this.chaseTarget = snack;
    this.state = 'chasing';
  }

  // True when this deer may show a sweat drop now: off cooldown, no other icon, screen not crowded.
  canShowSweat() {
    return Date.now() >= this.sweatReadyAt && !this.iconEl && this.world.sweatCount < SWEAT_MAX_ON_SCREEN;
  }

  // Another deer ate the snack this one was running to. `wantIcon` is false for losers beyond the
  // per-snack cap; they (and deer that fail the cooldown / clutter checks) just go back to normal quietly.
  missedOut(wantIcon) {
    if (this.destroyed || this.state !== 'chasing') return;
    this.chaseTarget = null;
    this.vx = 0;
    if (!wantIcon || !this.canShowSweat()) { this.startIdle(); return; }
    this.sweatReadyAt = Date.now() + SWEAT_COOLDOWN_MS;
    this.state = 'snack_pause';
    this.setAnimation('idle');
    this.setStatusIcon('💧', SNACK_MISSED_MS, this.cfg.icons.droplet);
    this.pauseTimer = this.cancel(this.pauseTimer);
    this.pauseTimer = this.later(SNACK_MISSED_MS, () => {
      this.pauseTimer = null;
      if (this.state === 'snack_pause') this.startIdle();
    });
  }

  // This deer won the snack: react according to the snack tier.
  eatSnack(tier) {
    this.noticeTimer = this.cancel(this.noticeTimer);
    this.chaseTarget = null;
    this.removeStatusIcon();
    const fx = this.world.reactions;
    const H = this.displayH();
    const headX = this.headX();
    const headY = this.y - H * ICON_TOP_Y;
    if (tier.id === 'troll') {
      this.setStatusIcon('!', 900, this.cfg.icons.exclamation);
      this.jump();
      this.startZoomies();
      return;
    }
    this.startIdle();
    this.jump();
    if (tier.id === 'common') {
      fx.burst(headX, headY, '\u2661', 1 + Math.floor(Math.random() * 2), 'heart', this.cfg.icons.heart, H * ICON_HEART_SIZE, H / 96);
    } else if (tier.id === 'uncommon') {
      fx.burst(headX, headY, '\u2661', 6, 'heart', this.cfg.icons.heart, H * ICON_HEART_SIZE, H / 96);
      this.applyBuff('rush');
    } else if (tier.id === 'rare') {
      fx.burst(headX, headY, '\u2728', 7, 'sparkle', '', H * ICON_HEART_SIZE, H / 96);
      this.applyBuff('giant');
    }
  }

  // Buffs are assigned (not multiplied) and their timer is reset on every re-eat, so they never stack.
  applyBuff(kind) {
    this.buffTimers[kind] = this.cancel(this.buffTimers[kind]);
    const spec = kind === 'giant' ? BUFF_GIANT : BUFF_RUSH;
    if (kind === 'giant') this.sizeTarget = BUFF_GIANT.scale;
    else this.speedMul = BUFF_RUSH.speedMul;
    this.el.classList.add(kind);
    this.buffTimers[kind] = this.later(spec.ms, () => {
      this.buffTimers[kind] = null;
      if (kind === 'giant') this.sizeTarget = 1;
      else this.speedMul = 1;
      this.el.classList.remove(kind);
    });
  }

  startZoomies() {
    this.idleTimer = this.cancel(this.idleTimer);
    this.zoomTimer = this.cancel(this.zoomTimer);
    this.state = 'zoomies';
    this.pickZoomTarget();
    this.zoomTimer = this.later(ZOOMIES_MS, () => {
      this.zoomTimer = null;
      if (this.state === 'zoomies') this.startIdle();
    });
  }

  // Darts to the opposite side of the current spot, clamped to the stage.
  pickZoomTarget() {
    const dir = this.x > STAGE_W / 2 ? -1 : 1;
    const dist = 120 + Math.random() * 160;
    this.zoomTargetX = Math.max(50, Math.min(STAGE_W - 50, this.x + dir * dist));
  }

  // One floating icon above the head ('!' or a sweat drop) that follows the deer.
  setStatusIcon(glyph, ms, iconUrl) {
    this.removeStatusIcon();
    const el = document.createElement('div');
    el.className = 'status-icon' + (glyph === '!' ? ' bang' : '');
    fillReactionIcon(el, glyph, iconUrl);
    this.world.layers.icons.appendChild(el);
    this.iconEl = el;
    this.iconIsSweat = glyph === '💧';
    this.iconSize = 0;
    this.iconStartedAt = Date.now();
    this.iconMs = ms;
    if (this.iconIsSweat) this.world.sweatCount++;
    this.positionStatusIcon();
    this.iconTimer = this.later(ms, () => { this.iconTimer = null; this.removeStatusIcon(); });
  }

  removeStatusIcon() {
    this.iconTimer = this.cancel(this.iconTimer);
    if (this.iconEl && this.iconEl.parentNode) this.iconEl.parentNode.removeChild(this.iconEl);
    if (this.iconIsSweat) this.world.sweatCount = Math.max(0, this.world.sweatCount - 1);
    this.iconIsSweat = false;
    this.iconEl = null;
  }

  // Runs every frame, so the icon tracks the head and rescales smoothly with Giant Mode.
  // Sweat drop: manga style on the back temple, dripping down ~8px while fading. "!": above the head.
  positionStatusIcon() {
    const el = this.iconEl;
    if (!el) return;
    const H = this.displayH();
    const size = Math.max(12, Math.round(H * (this.iconIsSweat ? ICON_SWEAT_SIZE : ICON_BANG_SIZE)));
    if (size !== this.iconSize) {
      this.iconSize = size;
      el.style.setProperty('--icon-size', size + 'px');
      el.style.fontSize = size + 'px'; // sizes the emoji / "!" fallback too
    }
    if (this.iconIsSweat) {
      const p = Math.min(1, (Date.now() - this.iconStartedAt) / Math.max(1, this.iconMs));
      const x = this.x + this.facing * ICON_SWEAT_X * this.displayW();
      const y = this.y - H * ICON_SWEAT_Y + SWEAT_DRIP_PX * p * p; // eases into the drip
      el.style.opacity = (p < 0.4 ? 1 : Math.max(0, 1 - (p - 0.4) / 0.6)).toFixed(2);
      el.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) translate(-50%,-50%)';
    } else {
      const y = this.y - H * ICON_TOP_Y;
      el.style.transform = 'translate(' + this.headX().toFixed(1) + 'px,' + y.toFixed(1) + 'px) translate(-50%,-100%)';
    }
  }

  // -- reindeer train --
  // Joins `leader`'s chain (the caller has already validated loops and picked the chain's tail).
  followLeader(leader) {
    this.unlinkLeader();
    this.leader = leader;
    leader.follower = this;
    this.followT = 0;
    this.followGap = FOLLOW_GAP_MIN + Math.random() * FOLLOW_GAP_RANGE;
    this.followMoving = false;
    this.clearSnackBehavior();
    this.idleTimer = this.cancel(this.idleTimer); // no random wandering while in a train
    this.state = 'following';
    this.showNametag();
  }

  // Back to normal wandering when a follower loses its leader.
  releaseFollow() {
    if (this.state === 'following') {
      this.vx = 0;
      this.state = 'moving';
      this.targetX = this.randomTargetX();
    }
  }

  unlinkLeader() {
    const l = this.leader;
    this.leader = null;
    if (l && l.follower === this) l.follower = null;
    this.releaseFollow();
  }

  unlinkFollower() {
    const f = this.follower;
    this.follower = null;
    if (f && f.leader === this) { f.leader = null; f.releaseFollow(); }
  }

  unlinkFollow() {
    this.unlinkLeader();
    this.unlinkFollower();
  }

  // Walks to ~50-65 px behind the leader (its trailing side), then idles facing the leader's direction.
  stepFollowing(delta) {
    const L = this.leader;
    if (!L || L.destroyed) { this.unlinkLeader(); return; }
    this.followT += delta * 16.667;
    if (this.followT >= this.cfg.followMs) { this.unlinkLeader(); return; }
    const goal = Math.max(40, Math.min(STAGE_W - 40, L.x - L.facing * this.followGap));
    const dx = goal - this.x;
    const dist = Math.abs(dx);
    if (this.followMoving ? dist > 4 : dist > 12) { // hysteresis: no jitter at the stopping distance
      this.followMoving = true;
      const speed = this.walkSpeed * this.speedMul * (dist > 120 ? 1.6 : 1); // hurry when far behind
      this.vx = Math.sign(dx) * Math.min(speed, dist);
      this.x += this.vx * delta;
      this.setAnimation('walk');
    } else {
      this.followMoving = false;
      this.vx = 0;
      this.facing = L.facing;
      this.setAnimation('idle');
    }
  }

  // -- emotion / snowball hit --
  // 'normal' | 'dizzy' | 'heart'. 'dizzy' and 'heart' also switch on the eye layer (eyepatch + eye emote).
  setEmotion(emotion) {
    this.emotion = emotion;
    this.el.dataset.emotion = emotion;
  }

  // Heart emote (eye hearts + floating hearts + happy squash / bounce). A snowball hit overrides it.
  startHeart() {
    if (this.destroyed || this.emotion === 'dizzy') return;
    this.heartT = 0;
    this.heartFxT = 0;
    this.setEmotion('heart');
    this.showNametag();
  }

  endHeart() {
    if (this.emotion === 'heart') this.setEmotion('normal');
  }

  stepHeart(delta) {
    const ms = delta * 16.667;
    this.heartT += ms;
    this.nameTagTime = Math.max(this.nameTagTime, 200);
    this.heartFxT -= ms;
    if (this.heartFxT <= 0) {
      this.heartFxT = HEART_FX_GAP_MS;
      const H = this.displayH();
      this.world.reactions.burst(this.headX(), this.y - H * ICON_TOP_Y, '\u2661', 1, 'heart', this.cfg.icons.heart, H * ICON_HEART_SIZE, H / 96);
    }
    if (this.heartT >= HEART_MS) this.endHeart();
  }

  // Snowball impact: dizzy for DIZZY_MS (walking pauses, brief shake, stars orbit the head). A second hit restarts it.
  // crit: stronger / longer shake + CRIT! text, counts as 2 hits toward the freeze counter.
  hit(crit = false) {
    if (this.destroyed) return;
    this.dizzyT = 0;
    this.shakeAmp = crit ? CRIT_SHAKE_AMP : DIZZY_SHAKE_AMP;
    this.shakeMs = crit ? CRIT_SHAKE_MS : DIZZY_SHAKE_MS;
    if (crit) this.floatText('CRIT!', 'crit');
    this.showNametag();
    this.unlinkFollow(); // a snowball scatters the train: leave the leader and drop the deer behind
    if (this.emotion !== 'dizzy') {
      this.setEmotion('dizzy');
      this.tagEl.classList.add('hl-hit');
      const layer = this.world.layers.emotes;
      for (let i = 0; i < 3 && layer; i++) {
        const el = document.createElement('div');
        el.className = 'dizzy-star';
        layer.appendChild(el);
        this.dizzyStars.push(el);
      }
    }
    this.world.snow.specks(this.headX(), this.y - this.displayH() * ICON_TOP_Y * 0.9);
    this.registerHit(crit ? 2 : 1);
  }

  // Floating combat text above the head (DOM in the emotes layer; the CSS animation rises + fades it).
  floatText(text, cls) {
    const layer = this.world.layers.emotes;
    if (!layer || this.destroyed) return;
    const el = document.createElement('div');
    el.className = 'fx-float';
    el.style.transform = 'translate(' + this.headX().toFixed(1) + 'px,' + (this.y - this.displayH() * ICON_TOP_Y - 8).toFixed(1) + 'px) translate(-50%,-100%)';
    const span = document.createElement('span');
    span.className = 'fx-float-text ' + cls;
    span.textContent = text;
    el.appendChild(span);
    this.world.addEmoteFx(el, 1200);
  }

  // Dodge: the ball is about to land. Jump (existing animation), show MISS!; no dizzy, no shake, no freeze count.
  dodge() {
    if (this.destroyed) return;
    this.jump();
    this.showNametag();
    this.floatText('MISS!', 'miss');
  }

  // Rolling 15 s hit counter. Hits are ignored while frozen or immune.
  registerHit(weight) {
    if (this.frozen || this.freezeImmuneT > 0) return;
    this.hitLog.push({ t: this.clockMs, w: weight });
    this.hitLog = this.hitLog.filter((h) => this.clockMs - h.t <= FREEZE_WINDOW_MS);
    if (this.hitLog.reduce((sum, h) => sum + h.w, 0) >= FREEZE_HITS) this.freeze();
  }

  freeze() {
    if (this.destroyed || this.frozen) return;
    this.frozen = true;
    this.frozenT = 0;
    this.flakeT = 0;
    this.hitLog = [];
    this.vx = 0;
    this.el.classList.add('frozen');
    this.showNametag();
    this.unlinkFollow();
    this.world.snow.burst(this.headX(), this.y - this.displayH() * 0.5);
  }

  thaw() {
    if (!this.frozen) return;
    this.frozen = false;
    this.frozenT = 0;
    this.hitLog = [];
    this.freezeImmuneT = FREEZE_IMMUNE_MS;
    this.el.classList.remove('frozen');
    this.world.snow.burst(this.headX(), this.y - this.displayH() * 0.5);
  }

  // Floating snowflake: static spawn point around the body, the CSS animation drifts it up and fades it.
  spawnFlake() {
    const layer = this.world.layers.emotes;
    if (!layer) return;
    const H = this.displayH();
    const W = this.displayW();
    const el = document.createElement('div');
    el.className = 'fx-flake';
    el.style.transform = 'translate(' + (this.x + (Math.random() - 0.5) * W * 0.9).toFixed(1) + 'px,' +
      (this.y - H * (0.15 + Math.random() * 0.7)).toFixed(1) + 'px)';
    const span = document.createElement('span');
    span.textContent = '\u2744\uFE0F';
    span.style.fontSize = Math.max(10, Math.round(H * (0.12 + Math.random() * 0.08))) + 'px';
    el.appendChild(span);
    this.world.addEmoteFx(el, 1500);
  }

  endDizzy() {
    this.setEmotion('normal');
    this.tagEl.classList.remove('hl-hit');
    this.removeDizzyStars();
  }

  removeDizzyStars() {
    this.dizzyStars.forEach((el) => { if (el.parentNode) el.parentNode.removeChild(el); });
    this.dizzyStars = [];
    this.dizzyStarSize = 0;
  }

  // -- thrower animation (~0.45 s): wind-up (hold idle frame 3, lean back, squash) then release (lean forward, hop) --
  // `fire` launches the ball (and shows the toast); it runs exactly once, at the start of the release.
  beginThrow(target, fire) {
    if (this.destroyed || this.throwing) { fire(); return; }
    const dx = target.x - this.x;
    const self = target === this;
    if (!self && Math.abs(dx) > 1) this.facing = Math.sign(dx);
    this.clearSnackBehavior();
    this.idleTimer = this.cancel(this.idleTimer);
    this.showNametag();
    this.tagEl.classList.add('hl-throw');
    const held = document.createElement('div');
    held.className = 'snowball';
    this.world.layers.snow.appendChild(held);
    this.throwing = { target, dir: self ? this.facing : (this.facing || 1), t: 0, fired: false, fire, held };
    this.positionHeld();
  }

  // Where a ball is held / launched from: raised just behind the head (above it for a self-toss).
  holdPos() {
    const H = this.displayH();
    const back = this.throwing && this.throwing.target === this ? 0 : 0.1;
    return { x: this.x + this.facing * (ICON_HEAD_X - back) * this.displayW(), y: this.y - H * 0.95 };
  }

  positionHeld() {
    const th = this.throwing;
    if (!th || !th.held) return;
    const pos = this.holdPos();
    th.held.style.transform = 'translate3d(' + pos.x.toFixed(1) + 'px,' + (pos.y - this.pose.hop).toFixed(1) + 'px,0)';
  }

  removeHeld() {
    const th = this.throwing;
    if (th && th.held && th.held.parentNode) th.held.parentNode.removeChild(th.held);
    if (th) th.held = null;
  }

  endThrow() {
    this.removeHeld();
    this.throwing = null;
    this.tagEl.classList.remove('hl-throw');
    this.pose.lean = 0;
    this.pose.sq = 1;
    this.pose.hop = 0;
  }

  stepThrow(delta) {
    const th = this.throwing;
    th.t += delta * 16.667;
    const ease = (p) => p * p * (3 - 2 * p);
    const out = (p) => 1 - (1 - p) * (1 - p);
    let lean;
    let sq;
    let hop = 0;
    if (th.t < THROW_WINDUP_MS) {
      const e = ease(th.t / THROW_WINDUP_MS);
      lean = -10 * e;           // away from the target
      sq = 1 - 0.08 * e;        // scaleY 0.92
    } else {
      if (!th.fired) {
        th.fired = true;
        this.removeHeld();
        th.fire();
      }
      const p = Math.min(1, (th.t - THROW_WINDUP_MS) / THROW_RELEASE_MS);
      lean = p < 0.4 ? -10 + 22 * out(p / 0.4) : 12 * (1 - ease((p - 0.4) / 0.6)); // -10 -> +12 deg, then settle
      sq = 0.92 + 0.08 * out(Math.min(1, p * 2));
      hop = 3.5 * Math.sin(Math.PI * p);
      if (p >= 1) { this.endThrow(); return; }
    }
    this.pose.lean = lean * th.dir * Math.PI / 180;
    this.pose.sq = sq;
    this.pose.hop = hop;
  }

  // Three pixel stars orbiting above the head (elliptical orbit; the "back" half is dimmer and smaller).
  positionDizzyStars() {
    if (!this.dizzyStars.length) return;
    const H = this.displayH();
    const size = Math.max(10, Math.round(H * 0.16));
    const hx = this.headX();
    const hy = this.y - H * ICON_TOP_Y - H * 0.02;
    const r = H * 0.24;
    this.dizzyStars.forEach((el, i) => {
      if (size !== this.dizzyStarSize) { el.style.width = size + 'px'; el.style.height = size + 'px'; }
      const a = this.dizzyT * 0.008 + i * (Math.PI * 2 / 3);
      const depth = Math.sin(a);
      el.style.opacity = depth < 0 ? '0.6' : '1';
      el.style.transform = 'translate(' + (hx + Math.cos(a) * r).toFixed(1) + 'px,' + (hy + depth * r * 0.35).toFixed(1) +
        'px) translate(-50%,-50%) scale(' + (0.85 + depth * 0.2).toFixed(2) + ')';
    });
    this.dizzyStarSize = size;
  }

  // -- per-frame physics --
  update(delta) {
    if (this.destroyed) return;

    this.clockMs += delta * 16.667;
    if (this.freezeImmuneT > 0) this.freezeImmuneT = Math.max(0, this.freezeImmuneT - delta * 16.667);
    if (this.frozen) {
      this.frozenT += delta * 16.667;
      this.flakeT -= delta * 16.667;
      if (this.flakeT <= 0) { this.flakeT = FREEZE_FLAKE_GAP_MS; this.spawnFlake(); }
      this.nameTagTime = Math.max(this.nameTagTime, 200);
      if (this.frozenT >= FREEZE_MS) this.thaw();
    }
    if (this.emotion === 'dizzy') {
      this.dizzyT += delta * 16.667;
      if (this.dizzyT >= DIZZY_MS) this.endDizzy();
    }
    if (this.emotion === 'heart') this.stepHeart(delta);
    if (this.throwing) this.stepThrow(delta);
    // Dizzy / throwing pause walking, but never the zero-gravity / falling physics or a deer running off-screen.
    const dizzyPause = (this.emotion === 'dizzy' || this.frozen || !!this.throwing) &&
      this.state !== 'running_left' && this.state !== 'running_right';
    // Frame lock: idle frame 3 for the whole dizzy state and the throw wind-up.
    const winding = this.throwing && !this.throwing.fired;
    this.lockFrame = (dizzyPause && (this.emotion === 'dizzy' || this.frozen || winding)) ? IDLE_LOCK_FRAME : null;
    if (this.emotion === 'dizzy' || this.throwing) this.nameTagTime = Math.max(this.nameTagTime, 200); // keep the highlighted tag visible

    if (this.state === 'zero_gravity') this.stepFloating(delta);
    else if (this.state === 'falling') this.stepFalling(delta);
    else if (dizzyPause) { this.vx = 0; this.setAnimation('idle'); this.rotation = 0; }
    else this.stepWalking(delta);

    if (this.isJumping) {
      this.vyJump += GRAVITY * delta;
      this.y += this.vyJump * delta;
      if (this.y >= this.baseY) {
        this.y = this.baseY;
        this.isJumping = false;
        this.vyJump = 0;
        this.setAnimation(this.state === 'idle' ? 'idle' : 'walk');
      }
    }

    if (this.vx !== 0 && this.state !== 'idle') this.facing = Math.sign(this.vx);

    this.frameAcc += ANIM_SPEED * delta;
    if (this.frameAcc > 100000) this.frameAcc = 0;

    if (this.sizeMul !== this.sizeTarget) { // smooth Giant Mode grow / shrink, never beyond the target
      this.sizeMul += (this.sizeTarget - this.sizeMul) * Math.min(1, 0.12 * delta);
      if (Math.abs(this.sizeTarget - this.sizeMul) < 0.003) this.sizeMul = this.sizeTarget;
      this.sizeMul = Math.min(this.sizeMul, BUFF_GIANT.scale);
    }

    if (this.isMythic) this.stepTrail(delta);
    this.updateNameTag(delta);
    this.syncBubble();
    this.render();
  }

  // Star trail: only while actually walking/running on the ground (walk sheet), never while idle,
  // floating or falling. Emission is throttled to one particle every ~100-140 ms.
  stepTrail(delta) {
    const walking = (this.state === 'moving' || this.state === 'running_left' || this.state === 'running_right') &&
      this.vx !== 0;
    if (!walking) { this.trailTimer = 0; return; }
    this.trailTimer -= delta * 16.667;
    if (this.trailTimer > 0) return;
    this.trailTimer = 100 + Math.random() * 40;

    const size = this.currentScale();
    const behind = this.frameW * size * 0.3; // rear of the body, opposite to the facing direction
    const x = this.x - this.facing * behind + (Math.random() - 0.5) * 10;
    const y = this.y - this.frameH * size * 0.3 + (Math.random() - 0.5) * 14;
    this.world.effects.star(x, y, this.facing);
  }

  stepWalking(delta) {
    if (this.state === 'moving') {
      const dx = this.targetX - this.x;
      if (Math.abs(dx) < 5) {
        this.x = this.targetX;
        this.startIdle();
      } else {
        this.vx = Math.sign(dx) * this.walkSpeed * this.speedMul;
        this.x += this.vx * delta;
        this.setAnimation('walk');
      }
    } else if (this.state === 'following') {
      this.stepFollowing(delta);
    } else if (this.state === 'chasing') {
      this.stepChasing(delta);
    } else if (this.state === 'snack_pause') {
      this.vx = 0;
      this.setAnimation('idle');
    } else if (this.state === 'zoomies') {
      const dx = this.zoomTargetX - this.x;
      if (Math.abs(dx) < ZOOMIES_SPEED) this.pickZoomTarget();
      else {
        this.vx = Math.sign(dx) * ZOOMIES_SPEED;
        this.x += this.vx * delta;
      }
      this.setAnimation('walk');
    } else if (this.state === 'running_left' || this.state === 'running_right') {
      this.vx = this.state === 'running_left' ? -5 : 5;
      this.x += this.vx * delta;
      this.setAnimation('walk');
      if (this.x < -300 || this.x > STAGE_W + 300) {
        this.state = 'moving';
        this.targetX = this.randomTargetX();
      }
    }
    this.rotation = 0;
  }

  // Run toward the chosen snack at the shared fair speed (Sugar Rush may boost it); the first deer
  // within reach of a LANDED snack eats it. A vanished target (faded / eaten) means: pick the next one.
  stepChasing(delta) {
    const snack = this.chaseTarget;
    if (this.leaving || !snack || snack.gone) {
      const next = this.leaving ? null : this.world.snacks.nearest(this.x);
      if (next) this.chaseTarget = next;
      else { this.chaseTarget = null; this.startIdle(); }
      return;
    }
    const dx = snack.x - this.x;
    if (Math.abs(dx) <= SNACK_EAT_RADIUS) {
      this.vx = 0;
      if (snack.landed) this.world.snacks.eat(snack, this);
      else this.setAnimation('idle'); // waits under a snack that is still falling
    } else {
      this.vx = Math.sign(dx) * SNACK_CHASE_SPEED * this.speedMul;
      this.x += this.vx * delta;
      this.setAnimation('walk');
    }
  }

  stepFloating(delta) {
    if (this.liftProgress < 1) {
      this.liftProgress += 0.02 * delta;
      this.y -= 2 * delta; // lift off the ground first
    }
    this.x += this.driftVx * delta;
    this.y += this.driftVy * delta;
    this.rotation += this.rotSpeed * delta;

    const pad = 50;
    if (this.x < pad) { this.x = pad; this.driftVx = Math.abs(this.driftVx); }
    else if (this.x > STAGE_W - pad) { this.x = STAGE_W - pad; this.driftVx = -Math.abs(this.driftVx); }
    if (this.y < pad) { this.y = pad; this.driftVy = Math.abs(this.driftVy); }
    else if (this.y > STAGE_H - pad) { this.y = STAGE_H - pad; this.driftVy = -Math.abs(this.driftVy); }

    this.setAnimation('idle');
    this.vx = 0;
  }

  stepFalling(delta) {
    this.driftVy += GRAVITY * delta;
    this.x += this.driftVx * delta;
    this.y += this.driftVy * delta;
    this.rotation *= 0.9;
    this.setAnimation('idle');

    if (this.y >= this.baseY) {
      this.y = this.baseY;
      this.rotation = 0;
      this.driftVy = 0;
      this.driftVx = 0;
      if (this.pendingRun) {
        const dir = this.pendingRun;
        this.pendingRun = null;
        this.state = dir === 'left' ? 'running_left' : 'running_right';
      } else {
        this.state = 'moving'; // resume walking (was an invalid state name before)
        this.targetX = this.randomTargetX();
      }
    }
  }

  // -- rendering --
  render() {
    const frames = this.sheet ? this.sheet.frames : 1;
    let f = 0;
    if (this.sheet) {
      const locked = this.lockFrame !== null && this.anim === 'idle';
      f = locked ? Math.min(this.lockFrame, frames - 1) : Math.floor(this.frameAcc) % frames;
      if (f !== this.lastFrame) {
        this.lastFrame = f;
        this.spriteEl.style.backgroundPosition = (-f * this.frameW) + 'px 0';
      }
    }
    // Layer canvases: redraw only when the body frame, animation, emotion or outfit changed.
    const now = performance.now();
    const layerKey = layerStateKey(this, f, now);
    if (layerKey !== this.layerKey) {
      this.layerKey = layerKey;
      drawLayers(this, f, now);
    }
    const s = this.currentScale();
    this.positionStatusIcon();
    this.positionDizzyStars();
    this.positionHeld();
    const shakeX = this.emotion === 'dizzy' && this.dizzyT < this.shakeMs
      ? Math.sin(this.dizzyT * 0.09) * this.shakeAmp * (1 - this.dizzyT / this.shakeMs) : 0;
    // Heart emote: happy squash plus a small bounce.
    const happy = this.emotion === 'heart';
    const sq = this.pose.sq * (happy ? HEART_SQUASH_Y : 1);
    const hop = this.pose.hop + (happy ? Math.abs(Math.sin(this.heartT * 0.008)) * 3 : 0);
    this.el.style.transform =
      'translate3d(' + (this.x + shakeX - this.frameW / 2).toFixed(1) + 'px,' + (this.y - hop - this.frameH).toFixed(1) + 'px,0)' +
      ' rotate(' + (this.rotation + this.pose.lean).toFixed(3) + 'rad) scale(' + (this.facing * s) + ',' + (s * sq).toFixed(3) + ')';
    this.el.style.zIndex = String(Math.round(this.y));

    if (this.nameTagAlpha > 0) {
      this.tagEl.style.visibility = 'visible';
      this.tagEl.classList.add('visible');
      this.tagEl.style.opacity = this.nameTagAlpha.toFixed(2);
      this.tagEl.style.transform =
        'translate(' + this.x.toFixed(1) + 'px,' + (this.y + 10).toFixed(1) + 'px) translate(-50%,-50%)';
    } else {
      this.tagEl.style.visibility = 'hidden';
      this.tagEl.classList.remove('visible');
    }
  }

  // -- name tag --
  showNametag() {
    this.nameTagAlpha = 1;
    this.nameTagTime = this.cfg.nameTagMs;
  }

  updateNameTag(delta) {
    if (this.nameTagAlpha <= 0) return;
    if (this.nameTagTime > 0) {
      this.nameTagTime -= delta * 16.66;
    } else {
      this.nameTagAlpha = Math.max(0, this.nameTagAlpha - 0.02 * delta);
    }
  }

  // -- speech bubble: one bubble, one timer pair, wish is the "resting" message --
  syncBubble() {
    if (this.bubble && !this.bubble.destroyed) this.bubble.setPosition(this.x, this.y);
  }

  clearBubbleTimers() {
    this.wishTimer = this.cancel(this.wishTimer);
    this.tempTimer = this.cancel(this.tempTimer);
  }

  showBubble(text, type, html) {
    if (this.bubble) this.bubble.destroy();
    this.bubble = new ChatBubble(this.world.layers.bubbles, this.assets, text, type, html);
    this.syncBubble();
    this.bubble.show();
  }

  fadeBubble() {
    this.bubbleShowsWish = false;
    this.clearBubbleTimers();
    if (this.bubble) this.bubble.hide();
  }

  presentWish() {
    this.clearBubbleTimers();
    this.showBubble(this.wish, this.bubbleType, this.wishHtml);
    this.bubbleShowsWish = true;
    this.wishTimer = this.later(this.cfg.wishMs, () => {
      this.wishTimer = null;
      this.fadeBubble();
    });
  }

  addWish(text, type = 'default', html = null) {
    this.wish = text || null;
    this.wishHtml = this.wish ? (html || null) : null;
    this.bubbleType = type || 'default';
    if (this.wish) this.presentWish(); else this.fadeBubble();
  }

  restoreWish() {
    if (this.wish) this.presentWish(); else this.fadeBubble();
  }

  sayTemporary(text, type = 'cloud', duration = this.cfg.tempMs) {
    this.clearBubbleTimers(); // a temporary message replaces whatever timer was running
    this.showBubble(text, type);
    this.bubbleShowsWish = false;
    this.tempTimer = this.later(duration, () => {
      this.tempTimer = null;
      this.restoreWish(); // brings the saved wish back, or fades out when there is none
    });
  }

  // Emote data arrived after the wish was shown: swap the content without touching any timer.
  upgradeWishHtml(html) {
    this.wishHtml = html || null;
    if (this.bubbleShowsWish && this.bubble) this.bubble.setContent(this.wish, this.wishHtml);
  }

  deleteWish() {
    this.wish = null;
    this.wishHtml = null;
    this.bubbleType = 'default';
    this.fadeBubble();
  }

  // -- leaving the stage because the viewer went inactive --
  leave(direction) {
    if (this.leaving) return;
    this.leaving = true;
    this.unlinkFollow();
    this.clearSnackBehavior();
    this.leaveTimer = this.later(2500, () => {
      this.exiting = true;
      this.runAway(direction);
      this.leaveTimer = this.later(EXIT_ANIM_MS, () => this.world.remove(this.key, this));
    });
  }

  cancelLeaving() {
    if (!this.leaving || this.exiting) return;
    this.leaveTimer = this.cancel(this.leaveTimer);
    this.leaving = false;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.timers.forEach((id) => clearTimeout(id));
    this.timers.clear();
    this.chaseTarget = null;
    this.buffTimers = {};
    this.removeStatusIcon();
    this.removeDizzyStars();
    this.unlinkFollow();
    if (this.throwing) { // never lose a queued ball: launch it from the screen edge instead
      const th = this.throwing;
      this.removeHeld();
      this.throwing = null;
      if (!th.fired) th.fire();
    }
    if (this.bubble) this.bubble.destroy();
    if (this.el.parentNode) this.el.parentNode.removeChild(this.el);
    if (this.tagEl.parentNode) this.tagEl.parentNode.removeChild(this.tagEl);
  }
}
