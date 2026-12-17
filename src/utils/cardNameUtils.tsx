import React from 'react';

export interface CardNames {
  /** The primary name used to list and sort this card (official Oracle name for subtitle/flavor cards; printed single title for single-title UB cards) */
  actualName: string;
  /** Same as actualName (for convenient drop-in replacement) */
  displayName: string;
  /** The official rules / Oracle MTG name (e.g. "Rashel, Fist of Torm", "Fellwar Stone") */
  oracleName: string;
  /** The unofficial / alternate / flavor name (e.g. "Xenk, Paladin Unbroken", "The Ball") if present */
  unofficialName?: string;
  /** True if this card possesses an unofficial / alternate name distinct from its primary/oracle name */
  hasAlternateName: boolean;
  /** True when this printing has a printed Magic-name subtitle bar (Scryfall flavor_name, e.g. SLD #1040 "The Ball" / "Fellwar Stone") so it lists under its Oracle name */
  isFlavorVariant?: boolean;
  /** Formatted subtitle (e.g. "as Rashel, Fist of Torm" for single-title UB cards, or "aka The Ball" for flavor-name skins) */
  subtitle?: string;
}

/**
 * All 25 official Magic: The Gathering cards printed with the card type "Conspiracy"
 * (CNS and CN2 sets). Lowercase set for O(1) membership check.
 */
export const KNOWN_CONSPIRACY_NAMES: Set<string> = new Set([
  "adriana's valor",
  "advantageous proclamation",
  "assemble the rank and vile",
  "backup plan",
  "brago's favor",
  "double stroke",
  "echoing boon",
  "emissary's ploy",
  "hired heist",
  "hold the perimeter",
  "hymn of the wilds",
  "immediate action",
  "incendiary dissent",
  "iterative analysis",
  "muzzio's preparations",
  "natural unity",
  "power play",
  "secret summoning",
  "secrets of paradise",
  "sentinel dispatch",
  "sovereign's realm",
  "summoner's bond",
  "unexpected potential",
  "weight advantage",
  "worldknit",
]);

/**
 * Normalizes different styles of quotes (straight, curly, smart, backticks) into standard ASCII quotes.
 */
