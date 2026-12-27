// Generates docs/data.json and copies required display assets into docs/assets/
// directly from streamelements/src/config.js so the static docs site stays in sync with the bot.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GACHA,
  RARITIES,
  RARITY_SCALE,
  SNACK_TIERS,
  WARDROBE_ITEMS,
  WARDROBE_ITEM_IDS,
  WARDROBE_ROLLS,
  WARDROBE_SLOTS
} from '../streamelements/src/config.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcAssetsDir = path.join(rootDir, 'streamelements', 'assets');
const docsDir = path.join(rootDir, 'docs');
const docsAssetsDir = path.join(docsDir, 'assets');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyAsset(relPath) {
  if (!relPath) return null;
  const from = path.join(srcAssetsDir, relPath);
  const to = path.join(docsAssetsDir, relPath);
  if (!fs.existsSync(from)) return null;
  ensureDir(path.dirname(to));
  fs.copyFileSync(from, to);
  return 'assets/' + relPath.replace(/\\/g, '/');
}

// 1. Build Reindeers catalog (Common -> Mythic) from GACHA + RARITIES + RARITY_SCALE.
const weightMap = Object.fromEntries(GACHA.WEIGHTS);
const mythicPct = +(GACHA.FIVE_STAR.BASE_RATE * 100).toFixed(2);
const nonMythicFactor = 1 - GACHA.FIVE_STAR.BASE_RATE;
const weightSum = GACHA.WEIGHTS.reduce((sum, [, w]) => sum + w, 0);

const RARITY_NOTES = {
  Common: 'A cozy classic reindeer — your first friend on the winter stage.',
  Uncommon: 'A lively seasonal variant with a fresh festive coat.',
  Rare: 'Larger sprite scale (2.2x) with a distinctive winter look.',
  Epic: 'Guaranteed at least once every 30 rolls (4-star hard pity) with special Epic SFX.',
  Mythic: 'Top-tier 5-star reindeer with aura, star trail, and Mythic SFX. Soft pity starts at roll 65 (+6%/roll); guaranteed at roll 80.'
};

const reindeers = RARITIES.map((rarity) => {
  const key = rarity.toLowerCase();
  const baseRatePct = rarity === 'Mythic'
    ? mythicPct
    : +((weightMap[rarity] / weightSum) * nonMythicFactor * 100).toFixed(2);

  let pity = 'Standard pool';
  if (rarity === 'Epic') pity = `4-star hard pity at ${GACHA.FOUR_STAR.HARD_PITY} rolls`;
  if (rarity === 'Mythic') {
    pity = `Soft pity at ${GACHA.FIVE_STAR.SOFT_PITY} (+${Math.round(GACHA.FIVE_STAR.INCREMENT * 100)}%/roll), hard pity at ${GACHA.FIVE_STAR.HARD_PITY}`;
  }

  return {
    id: key,
    rarity,
    dropRate: `${baseRatePct}%`,
    dropRateNum: baseRatePct,
    scale: `${RARITY_SCALE[rarity].toFixed(1)}x`,
    pity,
    description: RARITY_NOTES[rarity] || '',
    frames: 6,
    idleSprite: copyAsset(`sprites/${key}_idle.png`),
    walkSprite: copyAsset(`sprites/${key}_walk.png`),
    switchCmd: `!reindeer change ${key}`
  };
});

// 2. Build Wardrobe catalog grouped by slot, with per-slot 1-based numbering matching game.js.
const slotCounters = Object.fromEntries(WARDROBE_SLOTS.map((s) => [s, 0]));
const wardrobeItems = WARDROBE_ITEM_IDS.map((id) => {
  const item = WARDROBE_ITEMS[id];
  slotCounters[item.slot] = (slotCounters[item.slot] || 0) + 1;
  const slotNum = slotCounters[item.slot];
  const chatName = id.replace(/_/g, ' ');
  const src = copyAsset(item.src);
  const frontSrc = copyAsset(item.frontSrc);
  const backSrc = copyAsset(item.backSrc);

  return {
    id,
    slot: item.slot,
    slotNum,
    rarity: item.rarity,
    name: item.name,
    chatName,
    src,
    frontSrc,
    backSrc,
    equipCmd: `!reindeer equip ${item.slot} ${slotNum}`,
    equipByNameCmd: `!reindeer equip ${chatName}`
  };
});

const wardrobeSlots = WARDROBE_SLOTS.map((slot) => ({
  id: slot,
  label: slot.charAt(0).toUpperCase() + slot.slice(1),
  count: slotCounters[slot] || 0
}));

// 3. Copy decorative icons used in the header/hero.
const icons = {
  reindeer: copyAsset('toast/icon_reindeer.webp'),
  wardrobe: copyAsset('toast/icon_wardrobe.webp')
};

