import type React from 'react';
import { ScryfallCard } from '../types/mtg';
import { getApiBaseUrl, apiFetch, DEFAULT_PROD_API_URL } from '../config/apiConfig';
import { GamechangerService } from './gamechangerService';
import { getPartnerApiQuery, getCardPartnerInfo, getCandidatePartnerNames, filterAvailablePartners, sortCardsByName, setCardCacheLookup, setFullTypeCacheLookup, isBareStrippedCardType, isInvalidCardType } from '../utils/deckUtils';
import { filterPaperCardsOnly, isDigitalOnlyCard, pickPreferredPaperPrinting } from '../utils/cardUtils';
import {
  KNOWN_CONSPIRACY_NAMES,
  isConspiracyCardName,
  KNOWN_CARD_TYPES,
  getKnownCardType,
  getCanonicalCardName,
  normalizeCardQuotes,
  stripCardQuotes,
  getCardNames,
  findMatchingCrossoverPairs,
  getCrossoverCounterpartInfo,
  UNOFFICIAL_TO_ORACLE,
  ORACLE_TO_UNOFFICIAL,
} from '../utils/cardNameUtils';

export function getFrostpointBaseUrl(): string {
  const url = getApiBaseUrl();
  return (url || DEFAULT_PROD_API_URL).replace(/\/+$/, '');
}

/**
 * Normalizes card data returned from Frostpointlabs API to match ScryfallCard schema
 */
export function normalizeFrostpointCard(c: any): ScryfallCard {
  if (!c) return c;

  const rawLayout = (typeof c.layout === 'string' ? c.layout : '').toLowerCase();
  const rawTypeField = c.type_line || c.type || c.typeLine;
  const rawTypeForSplit = (typeof rawTypeField === 'string' ? rawTypeField : '').toLowerCase();
  const isSplitCard =
    rawLayout === 'split' ||
    (!c.card_faces?.some((f: any) => Boolean(f?.image_uris)) &&
      rawTypeForSplit.includes('//') &&
      !rawTypeForSplit.includes('adventure') &&
      rawTypeForSplit
        .split('//')
        .every((h: string) => h.includes('instant') || h.includes('sorcery') || h.includes('room')));

  // Normalization for colors: can be "B", ["B"], or empty
  let colors: string[] | undefined = undefined;
  if (Array.isArray(c.colors) && c.colors.length > 0) {
    colors = c.colors;
  } else if (typeof c.colors === 'string' && c.colors.trim() !== '') {
    colors = c.colors.split('').filter((ch: string) => /[WUBRG]/i.test(ch));
  } else if (isSplitCard && Array.isArray(c.card_faces) && c.card_faces.length > 0) {
    const faceColors = c.card_faces.flatMap((f: any) => (Array.isArray(f?.colors) ? f.colors : []));
    if (faceColors.length > 0) {
      colors = Array.from(new Set(faceColors.map((col: any) => (typeof col === 'string' ? col : '').toUpperCase()).filter(Boolean)));
    }
  } else if (Array.isArray(c.card_faces?.[0]?.colors) && c.card_faces[0].colors.length > 0) {
    colors = c.card_faces[0].colors;
  }
  // If still empty or undefined (including Devoid cards), check mana cost pips (both halves for split, front face otherwise)
  if (!colors || colors.length === 0) {
    const costForColors = isSplitCard
      ? (c.mana_cost || (c.card_faces || []).map((f: any) => f?.mana_cost || '').filter(Boolean).join(' // '))
      : (c.card_faces?.[0]?.mana_cost || c.mana_cost || '');
    if (costForColors) {
      const pips = costForColors.match(/[WUBRG]/gi);
      if (pips && pips.length > 0) {
        colors = Array.from(new Set(pips.map((p) => p.toUpperCase())));
      }
    }
  }
  if (!colors && Array.isArray(c.colors)) {
    colors = [];
  }

  // Normalization for color_identity:
  let color_identity: string[] = [];
  if (Array.isArray(c.color_identity)) {
    color_identity = c.color_identity;
  } else if (typeof c.color_identity === 'string' && c.color_identity.trim() !== '') {
    color_identity = c.color_identity.split('').filter((ch: string) => /[WUBRG]/i.test(ch));
  }

  // Normalization for cmc:
  let cmc = 0;
  if (typeof c.cmc === 'number') {
    cmc = c.cmc;
  } else if (typeof c.cmc === 'string') {
    const parsed = parseFloat(c.cmc);
    cmc = isNaN(parsed) ? 0 : parsed;
  }

  // Normalization for image_uris:
  let image_uris = c.image_uris;
  if (!image_uris && c.image_url) {
    image_uris = {
      small: c.image_url,
      normal: c.image_url,
      large: c.image_url,
      art_crop: c.image_url,
      png: c.image_url,
    };
  } else if (!image_uris && c.card_faces?.[0]?.image_uris) {
    image_uris = c.card_faces[0].image_uris;
  }

  const rawIsGc = GamechangerService.extractIsGamechanger(c);
  const rawGcCategory = GamechangerService.extractGamechangerCategory(c);
  const verifiedGc = GamechangerService.getVerifiedStatus(c);
  const isGc = verifiedGc !== undefined ? verifiedGc.isGamechanger : rawIsGc;
  const gcCategory = rawGcCategory ?? verifiedGc?.category ?? GamechangerService.getKnownCategory(c.name) ?? null;

  const rawTypeCandidate = c.type_line ?? c.type ?? c.typeLine;
  const rawType = typeof rawTypeCandidate === 'string' ? rawTypeCandidate.trim() : '';
  const isTypeInvalid = !rawType || rawType.toLowerCase() === 'no card type found' || rawType.toLowerCase() === 'card';
  const faceTypeCandidate = c.card_faces?.[0]?.type_line ?? c.card_faces?.[0]?.type;
  const faceType = typeof faceTypeCandidate === 'string' ? faceTypeCandidate.trim() : '';
  const isFaceTypeValid = faceType && faceType.toLowerCase() !== 'no card type found' && faceType.toLowerCase() !== 'card';

  let type_line = !isTypeInvalid ? rawType : (isFaceTypeValid ? faceType : '');

  // Authoritative check for Conspiracies (all 25 MTG conspiracy cards)
  if (isConspiracyCardName(c.name)) {
    type_line = 'Conspiracy';
  } else {
    const known = getKnownCardType(c.name);
    if (!type_line || isTypeInvalid) {
      if (known) {
        type_line = known;
      }
    }
    const cardId = c.scryfall_id || c.id;
    const isScryfallNative = c.object === 'card' || Boolean(c.scryfall_uri);
    if (isScryfallNative && type_line && !isTypeInvalid) {
      recordVerifiedFullTypeLine(c.name, cardId, type_line);
    } else if (!type_line || isTypeInvalid || isBareStrippedCardType(type_line, c.name)) {
      const cachedFull = getCachedFullTypeLine(c.name, cardId);
      if (cachedFull && !isInvalidCardType(cachedFull)) {
        type_line = cachedFull;
      }
    } else if (type_line && !isBareStrippedCardType(type_line, c.name) && (type_line.includes('—') || type_line.toLowerCase().includes('legendary') || type_line.toLowerCase().includes('basic'))) {
      recordVerifiedFullTypeLine(c.name, cardId, type_line);
    }
  }

  const mana_cost = c.mana_cost || c.card_faces?.[0]?.mana_cost || '';

  return {
    id: c.scryfall_id || c.id,
    name: c.name,
    layout: c.layout || 'normal',
    oracle_id: c.oracle_id,
    mana_cost,
    cmc,
    type_line,
    oracle_text: c.oracle_text || c.card_faces?.[0]?.oracle_text || '',
    power: c.power,
    toughness: c.toughness,
    loyalty: c.loyalty,
    colors,
    color_identity,
    keywords: Array.isArray(c.keywords) ? c.keywords : [],
    rarity: c.rarity || 'common',
    set: (typeof (c.set || c.set_code) === 'string' ? (c.set || c.set_code) : '').toLowerCase(),
    set_name: c.set_name || '',
    collector_number: String(c.collector_number ?? ''),
    image_uris,
    printed_name: c.printed_name || c.printedName || c.card_faces?.[0]?.printed_name || undefined,
    flavor_name: c.flavor_name || c.flavorName || c.card_faces?.[0]?.flavor_name || undefined,
    card_faces: Array.isArray(c.card_faces)
      ? c.card_faces.map((f) => ({
          ...f,
          printed_name: f.printed_name || f.printedName || undefined,
          flavor_name: f.flavor_name || f.flavorName || undefined,
        }))
      : undefined,
    legalities: c.legalities || {},
    prices: c.prices || {},
    isGamechanger: isGc,
    is_gamechanger: isGc,
    game_changer: isGc,
    is_game_changer: isGc,
    gameChanger: isGc,
    game_changer_category: gcCategory,
    gameChangerCategory: gcCategory,
    foil: c.foil !== undefined ? Boolean(c.foil) : (Array.isArray(c.finishes) ? c.finishes.includes('foil') : undefined),
    nonfoil: c.nonfoil !== undefined ? Boolean(c.nonfoil) : (Array.isArray(c.finishes) ? c.finishes.includes('nonfoil') : undefined),
    finishes: Array.isArray(c.finishes) ? c.finishes : undefined,
    frame_effects: Array.isArray(c.frame_effects) ? c.frame_effects : undefined,
    promo_types: Array.isArray(c.promo_types) ? c.promo_types : undefined,
    scryfall_uri: c.related_uris?.gatherer || c.related_uris?.edhrec,
    purchase_uris: c.purchase_uris,
    digital: Boolean(c.digital === true || c.digital === 'true'),
    games: Array.isArray(c.games) ? c.games : undefined,
    set_type: c.set_type || c.setType || undefined,
  };
}

export interface SearchOptions {
  unique?: 'cards' | 'art' | 'prints';
  query: string;
  order?: 'name' | 'usd' | 'cmc' | 'rarity' | 'edhrec' | 'released';
  dir?: 'auto' | 'asc' | 'desc';
  page?: number;
  include_extras?: boolean;
  signal?: AbortSignal;
}

export interface SearchResult {
  data: ScryfallCard[];
  total_cards: number;
  has_more: boolean;
  next_page?: string;
}

const CACHE_NAME = 'card-search-cache-v1';

async function getFromBrowserCache(url: string): Promise<any | null> {
  if (!('caches' in window)) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const response = await cache.match(url);
    if (response) {
      return await response.json();
    }
  } catch (e) {
    console.warn('Cache read error:', e);
  }
  return null;
}

async function putToBrowserCache(url: string, data: any) {
  if (!('caches' in window)) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    const response = new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json' }
    });
    await cache.put(url, response);
  } catch (e) {
    console.warn('Cache write error:', e);
  }
}

// In-memory fallback if Cache API is unavailable
const fallbackCache = new Map<string, any>();

// Local cache for card lookup and details to prevent extraneous DB reads
const LOCAL_CARD_CACHE_KEY = 'fp_db_card_cache_v1';
const FULL_TYPE_CACHE_KEY = 'fp_full_type_cache_v1';
export const localCardCache = new Map<string, ScryfallCard>();
const autocompleteCache = new Map<string, { items: string[]; timestamp: number }>();
const printsCache = new Map<string, ScryfallCard[]>();
export const cardByIdCache = new Map<string, ScryfallCard>();
export const fullTypeCache = new Map<string, string>();
let persistFullTypesTimer: ReturnType<typeof setTimeout> | null = null;

function persistFullTypes() {
  if (typeof window === 'undefined') return;
  if (persistFullTypesTimer) {
    clearTimeout(persistFullTypesTimer);
  }
  persistFullTypesTimer = setTimeout(() => {
    persistFullTypesTimer = null;
    try {
      const obj: Record<string, string> = {};
      let count = 0;
      for (const [k, v] of fullTypeCache.entries()) {
        if (!k.startsWith('id:') && v) {
          obj[k] = v;
          count++;
          if (count >= 6000) break;
        }
      }
      localStorage.setItem(FULL_TYPE_CACHE_KEY, JSON.stringify(obj));
    } catch {}
  }, 600);
}

