// Generates docs/data.json and copies required display assets into docs/assets/
// directly from streamelements/src/config.js so the static docs site stays in sync with the bot.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GACHA,
  OFFSET_MAP,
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

const SLOT_SHORT = { head: 'h', face: 'f', neck: 'n', back: 'b' };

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
  Common: {
    en: 'A cozy classic reindeer, your first friend on the winter stage.',
    th: 'กวางเรนเดียร์คลาสสิกสุดอบอุ่น เพื่อนตัวแรกของคุณบนหน้าจอสตรีม'
  },
  Uncommon: {
    en: 'A lively seasonal variant with a fresh festive coat.',
    th: 'กวางเรนเดียร์ลายพิเศษสีสันสดใส ประจำเทศกาลฤดูหนาว'
  },
  Rare: {
    en: 'Larger sprite scale (2.2x) with a distinctive winter look.',
    th: 'ตัวใหญ่ขึ้น (2.2x) พร้อมลวดลายหน้าหนาวสุดโดดเด่น'
  },
  Epic: {
    en: 'Guaranteed at least once every 30 rolls (4-star hard pity) with special Epic SFX.',
    th: 'การันตีอย่างน้อย 1 ตัวทุก 30 โรล (Pity 4 ดาว) พร้อมเสียงเอฟเฟกต์ Epic พิเศษ'
  },
  Mythic: {
    en: 'Top-tier 5-star reindeer with aura, star trail, and Mythic SFX. Soft pity starts at roll 65 (+6%/roll); guaranteed at roll 80.',
    th: 'กวาง 5 ดาวระดับสูงสุด มีออร่า ดาววิบวับ และเสียง Mythic พิเศษ (Soft pity เริ่มโรลที่ 65 +6%/โรล การันตีที่โรล 80)'
  }
};

const reindeers = RARITIES.map((rarity) => {
  const key = rarity.toLowerCase();
  const baseRatePct = rarity === 'Mythic'
    ? mythicPct
    : +((weightMap[rarity] / weightSum) * nonMythicFactor * 100).toFixed(2);

  let pity = { en: 'Standard pool', th: 'สุ่มตามเรทปกติ' };
  if (rarity === 'Epic') {
    pity = {
      en: `4-star hard pity at ${GACHA.FOUR_STAR.HARD_PITY} rolls`,
      th: `การันตี 4 ดาวทุก ${GACHA.FOUR_STAR.HARD_PITY} โรล`
    };
  }
  if (rarity === 'Mythic') {
    const inc = Math.round(GACHA.FIVE_STAR.INCREMENT * 100);
    pity = {
      en: `Soft pity at ${GACHA.FIVE_STAR.SOFT_PITY} (+${inc}%/roll), hard pity at ${GACHA.FIVE_STAR.HARD_PITY}`,
      th: `Soft pity ที่ ${GACHA.FIVE_STAR.SOFT_PITY} (+${inc}%/โรล) • การันตีที่ ${GACHA.FIVE_STAR.HARD_PITY} โรล`
    };
  }

  return {
    id: key,
    rarity,
    dropRate: `${baseRatePct}%`,
    dropRateNum: baseRatePct,
    scale: `${RARITY_SCALE[rarity].toFixed(1)}x`,
    pity,
    description: RARITY_NOTES[rarity] || { en: '', th: '' },
    frames: 6,
    idleSprite: copyAsset(`sprites/${key}_idle.png`),
    walkSprite: copyAsset(`sprites/${key}_walk.png`),
    switchCmd: `!reindeer change ${key}`,
    switchAliasCmd: `!rd c ${key}`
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
    slotAlias: SLOT_SHORT[item.slot] || item.slot,
    slotNum,
    rarity: item.rarity,
    name: item.name,
    chatName,
    src,
    frontSrc,
    backSrc,
    frames: item.frames || 1,
    fps: item.fps || 0,
    equipCmd: `!reindeer equip ${item.slot} ${slotNum}`,
    equipAliasCmd: `!rd eq ${SLOT_SHORT[item.slot] || item.slot} ${slotNum}`,
    equipByNameCmd: `!reindeer equip ${chatName}`
  };
});