export function normalizeCardQuotes(name?: string): string {
  if (!name || typeof name !== 'string') return '';
  return name
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035`]/g, "'")
    .trim();
}

/**
 * Strips all quotes (straight, curly, smart, backticks, apostrophes) and collapses whitespace.
 */
export function stripCardQuotes(name?: string): string {
  if (!name || typeof name !== 'string') return '';
  return name
    .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036\u2018\u2019\u201A\u201B\u2032\u2035`'"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Authoritative check if a card name corresponds to an official MTG Conspiracy.
 * Tolerates quotes, brackets, set codes, split card naming, and whitespace.
 */
export function isConspiracyCardName(name?: string): boolean {
  if (!name || typeof name !== 'string') return false;
  const raw = name.toLowerCase().trim();
  const front = raw.split(/\s*\/\/\s*/)[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim();
  const stripQuotesRaw = stripCardQuotes(raw).toLowerCase();
  const stripQuotesFront = stripCardQuotes(front).toLowerCase();
  return (
    KNOWN_CONSPIRACY_NAMES.has(front) ||
    KNOWN_CONSPIRACY_NAMES.has(raw) ||
    KNOWN_CONSPIRACY_NAMES.has(stripQuotesFront) ||
    KNOWN_CONSPIRACY_NAMES.has(stripQuotesRaw)
  );
}

/**
 * Known front-face card types for reversible double-faced cards and special promotional printings
 * where backend Scryfall/Turso databases lack or lose the top-level type line.
 */
export const KNOWN_CARD_TYPES: Record<string, string> = {
  // Paper MTG cards with quotes in names
  'kongming, "sleeping dragon"': 'Legendary Creature — Human Advisor',
  'kongming "sleeping dragon"': 'Legendary Creature — Human Advisor',
  'kongming, sleeping dragon': 'Legendary Creature — Human Advisor',
  'kongming sleeping dragon': 'Legendary Creature — Human Advisor',
  'miles "tails" prower': 'Legendary Creature — Fox Artificer',
  'miles tails prower': 'Legendary Creature — Fox Artificer',
  'mile "tails" power': 'Legendary Creature — Fox Artificer',
  'mile tails power': 'Legendary Creature — Fox Artificer',
  'miles "tails" power': 'Legendary Creature — Fox Artificer',
  'miles tails power': 'Legendary Creature — Fox Artificer',
  'mile "tails" prower': 'Legendary Creature — Fox Artificer',
  'mile tails prower': 'Legendary Creature — Fox Artificer',
  '"rumors of my death . . ."': 'Enchantment',
  'rumors of my death . . .': 'Enchantment',
  '"rumors of my death..."': 'Enchantment',
  'rumors of my death...': 'Enchantment',
  'rumors of my death': 'Enchantment',
  '"ach! hans, run!"': 'Enchantment',
  'ach! hans, run!': 'Enchantment',
  'ach! hans, run': 'Enchantment',
  '"lifetime" pass holder': 'Creature — Zombie Guest',
  'lifetime pass holder': 'Creature — Zombie Guest',
  'meet and greet "sisay"': 'Legendary Creature — Elf Performer',
  'meet and greet sisay': 'Legendary Creature — Elf Performer',
  'pang tong, "young phoenix"': 'Legendary Creature — Human Advisor',
  'pang tong "young phoenix"': 'Legendary Creature — Human Advisor',
  'pang tong, young phoenix': 'Legendary Creature — Human Advisor',
  'pang tong young phoenix': 'Legendary Creature — Human Advisor',
  '"brims" barone, midway mobster': 'Legendary Creature — Human Rogue',
  'brims barone, midway mobster': 'Legendary Creature — Human Rogue',
  'brims barone midway mobster': 'Legendary Creature — Human Rogue',
  'henzie "toolbox" torre': 'Legendary Creature — Devil Rogue',
  'henzie toolbox torre': 'Legendary Creature — Devil Rogue',
  'henzie "toolbox" torre // henzie "toolbox" torre': 'Legendary Creature — Devil Rogue',
  'henzie toolbox torre // henzie toolbox torre': 'Legendary Creature — Devil Rogue',
  'bounty: rissa "blades" lee // wanted!': 'Bounty',
  'bounty: rissa blades lee // wanted!': 'Bounty',
  'bounty: rissa "blades" lee': 'Bounty',
  'bounty: rissa blades lee': 'Bounty',
  // Commander 2018 / Secret Lair Reversible / Promo dual-named cards
  'estrid, the masked': 'Legendary Planeswalker — Estrid',
  'tuvasa the sunlit': 'Legendary Creature — Merfolk Shaman',
  'steely resolve': 'Enchantment',
  "estrid's invocation": 'Enchantment',
  "estrids invocation": 'Enchantment',
  'jetmir, nexus of revels': 'Legendary Creature — Demon Cat',
  "jinnie fay, jetmir's second": 'Legendary Creature — Elf Druid',
  "jinnie fay, jetmirs second": 'Legendary Creature — Elf Druid',
  'balthor the defiled': 'Legendary Creature — Zombie Dwarf',
  'lord of the undead': 'Creature — Zombie',
  'gravecrawler': 'Creature — Zombie',
  'erebos, god of the dead': 'Legendary Enchantment Creature — God',
  'toxrill, the corrosive': 'Legendary Creature — Slug Horror',
  'elesh norn, grand cenobite': 'Legendary Creature — Phyrexian Praetor',
  'jin-gitaxias, core augur': 'Legendary Creature — Phyrexian Praetor',
  'sheoldred, whispering one': 'Legendary Creature — Phyrexian Praetor',
  'urabrask the hidden': 'Legendary Creature — Phyrexian Praetor',
  'vorinclex, voice of hunger': 'Legendary Creature — Phyrexian Praetor',
  'malfegor': 'Legendary Creature — Demon Dragon',
  'chromium, the mutable': 'Legendary Creature — Elder Dragon',
  'arcades, the strategist': 'Legendary Creature — Elder Dragon',
  'nicol bolas, the ravager': 'Legendary Creature — Elder Dragon',
  'vaevictis asmadi, the dire': 'Legendary Creature — Elder Dragon',
  'palladia-mors, the ruiner': 'Legendary Creature — Elder Dragon',
  'liesa, forgotten archangel': 'Legendary Creature — Angel',
  'danitha capashen, paragon': 'Legendary Creature — Human Knight',
  'brago, king eternal': 'Legendary Creature — Spirit Noble',
  'ezuri, claw of progress': 'Legendary Creature — Elf Warrior',
  'karametra, god of harvests': 'Legendary Enchantment Creature — God',
  'phenax, god of deception': 'Legendary Enchantment Creature — God',
  'xenagos, god of revels': 'Legendary Enchantment Creature — God',
  'athreos, god of passage': 'Legendary Enchantment Creature — God',
  'iroas, god of victory': 'Legendary Enchantment Creature — God',
  'keranos, god of storms': 'Legendary Enchantment Creature — God',
  'pharika, god of affliction': 'Legendary Enchantment Creature — God',
  'kruphix, god of horizons': 'Legendary Enchantment Creature — God',
  'mogis, god of slaughter': 'Legendary Enchantment Creature — God',
  'propaganda': 'Enchantment',
  'rest in peace': 'Enchantment',
  'rhystic study': 'Enchantment',
  'smothering tithe': 'Enchantment',
  'sylvan library': 'Enchantment',
  'mystic remora': 'Enchantment',
  'phyrexian arena': 'Enchantment',
  'anointed procession': 'Enchantment',
  'doubling season': 'Enchantment',
  'parallel lives': 'Enchantment',
  'cyclonic rift': 'Instant',
  "teferi's protection": 'Instant',
  "teferis protection": 'Instant',
  'vampiric tutor': 'Instant',
  'demonic tutor': 'Sorcery',
  'wrath of god': 'Sorcery',
  'damnation': 'Sorcery',
  'blasphemous act': 'Sorcery',
  'sol ring': 'Artifact',
  'mana crypt': 'Artifact',
  'arcane signet': 'Artifact',
  'lightning greaves': 'Artifact',
  'swiftfoot boots': 'Artifact',
};

/**
 * Returns the authoritative front-face card type line for any known card name
 * (including conspiracies, reversible double-faced cards, and promos).
 */
export function getKnownCardType(name?: string): string | undefined {
  if (!name || typeof name !== 'string') return undefined;
  if (isConspiracyCardName(name)) return 'Conspiracy';
  const raw = name.toLowerCase().trim();
  const front = raw.split(/\s*\/\/\s*/)[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim();
  const normQuotesFront = normalizeCardQuotes(front).toLowerCase();
  const normQuotesRaw = normalizeCardQuotes(raw).toLowerCase();
  const stripQuotesFront = stripCardQuotes(front).toLowerCase();
  const stripQuotesRaw = stripCardQuotes(raw).toLowerCase();

  const canonical = getCanonicalCardName(name).toLowerCase().trim();
  const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
  const canonicalStrip = stripCardQuotes(canonical).toLowerCase();

  return (
    KNOWN_CARD_TYPES[front] ||
    KNOWN_CARD_TYPES[stripQuotesFront] ||
    KNOWN_CARD_TYPES[normQuotesFront] ||
    KNOWN_CARD_TYPES[raw] ||
    KNOWN_CARD_TYPES[stripQuotesRaw] ||
    KNOWN_CARD_TYPES[normQuotesRaw] ||
    KNOWN_CARD_TYPES[canonical] ||
    KNOWN_CARD_TYPES[canonicalFront] ||
    KNOWN_CARD_TYPES[canonicalStrip]
  );
}

/**
 * Canonical dictionary of card name aliases, correcting common quotation marks,
 * punctuation variations, ellipses, typos, and reversible double-faced cards.
 */
export const CANONICAL_CARD_NAME_ALIASES: Record<string, string> = {
  // Sonic Secret Lair / Miles Prower typo variations
  'mile "tails" power': 'Miles "Tails" Prower',
  'mile tails power': 'Miles "Tails" Prower',
  'miles "tails" power': 'Miles "Tails" Prower',
  'miles tails power': 'Miles "Tails" Prower',
  'mile "tails" prower': 'Miles "Tails" Prower',
  'mile tails prower': 'Miles "Tails" Prower',
  'miles "tails" prower': 'Miles "Tails" Prower',
  'miles tails prower': 'Miles "Tails" Prower',
  'miles \'tails\' prower': 'Miles "Tails" Prower',
  'mile \'tails\' power': 'Miles "Tails" Prower',

  // Kongming, "Sleeping Dragon" punctuation & quote variations
  'kongming "sleeping dragon"': 'Kongming, "Sleeping Dragon"',
  'kongming sleeping dragon': 'Kongming, "Sleeping Dragon"',
  'kongming, "sleeping dragon"': 'Kongming, "Sleeping Dragon"',
  'kongming, sleeping dragon': 'Kongming, "Sleeping Dragon"',
  'kongming \'sleeping dragon\'': 'Kongming, "Sleeping Dragon"',
  'kongming, \'sleeping dragon\'': 'Kongming, "Sleeping Dragon"',

  // "Rumors of My Death . . ." quote and dot spacing variations
  '"rumors of my death..."': '"Rumors of My Death . . ."',
  '"rumors of my death . . ."': '"Rumors of My Death . . ."',
  'rumors of my death...': '"Rumors of My Death . . ."',
  'rumors of my death . . .': '"Rumors of My Death . . ."',
  'rumors of my death': '"Rumors of My Death . . ."',
  '\'rumors of my death...\'': '"Rumors of My Death . . ."',
  '\'rumors of my death . . .\'': '"Rumors of My Death . . ."',

  // "Ach! Hans, Run!"
  '"ach! hans, run!"': '"Ach! Hans, Run!"',
  'ach! hans, run!': '"Ach! Hans, Run!"',
  'ach! hans, run': '"Ach! Hans, Run!"',
  '\'ach! hans, run!\'': '"Ach! Hans, Run!"',

  // Henzie "Toolbox" Torre
  'henzie "toolbox" torre': 'Henzie "Toolbox" Torre',
  'henzie toolbox torre': 'Henzie "Toolbox" Torre',
  'henzie \'toolbox\' torre': 'Henzie "Toolbox" Torre',
  'henzie "toolbox" torre // henzie "toolbox" torre': 'Henzie "Toolbox" Torre',
  'henzie toolbox torre // henzie toolbox torre': 'Henzie "Toolbox" Torre',

  // "Brims" Barone, Midway Mobster
  '"brims" barone, midway mobster': '"Brims" Barone, Midway Mobster',
  'brims barone, midway mobster': '"Brims" Barone, Midway Mobster',
  'brims barone midway mobster': '"Brims" Barone, Midway Mobster',
  '\'brims\' barone, midway mobster': '"Brims" Barone, Midway Mobster',

  // Meet and Greet "Sisay"
  'meet and greet "sisay"': 'Meet and Greet "Sisay"',
  'meet and greet sisay': 'Meet and Greet "Sisay"',
  'meet and greet \'sisay\'': 'Meet and Greet "Sisay"',

  // "Lifetime" Pass Holder
  '"lifetime" pass holder': '"Lifetime" Pass Holder',
  'lifetime pass holder': '"Lifetime" Pass Holder',
  '\'lifetime\' pass holder': '"Lifetime" Pass Holder',

  // Pang Tong, "Young Phoenix"
  'pang tong, "young phoenix"': 'Pang Tong, "Young Phoenix"',
  'pang tong "young phoenix"': 'Pang Tong, "Young Phoenix"',
  'pang tong, young phoenix': 'Pang Tong, "Young Phoenix"',
  'pang tong young phoenix': 'Pang Tong, "Young Phoenix"',
  'pang tong, \'young phoenix\'': 'Pang Tong, "Young Phoenix"',
  'pang tong \'young phoenix\'': 'Pang Tong, "Young Phoenix"',

  // Bounty: Rissa "Blades" Lee // Wanted!
  'bounty: rissa "blades" lee // wanted!': 'Bounty: Rissa "Blades" Lee // Wanted!',
  'bounty: rissa blades lee // wanted!': 'Bounty: Rissa "Blades" Lee // Wanted!',
  'bounty: rissa "blades" lee': 'Bounty: Rissa "Blades" Lee // Wanted!',
  'bounty: rissa blades lee': 'Bounty: Rissa "Blades" Lee // Wanted!',

  // Reversible double-faced cards (Secret Lair / Special Promos where both faces are the same)
  'estrid, the masked // estrid, the masked': 'Estrid, the Masked',
  'tuvasa the sunlit // tuvasa the sunlit': 'Tuvasa the Sunlit',
  'steely resolve // steely resolve': 'Steely Resolve',
  "estrid's invocation // estrid's invocation": "Estrid's Invocation",
  'jetmir, nexus of revels // jetmir, nexus of revels': 'Jetmir, Nexus of Revels',
  'jetmir, nexus of revels': 'Jetmir, Nexus of Revels',
  "jinnie fay, jetmir's second // jinnie fay, jetmir's second": "Jinnie Fay, Jetmir's Second",
  "jinnie fay, jetmir's second": "Jinnie Fay, Jetmir's Second",
};

/**
 * Resolves a card name to its canonical MTG name, accounting for quotes,
 * typos, ellipses, and reversible double-faced cards where both faces are identical.
 */
export function getCanonicalCardName(name: string): string {
  if (!name || typeof name !== 'string') return '';
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();

  // 1. Direct alias match
  if (CANONICAL_CARD_NAME_ALIASES[lower]) {
    return CANONICAL_CARD_NAME_ALIASES[lower];
  }

  // 2. Normalize smart/curly quotes to ASCII quotes
  const asciiQuotes = normalizeCardQuotes(lower).toLowerCase();
  if (CANONICAL_CARD_NAME_ALIASES[asciiQuotes]) {
    return CANONICAL_CARD_NAME_ALIASES[asciiQuotes];
  }

  // 3. Ellipsis normalized
  if (asciiQuotes.includes('...')) {
    const spacedDots = asciiQuotes.replace(/\.{3,}/g, '. . .');
    if (CANONICAL_CARD_NAME_ALIASES[spacedDots]) {
      return CANONICAL_CARD_NAME_ALIASES[spacedDots];
    }
  }

  // 4. Strip quotes entirely
  const stripQuotes = stripCardQuotes(lower).toLowerCase();
  if (CANONICAL_CARD_NAME_ALIASES[stripQuotes]) {
    return CANONICAL_CARD_NAME_ALIASES[stripQuotes];
  }

  // 5. Comma before quote normalization: e.g. Kongming "Sleeping Dragon" <-> Kongming, "Sleeping Dragon"
  const commaQuote = asciiQuotes.replace(/,\s*"/g, ' "');
  if (CANONICAL_CARD_NAME_ALIASES[commaQuote]) {
    return CANONICAL_CARD_NAME_ALIASES[commaQuote];
  }
  const addCommaQuote = asciiQuotes.replace(/([a-zA-Z0-9])\s*"/g, '$1, "');
  if (CANONICAL_CARD_NAME_ALIASES[addCommaQuote]) {
    return CANONICAL_CARD_NAME_ALIASES[addCommaQuote];
  }

  // 6. Reversible double-faced cards where both faces have the same name:
  // e.g. "Jetmir, Nexus Of Revels // Jetmir, Nexus Of Revels" -> "Jetmir, Nexus of Revels"
  if (trimmed.includes('//')) {
    const parts = trimmed.split(/\s*\/\/\s*/);
    if (parts.length === 2 && parts[0].trim().toLowerCase() === parts[1].trim().toLowerCase()) {
      const front = parts[0].trim();
      const frontLower = front.toLowerCase();
      if (CANONICAL_CARD_NAME_ALIASES[frontLower]) {
        return CANONICAL_CARD_NAME_ALIASES[frontLower];
      }
      return front;
    }
  }

  return trimmed;
}

/**
 * Universes Beyond / Secret Lair cards printed with ONLY ONE title on the card (no subtitle bar).
 * In Scryfall these carry `printed_name` without `flavor_name`.
 * Maps: printed single-title name (lowercase) -> official Oracle name.
 */
export const SINGLE_TITLE_UB_TO_ORACLE: Record<string, string> = {
  // Dungeons & Dragons: Honor Among Thieves (SLD -> SLX)
  'xenk, paladin unbroken': 'Rashel, Fist of Torm',
  'simon, wild magic sorcerer': 'Mathise, Surge Channeler',
  'forge, neverwinter charlatan': 'Evin, Waterdeep Opportunist',
  'holga, relentless rager': 'Jurin, Leading the Charge',
  "doric, nature's warden": 'Casal, Lurkwood Pathfinder // Casal, Pathbreaker Owlbear',
  "doric, nature's warden // doric, owlbear avenger": 'Casal, Lurkwood Pathfinder // Casal, Pathbreaker Owlbear',
  'edgin, larcenous lutenist': 'Bohn, Beguiling Balladeer',
  'edgin, larcenous luteplayer': 'Bohn, Beguiling Balladeer', // Legacy typo fallback

  // Street Fighter (SLD -> SLX / TDC)
  'e. honda, sumo champion': 'Baldin, Century Herdmaster',
  'e. honda, sumo slammer': 'Baldin, Century Herdmaster', // Legacy typo fallback
  'ryu, world warrior': 'Vikya, Scorching Stalwart',
  'ken, burning brawler': 'Aisha of Sparks and Smoke',
  'blanka, ferocious friend': 'The Howling Abomination',
  'chun-li, countless kicks': 'Zethi, Arcane Blademaster',
  'dhalsim, pliable pacifist': 'Tadeas, Juniper Ascendant',
  'guile, sonic soldier': 'Immard, the Stormcleaver',
  'zangief, the red cyclone': 'Maarika, Brutal Gladiator',

  // Stranger Things (SLD -> SLX)
  'mind flayer, the shadow': 'Arvinox, the Mind Flail',
  'chief jim hopper': 'Sophina, Spearsage Deserter',
  'dustin, gadget genius': 'Hargilde, Kindly Runechanter',
  'eleven, the mage': 'Cecily, Haunted Mage',
  'lucas, the sharpshooter': 'Bjorna, Nightfall Alchemist',
  'max, the daredevil': 'Elmar, Ulvenwald Informant',
  'mike, the dungeon master': 'Othelm, Sigardian Outcast',
  'will the wise': "Wernog, Rider's Chaplain",
  'hawkins national laboratory': 'Havengul Laboratory // Havengul Mystery',
  'hawkins national laboratory // the upside down': 'Havengul Laboratory // Havengul Mystery',

  // The Walking Dead (SLD -> SLX)
  'rick, steadfast leader': "Greymond, Avacyn's Stalwart",
  'daryl, hunter of walkers': 'Hansk, Slayer Zealot',
  'glenn, the voice of calm': 'Gregor, Shrewd Magistrate',
  'michonne, ruthless survivor': 'Enkira, Hostile Scavenger',
  'negan, the cold-blooded': 'Malik, Grim Manipulator',
  'lucille': "Gisa's Favorite Shovel",
};

/**
 * Flavor-name alternate skins (Godzilla, Dracula, Secret Lair subtitle promos like SLD #1040 "The Ball")
 * that physically print the official MTG card name in a subtitle bar underneath the flavor title.
 * In Scryfall these carry `flavor_name` and list/sort under their official Oracle name.
 */
export const FLAVOR_NAME_TO_ORACLE: Record<string, string> = {
  // Secret Lair flavor-name skins with subtitle
  'the ball': 'Fellwar Stone',

  // Godzilla Series (IKO)
  'godzilla, king of the monsters': 'Zilortha, Strength Incarnate',
  'bio-quartz spacegodzilla': 'Brokkos, Apex of Forever',
  'mechagodzilla, the weapon': 'Crystalline Giant',
  'battra, dark destroyer': 'Dirge Bat',
  'king caesar, ancient guardian': 'Huntmaster Liger',
  'dorat, the perfect pet': 'Sprite Dragon',
  'mothra, supersonic queen': 'Luminous Broodmoth',
  'gigan, cyberclaw terror': 'Titanoth Rex',
  'rodan, titan of winged fire': 'Vadrok, Apex of Thunder',
  'ghidorah, king of the cosmos': 'Illuna, Apex of Wishes',
  'godzilla, primeval champion': 'Titanoth Rex',
  'godzilla, doom sovereign': 'Yidaro, Wandering Monster',
  'anguirus, armored killer': 'Gemrazer',
  'babygodzilla, ruin reborn': 'Pollywog Symbiote',
  'destoroyah, perfect lifeform': 'Everquill Phoenix',
  'spacegodzilla, void invader': 'Nethroi, Apex of Death',

  // Dracula Series (VOW)
  'count dracula': 'Sorin the Mirthless',
  'sisters of undying light': 'Markov Purifier',
  'dracula, lord of blood': 'Voldaren Bloodcaster',
  'dracula, the voyager': 'Runo Stromkirk',
  "dracula's tomb": 'Voldaren Estate',
  'castle dracula': 'Edgar, Charmed Groom',
  'mina harker': 'Thalia, Guardian of Thraben',
  'jonathan harker': 'Jacob Hauken, Inspector',
  'abraham van helsing': 'Savior of Ollenbock',
  'renfield, delusional minion': 'Headless Rider',
  'lucy westenra': 'Katilda, Dawnhart Martyr',
  'quincey morris': 'Halana and Alena, Partners',
  'dr. john seward': 'Torens, Fist of the Angels',
  'dracula, blood priest': 'Henrika Domnathi',
  'vampiric feast': 'Syphon Essence',
};

/**
 * Combined dictionary of known Universes Beyond, Secret Lair, Godzilla, and Dracula alternate names.
 * Maps: alternate/unofficial/flavor name (lowercase) -> official Oracle name (canonical title).
 */
export const UNOFFICIAL_TO_ORACLE: Record<string, string> = {
  ...SINGLE_TITLE_UB_TO_ORACLE,
  ...FLAVOR_NAME_TO_ORACLE,
};

/**
 * Maps: official Oracle name (lowercase) -> single-title Universes Beyond name (for SLD printings without subtitle).
 */
export const SINGLE_TITLE_ORACLE_TO_UNOFFICIAL: Record<string, string> = {
  // Dungeons & Dragons: Honor Among Thieves
  'rashel, fist of torm': 'Xenk, Paladin Unbroken',
  'mathise, surge channeler': 'Simon, Wild Magic Sorcerer',
  'evin, waterdeep opportunist': 'Forge, Neverwinter Charlatan',
  'jurin, leading the charge': 'Holga, Relentless Rager',
  'casal, lurkwood pathfinder // casal, pathbreaker owlbear': "Doric, Nature's Warden // Doric, Owlbear Avenger",
  'casal, lurkwood pathfinder': "Doric, Nature's Warden",
  'bohn, beguiling balladeer': 'Edgin, Larcenous Lutenist',

  // Street Fighter
  'baldin, century herdmaster': 'E. Honda, Sumo Champion',
  'vikya, scorching stalwart': 'Ryu, World Warrior',
  'aisha of sparks and smoke': 'Ken, Burning Brawler',
  'the howling abomination': 'Blanka, Ferocious Friend',
  'zethi, arcane blademaster': 'Chun-Li, Countless Kicks',
  'tadeas, juniper ascendant': 'Dhalsim, Pliable Pacifist',
  'immard, the stormcleaver': 'Guile, Sonic Soldier',
  'maarika, brutal gladiator': 'Zangief, the Red Cyclone',

  // Stranger Things
  'arvinox, the mind flail': 'Mind Flayer, the Shadow',
  'sophina, spearsage deserter': 'Chief Jim Hopper',
  'hargilde, kindly runechanter': 'Dustin, Gadget Genius',
  'cecily, haunted mage': 'Eleven, the Mage',
  'bjorna, nightfall alchemist': 'Lucas, the Sharpshooter',
  'elmar, ulvenwald informant': 'Max, the Daredevil',
  'othelm, sigardian outcast': 'Mike, the Dungeon Master',
  "wernog, rider's chaplain": 'Will the Wise',
  'havengul laboratory // havengul mystery': 'Hawkins National Laboratory // The Upside Down',
  'havengul laboratory': 'Hawkins National Laboratory',

  // The Walking Dead
  "greymond, avacyn's stalwart": 'Rick, Steadfast Leader',
  'hansk, slayer zealot': 'Daryl, Hunter of Walkers',
  'gregor, shrewd magistrate': 'Glenn, the Voice of Calm',
  'enkira, hostile scavenger': 'Michonne, Ruthless Survivor',
  'malik, grim manipulator': 'Negan, the Cold-Blooded',
  "gisa's favorite shovel": 'Lucille',
};

/**
 * Maps: official Oracle name (lowercase) -> default unofficial/crossover name (canonical title)
 */
export const ORACLE_TO_UNOFFICIAL: Record<string, string> = {
  ...SINGLE_TITLE_ORACLE_TO_UNOFFICIAL,

  // Godzilla
  'zilortha, strength incarnate': 'Godzilla, King of the Monsters',
};

/**
 * Specific Scryfall IDs for crossover printings where Scryfall card.name is the Oracle name.
 */
const SPECIFIC_SCRYFALL_ID_MAP: Record<string, { actualName: string; oracleName: string }> = {
  // Street Fighter (SLD #428-#435)
  '55ecf013-130d-4cf3-b47e-54b5fb718878': { actualName: 'E. Honda, Sumo Champion', oracleName: 'Baldin, Century Herdmaster' },
  'd65a3a8b-ebf8-4e51-8b57-5b14e5cb7abb': { actualName: 'Ryu, World Warrior', oracleName: 'Vikya, Scorching Stalwart' },
  '684f54a1-caf1-499e-aa71-e081a4dd916d': { actualName: 'Ken, Burning Brawler', oracleName: 'Aisha of Sparks and Smoke' },
  '26fecfd4-40c1-4ed3-bf58-22c7b98699a9': { actualName: 'Blanka, Ferocious Friend', oracleName: 'The Howling Abomination' },
  'c22ee4a5-c74b-46eb-b709-808ebc803757': { actualName: 'Chun-Li, Countless Kicks', oracleName: 'Zethi, Arcane Blademaster' },
  'b0f32937-ca7e-407c-aa23-117b1eae9798': { actualName: 'Dhalsim, Pliable Pacifist', oracleName: 'Tadeas, Juniper Ascendant' },
  'e2fca7f9-ed46-440f-9ea3-225440fc5be5': { actualName: 'Guile, Sonic Soldier', oracleName: 'Immard, the Stormcleaver' },
  '9976eb70-0d39-4882-8041-a4d29527c292': { actualName: 'Zangief, the Red Cyclone', oracleName: 'Maarika, Brutal Gladiator' },
  // The Walking Dead (SLD #143)
  '0a8e78b3-3232-4d48-9d6c-540951a0330e': { actualName: 'Rick, Steadfast Leader', oracleName: "Greymond, Avacyn's Stalwart" },
};

export const SPECIFIC_PRINTING_MAP: Record<string, { actualName: string; oracleName: string }> = {
  // Dungeons & Dragons: Honor Among Thieves (SLD #1237-#1242)
  'sld:1237': { actualName: 'Xenk, Paladin Unbroken', oracleName: 'Rashel, Fist of Torm' },
  'sld:1238': { actualName: 'Simon, Wild Magic Sorcerer', oracleName: 'Mathise, Surge Channeler' },
  'sld:1239': { actualName: 'Forge, Neverwinter Charlatan', oracleName: 'Evin, Waterdeep Opportunist' },
  'sld:1240': { actualName: 'Holga, Relentless Rager', oracleName: 'Jurin, Leading the Charge' },
  'sld:1241': { actualName: "Doric, Nature's Warden // Doric, Owlbear Avenger", oracleName: 'Casal, Lurkwood Pathfinder // Casal, Pathbreaker Owlbear' },
  'sld:1242': { actualName: 'Edgin, Larcenous Lutenist', oracleName: 'Bohn, Beguiling Balladeer' },

  // Street Fighter (SLD #428-#435)
  'sld:428': { actualName: 'E. Honda, Sumo Champion', oracleName: 'Baldin, Century Herdmaster' },
  'sld:429': { actualName: 'Ryu, World Warrior', oracleName: 'Vikya, Scorching Stalwart' },
  'sld:430': { actualName: 'Ken, Burning Brawler', oracleName: 'Aisha of Sparks and Smoke' },
  'sld:431': { actualName: 'Blanka, Ferocious Friend', oracleName: 'The Howling Abomination' },
  'sld:432': { actualName: 'Chun-Li, Countless Kicks', oracleName: 'Zethi, Arcane Blademaster' },
  'sld:433': { actualName: 'Dhalsim, Pliable Pacifist', oracleName: 'Tadeas, Juniper Ascendant' },
  'sld:434': { actualName: 'Guile, Sonic Soldier', oracleName: 'Immard, the Stormcleaver' },
  'sld:435': { actualName: 'Zangief, the Red Cyclone', oracleName: 'Maarika, Brutal Gladiator' },

  // Stranger Things (SLD #340-#347, #609)
  'sld:340': { actualName: 'Mind Flayer, the Shadow', oracleName: 'Arvinox, the Mind Flail' },
  'sld:341': { actualName: 'Chief Jim Hopper', oracleName: 'Sophina, Spearsage Deserter' },
  'sld:342': { actualName: 'Dustin, Gadget Genius', oracleName: 'Hargilde, Kindly Runechanter' },
  'sld:343': { actualName: 'Eleven, the Mage', oracleName: 'Cecily, Haunted Mage' },
  'sld:344': { actualName: 'Lucas, the Sharpshooter', oracleName: 'Bjorna, Nightfall Alchemist' },
  'sld:345': { actualName: 'Max, the Daredevil', oracleName: 'Elmar, Ulvenwald Informant' },
  'sld:346': { actualName: 'Mike, the Dungeon Master', oracleName: 'Othelm, Sigardian Outcast' },
  'sld:347': { actualName: 'Will the Wise', oracleName: "Wernog, Rider's Chaplain" },
  'sld:609': { actualName: 'Hawkins National Laboratory // The Upside Down', oracleName: 'Havengul Laboratory // Havengul Mystery' },

  // The Walking Dead (SLD #143-#147, #581)
  'sld:143': { actualName: 'Rick, Steadfast Leader', oracleName: "Greymond, Avacyn's Stalwart" },
  'sld:144': { actualName: 'Daryl, Hunter of Walkers', oracleName: 'Hansk, Slayer Zealot' },
  'sld:145': { actualName: 'Glenn, the Voice of Calm', oracleName: 'Gregor, Shrewd Magistrate' },
  'sld:146': { actualName: 'Michonne, Ruthless Survivor', oracleName: 'Enkira, Hostile Scavenger' },
  'sld:147': { actualName: 'Negan, the Cold-Blooded', oracleName: 'Malik, Grim Manipulator' },
  'sld:581': { actualName: 'Lucille', oracleName: "Gisa's Favorite Shovel" },
};

export interface CrossoverNamePair {
  unofficialName: string;
  oracleName: string;
  setCode?: string;
  collectorNumber?: string;
}

const CANONICAL_CROSSOVER_PAIRS: CrossoverNamePair[] = (() => {
  const seen = new Set<string>();
  const list: CrossoverNamePair[] = [];

  for (const [key, entry] of Object.entries(SPECIFIC_PRINTING_MAP)) {
    const [setCode, collectorNumber] = key.split(':');
    const dedupeKey = `${entry.actualName.toLowerCase()}|${entry.oracleName.toLowerCase()}`;
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      list.push({
        unofficialName: entry.actualName,
        oracleName: entry.oracleName,
        setCode,
        collectorNumber,
      });
    }
  }

  for (const [oracleLower, unofficial] of Object.entries(ORACLE_TO_UNOFFICIAL)) {
    if (oracleLower.includes('//') || !ORACLE_TO_UNOFFICIAL[oracleLower]) continue;
    const dedupeKey = `${unofficial.toLowerCase()}|${oracleLower}`;
    if (!seen.has(dedupeKey) && !list.some((p) => p.unofficialName.toLowerCase() === unofficial.toLowerCase())) {
      seen.add(dedupeKey);
      const properOracle = UNOFFICIAL_TO_ORACLE[unofficial.toLowerCase()] || oracleLower;
      list.push({
        unofficialName: unofficial,
        oracleName: properOracle,
      });
    }
  }

  return list;
})();

const normalizeLooseSearchToken = (val: string): string =>
  (typeof val === 'string' ? val : '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035`'"]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function findMatchingCrossoverPairs(query: string): CrossoverNamePair[] {
  if (!query || typeof query !== 'string') return [];
  const clean = query.trim().replace(/^!["']?|["']?$/g, '').trim();
  const looseQuery = normalizeLooseSearchToken(clean);
  if (!looseQuery || looseQuery.length < 2) return [];

  const queryWords = looseQuery.split(' ').filter(Boolean);
  return CANONICAL_CROSSOVER_PAIRS.filter((pair) => {
    const uLoose = normalizeLooseSearchToken(pair.unofficialName);
    const oLoose = normalizeLooseSearchToken(pair.oracleName);
    const uFrontLoose = normalizeLooseSearchToken(pair.unofficialName.split('//')[0]);
    const oFrontLoose = normalizeLooseSearchToken(pair.oracleName.split('//')[0]);

    if (
      uLoose.includes(looseQuery) ||
      oLoose.includes(looseQuery) ||
      uFrontLoose.includes(looseQuery) ||
      oFrontLoose.includes(looseQuery)
    ) {
      return true;
    }

    if (queryWords.length >= 2) {
      return (
        queryWords.every((w) => uLoose.includes(w)) ||
        queryWords.every((w) => oLoose.includes(w))
      );
    }
    return false;
  });
}

export function getCrossoverCounterpartInfo(cardName?: string): {
  isUnofficial: boolean;
  isOracle: boolean;
  unofficialName?: string;
  oracleName?: string;
  counterpartName?: string;
  setCode?: string;
  collectorNumber?: string;
} | null {
  if (!cardName || typeof cardName !== 'string') return null;
  const clean = cardName.trim().replace(/^!["']?|["']?$/g, '').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const frontLower = lower.split(/\s*\/\/\s*/)[0].trim();

  const specByUnofficial = Object.entries(SPECIFIC_PRINTING_MAP).find(([, v]) => {
    const aLower = v.actualName.toLowerCase();
    return aLower === lower || aLower.split(/\s*\/\/\s*/)[0].trim() === frontLower;
  });
  if (specByUnofficial) {
    const [setCode, collectorNumber] = specByUnofficial[0].split(':');
    return {
      isUnofficial: true,
      isOracle: false,
      unofficialName: specByUnofficial[1].actualName,
      oracleName: specByUnofficial[1].oracleName,
      counterpartName: specByUnofficial[1].oracleName,
      setCode,
      collectorNumber,
    };
  }

  const mappedOracle = UNOFFICIAL_TO_ORACLE[lower] || UNOFFICIAL_TO_ORACLE[frontLower];
  if (mappedOracle) {
    return {
      isUnofficial: true,
      isOracle: false,
      unofficialName: clean,
      oracleName: mappedOracle,
      counterpartName: mappedOracle,
    };
  }

  const specByOracle = Object.entries(SPECIFIC_PRINTING_MAP).find(([, v]) => {
    const oLower = v.oracleName.toLowerCase();
    return oLower === lower || oLower.split(/\s*\/\/\s*/)[0].trim() === frontLower;
  });
  if (specByOracle) {
    const [setCode, collectorNumber] = specByOracle[0].split(':');
    return {
      isUnofficial: false,
      isOracle: true,
      unofficialName: specByOracle[1].actualName,
      oracleName: specByOracle[1].oracleName,
      counterpartName: specByOracle[1].actualName,
      setCode,
      collectorNumber,
    };
  }

  const mappedUnofficial = ORACLE_TO_UNOFFICIAL[lower] || ORACLE_TO_UNOFFICIAL[frontLower];
  if (mappedUnofficial) {
    return {
      isUnofficial: false,
      isOracle: true,
      unofficialName: mappedUnofficial,
      oracleName: clean,
      counterpartName: mappedUnofficial,
    };
  }

  return null;
}

export function getAutocompleteSubtitleHint(name: string): string | undefined {
  const info = getCrossoverCounterpartInfo(name);
  if (!info || !info.counterpartName) return undefined;
  return info.isUnofficial ? `as ${info.counterpartName}` : `In-Universe · aka ${info.counterpartName}`;
}

/**
 * Inspects any card object and extracts its actual printed name, official oracle name,
 * and alternate name with complete support for Secret Lair, Universes Beyond, and Godzilla styles.
 */
export function getCardNames(card: any): CardNames {
  if (!card) {
    return {
      actualName: '',
      displayName: '',
      oracleName: '',
      hasAlternateName: false,
    };
  }

  const safeStr = (val: any): string => (typeof val === 'string' ? val.trim() : '');
  const rawName = safeStr(card.name) || safeStr(card.Name);
  const setCode = (safeStr(card.set) || safeStr(card.Set) || safeStr(card.set_code)).toLowerCase();
  const collectorNum = String(card.collectorNumber ?? card.collector_number ?? card.CollectorNumber ?? '').trim();

  // Check specific Scryfall ID (single-title Universes Beyond printings)
  const scryId = String(card.scryfallId ?? card.scryfall_id ?? card.id ?? '').trim().toLowerCase();
  if (scryId && SPECIFIC_SCRYFALL_ID_MAP[scryId]) {
    const specific = SPECIFIC_SCRYFALL_ID_MAP[scryId];
    return {
      actualName: specific.actualName,
      displayName: specific.actualName,
      oracleName: specific.oracleName,
      unofficialName: specific.actualName,
      hasAlternateName: true,
      isFlavorVariant: false,
      subtitle: `as ${specific.oracleName}`,
    };
  }

  // Check specific set + collector number match (single-title UB e.g. SLD #428 -> E. Honda, Sumo Champion)
  if (setCode && collectorNum) {
    const printKey = `${setCode}:${collectorNum.toLowerCase()}`;
    const specific = SPECIFIC_PRINTING_MAP[printKey];
    if (specific) {
      return {
        actualName: specific.actualName,
        displayName: specific.actualName,
        oracleName: specific.oracleName,
        unofficialName: specific.actualName,
        hasAlternateName: true,
        isFlavorVariant: false,
        subtitle: `as ${specific.oracleName}`,
      };
    }
  }

  // Separate Scryfall `flavor_name` (cards WITH a printed Magic-name subtitle bar, e.g. SLD #1040 "The Ball" / "Fellwar Stone")
  // from `printed_name` (cards printed with ONLY ONE title, e.g. SLD #428 "E. Honda, Sumo Champion").
  const face0Flavor = safeStr(card.card_faces?.[0]?.flavor_name) || safeStr(card.card_faces?.[0]?.flavorName);
  const face1Flavor = safeStr(card.card_faces?.[1]?.flavor_name) || safeStr(card.card_faces?.[1]?.flavorName);
  const combinedFaceFlavor = face0Flavor && face1Flavor ? `${face0Flavor} // ${face1Flavor}` : face0Flavor;
  const explicitFlavor =
    safeStr(card.flavor_name) ||
    safeStr(card.flavorName) ||
    safeStr(card.FlavorName) ||
    combinedFaceFlavor;

  const face0Printed = safeStr(card.card_faces?.[0]?.printed_name) || safeStr(card.card_faces?.[0]?.printedName);
  const face1Printed = safeStr(card.card_faces?.[1]?.printed_name) || safeStr(card.card_faces?.[1]?.printedName);
  const combinedFacePrinted = face0Printed && face1Printed ? `${face0Printed} // ${face1Printed}` : face0Printed;
  const explicitPrinted =
    safeStr(card.printed_name) ||
    safeStr(card.printedName) ||
    safeStr(card.PrintedName) ||
    combinedFacePrinted;

  const rawLower = rawName.toLowerCase();
  const rawFrontLower = rawLower.split(/\s*\/\/\s*/)[0].trim();

  // Guard against legacy scanner saves that copied a single-title `printed_name` into `flavor_name` identically
  const explicitFlavorLower = explicitFlavor.toLowerCase();
  const explicitFlavorFrontLower = explicitFlavorLower.split(/\s*\/\/\s*/)[0].trim();
  const isLegacySingleTitleMirror = Boolean(
    explicitPrinted &&
    explicitFlavor &&
    explicitPrinted.toLowerCase() === explicitFlavorLower &&
    (SINGLE_TITLE_UB_TO_ORACLE[explicitFlavorLower] || SINGLE_TITLE_UB_TO_ORACLE[explicitFlavorFrontLower])
  );

  // 1. Flavor-name skins WITH a subtitle bar (e.g. SLD #1040 "The Ball" -> subtitle "Fellwar Stone", Godzilla, Dracula):
  //    List and sort under the official Oracle name, displaying the flavor title in the subtitle ("aka The Ball").
  if (explicitFlavor && !isLegacySingleTitleMirror && explicitFlavorLower !== rawLower) {
    const resolvedOracle = FLAVOR_NAME_TO_ORACLE[rawLower] || FLAVOR_NAME_TO_ORACLE[rawFrontLower] || getCanonicalCardName(rawName) || rawName;
    return {
      actualName: resolvedOracle,
      displayName: resolvedOracle,
      oracleName: resolvedOracle,
      unofficialName: explicitFlavor,
      hasAlternateName: true,
      isFlavorVariant: true,
      subtitle: `aka ${explicitFlavor}`,
    };
  }

  // 2. Single-title printings WITHOUT a subtitle bar (Scryfall `printed_name`, e.g. "E. Honda, Sumo Champion"):
  //    List and sort under the printed single title, with "as <Oracle Name>" as subtitle.
  //    EXCEPTION: Digital-only reskins (e.g. Through the Omenpaths `om1`/`omb` like "Ademi of the Silkchutes"
  //    for "Spectacular Spider-Man") must display their real paper Oracle name instead of the digital reskin name.
  const isDigitalReskinPrinting = Boolean(
    card.digital === true ||
    card.digital === 'true' ||
    setCode === 'om1' ||
    setCode === 'omb' ||
    /^y[a-z0-9]{2,3}$/i.test(setCode) ||
    (Array.isArray(card.games) && card.games.length > 0 && !card.games.includes('paper')) ||
    /\bthrough the omenpaths\b/i.test(safeStr(card.set_name) || safeStr(card.setName))
  );

  if (explicitPrinted && explicitPrinted.toLowerCase() !== rawLower && !isDigitalReskinPrinting) {
    const printedLower = explicitPrinted.toLowerCase();
    const printedFrontLower = printedLower.split(/\s*\/\/\s*/)[0].trim();
    if (FLAVOR_NAME_TO_ORACLE[printedLower] || FLAVOR_NAME_TO_ORACLE[printedFrontLower]) {
      const resolvedOracle = FLAVOR_NAME_TO_ORACLE[printedLower] || FLAVOR_NAME_TO_ORACLE[printedFrontLower] || rawName;
      return {
        actualName: resolvedOracle,
        displayName: resolvedOracle,
        oracleName: resolvedOracle,
        unofficialName: explicitPrinted,
        hasAlternateName: true,
        isFlavorVariant: true,
        subtitle: `aka ${explicitPrinted}`,
      };
    }
    return {
      actualName: explicitPrinted,
      displayName: explicitPrinted,
      oracleName: rawName,
      unofficialName: explicitPrinted,
      hasAlternateName: true,
      isFlavorVariant: false,
      subtitle: `as ${rawName}`,
    };
  }

  // Check canonical alias / reversible card
  const canonical = getCanonicalCardName(rawName);
  if (canonical && canonical.toLowerCase() !== rawLower) {
    return {
      actualName: canonical,
      displayName: canonical,
      oracleName: canonical,
      hasAlternateName: false,
    };
  }

  // Check if rawName itself was saved as a known flavor-name skin (e.g. "The Ball", "Godzilla, King of the Monsters", "Count Dracula")
  if (FLAVOR_NAME_TO_ORACLE[rawLower] || FLAVOR_NAME_TO_ORACLE[rawFrontLower]) {
    const oracleName = FLAVOR_NAME_TO_ORACLE[rawLower] || FLAVOR_NAME_TO_ORACLE[rawFrontLower];
    return {
      actualName: oracleName,
      displayName: oracleName,
      oracleName,
      unofficialName: rawName,
      hasAlternateName: true,
      isFlavorVariant: true,
      subtitle: `aka ${rawName}`,
    };
  }

  // Check if rawName is a known single-title unofficial/crossover name (e.g. "E. Honda, Sumo Champion")
  if (SINGLE_TITLE_UB_TO_ORACLE[rawLower] || SINGLE_TITLE_UB_TO_ORACLE[rawFrontLower]) {
    const oracleName = SINGLE_TITLE_UB_TO_ORACLE[rawLower] || SINGLE_TITLE_UB_TO_ORACLE[rawFrontLower];
    return {
      actualName: rawName,
      displayName: rawName,
      oracleName,
      unofficialName: rawName,
      hasAlternateName: true,
      isFlavorVariant: false,
      subtitle: `as ${oracleName}`,
    };
  }

  // Check if rawName is a known Oracle name with a crossover counterpart in SLD or special promo
  if (ORACLE_TO_UNOFFICIAL[rawLower] || ORACLE_TO_UNOFFICIAL[rawFrontLower]) {
    const unofficial = ORACLE_TO_UNOFFICIAL[rawLower] || ORACLE_TO_UNOFFICIAL[rawFrontLower];
    const isSingleTitleSld = setCode === 'sld' && Boolean(
      SINGLE_TITLE_ORACLE_TO_UNOFFICIAL[rawLower] || SINGLE_TITLE_ORACLE_TO_UNOFFICIAL[rawFrontLower]
    );
    // Only single-title Secret Lair printings (no subtitle bar) display under the unofficial title
    if (isSingleTitleSld) {
      return {
        actualName: unofficial,
        displayName: unofficial,
        oracleName: rawName,
        unofficialName: unofficial,
        hasAlternateName: true,
        isFlavorVariant: false,
        subtitle: `as ${rawName}`,
      };
    }
    // Otherwise list under official name with alternate note
    return {
      actualName: rawName,
      displayName: rawName,
      oracleName: rawName,
      unofficialName: unofficial,
      hasAlternateName: true,
      isFlavorVariant: true,
      subtitle: `aka ${unofficial}`,
    };
  }

  // Standard MTG card without alternate name
  return {
    actualName: rawName,
    displayName: rawName,
    oracleName: rawName,
    hasAlternateName: false,
  };
}

/**
 * Returns all lowercase search / match tokens for a card, ensuring collection lookups
 * and deck validations treat "Xenk, Paladin Unbroken" and "Rashel, Fist of Torm" as the exact same card.
 */
export function getAllCardMatchNames(card: any): string[] {
  if (!card) return [];
  const names = getCardNames(card);
  const result = new Set<string>();

  const addVariants = (str: string) => {
    if (!str || typeof str !== 'string') return;
    const lower = str.toLowerCase().trim();
    if (!lower) return;
    result.add(lower);

    // Front face of split/DFC/reversible
    const cleanFront = lower.split('//')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim();
    if (cleanFront) result.add(cleanFront);

    // Normalized quotes
    const normQuotes = normalizeCardQuotes(lower).toLowerCase();
    if (normQuotes) result.add(normQuotes);

    const normQuotesFront = normalizeCardQuotes(cleanFront).toLowerCase();
    if (normQuotesFront) result.add(normQuotesFront);

    // Single-quote normalization
    const singleQuotes = lower.replace(/[\u2018\u2019\u201A\u201B\u2032\u2035`"]/g, "'");
    result.add(singleQuotes);

    // Stripped quotes altogether
    const stripQuotes = stripCardQuotes(lower).toLowerCase();
    if (stripQuotes) result.add(stripQuotes);

    const cleanFrontStripQuotes = stripCardQuotes(cleanFront).toLowerCase();
    if (cleanFrontStripQuotes) result.add(cleanFrontStripQuotes);

    // Comma variations with quotes:
    // e.g. "kongming, \"sleeping dragon\"" <-> "kongming \"sleeping dragon\""
    if (lower.includes('"')) {
      result.add(lower.replace(/,\s*"/g, ' "'));
      result.add(lower.replace(/([a-zA-Z0-9])\s*"/g, '$1, "'));
    }

    // Check canonical alias
    const canonical = getCanonicalCardName(lower);
    if (canonical && canonical.toLowerCase() !== lower) {
      const canLower = canonical.toLowerCase();
      result.add(canLower);
      const canStrip = stripCardQuotes(canLower).toLowerCase();
      if (canStrip) result.add(canStrip);
    }

    // Dot variations: e.g. "rumors of my death..." <-> "rumors of my death . . ."
    if (lower.includes('...')) {
      result.add(lower.replace(/\.{3,}/g, '. . .'));
    }
    if (lower.includes('. . .')) {
      result.add(lower.replace(/\.\s*\.\s*\./g, '...'));
    }
  };

  addVariants(names.actualName);
  addVariants(names.oracleName);
  if (names.unofficialName) {
    addVariants(names.unofficialName);
  }

  const rawName = card.name || card.Name;
  if (rawName) addVariants(rawName);

  return Array.from(result);
}

/**
 * Reusable component to render card titles in the collection, binder, and deck builder.
 * If the card has an unofficial / alternate name, prominently displays the actual card name
 * alongside its official rules / Oracle name (e.g. "Xenk, Paladin Unbroken" as "Rashel, Fist of Torm").
 */
export const CardNameDisplay: React.FC<{
  card: any;
  className?: string;
  subtitleClassName?: string;
  onClick?: () => void;
  title?: string;
}> = ({
  card,
  className = '',
  subtitleClassName = '',
  onClick,
  title,
}) => {
  const names = getCardNames(card);

  return (
    <div className="flex flex-col min-w-0" title={title}>
      <span
        onClick={onClick}
        className={className}
      >
        {names.actualName}
      </span>
      {names.hasAlternateName && names.subtitle && (
        <span className={`text-[10px] text-slate-400 italic truncate block leading-tight ${subtitleClassName}`}>
          {names.subtitle}
        </span>
      )}
    </div>
  );
};