export function recordVerifiedFullTypeLine(
  name?: string,
  scryfallId?: string,
  typeLine?: string
): void {
  if (!typeLine || typeof typeLine !== 'string' || isInvalidCardType(typeLine)) return;
  const cleanType = typeLine.trim();
  if (scryfallId && typeof scryfallId === 'string') {
    fullTypeCache.set(`id:${scryfallId.toLowerCase().trim()}`, cleanType);
  }
  if (name && typeof name === 'string') {
    const exact = name.toLowerCase().trim();
    const front = exact.split(/\s*\/\/\s*/)[0].trim();
    const canonical = getCanonicalCardName(name).toLowerCase().trim();
    const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
    const stripExact = stripCardQuotes(exact).toLowerCase();
    const stripFront = stripCardQuotes(front).toLowerCase();
    if (exact) fullTypeCache.set(exact, cleanType);
    if (front) fullTypeCache.set(front, cleanType);
    if (canonical) fullTypeCache.set(canonical, cleanType);
    if (canonicalFront) fullTypeCache.set(canonicalFront, cleanType);
    if (stripExact) fullTypeCache.set(stripExact, cleanType);
    if (stripFront) fullTypeCache.set(stripFront, cleanType);
  }
}

export function getCachedFullTypeLine(name?: string, scryfallId?: string): string | undefined {
  if (scryfallId && typeof scryfallId === 'string') {
    const cleanId = scryfallId.toLowerCase().trim();
    const byId = fullTypeCache.get(`id:${cleanId}`);
    if (byId) return byId;
    const cachedObj = cardByIdCache.get(cleanId);
    const objType = (cachedObj?.card_faces?.[0]?.type_line || cachedObj?.type_line || '').trim();
    if (objType && !isInvalidCardType(objType) && !isBareStrippedCardType(objType, name || cachedObj?.name)) {
      return objType;
    }
  }
  if (!name || typeof name !== 'string') return undefined;
  const trimmed = name.trim().toLowerCase();
  const front = trimmed.split(/\s*\/\/\s*/)[0].trim();
  const canonical = getCanonicalCardName(name).toLowerCase().trim();
  const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
  const stripQuotes = stripCardQuotes(trimmed).toLowerCase();
  const stripQuotesFront = stripCardQuotes(front).toLowerCase();
  const normQuotes = normalizeCardQuotes(trimmed).toLowerCase();
  const normQuotesFront = normalizeCardQuotes(front).toLowerCase();

  const fromMap =
    fullTypeCache.get(trimmed) ||
    fullTypeCache.get(front) ||
    fullTypeCache.get(canonical) ||
    fullTypeCache.get(canonicalFront) ||
    fullTypeCache.get(normQuotes) ||
    fullTypeCache.get(normQuotesFront) ||
    fullTypeCache.get(stripQuotes) ||
    fullTypeCache.get(stripQuotesFront);
  if (fromMap) return fromMap;

  const cachedByName =
    localCardCache.get(trimmed) ||
    localCardCache.get(front) ||
    localCardCache.get(canonical) ||
    localCardCache.get(canonicalFront) ||
    localCardCache.get(normQuotes) ||
    localCardCache.get(stripQuotes);
  const nameObjType = (cachedByName?.card_faces?.[0]?.type_line || cachedByName?.type_line || '').trim();
  if (nameObjType && !isInvalidCardType(nameObjType) && !isBareStrippedCardType(nameObjType, name)) {
    return nameObjType;
  }
  return undefined;
}

if (typeof window !== 'undefined') {
  try {
    const rawTypes = localStorage.getItem(FULL_TYPE_CACHE_KEY);
    if (rawTypes) {
      const parsedTypes = JSON.parse(rawTypes);
      if (parsedTypes && typeof parsedTypes === 'object') {
        for (const [k, v] of Object.entries(parsedTypes)) {
          if (typeof v === 'string' && v.trim()) {
            fullTypeCache.set(k, v.trim());
          }
        }
      }
    }
  } catch {}
}

export function getCardFromLocalCache(nameOrId: string): ScryfallCard | undefined {
  if (!nameOrId || typeof nameOrId !== 'string') return undefined;
  const trimmed = nameOrId.trim().toLowerCase();
  const front = trimmed.split(/\s*\/\/\s*/)[0].trim();
  const canonical = getCanonicalCardName(nameOrId).toLowerCase().trim();
  const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
  const stripQuotes = stripCardQuotes(trimmed).toLowerCase();
  const stripQuotesFront = stripCardQuotes(front).toLowerCase();
  const normQuotes = normalizeCardQuotes(trimmed).toLowerCase();
  const normQuotesFront = normalizeCardQuotes(front).toLowerCase();

  return (
    localCardCache.get(trimmed) ||
    localCardCache.get(front) ||
    localCardCache.get(canonical) ||
    localCardCache.get(canonicalFront) ||
    localCardCache.get(normQuotes) ||
    localCardCache.get(normQuotesFront) ||
    localCardCache.get(stripQuotes) ||
    localCardCache.get(stripQuotesFront) ||
    cardByIdCache.get(trimmed)
  );
}

// Wire up global lookup in deckUtils so getCardFrontTypeLine can seamlessly access localCardCache and fullTypeCache
setCardCacheLookup(getCardFromLocalCache);
setFullTypeCacheLookup(getCachedFullTypeLine);

// Initialize persistent card cache from localStorage
if (typeof window !== 'undefined') {
  try {
    const raw = localStorage.getItem(LOCAL_CARD_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const c of parsed) {
          if (c && typeof c.name === 'string' && c.name) {
            const normalized = normalizeFrostpointCard(c);
            if (!normalized || typeof normalized.name !== 'string') continue;
            if (isDigitalOnlyCard(normalized) || normalized.digital) {
              if (typeof normalized.id === 'string' && normalized.id) cardByIdCache.set(normalized.id.toLowerCase(), normalized);
              continue;
            }
            const exact = normalized.name.toLowerCase().trim();
            localCardCache.set(exact, normalized);
            const front = exact.split(/\s*\/\/\s*/)[0].trim();
            localCardCache.set(front, normalized);
            const canonical = getCanonicalCardName(normalized.name).toLowerCase().trim();
            const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
            if (canonical) localCardCache.set(canonical, normalized);
            if (canonicalFront) localCardCache.set(canonicalFront, normalized);
            const sqExact = stripCardQuotes(exact).toLowerCase();
            const sqFront = stripCardQuotes(front).toLowerCase();
            if (sqExact) localCardCache.set(sqExact, normalized);
            if (sqFront) localCardCache.set(sqFront, normalized);
            if (typeof normalized.id === 'string' && normalized.id) cardByIdCache.set(normalized.id, normalized);
          }
        }
      }
    }
  } catch (e) {
    console.warn('[CardService] Failed to load localCardCache:', e);
  }
}

let persistLocalCardsTimer: ReturnType<typeof setTimeout> | null = null;

function persistLocalCards() {
  if (typeof window === 'undefined') return;
  if (persistLocalCardsTimer) {
    clearTimeout(persistLocalCardsTimer);
  }
  const writeCache = () => {
    persistLocalCardsTimer = null;
    try {
      // Keep most recent 1200 paper cards in localStorage
      const sample = Array.from(new Set(localCardCache.values()))
        .filter((c) => !isDigitalOnlyCard(c) && !c.digital)
        .slice(0, 1200);
      localStorage.setItem(LOCAL_CARD_CACHE_KEY, JSON.stringify(sample));
    } catch {}
  };
  persistLocalCardsTimer = setTimeout(() => {
    const ric = (window as any).requestIdleCallback as ((cb: () => void, opts?: { timeout: number }) => void) | undefined;
    if (typeof ric === 'function') {
      ric(writeCache, { timeout: 2000 });
    } else {
      writeCache();
    }
  }, 800);
}

const registerCardInLocalCache = (card: ScryfallCard) => {
  if (!card || typeof card.name !== 'string' || !card.name) return;
  if (card.id) cardByIdCache.set(card.id, card);

  const names = getCardNames(card);
  const actualLower = (names.actualName || card.name).toLowerCase().trim();
  const oracleLower = (names.oracleName || card.name).toLowerCase().trim();
  const rawLower = card.name.toLowerCase().trim();

  if (actualLower) {
    localCardCache.set(actualLower, card);
    const actualFront = actualLower.split(/\s*\/\/\s*/)[0].trim();
    if (actualFront) localCardCache.set(actualFront, card);
  }

  // Only index under raw/oracle name if not already populated or if this card IS the In-Universe printing
  if (rawLower && (!names.hasAlternateName || actualLower === rawLower || !localCardCache.has(rawLower))) {
    localCardCache.set(rawLower, card);
  }
  if (oracleLower && (actualLower === oracleLower || !localCardCache.has(oracleLower))) {
    localCardCache.set(oracleLower, card);
  }
};

