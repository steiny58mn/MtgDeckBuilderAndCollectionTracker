import { ScryfallCard, CollectionCard } from '../types/mtg';
import { UNOFFICIAL_TO_ORACLE, ORACLE_TO_UNOFFICIAL } from './cardNameUtils';

/**
 * Normalizes collector number by stripping leading zeroes, trimming, and lowercasing.
 * E.g., '0014' -> '14', '031' -> '31', '031a' -> '31a', '#045' -> '45', '★ 429' -> '429'.
 */
export function normalizeCollectorNumber(num?: string | number | null): string {
  if (num === undefined || num === null) return '';
  const str = String(num).trim().toLowerCase().replace(/^[#\s★\*\.e•\-]+/, '');
  // Strip leading zeroes for digits or digits followed by a letter (e.g. 0014 -> 14, 031a -> 31a)
  return str.replace(/^0+([0-9]+[a-z]?)$/i, '$1');
}

/**
 * Normalizes set code (e.g. 'ONC', ' onc ' -> 'onc').
 */
export function normalizeSetCode(set?: string | null): string {
  if (!set) return '';
  return String(set).trim().toLowerCase();
}

/**
 * Normalizes card name by trimming, lowercasing, and collapsing whitespace.
 */
export function normalizeCardName(name?: string | null): string {
  if (!name) return '';
  return String(name).trim().toLowerCase().replace(/\s+/g, ' ');
}

function isUuidString(str?: string | null): boolean {
  if (!str || typeof str !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
}

// Precomputed O(1) lookup structures for crossover / alternate card names
const STRIPPED_UNOFFICIAL_TO_ORACLE = new Map<string, string>();
const STRIPPED_ORACLE_SET = new Set<string>();
const TOKEN_TO_UNOFFICIAL_ENTRIES = new Map<string, Array<{ tokens: string[]; oracleNorm: string }>>();
const canonicalNameCache = new Map<string, string>();
const MAX_CANONICAL_CACHE_SIZE = 20000;

for (const [unofficial, oracle] of Object.entries(UNOFFICIAL_TO_ORACLE)) {
  const oracleNorm = normalizeCardName(oracle);
  const stripped = unofficial.replace(/[^a-z0-9]/g, '');
  if (stripped && !STRIPPED_UNOFFICIAL_TO_ORACLE.has(stripped)) {
    STRIPPED_UNOFFICIAL_TO_ORACLE.set(stripped, oracleNorm);
  }
  const uTokens = unofficial.split(/[\s,]+/).filter((t) => t.length >= 3);
  if (uTokens.length >= 2) {
    const entry = { tokens: uTokens, oracleNorm };
    for (const token of uTokens) {
      let list = TOKEN_TO_UNOFFICIAL_ENTRIES.get(token);
      if (!list) {
        list = [];
        TOKEN_TO_UNOFFICIAL_ENTRIES.set(token, list);
      }
      list.push(entry);
    }
  }
}

for (const oracle of Object.keys(ORACLE_TO_UNOFFICIAL)) {
  const stripped = oracle.replace(/[^a-z0-9]/g, '');
  if (stripped) {
    STRIPPED_ORACLE_SET.add(stripped);
  }
}

/**
 * Resolves the canonical Oracle name for crossover / alternate MTG cards
 * (e.g. "Ryu, World Warrior" -> "Vikya, Scorching Stalwart", "Rick, Steadfast Leader" -> "Greymond, Avacyn's Stalwart").
 * Robust against minor punctuation or OCR token variations (e.g. "Ryu, WOrld Warrior").
 * Uses precomputed lookup maps and memoization for O(1) average-case performance.
 */
export function resolveCanonicalName(name?: string | null): string {
  const norm = normalizeCardName(name);
  if (!norm) return '';

  const cached = canonicalNameCache.get(norm);
  if (cached !== undefined) return cached;

  let resolved = norm;

  if (UNOFFICIAL_TO_ORACLE[norm]) {
    resolved = normalizeCardName(UNOFFICIAL_TO_ORACLE[norm]);
  } else if (ORACLE_TO_UNOFFICIAL[norm]) {
    resolved = norm;
  } else {
    const stripped = norm.replace(/[^a-z0-9]/g, '');
    const strippedMatch = STRIPPED_UNOFFICIAL_TO_ORACLE.get(stripped);
    if (strippedMatch) {
      resolved = strippedMatch;
    } else if (STRIPPED_ORACLE_SET.has(stripped)) {
      resolved = norm;
    } else {
      // Token-level overlap for OCR typos (only inspect entries sharing at least one token)
      const tokens = norm.split(/[\s,]+/).filter((t) => t.length >= 3);
      if (tokens.length >= 2) {
        let checked: Set<{ tokens: string[]; oracleNorm: string }> | null = null;
        outer: for (const tok of tokens) {
          const candidates = TOKEN_TO_UNOFFICIAL_ENTRIES.get(tok);
          if (!candidates) continue;
          for (const entry of candidates) {
            if (!checked) checked = new Set();
            if (checked.has(entry)) continue;
            checked.add(entry);

            let matchCount = 0;
            for (const t of tokens) {
              if (entry.tokens.includes(t)) matchCount++;
            }
            if (matchCount >= Math.min(tokens.length, entry.tokens.length) && matchCount >= 2) {
              resolved = entry.oracleNorm;
              break outer;
            }
          }
        }
      }
    }
  }

  if (canonicalNameCache.size >= MAX_CANONICAL_CACHE_SIZE) {
    canonicalNameCache.clear();
  }
  canonicalNameCache.set(norm, resolved);
  return resolved;
}

/**
 * Determines whether two cards represent the EXACT SAME MTG printing version and finish.
 * Matches on:
 * 1. Finish: isFoil (foil vs regular)
 * 2. Version:
 *    - Scryfall printing ID (if present and valid UUID on both), OR
 *    - Normalized Name / Canonical Crossover Name + Normalized Set Code + Normalized Collector Number
 */
export function isSameCardVersionAndFinish(cardA: any, cardB: any): boolean {
  if (!cardA || !cardB) return false;

  // 1. Finish comparison: Foil vs Regular
  const foilA = Boolean(cardA.isFoil ?? cardA.foil ?? cardA.is_foil);
  const foilB = Boolean(cardB.isFoil ?? cardB.foil ?? cardB.is_foil);
  if (foilA !== foilB) return false;

  // 2. Direct Scryfall ID comparison (if both have valid Scryfall UUIDs)
  const scryA = String(cardA.scryfallId || cardA.scryfall_id || (isUuidString(cardA.id) ? cardA.id : '')).trim().toLowerCase();
  const scryB = String(cardB.scryfallId || cardB.scryfall_id || (isUuidString(cardB.id) ? cardB.id : '')).trim().toLowerCase();
  if (scryA && scryB) {
    return scryA === scryB;
  }

  // 3. Fast set code & collector number rejection before name resolution
  const setA = normalizeSetCode(cardA.set);
  const setB = normalizeSetCode(cardB.set);
  if (setA && setB && setA !== setB) {
    return false;
  }

  const numA = normalizeCollectorNumber(cardA.collectorNumber ?? cardA.collector_number);
  const numB = normalizeCollectorNumber(cardB.collectorNumber ?? cardB.collector_number);
  if (numA && numB && numA !== numB) {
    return false;
  }

  // 4. Name comparison (supporting printed names, flavor names, and crossover aliases)
  const nameA = normalizeCardName(cardA.name);
  const nameB = normalizeCardName(cardB.name);
  const printA = normalizeCardName(cardA.printed_name || cardA.printedName || cardA.flavor_name || cardA.flavorName);
  const printB = normalizeCardName(cardB.printed_name || cardB.printedName || cardB.flavor_name || cardB.flavorName);

  let namesMatch = false;
  if (nameA && nameB && nameA === nameB) {
    namesMatch = true;
  } else {
    const canonA = resolveCanonicalName(nameA) || resolveCanonicalName(printA);
    const canonB = resolveCanonicalName(nameB) || resolveCanonicalName(printB);
    namesMatch =
      nameA === nameB ||
      canonA === canonB ||
      Boolean(printA && (printA === nameB || printA === printB || resolveCanonicalName(printA) === canonB)) ||
      Boolean(printB && (printB === nameA || printB === printA || resolveCanonicalName(printB) === canonA));
  }

  if (nameA && nameB && !namesMatch) {
    return false;
  }

  // 5. Collector number already verified equal if both present
  if (numA && numB) {
    return true;
  }

  // If set and name match and at least one is missing collector number:
  return Boolean(namesMatch && setA === setB);
}

/**
 * Determines whether two cards represent the EXACT SAME MTG printing (ignoring foil/non-foil finish).
 * Never falls back to matching different printings that only share a card name.
 */
export function isSameCardPrinting(cardA: any, cardB: any): boolean {
  if (!cardA || !cardB) return false;

  const scryA = String(cardA.scryfallId || cardA.scryfall_id || (isUuidString(cardA.id) ? cardA.id : '')).trim().toLowerCase();
  const scryB = String(cardB.scryfallId || cardB.scryfall_id || (isUuidString(cardB.id) ? cardB.id : '')).trim().toLowerCase();
  if (scryA && scryB) {
    return scryA === scryB;
  }

  const setA = normalizeSetCode(cardA.set);
  const setB = normalizeSetCode(cardB.set);
  const numA = normalizeCollectorNumber(cardA.collectorNumber ?? cardA.collector_number);
  const numB = normalizeCollectorNumber(cardB.collectorNumber ?? cardB.collector_number);

  if (setA && setB && numA && numB) {
    return setA === setB && numA === numB;
  }

  return false;
}

export interface BinderPrintingCounts {
  total: number;
  nonFoil: number;
  foil: number;
}

export interface BinderPrintingCountIndex {
  byScryfallId: Map<string, { nonFoil: number; foil: number }>;
  bySetNumNoUuid: Map<string, { nonFoil: number; foil: number }>;
  bySetNumAll: Map<string, { nonFoil: number; foil: number }>;
}

const ZERO_BINDER_COUNTS: BinderPrintingCounts = { total: 0, nonFoil: 0, foil: 0 };

/**
 * Builds an O(1) lookup index of printing counts for a specific binder,
 * matching the exact semantics of isSameCardPrinting / getBinderPrintingCounts.
 */
export function buildBinderPrintingCountIndex(
  collectionCards: CollectionCard[],
  targetBinderId: string
): BinderPrintingCountIndex {
  const byScryfallId = new Map<string, { nonFoil: number; foil: number }>();
  const bySetNumNoUuid = new Map<string, { nonFoil: number; foil: number }>();
  const bySetNumAll = new Map<string, { nonFoil: number; foil: number }>();

  if (!Array.isArray(collectionCards) || collectionCards.length === 0) {
    return { byScryfallId, bySetNumNoUuid, bySetNumAll };
  }

  const addToMap = (map: Map<string, { nonFoil: number; foil: number }>, key: string, qty: number, isFoil: boolean) => {
    let entry = map.get(key);
    if (!entry) {
      entry = { nonFoil: 0, foil: 0 };
      map.set(key, entry);
    }
    if (isFoil) {
      entry.foil += qty;
    } else {
      entry.nonFoil += qty;
    }
  };

  for (let i = 0; i < collectionCards.length; i++) {
    const c = collectionCards[i];
    if (!c) continue;
    if ((c.binderId || 'binder-main') !== targetBinderId) continue;

    const qty = typeof c.quantity === 'number' && c.quantity > 0 ? c.quantity : 1;
    const isFoil = Boolean(c.isFoil);
    const rawScry = c.scryfallId || (c as any).scryfall_id || (isUuidString(c.id) ? c.id : '');
    const scryId = rawScry ? String(rawScry).trim().toLowerCase() : '';
    const set = normalizeSetCode(c.set);
    const num = normalizeCollectorNumber(c.collectorNumber ?? (c as any).collector_number);
    const setNumKey = set && num ? `${set}::${num}` : '';

    if (scryId) {
      addToMap(byScryfallId, scryId, qty, isFoil);
    } else if (setNumKey) {
      addToMap(bySetNumNoUuid, setNumKey, qty, isFoil);
    }

    if (setNumKey) {
      addToMap(bySetNumAll, setNumKey, qty, isFoil);
    }
  }

  return { byScryfallId, bySetNumNoUuid, bySetNumAll };
}

/**
 * Looks up printing counts in O(1) time from a precomputed BinderPrintingCountIndex.
 */
export function lookupBinderPrintingCounts(
  index: BinderPrintingCountIndex,
  card: any
): BinderPrintingCounts {
  if (!card) return ZERO_BINDER_COUNTS;

  const rawScry = card.scryfallId || card.scryfall_id || (isUuidString(card.id) ? card.id : '');
  const scryId = rawScry ? String(rawScry).trim().toLowerCase() : '';
  const set = normalizeSetCode(card.set);
  const num = normalizeCollectorNumber(card.collectorNumber ?? card.collector_number);
  const setNumKey = set && num ? `${set}::${num}` : '';

  if (scryId) {
    const scryEntry = index.byScryfallId.get(scryId);
    const fallbackEntry = setNumKey ? index.bySetNumNoUuid.get(setNumKey) : undefined;
    if (!scryEntry && !fallbackEntry) return ZERO_BINDER_COUNTS;
    const nonFoil = (scryEntry?.nonFoil || 0) + (fallbackEntry?.nonFoil || 0);
    const foil = (scryEntry?.foil || 0) + (fallbackEntry?.foil || 0);
    return { total: nonFoil + foil, nonFoil, foil };
  }

  if (setNumKey) {
    const entry = index.bySetNumAll.get(setNumKey);
    if (!entry) return ZERO_BINDER_COUNTS;
    return { total: entry.nonFoil + entry.foil, nonFoil: entry.nonFoil, foil: entry.foil };
  }

  return ZERO_BINDER_COUNTS;
}

/**
 * Counts how many copies of a SPECIFIC card printing are in a given binder,
 * broken down into non-foil, foil, and total counts.
 */
export function getBinderPrintingCounts(
  collectionCards: CollectionCard[],
  targetBinderId: string,
  card: any
): { total: number; nonFoil: number; foil: number } {
  if (!card || !Array.isArray(collectionCards) || collectionCards.length === 0) {
    return { total: 0, nonFoil: 0, foil: 0 };
  }

  let nonFoil = 0;
  let foil = 0;

  for (const c of collectionCards) {
    if (!c) continue;
    if ((c.binderId || 'binder-main') !== targetBinderId) continue;
    if (!isSameCardPrinting(c, card)) continue;
    const qty = typeof c.quantity === 'number' && c.quantity > 0 ? c.quantity : 1;
    if (c.isFoil) {
      foil += qty;
    } else {
      nonFoil += qty;
    }
  }

  return { total: nonFoil + foil, nonFoil, foil };
}

/**
 * Generates a stable key for grouping and combining cards by their version and finish.
 */
export function getCardVersionAndFinishKey(card: any): string {
  if (!card) return '';
  const finish = Boolean(card.isFoil ?? card.foil) ? 'foil' : 'nonfoil';
  const name = resolveCanonicalName(card.name) || normalizeCardName(card.name);
  const set = normalizeSetCode(card.set);
  const num = normalizeCollectorNumber(card.collectorNumber ?? card.collector_number);
  const scryId = String(card.scryfallId || (isUuidString(card.id) ? card.id : '')).trim().toLowerCase();

  const versionPart = (set && num) ? `${set}:${num}` : (scryId || `${set}:unknown`);
  return `${name}::${versionPart}::${finish}`;
}

/**
 * Combines any collection cards that are listed individually into one entry per version & finish.
 * Adds their quantities together, preserving stable identifiers and richer metadata.
 * Runs in O(N) average time using indexed Maps instead of O(N^2) linear scans.
 */
export function combineCollectionCards(cards: CollectionCard[]): CollectionCard[] {
  if (!Array.isArray(cards) || cards.length <= 1) return cards || [];

  const result: CollectionCard[] = [];
  const byScryfallKey = new Map<string, number>();
  const byPrintingKey = new Map<string, number>();
  const byNameBucket = new Map<string, number[]>();
  const unnamedBucket: number[] = [];

  for (const card of cards) {
    if (!card) continue;
    const qty = typeof card.quantity === 'number' && card.quantity > 0 ? card.quantity : 1;
    const binderId = card.binderId || 'binder-main';
    const isFoil = Boolean(card.isFoil);
    const finishKey = isFoil ? '1' : '0';
    const scryId = String(card.scryfallId || (card as any).scryfall_id || (isUuidString(card.id) ? card.id : '')).trim().toLowerCase();
    const set = normalizeSetCode(card.set);
    const num = normalizeCollectorNumber(card.collectorNumber ?? (card as any).collector_number);
    const nameNorm = normalizeCardName(card.name);
    const printNorm = normalizeCardName(card.printed_name || card.printedName || card.flavor_name || card.flavorName);
    const canonName = resolveCanonicalName(nameNorm) || resolveCanonicalName(printNorm);
    const canonPrint = printNorm ? resolveCanonicalName(printNorm) : '';

    const scryMapKey = scryId ? `${binderId}::${finishKey}::${scryId}` : '';
    const printingMapKey = (canonName && set && num) ? `${binderId}::${finishKey}::${canonName}::${set}::${num}` : '';

    let existingIdx = -1;

    // 1. O(1) lookup by Scryfall ID + binder + finish
    if (scryMapKey) {
      const idx = byScryfallKey.get(scryMapKey);
      if (idx !== undefined) existingIdx = idx;
    }

    // 2. O(1) lookup by canonical name + set + collector number + binder + finish
    if (existingIdx < 0 && printingMapKey) {
      const idx = byPrintingKey.get(printingMapKey);
      if (idx !== undefined) existingIdx = idx;
    }

    // 3. Tiny bucket fallback (only other printings of the exact same card name in the same binder/finish)
    if (existingIdx < 0) {
      const bucketKeys: string[] = [];
      if (canonName) bucketKeys.push(`${binderId}::${finishKey}::${canonName}`);
      if (canonPrint && canonPrint !== canonName) bucketKeys.push(`${binderId}::${finishKey}::${canonPrint}`);

      for (const bk of bucketKeys) {
        const bucket = byNameBucket.get(bk);
        if (!bucket) continue;
        for (const idx of bucket) {
          if (isSameCardVersionAndFinish(result[idx], card)) {
            existingIdx = idx;
            break;
          }
        }
        if (existingIdx >= 0) break;
      }

      if (existingIdx < 0 && !canonName && unnamedBucket.length > 0) {
        for (const idx of unnamedBucket) {
          if ((result[idx].binderId || 'binder-main') === binderId && isSameCardVersionAndFinish(result[idx], card)) {
            existingIdx = idx;
            break;
          }
        }
      }
    }

    if (existingIdx >= 0) {
      const existing = result[existingIdx];
      const merged: CollectionCard = {
        ...existing,
        ...card,
        id: existing.id, // preserve stable primary card id
        binderId,
        quantity: (existing.quantity || 1) + qty,
        scryfallId: existing.scryfallId || card.scryfallId,
        imageUrl: existing.imageUrl || card.imageUrl,
        currentPriceUsd: existing.currentPriceUsd ?? card.currentPriceUsd,
        acquiredPrice: existing.acquiredPrice ?? card.acquiredPrice,
        addedAt: Math.max(existing.addedAt || 0, card.addedAt || 0),
        condition: existing.condition || card.condition || 'NM',
        isFoil: Boolean(existing.isFoil || card.isFoil),
      };
      result[existingIdx] = merged;
      if (scryMapKey && !byScryfallKey.has(scryMapKey)) byScryfallKey.set(scryMapKey, existingIdx);
      if (printingMapKey && !byPrintingKey.has(printingMapKey)) byPrintingKey.set(printingMapKey, existingIdx);
    } else {
      const newIdx = result.length;
      result.push({
        ...card,
        binderId,
        quantity: qty,
        isFoil,
      });

      if (scryMapKey) byScryfallKey.set(scryMapKey, newIdx);
      if (printingMapKey) byPrintingKey.set(printingMapKey, newIdx);

      if (canonName) {
        const bk = `${binderId}::${finishKey}::${canonName}`;
        let bucket = byNameBucket.get(bk);
        if (!bucket) {
          bucket = [];
          byNameBucket.set(bk, bucket);
        }
        bucket.push(newIdx);
      } else {
        unnamedBucket.push(newIdx);
      }

      if (canonPrint && canonPrint !== canonName) {
        const bk = `${binderId}::${finishKey}::${canonPrint}`;
        let bucket = byNameBucket.get(bk);
        if (!bucket) {
          bucket = [];
          byNameBucket.set(bk, bucket);
        }
        bucket.push(newIdx);
      }
    }
  }

  return result;
}

/**
 * Combines any batch scanned cards that have the same version and finish,
 * merging their quantities into one entry.
 */
export function combineBatchScannedCards<T extends { card: any; isFoil: boolean; quantity?: number; timestamp?: number; scanEngine?: any }>(
  batchCards: T[]
): T[] {
  if (!Array.isArray(batchCards) || batchCards.length <= 1) return batchCards || [];

  const result: T[] = [];
  const byScryfallKey = new Map<string, number>();
  const byNameBucket = new Map<string, number[]>();

  for (const item of batchCards) {
    if (!item || !item.card) continue;
    const qty = typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
    const finishKey = item.isFoil ? '1' : '0';
    const scryId = String(item.card.scryfallId || item.card.scryfall_id || (isUuidString(item.card.id) ? item.card.id : '')).trim().toLowerCase();
    const scryMapKey = scryId ? `${finishKey}::${scryId}` : '';
    const canonName = resolveCanonicalName(item.card.name);
    const bucketKey = `${finishKey}::${canonName}`;

    let existingIdx = -1;
    if (scryMapKey) {
      const idx = byScryfallKey.get(scryMapKey);
      if (idx !== undefined) existingIdx = idx;
    }

    if (existingIdx < 0) {
      const bucket = byNameBucket.get(bucketKey);
      if (bucket) {
        for (const idx of bucket) {
          if (
            isSameCardVersionAndFinish(
              { ...result[idx].card, isFoil: result[idx].isFoil },
              { ...item.card, isFoil: item.isFoil }
            )
          ) {
            existingIdx = idx;
            break;
          }
        }
      }
    }

    if (existingIdx >= 0) {
      const existing = result[existingIdx];
      result[existingIdx] = {
        ...existing,
        quantity: (existing.quantity || 1) + qty,
        timestamp: Math.max(existing.timestamp || 0, item.timestamp || 0),
        scanEngine: item.scanEngine || existing.scanEngine,
      };
      if (scryMapKey && !byScryfallKey.has(scryMapKey)) byScryfallKey.set(scryMapKey, existingIdx);
    } else {
      const newIdx = result.length;
      result.push({
        ...item,
        quantity: qty,
      });
      if (scryMapKey) byScryfallKey.set(scryMapKey, newIdx);
      let bucket = byNameBucket.get(bucketKey);
      if (!bucket) {
        bucket = [];
        byNameBucket.set(bucketKey, bucket);
      }
      bucket.push(newIdx);
    }
  }

  return result;
}

/**
 * Set codes for digital-only / Magic Online / MTG Arena exclusive sets
 * (sourced from Scryfall /sets where digital === true).
 */
export const DIGITAL_ONLY_SET_CODES = new Set([
  // MTG Arena Universes Within / Through the Omenpaths (e.g. Spider-Man Arena reskins like Ademi of the Silkchutes)
  'om1', 'omb',
  // MTG Arena Alchemy sets
  'y22', 'y23', 'y24', 'y25', 'y26', 'ye22', 'ye23', 'ye24',
  'ymid', 'yneo', 'ysnc', 'ydmu', 'ybro', 'yone', 'ywoe', 'ylci', 'ymkm',
  'yotj', 'yblb', 'ydsk', 'yfdn', 'ydft', 'ytdm', 'yeoe', 'yecl', 'ysos', 'yfra',
  'hbg',
  // MTG Arena Remastered, Anthologies, Pioneer Masters, Jumpstart Exclusives, NPE
  'pio', 'pa1', 'aa1', 'aa2', 'aa3', 'aa4',
  'akr', 'klr', 'sir', 'sis', 'ea1', 'ea2', 'ea3', 'j21', 'ajmp',
  'ha1', 'ha2', 'ha3', 'ha4', 'ha5', 'ha6', 'ha7',
  'anb', 'ana', 'xana', 'oana', 'pana', 'arena',
  // Magic Online (MTGO) & legacy digital-only sets
  'vma', 'me1', 'me2', 'me3', 'me4', 'tpr', 'pmo', 'pmoa', 'pmodo', 'mpr', 'pala',
  'pz1', 'pz2', 'td0', 'td2', 'prm', 'mtgo',
  'pw21', 'pw22', 'pw23', 'pw24',
  'rmh1', 'psdg', 'past', 'hjps', 'pnat', 'phead',
]);

/**
 * Keywords in set names that indicate digital/online-only sets.
 */
const DIGITAL_SET_NAME_REGEX = /\b(through the omenpaths|pioneer masters|pioneer anthology|arena anthology|arena beginner|arena new player|mtg arena|jumpstart:\s*historic horizons|jumpstart arena|shadows of the past|magic online|mtgo|vintage masters|tempest remastered|masters edition|alchemy|vanguard|treasure chest|digital promo|amonkhet remastered|kaladesh remastered|shadows over innistrad remastered|historic anthology|explorer anthology|sega dreamcast|astral cards)\b/i;

/**
 * Returns true if a Scryfall card or printing is digital-only / Magic Online / Arena exclusive.
 */
export function isDigitalOnlyCard(card: any): boolean {
  if (!card) return false;

  // 1. Scryfall digital boolean flag
  if (card.digital === true || card.digital === 'true' || card.card_faces?.[0]?.digital === true) {
    return true;
  }

  // 2. Available games array check (must include 'paper' to be physical)
  if (Array.isArray(card.games) && card.games.length > 0) {
    if (!card.games.includes('paper')) return true;
  }

  // 3. Set type check
  const setType = (card.set_type || card.setType || '').toLowerCase();
  if (setType === 'online' || setType === 'vanguard' || setType === 'alchemy' || setType === 'treasure_chest') {
    return true;
  }

  // 4. Set code check (explicit digital set codes + Alchemy y-prefixed set codes)
  const setCode = (card.set || card.set_code || card.setCode || '').toLowerCase().trim();
  if (setCode && (DIGITAL_ONLY_SET_CODES.has(setCode) || /^y[a-z0-9]{2,3}$/i.test(setCode))) {
    return true;
  }

  // 5. Set name check
  const setName = (card.set_name || card.setName || '').toLowerCase();
  if (setName && DIGITAL_SET_NAME_REGEX.test(setName)) {
    return true;
  }

  return false;
}

/**
 * Filters an array of Scryfall cards or prints to include ONLY physical paper cards.
 */
export function filterPaperCardsOnly<T = ScryfallCard>(cards: T[]): T[] {
  if (!Array.isArray(cards)) return [];
  return cards.filter((c) => !isDigitalOnlyCard(c));
}

/**
 * Returns ONLY physical paper cards when at least one paper version exists;
 * falls back to returning the digital-only cards ONLY when zero paper versions exist.
 */
export function filterPaperOrDigitalOnlyFallback<T = ScryfallCard>(cards: T[]): T[] {
  if (!Array.isArray(cards) || cards.length === 0) return [];
  const paper = cards.filter((c) => !isDigitalOnlyCard(c));
  return paper.length > 0 ? paper : cards;
}

const PREFERRED_PAPER_SET_TYPES = new Set([
  'expansion',
  'core',
  'commander',
  'masters',
  'draft_innovation',
  'starter',
  'funny',
  'box',
  'duel_deck',
  'planechase',
  'archenemy',
  'from_the_vault',
  'spellbook',
  'arsenal',
]);

/**
 * Picks the best canonical physical paper printing from a list of printings.
 * Prefers main/regular paper sets over promos/inserts, standard art with images,
 * canonical names (no alternate printed/flavor skin), and lowest base collector number.
 */
export function pickPreferredPaperPrinting<T = ScryfallCard>(prints: T[]): T | null {
  const paper = filterPaperCardsOnly(prints);
  if (paper.length === 0) return null;

  const scorePrint = (p: any): [number, number, number, number, number] => {
    const setType = String(p?.set_type || p?.setType || '').toLowerCase();
    const isMainSet = PREFERRED_PAPER_SET_TYPES.has(setType) ? 0 : (setType === '' ? 1 : 2);
    const hasImg = Boolean(p?.image_uris?.normal || p?.card_faces?.[0]?.image_uris?.normal || p?.imageUrl) ? 0 : 1;
    const hasAltSkin = Boolean(p?.printed_name || p?.printedName || p?.flavor_name || p?.flavorName) ? 1 : 0;
    const promoTypes = Array.isArray(p?.promo_types) ? p.promo_types : [];
    const isPromoVariant = promoTypes.length > 0 ? 1 : 0;
    const rawNum = String(p?.collector_number ?? p?.collectorNumber ?? '');
    const numericNum = parseInt(rawNum.replace(/[^0-9]/g, ''), 10);
    const collectorScore = Number.isFinite(numericNum) ? numericNum : 99999;
    return [isMainSet, hasImg, hasAltSkin, isPromoVariant, collectorScore];
  };

  const sorted = [...paper].sort((a, b) => {
    const sa = scorePrint(a);
    const sb = scorePrint(b);
    for (let i = 0; i < sa.length; i++) {
      if (sa[i] !== sb[i]) return sa[i] - sb[i];
    }
    return 0;
  });

  return sorted[0] || null;
}

