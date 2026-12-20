import { CONFIG } from './Constants.js';
import { Sfx } from './Sfx.js';

const CFG = CONFIG.SNOWBALL;

const PALETTE = {
    w: '#ffffff', i: '#cfe8ff', d: '#8fb9e6',   // snowball: white / icy blue / outline
    y: '#ffe14a', o: '#ffffff'                  // star
};

const SNOWBALL_MAP = [
    '..dddd..',
    '.dwwwwd.',
    'dwwwwwid',
    'dwwwwiid',
    'dwwwiiid',
    'dwiiiiid',
    '.diiiid.',
    '..dddd..'
];
const STAR_MAP = [
    '..y..',
    '.yyy.',
    'yyoyy',
    '.yyy.',
    '.y.y.'
];

function textureFromMap(map) {
    const c = document.createElement('canvas');
    c.width = map[0].length;
    c.height = map.length;
    const g = c.getContext('2d');
    map.forEach((row, y) => [...row].forEach((ch, x) => {
        if (PALETTE[ch]) { g.fillStyle = PALETTE[ch]; g.fillRect(x, y, 1, 1); }
    }));
    return PIXI.Texture.from(c, { scaleMode: PIXI.SCALE_MODES.NEAREST });
}

/**
 * SnowballSystem - owns the throw queue, projectiles, impact particles,
 * dizzy stars and synthesized SFX for `!reindeer hit <target>`.
 *
 * Layers (provided by the app):
 *   fxLayer    - snowballs + snow particles (above reindeer, below name tags)
 *   emotesLayer - dizzy stars ("fx_emotes", top-most)
 */
export class SnowballSystem {
    constructor({ reindeerMap, fxLayer, emotesLayer }) {
        this.reindeerMap = reindeerMap;
        this.fxLayer = fxLayer;
        this.emotesLayer = emotesLayer;
        this.sfx = new Sfx();

        this.snowTex = textureFromMap(SNOWBALL_MAP);
        this.starTex = textureFromMap(STAR_MAP);

        this.queue = [];                 // FIFO of { sender, target }
        this.pendingSenders = new Set(); // anti-spam: 1 pending throw per sender
        this.lastThrow = -Infinity;      // performance.now() of the last queued throw

        this.projectiles = [];
        this.particles = [];
        this.dizzyFx = new Map();        // reindeer -> { container, stars }

        // Cheap scheduler: the queue itself enforces the 5s spacing.
        this.timer = setInterval(() => this.processQueue(), 250);
    }

    // ---------- Queue ----------

    /** Resolve a raw chat target ("@Name") to an active reindeer, or null. */
    resolveTarget(raw) {
        if (typeof raw !== 'string') return null;
        const key = raw.trim().replace(/^@+/, '').toLowerCase();
        if (!key) return null;
        const r = this.reindeerMap.get(key);
        return r && !r.destroyed ? r : null;
    }

    /** Called for each `!reindeer hit` chat command. Returns true if queued. */
    enqueue(sender, rawTarget) {
        const senderKey = String(sender || '').toLowerCase();
        if (!senderKey) return false;
        if (!this.resolveTarget(rawTarget)) return false;       // silently ignore
        if (this.pendingSenders.has(senderKey)) return false;   // anti-spam

        this.pendingSenders.add(senderKey);
        this.queue.push({ senderKey, targetKey: rawTarget.trim().replace(/^@+/, '').toLowerCase() });
        this.processQueue();
        return true;
    }

    processQueue() {
        const now = performance.now();
        if (now - this.lastThrow < CFG.THROW_INTERVAL) return;

        while (this.queue.length) {
            const job = this.queue.shift();
            this.pendingSenders.delete(job.senderKey);
            const target = this.resolveTarget(job.targetKey);
            if (!target) continue; // target left while waiting: skip, don't burn the slot

            this.lastThrow = now;
            this.throwAt(target, this.reindeerMap.get(job.senderKey) || null);
            return;
        }
    }

    /** Debug: immediate throw at a random active reindeer, bypassing the queue. */
    testHit() {
        const alive = [...this.reindeerMap.values()].filter(r => !r.destroyed);
        if (!alive.length) return false;
        this.throwAt(alive[Math.floor(Math.random() * alive.length)], null);
        return true;
    }

    // ---------- Projectile ----------

    static hitPoint(r) {
        return { x: r.x, y: r.y - Math.abs(r.height) * 0.65 };
    }