const extractSearchNameAndFilters = (rawQuery: string): { nameTarget: string; filterClauses: string } => {
  if (typeof rawQuery !== 'string') return { nameTarget: '', filterClauses: '' };
  const q = rawQuery.trim();
  if (!q) return { nameTarget: '', filterClauses: '' };

  // 1. Exact name prefix: !"Card Name" [filters...]
  const exactMatch = q.match(/^!\s*"([^"]+)"\s*(.*)$/);
  if (exactMatch) {
    return {
      nameTarget: exactMatch[1].trim(),
      filterClauses: exactMatch[2].trim(),
    };
  }

  // 2. CardSearchView multi-word wrapper: ((Foo Bar) or (o:Foo o:Bar)) [filters...]
  const multiWordMatch = q.match(/^\(\(([^()]+)\)\s+or\s+\((?:[^()]|\([^()]*\))*\)\)\s*(.*)$/i);
  if (multiWordMatch) {
    return {
      nameTarget: multiWordMatch[1].trim().replace(/^["']|["']$/g, ''),
      filterClauses: multiWordMatch[2].trim(),
    };
  }

  // 3. Leading plain tokens before Scryfall syntax operators
  const operatorMatch = q.match(/\s+(?:not:|game:|f:|format:|banned:|id<=|identity<=|ci<=|id:|type:|t:|c:|c>=|c<=|color:|cmc[<>=]|mana:|o:|oracle:|rarity:|is:|\()/i);
  if (operatorMatch && operatorMatch.index !== undefined) {
    const head = q.slice(0, operatorMatch.index).trim();
    const tail = q.slice(operatorMatch.index).trim();
    if (head && !/[:><=]/.test(head) && !head.startsWith('(')) {
      return {
        nameTarget: head.replace(/^["']|["']$/g, '').trim(),
        filterClauses: tail,
      };
    }
    return { nameTarget: '', filterClauses: q };
  }

  if (!/[:><=]/.test(q) && !q.startsWith('(')) {
    return { nameTarget: q.replace(/^["']|["']$/g, '').trim(), filterClauses: '' };
  }

  return { nameTarget: '', filterClauses: q };
};

const dedupeCardsForUnique = (cards: ScryfallCard[], unique?: string): ScryfallCard[] => {
  if (unique === 'prints') {
    const seenIds = new Set<string>();
    return cards.filter((card) => {
      const id = (card.id || '').toLowerCase();
      if (!id) return true;
      if (seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    });
  }

  const seenNames = new Set<string>();
  return cards.filter((card) => {
    const names = getCardNames(card);
    const clean = (names.actualName || card.name || '').toLowerCase().trim();
    if (!clean || seenNames.has(clean)) return false;
    seenNames.add(clean);
    return true;
  });
};

const fetchCounterpartPrintsViaCollection = async (
  cards: ScryfallCard[],
  signal?: AbortSignal
): Promise<ScryfallCard[]> => {
  const existingActualNames = new Set<string>(
    cards.map((c) => (getCardNames(c).actualName || c.name || '').toLowerCase().trim()).filter(Boolean)
  );

  const identifiers: Array<{ set?: string; collector_number?: string; name?: string }> = [];
  const seenIdKeys = new Set<string>();

  for (const card of cards) {
    if (identifiers.length >= 25) break;
    const names = getCardNames(card);
    const info =
      getCrossoverCounterpartInfo(names.actualName) ||
      getCrossoverCounterpartInfo(names.oracleName) ||
      getCrossoverCounterpartInfo(card.name);
    if (!info || !info.counterpartName) continue;

    const counterpartLower = info.counterpartName.toLowerCase().trim();
    const counterpartFrontLower = counterpartLower.split(/\s*\/\/\s*/)[0].trim();
    if (existingActualNames.has(counterpartLower) || existingActualNames.has(counterpartFrontLower)) {
      continue;
    }

    if (info.isOracle && info.setCode && info.collectorNumber) {
      const key = `${info.setCode}:${info.collectorNumber}`;
      if (!seenIdKeys.has(key)) {
        seenIdKeys.add(key);
        identifiers.push({ set: info.setCode, collector_number: info.collectorNumber });
      }
    } else if (info.isUnofficial && info.oracleName) {
      const oracleFront = info.oracleName.split(/\s*\/\/\s*/)[0].trim();
      const key = `name:${oracleFront.toLowerCase()}`;
      if (!seenIdKeys.has(key)) {
        seenIdKeys.add(key);
        identifiers.push({ name: oracleFront });
      }
    }
  }

  if (identifiers.length === 0) return cards;

  try {
    const res = await fetch('https://api.scryfall.com/cards/collection', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ identifiers }),
    });
    if (!res.ok) return cards;
    const json = await res.json();
    if (!Array.isArray(json?.data) || json.data.length === 0) return cards;

    const fetched = filterPaperCardsOnly(json.data.map(normalizeFrostpointCard));
    if (fetched.length === 0) return cards;

    // Interleave each fetched counterpart directly after its matching card
    const byOracle = new Map<string, ScryfallCard[]>();
    for (const f of fetched) {
      const oKey = (getCardNames(f).oracleName || f.name || '').split(/\s*\/\/\s*/)[0].trim().toLowerCase();
      if (!byOracle.has(oKey)) byOracle.set(oKey, []);
      byOracle.get(oKey)!.push(f);
    }

    const combined: ScryfallCard[] = [];
    const addedIds = new Set<string>();
    for (const c of cards) {
      if (c.id) addedIds.add(c.id);
      combined.push(c);
      const oKey = (getCardNames(c).oracleName || c.name || '').split(/\s*\/\/\s*/)[0].trim().toLowerCase();
      const counterparts = byOracle.get(oKey);
      if (counterparts) {
        for (const cp of counterparts) {
          if (!cp.id || !addedIds.has(cp.id)) {
            if (cp.id) addedIds.add(cp.id);
            combined.push(cp);
          }
        }
        byOracle.delete(oKey);
      }
    }
    return combined;
  } catch {
    return cards;
  }
};

export async function searchCards(options: SearchOptions): Promise<SearchResult> {
  const { query, order = 'name', dir = 'auto', page = 1, unique, signal } = options || ({} as SearchOptions);
  const trimmed = typeof query === 'string' ? query.trim() : '';
  if (!trimmed) {
    return { data: [], total_cards: 0, has_more: false };
  }

  const cacheKey = `search-v2-${trimmed.toLowerCase()}-${order}-${dir}-${page}-${unique || ''}`;
  let cachedData = await getFromBrowserCache(cacheKey);
  if (!cachedData && fallbackCache.has(cacheKey)) {
    cachedData = fallbackCache.get(cacheKey);
  }
  if (cachedData) {
    return cachedData;
  }

  // 1. Primary Card Search via Scryfall API (complete, official 30,000+ card database with all 3,500+ legal commanders)
  try {
    const scryfallOrder = ((order as any) === 'synergy' || (order as any) === 'commander_decks' || (order as any) === 'category') ? 'edhrec' : (order || 'name');
    const scryfallDir = dir && dir !== 'auto' ? dir : 'auto';
    const paperQuery = (trimmed.includes('game:paper') || trimmed.includes('not:digital')) ? trimmed : `${trimmed} game:paper not:digital`;

    const { nameTarget, filterClauses } = extractSearchNameAndFilters(trimmed);
    const matchedPairs = page === 1 && nameTarget.length >= 2 ? findMatchingCrossoverPairs(nameTarget) : [];
    const targetInfo = nameTarget ? getCrossoverCounterpartInfo(nameTarget) : null;
    const isExactCrossoverQuery = Boolean(trimmed.startsWith('!') && targetInfo);

    // Fetch crossover pair prints cleanly with active filterClauses when user searches e.g. "E. Honda" or "Baldin"
    let crossoverPrints: ScryfallCard[] = [];
    if (page === 1 && matchedPairs.length > 0 && matchedPairs.length <= 6) {
      const oracleClauses = matchedPairs
        .map((pair) => `!"${pair.oracleName.split(/\s*\/\/\s*/)[0].trim()}"`)
        .filter(Boolean);
      const uniqueOracleClauses = Array.from(new Set(oracleClauses));
      if (uniqueOracleClauses.length > 0) {
        const nameExpr = uniqueOracleClauses.length === 1 ? uniqueOracleClauses[0] : `(${uniqueOracleClauses.join(' or ')})`;
        const cleanFilters = filterClauses
          .replace(/\bgame:paper\b/gi, '')
          .replace(/\bnot:digital\b/gi, '')
          .trim();
        const crossoverQuery = [nameExpr, cleanFilters, 'game:paper', 'not:digital'].filter(Boolean).join(' ');
        const crossoverUrl = `https://api.scryfall.com/cards/search?q=${encodeURIComponent(crossoverQuery)}&unique=prints&order=released&dir=desc`;
        try {
          const cRes = await fetch(crossoverUrl, { signal, headers: { 'Accept': 'application/json' } });
          if (cRes.ok) {
            const cJson = await cRes.json();
            if (Array.isArray(cJson?.data) && cJson.data.length > 0) {
              crossoverPrints = filterPaperCardsOnly(cJson.data.map(normalizeFrostpointCard));
            }
          }
        } catch (cErr: any) {
          if (signal?.aborted || cErr?.name === 'AbortError') {
            return { data: [], total_cards: 0, has_more: false };
          }
        }
      }
    }

    // If user clicked an exact crossover/oracle autocomplete item (e.g. !"E. Honda, Sumo Champion" or !"Baldin, Century Herdmaster")
    // and crossoverPrints resolved all printings cleanly (both UB + In-Universe), return them ordered nicely!
    if (isExactCrossoverQuery && crossoverPrints.length > 0) {
      const targetLower = String(nameTarget || '').toLowerCase();
      const sortedPrints = [...crossoverPrints].sort((a, b) => {
        const aName = String(getCardNames(a).actualName || a?.name || '').toLowerCase();
        const bName = String(getCardNames(b).actualName || b?.name || '').toLowerCase();
        const aExact = aName === targetLower || aName.split(/\s*\/\/\s*/)[0].trim() === targetLower ? 0 : 1;
        const bExact = bName === targetLower || bName.split(/\s*\/\/\s*/)[0].trim() === targetLower ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        return 0;
      });
      const finalCards = dedupeCardsForUnique(sortedPrints, unique);
      for (const card of finalCards) {
        registerCardInLocalCache(card);
      }
      persistLocalCards();

      const result: SearchResult = {
        data: finalCards,
        total_cards: finalCards.length,
        has_more: false,
      };
      fallbackCache.set(cacheKey, result);
      await putToBrowserCache(cacheKey, result);
      return result;
    }

    const scryfallUrl = `https://api.scryfall.com/cards/search?q=${encodeURIComponent(paperQuery)}&page=${page}&order=${scryfallOrder}&dir=${scryfallDir}${unique === 'prints' ? '&unique=prints' : ''}`;

    const scryfallRes = await fetch(scryfallUrl, {
      signal,
      headers: { 'Accept': 'application/json' },
    });

    if (scryfallRes.ok) {
      const sJson = await scryfallRes.json();
      let normalized = filterPaperCardsOnly((sJson.data || []).map(normalizeFrostpointCard));

      if (crossoverPrints.length > 0) {
        const nameTargetLower = nameTarget.toLowerCase();
        const orderedCrossover = [...crossoverPrints].sort((a, b) => {
          const aName = (getCardNames(a).actualName || a.name).toLowerCase();
          const bName = (getCardNames(b).actualName || b.name).toLowerCase();
          const aMatch = aName.includes(nameTargetLower) ? 0 : 1;
          const bMatch = bName.includes(nameTargetLower) ? 0 : 1;
          return aMatch - bMatch;
        });
        normalized = [...orderedCrossover, ...normalized];
      }

      if (normalized.length > 0) {
        if (unique !== 'prints') {
          normalized = await fetchCounterpartPrintsViaCollection(normalized, signal);
        }
        normalized = dedupeCardsForUnique(normalized, unique);
        for (const card of normalized) {
          registerCardInLocalCache(card);
        }
        persistLocalCards();

        const result: SearchResult = {
          data: normalized,
          total_cards: Math.max(sJson.total_cards || 0, normalized.length),
          has_more: Boolean(sJson.has_more),
          next_page: sJson.next_page,
        };
        fallbackCache.set(cacheKey, result);
        await putToBrowserCache(cacheKey, result);
        return result;
      }
    } else if (crossoverPrints.length > 0) {
      // Scryfall returned 404 on plain unofficial query like ((E. Honda) or (o:E. o:Honda)),
      // so return the resolved crossover + In-Universe printings directly!
      const nameTargetLower = nameTarget.toLowerCase();
      const sortedCrossover = [...crossoverPrints].sort((a, b) => {
        const aName = (getCardNames(a).actualName || a.name).toLowerCase();
        const bName = (getCardNames(b).actualName || b.name).toLowerCase();
        const aMatch = aName.includes(nameTargetLower) ? 0 : 1;
        const bMatch = bName.includes(nameTargetLower) ? 0 : 1;
        return aMatch - bMatch;
      });
      const normalized = dedupeCardsForUnique(sortedCrossover, unique);
      for (const card of normalized) {
        registerCardInLocalCache(card);
      }
      persistLocalCards();

      const result: SearchResult = {
        data: normalized,
        total_cards: normalized.length,
        has_more: false,
      };
      fallbackCache.set(cacheKey, result);
      await putToBrowserCache(cacheKey, result);
      return result;
    }
  } catch (sErr: any) {
    if (signal?.aborted || sErr?.name === 'AbortError') {
      return { data: [], total_cards: 0, has_more: false };
    }
    console.warn('[CardService] Scryfall primary search error, falling back to backend:', sErr);
  }

  // 2. Secondary fallback: Query /deckbuilder/cards/search on remote backend
  const lowerQuery = trimmed.toLowerCase();
  const cleanSearchTerm = lowerQuery
    .replace(/\bnot:digital\b/gi, '')
    .replace(/\b\(?f:[a-z0-9_-]+(\s+or\s+banned:[a-z0-9_-]+)?\)?/gi, '')
    .replace(/\bformat:[a-z0-9_-]+/gi, '')
    .replace(/\b(?:id<=|identity<=|ci<=|id:)[a-z0-9_-]+/gi, '')
    .replace(/\b(?:type|t):[a-z0-9_-]+/gi, '')
    .replace(/\b(?:c|color):[a-z0-9_-]+/gi, '')
    .replace(/\bcmc[<>=]+\d+/gi, '')
    .replace(/\b(?:o|oracle):"[^"]*"/gi, '')
    .replace(/\b(?:o|oracle):[^\s]+/gi, '')
    .replace(/\bis:commander\b/gi, '')
    .replace(/["()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();



  // 4. Secondary fallback: Query /deckbuilder/cards/search on backend
  try {
    const limit = 50;
    const offset = (page - 1) * limit;
    const queryObj: Record<string, string> = {
      limit: String(limit),
      offset: String(offset),
    };
    if (unique) {
      queryObj.unique = unique;
    }
    if (cleanSearchTerm) {
      const mappedOracle = UNOFFICIAL_TO_ORACLE[cleanSearchTerm];
      queryObj.name = mappedOracle || cleanSearchTerm;
    }

    const fMatch = trimmed.match(/\b(?:f|format):([a-z0-9_-]+)/i);
    if (fMatch) queryObj.format = fMatch[1];
    const typeMatch = trimmed.match(/\b(?:type|t):([a-z0-9_-]+)/i);
    if (typeMatch) queryObj.type = typeMatch[1];
    const colorMatch = trimmed.match(/\b(?:c|color):([a-z0-9_-]+)/i);
    if (colorMatch) queryObj.colors = colorMatch[1];
    const idMatch = trimmed.match(/\b(?:id<=|identity<=|ci<=|id:)([a-z0-9_-]+)/i);
    if (idMatch) queryObj.color_identity = idMatch[1];
    const oMatch = trimmed.match(/\b(?:o|oracle):"([^"]+)"/i) || trimmed.match(/\b(?:o|oracle):([^\s]+)/i);
    if (oMatch) queryObj.oracle = oMatch[1];
    const rarityMatch = trimmed.match(/\brarity:([a-z0-9_-]+)/i);
    if (rarityMatch) queryObj.rarity = rarityMatch[1];
    if (/\bis:commander\b/i.test(trimmed)) {
      if (!queryObj.type) queryObj.type = 'legendary creature';
    }
    const cmcMatch = trimmed.match(/\bcmc([<>=]+)(\d+)/i);
    if (cmcMatch) {
      queryObj.cmc = cmcMatch[2];
      queryObj.cmc_operator = cmcMatch[1];
    }
    if (order && order !== 'name') queryObj.order = order;
    if (dir && dir !== 'auto') queryObj.dir = dir;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeout);
        return { data: [], total_cards: 0, has_more: false };
      }
      signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    const res = await apiFetch('/deckbuilder/cards/search', {
      query: queryObj,
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.ok) {
      const json = await res.json();
      if (json.data && Array.isArray(json.data) && json.data.length > 0) {
        GamechangerService.registerCardsFromLookup(json.data);
        let normalized = filterPaperCardsOnly(json.data.map(normalizeFrostpointCard));
        normalized = dedupeCardsForUnique(normalized, unique);
        for (const card of normalized) {
          registerCardInLocalCache(card);
        }
        persistLocalCards();

        const result: SearchResult = {
          data: normalized,
          total_cards: json.total_cards || normalized.length,
          has_more: Boolean(json.has_more),
        };
        fallbackCache.set(cacheKey, result);
        await putToBrowserCache(cacheKey, result);
        return result;
      }
    }
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      // Abort is normal
    } else {
      console.warn('[CardService] Backend search error:', err);
    }
  }

  // 3. Fallback to localCardCache if both Scryfall and Backend returned nothing
  const matchingCached: ScryfallCard[] = [];
  if (cleanSearchTerm) {
    for (const card of localCardCache.values()) {
      if (!card || !card.name) continue;
      const names = getCardNames(card);
      const haystack = `${names.actualName} ${names.oracleName} ${names.unofficialName || ''} ${card.name}`.toLowerCase();
      if (haystack.includes(cleanSearchTerm)) {
        if (!matchingCached.some((c) => c.id === card.id)) {
          matchingCached.push(card);
        }
      }
    }
  }

  if (matchingCached.length > 0) {
    const dedupedCached = dedupeCardsForUnique(matchingCached, unique);
    const result: SearchResult = {
      data: dedupedCached.slice(0, 50),
      total_cards: dedupedCached.length,
      has_more: dedupedCached.length > 50,
    };
    return result;
  }

  return { data: [], total_cards: 0, has_more: false };
}

export async function getAutocomplete(query: string): Promise<string[]> {
  const trimmed = typeof query === 'string' ? query.trim() : '';
  if (trimmed.length < 2) return [];

  const cacheKey = `v2:${trimmed.toLowerCase()}`;
  const cached = autocompleteCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < 10 * 60 * 1000) {
    return cached.items;
  }

  const matchedPairs = findMatchingCrossoverPairs(trimmed);
  const crossoverSuggestions: string[] = [];
  const looseQuery = trimmed
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035`'"]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Order direct matches first, then surface their counterpart right alongside them
  for (const pair of matchedPairs) {
    const uRaw = typeof pair.unofficialName === 'string' ? pair.unofficialName : '';
    const oRaw = typeof pair.oracleName === 'string' ? pair.oracleName : '';
    const uClean = uRaw.split(/\s*\/\/\s*/)[0].trim();
    const oClean = oRaw.split(/\s*\/\/\s*/)[0].trim();
    const uLoose = uClean.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const oLoose = oClean.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

    const uDirect = uLoose.includes(looseQuery);
    const oDirect = oLoose.includes(looseQuery);

    if (uDirect && !oDirect) {
      crossoverSuggestions.push(uClean, oClean);
    } else if (oDirect && !uDirect) {
      crossoverSuggestions.push(oClean, uClean);
    } else {
      crossoverSuggestions.push(uClean, oClean);
    }
  }

  let backendItems: string[] = [];
  try {
    const res = await apiFetch('/deckbuilder/cards/autocomplete', {
      query: { q: trimmed },
    });
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json.data) && json.data.length > 0) {
        backendItems = json.data;
      }
    }
  } catch (e) {
    console.warn('[CardService] Autocomplete error:', e);
  }

  // Also include counterpart names for any oracle card returned by backend autocomplete
  const backendWithCounterparts: string[] = [];
  for (const item of backendItems) {
    if (typeof item !== 'string') continue;
    backendWithCounterparts.push(item);
    const info = getCrossoverCounterpartInfo(item);
    if (info?.counterpartName) {
      backendWithCounterparts.push(info.counterpartName.split(/\s*\/\/\s*/)[0].trim());
    }
  }

  const localMatches = Array.from(new Set(localCardCache.values()))
    .map((c) => getCardNames(c).actualName || c.name)
    .filter((name) => name && name.toLowerCase().includes(trimmed.toLowerCase()))
    .slice(0, 20);

  const merged: string[] = [];
  const seen = new Set<string>();
  const addUnique = (name: string) => {
    const clean = (name || '').trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) return;
    seen.add(key);
    merged.push(clean);
  };

  for (const s of crossoverSuggestions) addUnique(s);
  for (const s of backendWithCounterparts) addUnique(s);
  for (const s of localMatches) addUnique(s);

  const finalItems = merged.slice(0, 20);
  if (finalItems.length > 0) {
    autocompleteCache.set(cacheKey, { items: finalItems, timestamp: Date.now() });
  }
  return finalItems;
}

const notFoundCardIds = new Set<string>();

export async function getCardById(id: string, fallbackName?: string): Promise<ScryfallCard | null> {
  const trimmed = (id || '').trim();
  const lower = trimmed.toLowerCase();

  if (trimmed && !notFoundCardIds.has(lower)) {
    const cached = cardByIdCache.get(lower);
    if (cached) return cached;

    try {
      const res = await apiFetch(`/deckbuilder/cards/${encodeURIComponent(trimmed)}`);
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          GamechangerService.registerCardsFromLookup([json.data]);
          const norm = normalizeFrostpointCard(json.data);
          cardByIdCache.set(lower, norm);
          if (norm.name && !isDigitalOnlyCard(norm) && !norm.digital) {
            localCardCache.set(norm.name.toLowerCase().trim(), norm);
          }
          return norm;
        }
      } else if (res.status === 404) {
        notFoundCardIds.add(lower);
      }
    } catch (e) {
      // Silently catch single card errors to prevent unhandled rejections
    }
  }

  // If ID was not found or failed, try fallback name if provided
  if (fallbackName && fallbackName.trim()) {
    const cleanName = fallbackName.trim().toLowerCase();
    const cachedByName = localCardCache.get(cleanName);
    if (cachedByName && !isDigitalOnlyCard(cachedByName)) return cachedByName;

    try {
      const res = await apiFetch(`/deckbuilder/cards/${encodeURIComponent(fallbackName.trim())}`);
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          GamechangerService.registerCardsFromLookup([json.data]);
          const norm = normalizeFrostpointCard(json.data);
          if (norm.id) {
            cardByIdCache.set(norm.id.toLowerCase(), norm);
          }
          if (!isDigitalOnlyCard(norm) && !norm.digital) {
            localCardCache.set(cleanName, norm);
          }
          return norm;
        }
      }
    } catch {}
  }

  return null;
}

const digitalToPaperCache = new Map<string, ScryfallCard>();
const confirmedDigitalOnlyNoPaper = new Set<string>();
const inFlightPaperResolutions = new Map<string, Promise<ScryfallCard | null>>();

function getDigitalLookupKeys(card: {
  id?: string;
  scryfallId?: string;
  name?: string;
  printed_name?: string;
  printedName?: string;
  set?: string;
  collector_number?: string;
  collectorNumber?: string;
} | null | undefined): string[] {
  if (!card) return [];
  const keys: string[] = [];
  const rawId = String(card.scryfallId || card.id || '').trim().toLowerCase();
  if (rawId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)) {
    keys.push(`id:${rawId}`);
  }
  const setCode = String(card.set || '').trim().toLowerCase();
  const coll = String(card.collector_number ?? card.collectorNumber ?? '').trim().toLowerCase();
  if (setCode && coll) {
    keys.push(`sc:${setCode}|${coll}`);
  }
  const rawName = typeof card.name === 'string' ? card.name.trim().toLowerCase() : '';
  if (rawName) {
    keys.push(`name:${rawName}`);
    const front = rawName.split(/\s*\/\/\s*/)[0].trim();
    if (front && front !== rawName) keys.push(`name:${front}`);
  }
  const printed = String(card.printed_name || card.printedName || '').trim().toLowerCase();
  if (printed && printed !== rawName) {
    keys.push(`name:${printed}`);
  }
  return keys;
}

/**
 * Returns true if this digital-only card has already been verified to have NO physical paper printing
 * (i.e. digital-only is the only version of the card).
 */
export function isConfirmedDigitalOnlyCard(card: any): boolean {
  if (!card) return false;
  const keys = getDigitalLookupKeys(card);
  return keys.some((k) => confirmedDigitalOnlyNoPaper.has(k));
}

/**
 * Synchronous lookup for a previously resolved (or locally cached) physical paper printing
 * corresponding to a digital-only card.
 */
export function getCachedPaperPrintingForDigitalCard(card: any): ScryfallCard | null {
  if (!card) return null;
  const keys = getDigitalLookupKeys(card);
  for (const k of keys) {
    const hit = digitalToPaperCache.get(k);
    if (hit && !isDigitalOnlyCard(hit)) return hit;
  }
  const rawName = typeof card.name === 'string' ? card.name.trim() : '';
  if (rawName) {
    const localHit = getCardFromLocalCache(rawName);
    if (localHit && !isDigitalOnlyCard(localHit)) {
      return localHit;
    }
  }
  return null;
}

/**
 * Resolves the best physical paper printing for a digital-only card (e.g. om1 "Ademi of the Silkchutes"
 * -> spm "Spectacular Spider-Man"). Returns null ONLY when no physical paper printing exists
 * (e.g. Alchemy-only cards where the digital printing is the only version of that card).
 */
export async function resolvePaperPrintingForDigitalCard(card: {
  id?: string;
  scryfallId?: string;
  oracle_id?: string;
  name?: string;
  printed_name?: string;
  printedName?: string;
  set?: string;
  collector_number?: string;
  collectorNumber?: string;
} | null | undefined): Promise<ScryfallCard | null> {
  if (!card) return null;

  const keys = getDigitalLookupKeys(card);
  for (const k of keys) {
    const hit = digitalToPaperCache.get(k);
    if (hit && !isDigitalOnlyCard(hit)) return hit;
  }
  if (keys.some((k) => confirmedDigitalOnlyNoPaper.has(k))) {
    return null;
  }

  const dedupeKey = keys[0] || String(card.name || '').trim().toLowerCase();
  if (!dedupeKey) return null;
  const existingFlight = inFlightPaperResolutions.get(dedupeKey);
  if (existingFlight) return existingFlight;

  const run = (async (): Promise<ScryfallCard | null> => {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const rawId = String(card.scryfallId || card.id || '').trim();
    let oracleName = typeof card.name === 'string' ? card.name.trim() : '';
    let oracleId = typeof card.oracle_id === 'string' ? card.oracle_id.trim() : '';
    let hadSuccessfulLookup = false;

    const recordPaper = (paper: ScryfallCard): ScryfallCard => {
      registerCardInLocalCache(paper);
      if (paper.id) cardByIdCache.set(paper.id.toLowerCase(), paper);
      for (const k of keys) {
        digitalToPaperCache.set(k, paper);
      }
      if (oracleName) {
        digitalToPaperCache.set(`name:${oracleName.toLowerCase()}`, paper);
      }
      persistLocalCards();
      return paper;
    };

    // Step 1: If we already have a plausible Oracle name (not identical to printed_name reskin), try paper prints directly
    if (oracleName) {
      const prints = await fetchCardPrints(oracleName, { paperOnly: true });
      const best = pickPreferredPaperPrinting(prints);
      if (best) return recordPaper(best);
    }

    // Step 2: Resolve authoritative Oracle name & oracle_id from Scryfall by UUID (handles om1 cards saved under digital name or missing oracle_id)
    if (rawId && uuidRegex.test(rawId)) {
      try {
        const scryById = await fetch(`https://api.scryfall.com/cards/${encodeURIComponent(rawId)}`, {
          headers: { 'Accept': 'application/json' },
        });
        if (scryById.ok) {
          hadSuccessfulLookup = true;
          const j = await scryById.json();
          if (typeof j?.name === 'string' && j.name.trim()) {
            oracleName = j.name.trim();
          }
          if (typeof j?.oracle_id === 'string' && j.oracle_id.trim()) {
            oracleId = j.oracle_id.trim();
          }
          // If the card by ID itself turns out to be paper, return it directly
          const normById = normalizeFrostpointCard(j);
          if (!isDigitalOnlyCard(normById)) {
            return recordPaper(normById);
          }
        }
      } catch {}
    }

    // Step 3: If we still don't have oracle_id, try Scryfall /cards/named?fuzzy= (maps e.g. "Ademi of the Silkchutes" -> "Spectacular Spider-Man")
    const fuzzyCandidate = oracleName || String(card.printed_name || card.printedName || '').trim();
    if (!oracleId && fuzzyCandidate) {
      try {
        const fuzzyRes = await fetch(
          `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(fuzzyCandidate)}`,
          { headers: { 'Accept': 'application/json' } }
        );
        if (fuzzyRes.ok) {
          hadSuccessfulLookup = true;
          const j = await fuzzyRes.json();
          if (typeof j?.name === 'string' && j.name.trim()) {
            oracleName = j.name.trim();
          }
          if (typeof j?.oracle_id === 'string' && j.oracle_id.trim()) {
            oracleId = j.oracle_id.trim();
          }
          const normFuzzy = normalizeFrostpointCard(j);
          if (!isDigitalOnlyCard(normFuzzy)) {
            return recordPaper(normFuzzy);
          }
        }
      } catch {}
    }

    // Step 4: Query Scryfall by oracle_id specifically for paper non-digital printings
    if (oracleId) {
      try {
        const oracleUrl = `https://api.scryfall.com/cards/search?q=oracleid%3A${encodeURIComponent(oracleId)}+game%3Apaper+not%3Adigital&unique=prints&order=released&dir=desc`;
        const oRes = await fetch(oracleUrl, { headers: { 'Accept': 'application/json' } });
        if (oRes.ok) {
          hadSuccessfulLookup = true;
          const oJson = await oRes.json();
          const paperPrints = filterPaperCardsOnly((oJson.data || []).map(normalizeFrostpointCard));
          const best = pickPreferredPaperPrinting(paperPrints);
          if (best) return recordPaper(best);
        } else if (oRes.status === 404) {
          // 404 from Scryfall search with oracleid + game:paper + not:digital confirms 0 paper printings exist!
          hadSuccessfulLookup = true;
        }
      } catch {}
    }

    // Step 5: Try fetchCardPrints again if oracleName changed (e.g. "Ademi of the Silkchutes" -> "Spectacular Spider-Man")
    if (oracleName && oracleName.toLowerCase() !== String(card.name || '').trim().toLowerCase()) {
      const prints = await fetchCardPrints(oracleName, { paperOnly: true });
      const best = pickPreferredPaperPrinting(prints);
      if (best) return recordPaper(best);
    }

    if (hadSuccessfulLookup) {
      for (const k of keys) {
        confirmedDigitalOnlyNoPaper.add(k);
      }
    }
    return null;
  })();

  inFlightPaperResolutions.set(dedupeKey, run);
  try {
    return await run;
  } finally {
    inFlightPaperResolutions.delete(dedupeKey);
  }
}