const wardrobeSlots = WARDROBE_SLOTS.map((slot) => ({
  id: slot,
  alias: SLOT_SHORT[slot] || slot,
  label: {
    en: slot.charAt(0).toUpperCase() + slot.slice(1),
    th: { head: 'หัว (Head)', face: 'หน้า (Face)', neck: 'คอ (Neck)', back: 'หลัง (Back)' }[slot] || slot
  },
  count: slotCounters[slot] || 0
}));

// 3. Copy decorative icons used in the header.
const icons = {
  reindeer: copyAsset('toast/icon_reindeer.webp'),
  wardrobe: copyAsset('toast/icon_wardrobe.webp')
};

// 4. Commands catalog reflecting streamelements/src/game.js in exact display order.
const commands = {
  pinned: {
    name: '!reindeer help',
    alias: '!rd h',
    copy: '!reindeer help',
    description: {
      th: 'ส่งลิงก์คู่มือนี้ลงในแชท Twitch ใช้ได้ทุกคนแม้ยังไม่มีกวางบนหน้าจอ',
      en: 'Posts a quick link to this guide in Twitch chat. Works for any viewer, even without a reindeer on screen.'
    }
  },
  sections: [
    {
      id: 'stats',
      title: {
        th: 'เช็กข้อมูล & เปลี่ยนร่าง',
        en: 'Stats & Transform'
      },
      items: [
        {
          name: '!reindeer stats',
          alias: '!rd s',
          copy: '!reindeer stats',
          description: {
            th: 'เช็กจำนวนโรลกาชาทั้งหมด กวางที่สะสมได้ (X/5) และจำนวนโรลที่เหลือก่อนการันตี 5 ดาว',
            en: 'Shows your total gacha rolls, collected rarities (X/5), and rolls left until guaranteed 5-star Mythic pity.'
          }
        },
        {
          name: '!reindeer change <rarity>',
          alias: '!rd c <rarity>',
          copy: '!reindeer change ',
          description: {
            th: 'เปลี่ยนร่างกวางบนหน้าจอเป็นระดับความหายากที่คุณเคยสุ่มปลดล็อกไว้แล้ว',
            en: 'Switch your active reindeer to any rarity you have already unlocked.'
          },
          quickCopies: RARITIES.map((r) => ({
            label: r,
            copy: `!reindeer change ${r.toLowerCase()}`
          }))
        },
        {
          name: '!reindeer deletewish',
          alias: '!rd dw',
          copy: '!reindeer deletewish',
          description: {
            th: 'ลบข้อความคำอธิษฐาน (Speech Bubble) บนหัวกวางของคุณออก',
            en: 'Clears the current wish speech bubble above your reindeer.'
          }
        }
      ]
    },
    {
      id: 'play',
      title: {
        th: 'เล่นกับเพื่อน & ท่าทาง',
        en: 'Play & Actions'
      },
      items: [
        {
          name: '!reindeer hit [user]',
          alias: '!rd hit [user]',
          copy: '!reindeer hit',
          description: {
            th: 'ปาบอลหิมะใส่กวางของเพื่อน (หรือสุ่มปาถ้าไม่ใส่ชื่อ) มีระบบหลบ คริติคอล และแช่แข็ง!',
            en: 'Throws a snowball at a friend\'s reindeer (or a random one if omitted). Includes dodge, crit, and freeze!'
          }
        },
        {
          name: '!reindeer follow [user]',
          alias: '!rd f [user]',
          copy: '!reindeer follow',
          description: {
            th: 'ให้กวางของคุณเดินต่อแถวตามหลังเพื่อน หรือต่อท้ายขบวนรถไฟกวางที่มีอยู่',
            en: 'Your reindeer joins a follow train behind a chosen viewer, an existing train, or a random deer.'
          }
        },
        {
          name: '!reindeer left | right | jump | zero',
          alias: '!rd left | right | jump | zero',
          description: {
            th: 'สั่งฝูงกวางทั้งหน้าจอวิ่งไปซ้าย/ขวา กระโดดพร้อมกัน หรือเปิดโหมดไร้แรงโน้มถ่วง (ใช้คูลดาวน์ร่วมกัน)',
            en: 'Triggers a stage-wide herd action: run left/right, jump all together, or activate zero gravity (shared cooldown).'
          },
          quickCopies: [
            { label: 'left', copy: '!reindeer left' },
            { label: 'right', copy: '!reindeer right' },
            { label: 'jump', copy: '!reindeer jump' },
            { label: 'zero', copy: '!reindeer zero' }
          ]
        }
      ]
    },
    {
      id: 'wardrobe',
      title: {
        th: 'แต่งตัวกวาง',
        en: 'Wardrobe'
      },
      items: [
        {
          name: '!reindeer wardrobe [slot]',
          alias: '!rd w [h|f|n|b]',
          description: {
            th: 'ดูสรุปจำนวนของแต่งตัว หรือระบุหมวดเพื่อดูรายการพร้อมเลข # (★ คือชิ้นที่ใส่อยู่)',
            en: 'View your unlocked accessory counts, or pass a slot to list items with # shortcuts (★ = equipped).'
          },
          quickCopies: [
            { label: 'summary', copy: '!reindeer wardrobe' },
            { label: 'head (h)', copy: '!reindeer wardrobe head' },
            { label: 'face (f)', copy: '!reindeer wardrobe face' },
            { label: 'neck (n)', copy: '!reindeer wardrobe neck' },
            { label: 'back (b)', copy: '!reindeer wardrobe back' }
          ]
        },
        {
          name: '!reindeer equip <slot> <#>',
          alias: '!rd eq <h|f|n|b> <#>',
          copy: '!reindeer equip head 1',
          description: {
            th: 'ใส่ของแต่งตัวด้วยหมวดและเลขลำดับ # (ดูเลขได้จาก !rd w <หมวด> หรือแท็บ Wardrobe)',
            en: 'Equips an unlocked accessory using its slot and per-slot # shortcut.'
          }
        },
        {
          name: '!reindeer equip <name>',
          alias: '!rd eq <name>',
          copy: '!reindeer equip party hat',
          description: {
            th: 'ใส่ของแต่งตัวด้วยชื่อไอเทมโดยตรง พิมพ์เว้นวรรคหรือขีดล่างก็ได้ (เช่น party hat)',
            en: 'Equips an unlocked accessory by name (spaces or underscores both work, e.g. party hat).'
          }
        },
        {
          name: '!reindeer unequip <slot|all>',
          alias: '!rd uneq <h|f|n|b|all>',
          description: {
            th: 'ถอดของแต่งตัวเฉพาะหมวดที่เลือก หรือพิมพ์ all เพื่อถอดออกทั้งหมด',
            en: 'Removes the accessory from a specific slot, or use all to clear your entire outfit.'
          },
          quickCopies: [
            { label: 'head', copy: '!reindeer unequip head' },
            { label: 'face', copy: '!reindeer unequip face' },
            { label: 'neck', copy: '!reindeer unequip neck' },
            { label: 'back', copy: '!reindeer unequip back' },
            { label: 'all', copy: '!reindeer unequip all' }
          ]
        }
      ]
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
  offsetMap: OFFSET_MAP,
  reindeers,
  wardrobeSlots,
  wardrobeItems,
  commands
};

ensureDir(docsDir);
fs.writeFileSync(path.join(docsDir, 'data.json'), JSON.stringify(data, null, 2) + '\n', 'utf8');

const totalCommands = 1 + commands.sections.reduce((n, s) => n + s.items.length, 0);
console.log(
  `[build-docs] Generated docs/data.json (${reindeers.length} reindeers, ${wardrobeItems.length} wardrobe items, ` +
  `${totalCommands} commands) and synced assets to docs/assets/.`
);
