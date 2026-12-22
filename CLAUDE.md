# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm start        # run the server (node server.js)
npm run dev      # run with nodemon (auto-restart on change)
npm test         # run the Jest suite (needs --experimental-vm-modules; already in the script)

# run a single test file / test name
node --experimental-vm-modules node_modules/jest/bin/jest.js tests/GachaManager.test.js
node --experimental-vm-modules node_modules/jest/bin/jest.js -t "Mythic rate"
```

The server port comes from `.env` (`PORT`, currently 8080), defaulting to 3000. Twitch webhooks require a public URL (ngrok) set in `.env` as `CALLBACK_URL`.

## Architecture

This is a real-time browser-source overlay for a VTuber Twitch stream (used in OBS). Viewers redeem Twitch channel-point rewards or type chat commands; a Node server turns those into game events; a PixiJS front end animates reindeer sprites on a transparent canvas. There is no build step and no framework — plain ES modules on both sides (`"type": "module"`).

### The event pipeline (the core thing to understand)

```
Twitch reward redeem ──► POST /eventsub/callback ──► RewardHandler.handle()
Twitch chat (!reindeer) ──► tmi.js listener in server.js ──► RewardHandler / DataManager
PresenceManager 20s poll ──► Twitch chatters API ──► spawn/dismiss events
                                        │
                                        ▼
                        io.emit('game_event' | 'command')  (Socket.io)
                                        │
                                        ▼
              public/script.js switch(event.type) ──► Reindeer sprite methods
```

- **`server.js`** — wires everything together and owns the two inbound entry points: the `/eventsub/callback` webhook and the tmi.js chat listener. It is the only place that constructs the backend services (order matters: `TwitchService` → `GachaManager` → `PresenceManager` → `RewardHandler`).
- **`RewardHandler`** — maps reward titles to actions via `this.commands`. Matching is **substring, case-insensitive** (`title.includes(key)`), so a Twitch reward named "🦌 Spawn Reindeer!" matches the key `'spawn reindeer'`. To add a reward, add an entry to `this.commands`; no other file needs to change.
- **`GachaManager`** — pity-based gacha. `roll()` mutates and persists per-user pity counters. Rates and pity thresholds live in `this.CONFIG`. Note the code comments say "0.1%"/"1%" but the actual `BASE_RATE` and the test expectations (Mythic 2.5–3.5%) are the source of truth — trust the numbers, not the comments.
- **`PresenceManager`** — polls the Twitch chatters API every 20s and shows/hides reindeer based on who is actually in chat. Has a 2-minute **immunity** grace period (`immunityMap`) so a viewer briefly missing from the API isn't instantly removed. `markActivity()` is called on every redeem for "instant online" spawning without waiting for the poll.
- **`TwitchService`** — Twitch Helix + 7TV API calls, emote caching (`emoteMap`), and `verifySignature()` for webhook HMAC validation. `parseCachedEmotes()` rewrites chat text into `<img>` tags. (Note: `getOnlineViewers` is defined twice in this file — the second definition wins.)
- **`DataManager`** — singleton, exported as an instance (`export const dataManager`). All persistence is synchronous JSON file reads/writes under `data/` (no database). `ensureDataFiles()` is also defined twice; the second one (with `checkAndInit`) is the effective one. Because writes are sync and full-file, concurrent redeems are serialized safely — this is what `tests/Integration.test.js` verifies.

### Shared module boundary (important)

`public/modules/WishAnalyzer.js` is imported by **both** the front end (`script.js` via bubble logic) and the back end (`RewardHandler.js` imports it via a relative path up into `public/`). It is keyword-based Thai/English sentiment routing that picks a chat-bubble style (`chaos` / `money` / `love` / `default`). Keep it framework-free and side-effect-free so both runtimes can import it.

### Data files (`data/`, gitignored)

- `gameState.json` — current reindeer per user (owner, wish, rarity, image, bubbleType). Keys are the display name; lookups elsewhere lowercase them.
- `collection.json` — set of rarities each user has ever unlocked (keyed lowercase). Drives the "beat your best" upgrade logic in `handleSpawn` and ownership checks in `handleChange`.
- `gachaHistory.json` — per-user pity counters and roll totals.
- `reindeers.json` — append-only event log.
- `emoteCache.json` — cached emote map.

### Front end (`public/`)

`script.js` (`ReindeerApp`) owns the PixiJS app, the Socket.io client, and a `reindeerMap` keyed by **lowercased** owner name — always lowercase the owner before `.get()`/`.set()`. It reacts to two socket channels: `game_event` (per-reindeer: SPAWN, wish, DUPLICATE, SWITCH_DEER, FIND_DEER, DELETE_WISH, USER_OFFLINE, UPDATE_SKIN) and `command` (all-reindeer: JUMP_ALL, RUN_LEFT/RIGHT, ZERO_GRAVITY). `Reindeer.js` is the sprite/state-machine (states in `Constants.js`); `AssetManager.js` loads textures; `ChatBubble.js` renders wish bubbles. All tunable numbers (physics, timings, scales, bubble styles, texture paths) live in `Constants.js`.

## Conventions

- Code comments and log messages are largely in **Thai**. Match the surrounding style; don't translate existing comments.
- Owner names: stored with original casing in `gameState`, but **always compared/keyed lowercase**. Follow this when adding lookups.
- No transpilation — write standard ES module syntax that runs directly in Node 18+ and modern browsers.

## Secrets

`.env` (gitignored) holds live Twitch client secrets and access tokens. Do not print, commit, or paste these values. `data/` is also gitignored.