    throwAt(target, senderDeer) {
        const self = senderDeer === target;
        let origin;
        if (senderDeer && !senderDeer.destroyed) {
            origin = SnowballSystem.hitPoint(senderDeer);
        } else {
            const left = Math.random() < 0.5;
            origin = { x: left ? -20 : CONFIG.SCREEN_WIDTH + 20, y: CONFIG.GROUND_Y - 80 };
        }

        const sprite = new PIXI.Sprite(this.snowTex);
        sprite.anchor.set(0.5);
        sprite.scale.set(CFG.SCALE);
        this.fxLayer.addChild(sprite);

        this.projectiles.push({
            sprite, target, origin,
            last: SnowballSystem.hitPoint(target),
            t: 0,
            duration: CFG.FLIGHT_MIN + Math.random() * (CFG.FLIGHT_MAX - CFG.FLIGHT_MIN),
            arc: self ? CFG.SELF_ARC_HEIGHT : CFG.ARC_HEIGHT
        });
        this.sfx.whoosh();
    }

    impact(x, y, target) {
        this.sfx.thud();
        const n = CFG.PARTICLE_MIN + Math.floor(Math.random() * (CFG.PARTICLE_MAX - CFG.PARTICLE_MIN + 1));
        this.spawnParticles(x, y, n, 1);
        if (target && !target.destroyed) {
            target.hit(CFG.DIZZY_DURATION, CFG.SHAKE_DURATION, CFG.SHAKE_AMPLITUDE);
            this.attachDizzy(target);
            this.spawnParticles(x, y - 10, 4, 0.4); // brief lingering specks
        }
    }

    spawnParticles(x, y, count, speed) {
        for (let i = 0; i < count; i++) {
            if (this.particles.length >= CFG.MAX_PARTICLES) return;
            const s = new PIXI.Sprite(PIXI.Texture.WHITE);
            const size = 4 + Math.floor(Math.random() * 2) * 2;
            s.width = s.height = size;
            s.anchor.set(0.5);
            s.tint = Math.random() < 0.35 ? 0xcfe8ff : 0xffffff;
            s.position.set(x, y);
            this.fxLayer.addChild(s);

            const ang = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.6; // mostly upward fan
            const v = (2 + Math.random() * 4) * speed;
            this.particles.push({
                s, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v,
                life: 0, max: 450 + Math.random() * 350
            });
        }
    }

    // ---------- Dizzy stars (fx_emotes layer) ----------

    attachDizzy(r) {
        if (this.dizzyFx.has(r)) return; // already showing; Reindeer.hit() refreshed the timer
        const container = new PIXI.Container();
        const stars = [0, 1, 2].map(i => {
            const s = new PIXI.Sprite(this.starTex);
            s.anchor.set(0.5);
            s.scale.set(2);
            container.addChild(s);
            return s;
        });
        this.emotesLayer.addChild(container);
        this.dizzyFx.set(r, { container, stars, phase: Math.random() * Math.PI * 2 });
    }

    // ---------- Per-frame ----------

    update(dtMs) {
        // projectiles
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
            const p = this.projectiles[i];
            p.t += dtMs;
            if (p.target && !p.target.destroyed) p.last = SnowballSystem.hitPoint(p.target); // live tracking
            const u = Math.min(1, p.t / p.duration);
            const x = p.origin.x + (p.last.x - p.origin.x) * u;
            const y = p.origin.y + (p.last.y - p.origin.y) * u - 4 * p.arc * u * (1 - u);
            p.sprite.position.set(x, y);
            p.sprite.rotation += 0.015 * dtMs;
            if (u >= 1) {
                this.impact(p.last.x, p.last.y, p.target);
                p.sprite.destroy();
                this.projectiles.splice(i, 1);
            }
        }

        // particles
        const g = CFG.PARTICLE_GRAVITY * (dtMs / 16.667);
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.life += dtMs;
            if (p.life >= p.max) {
                p.s.destroy();
                this.particles.splice(i, 1);
                continue;
            }
            p.vy += g;
            p.s.x += p.vx * (dtMs / 16.667);
            p.s.y += p.vy * (dtMs / 16.667);
            p.s.alpha = 1 - p.life / p.max;
        }

        // dizzy stars orbiting above the head
        for (const [r, fx] of this.dizzyFx) {
            if (r.destroyed || r.emotion !== 'dizzy') {
                fx.container.destroy({ children: true });
                this.dizzyFx.delete(r);
                continue;
            }
            fx.phase += dtMs * 0.008;
            const cx = r.x, cy = r.y - Math.abs(r.height) - 6;
            fx.stars.forEach((s, i) => {
                const a = fx.phase + (i * Math.PI * 2) / fx.stars.length;
                s.position.set(cx + Math.cos(a) * 26, cy + Math.sin(a) * 8);
                s.alpha = 0.6 + 0.4 * Math.sin(a + 1.5); // depth cue + twinkle
            });
        }
    }
}