/**
 * Fetch all available printings and editions of a card.
 * Always prefers physical paper printings; only falls back to digital-only printings
 * when zero paper versions exist (unless options.paperOnly is true).
 */
export async function fetchCardPrints(
  cardNameOrId: string,
  options?: { paperOnly?: boolean }
): Promise<ScryfallCard[]> {
  const clean = typeof cardNameOrId === 'string' ? cardNameOrId.trim() : '';
  if (!clean) return [];

  const mappedOracle =
    UNOFFICIAL_TO_ORACLE[clean.toLowerCase()] ||
    UNOFFICIAL_TO_ORACLE[clean.split(/\s*\/\/\s*/)[0].trim().toLowerCase()];
  const queryName = mappedOracle ? mappedOracle.split(/\s*\/\/\s*/)[0].trim() : clean;

  const cacheKey = `${queryName.toLowerCase()}${options?.paperOnly ? '|paperOnly' : ''}`;
  const cached = printsCache.get(cacheKey);
  if (cached && cached.length > 0) {
    return cached;
  }

  let digitalFallbackPrints: ScryfallCard[] = [];

  try {
    const res = await apiFetch(`/deckbuilder/cards/${encodeURIComponent(queryName)}/prints`, {
      query: { limit: 100 },
    });
    if (res.ok) {
      const json = await res.json();
      if (json.data && Array.isArray(json.data) && json.data.length > 0) {
        const allNormalized = json.data.map(normalizeFrostpointCard);
        const paperList = filterPaperCardsOnly(allNormalized);
        if (paperList.length > 0) {
          printsCache.set(cacheKey, paperList);
          return paperList;
        }
        digitalFallbackPrints = allNormalized;
      }
    }
  } catch (err) {
    console.warn('[CardService] Prints error:', err);
  }

  // Fallback to direct Scryfall prints search (paper only first)
  try {
    const scryUrl = 'https://api.scryfall.com/cards/search?q=%21%22' + encodeURIComponent(queryName) + '%22+unique%3Aprints+game%3Apaper+not%3Adigital&order=released&dir=desc';
    const sRes = await fetch(scryUrl, {
      headers: { 'Accept': 'application/json' },
    });
    if (sRes.ok) {
      const sJson = await sRes.json();
      if (sJson.data && Array.isArray(sJson.data) && sJson.data.length > 0) {
        const list = filterPaperCardsOnly(sJson.data.map(normalizeFrostpointCard));
        if (list.length > 0) {
          printsCache.set(cacheKey, list);
          return list;
        }
      }
    }
  } catch (sErr) {
    console.warn('[CardService] Scryfall direct prints fallback error:', sErr);
  }

  if (options?.paperOnly) {
    const existing = localCardCache.get(queryName.toLowerCase()) || localCardCache.get(clean.toLowerCase());
    return existing && !isDigitalOnlyCard(existing) ? [existing] : [];
  }

  // Only if ZERO paper versions exist anywhere, fall back to digital-only printings
  if (digitalFallbackPrints.length > 0) {
    printsCache.set(cacheKey, digitalFallbackPrints);
    return digitalFallbackPrints;
  }

  const existing = localCardCache.get(queryName.toLowerCase()) || localCardCache.get(clean.toLowerCase());
  return existing ? [existing] : [];
}