// 4. Commands catalog reflecting streamelements/src/game.js & main.js.
const commands = {
  general: [
    {
      name: '!reindeer help',
      usage: '!reindeer help',
      copy: '!reindeer help',
      description: 'Posts a quick link to this guide in Twitch chat. Works for any viewer, even before spawning a reindeer.',
      badge: 'Chat Bot'
    },
    {
      name: '!reindeer stats',
      usage: '!reindeer stats',
      copy: '!reindeer stats',
      description: 'Replies in chat with your total gacha rolls, collected reindeer rarities (X/5), and rolls left until guaranteed 5-star Mythic pity.',
      badge: 'Chat Bot'
    },
    {
      name: '!reindeer change <rarity>',
      usage: '!reindeer change mythic',
      copy: '!reindeer change ',
      description: 'Switch your active on-screen reindeer to any rarity you have already unlocked (common, uncommon, rare, epic, or mythic).',
      badge: 'On Screen'
    },
    {
      name: '!reindeer deletewish',
      usage: '!reindeer deletewish',
      copy: '!reindeer deletewish',
      description: 'Clears your reindeer\'s current wish speech bubble.',
      badge: 'On Screen'
    },
    {
      name: '!reindeer hit [user]',
      usage: '!reindeer hit @username',
      copy: '!reindeer hit',
      description: 'Throws a snowball at a specific viewer\'s reindeer (or a random reindeer if no name is given). Includes dodge, critical hit, and freeze mechanics!',
      badge: 'Fun'
    },
    {
      name: '!reindeer follow [user]',
      usage: '!reindeer follow @username',
      copy: '!reindeer follow',
      description: 'Your reindeer joins a follow train behind a chosen viewer, the tail of an existing train, or a random reindeer.',
      badge: 'Fun'
    },
    {
      name: '!reindeer left | right | jump | zero',
      usage: '!reindeer jump',
      copy: '!reindeer jump',
      description: 'Triggers a stage-wide herd action: run off-screen left/right, jump all together, or activate zero gravity! Shares a global cooldown.',
      badge: 'Herd Action'
    }
  ],
  wardrobe: [
    {
      name: '!reindeer wardrobe',
      usage: '!reindeer wardrobe',
      copy: '!reindeer wardrobe',
      description: 'Replies in chat with a compact count of your unlocked accessories per slot.',
      badge: 'Chat Bot'
    },
    {
      name: '!reindeer wardrobe <slot>',
      usage: '!reindeer wardrobe head',
      copy: '!reindeer wardrobe head',
      description: 'Lists your unlocked items in a specific slot (head, face, neck, or back) with per-slot numbers and ★ on your equipped item.',
      badge: 'Chat Bot'
    },
    {
      name: '!reindeer equip <slot> <#>',
      usage: '!reindeer equip head 1',
      copy: '!reindeer equip head 1',
      description: 'Equips an unlocked accessory using its slot and per-slot shortcut number (from !reindeer wardrobe <slot> or the Wardrobe tab here).',
      badge: 'Wardrobe'
    },
    {
      name: '!reindeer equip <name>',
      usage: '!reindeer equip party hat',
      copy: '!reindeer equip ',
      description: 'Equips an unlocked accessory by name (spaces or underscores both work, e.g. "party hat" or "party_hat").',
      badge: 'Wardrobe'
    },
    {
      name: '!reindeer unequip <slot|all>',
      usage: '!reindeer unequip all',
      copy: '!reindeer unequip all',
      description: 'Removes the accessory from a specific slot (head, face, neck, back) or clears your entire outfit with "all".',
      badge: 'Wardrobe'
    }
  ]
};

const data = {
  generatedAt: new Date().toISOString(),
  gacha: {
    fourStarHardPity: GACHA.FOUR_STAR.HARD_PITY,
    fiveStarSoftPity: GACHA.FIVE_STAR.SOFT_PITY,
    fiveStarHardPity: GACHA.FIVE_STAR.HARD_PITY,
    fiveStarBaseRatePct: mythicPct,
    fiveStarSoftIncrementPct: Math.round(GACHA.FIVE_STAR.INCREMENT * 100)
  },
  wardrobeRolls: WARDROBE_ROLLS,
  snacks: SNACK_TIERS.map((t) => ({
    id: t.id,
    weight: t.weight,
    glyphs: t.snacks.map((s) => s.glyph)
  })),
  icons,
  reindeers,
  wardrobeSlots,
  wardrobeItems,
  commands
};

ensureDir(docsDir);
fs.writeFileSync(path.join(docsDir, 'data.json'), JSON.stringify(data, null, 2) + '\n', 'utf8');

console.log(
  `[build-docs] Generated docs/data.json (${reindeers.length} reindeers, ${wardrobeItems.length} wardrobe items, ` +
  `${commands.general.length + commands.wardrobe.length} commands) and synced assets to docs/assets/.`
);