export async function getRandomCard(_q?: string): Promise<ScryfallCard | null> {
  const allCached = Array.from(localCardCache.values());
  if (allCached.length > 0) {
    const idx = Math.floor(Math.random() * allCached.length);
    return allCached[idx];
  }
  return null;
}

/**
 * Batch update cards with fresh market prices from Scryfall
 * Scryfall allows up to 75 cards per batch request
 */
export const KNOWN_MEDIAN_PRICES: Record<string, number> = {
  'timetwister': 1809.00,
  'black lotus': 12500.00,
  'ancestral recall': 3950.00,
  'time walk': 4200.00,
  'mox sapphire': 3450.00,
  'mox jet': 3200.00,
  'mox ruby': 2950.00,
  'mox emerald': 2800.00,
  'mox pearl': 2750.00,
  'the tabernacle at pendrell vale': 3100.00,
  'bazaar of baghdad': 2100.00,
  'library of alexandria': 1450.00,
  'candelabra of tawnos': 850.00,
  'chains of mephistopheles': 1100.00,
  'drop of honey': 650.00,
  'juzám djinn': 1500.00,
  'chaos orb': 1200.00,
  'mishra\'s workshop': 2600.00,
  'diamond valley': 650.00,
  'guardian beast': 550.00,
};

export function getKnownMedianPrice(cardName?: string): number | undefined {
  if (!cardName) return undefined;
  const clean = cardName.trim().toLowerCase();
  return KNOWN_MEDIAN_PRICES[clean];
}

const cardNameMedianPriceCache = new Map<string, number>();

/**
 * Calculates the median market price across all available paper prints of a card from database prints.
 * Used as an accurate fallback when a specific printing does not have a direct USD market price (e.g. Timetwister).
 */
export async function fetchCardMedianPrice(cardName: string): Promise<number | undefined> {
  if (!cardName || typeof cardName !== 'string') return undefined;
  const cleanName = cardName.trim().toLowerCase();
  if (!cleanName) return undefined;
  if (cardNameMedianPriceCache.has(cleanName)) {
    return cardNameMedianPriceCache.get(cleanName);
  }

  const staticFallback = KNOWN_MEDIAN_PRICES[cleanName];

  try {
    const prints = await fetchCardPrints(cardName);
    const prices: number[] = [];
    if (prints && Array.isArray(prints)) {
      for (const c of prints) {
        if (c.prices?.usd) {
          const p = parseFloat(c.prices.usd);
          if (!isNaN(p) && p > 0) prices.push(p);
        } else if (c.prices?.usd_foil) {
          const p = parseFloat(c.prices.usd_foil);
          if (!isNaN(p) && p > 0) prices.push(p);
        } else if (c.prices?.eur) {
          const p = parseFloat(c.prices.eur) * 1.08;
          if (!isNaN(p) && p > 0) prices.push(p);
        }
      }
    }
    if (prices.length > 0) {
      prices.sort((a, b) => a - b);
      const mid = Math.floor(prices.length / 2);
      const median = prices.length % 2 !== 0 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
      const roundedMedian = parseFloat(median.toFixed(2));
      cardNameMedianPriceCache.set(cleanName, roundedMedian);
      return roundedMedian;
    }
  } catch (err) {
    console.warn('[CardService] Failed to calculate median price for', cardName, err);
  }

  if (staticFallback) {
    cardNameMedianPriceCache.set(cleanName, staticFallback);
    return staticFallback;
  }
  return undefined;
}

export interface CardPriceResult {
  usd?: number;
  usdFoil?: number;
  eur?: number;
  isEstimated?: boolean;
}

/**
 * Batch update cards with fresh market prices from API database.
 */
export async function fetchBatchCardPrices(scryfallIds: string[]): Promise<Map<string, CardPriceResult>> {
  const priceMap = new Map<string, CardPriceResult>();
  if (!Array.isArray(scryfallIds) || scryfallIds.length === 0) return priceMap;

  // 1. Resolve from memory / localCardCache first
  const missingIds: string[] = [];
  for (const id of scryfallIds) {
    if (!id || typeof id !== 'string') continue;
    const cached = cardByIdCache.get(id.toLowerCase());
    if (cached) {
      const usd = cached.prices?.usd ? parseFloat(cached.prices.usd) : undefined;
      const usdFoil = cached.prices?.usd_foil ? parseFloat(cached.prices.usd_foil) : undefined;
      const eur = cached.prices?.eur ? parseFloat(cached.prices.eur) : undefined;
      priceMap.set(id, { usd, usdFoil, eur });
    } else {
      missingIds.push(id);
    }
  }

  // 2. Fetch missing cards from API in batches using /deckbuilder/cards/lookup
  if (missingIds.length > 0) {
    const chunkSize = 100;
    for (let i = 0; i < missingIds.length; i += chunkSize) {
      const chunk = missingIds.slice(i, i + chunkSize);
      try {
        const res = await apiFetch('/deckbuilder/cards/lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify(chunk.map((id) => ({ id }))),
        });
        if (res.ok) {
          const json = await res.json();
          if (json.data && Array.isArray(json.data)) {
            for (const raw of json.data) {
              if (raw && raw.id) {
                const norm = normalizeFrostpointCard(raw);
                cardByIdCache.set(raw.id.toLowerCase(), norm);
                const usd = norm.prices?.usd ? parseFloat(norm.prices.usd) : undefined;
                const usdFoil = norm.prices?.usd_foil ? parseFloat(norm.prices.usd_foil) : undefined;
                const eur = norm.prices?.eur ? parseFloat(norm.prices.eur) : undefined;
                priceMap.set(raw.id, { usd, usdFoil, eur });
              }
            }
          }
        }
      } catch (err) {
        // Silently handle error
      }
    }
  }

  return priceMap;
}

export interface BatchCardFetchItem {
  name: string;
  set?: string;
  id?: string;
  scryfallId?: string;
  collectorNumber?: string;
  collector_number?: string;
}

/**
 * Batch resolve cards using Scryfall ID, set & collector number, or card name.
 * Uses Scryfall collection endpoint for exact printings/editions, and Frostpointlabs for generic lookups.
 */
export async function fetchBatchCardsCollection(
  cardsToFetch: BatchCardFetchItem[],
  onProgress?: (completed: number, total: number) => void
): Promise<Map<string, ScryfallCard>> {
  const cardMap = new Map<string, ScryfallCard>();
  if (!Array.isArray(cardsToFetch) || cardsToFetch.length === 0) return cardMap;

  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // Deduplicate identifiers
  const seenKeys = new Set<string>();
  const uniqueItems: BatchCardFetchItem[] = [];

  for (const item of cardsToFetch) {
    if (!item || typeof item !== 'object') continue;
    const rawId = (typeof item.id === 'string' && uuidRegex.test(item.id)) ? item.id.toLowerCase() : (typeof item.scryfallId === 'string' && uuidRegex.test(item.scryfallId)) ? item.scryfallId.toLowerCase() : '';
    const collNum = String(item.collectorNumber ?? item.collector_number ?? '').trim();
    const setCode = (typeof item.set === 'string' ? item.set : '').toLowerCase().trim();
    const nameStr = (typeof item.name === 'string' ? item.name : '').toLowerCase().trim();

    const key = rawId ? `id:${rawId}` : (setCode && collNum) ? `setnum:${setCode}|${collNum}` : `${nameStr}|${setCode}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueItems.push(item);
    }
  }

  // Check local cache first to cut down on extraneous network requests
  const itemsToFetch: BatchCardFetchItem[] = [];
  for (const item of uniqueItems) {
    const rawId = (typeof item.id === 'string' && uuidRegex.test(item.id)) ? item.id.toLowerCase() : (typeof item.scryfallId === 'string' && uuidRegex.test(item.scryfallId)) ? item.scryfallId.toLowerCase() : '';
    const exact = (typeof item.name === 'string' ? item.name : '').toLowerCase().trim();
    const front = exact.split(' // ')[0].trim();
    const canonical = getCanonicalCardName(typeof item.name === 'string' ? item.name : '').toLowerCase().trim();
    const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
    const stripQuotes = stripCardQuotes(exact).toLowerCase();
    const stripQuotesFront = stripCardQuotes(front).toLowerCase();
    const setCode = (typeof item.set === 'string' ? item.set : '').toLowerCase().trim();

    const cachedById = rawId ? cardByIdCache.get(rawId) : null;
    const cachedByName = (!rawId && !setCode) ? (
      localCardCache.get(exact) ||
      localCardCache.get(front) ||
      localCardCache.get(canonical) ||
      localCardCache.get(canonicalFront) ||
      localCardCache.get(stripQuotes) ||
      localCardCache.get(stripQuotesFront)
    ) : null;
    const cached = cachedById || cachedByName;

    const cachedNeedsRichType = Boolean(
      cached &&
      isBareStrippedCardType(cached.type_line, cached.name) &&
      !getCachedFullTypeLine(cached.name, cached.id)
    );

    if (cached && !cachedNeedsRichType) {
      if (cached.id) cardMap.set(cached.id.toLowerCase(), cached);
      if (exact) cardMap.set(exact, cached);
      if (front) cardMap.set(front, cached);
      if (cached.set && cached.collector_number) {
        cardMap.set(`${cached.set.toLowerCase()}|${cached.collector_number}`, cached);
      }
      if (cached.set && exact) {
        cardMap.set(`${exact}|${cached.set.toLowerCase()}`, cached);
      }
    } else {
      itemsToFetch.push(item);
    }
  }

  const totalCount = uniqueItems.length;
  let resolvedCount = uniqueItems.length - itemsToFetch.length;
  if (onProgress) onProgress(resolvedCount, totalCount);

  if (itemsToFetch.length === 0) {
    return cardMap;
  }

  // Helper to ingest and cache a ScryfallCard
  const registerCard = (raw: any) => {
    if (!raw || typeof raw.name !== 'string' || !raw.name) return;
    const normalized = normalizeFrostpointCard(raw);
    if (!normalized || typeof normalized.name !== 'string') return;
    const exactLower = normalized.name.toLowerCase().trim();
    const frontName = exactLower.split(/\s*\/\/\s*/)[0].trim();
    const canonicalName = getCanonicalCardName(normalized.name).toLowerCase().trim();
    const canonicalFront = canonicalName.split(/\s*\/\/\s*/)[0].trim();
    const setLower = (typeof normalized.set === 'string' ? normalized.set : '').toLowerCase().trim();
    const collNum = String(normalized.collector_number ?? '').trim();

    if (normalized.id) {
      const normId = normalized.id.toLowerCase().trim();
      cardMap.set(normId, normalized);
      cardByIdCache.set(normalized.id, normalized);
    }
    if (setLower && collNum) {
      cardMap.set(`${setLower}|${collNum}`, normalized);
    }
    if (isDigitalOnlyCard(normalized) || normalized.digital) {
      return;
    }
    if (setLower && exactLower) {
      cardMap.set(`${exactLower}|${setLower}`, normalized);
    }
    if (setLower && frontName) {
      cardMap.set(`${frontName}|${setLower}`, normalized);
    }
    if (setLower && canonicalFront) {
      cardMap.set(`${canonicalFront}|${setLower}`, normalized);
    }
    cardMap.set(exactLower, normalized);
    cardMap.set(frontName, normalized);
    cardMap.set(canonicalName, normalized);
    if (canonicalFront) cardMap.set(canonicalFront, normalized);
    localCardCache.set(exactLower, normalized);
    localCardCache.set(frontName, normalized);
    localCardCache.set(canonicalName, normalized);
    if (canonicalFront) localCardCache.set(canonicalFront, normalized);

    // Also register quote-stripped & quote-variation keys
    const stripQuotesExact = stripCardQuotes(exactLower).toLowerCase();
    const stripQuotesFront = stripCardQuotes(frontName).toLowerCase();
    if (stripQuotesExact) {
      cardMap.set(stripQuotesExact, normalized);
      localCardCache.set(stripQuotesExact, normalized);
    }
    if (stripQuotesFront) {
      cardMap.set(stripQuotesFront, normalized);
      localCardCache.set(stripQuotesFront, normalized);
    }
    const normQuotesExact = normalizeCardQuotes(exactLower).toLowerCase();
    if (normQuotesExact && normQuotesExact !== exactLower) {
      cardMap.set(normQuotesExact, normalized);
      localCardCache.set(normQuotesExact, normalized);
    }
    const commaQuoteNorm = exactLower.replace(/,\s*"/g, ' "');
    if (commaQuoteNorm && commaQuoteNorm !== exactLower) {
      cardMap.set(commaQuoteNorm, normalized);
      localCardCache.set(commaQuoteNorm, normalized);
    }
    const addCommaQuote = exactLower.replace(/([a-zA-Z0-9])\s*"/g, '$1, "');
    if (addCommaQuote && addCommaQuote !== exactLower) {
      cardMap.set(addCommaQuote, normalized);
      localCardCache.set(addCommaQuote, normalized);
    }
  };

  const isPopulatedCard = (c: any) => {
    if (!c) return false;
    const rawTypeSource = typeof c.type_line === 'string'
      ? c.type_line
      : typeof c.type === 'string'
      ? c.type
      : typeof c.card_faces?.[0]?.type_line === 'string'
      ? c.card_faces[0].type_line
      : '';
    const rawType = rawTypeSource.trim();
    const hasValidType = Boolean(rawType) && rawType.toLowerCase() !== 'no card type found' && rawType.toLowerCase() !== 'card';
    const isConspiracy = isConspiracyCardName(c.name);
    const hasKnown = Boolean(getKnownCardType(c.name));
    const hasMeaningfulData = Boolean(
      (typeof c.mana_cost === 'string' && c.mana_cost.trim() !== '') ||
      (typeof c.oracle_text === 'string' && c.oracle_text.trim() !== '') ||
      (c.image_uris && (c.image_uris.normal || c.image_uris.large)) ||
      (c.image_url && typeof c.image_url === 'string' && c.image_url.trim() !== '')
    );
    return Boolean((hasValidType || isConspiracy || hasKnown) && (hasMeaningfulData || hasValidType || isConspiracy || hasKnown));
  };

  // 1. Primary resolution: Use FrostpointApi /deckbuilder/cards/lookup for bulk resolution
  // This avoids Scryfall CORS / Cloudflare rate limits and resolves against the 109k+ cards in Turso DB.
  const fpChunkSize = 75;
  for (let i = 0; i < itemsToFetch.length; i += fpChunkSize) {
    const chunk = itemsToFetch.slice(i, i + fpChunkSize);
    const lookupPayload = chunk.map((it) => {
      const cleanId = (it.id && uuidRegex.test(it.id)) ? it.id : (it.scryfallId && uuidRegex.test(it.scryfallId)) ? it.scryfallId : undefined;
      const cleanSet = (it.set || '').trim().toLowerCase();
      const collNum = String(it.collectorNumber || it.collector_number || '').trim();
      const rawName = (it.name || '').trim();
      const canonical = getCanonicalCardName(rawName);
      const cleanFront = canonical.split(/\s*\/\/\s*/)[0].trim();
      const cleanName = cleanFront || canonical || rawName;

      if (cleanId) {
        return { id: cleanId };
      }
      if (cleanSet && collNum) {
        const obj: any = { set: cleanSet, collector_number: collNum };
        if (cleanName) obj.name = cleanName;
        return obj;
      }
      const itemObj: any = {};
      if (cleanName) itemObj.name = cleanName;
      if (cleanSet) itemObj.set = cleanSet;
      if (collNum) itemObj.collector_number = collNum;
      return itemObj;
    });

    try {
      const res = await apiFetch('/deckbuilder/cards/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(lookupPayload),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.data && Array.isArray(json.data)) {
          GamechangerService.registerCardsFromLookup(json.data);
          for (const raw of json.data) {
            if (isPopulatedCard(raw)) {
              registerCard(raw);
            }
          }
        }
      }
    } catch (err) {
      console.warn('[CardService] Frostpoint lookup chunk error:', err);
    }

    resolvedCount = Math.min(totalCount, resolvedCount + chunk.length);
    if (onProgress) onProgress(resolvedCount, totalCount);
  }

  // 2. Identify any items still unresolved OR having bare/stripped single-word types (e.g. "Creature" without Legendary/subtypes)
  const unresolvedItems: BatchCardFetchItem[] = [];
  for (const item of itemsToFetch) {
    const rawId = (typeof item.id === 'string' && uuidRegex.test(item.id)) ? item.id.toLowerCase() : (typeof item.scryfallId === 'string' && uuidRegex.test(item.scryfallId)) ? item.scryfallId.toLowerCase() : '';
    const exact = (typeof item.name === 'string' ? item.name : '').toLowerCase().trim();
    const front = exact.split(' // ')[0].trim();
    const setCode = (typeof item.set === 'string' ? item.set : '').toLowerCase().trim();
    const collNum = String(item.collectorNumber ?? item.collector_number ?? '').trim();

    const canonical = getCanonicalCardName(typeof item.name === 'string' ? item.name : '').toLowerCase().trim();
    const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
    const stripQuotes = stripCardQuotes(exact).toLowerCase();
    const stripQuotesFront = stripCardQuotes(front).toLowerCase();

    const matchedCard =
      (rawId ? (cardMap.get(rawId) || cardByIdCache.get(rawId)) : undefined) ||
      (setCode && collNum ? cardMap.get(`${setCode}|${collNum}`) : undefined) ||
      (setCode && exact ? cardMap.get(`${exact}|${setCode}`) : undefined) ||
      (setCode && front ? cardMap.get(`${front}|${setCode}`) : undefined) ||
      (setCode && canonicalFront ? cardMap.get(`${canonicalFront}|${setCode}`) : undefined) ||
      (setCode && stripQuotesFront ? cardMap.get(`${stripQuotesFront}|${setCode}`) : undefined) ||
      cardMap.get(exact) ||
      cardMap.get(front) ||
      cardMap.get(canonical) ||
      cardMap.get(canonicalFront) ||
      cardMap.get(stripQuotes) ||
      cardMap.get(stripQuotesFront);

    const needsRichType = Boolean(
      matchedCard &&
      isBareStrippedCardType(matchedCard.type_line, matchedCard.name) &&
      !getCachedFullTypeLine(matchedCard.name, matchedCard.id)
    );

    if (!matchedCard || needsRichType) {
      unresolvedItems.push(item);
    }
  }

  // 2b. Direct backend fetch for any unresolved IDs (bypassing Scryfall CORS entirely)
  const unresolvedWithId = unresolvedItems.filter((it) => {
    const rawId = (it.id && uuidRegex.test(it.id)) ? it.id.toLowerCase() : (it.scryfallId && uuidRegex.test(it.scryfallId)) ? it.scryfallId.toLowerCase() : '';
    return Boolean(rawId && !cardMap.has(rawId) && !cardByIdCache.has(rawId));
  });

  if (unresolvedWithId.length > 0) {
    await Promise.all(unresolvedWithId.map(async (it) => {
      const idToFetch = (it.id && uuidRegex.test(it.id)) ? it.id : it.scryfallId;
      if (!idToFetch) return;
      try {
        const fetched = await getCardById(idToFetch);
        if (fetched) {
          registerCard(fetched);
        }
      } catch {}
    }));
  }

  // 3. Fallback to Scryfall for unresolved items (or stripped types) with strict rate-limiting (100ms) and retry resilience
  if (unresolvedItems.length > 0) {
    const scryChunkSize = 75;
    for (let i = 0; i < unresolvedItems.length; i += scryChunkSize) {
      const scryChunk = unresolvedItems.slice(i, i + scryChunkSize);

      // Throttling: Respect Scryfall's 50-100ms delay policy to prevent Cloudflare 429 & CORS blocks
      if (i > 0) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      try {
        const identifiers = scryChunk.map((it) => {
          const cleanId = (it.id && uuidRegex.test(it.id)) ? it.id : (it.scryfallId && uuidRegex.test(it.scryfallId)) ? it.scryfallId : undefined;
          if (cleanId) {
            return { id: cleanId };
          }
          const cleanSet = (it.set || '').trim().toLowerCase();
          const collNum = String(it.collectorNumber || it.collector_number || '').trim();
          if (cleanSet && collNum) {
            return { set: cleanSet, collector_number: collNum };
          }
          const rawName = (it.name || '').trim();
          const canonical = getCanonicalCardName(rawName);
          const cleanFront = canonical.split(/\s*\/\/\s*/)[0].trim();
          const queryName = cleanFront || canonical || rawName;
          if (cleanSet && queryName) {
            return { name: queryName, set: cleanSet };
          }
          return { name: queryName };
        });

        const fetchScryfallBatch = async () => {
          return fetch('https://api.scryfall.com/cards/collection', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ identifiers }),
          });
        };

        let sRes = await fetchScryfallBatch().catch(() => null);
        if (sRes && sRes.status === 429) {
          // Rate limited, wait 600ms and retry once
          await new Promise((resolve) => setTimeout(resolve, 600));
          sRes = await fetchScryfallBatch().catch(() => null);
        }

        if (sRes && sRes.ok) {
          const sJson = await sRes.json().catch(() => null);
          if (sJson && sJson.data && Array.isArray(sJson.data)) {
            GamechangerService.registerCardsFromLookup(sJson.data);
            for (const raw of sJson.data) {
              registerCard(raw);
            }
          }

          // If some items were not found with set or id, retry them by name
          if (sJson && sJson.not_found && Array.isArray(sJson.not_found) && sJson.not_found.length > 0) {
            const retryItems = sJson.not_found
              .filter((nf) => nf && nf.name)
              .map((nf) => ({ name: nf.name }));
            if (retryItems.length > 0) {
              await new Promise((resolve) => setTimeout(resolve, 100));
              try {
                const retryRes = await fetch('https://api.scryfall.com/cards/collection', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                  body: JSON.stringify({ identifiers: retryItems }),
                });
                if (retryRes.ok) {
                  const retryJson = await retryRes.json().catch(() => null);
                  if (retryJson && retryJson.data && Array.isArray(retryJson.data)) {
                    GamechangerService.registerCardsFromLookup(retryJson.data);
                    for (const raw of retryJson.data) {
                      registerCard(raw);
                    }
                  }
                }
              } catch {}
            }
          }
        }
      } catch (err) {
        // Silently handle Scryfall batch network / CORS errors so collection imports continue uninterrupted
      }
    }
  }

  // 4. Replace any digital-only matches with their paper printing whenever a paper version exists
  //    (only keeping a digital-only card if it is truly the only version of that card).
  for (const item of itemsToFetch) {
    const rawId = (typeof item.id === 'string' && uuidRegex.test(item.id))
      ? item.id.toLowerCase()
      : (typeof item.scryfallId === 'string' && uuidRegex.test(item.scryfallId))
      ? item.scryfallId.toLowerCase()
      : '';
    const exact = (typeof item.name === 'string' ? item.name : '').toLowerCase().trim();
    const front = exact.split(/\s*\/\/\s*/)[0].trim();
    const setCode = (typeof item.set === 'string' ? item.set : '').toLowerCase().trim();
    const collNum = String(item.collectorNumber ?? item.collector_number ?? '').trim();

    const matched =
      (rawId ? (cardMap.get(rawId) || cardByIdCache.get(rawId)) : undefined) ||
      (setCode && collNum ? cardMap.get(`${setCode}|${collNum}`) : undefined) ||
      (setCode && exact ? cardMap.get(`${exact}|${setCode}`) : undefined) ||
      cardMap.get(exact) ||
      cardMap.get(front);

    const itemLooksDigital = Boolean((matched && isDigitalOnlyCard(matched)) || isDigitalOnlyCard({ set: setCode }));
    if (!itemLooksDigital) continue;

    const paperReplacement = await resolvePaperPrintingForDigitalCard(matched || item);
    if (paperReplacement && !isDigitalOnlyCard(paperReplacement)) {
      registerCard(paperReplacement);
      if (rawId) cardMap.set(rawId, paperReplacement);
      if (setCode && collNum) cardMap.set(`${setCode}|${collNum}`, paperReplacement);
      if (setCode && exact) cardMap.set(`${exact}|${setCode}`, paperReplacement);
      if (setCode && front) cardMap.set(`${front}|${setCode}`, paperReplacement);
      if (exact) cardMap.set(exact, paperReplacement);
      if (front) cardMap.set(front, paperReplacement);
    } else if (matched) {
      // Confirmed digital-only card with zero paper printings: keep it accessible by name too
      if (exact && !cardMap.has(exact)) cardMap.set(exact, matched);
      if (front && !cardMap.has(front)) cardMap.set(front, matched);
    }
  }

  persistLocalCards();
  persistFullTypes();
  return cardMap;
}

const activeTypeResolutionKeys = new Set<string>();

/**
 * Resolves full authoritative type lines (including Legendary, Basic, multi-types, and subtypes)
 * from Scryfall /cards/collection for any cards whose stored type_line is missing or bare single-word
 * (e.g. "Creature" instead of "Legendary Creature — Phyrexian Horror").
 * Caches every verified result in localStorage so each card is fetched at most once.
 */
export async function resolveMissingCardTypesInBackground(
  cards: Array<{
    name?: string;
    scryfallId?: string;
    id?: string;
    type_line?: string;
    typeLine?: string;
  }>,
  options?: { onBatchResolved?: () => void; signal?: AbortSignal }
): Promise<number> {
  if (!Array.isArray(cards) || cards.length === 0) return 0;

  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const highPriority: Array<{ key: string; identifier: { id: string } | { name: string }; name: string; scryfallId?: string }> = [];
  const lowPriority: Array<{ key: string; identifier: { id: string } | { name: string }; name: string; scryfallId?: string }> = [];
  const seenKeys = new Set<string>();

  for (const c of cards) {
    if (!c || !c.name) continue;
    if (isConspiracyCardName(c.name) || getKnownCardType(c.name)) continue;

    const rawType = (c.type_line || c.typeLine || '').trim();
    const scryId = (c.scryfallId && uuidRegex.test(c.scryfallId))
      ? c.scryfallId.toLowerCase()
      : (c.id && uuidRegex.test(c.id))
        ? c.id.toLowerCase()
        : undefined;

    const needsCheck =
      !rawType ||
      isInvalidCardType(rawType) ||
      isBareStrippedCardType(rawType, c.name);
    if (!needsCheck) continue;

    // Already verified in persistent fullTypeCache or rich localCardCache?
    if (getCachedFullTypeLine(c.name, scryId)) continue;

    const canonical = getCanonicalCardName(c.name).trim();
    const front = canonical.split(/\s*\/\/\s*/)[0].trim();
    if (!front) continue;

    const dedupeKey = front.toLowerCase();
    if (seenKeys.has(dedupeKey) || activeTypeResolutionKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const entry = {
      key: dedupeKey,
      identifier: scryId ? { id: scryId } : { name: front },
      name: front,
      scryfallId: scryId,
    };

    const rawLower = rawType.toLowerCase();
    if (!rawType || rawLower === 'creature' || rawLower === 'planeswalker' || rawLower === 'battle') {
      highPriority.push(entry);
    } else {
      lowPriority.push(entry);
    }
  }

  const queue = [...highPriority, ...lowPriority];
  if (queue.length === 0) return 0;

  let resolvedTotal = 0;
  const chunkSize = 75;

  for (let i = 0; i < queue.length; i += chunkSize) {
    if (options?.signal?.aborted) break;
    const chunk = queue.slice(i, i + chunkSize);
    chunk.forEach((item) => activeTypeResolutionKeys.add(item.key));

    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 110));
      if (options?.signal?.aborted) {
        chunk.forEach((item) => activeTypeResolutionKeys.delete(item.key));
        break;
      }
    }

    try {
      const fetchBatch = () =>
        fetch('https://api.scryfall.com/cards/collection', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          body: JSON.stringify({ identifiers: chunk.map((it) => it.identifier) }),
          signal: options?.signal,
        });

      let res = await fetchBatch().catch(() => null);
      if (res && res.status === 429) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        if (!options?.signal?.aborted) {
          res = await fetchBatch().catch(() => null);
        }
      }

      if (res && res.ok) {
        const json = await res.json().catch(() => null);
        if (json && Array.isArray(json.data) && json.data.length > 0) {
          let batchUpdated = 0;
          for (const raw of json.data) {
            const norm = normalizeFrostpointCard(raw);
            if (norm && norm.name && norm.type_line && !isInvalidCardType(norm.type_line)) {
              recordVerifiedFullTypeLine(norm.name, norm.id, norm.type_line);
              registerCardInLocalCache(norm);
              batchUpdated++;
            }
          }
          if (batchUpdated > 0) {
            resolvedTotal += batchUpdated;
            persistFullTypes();
            persistLocalCards();
            options?.onBatchResolved?.();
          }
        }
      }
    } catch {
      // Non-fatal background enrichment
    } finally {
      chunk.forEach((item) => activeTypeResolutionKeys.delete(item.key));
    }
  }

  return resolvedTotal;
}
export function toHighResImageUrl(url?: string, scryfallId?: string, name?: string): string {
  if (url && typeof url === 'string' && url.trim() !== '') {
    let upgraded = url
      .replace('/small/', '/large/')
      .replace('/normal/', '/large/')
      .replace('version=small', 'version=large')
      .replace('version=normal', 'version=large');
    if (upgraded.includes('format=image') && !upgraded.includes('version=')) {
      upgraded += '&version=large';
    }
    return upgraded;
  }
  if (scryfallId) {
    return `https://api.scryfall.com/cards/${scryfallId}?format=image&version=large`;
  }
  if (name && typeof name === 'string' && name.trim() !== '') {
    const cleanName = name.split(' // ')[0].trim();
    return `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(cleanName)}&format=image&version=large`;
  }
  return 'https://cards.scryfall.io/back.jpg';
}

/**
 * Global resilient onError event handler for card <img> elements.
 * Seamlessly fails over from broken/cached CDN URLs to Scryfall API ID or named image lookup,
 * and finally to the MTG card back image.
 */
export function handleCardImageError(
  e: React.SyntheticEvent<HTMLImageElement, Event>,
  card?: { scryfallId?: string; name?: string; imageUrl?: string } | string
): void {
  const target = e.currentTarget;
  if (!target) return;

  const currentSrc = target.src || '';
  const scryId = typeof card === 'object' ? card?.scryfallId : undefined;
  const name = typeof card === 'object' ? card?.name : (typeof card === 'string' ? card : undefined);

  if (scryId && !currentSrc.includes(`/cards/${scryId}`)) {
    target.src = `https://api.scryfall.com/cards/${scryId}?format=image&version=large`;
    return;
  }

  if (name && typeof name === 'string' && name.trim() !== '' && !currentSrc.includes('/cards/named')) {
    const cleanName = name.split(' // ')[0].trim();
    target.src = `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(cleanName)}&format=image&version=large`;
    return;
  }

  if (!currentSrc.includes('back.jpg')) {
    target.src = 'https://cards.scryfall.io/back.jpg';
  }
}

/**
 * Extracts card image uri safely, handling double-faced, transform, and flip cards,
 * with fallbacks across all size versions and Scryfall redirect URLs.
 */
export function getCardImageUrl(
  card: ScryfallCard | { image_uris?: any; card_faces?: any[]; imageUrl?: string; id?: string; scryfallId?: string; name?: string },
  version: 'normal' | 'large' | 'art_crop' | 'small' = 'large'
): string {
  if (!card) return 'https://cards.scryfall.io/back.jpg';

  // 1. Direct imageUrl property if already stored
  if ((card as any).imageUrl && typeof (card as any).imageUrl === 'string' && (card as any).imageUrl.trim() !== '') {
    // If art_crop was specifically requested and imageUrl is not art_crop, try image_uris first
    if (version !== 'art_crop' || !(card as any).image_uris?.art_crop) {
      let storedUrl = (card as any).imageUrl;
      if (storedUrl.includes('version=small')) {
        storedUrl = storedUrl.replace('version=small', `version=${version === 'small' ? 'normal' : version}`);
      }
      if (storedUrl.includes('version=normal') && version === 'large') {
        storedUrl = storedUrl.replace('version=normal', 'version=large');
      }
      if (storedUrl.includes('/small/') && version !== 'small') {
        storedUrl = storedUrl.replace('/small/', '/large/');
      }
      if (storedUrl.includes('/normal/') && version === 'large') {
        storedUrl = storedUrl.replace('/normal/', '/large/');
      }
      return storedUrl;
    }
  }

  // 2. Check root image_uris with size fallback cascade
  if (card.image_uris) {
    if (version === 'large' && card.image_uris.large) return card.image_uris.large;
    if (card.image_uris[version]) return card.image_uris[version];
    if (card.image_uris.large) return card.image_uris.large;
    if (card.image_uris.normal) return card.image_uris.normal;
    if (card.image_uris.small) return card.image_uris.small;
    if (card.image_uris.art_crop) return card.image_uris.art_crop;
  }

  // 3. Check card_faces for double-faced / transform / modal cards
  if (card.card_faces && Array.isArray(card.card_faces) && card.card_faces.length > 0) {
    const frontFace = card.card_faces[0];
    if (frontFace.image_uris) {
      if (version === 'large' && frontFace.image_uris.large) return frontFace.image_uris.large;
      if (frontFace.image_uris[version]) return frontFace.image_uris[version];
      if (frontFace.image_uris.large) return frontFace.image_uris.large;
      if (frontFace.image_uris.normal) return frontFace.image_uris.normal;
      if (frontFace.image_uris.small) return frontFace.image_uris.small;
      if (frontFace.image_uris.art_crop) return frontFace.image_uris.art_crop;
    }
  }

  // 4. Direct Scryfall ID redirect fallback
  const cardId = card.id || (card as any).scryfallId;
  if (cardId) {
    const scryfallVersion = version === 'art_crop' ? 'art_crop' : version === 'small' ? 'small' : 'large';
    return `https://api.scryfall.com/cards/${cardId}?format=image&version=${scryfallVersion}`;
  }

  // 5. Named card image lookup fallback
  const cardName = (card as any).name;
  if (cardName && typeof cardName === 'string' && cardName.trim() !== '') {
    const cleanName = cardName.split(' // ')[0].trim();
    return `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(cleanName)}&format=image&version=${version === 'small' ? 'small' : 'large'}`;
  }

  return 'https://cards.scryfall.io/back.jpg';
}

const DOUBLE_FACED_LAYOUTS = new Set([
  'transform',
  'modal_dfc',
  'reversible_card',
  'double_faced_token',
  'art_series',
]);

export function getCardBackImageUrl(
  card: ScryfallCard | {
    card_faces?: any[];
    id?: string;
    scryfallId?: string;
    backImageUrl?: string;
    back_image_url?: string;
    layout?: string;
    name?: string;
  }
): string | undefined {
  if (!card) return undefined;

  const explicitBack = (card as any).backImageUrl || (card as any).back_image_url;
  if (explicitBack && typeof explicitBack === 'string') {
    return explicitBack;
  }

  const cardId = (card as any).scryfallId || card.id;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validUuid = cardId && uuidRegex.test(String(cardId).trim()) ? String(cardId).trim() : undefined;

  const resolveFromFaces = (target: any, preferredUuid?: string): string | undefined => {
    if (!target || !Array.isArray(target.card_faces) || target.card_faces.length < 2) {
      return undefined;
    }
    const backFace = target.card_faces[1];
    if (backFace?.image_uris) {
      return (
        backFace.image_uris.normal ||
        backFace.image_uris.large ||
        backFace.image_uris.small ||
        backFace.image_uris.art_crop
      );
    }
    const layout = String(target.layout || '').toLowerCase();
    if (DOUBLE_FACED_LAYOUTS.has(layout)) {
      const idToUse = preferredUuid || target.id || target.scryfallId;
      if (idToUse && uuidRegex.test(String(idToUse).trim())) {
        return `https://api.scryfall.com/cards/${String(idToUse).trim()}?format=image&face=back`;
      }
    }
    return undefined;
  };

  const direct = resolveFromFaces(card, validUuid);
  if (direct) return direct;

  const layout = String((card as any).layout || '').toLowerCase();
  if (DOUBLE_FACED_LAYOUTS.has(layout) && validUuid) {
    return `https://api.scryfall.com/cards/${validUuid}?format=image&face=back`;
  }

  // Fallback: look up cached Scryfall metadata for saved DeckCards / CollectionCards
  const cachedById = validUuid ? cardByIdCache.get(validUuid.toLowerCase()) : undefined;
  if (cachedById) {
    const fromIdCache = resolveFromFaces(cachedById, validUuid);
    if (fromIdCache) return fromIdCache;
  }

  if (card.name && card.name.includes('//')) {
    const cachedByName = getCardFromLocalCache(card.name);
    if (cachedByName) {
      const hasDfcLayout = DOUBLE_FACED_LAYOUTS.has(String(cachedByName.layout || '').toLowerCase());
      const hasBackFaceImage = Boolean(cachedByName.card_faces?.[1]?.image_uris);
      if (hasDfcLayout || hasBackFaceImage) {
        if (validUuid && cachedByName.id && validUuid.toLowerCase() !== cachedByName.id.toLowerCase()) {
          return `https://api.scryfall.com/cards/${validUuid}?format=image&face=back`;
        }
        const fromNameCache = resolveFromFaces(cachedByName, validUuid);
        if (fromNameCache) return fromNameCache;
      }
    }
  }

  return undefined;
}

/**
 * Loads available partner/background options strictly from the database API (never Scryfall).
 * Uses exact partner matching rules (e.g. generic Partner pairs only with generic Partner,
 * "Partner - Character Select" pairs only with other "Partner - Character Select",
 * "Choose a Background" pairs only with Background enchantments).
 */
export async function fetchAvailablePartnersFromApi(
  primaryCommander: { name: string; type_line?: string; oracle_text?: string; keywords?: string[] },
  currentPartner?: { name: string } | null
): Promise<ScryfallCard[]> {
  const pInfo = getCardPartnerInfo(primaryCommander);
  if (!pInfo.canHavePartner) return [];

  // 1. Get authoritative candidate names for this commander's partner mechanic
  const candidateNames = getCandidatePartnerNames(primaryCommander);
  if (candidateNames.length === 0) return [];

  // 2. Resolve candidate cards: check local cache first, fetch missing in parallel batches
  const resolvedCards: ScryfallCard[] = [];
  const missingNames: string[] = [];

  for (const name of candidateNames) {
    if (!name || typeof name !== 'string') continue;
    const exact = name.toLowerCase().trim();
    const front = exact.split(' // ')[0].trim();
    const cached = localCardCache.get(exact) || localCardCache.get(front);
    if (cached) {
      resolvedCards.push(cached);
    } else {
      missingNames.push(name);
    }
  }

  if (missingNames.length > 0) {
    // Fetch missing candidates in concurrent chunks of 12 for swift resolution (~2s)
    const chunkSize = 12;
    for (let i = 0; i < missingNames.length; i += chunkSize) {
      const chunk = missingNames.slice(i, i + chunkSize);
      const fetched = await Promise.all(
        chunk.map(async (name) => {
          try {
            const res = await apiFetch(`/deckbuilder/cards/${encodeURIComponent(name)}`);
            if (res.ok) {
              const json = await res.json();
              if (json.data) {
                const card = normalizeFrostpointCard(json.data);
                const exact = (card.name || name).toLowerCase().trim();
                localCardCache.set(exact, card);
                if (card.id) cardByIdCache.set(card.id, card);
                return card;
              }
            }
          } catch {}
          return null;
        })
      );
      for (const card of fetched) {
        if (card) resolvedCards.push(card);
      }
    }
    persistLocalCards();
  }

  // 3. Validate cards strictly against MTG partner rules
  const validPartners = filterAvailablePartners(primaryCommander, resolvedCards, currentPartner);

  // 4. Deduplicate by card name so only 1 entry per unique partner card is shown
  const seenNames = new Set<string>();
  const uniquePartners: ScryfallCard[] = [];
  for (const card of validPartners) {
    const cleanName = (card.name || '').toLowerCase().trim();
    if (!cleanName || seenNames.has(cleanName)) continue;
    seenNames.add(cleanName);
    uniquePartners.push(card);
  }

  return sortCardsByName(uniquePartners);
}
