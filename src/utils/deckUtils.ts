export function detectCardManaProduction(card: DeckCard, commanderColors: string[] = ['W', 'U', 'B', 'R', 'G']): string[] {
  if (!card) return [];
  const rawProduced = (card as any).produced_mana || (card as any).producedMana;
  if (Array.isArray(rawProduced) && rawProduced.length > 0) {
    return Array.from(new Set(rawProduced.filter((c: any): c is string => typeof c === 'string').map((c) => c.toUpperCase())));
  }

  const name = (typeof card.name === 'string' ? card.name : '').toLowerCase();
  const rawTypeLine = card.type_line || (card as any).typeLine;
  const typeLine = (typeof rawTypeLine === 'string' ? rawTypeLine : '').toLowerCase();
  const rawOracle = card.oracle_text || (card as any).oracleText;
  const oracleText = (typeof rawOracle === 'string' ? rawOracle : '').toLowerCase();

  const isLand = isCardLand(card);
  const isManaProducer = isLand || oracleText.includes('add ') || oracleText.includes('{t}: add');
  if (!isManaProducer) return [];

  const produced: Set<string> = new Set();

  // Basic lands
  if (name.includes('plains')) produced.add('W');
  if (name.includes('island')) produced.add('U');
  if (name.includes('swamp')) produced.add('B');
  if (name.includes('mountain')) produced.add('R');
  if (name.includes('forest')) produced.add('G');
  if (name.includes('wastes')) produced.add('C');

  // Any color lands / rocks
  if (
    oracleText.includes('any color') ||
    oracleText.includes('any one color') ||
    oracleText.includes('mana of any color') ||
    name.includes('command tower') ||
    name.includes('city of brass') ||
    name.includes('mana confluence') ||
    name.includes('exotic orchard') ||
    name.includes('reflecting pool') ||
    name.includes('birds of paradise') ||
    name.includes('arcane signet')
  ) {
    commanderColors.forEach((c) => produced.add(c));
  }

  // Fetchlands
  if (oracleText.includes('search your library for a plains')) produced.add('W');
  if (oracleText.includes('search your library for an island')) produced.add('U');
  if (oracleText.includes('search your library for a swamp')) produced.add('B');
  if (oracleText.includes('search your library for a mountain')) produced.add('R');
  if (oracleText.includes('search your library for a forest')) produced.add('G');

  // Specific symbols
  if (oracleText.includes('{w}')) produced.add('W');
  if (oracleText.includes('{u}')) produced.add('U');
  if (oracleText.includes('{b}')) produced.add('B');
  if (oracleText.includes('{r}')) produced.add('R');
  if (oracleText.includes('{g}')) produced.add('G');
  if (oracleText.includes('{c}')) produced.add('C');

  return Array.from(produced);
}

import { apiFetch } from '../config/apiConfig';
import { GamechangerService } from '../services/gamechangerService';
import { 
  getApiBaseUrl, 
  getRemoteDeckHistory, 
  getRemoteDeckHistorySnapshot, 
  compareDeckIterationsWithApi,
  formatDeckSummaryTextBlock,
  compareDeckFilesApi,
  formatCardsForApiComparison,
  formatCardsForDeckListApi,
  getCardApiName,
  compareDecks,
  CompareDecks
} from '../services/deckService';
import { Deck, DeckCard, DeckStats, MTGFormat, DeckHistoryItem, DeckDiff, DeckDiffItem, CollectionCard, ScryfallCard } from '../types/mtg';
import {
  getCardNames,
  getAllCardMatchNames,
  KNOWN_CONSPIRACY_NAMES,
  isConspiracyCardName,
  KNOWN_CARD_TYPES,
  getKnownCardType,
  getCanonicalCardName,
  normalizeCardQuotes
} from './cardNameUtils';

var cardCacheLookup: ((nameOrId: string) => any) | null = null;
export function setCardCacheLookup(fn: (nameOrId: string) => any) {
  cardCacheLookup = fn;
}

var fullTypeCacheLookup: ((name?: string, scryfallId?: string) => string | undefined) | null = null;
export function setFullTypeCacheLookup(fn: (name?: string, scryfallId?: string) => string | undefined) {
  fullTypeCacheLookup = fn;
}

const BARE_STRIPPED_CARD_TYPES = new Set([
  'creature',
  'planeswalker',
  'battle',
  'artifact',
  'enchantment',
  'land',
  'instant',
  'sorcery',
  'kindred',
]);

export function isBareStrippedCardType(t?: string, cardName?: string): boolean {
  if (!t || typeof t !== 'string') return false;
  const lower = t.trim().toLowerCase();
  if (!lower) return false;
  if (lower === 'creature' && (cardName || '').toLowerCase().trim() === 'nameless race') {
    return false;
  }
  return BARE_STRIPPED_CARD_TYPES.has(lower);
}

export function isInvalidCardType(t?: string): boolean {
  if (!t || typeof t !== 'string') return true;
  const lower = t.trim().toLowerCase();
  return !lower || lower === 'no card type found' || lower === 'card';
}

/**
 * Standard basic land card names for fallback matching (11 canonical MTG basic lands and variants):
 * Plains, Island, Swamp, Mountain, Forest, their Snow-Covered variants, and Wastes.
 */
export const BASIC_LAND_NAMES = new Set([
  'plains',
  'island',
  'swamp',
  'mountain',
  'forest',
  'wastes',
  'snow-covered plains',
  'snow-covered island',
  'snow-covered swamp',
  'snow-covered mountain',
  'snow-covered forest',
  'snow-covered wastes',
  'snow covered plains',
  'snow covered island',
  'snow covered swamp',
  'snow covered mountain',
  'snow covered forest',
  'snow covered wastes',
  'snowcovered plains',
  'snowcovered island',
  'snowcovered swamp',
  'snowcovered mountain',
  'snowcovered forest',
  'snowcovered wastes',
]);

/**
 * Normalizes a card name and checks if it matches one of the 11 MTG basic lands:
 * Plains, Island, Swamp, Mountain, Forest, the Snow-Covered variants of those 5, and Wastes.
 */
export function isBasicLandName(name: string | null | undefined): boolean {
  if (!name || typeof name !== 'string') return false;

  // 1. Separate front face if double-faced (split by '//')
  let clean = name.split('//')[0];

  // 2. Remove parenthetical or bracketed info (e.g. (MH1), (NEO), [2X2], etc.)
  clean = clean.replace(/\s*[\(\[].*?[\)\]]/g, ' ');

  // 3. Remove trailing foil tags, collector numbers, set codes, hashtags (e.g. #251, 251, *F*)
  clean = clean.replace(/\*f\*/gi, ' ');
  clean = clean.replace(/#\s*\d+.*$/i, ' ');
  clean = clean.replace(/\b\d+[a-z]?\b.*$/i, ' ');

  // 4. Standardize dashes (en-dash, em-dash, hyphens) and collapse whitespace
  clean = clean.replace(/[\u2013\u2014]/g, '-').trim().toLowerCase();

  if (BASIC_LAND_NAMES.has(clean)) {
    return true;
  }

  // Regex fallback matching all 11 basic lands:
  // Swamp, Island, Forest, Mountain, Plains, the Snow-Covered Variants of those 5, and Wastes
  return /^(snow[- ]?covered\s+)?(plains|island|swamp|mountain|forest|wastes)$/i.test(clean);
}

/**
 * Checks if a card has the "Basic" supertype (e.g. Basic Land, Basic Snow Land, etc.).
 * Anything with the Basic Supertype can have any number of cards in the deck.
 * Guaranteed to match the 11 canonical MTG basic lands:
 * Plains, Island, Swamp, Mountain, Forest, their Snow-Covered variants, and Wastes.
 */
export function hasBasicSupertype(card: {
  name?: string;
  type_line?: string;
  typeLine?: string;
  supertypes?: string[];
  card_faces?: any[];
  [key: string]: any;
} | null | undefined): boolean {
  if (!card) return false;

  // 1. Direct name check (handles cards lacking type_line such as plain text imports)
  if (card.name && isBasicLandName(card.name)) {
    return true;
  }

  // 2. Check supertypes array if present
  const supertypes = (card as any).supertypes || (card as any).superTypes;
  if (Array.isArray(supertypes)) {
    if (supertypes.some((s: string) => typeof s === 'string' && s.trim().toLowerCase() === 'basic')) {
      return true;
    }
  }

  // 3. Check type_line / typeLine / type / TypeLine
  const rawTypeLine =
    card.type_line ||
    (card as any).typeLine ||
    (card as any).TypeLine ||
    (card as any).type ||
    '';
  const typeLine = (typeof rawTypeLine === 'string' ? rawTypeLine : '').trim();

  if (typeLine) {
    // Check for the "Basic" supertype word anywhere in type line or before the subtype dash
    const mainTypePart = typeLine.split('—')[0].split('-')[0].split('//')[0];
    if (/\bBasic\b/i.test(mainTypePart) || /\bBasic\b/i.test(typeLine)) {
      return true;
    }
  }

  // 4. Check card faces for double-faced / split cards
  if (Array.isArray(card.card_faces) && card.card_faces.length > 0) {
    for (const face of card.card_faces) {
      if (face?.name && isBasicLandName(face.name)) {
        return true;
      }
      const rawFaceType = face?.type_line || face?.typeLine || face?.TypeLine || face?.type || '';
      const faceType = (typeof rawFaceType === 'string' ? rawFaceType : '').trim();
      if (faceType && /\bBasic\b/i.test(faceType)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Checks whether a card can have any number of copies in a deck
 * (either has the Basic supertype or has the explicit "A deck can have any number of cards named ~" rule).
 */
export function canHaveAnyNumberOfCopies(card: any): boolean {
  if (!card) return false;
  if (hasBasicSupertype(card)) return true;

  const oracleText = card.oracle_text || card.card_faces?.[0]?.oracle_text || (card as any).oracleText || '';
  if (/A deck can have any number of/i.test(oracleText)) {
    return true;
  }
  return false;
}

export interface DeckUsageEntry {
  deckId: string;
  deckName: string;
  quantity: number;
}

export interface CrossDeckUsage {
  cardName: string;
  totalUsed: number;
  decks: DeckUsageEntry[];
}

/**
 * Calculates cross-deck card usage across all decks to identify which cards
 * are slotted into which decks and in what quantities.
 */
export function buildCrossDeckUsageMap(decks: Deck[]): Map<string, CrossDeckUsage> {
  const map = new Map<string, CrossDeckUsage>();
  (decks || []).forEach((d) => {
    if (!d) return;
    // Archived decks remain accessible but do not claim copies or count against in-use totals
    if (d.isArchived) return;
    (d.cards || []).forEach((c) => {
      if (!c) return;
      const cat = (typeof c.category === 'string' ? c.category : 'main').toLowerCase();
      // Maybeboard is not part of the active deck and does not claim collection copies
      if (cat === 'maybeboard') return;
      // Basic lands have unlimited availability and should not trigger in-use warnings
      if (canHaveAnyNumberOfCopies(c)) return;

      const canonicalName = getCardNames(c).oracleName || c.name;
      const cleanName = normalizeCardQuotes(
        (typeof canonicalName === 'string' ? canonicalName : '')
          .split(' // ')[0]
          .replace(/\s*[\(\[].*?[\)\]]/g, '')
      ).trim().toLowerCase();
      if (!cleanName) return;

      const qty = c.quantity || 1;
      const existing = map.get(cleanName);
      if (existing) {
        existing.totalUsed += qty;
        const deckEntry = existing.decks.find((de) => de.deckId === d.id);
        if (deckEntry) {
          deckEntry.quantity += qty;
        } else {
          existing.decks.push({ deckId: d.id, deckName: d.name || 'Untitled Deck', quantity: qty });
        }
      } else {
        map.set(cleanName, {
          cardName: c.name,
          totalUsed: qty,
          decks: [{ deckId: d.id, deckName: d.name || 'Untitled Deck', quantity: qty }],
        });
      }
    });
  });
  return map;
}

export interface CollectionLookup {
  idMap: Map<string, number>;
  setNumberMap?: Map<string, number>;
  nameMap: Map<string, number>;
  getQuantity: (
    card: { name?: string; scryfallId?: string; set?: string; collector_number?: string; collectorNumber?: string } | string | null | undefined,
    options?: { exactVersion?: boolean }
  ) => number;
}

/**
 * Builds a comprehensive normalized lookup structure for collection cards.
 * Indexes by scryfallId, exact name, normalized quotes, front face of split/DFC cards,
 * and cleaned name (stripped set codes and collector numbers).
 * Optionally filters to a specific target binder if targetBinderId is provided and not 'all'.
 */
export function buildCollectionLookup(
  collectionCards: CollectionCard[],
  targetBinderId?: string
): CollectionLookup {
  const filteredCards = (!targetBinderId || targetBinderId === 'all')
    ? (collectionCards || [])
    : (collectionCards || []).filter((c) => (c.binderId || 'binder-main') === targetBinderId);

  const idMap = new Map<string, number>();
  const setNumberMap = new Map<string, number>();
  const nameMap = new Map<string, number>();

  filteredCards.forEach((c) => {
    if (!c) return;
    const qty = c.quantity || 1;
    if (c.scryfallId) {
      idMap.set(c.scryfallId, (idMap.get(c.scryfallId) || 0) + qty);
    }
    const setCode = (typeof c.set === 'string' ? c.set : '').toLowerCase().trim();
    const colNum = String(c.collectorNumber ?? c.collector_number ?? '').trim().toLowerCase();
    if (setCode && colNum) {
      const setKey = `${setCode}:${colNum}`;
      setNumberMap.set(setKey, (setNumberMap.get(setKey) || 0) + qty);
    }
    const candidateName = c.name || (c as any).printed_name || (c as any).card_name || '';
    let rawName = (typeof candidateName === 'string' ? candidateName : '').toLowerCase().trim();
    if (!rawName && c.scryfallId && cardCacheLookup) {
      const cached = cardCacheLookup(c.scryfallId);
      if (typeof cached?.name === 'string' && cached.name) rawName = cached.name.toLowerCase().trim();
    }
    if (!rawName) return;

    const keys = new Set<string>();
    keys.add(rawName);
    getAllCardMatchNames(c).forEach((m) => keys.add(m));

    // Front face of double-faced cards or split cards
    const cleanFront = rawName.split('//')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim();
    if (cleanFront) keys.add(cleanFront);

    // Normalized quotes / apostrophes
    const normalizedQuotes = normalizeCardQuotes(rawName).toLowerCase();
    if (normalizedQuotes) keys.add(normalizedQuotes);

    // Front face without quotes
    const cleanFrontNoQuotes = cleanFront ? normalizeCardQuotes(cleanFront).toLowerCase() : '';
    if (cleanFrontNoQuotes) keys.add(cleanFrontNoQuotes);

    // Front face without numbers/collector codes (e.g. "Urza 75" or "Urza #75")
    const cleanNoNum = cleanFrontNoQuotes ? cleanFrontNoQuotes.replace(/#?\s*\b\d+[a-z]?\b.*$/i, '').trim() : '';
    if (cleanNoNum) keys.add(cleanNoNum);

    keys.forEach((key) => {
      nameMap.set(key, (nameMap.get(key) || 0) + qty);
    });
  });

  const getQuantity = (
    card: { name?: string; scryfallId?: string; set?: string; collector_number?: string; collectorNumber?: string } | string | null | undefined,
    options?: { exactVersion?: boolean }
  ): number => {
    if (!card) return 0;

    // Strict version-specific mode only when explicitly requested
    if (typeof card === 'object' && options?.exactVersion) {
      const cardId = card.scryfallId || (card as any).id;
      if (cardId && idMap.has(cardId)) {
        return idMap.get(cardId)!;
      }
      const setCode = (typeof card.set === 'string' ? card.set : '').toLowerCase().trim();
      const colNum = String(card.collectorNumber ?? card.collector_number ?? '').trim().toLowerCase();
      if (setCode && colNum) {
        const setKey = `${setCode}:${colNum}`;
        if (setNumberMap.has(setKey)) {
          return setNumberMap.get(setKey)!;
        }
      }
      return 0;
    }

    // Version-agnostic lookup: check total copies across all printings by name/tokens
    let maxFound = 0;

    const rawCardName = typeof card === 'string' ? card : (card.name || (card as any).printed_name || (card as any).card_name || '');
    let cardName = typeof rawCardName === 'string' ? rawCardName : '';
    if (!cardName && typeof card === 'object') {
      const cardId = card.scryfallId || (card as any).id;
      if (cardId && cardCacheLookup) {
        const cached = cardCacheLookup(cardId);
        if (typeof cached?.name === 'string' && cached.name) cardName = cached.name;
      }
    }

    if (cardName && typeof cardName === 'string') {
      const tokens = getAllCardMatchNames(typeof card === 'object' ? card : { name: cardName });
      for (const token of tokens) {
        if (nameMap.has(token)) {
          maxFound = Math.max(maxFound, nameMap.get(token)!);
        }
      }

      const lower = cardName.toLowerCase().trim();
      if (nameMap.has(lower)) {
        maxFound = Math.max(maxFound, nameMap.get(lower)!);
      }

      const normQuotes = normalizeCardQuotes(lower).toLowerCase();
      if (nameMap.has(normQuotes)) {
        maxFound = Math.max(maxFound, nameMap.get(normQuotes)!);
      }

      const cleanFront = lower.split('//')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim();
      if (nameMap.has(cleanFront)) {
        maxFound = Math.max(maxFound, nameMap.get(cleanFront)!);
      }

      const cleanFrontNoQuotes = cleanFront ? normalizeCardQuotes(cleanFront).toLowerCase() : '';
      if (cleanFrontNoQuotes && nameMap.has(cleanFrontNoQuotes)) {
        maxFound = Math.max(maxFound, nameMap.get(cleanFrontNoQuotes)!);
      }

      const cleanNoNum = cleanFrontNoQuotes ? cleanFrontNoQuotes.replace(/#?\s*\b\d+[a-z]?\b.*$/i, '').trim() : '';
      if (cleanNoNum && nameMap.has(cleanNoNum)) {
        maxFound = Math.max(maxFound, nameMap.get(cleanNoNum)!);
      }
    }

    // Fallback: If name matching found 0, check idMap or setNumberMap (in case collection item lacked name)
    if (maxFound === 0 && typeof card === 'object') {
      const cardId = card.scryfallId || (card as any).id;
      if (cardId && idMap.has(cardId)) {
        maxFound = Math.max(maxFound, idMap.get(cardId)!);
      }
      const setCode = (typeof card.set === 'string' ? card.set : '').toLowerCase().trim();
      const colNum = String(card.collectorNumber ?? card.collector_number ?? '').trim().toLowerCase();
      if (setCode && colNum) {
        const setKey = `${setCode}:${colNum}`;
        if (setNumberMap.has(setKey)) {
          maxFound = Math.max(maxFound, setNumberMap.get(setKey)!);
        }
      }
    }

    return maxFound;
  };

  return { idMap, setNumberMap, nameMap, getQuantity };
}

export interface DeckCompletionResult {
  owned: number;
  total: number;
  pct: number;
  unownedCardsCount: number;
  missingList: Array<{ card: DeckCard; missingQty: number }>;
  missingPrice: number;
}

/**
 * Calculates deck collection completion percentage.
 * Handles:
 * - Commander inclusion across card categories (even if placed in sideboard or missing from cards array)
 * - Non-commander singleton and playset cards
 * - When there are NO unowned cards in the deck, guarantees 100% owned.
 */
export function calculateDeckCompletion(
  deck: Deck,
  collectionLookup: CollectionLookup | ((card: any) => number)
): DeckCompletionResult {
  const getOwnedQty = typeof collectionLookup === 'function'
    ? collectionLookup
    : collectionLookup.getQuantity;

  let owned = 0;
  let total = 0;
  let unownedCardsCount = 0;
  let missingPrice = 0;
  const missingList: Array<{ card: DeckCard; missingQty: number }> = [];

  if (!deck) {
    return { owned, total, pct: 0, unownedCardsCount, missingList, missingPrice };
  }

  const cards = Array.isArray(deck.cards) ? deck.cards : [];
  const commanderName = (typeof deck.commanderName === 'string' ? deck.commanderName : '').trim().toLowerCase();
  const commanderId = deck.commanderId || '';
  const commanderParts = commanderName ? commanderName.split(/\s*\/\/\s*/).map((p) => p.trim()) : [];

  // Track if any commander cards are present in the cards array
  let foundCommanderCard = false;
  let mainAndCmdrTotal = 0;
  const allocatedCopiesMap = new Map<string, number>();

  cards.forEach((c) => {
    if (!c) return;
    const cat = (typeof c.category === 'string' ? c.category : 'main').toLowerCase();
    const cName = (typeof c.name === 'string' ? c.name : '').trim().toLowerCase();
    const cleanCName = normalizeCardQuotes(cName.split('//')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/#?\s*\b\d+[a-z]?\b.*$/i, '')).trim().toLowerCase();
    const cleanCmdrName = normalizeCardQuotes(commanderName.split('//')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/#?\s*\b\d+[a-z]?\b.*$/i, '')).trim().toLowerCase();

    // Check if this card matches any part of partner commanders
    const matchesPartnerPart = commanderParts.some((p) => {
      const cleanP = normalizeCardQuotes(p.replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/#?\s*\b\d+[a-z]?\b.*$/i, '')).trim().toLowerCase();
      return cName === p || cleanCName === cleanP;
    });

    // Check if this card is explicitly the commander or designated commander
    const isCmdr =
      cat === 'commander' ||
      Boolean(commanderId && c.scryfallId === commanderId) ||
      Boolean(commanderName && (cName === commanderName || (cleanCmdrName && cleanCName === cleanCmdrName))) ||
      matchesPartnerPart;

    if (isCmdr) {
      foundCommanderCard = true;
    }

    // Include mainboard and commander cards (ignore sideboard & maybeboard UNLESS it is the designated commander)
    if (cat === 'sideboard' || cat === 'maybeboard') {
      if (!isCmdr) return;
    }

    const qty = c.quantity || 1;
    total += qty;
    mainAndCmdrTotal += qty;
    const inCol = getOwnedQty(c);
    const oracleName = getCardNames(c).oracleName;
    const cardKey = (typeof oracleName === 'string' && oracleName ? oracleName : (typeof c.name === 'string' ? c.name : '')).trim().toLowerCase();
    const alreadyAllocated = allocatedCopiesMap.get(cardKey) || 0;
    const available = Math.max(0, inCol - alreadyAllocated);
    const ownedCopies = Math.min(qty, available);
    allocatedCopiesMap.set(cardKey, alreadyAllocated + ownedCopies);

    owned += ownedCopies;
    if (ownedCopies < qty) {
      const missingQty = qty - ownedCopies;
      unownedCardsCount += missingQty;
      const unitPrice = (c.isFoil && c.priceUsdFoil) ? c.priceUsdFoil : (c.priceUsd || 0);
      missingPrice += unitPrice * missingQty;
      missingList.push({ card: c, missingQty });
    }
  });

  // If this is a commander deck (or has a commander specified) but no commander card was designated in cards
  // IMPORTANT: Only add a synthetic commander if the deck does NOT already have 100 or more cards!
  if (!foundCommanderCard && (deck.format === 'commander' || commanderName || commanderId)) {
    if ((commanderName || commanderId) && mainAndCmdrTotal < 100) {
      total += 1;
      const cmdrCard = { name: deck.commanderName, scryfallId: deck.commanderId };
      const cmdrKey = (getCardNames(cmdrCard).oracleName || deck.commanderName || '').trim().toLowerCase();
      const cmdrInCol = getOwnedQty(cmdrCard);
      const alreadyAllocated = allocatedCopiesMap.get(cmdrKey) || 0;
      const cmdrAvailable = Math.max(0, cmdrInCol - alreadyAllocated);
      const cmdrOwned = Math.min(1, cmdrAvailable);
      allocatedCopiesMap.set(cmdrKey, alreadyAllocated + cmdrOwned);
      owned += cmdrOwned;
      if (cmdrOwned < 1) {
        unownedCardsCount += 1;
        const syntheticCmdrCard: DeckCard = {
          id: `cmdr-${deck.id}`,
          scryfallId: deck.commanderId || '',
          name: deck.commanderName || 'Commander',
          set: 'CMDR',
          cmc: 0,
          type_line: 'Legendary Creature',
          quantity: 1,
          category: 'commander',
          imageUrl: deck.commanderArtUrl,
        };
        missingList.push({ card: syntheticCmdrCard, missingQty: 1 });
      }
    }
  }

  // Exact percentage calculation:
  // When there are no unowned cards in the deck, it MUST say 100% owned!
  let pct = 0;
  if (total > 0) {
    if (unownedCardsCount === 0 || owned >= total) {
      pct = 100;
      unownedCardsCount = 0;
    } else {
      // If there are unowned cards, never round up to 100% (e.g. 99 out of 100 is 99%, not 100%)
      pct = Math.min(99, Math.floor((owned / total) * 100));
    }
  }

  return { owned, total, pct, unownedCardsCount, missingList, missingPrice };
}

export function calculateDeckStats(deck: Deck, scope: 'main' | 'all' = 'main'): DeckStats {
  const cards = Array.isArray(deck?.cards) ? deck.cards : [];

  let totalCards = 0;
  let mainboardCount = 0;
  let commanderCount = 0;
  let sideboardCount = 0;
  let maybeboardCount = 0;
  let totalPriceUsd = 0;
  let cmcSum = 0;
  let nonLandCmcCount = 0;

  const curveMap: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  const colorPips = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const typeBreakdown: Record<string, number> = {
    Creature: 0,
    Planeswalker: 0,
    Battle: 0,
    Instant: 0,
    Sorcery: 0,
    Artifact: 0,
    Enchantment: 0,
    Conspiracy: 0,
    Land: 0,
    Other: 0,
  };

  cards.forEach((card) => {
    if (!card) return;
    const qty = card.quantity || 1;
    totalCards += qty;

    if (card.category === 'main') {
      mainboardCount += qty;
    } else if (card.category === 'commander') {
      commanderCount += qty;
    } else if (card.category === 'sideboard') {
      sideboardCount += qty;
    } else if (card.category === 'maybeboard') {
      maybeboardCount += qty;
    }

    const shouldIncludeInAnalysis = scope === 'all' || (card.category === 'main' || card.category === 'commander');

    if (shouldIncludeInAnalysis) {
      const isLand = isCardLand(card);
      if (!isLand) {
        const roundedCmc = Math.min(7, Math.max(0, Math.floor(card.cmc || 0)));
        curveMap[roundedCmc] = (curveMap[roundedCmc] || 0) + qty;
        cmcSum += (card.cmc || 0) * qty;
        nonLandCmcCount += qty;
      }

      // Parse color pips in mana_cost, e.g. {2}{U}{U}{B}
      if (typeof card.mana_cost === 'string' && card.mana_cost) {
        const symbols = card.mana_cost.match(/\{[A-Z0-9/]+\}/g) || [];
        symbols.forEach((sym) => {
          if (sym.includes('W')) colorPips.W += qty;
          if (sym.includes('U')) colorPips.U += qty;
          if (sym.includes('B')) colorPips.B += qty;
          if (sym.includes('R')) colorPips.R += qty;
          if (sym.includes('G')) colorPips.G += qty;
          if (sym.includes('C')) colorPips.C += qty;
        });
      }

      // Parse broad card types
      const t = getCardFrontTypeLine(card);
      if (t.includes('creature') || t.includes('summon')) typeBreakdown.Creature += qty;
      else if (t.includes('planeswalker')) typeBreakdown.Planeswalker += qty;
      else if (t.includes('battle')) typeBreakdown.Battle += qty;
      else if (t.includes('instant')) typeBreakdown.Instant += qty;
      else if (t.includes('sorcery')) typeBreakdown.Sorcery += qty;
      else if (t.includes('artifact')) typeBreakdown.Artifact += qty;
      else if (t.includes('enchantment')) typeBreakdown.Enchantment += qty;
      else if (t.includes('conspiracy')) typeBreakdown.Conspiracy += qty;
      else if (t.includes('land')) typeBreakdown.Land += qty;
      else typeBreakdown.Other += qty;
    }

    // Pricing calculation
    const unitPrice = card.isFoil && card.priceUsdFoil ? card.priceUsdFoil : card.priceUsd || 0;
    totalPriceUsd += unitPrice * qty;
  });

  const manaCurve = [0, 1, 2, 3, 4, 5, 6, 7].map((cmc) => ({
    cmc: cmc === 7 ? '7+' : cmc.toString(),
    count: curveMap[cmc] || 0,
  }));

  const averageCmc = nonLandCmcCount > 0 ? parseFloat((cmcSum / nonLandCmcCount).toFixed(2)) : 0;

  // Format legality check
  const illegalCards: string[] = [];
  const cardNameCounts: Record<string, number> = {};

  // Extract Commander identity if Commander format
  const commanderInfo = deck?.format === 'commander' ? getDeckCommander(deck) : null;

  cards.forEach((c) => {
    if (!c) return;
    if (c.category === 'main' || c.category === 'commander') {
      const isUnlimited = canHaveAnyNumberOfCopies(c);
      const cleanName = (typeof c.name === 'string' ? c.name : '').split(' // ')[0].trim();
      cardNameCounts[cleanName] = (cardNameCounts[cleanName] || 0) + (c.quantity || 1);

      if (!isUnlimited) {
        if (deck?.format === 'commander' && cardNameCounts[cleanName] > 1) {
          illegalCards.push(`${cleanName} exceeds Commander singleton limit (1 copy allowed)`);
        } else if (deck?.format !== 'commander' && cardNameCounts[cleanName] > 4) {
          illegalCards.push(`${cleanName} exceeds format playset limit (maximum 4 copies)`);
        }
      }

      // Check commander color identity legality for each non-commander card
      if (deck?.format === 'commander' && commanderInfo?.hasCommander && c.category !== 'commander') {
        const cardIdentity = (Array.isArray(c.color_identity) && c.color_identity.length > 0)
          ? c.color_identity
          : (Array.isArray(c.colors) ? c.colors : []);
        
        const illegalColors = cardIdentity.filter(
          (col) => typeof col === 'string' && !commanderInfo.colorIdentity.includes(col.toUpperCase())
        );

        if (illegalColors.length > 0) {
          illegalCards.push(
            `"${c.name}" color identity {${illegalColors.join('}{')}} does not fit commander ${commanderInfo.commanderName || 'commander'} ({${commanderInfo.colorIdentity.join('') || 'C'}})`
          );
        }
      }
    }
  });

  if (deck?.format === 'commander') {
    const commanderCards = cards.filter((c) => c?.category === 'commander');
    const commanderQty = commanderCards.reduce((s, c) => s + (c.quantity || 1), 0);
    const nonCommanderMainQty = cards
      .filter((c) => c?.category === 'main')
      .reduce((s, c) => s + (c.quantity || 1), 0);

    if (commanderCards.length === 0) {
      illegalCards.push('Missing designated Commander');
    } else if (commanderCards.length > 2 || commanderQty > 2) {
      illegalCards.push(`Commander decks cannot have more than 2 commanders (Current: ${commanderQty})`);
    }

    const totalCommanderDeckSize = mainboardCount + commanderQty;
    if (totalCommanderDeckSize !== 100) {
      if (commanderCards.length === 2 || commanderQty === 2) {
        illegalCards.push(`Commander decks with 2 commanders require exactly 100 cards (2 commanders + 98 other cards; Current: ${totalCommanderDeckSize})`);
      } else if (commanderCards.length === 1 && commanderQty === 1) {
        illegalCards.push(`Commander decks must have exactly 100 cards total (1 commander + 99 other cards; Current: ${totalCommanderDeckSize})`);
      } else {
        illegalCards.push(`Commander decks must have exactly 100 cards total (Current: ${totalCommanderDeckSize})`);
      }
    }
  } else if (deck && deck.format !== 'casual' && mainboardCount < 60) {
    illegalCards.push(`Constructed decks require at least 60 mainboard cards (Current: ${mainboardCount})`);
  }

  return {
    totalCards,
    mainboardCount,
    commanderCount,
    sideboardCount,
    maybeboardCount,
    averageCmc,
    totalPriceUsd: parseFloat(((Number(totalPriceUsd) || 0)).toFixed(2)),
    manaCurve,
    colorPips,
    typeBreakdown,
    illegalCards,
  };
}

/**
 * Exports deck to Arena/Text list format
 */
export function exportDeckToText(deck: Deck): string {
  if (!deck || !Array.isArray(deck.cards)) return '';
  const commanderCards = deck.cards.filter((c) => c?.category === 'commander');
  const mainCards = deck.cards.filter((c) => c?.category === 'main');
  const sideCards = deck.cards.filter((c) => c?.category === 'sideboard');
  const maybeCards = deck.cards.filter((c) => c?.category === 'maybeboard');

  const lines: string[] = [];

  if (commanderCards.length > 0) {
    lines.push('// Commander');
    commanderCards.forEach((c) => {
      lines.push(`${c.quantity} ${c.name}`);
    });
    lines.push('');
  }

  lines.push('// Deck');
  mainCards.forEach((c) => {
    lines.push(`${c.quantity} ${c.name}`);
  });

  if (sideCards.length > 0) {
    lines.push('');
    lines.push('// Sideboard');
    sideCards.forEach((c) => {
      lines.push(`${c.quantity} ${c.name}`);
    });
  }

  if (maybeCards.length > 0) {
    lines.push('');
    lines.push('// Maybeboard');
    maybeCards.forEach((c) => {
      lines.push(`${c.quantity} ${c.name}`);
    });
  }

  return lines.join('\n');
}

/**
 * Parses a simple text decklist line by line
 */
export function parseTextDecklist(text: string): { quantity: number; name: string; category: 'main' | 'sideboard' | 'commander' }[] {
  if (!text || typeof text !== 'string') return [];
  const lines = text.split('\n');
  let currentCategory: 'main' | 'sideboard' | 'commander' = 'main';
  const results: { quantity: number; name: string; category: 'main' | 'sideboard' | 'commander' }[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Check category headers
    if (/^(\/\/|#)?\s*commander/i.test(line)) {
      currentCategory = 'commander';
      continue;
    }
    if (/^(\/\/|#)?\s*(main|deck)/i.test(line)) {
      currentCategory = 'main';
      continue;
    }
    if (/^(\/\/|#)?\s*sideboard/i.test(line)) {
      currentCategory = 'sideboard';
      continue;
    }
    if (/^(\/\/|#)/.test(line)) {
      continue;
    }

    // Match lines like "4 Lightning Bolt" or "1x Atraxa, Praetors' Voice" or "4 Lightning Bolt (2X2) 117"
    const match = line.match(/^(\d+)[xX]?\s+(.+)$/);
    let qty = 1;
    let cardName = line;

    if (match) {
      qty = parseInt(match[1], 10);
      cardName = match[2];
    }

    // Strip set codes like (MH2) 138 or *F*
    cardName = cardName.replace(/\s*\([A-Za-z0-9_]+\)\s*[0-9A-Za-z]*.*$/, '');
    cardName = cardName.replace(/\*F\*/i, '').trim();

    if (cardName) {
      results.push({
        quantity: isNaN(qty) || qty < 1 ? 1 : qty,
        name: cardName,
        category: currentCategory,
      });
    }
  }

  return results;
}

export const WUBRG_ORDER = ['W', 'U', 'B', 'R', 'G'];

export function sortWUBRG(colors: string[]): string[] {
  if (!Array.isArray(colors)) return [];
  return colors
    .filter((c): c is string => typeof c === 'string')
    .sort((a, b) => {
      const idxA = WUBRG_ORDER.indexOf(a.toUpperCase());
      const idxB = WUBRG_ORDER.indexOf(b.toUpperCase());
      return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
    });
}

/**
 * Safely extracts the front face type line for a card (lowercase).
 * For double-faced cards (e.g. "Arguel's Blood Fast // Temple of Aclazotz"),
 * ONLY the front face type is considered (e.g. "legendary enchantment").
 */
export function getCardFrontTypeLine(card?: {
  name?: string;
  type_line?: string;
  typeLine?: string;
  type?: string;
  card_faces?: Array<{ type_line?: string; type?: string }>;
} | null): string {
  if (!card) return '';

  const cardName = String(card.name || (card as any).card_name || (card as any).cardName || '');

  // 1. Authoritative check for Conspiracies (all 25 MTG conspiracy cards)
  if (isConspiracyCardName(cardName)) {
    return 'conspiracy';
  }

  if (cardName.toLowerCase().startsWith('invasion of ')) {
    return 'battle — siege';
  }

  // 2. Authoritative check for known reversible cards / special printings
  const knownType = getKnownCardType(cardName);
  if (knownType) {
    return knownType.toLowerCase().trim();
  }

  // 3. Front face of card_faces (ignore invalid types)
  let fallbackFrontType = '';
  if (Array.isArray(card.card_faces) && card.card_faces.length > 0) {
    const rawFaceType = card.card_faces[0]?.type_line || (card.card_faces[0] as any)?.type || '';
    const faceType = (typeof rawFaceType === 'string' ? rawFaceType : '').toLowerCase().trim();
    if (!isInvalidCardType(faceType)) {
      if (!isBareStrippedCardType(faceType, cardName)) {
        return faceType;
      }
      fallbackFrontType = faceType;
    }
  }

  // 4. Card top-level type line (ignore invalid types)
  const rawTypeCandidate = card.type_line || (card as any).typeLine || (card as any).type || '';
  let raw = (typeof rawTypeCandidate === 'string' ? rawTypeCandidate : '').toLowerCase().trim();
  if (isInvalidCardType(raw)) {
    raw = '';
  }
  if (raw.includes(' // ')) {
    raw = raw.split(' // ')[0].trim();
  } else if (raw.includes('//')) {
    raw = raw.split('//')[0].trim();
  }
  if (raw && !isInvalidCardType(raw) && !isBareStrippedCardType(raw, cardName)) {
    // Check if fullTypeCacheLookup knows a Legendary / supertype upgrade (e.g. "Creature — Foo" missing "Legendary")
    if (fullTypeCacheLookup && cardName && !raw.includes('legendary')) {
      const fullCached = fullTypeCacheLookup(cardName, (card as any).scryfallId || (card as any).id);
      if (typeof fullCached === 'string' && !isInvalidCardType(fullCached)) {
        const fullFront = fullCached.toLowerCase().split(/\s*\/\/\s*/)[0].trim();
        if (fullFront.includes('legendary') || fullFront.includes('—')) {
          return fullFront;
        }
      }
    }
    return raw;
  }

  // 5. Check authoritative full type cache (Scryfall-verified types) & localCardCache before falling back to bare types
  const cardId = (card as any).scryfallId || (card as any).id;
  if (fullTypeCacheLookup && (cardName || cardId)) {
    const fullCached = fullTypeCacheLookup(cardName, cardId);
    if (typeof fullCached === 'string' && !isInvalidCardType(fullCached)) {
      const fullFront = fullCached.toLowerCase().split(/\s*\/\/\s*/)[0].trim();
      if (fullFront) return fullFront;
    }
  }

  if (cardCacheLookup && cardName) {
    const canonical = getCanonicalCardName(cardName);
    const cleanFront = cardName.split(/\s*\/\/\s*/)[0].trim();
    const cached =
      (cardId ? cardCacheLookup(String(cardId)) : null) ||
      cardCacheLookup(cardName) ||
      (cleanFront ? cardCacheLookup(cleanFront) : null) ||
      (canonical ? cardCacheLookup(canonical) : null);
    if (cached && cached !== card) {
      if (Array.isArray(cached.card_faces) && cached.card_faces.length > 0) {
        const rawCFaceType = cached.card_faces[0]?.type_line || (cached.card_faces[0] as any)?.type || '';
        const cFaceType = (typeof rawCFaceType === 'string' ? rawCFaceType : '').toLowerCase().trim();
        if (!isInvalidCardType(cFaceType) && !isBareStrippedCardType(cFaceType, cardName)) {
          return cFaceType;
        }
      }
      const rawCType = cached.type_line || cached.typeLine || cached.type || '';
      const cType = (typeof rawCType === 'string' ? rawCType : '').toLowerCase().trim();
      if (!isInvalidCardType(cType)) {
        const cFront = cType.split(/\s*\/\/\s*/)[0].trim();
        if (!isBareStrippedCardType(cFront, cardName)) {
          return cFront;
        }
      }
    }
  }

  // 6. Basic land check
  if (cardName && isBasicLandName(cardName)) {
    return 'basic land';
  }

  return fallbackFrontType || raw || '';
}

/**
 * Determines whether a card is considered a Land.
 * For dual-faced cards (MDFCs, Transform cards), ONLY the front face is considered.
 * For example:
 * - Arguel's Blood Fast // Temple of Aclazotz: Front is Enchantment -> NOT a land.
 * - Thaumatic Compass // Spires of Orazca: Front is Artifact -> NOT a land.
 * - Westvale Abbey // Ormendahl, Profane Prince: Front is Land -> IS a land.
 */
export function isCardLand(card?: {
  name?: string;
  type_line?: string;
  typeLine?: string;
  card_faces?: Array<{ type_line?: string }>;
} | null): boolean {
  if (!card) return false;
  if (card.name && isBasicLandName(card.name)) return true;
  const frontType = getCardFrontTypeLine(card);
  return frontType.includes('land');
}

/**
 * Returns true when a card is a single-face multi-half card (Split, Fuse, Aftermath, Room)
 * whose color and mana cost are the union of both halves on the front face,
 * rather than a double-faced card (MDFC/Transform) or Adventure.
 */
export function isSplitLayoutCard(
  card: {
    layout?: string;
    type_line?: string;
    typeLine?: string;
    mana_cost?: string;
    manaCost?: string;
    backImageUrl?: string;
    card_faces?: Array<{ image_uris?: any; type_line?: string }>;
  } | null | undefined,
  cached?: any
): boolean {
  if (!card) return false;
  const rawLayout = card.layout || cached?.layout || '';
  const layout = (typeof rawLayout === 'string' ? rawLayout : '').toLowerCase();
  if (layout === 'split') return true;
  if (
    layout === 'transform' ||
    layout === 'modal_dfc' ||
    layout === 'double_faced_token' ||
    layout === 'reversible_card' ||
    layout === 'meld' ||
    layout === 'flip' ||
    layout === 'adventure'
  ) {
    return false;
  }

  if (
    card.backImageUrl ||
    cached?.backImageUrl ||
    card.card_faces?.some((f) => Boolean(f?.image_uris)) ||
    cached?.card_faces?.some((f: any) => Boolean(f?.image_uris))
  ) {
    return false;
  }

  const rawFullType = card.type_line || card.typeLine || cached?.type_line || '';
  const fullType = (typeof rawFullType === 'string' ? rawFullType : '').toLowerCase();
  if (fullType.includes('adventure')) {
    return false;
  }
  if (fullType.includes('//')) {
    const halves = fullType.split('//').map((s) => s.trim());
    if (halves.length === 2) {
      const isSpellOrRoom = (t: string) =>
        t.includes('instant') || t.includes('sorcery') || t.includes('room');
      if (isSpellOrRoom(halves[0]) && isSpellOrRoom(halves[1])) {
        return true;
      }
    }
  }

  const rawFullMana = card.mana_cost || card.manaCost || cached?.mana_cost || '';
  const fullMana = (typeof rawFullMana === 'string' ? rawFullMana : '').toLowerCase();
  if (
    fullMana.includes('//') &&
    !fullType.includes('land') &&
    !fullType.includes('creature') &&
    !fullType.includes('planeswalker') &&
    !fullType.includes('battle')
  ) {
    return true;
  }

  return false;
}

/**
 * Extracts the effective gameplay color(s) of a card.
 * - For Split/Fuse/Aftermath/Room cards (e.g. Wear // Tear), BOTH halves are combined.
 * - For double-faced cards (Transform, MDFC, Flip) and Adventures, ONLY the front face is considered.
 */
export function getCardEffectiveColors(card: {
  name?: string;
  scryfallId?: string;
  id?: string;
  layout?: string;
  backImageUrl?: string;
  colors?: string[];
  card_faces?: Array<{
    colors?: string[];
    mana_cost?: string;
    type_line?: string;
    color_indicator?: string[];
    oracle_text?: string;
    image_uris?: any;
  }>;
  mana_cost?: string;
  manaCost?: string;
  type_line?: string;
  typeLine?: string;
  color_identity?: string[];
  color_indicator?: string[];
  oracle_text?: string;
  oracleText?: string;
  keywords?: string[];
}): string[] {
  if (!card) return [];

  // Lands (including basic lands and land-front MDFCs) are colorless in MTG gameplay
  if (isCardLand(card)) {
    return [];
  }

  // Look up authoritative cached Scryfall data if available (ignoring self)
  let cached: any = null;
  if (cardCacheLookup) {
    const rawId = card.scryfallId || card.id || '';
    const cardName = typeof card.name === 'string' ? card.name : '';
    const canonical = cardName ? getCanonicalCardName(cardName) : '';
    const cleanFront = cardName ? cardName.split(/\s*\/\/\s*/)[0].trim() : '';
    const hit =
      (rawId ? cardCacheLookup(rawId) : null) ||
      (cardName ? cardCacheLookup(cardName) : null) ||
      (cleanFront ? cardCacheLookup(cleanFront) : null) ||
      (canonical ? cardCacheLookup(canonical) : null);
    if (hit && hit !== card) {
      cached = hit;
    }
  }

  const isSplit = isSplitLayoutCard(card, cached);

  const oracleText = isSplit
    ? [
        card.oracle_text || card.oracleText || '',
        ...(card.card_faces || []).map((f) => f?.oracle_text || ''),
        cached?.oracle_text || '',
        ...((cached?.card_faces as any[]) || []).map((f) => f?.oracle_text || ''),
      ].join('\n')
    : card.oracle_text ||
      card.oracleText ||
      card.card_faces?.[0]?.oracle_text ||
      cached?.oracle_text ||
      cached?.card_faces?.[0]?.oracle_text ||
      '';
  const keywords = card.keywords || cached?.keywords || [];
  const hasDevoid =
    (Array.isArray(keywords) && keywords.some((k) => String(k).toLowerCase() === 'devoid')) ||
    /^devoid\b/im.test(oracleText) ||
    /\bdevoid\s*\(/i.test(oracleText);
  if (hasDevoid) {
    let devoidManaCost = isSplit
      ? card.mana_cost ||
        card.manaCost ||
        ((card.card_faces || []).map((f) => f?.mana_cost || '').filter(Boolean).join(' // ')) ||
        cached?.mana_cost ||
        ((cached?.card_faces as any[]) || []).map((f) => f?.mana_cost || '').filter(Boolean).join(' // ') ||
        ''
      : card.mana_cost ||
        card.manaCost ||
        card.card_faces?.[0]?.mana_cost ||
        cached?.mana_cost ||
        cached?.card_faces?.[0]?.mana_cost ||
        '';
    devoidManaCost = String(devoidManaCost || '');
    if (!isSplit && devoidManaCost.includes('//')) {
      devoidManaCost = devoidManaCost.split('//')[0];
    }
    const devoidPips = devoidManaCost ? devoidManaCost.match(/[WUBRG]/gi) || [] : [];
    if (devoidPips.length > 0) {
      return sortWUBRG(Array.from(new Set(devoidPips.map((p) => p.toUpperCase()))));
    }
    if (Array.isArray(card.colors) && card.colors.length > 0) {
      return sortWUBRG(card.colors);
    }
    return [];
  }

  // 1. Multi-face / split handling
  const faces =
    Array.isArray(card.card_faces) && card.card_faces.length > 0
      ? card.card_faces
      : Array.isArray(cached?.card_faces) && cached.card_faces.length > 0
        ? cached.card_faces
        : null;
  if (faces && faces.length > 0) {
    if (isSplit) {
      const splitColors = new Set<string>();
      for (const face of faces) {
        if (!face) continue;
        if (Array.isArray(face.colors) && face.colors.length > 0) {
          face.colors.forEach((col: any) => { if (typeof col === 'string') splitColors.add(col.toUpperCase()); });
        } else if (Array.isArray(face.color_indicator) && face.color_indicator.length > 0) {
          face.color_indicator.forEach((col: any) => { if (typeof col === 'string') splitColors.add(col.toUpperCase()); });
        } else if (typeof face.mana_cost === 'string' && face.mana_cost) {
          const pips = face.mana_cost.match(/[WUBRG]/gi);
          if (pips) {
            pips.forEach((p: string) => splitColors.add(p.toUpperCase()));
          }
        }
      }
      if (splitColors.size > 0) {
        return sortWUBRG(Array.from(splitColors));
      }
    } else {
      const front = faces[0];
      if (front) {
        if (Array.isArray(front.colors) && front.colors.length > 0) {
          return sortWUBRG(front.colors);
        }
        if (Array.isArray(front.color_indicator) && front.color_indicator.length > 0) {
          return sortWUBRG(front.color_indicator);
        }
        if (typeof front.mana_cost === 'string' && front.mana_cost) {
          const pips = front.mana_cost.match(/[WUBRG]/gi);
          if (pips && pips.length > 0) {
            return sortWUBRG(Array.from(new Set(pips.map((p) => p.toUpperCase()))));
          }
        }
        const frontFaceType = (typeof front.type_line === 'string' ? front.type_line : '').toLowerCase();
        const isFrontLand = frontFaceType.includes('land') || (card.name && isBasicLandName(card.name));
        const isFrontArtifact = frontFaceType.includes('artifact');
        if (isFrontLand || isFrontArtifact || Array.isArray(front.colors)) {
          return [];
        }
      }
    }
  }

  // Cards whose rules text grants all colors (e.g., Transguild Courier, Sphinx of the Guildpact, Fallaji Wayfarer)
  if (/\bis all colors\b/i.test(oracleText)) {
    return ['W', 'U', 'B', 'R', 'G'];
  }

  // Explicit color indicator (e.g., Pacts, Rograkh, Ancestral Vision)
  const colorIndicator = card.color_indicator || cached?.color_indicator;
  if (Array.isArray(colorIndicator) && colorIndicator.length > 0) {
    return sortWUBRG(colorIndicator);
  }

  // 2. Parse mana_cost pips (both halves for Split cards, front half only for DFC/Adventure)
  let manaCostToParse = isSplit
    ? card.mana_cost ||
      card.manaCost ||
      cached?.mana_cost ||
      ((cached?.card_faces as any[]) || []).map((f) => f?.mana_cost || '').filter(Boolean).join(' // ') ||
      ''
    : card.mana_cost || card.manaCost || cached?.mana_cost || cached?.card_faces?.[0]?.mana_cost || '';
  manaCostToParse = String(manaCostToParse || '');
  if (!isSplit && manaCostToParse.includes('//')) {
    manaCostToParse = manaCostToParse.split('//')[0];
  }
  const manaPips = manaCostToParse ? manaCostToParse.match(/[WUBRG]/gi) || [] : [];
  const uniqueManaPips =
    manaPips.length > 0
      ? sortWUBRG(Array.from(new Set(manaPips.map((p) => p.toUpperCase()))))
      : [];

  // For split cards (e.g. Wear // Tear), both halves determine color even if an older save stored only one half
  if (isSplit) {
    if (cached && Array.isArray(cached.colors) && cached.colors.length > 0) {
      return sortWUBRG(cached.colors);
    }
    if (uniqueManaPips.length > 0) {
      return uniqueManaPips;
    }
  }

  const frontType = getCardFrontTypeLine(card);
  const isArtifact = frontType.includes('artifact');
  const trimmedMana = manaCostToParse.trim();
  const hasNonZeroColorlessCost =
    uniqueManaPips.length === 0 &&
    Boolean(trimmedMana) &&
    trimmedMana !== '{0}' &&
    trimmedMana !== '0';

  // Authoritative cache check for cards with no colored mana pips (e.g. Memnarch, Golos)
  if (cached && uniqueManaPips.length === 0) {
    const cachedColors = Array.isArray(cached.colors) ? cached.colors : [];
    if (cachedColors.length === 0) {
      return [];
    }
    return sortWUBRG(cachedColors);
  }

  // Artifacts or cards with non-zero colorless mana costs and no colored pips (not "all colors"/indicator)
  // are colorless regardless of any stale colors polluted from color_identity.
  if ((isArtifact || hasNonZeroColorlessCost) && uniqueManaPips.length === 0) {
    return [];
  }

  // 3. Explicit top-level colors array (prefer cached/mana pips if colors was polluted by color_identity)
  if (Array.isArray(card.colors) && card.colors.length > 0) {
    if (cached && Array.isArray(cached.colors) && cached.colors.length > 0) {
      return sortWUBRG(cached.colors);
    }
    if (uniqueManaPips.length > 0) {
      const colId = Array.isArray(card.color_identity) ? sortWUBRG(card.color_identity) : [];
      const cardCols = sortWUBRG(card.colors);
      if (colId.length > uniqueManaPips.length && cardCols.join(',') === colId.join(',')) {
        return uniqueManaPips;
      }
    }
    return sortWUBRG(card.colors);
  }

  // 4. Fallback to mana_cost pips (never color_identity)
  if (uniqueManaPips.length > 0) {
    return uniqueManaPips;
  }

  return [];
}

/**
 * Categorizes a card into standard MTG color grouping for piles and sorts:
 * 'W' | 'U' | 'B' | 'R' | 'G' | 'multi' | 'colorless' | 'land'
 *
 * For dual-faced cards, ONLY the front face is considered.
 */
export function getCardColorGroup(card: {
  name?: string;
  colors?: string[];
  card_faces?: Array<{ colors?: string[]; mana_cost?: string; type_line?: string; color_indicator?: string[] }>;
  mana_cost?: string;
  type_line?: string;
  typeLine?: string;
  color_identity?: string[];
}): 'W' | 'U' | 'B' | 'R' | 'G' | 'multi' | 'colorless' | 'land' {
  if (isCardLand(card)) {
    return 'land';
  }

  const colors = getCardEffectiveColors(card);
  if (colors.length === 0) {
    return 'colorless';
  }
  if (colors.length === 1) {
    const col = colors[0].toUpperCase();
    if (['W', 'U', 'B', 'R', 'G'].includes(col)) {
      return col as 'W' | 'U' | 'B' | 'R' | 'G';
    }
    return 'colorless';
  }
  return 'multi';
}

export function getCardColorCategoryRank(card: {
  name?: string;
  colors?: string[];
  card_faces?: Array<{ colors?: string[]; mana_cost?: string; type_line?: string }>;
  mana_cost?: string;
  type_line?: string;
  typeLine?: string;
  color_identity?: string[];
}): number {
  const group = getCardColorGroup(card);
  switch (group) {
    case 'W': return 1;
    case 'U': return 2;
    case 'B': return 3;
    case 'R': return 4;
    case 'G': return 5;
    case 'multi': return 6;
    case 'colorless': return 7;
    case 'land': return 8;
    default: return 9;
  }
}

/**
 * Compares two cards for color sorting in standard MTG order:
 * 1. White (W)
 * 2. Blue (U)
 * 3. Black (B)
 * 4. Red (R)
 * 5. Green (G)
 * 6. Multicolor (all multicolor cards grouped together regardless of colors)
 * 7. Artifacts and colorless nonlands (grouped together)
 * 8. Lands (final category)
 *
 * Within each category, cards are sorted ALPHABETICALLY by name (A-Z).
 */
export function compareCardsByColor(
  a: { name?: string; colors?: string[]; card_faces?: any[]; mana_cost?: string; type_line?: string; typeLine?: string; color_identity?: string[]; collectorNumber?: string; collector_number?: string },
  b: { name?: string; colors?: string[]; card_faces?: any[]; mana_cost?: string; type_line?: string; typeLine?: string; color_identity?: string[]; collectorNumber?: string; collector_number?: string }
): number {
  const rankA = getCardColorCategoryRank(a);
  const rankB = getCardColorCategoryRank(b);
  if (rankA !== rankB) return rankA - rankB;
  const nameA = getCardNames(a).actualName || a.name || '';
  const nameB = getCardNames(b).actualName || b.name || '';
  const nameDiff = nameA.localeCompare(nameB, undefined, { sensitivity: 'base', numeric: true }) ||
    nameA.localeCompare(nameB);
  if (nameDiff !== 0) return nameDiff;
  const collA = a.collectorNumber || a.collector_number || (a as any).CollectorNumber || '';
  const collB = b.collectorNumber || b.collector_number || (b as any).CollectorNumber || '';
  return collA.localeCompare(collB, undefined, { numeric: true });
}

export function getDeckCommander(deck?: Deck | null): {
  commanderCard: DeckCard | null;
  commanderCards: DeckCard[];
  commanderName: string | null;
  commanderArtUrl: string | null;
  colorIdentity: string[];
  hasCommander: boolean;
} {
  if (!deck || !Array.isArray(deck.cards)) {
    return {
      commanderCard: null,
      commanderCards: [],
      commanderName: deck?.commanderName || null,
      commanderArtUrl: deck?.commanderArtUrl || null,
      colorIdentity: Array.isArray(deck?.commanderColorIdentity) ? sortWUBRG(deck.commanderColorIdentity) : [],
      hasCommander: false,
    };
  }

  const commanderCards = deck.cards.filter((c) => c?.category === 'commander');
  const hasCommander = commanderCards.length > 0;

  let rawIdentity: string[] = [];
  if (hasCommander) {
    rawIdentity = Array.from(
      new Set(
        commanderCards.flatMap((c) => {
          if (c.color_identity && c.color_identity.length > 0) {
            return c.color_identity;
          }
          if (c.colors && c.colors.length > 0) {
            return c.colors;
          }
          if (c.mana_cost) {
            const matches = c.mana_cost.match(/[WUBRG]/gi) || [];
            return matches.map((m) => m.toUpperCase());
          }
          return [];
        })
      )
    );
  } else if (deck.commanderColorIdentity && deck.commanderColorIdentity.length > 0) {
    rawIdentity = deck.commanderColorIdentity;
  }

  const colorIdentity = sortWUBRG(rawIdentity);
  const commanderName = deck.commanderName || (
    commanderCards.length > 1
      ? commanderCards.map((c) => c.name).join(' // ')
      : commanderCards[0]?.name || null
  );
  const commanderArtUrl = deck.commanderArtUrl || commanderCards[0]?.imageUrl || null;

  return {
    commanderCard: commanderCards[0] || null,
    commanderCards,
    commanderName,
    commanderArtUrl,
    colorIdentity,
    hasCommander,
  };
}

export function isCardLegalInCommander(
  card: {
    name?: string;
    color_identity?: string[];
    colors?: string[];
    type_line?: string;
    mana_cost?: string;
    legalities?: Record<string, string>;
  } | null | undefined,
  commanderColorIdentity: string[],
  options?: { allowBanned?: boolean }
): { isLegal: boolean; reason?: string; isBanned?: boolean } {
  if (!card) return { isLegal: true };
  const isBanned = Boolean(
    card.legalities &&
    (card.legalities['commander'] === 'banned' || card.legalities['Commander'] === 'banned')
  );

  if (isBanned && !options?.allowBanned) {
    return { isLegal: false, reason: 'Card is banned in Commander format', isBanned: true };
  }

  let cardIdentity = (Array.isArray(card.color_identity) && card.color_identity.length > 0)
    ? card.color_identity
    : (Array.isArray(card.colors) ? card.colors : []);

  if (cardIdentity.length === 0) {
    if (typeof card.mana_cost === 'string' && card.mana_cost) {
      const pips = card.mana_cost.match(/[WUBRG]/gi);
      if (pips && pips.length > 0) {
        cardIdentity = Array.from(new Set(pips.map((p) => p.toUpperCase())));
      }
    }
    if (cardIdentity.length === 0 && (card as any).card_faces && Array.isArray((card as any).card_faces)) {
      const facePips = ((card as any).card_faces as any[]).flatMap((f) => {
        if (!f) return [];
        const costPips = (typeof f.mana_cost === 'string' ? f.mana_cost : '').match(/[WUBRG]/gi) || [];
        return [...(Array.isArray(f.colors) ? f.colors : []), ...(Array.isArray(f.color_identity) ? f.color_identity : []), ...costPips];
      });
      if (facePips.length > 0) {
        cardIdentity = Array.from(new Set(facePips.filter((p): p is string => typeof p === 'string').map((p) => p.toUpperCase())));
      }
    }
    if (cardIdentity.length === 0 && typeof card.name === 'string' && card.name) {
      const basicMap: Record<string, string> = {
        plains: 'W',
        island: 'U',
        swamp: 'B',
        mountain: 'R',
        forest: 'G',
        'snow-covered plains': 'W',
        'snow-covered island': 'U',
        'snow-covered swamp': 'B',
        'snow-covered mountain': 'R',
        'snow-covered forest': 'G',
        'snow covered plains': 'W',
        'snow covered island': 'U',
        'snow covered swamp': 'B',
        'snow covered mountain': 'R',
        'snow covered forest': 'G',
        'snowcovered plains': 'W',
        'snowcovered island': 'U',
        'snowcovered swamp': 'B',
        'snowcovered mountain': 'R',
        'snowcovered forest': 'G',
      };
      const cleanName = card.name.split('//')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim().toLowerCase();
      if (basicMap[cleanName]) {
        cardIdentity = [basicMap[cleanName]];
      }
    }
  }

  const upperCommanderIdentity = Array.isArray(commanderColorIdentity)
    ? commanderColorIdentity.filter((c): c is string => typeof c === 'string').map((c) => c.toUpperCase())
    : [];
  const illegalColors = cardIdentity.filter((c) => typeof c === 'string' && !upperCommanderIdentity.includes(c.toUpperCase()));

  if (illegalColors.length > 0) {
    const formattedIllegal = illegalColors.map((c) => `{${c}}`).join('');
    const formattedCommander = upperCommanderIdentity.length > 0
      ? upperCommanderIdentity.map((c) => `{${c}}`).join('')
      : '{C} (Colorless)';
    return {
      isLegal: false,
      reason: `Card has ${formattedIllegal} identity, exceeding commander's identity (${formattedCommander})`,
    };
  }

  return { isLegal: true };
}

export interface CommanderPartnerInfo {
  canHavePartner: boolean;
  partnerType: 'none' | 'partner' | 'partner_variant' | 'partner_with' | 'choose_background' | 'background' | 'friends_forever' | 'doctors_companion' | 'doctor';
  partnerVariant?: string;
  partnerWithTarget?: string;
  description: string;
}

/**
 * Checks whether a card can serve as a primary Commander in Commander/EDH format.
 * Must be a Legendary Creature or a card with 'can be your commander'.
 */
export function canBePrimaryCommander(card: {
  name?: string;
  type_line?: string;
  oracle_text?: string;
  card_faces?: any[];
}): boolean {
  if (!card) return false;
  const rawTypeLine = (card.type_line || (card as any).typeLine || (card as any).TypeLine || (card as any).type || '');
  const resolvedFrontType = getCardFrontTypeLine(card) || '';
  const typeLine = (resolvedFrontType || String(rawTypeLine)).toLowerCase();
  const oracle = (card.oracle_text || (card as any).oracleText || (card as any).OracleText || '').toLowerCase();

  if (oracle.includes('can be your commander')) {
    return true;
  }

  const isLegendary = typeLine.includes('legendary') ||
    String(rawTypeLine).toLowerCase().includes('legendary') ||
    (Array.isArray((card as any).supertypes) && (card as any).supertypes.some((s: string) => String(s).toLowerCase() === 'legendary'));
  const isCreature = typeLine.includes('creature') || typeLine.includes('summon');

  if (isLegendary && (isCreature || typeLine.includes('planeswalker') || typeLine.includes('vehicle'))) {
    if (isCreature) return true;
    if (oracle.includes('can be your commander')) return true;
  }

  if (card.card_faces && Array.isArray(card.card_faces) && card.card_faces.length > 0) {
    const front = card.card_faces[0];
    const frontType = (front.type_line || front.typeLine || front.TypeLine || front.type || '').toLowerCase();
    const frontOracle = (front.oracle_text || front.oracleText || front.OracleText || '').toLowerCase();
    if (frontOracle.includes('can be your commander')) return true;
    if (frontType.includes('legendary') && (frontType.includes('creature') || frontType.includes('summon'))) return true;
  }

  // Authoritative fallback for known partner/doctor commanders if type_line metadata is missing
  const rawCardName = typeof card.name === 'string' ? card.name : '';
  const normName = rawCardName.split(' // ')[0].replace(/\s*\[.*?\]/g, '').replace(/\s*\(.*?\)/g, '').trim().toLowerCase();
  if (
    normName &&
    (KNOWN_GENERIC_PARTNERS.has(normName) ||
      KNOWN_CHOOSE_BACKGROUND_COMMANDERS.has(normName) ||
      KNOWN_FRIENDS_FOREVER.has(normName) ||
      KNOWN_DOCTORS.has(normName) ||
      KNOWN_DOCTORS_COMPANIONS.has(normName) ||
      Boolean(KNOWN_PARTNER_VARIANTS[normName]))
  ) {
    return true;
  }

  // Fallback ONLY if typeLine was bare/truncated (e.g. "Creature" with no subtype/supertype) from upstream cache
  if (isCreature && (!typeLine || isBareStrippedCardType(typeLine, card.name)) && card.name && card.name.includes(',')) {
    return true;
  }

  return false;
}

/**
 * Known "Partner with" pairs in MTG (Battlebond, Commander 2020, etc.)
 * Used as an authoritative lookup and fallback for partner-with detection.
 */
export const KNOWN_PARTNER_WITH_PAIRS: Record<string, string> = {
  'Regna, the Redeemer': 'Krav, the Unredeemed',
  'Krav, the Unredeemed': 'Regna, the Redeemer',
  'Virtus the Veiled': 'Gorm the Great',
  'Gorm the Great': 'Virtus the Veiled',
  'Pir, Imaginative Rascal': 'Toothy, Imaginary Friend',
  'Toothy, Imaginary Friend': 'Pir, Imaginative Rascal',
  'Khorvath Brightflame': 'Sylvia Brightspear',
  'Sylvia Brightspear': 'Khorvath Brightflame',
  'Okaun, Eye of Chaos': 'Zndrsplt, Eye of Wisdom',
  'Zndrsplt, Eye of Wisdom': 'Okaun, Eye of Chaos',
  'Rowan Kenrith': 'Will Kenrith',
  'Will Kenrith': 'Rowan Kenrith',
  'Brallin, Skyshark Rider': 'Shabraz, the Skyshark',
  'Shabraz, the Skyshark': 'Brallin, Skyshark Rider',
  'Cazur, Ruthless Stalker': 'Ukkima, Stalking Shadow',
  'Ukkima, Stalking Shadow': 'Cazur, Ruthless Stalker',
  'Haldan, Avid Arcanist': 'Pako, Arcane Retriever',
  'Pako, Arcane Retriever': 'Haldan, Avid Arcanist',
  'Nikara, Lair Scavenger': 'Yannik, Scavenging Sentinel',
  'Yannik, Scavenging Sentinel': 'Nikara, Lair Scavenger',
  'Blaring Captain': 'Blaring Recruiter',
  'Blaring Recruiter': 'Blaring Captain',
  'Chakram Retriever': 'Chakram Slinger',
  'Chakram Slinger': 'Chakram Retriever',
  'Impetuous Protege': 'Proud Mentor',
  'Proud Mentor': 'Impetuous Protege',
  'Ley Weaver': 'Lore Weaver',
  'Lore Weaver': 'Ley Weaver',
  'Soulblade Corrupter': 'Soulblade Renewer',
  'Soulblade Renewer': 'Soulblade Corrupter',
};

export const KNOWN_GENERIC_PARTNERS = new Set([
  'akiri, line-slinger', 'alharu, solemn ritualist', 'anara, wolvid familiar',
  'ardenn, intrepid archaeologist', 'armix, filigree thrasher', 'bruse tarl, boorish herder',
  'dargo, the shipwrecker', 'esior, wardwing familiar', 'falthis, shadowcat familiar',
  'ghost of ramirez depietro', 'glacian, powerstone engineer', 'halana, kessig ranger',
  'ich-tekik, salvage splicer', 'ikra shidiqi, the usurper', 'ishai, ojutai dragonspeaker',
  'jeska, thrice reborn', 'kamahl, heart of krosa', 'kediss, emberclaw familiar',
  'keleth, sunmane familiar', 'keskit, the flesh sculptor', 'kodama of the east tree',
  'krark, the thumbless', 'kraum, ludevic\'s opus', 'kydele, chosen of kruphix',
  'livio, oathsworn sentinel', 'ludevic, necro-alchemist', 'malcolm, keen-eyed navigator',
  'miara, thorn of the glade', 'nadier, agent of the duskenel', 'numa, joraga chieftain',
  'piper wright, publick reporter', 'prava of the steel legion', 'ravos, soultender',
  'rebbec, architect of ascension', 'reyhan, last of the abzan', 'rograkh, son of rohgahh',
  'sakashima of a thousand faces', 'sengir, the dark baron', 'siani, eye of the dusk',
  'sidar kondo of jamuraa', 'silas renn, seeker adept', 'slurrk, all-ingesting',
  'tana, the bloodsower', 'tevesh szat, doom of fools', 'the prismatic piper',
  'thrasios, triton hero', 'toggo, goblin weaponsmith',
  'tormod, the desecrator', 'tymna the weaver', 'vial smasher the fierce',
  'yoshimaru, ever faithful'
]);

export const KNOWN_CHOOSE_BACKGROUND_COMMANDERS = new Set([
  'abdel adrian, gorion\'s ward', 'alora, merry thief', 'amber gristle o\'maul',
  'baeloth barrityl, entertainer', 'burakos, party leader', 'ellyn harbreeze, busybody',
  'erinis, gloom stalker', 'ganax, astral hunter', 'gut, true soul zealot',
  'halsin, emerald archdruid', 'imoen, mystic trickster', 'jaheira, friend of the forest',
  'karlach, fury of avernus', 'lulu, loyal hollyphant', 'rasaad yn bashir',
  'renari, merchant of marvels', 'safana, calimport cutthroat', 'shadowheart, dark justiciar',
  'sivriss, nightmare speaker', 'skanos dragonheart', 'vhal, candlekeep researcher',
  'viconia, drow apostate', 'volo, itinerant scholar', 'wilson, refined grizzly',
  'wyll, blade of frontiers'
]);

export const KNOWN_BACKGROUND_ENCHANTMENTS = new Set([
  'agent of the iron throne', 'agent of the shadow thieves', 'clan crafter',
  'cloakwood hermit', 'criminal past', 'cultist of the absolute', 'dragon cultist',
  'dungeon delver', 'faceless one', 'far traveler', 'feywild visitor', 'flaming fist',
  'folk hero', 'guild artisan', 'hardy outlander', 'haunted one', 'inspiring leader',
  'master chef', 'military veteran', 'noble heritage', 'passionate archaeologist',
  'popular entertainer', 'raised by giants', 'scion of halaster', 'shameless charlatan',
  'street urchin', 'sword coast sailor', 'tavern brawler', 'veteran soldier'
]);

export const KNOWN_FRIENDS_FOREVER = new Set([
  'bjorna, nightfall alchemist', 'cecily, haunted mage', 'elmar, renegade mage',
  'hargilde, kindly runecrafter', 'othelm, sigardian outcast', 'sophina, spearsage deserter',
  'wernog, rider\'s chaplain', 'chief jim hopper', 'dustin, gadget genius',
  'eleven, the mage', 'lucas, the sharper', 'max, the daredevil', 'mike, the dungeon master',
  'will the wise'
]);

export const KNOWN_DOCTORS = new Set([
  'the first doctor', 'the second doctor', 'the third doctor', 'the fourth doctor',
  'the fifth doctor', 'the sixth doctor', 'the seventh doctor', 'the eighth doctor',
  'the ninth doctor', 'the tenth doctor', 'the eleventh doctor', 'the twelfth doctor',
  'the thirteenth doctor', 'the fourteenth doctor', 'the fifteenth doctor',
  'the war doctor', 'fugitive of the doctor'
]);

export const KNOWN_DOCTORS_COMPANIONS = new Set([
  'amy pond', 'clara oswald', 'donna noble', 'ian chesterton', 'jamie mccrimmon',
  'jo grant', 'k-9, mark i', 'leela, sevateem warrior', 'martha jones', 'nardole, resourceful cyborg',
  'peri brown', 'romana ii', 'rose tyler', 'ryan sinclair', 'sarah jane smith',
  'susan foreman', 'tegan jovanka', 'vislor turlough', 'yasmin khan'
]);

export const KNOWN_PARTNER_VARIANTS: Record<string, string> = {
  'chun-li, countless kicks': 'character select',
  'dhalsim, pliable pacifist': 'character select',
  'guile, sonic soldier': 'character select',
  'e. honda, sumo slammer': 'character select',
  'ken, burning brawler': 'character select',
  'ryu, world warrior': 'character select',
  'zangief, the red cyclone': 'character select',
  'blanka, ferocious friend': 'character select'
};


/**
 * Analyzes card metadata (keywords, type_line, oracle_text) to determine
 * whether a card supports Partner, Partner Variants, Background, Friends Forever, or Doctor mechanics.
 */
export function getCardPartnerInfo(card: {
  name?: string;
  type_line?: string;
  oracle_text?: string;
  keywords?: string[];
  all_parts?: { component?: string; name: string; type_line?: string }[];
} | null | undefined): CommanderPartnerInfo {
  if (!card) {
    return {
      canHavePartner: false,
      partnerType: 'none',
      description: 'Does not support a Partner or Background',
    };
  }
  const rawType = card.type_line || (card as any).typeLine || '';
  const typeLine = (typeof rawType === 'string' ? rawType : '').toLowerCase();
  const rawOracle = card.oracle_text || (card as any).oracleText || '';
  const oracle = (typeof rawOracle === 'string' ? rawOracle : '').toLowerCase();
  const keywords = (Array.isArray(card.keywords) ? card.keywords : []).filter((k): k is string => typeof k === 'string').map((k) => k.toLowerCase());

  // Authoritative name check fallback (works even if oracle_text or keywords are missing from card object)
  const rawCardName = typeof card.name === 'string' ? card.name : '';
  const normName = rawCardName.split(' // ')[0].replace(/\s*\[.*?\]/g, '').replace(/\s*\(.*?\)/g, '').trim().toLowerCase();
  if (normName) {
    if (KNOWN_BACKGROUND_ENCHANTMENTS.has(normName)) {
      return {
        canHavePartner: true,
        partnerType: 'background',
        description: 'Background (Pairs with a Commander having "Choose a Background")',
      };
    }
    if (KNOWN_CHOOSE_BACKGROUND_COMMANDERS.has(normName)) {
      return {
        canHavePartner: true,
        partnerType: 'choose_background',
        description: 'Choose a Background (Pairs with a Legendary Background enchantment)',
      };
    }
    if (KNOWN_GENERIC_PARTNERS.has(normName)) {
      return {
        canHavePartner: true,
        partnerType: 'partner',
        description: 'Partner (Pairs with any other Commander with generic Partner)',
      };
    }
    if (KNOWN_FRIENDS_FOREVER.has(normName)) {
      return {
        canHavePartner: true,
        partnerType: 'friends_forever',
        description: 'Friends Forever (Pairs with another Friends Forever commander)',
      };
    }
    if (KNOWN_DOCTORS.has(normName)) {
      return {
        canHavePartner: true,
        partnerType: 'doctor',
        description: "Time Lord Doctor (Pairs with a Doctor's Companion)",
      };
    }
    if (KNOWN_DOCTORS_COMPANIONS.has(normName)) {
      return {
        canHavePartner: true,
        partnerType: 'doctors_companion',
        description: "Doctor's Companion (Pairs with a Time Lord Doctor)",
      };
    }
    if (KNOWN_PARTNER_VARIANTS[normName]) {
      const v = KNOWN_PARTNER_VARIANTS[normName];
      return {
        canHavePartner: true,
        partnerType: 'partner_variant',
        partnerVariant: v,
        description: `Partner — ${v.charAt(0).toUpperCase() + v.slice(1)} (Pairs only with other "${v}" commanders)`,
      };
    }
  }

  // 1. Background enchantment (Pairs with a Commander having "Choose a Background")
  if (typeLine.includes('background') && typeLine.includes('enchantment')) {
    return {
      canHavePartner: true,
      partnerType: 'background',
      description: 'Background (Pairs with a Commander having "Choose a Background")',
    };
  }

  // 2. Choose a Background (Pairs with a Legendary Background enchantment)
  if (keywords.includes('choose a background') || oracle.includes('choose a background')) {
    return {
      canHavePartner: true,
      partnerType: 'choose_background',
      description: 'Choose a Background (Pairs with a Legendary Background enchantment)',
    };
  }

  // 3. Partner with [Specific Card Name]
  // Card names can contain commas (e.g. "Krav, the Unredeemed", "Brallin, Skyshark Rider").
  // Reminder text begins with '(', a newline, or trailing period.
  const rawOracleForMatch = typeof card.oracle_text === 'string' ? card.oracle_text : (typeof (card as any).oracleText === 'string' ? (card as any).oracleText : '');
  const partnerWithMatch = rawOracleForMatch.match(/partner with\s+([^\r\n(]+?)(?:\s*\(|\.?\s*[\r\n]|\.?\s*$)/i);
  let target = partnerWithMatch ? partnerWithMatch[1].trim().replace(/\.+$/, '') : undefined;

  // Fallback 1: Scryfall all_parts combo_piece
  if (!target && card.all_parts && Array.isArray(card.all_parts)) {
    const cardNameLower = rawCardName.toLowerCase();
    const partnerPart = card.all_parts.find(
      (p) => p && p.component === 'combo_piece' && typeof p.name === 'string' && p.name.toLowerCase() !== cardNameLower
    );
    if (partnerPart) {
      target = partnerPart.name;
    }
  }

  // Fallback 2: Authoritative fallback lookup
  if (!target && rawCardName) {
    const trimmed = rawCardName.trim();
    target = KNOWN_PARTNER_WITH_PAIRS[trimmed];
    if (!target) {
      const lower = trimmed.toLowerCase();
      const matchKey = Object.keys(KNOWN_PARTNER_WITH_PAIRS).find((k) => k.toLowerCase() === lower);
      if (matchKey) {
        target = KNOWN_PARTNER_WITH_PAIRS[matchKey];
      }
    }
  }

  if (keywords.includes('partner with') || target || oracle.includes('partner with')) {
    return {
      canHavePartner: true,
      partnerType: 'partner_with',
      partnerWithTarget: target,
      description: target ? ('Partner with ' + target) : 'Partner with specific card',
    };
  }

  // 4. Partner - [Specific Variant] (e.g. "Partner—Character select" / "Partner - Character select")
  // Handles em-dash, en-dash, and standard hyphen
  const partnerVariantMatch = rawOracleForMatch.match(/partner\s*[—–-]\s*([^\r\n(]+?)(?:\s*\(|\.?\s*[\r\n]|\.?\s*$)/i);
  if (partnerVariantMatch) {
    const rawVariant = partnerVariantMatch[1].trim().replace(/\.+$/, '');
    const normVariant = rawVariant.toLowerCase();
    if (!normVariant.startsWith('with')) {
      return {
        canHavePartner: true,
        partnerType: 'partner_variant',
        partnerVariant: normVariant,
        description: `Partner — ${rawVariant} (Pairs only with other "${rawVariant}" commanders)`,
      };
    }
  }

  // 5. Doctor's companion
  if (keywords.includes("doctor's companion") || oracle.includes("doctor's companion")) {
    return {
      canHavePartner: true,
      partnerType: 'doctors_companion',
      description: "Doctor's Companion (Pairs with a Time Lord Doctor)",
    };
  }

  // 6. Time Lord Doctor
  if (typeLine.includes('time lord') && typeLine.includes('doctor')) {
    return {
      canHavePartner: true,
      partnerType: 'doctor',
      description: "Time Lord Doctor (Pairs with a Doctor's Companion)",
    };
  }

  // 7. Friends forever
  if (keywords.includes('friends forever') || oracle.includes('friends forever')) {
    return {
      canHavePartner: true,
      partnerType: 'friends_forever',
      description: 'Friends Forever (Pairs with another Friends Forever commander)',
    };
  }

  // 8. Generic Partner (MUST NOT have partner with, partner—, partner -, etc.)
  const hasGenericPartnerKeyword =
    keywords.includes('partner') ||
    /(?:^|\n|,)\s*partner(?:\s*\(|\s*,|\s*$|\r|\n)/im.test(rawOracleForMatch);
  if (hasGenericPartnerKeyword && !/(?:^|\n|,)\s*partner\s*(?:with|[—–-])/im.test(rawOracleForMatch)) {
    return {
      canHavePartner: true,
      partnerType: 'partner',
      description: 'Partner (Pairs with any other Commander with generic Partner)',
    };
  }

  return {
    canHavePartner: false,
    partnerType: 'none',
    description: 'Does not support a Partner or Background',
  };
}

function normalizeCommanderCardName(name?: string): string {
  if (typeof name !== 'string') return '';
  return name.split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim().toLowerCase();
}

function isSameCommanderCard(
  a: { id?: string; scryfallId?: string; name?: string } | null | undefined,
  b: { id?: string; scryfallId?: string; name?: string } | null | undefined
): boolean {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;
  const nameA = normalizeCommanderCardName(a.name);
  const nameB = normalizeCommanderCardName(b.name);
  return Boolean(nameA && nameB && nameA === nameB);
}

/**
 * Validates whether two candidate cards can legally partner together under MTG Commander rules.
 */
export function canCardsPartnerTogether(
  cmdr1: { id?: string; scryfallId?: string; name?: string; type_line?: string; oracle_text?: string; keywords?: string[]; card_faces?: any[] },
  cmdr2: { id?: string; scryfallId?: string; name?: string; type_line?: string; oracle_text?: string; keywords?: string[]; card_faces?: any[] }
): { canPartner: boolean; reason?: string } {
  if (!cmdr1 || !cmdr2) {
    return { canPartner: false, reason: 'Missing commander card.' };
  }
  if (isSameCommanderCard(cmdr1, cmdr2)) {
    return { canPartner: false, reason: 'A commander cannot partner with itself.' };
  }

  const p1 = getCardPartnerInfo(cmdr1);
  const p2 = getCardPartnerInfo(cmdr2);

  if (!p1.canHavePartner) {
    return {
      canPartner: false,
      reason: '"' + (cmdr1.name || 'Current Commander') + '" does not have Partner, Choose a Background, or a partner ability.',
    };
  }

  if (!p2.canHavePartner) {
    return {
      canPartner: false,
      reason: '"' + (cmdr2.name || 'Candidate card') + '" does not have Partner, Background, or a partner ability.',
    };
  }

  // Non-background candidates with a known full type_line must be legal commanders
  if (p2.partnerType !== 'background') {
    const rawT2 = (cmdr2.type_line || (cmdr2 as any).typeLine || '').trim();
    if (rawT2 && !isBareStrippedCardType(rawT2, cmdr2.name) && !canBePrimaryCommander(cmdr2)) {
      return {
        canPartner: false,
        reason: '"' + (cmdr2.name || 'Candidate card') + '" cannot be assigned as a Partner Commander.',
      };
    }
  }

  // 1. Generic Partner + Generic Partner ONLY
  if (p1.partnerType === 'partner' && p2.partnerType === 'partner') {
    return { canPartner: true };
  }

  // 2. Partner Variant + Partner Variant (e.g. Partner - Character Select only pairs with Partner - Character Select)
  if (p1.partnerType === 'partner_variant' && p2.partnerType === 'partner_variant') {
    if (p1.partnerVariant && p2.partnerVariant && p1.partnerVariant === p2.partnerVariant) {
      return { canPartner: true };
    }
    return {
      canPartner: false,
      reason: `Incompatible partner variants: "${cmdr1.name}" (${p1.description}) cannot pair with "${cmdr2.name}" (${p2.description}).`,
    };
  }

  // 3. Choose a Background + Background Enchantment
  if (
    (p1.partnerType === 'choose_background' && p2.partnerType === 'background') ||
    (p1.partnerType === 'background' && p2.partnerType === 'choose_background')
  ) {
    return { canPartner: true };
  }

  // 4. Partner with [Specific Card]
  if (p1.partnerType === 'partner_with' || p2.partnerType === 'partner_with') {
    const target1 = p1.partnerWithTarget ? p1.partnerWithTarget.toLowerCase().trim() : '';
    const target2 = p2.partnerWithTarget ? p2.partnerWithTarget.toLowerCase().trim() : '';
    const name1 = (cmdr1.name || '').toLowerCase().trim();
    const name2 = (cmdr2.name || '').toLowerCase().trim();

    const matches1 = Boolean(target1 && (name2.includes(target1) || target1.includes(name2)));
    const matches2 = Boolean(target2 && (name1.includes(target2) || target2.includes(name1)));

    if (matches1 || matches2) {
      return { canPartner: true };
    }
    return {
      canPartner: false,
      reason: '"' + cmdr1.name + '" can only partner specifically with "' + (p1.partnerWithTarget || 'its designated partner') + '" (not "' + cmdr2.name + '").',
    };
  }

  // 5. Friends Forever + Friends Forever
  if (p1.partnerType === 'friends_forever' && p2.partnerType === 'friends_forever') {
    return { canPartner: true };
  }

  // 6. Doctor + Doctor's Companion
  if (
    (p1.partnerType === 'doctor' && p2.partnerType === 'doctors_companion') ||
    (p1.partnerType === 'doctors_companion' && p2.partnerType === 'doctor')
  ) {
    return { canPartner: true };
  }

  return {
    canPartner: false,
    reason: 'Incompatible partner mechanics: "' + cmdr1.name + '" (' + p1.description + ') cannot pair with "' + cmdr2.name + '" (' + p2.description + ').',
  };
}

/**
 * Resolves a card's normalized WUBRG color identity array (e.g. ['W', 'U'] or [] for colorless).
 * Checks explicit color_identity, local Scryfall cache, colors, mana_cost, card_faces,
 * and non-reminder oracle text mana symbols.
 */
export function getResolvedCardColorIdentity(card: {
  id?: string;
  scryfallId?: string;
  name?: string;
  color_identity?: string[];
  colors?: string[];
  mana_cost?: string;
  oracle_text?: string;
  card_faces?: any[];
} | null | undefined): string[] {
  if (!card) return [];

  const validWubrg = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((c): c is string => typeof c === 'string')
      .map((c) => c.trim().toUpperCase())
      .filter((c) => c === 'W' || c === 'U' || c === 'B' || c === 'R' || c === 'G');
  };

  const explicitIdentity = validWubrg(card.color_identity);
  if (explicitIdentity.length > 0) {
    return sortWUBRG(Array.from(new Set(explicitIdentity)));
  }

  // Check cached Scryfall metadata when color_identity is missing or empty
  if (cardCacheLookup) {
    const lookupKeys = [
      (card as any).scryfallId,
      card.id,
      card.name,
      typeof card.name === 'string' ? card.name.split(' // ')[0].trim() : undefined,
    ].filter((k): k is string => typeof k === 'string' && k.trim().length > 0);
    for (const key of lookupKeys) {
      const cached = cardCacheLookup(key);
      if (cached) {
        const cachedIdentity = validWubrg(cached.color_identity);
        if (cachedIdentity.length > 0) {
          return sortWUBRG(Array.from(new Set(cachedIdentity)));
        }
        // If cache explicitly has color_identity: [] and no colored mana pips, trust colorless
        if (Array.isArray(cached.color_identity) && cached.color_identity.length === 0) {
          break;
        }
      }
    }
  }

  const collected = new Set<string>();
  const addFromSymbols = (text?: string) => {
    if (typeof text !== 'string' || !text) return;
    // Strip parenthetical reminder text (e.g., Extort's "({W/B} can be paid...)")
    const withoutReminder = text.replace(/\([^)]*\)/g, '');
    const symbolMatches = withoutReminder.match(/\{[^}]+\}/g) || [];
    for (const sym of symbolMatches) {
      const pips = sym.match(/[WUBRG]/gi) || [];
      for (const pip of pips) {
        collected.add(pip.toUpperCase());
      }
    }
  };

  for (const c of validWubrg(card.colors)) collected.add(c);
  addFromSymbols(card.mana_cost || (card as any).manaCost);
  addFromSymbols(card.oracle_text || (card as any).oracleText);

  if (Array.isArray(card.card_faces)) {
    for (const face of card.card_faces) {
      if (!face) continue;
      for (const c of validWubrg(face.color_identity)) collected.add(c);
      for (const c of validWubrg(face.colors)) collected.add(c);
      addFromSymbols(face.mana_cost || face.manaCost);
      addFromSymbols(face.oracle_text || face.oracleText);
    }
  }

  return sortWUBRG(Array.from(collected));
}

/**
 * Checks whether two WUBRG color identities are an exact match (order-independent).
 * Colorless [] matches colorless [].
 */
export function doColorIdentitiesMatch(idA: string[], idB: string[]): boolean {
  const normA = sortWUBRG(
    Array.from(
      new Set(
        (Array.isArray(idA) ? idA : [])
          .filter((c): c is string => typeof c === 'string')
          .map((c) => c.trim().toUpperCase())
          .filter((c) => c === 'W' || c === 'U' || c === 'B' || c === 'R' || c === 'G')
      )
    )
  );
  const normB = sortWUBRG(
    Array.from(
      new Set(
        (Array.isArray(idB) ? idB : [])
          .filter((c): c is string => typeof c === 'string')
          .map((c) => c.trim().toUpperCase())
          .filter((c) => c === 'W' || c === 'U' || c === 'B' || c === 'R' || c === 'G')
      )
    )
  );
  return normA.join('') === normB.join('');
}

/**
 * Determines whether a candidate card can be assigned as a Partner Commander.
 * Only allowed when:
 *  1) Exactly 1 Commander is currently assigned AND it has a Partner/Background/Companion ability
 *  2) The candidate card is a different card whose Partner ability matches the current Commander's ability
 */
export function canAssignCardAsPartner(
  candidate: {
    id?: string;
    scryfallId?: string;
    name?: string;
    type_line?: string;
    oracle_text?: string;
    keywords?: string[];
    card_faces?: any[];
  } | null | undefined,
  currentCommanders: Array<{
    id?: string;
    scryfallId?: string;
    name?: string;
    type_line?: string;
    oracle_text?: string;
    keywords?: string[];
    card_faces?: any[];
  }>
): { canAssign: boolean; reason?: string } {
  if (!candidate) {
    return { canAssign: false, reason: 'No candidate card provided.' };
  }
  const cmdrs = Array.isArray(currentCommanders) ? currentCommanders.filter(Boolean) : [];
  if (cmdrs.length !== 1) {
    return {
      canAssign: false,
      reason:
        cmdrs.length === 0
          ? 'Assign a primary Partner commander first.'
          : 'This deck already has 2 commanders assigned.',
    };
  }

  const currentCmdr = cmdrs[0];
  if (isSameCommanderCard(currentCmdr, candidate)) {
    return { canAssign: false, reason: 'This card is already your current Commander.' };
  }

  const currentInfo = getCardPartnerInfo(currentCmdr);
  if (!currentInfo.canHavePartner) {
    return {
      canAssign: false,
      reason: `"${currentCmdr.name || 'Current Commander'}" does not have a Partner ability.`,
    };
  }

  const pairCheck = canCardsPartnerTogether(currentCmdr, candidate);
  if (!pairCheck.canPartner) {
    return { canAssign: false, reason: pairCheck.reason };
  }

  return { canAssign: true };
}

export interface CommanderSwapEligibility {
  canSwap: boolean;
  swapMode: 'primary' | 'replace_all' | 'replace_partner_0' | 'replace_partner_1' | 'none';
  replacedCommanderName?: string;
  reason?: string;
}

/**
 * Determines whether a candidate card can be assigned or swapped in as Commander.
 * - Must not already be assigned as a Commander.
 * - Must be a Legendary Creature (or legal primary commander; or matching Background when swapping a Background partner).
 * - If 0 commanders are assigned: any legal primary commander is allowed.
 * - If 1 commander is assigned: color identity MUST match the current commander's color identity.
 * - If 2 partner commanders are assigned: color identity MUST match either the combined pair's color identity
 *   OR one of the two partner commanders' color identities.
 */
export function canSwapCardAsCommander(
  candidate: {
    id?: string;
    scryfallId?: string;
    name?: string;
    type_line?: string;
    oracle_text?: string;
    keywords?: string[];
    color_identity?: string[];
    colors?: string[];
    mana_cost?: string;
    card_faces?: any[];
  } | null | undefined,
  currentCommanders: Array<{
    id?: string;
    scryfallId?: string;
    name?: string;
    type_line?: string;
    oracle_text?: string;
    keywords?: string[];
    color_identity?: string[];
    colors?: string[];
    mana_cost?: string;
    card_faces?: any[];
  }>
): CommanderSwapEligibility {
  if (!candidate) {
    return { canSwap: false, swapMode: 'none', reason: 'No candidate card provided.' };
  }

  const cmdrs = Array.isArray(currentCommanders) ? currentCommanders.filter(Boolean) : [];
  if (cmdrs.some((c) => isSameCommanderCard(c, candidate))) {
    return { canSwap: false, swapMode: 'none', reason: 'This card is already assigned as a Commander.' };
  }

  const isLegalPrimary = canBePrimaryCommander(candidate);
  const candPartnerInfo = getCardPartnerInfo(candidate);
  const isBackgroundCandidate = candPartnerInfo.partnerType === 'background';

  if (cmdrs.length === 0) {
    if (!isLegalPrimary) {
      return {
        canSwap: false,
        swapMode: 'none',
        reason: 'Only a Legendary Creature (or card that can be your commander) can be assigned as Commander.',
      };
    }
    return { canSwap: true, swapMode: 'primary' };
  }

  const candId = getResolvedCardColorIdentity(candidate);

  if (cmdrs.length === 1) {
    if (!isLegalPrimary) {
      return {
        canSwap: false,
        swapMode: 'none',
        reason: 'Only a Legendary Creature (or card that can be your commander) can replace the current Commander.',
      };
    }
    const cmdr0Id = getResolvedCardColorIdentity(cmdrs[0]);
    if (doColorIdentitiesMatch(candId, cmdr0Id)) {
      return {
        canSwap: true,
        swapMode: 'replace_all',
        replacedCommanderName: cmdrs[0].name,
      };
    }
    const fmt = (ids: string[]) => (ids.length > 0 ? ids.join('') : 'C');
    return {
      canSwap: false,
      swapMode: 'none',
      reason: `Color identity (${fmt(candId)}) must match current Commander "${cmdrs[0].name}" (${fmt(cmdr0Id)}).`,
    };
  }

  // 2 (or more) partner commanders currently assigned
  const cmdr0 = cmdrs[0];
  const cmdr1 = cmdrs[1];
  const id0 = getResolvedCardColorIdentity(cmdr0);
  const id1 = getResolvedCardColorIdentity(cmdr1);
  const combinedId = sortWUBRG(Array.from(new Set([...id0, ...id1])));

  // First: allow swapping one partner slot if candidate matches that partner's color identity AND can partner with the other
  if (isLegalPrimary || isBackgroundCandidate) {
    if (doColorIdentitiesMatch(candId, id0) && canCardsPartnerTogether(candidate, cmdr1).canPartner) {
      return {
        canSwap: true,
        swapMode: 'replace_partner_0',
        replacedCommanderName: cmdr0.name,
      };
    }
    if (doColorIdentitiesMatch(candId, id1) && canCardsPartnerTogether(cmdr0, candidate).canPartner) {
      return {
        canSwap: true,
        swapMode: 'replace_partner_1',
        replacedCommanderName: cmdr1.name,
      };
    }
  }

  if (!isLegalPrimary) {
    return {
      canSwap: false,
      swapMode: 'none',
      reason: 'Only a Legendary Creature (or legal commander) can be swapped in as Commander.',
    };
  }

  // Next: allow a Legendary Creature whose color identity matches the combined pair or one of the partner commanders
  if (
    doColorIdentitiesMatch(candId, combinedId) ||
    doColorIdentitiesMatch(candId, id0) ||
    doColorIdentitiesMatch(candId, id1)
  ) {
    return {
      canSwap: true,
      swapMode: 'replace_all',
      replacedCommanderName: cmdrs.map((c) => c.name).filter(Boolean).join(' // '),
    };
  }

  const fmt = (ids: string[]) => (ids.length > 0 ? ids.join('') : 'C');
  return {
    canSwap: false,
    swapMode: 'none',
    reason: `Color identity (${fmt(candId)}) must match the current commander pair (${fmt(combinedId)}) or one of the partners (${fmt(id0)} / ${fmt(id1)}).`,
  };
}

/**
 * Returns a numerical sort rank for a card based on its primary type/category.
 * In MTG deckbuilding, standard sort order is:
 * Creatures -> Planeswalkers -> Battles -> Instants -> Sorceries -> Artifacts -> Enchantments -> Other -> Lands.
 * Lands are always assigned the lowest priority (highest number) so they appear at the bottom.
 */
export function getCardCategorySortOrder(card: { type_line?: string; name?: string }): number {
  const t = getCardFrontTypeLine(card);
  // Lands must be at the bottom of the sort
  if (t.includes('land') || isBasicLandName((card as any).name)) return 99;
  if (t.includes('creature') || t.includes('summon')) return 1;
  if (t.includes('planeswalker')) return 2;
  if (t.includes('battle')) return 3;
  if (t.includes('instant')) return 4;
  if (t.includes('sorcery')) return 5;
  if (t.includes('artifact')) return 6;
  if (t.includes('enchantment')) return 7;
  if (t.includes('conspiracy')) return 8;
  return 9; // other
}

/**
 * Constructs a clean backend API query term to search for candidate partner/background cards
 * from the database/API without using Scryfall-specific search operators.
 */

export function getCandidatePartnerNames(cmdr: {
  name?: string;
  type_line?: string;
  oracle_text?: string;
  keywords?: string[];
  all_parts?: { component?: string; name: string; type_line?: string }[];
}): string[] {
  const pInfo = getCardPartnerInfo(cmdr);
  if (!pInfo.canHavePartner) return [];

  switch (pInfo.partnerType) {
    case 'partner':
      return Array.from(KNOWN_GENERIC_PARTNERS);
    case 'choose_background':
      return Array.from(KNOWN_BACKGROUND_ENCHANTMENTS);
    case 'background':
      return Array.from(KNOWN_CHOOSE_BACKGROUND_COMMANDERS);
    case 'friends_forever':
      return Array.from(KNOWN_FRIENDS_FOREVER);
    case 'doctor':
      return Array.from(KNOWN_DOCTORS_COMPANIONS);
    case 'doctors_companion':
      return Array.from(KNOWN_DOCTORS);
    case 'partner_with':
      return pInfo.partnerWithTarget ? [pInfo.partnerWithTarget] : [];
    case 'partner_variant':
      if (pInfo.partnerVariant) {
        return Object.entries(KNOWN_PARTNER_VARIANTS)
          .filter(([_, v]) => v.toLowerCase() === pInfo.partnerVariant?.toLowerCase())
          .map(([k]) => k);
      }
      return [];
    default:
      return [];
  }
}

export function getPartnerApiQuery(cmdr: {
  name?: string;
  type_line?: string;
  oracle_text?: string;
  keywords?: string[];
  all_parts?: { component?: string; name: string; type_line?: string }[];
}): string | null {
  const pInfo = getCardPartnerInfo(cmdr);
  if (!pInfo.canHavePartner) return null;

  switch (pInfo.partnerType) {
    case 'partner':
      return 'partner';
    case 'partner_variant':
      return pInfo.partnerVariant || 'partner';
    case 'choose_background':
      return 'Background';
    case 'background':
      return 'Choose a Background';
    case 'partner_with':
      if (pInfo.partnerWithTarget) {
        return pInfo.partnerWithTarget;
      }
      return 'partner with';
    case 'doctors_companion':
      return 'Doctor';
    case 'doctor':
      return "Doctor's Companion";
    case 'friends_forever':
      return 'Friends Forever';
    default:
      return null;
  }
}

/**
 * Constructs a Scryfall query to search for all legal partner/background cards
 * that can pair with the given primary commander.
 */
export function getPartnerScryfallQuery(cmdr: {
  name?: string;
  type_line?: string;
  oracle_text?: string;
  keywords?: string[];
  all_parts?: { component?: string; name: string; type_line?: string }[];
}): string | null {
  const pInfo = getCardPartnerInfo(cmdr);
  if (!pInfo.canHavePartner) return null;

  switch (pInfo.partnerType) {
    case 'partner':
      return 'f:commander is:commander kw:partner -o:"partner with" not:digital';
    case 'choose_background':
      return 'f:commander t:background t:enchantment t:legendary not:digital';
    case 'background':
      return 'f:commander (o:"choose a background" or kw:"choose a background") t:legendary not:digital';
    case 'partner_with':
      if (pInfo.partnerWithTarget) {
        return '!"' + pInfo.partnerWithTarget + '" not:digital';
      }
      return 'f:commander o:"partner with" not:digital';
    case 'doctors_companion':
      return 'f:commander t:"time lord" t:doctor not:digital';
    case 'doctor':
      return 'f:commander (kw:"doctor\'s companion" or o:"doctor\'s companion") not:digital';
    case 'friends_forever':
      return 'f:commander o:"friends forever" not:digital';
    default:
      return null;
  }
}

export function sortCardsByName<T extends { name: string }>(cards: T[]): T[] {
  if (!Array.isArray(cards)) return [];
  return [...cards].sort((a, b) => (typeof a?.name === 'string' ? a.name : '').localeCompare(typeof b?.name === 'string' ? b.name : ''));
}

export function filterAvailablePartners<T extends { name: string; type_line?: string; oracle_text?: string; keywords?: string[] }>(
  primaryCommander: { name: string; type_line?: string; oracle_text?: string; keywords?: string[] },
  candidateCards: T[],
  currentPartner?: { name: string } | null
): T[] {
  const primaryNameLower = (primaryCommander.name || '').toLowerCase();
  const currentPartnerLower = (currentPartner?.name || '').toLowerCase();

  return candidateCards.filter((card) => {
    const cardNameLower = (card.name || '').toLowerCase();
    if (cardNameLower === primaryNameLower) return false;
    if (currentPartnerLower && cardNameLower === currentPartnerLower) return false;

    const partnerCheck = canCardsPartnerTogether(primaryCommander, card);
    return partnerCheck.canPartner;
  });
}

export const DECK_COLOR_STYLES: Record<string, string> = {
  '': 'colorless',
  'W': 'white',
  'U': 'blue',
  'B': 'black',
  'R': 'red',
  'G': 'green',
  'WU': 'azorius',
  'UB': 'dimir',
  'BR': 'rakdos',
  'RG': 'gruul',
  'GW': 'selesnya',
  'WB': 'orzhov',
  'UR': 'izzet',
  'BG': 'golgari',
  'RW': 'boros',
  'GU': 'simic',
  'WUB': 'esper',
  'UBR': 'grixis',
  'BRG': 'jund',
  'RGW': 'naya',
  'GWU': 'bant',
  'WBR': 'mardu',
  'URG': 'temur',
  'BGW': 'abzan',
  'RWU': 'jeskai',
  'GUB': 'sultai',
  'UBRG': 'yore',
  'BRGW': 'dune',
  'RGWU': 'ink',
  'GWUB': 'witch',
  'WUBR': 'glint',
  'WUBRG': 'fivecolor',
};

export function getDeckColorStyle(colorIdentity: string[]): string {
  const sorted = sortWUBRG(colorIdentity).join('').toUpperCase();
  if (DECK_COLOR_STYLES[sorted]) return DECK_COLOR_STYLES[sorted];
  const alphaKey = sorted.split('').sort().join('');
  for (const [key, val] of Object.entries(DECK_COLOR_STYLES)) {
    if (key.split('').sort().join('') === alphaKey) {
      return val;
    }
  }
  return 'default';
}

export const MTG_COLOR_NAMES = [
  'Abzan',
  'Azorius',
  'Bant',
  'Black',
  'Blue',
  'Boros',
  'Colorless',
  'Dimir',
  'Esper',
  'Golgari',
  'Green',
  'Grixis',
  'Gruul',
  'Izzet',
  'Jeskai',
  'Jund',
  'Mardu',
  'Naya',
  'Orzhov',
  'Rakdos',
  'Red',
  'Selesnya',
  'Simic',
  'Sultai',
  'Temur',
  'UBRG',
  'WBRG',
  'White',
  'WUBG',
  'WUBR',
  'WUBRG',
  'WURG',
] as const;

export const DECK_COLOR_NAME_MAP: Record<string, string> = {
  '': 'Colorless',
  'W': 'White',
  'U': 'Blue',
  'B': 'Black',
  'R': 'Red',
  'G': 'Green',
  'WU': 'Azorius',
  'UB': 'Dimir',
  'BR': 'Rakdos',
  'RG': 'Gruul',
  'GW': 'Selesnya',
  'WB': 'Orzhov',
  'UR': 'Izzet',
  'BG': 'Golgari',
  'RW': 'Boros',
  'GU': 'Simic',
  'WUB': 'Esper',
  'UBR': 'Grixis',
  'BRG': 'Jund',
  'RGW': 'Naya',
  'GWU': 'Bant',
  'WBR': 'Mardu',
  'URG': 'Temur',
  'BGW': 'Abzan',
  'RWU': 'Jeskai',
  'GUB': 'Sultai',
  'UBRG': 'UBRG',
  'BRGW': 'WBRG',
  'RGWU': 'WURG',
  'GWUB': 'WUBG',
  'WUBR': 'WUBR',
  'WUBRG': 'WUBRG',
};

/**
 * Resolves the deck's primary color or color combination name
 * corresponding to C# API Colors.ColorList() (e.g. 'Izzet', 'Esper', 'White', 'Colorless').
 */
export function getDeckColorName(deck: Deck): string {
  if (!deck) return 'Colorless';
  const commanderInfo = getDeckCommander(deck);
  let colorIdentity = commanderInfo.colorIdentity;
  if (!colorIdentity || colorIdentity.length === 0) {
    if (deck.commanderColorIdentity && deck.commanderColorIdentity.length > 0) {
      colorIdentity = deck.commanderColorIdentity;
    } else {
      const allColors = new Set<string>();
      (deck.cards || []).forEach((c) => {
        if (!c) return;
        const cols = c.color_identity || (c as any).colorIdentity || c.colors || [];
        if (Array.isArray(cols)) {
          cols.forEach((col: any) => {
            if (typeof col === 'string' && ['W', 'U', 'B', 'R', 'G'].includes(col.toUpperCase())) {
              allColors.add(col.toUpperCase());
            }
          });
        }
      });
      colorIdentity = Array.from(allColors);
    }
  }

  const sorted = sortWUBRG(colorIdentity).join('').toUpperCase();
  if (DECK_COLOR_NAME_MAP[sorted]) return DECK_COLOR_NAME_MAP[sorted];
  const alphaKey = sorted.split('').sort().join('');
  for (const [key, val] of Object.entries(DECK_COLOR_NAME_MAP)) {
    if (key.split('').sort().join('') === alphaKey) {
      return val;
    }
  }
  return 'Colorless';
}

export function adjustDeckListBBCode(
  apiOutput: string,
  deckName?: string,
  colorStyle?: string,
  commanderCards: DeckCard[] = [],
  deckCards: DeckCard[] = []
): string {
  let result = typeof apiOutput === 'string' ? apiOutput.trim() : '';

  // Strip existing wrapping [deck...] if returned by backend to prevent double tag nesting
  result = result.replace(/^\[deck[^\]]*\]/i, '').replace(/\[\/deck\]$/i, '').trim();

  // Strip redundant [card] tags if present
  result = result.replace(/\[card\](.*?)\[\/card\]/gi, '$1');

  // If output does not contain category headers (e.g. 'Creature (10)'), categorize using deckCards
  if (!/^[A-Za-z\s]+\s*\(\d+\)/m.test(result) && Array.isArray(deckCards) && deckCards.length > 0) {
    const cardMap = new Map<string, DeckCard>();
    deckCards.forEach((c) => {
      if (c && typeof c.name === 'string' && c.name.trim()) {
        cardMap.set(c.name.toLowerCase().trim(), c);
      }
    });

    const categoryOrder = [
      'Creature',
      'Planeswalker',
      'Instant',
      'Sorcery',
      'Artifact',
      'Enchantment',
      'Battle',
      'Conspiracy',
      'Land',
      'Other',
    ];

    const getCat = (c?: DeckCard): string => {
      if (!c) return 'Other';
      const type = getCardFrontTypeLine(c);
      if (type.includes('land')) return 'Land';
      if (type.includes('creature')) return 'Creature';
      if (type.includes('planeswalker')) return 'Planeswalker';
      if (type.includes('instant')) return 'Instant';
      if (type.includes('sorcery')) return 'Sorcery';
      if (type.includes('artifact')) return 'Artifact';
      if (type.includes('enchantment')) return 'Enchantment';
      if (type.includes('battle')) return 'Battle';
      if (type.includes('conspiracy')) return 'Conspiracy';
      return 'Other';
    };

    const grouped: Record<string, { qty: number; name: string }[]> = {};
    const lines = result.split(/\r?\n/);
    lines.forEach((line) => {
      const match = line.match(/^(\d+)\s+(.+)$/);
      if (match) {
        const qty = parseInt(match[1], 10);
        const name = match[2].trim();
        const cardObj = cardMap.get(name.toLowerCase());
        const cat = getCat(cardObj);
        if (!grouped[cat]) grouped[cat] = [];
        grouped[cat].push({ qty, name });
      }
    });

    const rebuilt: string[] = [];
    categoryOrder.forEach((cat) => {
      const items = grouped[cat];
      if (items && items.length > 0) {
        const total = items.reduce((s, x) => s + x.qty, 0);
        rebuilt.push(`${cat} (${total})`);
        items
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
          .forEach((x) => rebuilt.push(`${x.qty} ${x.name}`));
        rebuilt.push('');
      }
    });

    if (rebuilt.length > 0) {
      result = rebuilt.join('\n').trim();
    }
  }

  // Handle General / Commander section
  const safeCommanderCards = Array.isArray(commanderCards) ? commanderCards.filter(Boolean) : [];
  if (safeCommanderCards.length > 0) {
    const cmdrNames = new Set(safeCommanderCards.map((c) => (typeof c.name === 'string' ? c.name : '').toLowerCase()));
    const cmdrCount = safeCommanderCards.reduce((s, c) => s + (c.quantity || 1), 0);
    const cmdrBlock = `General (${cmdrCount})\n` + safeCommanderCards.map((c) => `${c.quantity || 1} ${typeof c.name === 'string' ? c.name : ''}`).join('\n');

    if (result.includes('General (0)')) {
      result = result.replace(/General \(0\)/, cmdrBlock);
    } else if (!result.includes('General (')) {
      result = `${cmdrBlock}\n\n${result}`;
    }

    // Deduct commander cards from other sections if they appear in them
    const lines = result.split('\n');
    const newLines = [];
    let currentSectionHeaderIdx = -1;
    let currentSectionCount = 0;
    let isInsideGeneral = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const headerMatch = line.match(/^([A-Za-z\s]+)\s*\((\d+)\)$/);
      if (headerMatch) {
        const secName = headerMatch[1].trim();
        isInsideGeneral = secName === 'General';
        currentSectionCount = parseInt(headerMatch[2], 10);
        currentSectionHeaderIdx = newLines.length;
        newLines.push(line);
        continue;
      }

      if (!isInsideGeneral && line.trim()) {
        const cardMatch = line.match(/^(\d+)\s+(.+)$/);
        if (cardMatch) {
          const qty = parseInt(cardMatch[1], 10);
          const name = cardMatch[2].trim().toLowerCase();
          if (cmdrNames.has(name) && currentSectionHeaderIdx >= 0) {
            currentSectionCount = Math.max(0, currentSectionCount - qty);
            const origHeader = newLines[currentSectionHeaderIdx];
            newLines[currentSectionHeaderIdx] = origHeader.replace(/\(\d+\)/, `(${currentSectionCount})`);
            continue;
          }
        }
      }

      newLines.push(line);
    }
    result = newLines.join('\n');
  }

  const safeDeckName = (deckName || 'Deck').replace(/[\]]/g, '');
  const safeColorStyle = colorStyle || 'default';

  return `[deck=${safeDeckName} style=${safeColorStyle}]\n${result}\n[/deck]`;
}

/**
 * Local plain text picklist generator grouping by Color and Card Type
 */
export function generateDeckPickListLocal(deck: Deck): string {
  if (!deck) return '';
  const cards = (deck.cards || []).filter((c) => c && c.category !== 'maybeboard');
  const grouped: Record<string, DeckCard[]> = {};

  const getColorGroup = (c: DeckCard) => {
    const colors = getCardEffectiveColors(c);
    if (colors.length === 0) {
      if (isCardLand(c)) return 'Colorless (Lands)';
      return 'Colorless (Non-Lands)';
    }
    if (colors.length > 1) return 'Multicolor';
    const colorMap: Record<string, string> = {
      W: 'White',
      U: 'Blue',
      B: 'Black',
      R: 'Red',
      G: 'Green',
    };
    return colorMap[colors[0]] || 'Other';
  };

  cards.forEach((c) => {
    const grp = getColorGroup(c);
    if (!grouped[grp]) grouped[grp] = [];
    grouped[grp].push(c);
  });

  const sectionOrder = [
    'White',
    'Blue',
    'Black',
    'Red',
    'Green',
    'Multicolor',
    'Colorless (Non-Lands)',
    'Colorless (Lands)',
    'Other',
  ];

  const lines: string[] = [];
  lines.push(`// Physical Picklist: ${deck.name || 'Deck'}`);
  lines.push(`// Total Cards: ${cards.reduce((s, c) => s + (c.quantity || 1), 0)}`);
  lines.push('');

  sectionOrder.forEach((sec) => {
    const list = grouped[sec];
    if (list && list.length > 0) {
      const secCount = list.reduce((s, c) => s + (c.quantity || 1), 0);
      lines.push(`// --- ${sec} (${secCount}) ---`);
      list
        .slice()
        .sort((a, b) => (typeof a.name === 'string' ? a.name : '').localeCompare(typeof b.name === 'string' ? b.name : ''))
        .forEach((c) => {
          lines.push(`${c.quantity || 1}x ${c.name || ''} [${c.type_line || (c as any).typeLine || 'Card'}]`);
        });
      lines.push('');
    }
  });

  return lines.join('\n').trim();
}

/**
 * Calls remote C# API POST /mtgtools/createdecklist to obtain the BBCode formatted decklist.
 * Formats the deck with the Commander designated under Sideboard and non-split cards trimmed.
 * Throws if the API request fails (no local fallback).
 */
function sanitizeHttpErrorMessage(status: number, rawText: string, fallback: string): string {
  const trimmed = typeof rawText === 'string' ? rawText.trim() : '';
  if (!trimmed) return `API error (${status}): ${fallback}`;
  if (/^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b|<center\b)/i.test(trimmed) || trimmed.includes('</html>')) {
    const titleMatch = trimmed.match(/<title>([^<]+)<\/title>/i);
    const title = titleMatch?.[1]?.trim();
    return `API error (${status}): ${title || fallback} (temporary upstream error)`;
  }
  const condensed = trimmed.replace(/\s+/g, ' ');
  return `API error (${status}): ${condensed.length > 220 ? condensed.slice(0, 220) + '...' : condensed}`;
}

export async function createDeckListApi(deck: Deck): Promise<string> {
  if (!deck) return '';
  const cardLines = formatCardsForDeckListApi(deck);

  const safeName = (typeof deck.name === 'string' && deck.name ? deck.name : 'deck').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const buildBody = () => {
    const fd = new FormData();
    fd.append('file', new Blob([cardLines], { type: 'text/plain' }), `${safeName}.txt`);
    return fd;
  };

  let res = await apiFetch('/mtgtools/createdecklist', {
    method: 'POST',
    body: buildBody(),
  });

  if (!res.ok && (res.status === 502 || res.status === 503 || res.status === 504)) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    res = await apiFetch('/mtgtools/createdecklist', {
      method: 'POST',
      body: buildBody(),
    });
  }

  if (!res.ok) {
    const errorText = await res.text().catch(() => '');
    throw new Error(sanitizeHttpErrorMessage(res.status, errorText, res.statusText || 'Failed to generate decklist'));
  }

  const rawOutput = await res.text();
  const trimmed = rawOutput.trim();

  // Use the output directly from the API generation as it has the deck tags as desired already
  if (/^\[deck/i.test(trimmed)) {
    return trimmed;
  }

  // Fallback wrapping if the API output does not yet contain [deck] tags
  return `[deck=${deck.name || 'Deck'}]\n${trimmed}\n[/deck]`;
}

/**
 * Resolves an MTGNexus URL (thread URL, post anchor, or direct edit URL) into a direct edit page URL.
 * Automatically extracts post IDs (p=... or #p...) and converts to posting.php?mode=edit&p=...
 * In either case, appends autoupdate=deck so the userscript automatically replaces the decklist.
 * If only a topic ID is provided (viewtopic.php?t=...), appends autoupdate=deck so the userscript can auto-navigate.
 */
export function resolveMtgNexusEditUrl(rawUrl?: string): string {
  if (!rawUrl || !rawUrl.trim()) return 'https://www.mtgnexus.com';
  let urlStr = rawUrl.trim();
  if (!/^https?:\/\//i.test(urlStr)) {
    urlStr = 'https://' + urlStr;
  }

  try {
    const url = new URL(urlStr);
    // Normalize hostname to www.mtgnexus.com to ensure cookie / dark mode consistency
    if (url.hostname === 'mtgnexus.com') {
      url.hostname = 'www.mtgnexus.com';
    }

    // Already an edit URL - ensure autoupdate=deck is present
    if (url.pathname.includes('posting.php') && url.searchParams.get('mode') === 'edit') {
      url.searchParams.set('autoupdate', 'deck');
      return url.toString();
    }

    // Check query params for post ID 'p'
    let postId = url.searchParams.get('p');

    // Check hash for post ID (e.g. #p12345 or #12345)
    if (!postId && url.hash) {
      const match = url.hash.match(/p?(\d+)/i);
      if (match) {
        postId = match[1];
      }
    }

    if (postId) {
      return `https://${url.hostname}/posting.php?mode=edit&p=${postId}&autoupdate=deck`;
    }

    // If thread URL with topic ID 't', append autoupdate=deck for userscript auto-redirect
    if (url.pathname.includes('viewtopic.php')) {
      url.searchParams.set('autoupdate', 'deck');
      return url.toString();
    }

    return url.toString();
  } catch {
    return urlStr;
  }
}

/**
 * Calls remote C# API POST /mtgtools/createdeckpicklist to obtain the physical card picklist.
 * Formats the deck with the Commander designated under Sideboard and non-split cards trimmed.
 * Throws if the API request fails (no local fallback).
 */
export async function createDeckPickListApi(deck: Deck): Promise<string> {
  if (!deck) return '';
  const cardLines = formatCardsForDeckListApi(deck);

  const safeName = (typeof deck.name === 'string' && deck.name ? deck.name : 'deck').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const buildBody = () => {
    const fd = new FormData();
    fd.append('file', new Blob([cardLines], { type: 'text/plain' }), `${safeName}.txt`);
    return fd;
  };

  let res = await apiFetch('/mtgtools/createdeckpicklist', {
    method: 'POST',
    body: buildBody(),
  });

  if (!res.ok && (res.status === 502 || res.status === 503 || res.status === 504)) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    res = await apiFetch('/mtgtools/createdeckpicklist', {
      method: 'POST',
      body: buildBody(),
    });
  }

  if (!res.ok) {
    const errorText = await res.text().catch(() => '');
    throw new Error(sanitizeHttpErrorMessage(res.status, errorText, res.statusText || 'Failed to generate picklist'));
  }

  const rawOutput = await res.text();
  return rawOutput.trim();
}

/**
 * Fetch all archived iterations for a deck in descending order of ArchivedAt
 * Supports standard route: GET /deckbuilder/decks/{id}/history
 * and alias route:          GET /deckbuilder/decks/history/{id}
 */
export async function fetchDeckHistory(
  deckId: string,
  useAliasRoute: boolean = false
): Promise<DeckHistoryItem[]> {
  return getRemoteDeckHistory(deckId, useAliasRoute);
}

/**
 * Fetch a specific history snapshot by deck ID and history ID
 * GET /deckbuilder/decks/{id}/history/{historyId}
 */
export async function fetchDeckHistorySnapshot(
  deckId: string,
  historyId: string
): Promise<DeckHistoryItem | null> {
  return getRemoteDeckHistorySnapshot(deckId, historyId);
}

/**
 * Compare two deck iterations via remote API /mtgtools/comparefiles
 */
export { 
  compareDeckIterationsWithApi, 
  formatDeckSummaryTextBlock, 
  compareDeckFilesApi, 
  formatCardsForApiComparison,
  compareDecks,
  CompareDecks
};

/**
 * Compares two deck iterations / snapshots and computes detailed card diffs
 * (added, removed, and quantity modified cards).
 */
export function compareDeckSnapshots(
  olderDeck: { cards?: DeckCard[] } | null | undefined,
  currentDeck: { cards?: DeckCard[] } | null | undefined
): DeckDiff {
  const olderCards = olderDeck?.cards || [];
  const currentCards = currentDeck?.cards || [];

  const olderMap = new Map<string, { qty: number; card: DeckCard }>();
  for (const c of olderCards) {
    if (!c) continue;
    const key = `${String(c.name || '').toLowerCase()}::${c.category || 'main'}`;
    const existing = olderMap.get(key);
    if (existing) {
      existing.qty += c.quantity;
    } else {
      olderMap.set(key, { qty: c.quantity, card: c });
    }
  }

  const currentMap = new Map<string, { qty: number; card: DeckCard }>();
  for (const c of currentCards) {
    if (!c) continue;
    const key = `${String(c.name || '').toLowerCase()}::${c.category || 'main'}`;
    const existing = currentMap.get(key);
    if (existing) {
      existing.qty += c.quantity;
    } else {
      currentMap.set(key, { qty: c.quantity, card: c });
    }
  }

  const added: DeckDiffItem[] = [];
  const removed: DeckDiffItem[] = [];
  const changed: DeckDiffItem[] = [];

  let totalAddedCount = 0;
  let totalRemovedCount = 0;

  // Check all cards in current deck vs older snapshot
  currentMap.forEach(({ qty: currQty, card }, key) => {
    const oldEntry = olderMap.get(key);
    if (!oldEntry) {
      added.push({
        cardName: card.name,
        category: card.category || 'main',
        oldQuantity: 0,
        newQuantity: currQty,
        delta: currQty,
        card,
      });
      totalAddedCount += currQty;
    } else if (oldEntry.qty !== currQty) {
      const delta = currQty - oldEntry.qty;
      changed.push({
        cardName: card.name,
        category: card.category || 'main',
        oldQuantity: oldEntry.qty,
        newQuantity: currQty,
        delta,
        card,
      });
      if (delta > 0) {
        totalAddedCount += delta;
      } else {
        totalRemovedCount += Math.abs(delta);
      }
    }
  });

  // Check cards that were removed entirely
  olderMap.forEach(({ qty: oldQty, card }, key) => {
    if (!currentMap.has(key)) {
      removed.push({
        cardName: card.name,
        category: card.category || 'main',
        oldQuantity: oldQty,
        newQuantity: 0,
        delta: -oldQty,
        card,
      });
      totalRemovedCount += oldQty;
    }
  });

  return {
    added,
    removed,
    changed,
    totalAddedCount,
    totalRemovedCount,
  };
}


// ==========================================
// Basic Land Balancing Helper
// ==========================================
export interface BasicLandBalanceResult {
  currentCounts: Record<string, number>;
  recommendedCounts: Record<string, number>;
  totalBasics: number;
}

export function calculateBasicLandBalance(deck: Deck, targetBasics?: number): BasicLandBalanceResult {
  const basicNames: Record<string, string> = {
    W: 'Plains',
    U: 'Island',
    B: 'Swamp',
    R: 'Mountain',
    G: 'Forest',
  };

  const currentCounts: Record<string, number> = {
    Plains: 0,
    Island: 0,
    Swamp: 0,
    Mountain: 0,
    Forest: 0,
  };

  let totalExistingBasics = 0;
  (deck?.cards || []).forEach((c) => {
    if (c && c.category === 'main') {
      const n = (typeof c.name === 'string' ? c.name : '').split(' // ')[0].trim();
      if (n in currentCounts) {
        currentCounts[n] += c.quantity || 1;
        totalExistingBasics += c.quantity || 1;
      }
    }
  });

  const totalBasics = targetBasics !== undefined ? targetBasics : totalExistingBasics;
  const recommendedCounts: Record<string, number> = {
    Plains: 0,
    Island: 0,
    Swamp: 0,
    Mountain: 0,
    Forest: 0,
  };

  if (totalBasics <= 0) {
    return { currentCounts, recommendedCounts, totalBasics };
  }

  // Calculate pips for colored spells
  const stats = calculateDeckStats(deck, 'main');
  const pips = stats.colorPips;
  const colors = ['W', 'U', 'B', 'R', 'G'] as const;

  // Check active colors from pips or commander color identity
  const cmdr = getDeckCommander(deck);
  const activeColors = colors.filter(
    (col) => (pips[col] > 0) || (cmdr?.colorIdentity?.includes(col))
  );

  const totalActivePips = activeColors.reduce((sum, col) => sum + (pips[col] || 0), 0);

  if (totalActivePips === 0) {
    const validColors = activeColors.length > 0 ? activeColors : colors;
    const baseShare = Math.floor(totalBasics / validColors.length);
    let rem = totalBasics % validColors.length;
    validColors.forEach((col) => {
      const landName = basicNames[col];
      recommendedCounts[landName] = baseShare + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
    });
    return { currentCounts, recommendedCounts, totalBasics };
  }

  let allocated = 0;
  const colorAllocations: { col: typeof colors[number]; exact: number; floor: number; remainder: number }[] = [];

  activeColors.forEach((col) => {
    const colPips = pips[col] || 0;
    const exact = (colPips / totalActivePips) * totalBasics;
    const floor = Math.max(colPips > 0 ? 1 : 0, Math.floor(exact));
    allocated += floor;
    colorAllocations.push({
      col,
      exact,
      floor,
      remainder: exact - floor,
    });
  });

  let remainingToDistribute = totalBasics - allocated;
  colorAllocations.sort((a, b) => b.remainder - a.remainder);

  colorAllocations.forEach((item) => {
    let finalCount = item.floor;
    if (remainingToDistribute > 0) {
      finalCount += 1;
      remainingToDistribute -= 1;
    } else if (remainingToDistribute < 0 && finalCount > 1) {
      finalCount -= 1;
      remainingToDistribute += 1;
    }
    recommendedCounts[basicNames[item.col]] = finalCount;
  });

  return { currentCounts, recommendedCounts, totalBasics };
}

// ==========================================
// Commander Salt Score & Power Level Bracket
// ==========================================
export interface SaltyCardInfo {
  name: string;
  weight: number;
  reason: string;
}

export interface DeckPowerAndSaltResult {
  saltScore: number;
  saltRating: 'Low' | 'Moderate' | 'High' | 'Very High' | 'Salty';
  powerBracket: {
    bracket: number; // 1 to 5 (Official Commander Brackets)
    name: string;
    description: string;
    badgeColor: string;
    reasons: string[];
    metrics: {
      gamechangerCount: number;
      mldCount: number;
      extraTurnCount: number;
      comboCount: number;
      tutorCount: number;
      fastManaCount: number;
      freeSpellsCount: number;
      avgCmc: number;
    };
  };
  saltyCards: SaltyCardInfo[];
}

const SALT_REGISTRY: Record<string, { weight: number; reason: string }> = {
  'Armageddon': { weight: 4.0, reason: 'Mass Land Destruction' },
  'Winter Orb': { weight: 4.0, reason: 'Stax / Mana Lock' },
  'Stasis': { weight: 4.0, reason: 'Total Untap Lock' },
  'Static Orb': { weight: 4.0, reason: 'Stax / Mana Denial' },
  "Thassa's Oracle": { weight: 4.0, reason: 'Compact 2-Card Win Condition' },
  'Tergrid, God of Fright': { weight: 3.8, reason: 'Oppressive Sac/Discard Theft' },
  'Vorinclex, Voice of Hunger': { weight: 3.8, reason: 'Mana Doubling + Opponent Mana Lock' },
  'Jin-Gitaxias, Core Augur': { weight: 3.8, reason: 'Discards All Opponents Hands' },
  'Opposition Agent': { weight: 3.7, reason: 'Search Hate & Card Theft' },
  'Drannith Magistrate': { weight: 3.5, reason: 'Locks Opponents from Casting Commanders' },
  'Blood Moon': { weight: 3.5, reason: 'Nonbasic Land Denial' },
  'Back to Basics': { weight: 3.5, reason: 'Nonbasic Land Denial' },
  'Cyclonic Rift': { weight: 3.2, reason: 'Asymmetrical Instant-Speed Board Wipe' },
  'Rhystic Study': { weight: 3.0, reason: 'High-Tax Continuous Card Advantage' },
  'Smothering Tithe': { weight: 3.0, reason: 'Explosive Treasure Tax Engine' },
  'Dockside Extortionist': { weight: 3.2, reason: 'Explosive Fast Mana' },
  'Mana Crypt': { weight: 3.2, reason: 'Free Fast Mana' },
  'Sol Ring': { weight: 1.5, reason: 'Format Staple Fast Mana' },
  'Mana Drain': { weight: 2.8, reason: 'Efficient Counterspell + Mana Ramp' },
  'Necropotence': { weight: 3.0, reason: 'Massive Card Draw Engine' },
  "Bolas's Citadel": { weight: 3.0, reason: 'Casts Deck from Library' },
  'Demonic Tutor': { weight: 2.5, reason: 'Unconditional Cheap Tutor' },
  'Vampiric Tutor': { weight: 2.5, reason: 'Instant-Speed Cheap Tutor' },
  'Fierce Guardianship': { weight: 2.8, reason: 'Free Counterspell' },
  'Deflecting Swat': { weight: 2.8, reason: 'Free Spell Redirect' },
  'Grand Arbiter Augustin IV': { weight: 3.2, reason: 'Oppressive Tax Commander' },
  'Toxrill, the Corrosive': { weight: 3.0, reason: 'Continuous Board Wipe on End Step' },
  'Urza, Lord High Artificer': { weight: 3.2, reason: 'Infinite Mana Engine + Stax Enabler' },
  'Esper Sentinel': { weight: 2.2, reason: 'Turn 1 Creature Tax Draw' },
  'The One Ring': { weight: 2.5, reason: 'Indestructible Protection + Exponential Draw' },
  'Orcish Bowmasters': { weight: 2.4, reason: 'Punishes All Opponent Card Draw' },
  'Mystic Remora': { weight: 2.0, reason: 'Aggressive Early Game Card Draw' },
  "Teferi's Protection": { weight: 2.0, reason: 'Total Immunity Phase-Out' },
  'Farewell': { weight: 2.2, reason: 'Exiles Everything' },
  'Craterhoof Behemoth': { weight: 2.0, reason: 'Instant Lethal Trample Wincon' },
  'Torment of Hailfire': { weight: 2.2, reason: 'Mass Life Loss / Board Wipe Finisher' },
};

// Mass Land Denial (MLD) — destroys, exiles, or locks out lands regularly -> Bracket 4+
const MASS_LAND_DENIAL_SET = new Set<string>([
  'armageddon',
  'ravages of war',
  'catastrophe',
  'jokulhaups',
  'obliterate',
  'decree of annihilation',
  'devastation',
  'sunder',
  'worldfire',
  'blood moon',
  'magus of the moon',
  'back to basics',
  'harbinger of the seas',
  'winter orb',
  'winter moon',
  'static orb',
  'stasis',
  'vorinclex, voice of hunger',
  'hokori, dust drinker',
  'ruination',
  'impending disaster',
  'boil',
  'boiling seas',
  'tsunami',
  'wake of destruction',
  'price of glory',
  'contamination',
  'acid rain',
  'flashfires',
  'global ruin',
  'tectonic break',
  'wildfire',
  'destructive force',
  'epicenter',
  'fall of the thran',
  'keldon firebombers',
  'myojin of infinite rage',
  'thoughts of ruin',
  'soulscour',
  'apocalypse',
  'bearer of the heavens',
  'worldslayer',
  'herald of leshrac',
  'boom // bust',
  'bust',
]);

// Extra Turn spells & repeatable extra-turn engines
const EXTRA_TURN_SET = new Set<string>([
  'time warp',
  'temporal manipulation',
  'capture of jingzhou',
  'time stretch',
  'expropriate',
  'nexus of fate',
  'temporal mastery',
  'walk the aeons',
  'beacon of tomorrows',
  'part the waterveil',
  'temporal trespass',
  "karn's temporal sundering",
  "alrund's epiphany",
  'time sieve',
  'medomai the ageless',
  'sage of hours',
  'notorious throng',
  'stitch in time',
  'final fortune',
  'last chance',
  "warrior's oath",
  'savor the moment',
  'second chance',
  'magosi, the waterveil',
  "ugin's nexus",
  "gonti's aether heart",
  'lighthouse chronologist',
  'timestream navigator',
  'temporal extortion',
  'plea for power',
  'rise of the eldrazi',
]);

const REPEATABLE_EXTRA_TURN_SET = new Set<string>([
  'time sieve',
  'nexus of fate',
  'sage of hours',
  'walk the aeons',
  'magosi, the waterveil',
  'expropriate',
  'time stretch',
  'beacon of tomorrows',
  'medomai the ageless',
  'timestream navigator',
]);

// High-power fast mana beyond baseline Sol Ring (which is included in standard precons)
const HIGH_POWER_FAST_MANA_SET = new Set<string>([
  'mana crypt',
  'mana vault',
  'mox diamond',
  'chrome mox',
  'mox opal',
  'mox amber',
  'lotus petal',
  'jeweled lotus',
  'grim monolith',
  'ancient tomb',
  'gemstone caverns',
  "lion's eye diamond",
  "gaea's cradle",
  "serra's sanctum",
  'city of traitors',
  'dark ritual',
  'cabal ritual',
  'rite of flame',
  'simian spirit guide',
  'elvish spirit guide',
  "jeska's will",
  'dockside extortionist',
  'ragavan, nimble pilferer',
  'carpet of flowers',
]);

// Free / 0-mana interaction spells
const FREE_INTERACTION_SET = new Set<string>([
  'fierce guardianship',
  'deflecting swat',
  'deadly rollick',
  'flawless maneuver',
  'force of will',
  'force of negation',
  'pact of negation',
  'mental misstep',
  'mindbreak trap',
  'force of vigor',
  'flare of denial',
  'flare of fortitude',
  'flare of duplication',
  'flare of cultivation',
  'flare of malice',
  'subtlety',
  'solitude',
  'endurance',
  'grief',
  'fury',
  'snuff out',
  'submerge',
  'misdirection',
  'commandeer',
  'disrupting shoal',
]);

// Efficient nonland tutors (excludes land ramp)
const NONLAND_TUTOR_SET = new Set<string>([
  'demonic tutor',
  'vampiric tutor',
  'imperial seal',
  'mystical tutor',
  'worldly tutor',
  'enlightened tutor',
  'gamble',
  'diabolic intent',
  'grim tutor',
  'cruel tutor',
  'scheming symmetry',
  'wishclaw talisman',
  'beseech the mirror',
  'finale of devastation',
  "green sun's zenith",
  'chord of calling',
  'eldritch evolution',
  'natural order',
  'survival of the fittest',
  'birthing pod',
  'defense of the heart',
  'tooth and nail',
  'intuition',
  'gifts ungiven',
  'merchant scroll',
  'personal tutor',
  'solve the equation',
  'spellseeker',
  'fabricate',
  'whir of invention',
  'tribute mage',
  'trinket mage',
  'trophy mage',
  'treasure mage',
  'oswald fiddlebender',
  'idyllic tutor',
  'academy rector',
  "steelshaper's gift",
  'open the armory',
  'stoneforge mystic',
  'recruiter of the guard',
  'imperial recruiter',
  'ranger-captain of eos',
  "eladamri's call",
  "summoner's pact",
  'demonic counsel',
  'dark petition',
  'razaketh, the foulblooded',
  'sidisi, undead vizier',
  'muddle the mixture',
  "lim-dul's vault",
  "praetor's grasp",
  'tainted pact',
  'demonic consultation',
  'neoform',
  'goblin recruiter',
  'goblin matron',
  'transmute artifact',
  'reshape',
  'inventors\' fair',
]);

interface KnownTwoCardCombo {
  label: string;
  tier: 'cedh' | 'early' | 'late';
  cardA: string;
  cardBOptions: string[];
}

const KNOWN_TWO_CARD_COMBOS: KnownTwoCardCombo[] = [
  { label: "Thassa's Oracle + Consultation/Pact", tier: 'cedh', cardA: "thassa's oracle", cardBOptions: ['demonic consultation', 'tainted pact'] },
  { label: 'Underworld Breach + LED/Brain Freeze', tier: 'cedh', cardA: 'underworld breach', cardBOptions: ["lion's eye diamond", 'brain freeze', 'grinding station'] },
  { label: 'Isochron Scepter + Dramatic Reversal', tier: 'early', cardA: 'isochron scepter', cardBOptions: ['dramatic reversal'] },
  { label: 'Heliod + Walking Ballista', tier: 'early', cardA: 'heliod, sun-crowned', cardBOptions: ['walking ballista'] },
  { label: 'Kiki-Jiki Infinite Creatures', tier: 'early', cardA: 'kiki-jiki, mirror breaker', cardBOptions: ['zealous conscripts', 'felidar guardian', 'pestermite', 'deceiver exarch', 'village bell-ringer', 'restoration angel', 'combat celebrant', 'hyrax tower scout'] },
  { label: 'Splinter Twin Infinite Creatures', tier: 'early', cardA: 'splinter twin', cardBOptions: ['pestermite', 'deceiver exarch', 'zealous conscripts', 'village bell-ringer'] },
  { label: 'Food Chain Infinite Mana', tier: 'cedh', cardA: 'food chain', cardBOptions: ['eternal scourge', 'misthollow griffin', 'squee, the immortal'] },
  { label: 'Worldgorger Dragon + Reanimate Loop', tier: 'early', cardA: 'worldgorger dragon', cardBOptions: ['animate dead', 'dance of the dead', 'necromancy'] },
  { label: 'Witherbloom Apprentice + Chain of Smog', tier: 'early', cardA: 'witherbloom apprentice', cardBOptions: ['chain of smog'] },
  { label: 'Devoted Druid Infinite Mana', tier: 'early', cardA: 'devoted druid', cardBOptions: ['vizier of remedies', 'swift reconfiguration', "machine god's effigy"] },
  { label: 'Basalt Monolith Infinite Mana', tier: 'early', cardA: 'basalt monolith', cardBOptions: ['kinnan, bonder prodigy', 'rings of brighthearth', 'zirda, the dawnwaker', 'forsaken monument'] },
  { label: 'Dualcaster Mage + Copy Loop', tier: 'early', cardA: 'dualcaster mage', cardBOptions: ['twinflame', 'heat shimmer', 'molten duplication', 'saw in half'] },
  { label: "Painter's Servant + Grindstone", tier: 'early', cardA: "painter's servant", cardBOptions: ['grindstone'] },
  { label: 'Auriok Salvagers + LED', tier: 'cedh', cardA: 'auriok salvagers', cardBOptions: ["lion's eye diamond"] },
  { label: 'Time Sieve Infinite Turns', tier: 'early', cardA: 'time sieve', cardBOptions: ['tivit, seller of secrets', 'thopter assembly'] },
  { label: 'Niv-Mizzet + Curiosity Loop', tier: 'late', cardA: 'niv-mizzet, parun', cardBOptions: ['curiosity', 'ophidian eye', 'tandem lookout'] },
  { label: 'Exquisite Blood + Drain Loop', tier: 'late', cardA: 'exquisite blood', cardBOptions: ['sanguine bond', 'vito, thorn of the dusk rose', 'marauding blight-priest', 'bloodthirsty conqueror'] },
  { label: 'Mikaeus + Ballista/Triskelion', tier: 'late', cardA: 'mikaeus, the unhallowed', cardBOptions: ['walking ballista', 'triskelion'] },
];

export function calculateCommanderSaltAndPower(deck: Deck): DeckPowerAndSaltResult {
  const cards = Array.isArray(deck?.cards) ? deck.cards : [];
  const saltyCards: SaltyCardInfo[] = [];
  let rawSaltSum = 0;

  // Detect verified Game Changers (main + commander)
  const detectedGamechangers = detectGamechangers(deck);
  const gamechangerCount = detectedGamechangers.length;

  // Track official Commander Bracket indicators across playable cards (main + commander)
  const cardNameSet = new Set<string>();
  const mldCards: string[] = [];
  const extraTurnCards: string[] = [];
  const repeatableExtraTurnCards: string[] = [];
  let fastManaCount = 0;
  let tutorCount = 0;
  let cheapTutorCount = 0;
  let freeSpellsCount = 0;
  let nonSolRingSaltCount = 0;
  let playableCount = 0;

  cards.forEach((c) => {
    if (!c) return;
    const cat = (typeof c.category === 'string' ? c.category : 'main').toLowerCase();
    if (cat !== 'main' && cat !== 'commander') return;

    const qty = c.quantity || 1;
    playableCount += qty;

    const cleanName = (typeof c.name === 'string' ? c.name : '').split(' // ')[0].trim();
    const lowerName = cleanName.toLowerCase();
    if (lowerName) cardNameSet.add(lowerName);

    const entry = SALT_REGISTRY[cleanName];
    if (entry) {
      saltyCards.push({
        name: cleanName,
        weight: entry.weight,
        reason: entry.reason,
      });
      rawSaltSum += entry.weight * qty;
      if (lowerName !== 'sol ring') {
        nonSolRingSaltCount += 1;
      }
    }

    const oracle = (c.oracle_text || (c as any).oracleText || '').toLowerCase();
    const isLand = isCardLand(c);
    const cmc = Number(c.cmc) || 0;

    // Mass Land Denial
    if (MASS_LAND_DENIAL_SET.has(lowerName)) {
      mldCards.push(cleanName);
    }

    // Extra Turn spells & repeatable extra turn engines
    const isExtraTurn =
      EXTRA_TURN_SET.has(lowerName) ||
      (/take an extra turn after this one/i.test(oracle) && !lowerName.includes('emrakul'));
    if (isExtraTurn) {
      extraTurnCards.push(cleanName);
      if (REPEATABLE_EXTRA_TURN_SET.has(lowerName)) {
        repeatableExtraTurnCards.push(cleanName);
      }
    }

    // High-power Fast Mana (excludes Sol Ring, which is baseline precon)
    if (HIGH_POWER_FAST_MANA_SET.has(lowerName)) {
      fastManaCount += qty;
    }

    // Nonland Tutors (excludes land ramp like Cultivate, Farseek, fetchlands, etc.)
    const isLandSearchOracle =
      oracle.includes('search your library') &&
      /(basic land|land card|plains|island|swamp|mountain|forest|gate card|desert card|cave card|locus)/i.test(oracle);
    const isNonlandTutor =
      NONLAND_TUTOR_SET.has(lowerName) ||
      (!isLand && oracle.includes('search your library') && !isLandSearchOracle);
    if (isNonlandTutor) {
      tutorCount += qty;
      if (cmc <= 3) {
        cheapTutorCount += qty;
      }
    }

    // Free Interaction
    if (FREE_INTERACTION_SET.has(lowerName)) {
      freeSpellsCount += qty;
    }
  });

  // Detect known 2-card infinite combos present in the deck
  const cedhCombos: string[] = [];
  const earlyCombos: string[] = [];
  const lateCombos: string[] = [];
  for (const combo of KNOWN_TWO_CARD_COMBOS) {
    if (cardNameSet.has(combo.cardA) && combo.cardBOptions.some((b) => cardNameSet.has(b))) {
      if (combo.tier === 'cedh') {
        cedhCombos.push(combo.label);
        earlyCombos.push(combo.label);
      } else if (combo.tier === 'early') {
        earlyCombos.push(combo.label);
      } else {
        lateCombos.push(combo.label);
      }
    }
  }
  const totalCombos = earlyCombos.length + lateCombos.length;

  saltyCards.sort((a, b) => b.weight - a.weight);

  // Normalize Salt Score (0 to 100 scale)
  const saltScore = Math.min(100, Math.round(rawSaltSum * 2.2));

  let saltRating: DeckPowerAndSaltResult['saltRating'] = 'Low';
  if (saltScore >= 60) saltRating = 'Salty';
  else if (saltScore >= 40) saltRating = 'Very High';
  else if (saltScore >= 25) saltRating = 'High';
  else if (saltScore >= 12) saltRating = 'Moderate';

  // Official Commander Brackets Estimation (1 to 5)
  const stats = calculateDeckStats(deck, 'main');
  const avgCmc =
    typeof stats.averageCmc === 'number'
      ? stats.averageCmc
      : parseFloat(String(stats.averageCmc) || '3.5');

  let bracket = 1;
  const reasons: string[] = [];

  // 1. Hard WotC Bracket Floors
  if (gamechangerCount >= 4) {
    bracket = Math.max(bracket, 4);
    reasons.push(`${gamechangerCount} Game Changers (4+ puts deck in Bracket 4+)`);
  } else if (gamechangerCount >= 1) {
    bracket = Math.max(bracket, 3);
    reasons.push(
      `${gamechangerCount} Game Changer${gamechangerCount === 1 ? '' : 's'} (1–3 puts deck in Bracket 3+)`
    );
  }

  if (mldCards.length > 0) {
    bracket = Math.max(bracket, 4);
    reasons.push(`Mass Land Denial (${mldCards.slice(0, 2).join(', ')})`);
  }

  if (extraTurnCards.length >= 3 || repeatableExtraTurnCards.length > 0) {
    bracket = Math.max(bracket, 4);
    const sample = (repeatableExtraTurnCards.length > 0 ? repeatableExtraTurnCards : extraTurnCards)
      .slice(0, 2)
      .join(', ');
    reasons.push(`Extra-turn chaining (${sample})`);
  } else if (extraTurnCards.length > 0) {
    bracket = Math.max(bracket, 3);
    reasons.push(`Extra-turn spell${extraTurnCards.length > 1 ? 's' : ''} (${extraTurnCards.slice(0, 2).join(', ')})`);
  }

  if (earlyCombos.length > 0) {
    bracket = Math.max(bracket, 4);
    reasons.push(`Early 2-card infinite combo (${earlyCombos[0]})`);
  } else if (lateCombos.length > 0) {
    bracket = Math.max(bracket, 3);
    reasons.push(`Late-game 2-card combo (${lateCombos[0]})`);
  }

  // 2. Optimization & Speed Thresholds (Tutors, Fast Mana, Free Interaction, Mana Curve)
  const isCedhBuild =
    (cedhCombos.length > 0 && fastManaCount >= 3 && (freeSpellsCount >= 2 || cheapTutorCount >= 3) && avgCmc <= 2.35) ||
    (gamechangerCount >= 9 && fastManaCount >= 3 && freeSpellsCount >= 2 && avgCmc <= 2.45) ||
    (gamechangerCount >= 12 && avgCmc <= 2.5);

  if (isCedhBuild) {
    bracket = 5;
    reasons.push(`cEDH optimization (avg MV ${avgCmc.toFixed(2)}, ${fastManaCount} fast mana, ${freeSpellsCount} free spells)`);
  } else if (
    (fastManaCount >= 4 && cheapTutorCount >= 3) ||
    (cheapTutorCount >= 5 && freeSpellsCount >= 2 && avgCmc <= 2.75) ||
    (gamechangerCount >= 3 && (fastManaCount >= 3 || freeSpellsCount >= 3 || cheapTutorCount >= 4))
  ) {
    if (bracket < 4) {
      reasons.push(`High optimization (${fastManaCount} fast mana, ${cheapTutorCount} cheap tutors, ${freeSpellsCount} free spells)`);
    }
    bracket = Math.max(bracket, 4);
  } else if (
    cheapTutorCount >= 3 ||
    (fastManaCount >= 2 && (cheapTutorCount >= 2 || freeSpellsCount >= 2)) ||
    freeSpellsCount >= 3 ||
    (avgCmc <= 2.75 && (fastManaCount >= 1 || cheapTutorCount >= 2 || freeSpellsCount >= 1))
  ) {
    if (bracket < 3) {
      reasons.push(
        `Upgraded efficiency (${cheapTutorCount} cheap tutors, ${fastManaCount} fast mana, ${freeSpellsCount} free spells)`
      );
    }
    bracket = Math.max(bracket, 3);
  } else if (
    bracket === 1 &&
    (cheapTutorCount >= 1 ||
      fastManaCount >= 1 ||
      freeSpellsCount >= 1 ||
      nonSolRingSaltCount >= 1 ||
      (playableCount >= 60 && avgCmc <= 3.55))
  ) {
    bracket = 2;
    reasons.push('0 Game Changers, focused curve & synergy (Precon / Core level)');
  }

  if (reasons.length === 0) {
    reasons.push('0 Game Changers, casual theme-first build without tutors or fast mana');
  }

  const BRACKET_META: Record<number, { name: string; description: string; badgeColor: string }> = {
    1: {
      name: 'Bracket 1: Exhibition',
      description: 'Ultra-casual, theme-first Commander with no Game Changers, no mass land denial, no extra turns, and minimal tutors.',
      badgeColor: 'bg-emerald-950/90 border-emerald-500/50 text-emerald-300',
    },
    2: {
      name: 'Bracket 2: Core',
      description: 'Average modern precon level — focused synergy with 0 Game Changers, no mass land denial, and no early 2-card combos.',
      badgeColor: 'bg-sky-950/90 border-sky-500/50 text-sky-300',
    },
    3: {
      name: 'Bracket 3: Upgraded',
      description: 'Tuned beyond a precon — includes 1–3 Game Changers, stronger interaction/tutors, or late-game combos without mass land denial.',
      badgeColor: 'bg-amber-950/90 border-amber-500/50 text-amber-300',
    },
    4: {
      name: 'Bracket 4: Optimized',
      description: 'High-power Commander — 4+ Game Changers, mass land denial, extra-turn chaining, early 2-card combos, or dense fast mana & tutors.',
      badgeColor: 'bg-orange-950/90 border-orange-500/60 text-orange-300',
    },
    5: {
      name: 'Bracket 5: cEDH',
      description: 'Tournament-grade competitive EDH built for maximum speed, compact win conditions, free interaction, and metagame efficiency.',
      badgeColor: 'bg-rose-950/90 border-rose-500/60 text-rose-300',
    },
  };

  const meta = BRACKET_META[bracket] || BRACKET_META[2];

  return {
    saltScore,
    saltRating,
    powerBracket: {
      bracket,
      name: meta.name,
      description: meta.description,
      badgeColor: meta.badgeColor,
      reasons,
      metrics: {
        gamechangerCount,
        mldCount: mldCards.length,
        extraTurnCount: extraTurnCards.length,
        comboCount: totalCombos,
        tutorCount,
        fastManaCount,
        freeSpellsCount,
        avgCmc,
      },
    },
    saltyCards,
  };
}

// ==========================================
// Deck Gamechangers Analysis (From API Data)
// ==========================================
export type GamechangerCategory =
  | 'disruption'
  | 'tutor'
  | 'fastmana'
  | 'advantage'
  | 'combo'
  | 'gamechanger'
  | (string & {});

export interface GamechangerCategoryMeta {
  key: string;
  label: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  impactReason: string;
}

export interface GamechangerCardInfo {
  card: DeckCard;
  category: GamechangerCategory;
  rawCategory: string | null;
  categoryLabel: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  icon: string;
  impactReason: string;
  tier: 'S';
}

export interface GamechangerDefinition {
  category: GamechangerCategory;
  categoryLabel: string;
  impactReason: string;
  icon: string;
  tier: 'S';
}

export function getGamechangerCategoryMeta(rawCategory?: string | null): GamechangerCategoryMeta | null {
  if (!rawCategory || typeof rawCategory !== 'string') return null;
  const trimmed = rawCategory.trim().toLowerCase();
  if (!trimmed || trimmed === 'gamechanger') return null;

  const compact = trimmed.replace(/[\s_-]+/g, '');
  if (compact === 'disruption') {
    return {
      key: 'disruption',
      label: 'Disruption',
      badgeBg: 'bg-sky-950/90',
      badgeBorder: 'border-sky-500/50',
      badgeText: 'text-sky-300',
      impactReason: 'High-impact interaction, protection, or board disruption',
    };
  }
  if (compact === 'tutor') {
    return {
      key: 'tutor',
      label: 'Tutor',
      badgeBg: 'bg-violet-950/90',
      badgeBorder: 'border-violet-500/50',
      badgeText: 'text-violet-300',
      impactReason: 'Efficient library search and consistency engine',
    };
  }
  if (compact === 'fastmana') {
    return {
      key: 'fastmana',
      label: 'Fast Mana',
      badgeBg: 'bg-orange-950/90',
      badgeBorder: 'border-orange-500/50',
      badgeText: 'text-orange-300',
      impactReason: 'Explosive mana acceleration ahead of curve',
    };
  }
  if (compact === 'advantage') {
    return {
      key: 'advantage',
      label: 'Advantage',
      badgeBg: 'bg-emerald-950/90',
      badgeBorder: 'border-emerald-500/50',
      badgeText: 'text-emerald-300',
      impactReason: 'High-ceiling card draw or resource advantage engine',
    };
  }
  if (compact === 'combo') {
    return {
      key: 'combo',
      label: 'Combo',
      badgeBg: 'bg-fuchsia-950/90',
      badgeBorder: 'border-fuchsia-500/50',
      badgeText: 'text-fuchsia-300',
      impactReason: 'Game-ending combo piece or win-condition enabler',
    };
  }

  // Forward-compatible formatting for any new category returned by the API
  const formattedLabel = trimmed
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

  return {
    key: trimmed,
    label: formattedLabel,
    badgeBg: 'bg-indigo-950/90',
    badgeBorder: 'border-indigo-500/50',
    badgeText: 'text-indigo-300',
    impactReason: `Designated ${formattedLabel} Gamechanger`,
  };
}

/**
 * Returns the API-provided gamechanger category for a card (from card fields or GamechangerService API cache).
 */
export function getCardGamechangerCategory(card: any): string | null {
  if (!card) return null;
  const direct = GamechangerService.extractGamechangerCategory(card);
  if (direct) return direct;
  return GamechangerService.getKnownCategory(card);
}

/**
 * Standard presentation for a Gamechanger card using its API category if available.
 */
export function getScryfallGamechangerDetails(card?: DeckCard): GamechangerDefinition {
  const rawCategory = getCardGamechangerCategory(card);
  const meta = getGamechangerCategoryMeta(rawCategory);
  return {
    category: (meta?.key || 'gamechanger') as GamechangerCategory,
    categoryLabel: meta?.label || 'Gamechanger',
    impactReason: meta?.impactReason || 'High-impact format staple designated Gamechanger',
    icon: '⚡',
    tier: 'S',
  };
}

/**
 * Evaluates whether a card is a Gamechanger strictly from API data / GamechangerService cache.
 */
export function isCardGamechanger(card: any): boolean {
  if (!card) return false;
  const verified = GamechangerService.getVerifiedStatus(card);
  if (verified !== undefined) {
    return verified.isGamechanger;
  }
  return Boolean(
    GamechangerService.extractIsGamechanger(card) ||
    GamechangerService.isKnownGamechanger(card)
  );
}

/**
 * Detects gamechangers in a deck evaluated strictly from API data.
 */
export function detectGamechangers(deck: Deck): GamechangerCardInfo[] {
  if (!deck || !Array.isArray(deck.cards)) return [];

  const results: GamechangerCardInfo[] = [];
  const seenCardNames = new Set<string>();

  deck.cards.forEach((card) => {
    if (!card) return;
    const cat = (typeof card.category === 'string' ? card.category : 'main').toLowerCase();
    if (cat === 'sideboard' || cat === 'maybeboard') return;

    const cleanName = (typeof card.name === 'string' ? card.name : '').split(' // ')[0].replace(/\s*[(\[].*?[)\]]/g, '').trim();
    if (!cleanName) return;
    const lowerName = cleanName.toLowerCase();
    if (seenCardNames.has(lowerName)) return;

    if (isCardGamechanger(card)) {
      seenCardNames.add(lowerName);
      const rawCategory = getCardGamechangerCategory(card);
      const meta = getGamechangerCategoryMeta(rawCategory);
      results.push({
        card,
        category: (meta?.key || 'gamechanger') as GamechangerCategory,
        rawCategory,
        categoryLabel: meta?.label || 'Gamechanger',
        badgeBg: meta?.badgeBg || 'bg-amber-950/80',
        badgeBorder: meta?.badgeBorder || 'border-amber-500/50',
        badgeText: meta?.badgeText || 'text-amber-300',
        icon: '⚡',
        impactReason: meta?.impactReason || 'High-impact format staple designated Gamechanger',
        tier: 'S',
      });
    }
  });

  return results.sort((a, b) => {
    const priceA = (a.card.isFoil && a.card.priceUsdFoil) ? a.card.priceUsdFoil : (a.card.priceUsd || 0);
    const priceB = (b.card.isFoil && b.card.priceUsdFoil) ? b.card.priceUsdFoil : (b.card.priceUsd || 0);
    if (priceB !== priceA) return priceB - priceA;
    return (typeof a.card.name === 'string' ? a.card.name : '').localeCompare(typeof b.card.name === 'string' ? b.card.name : '');
  });
}

/**
 * Mimics Scryfall text search matching:
 * 1. Exact match (!"Card Name" or !Card Name): Matches exact card name (case-insensitive)
 * 2. Exact phrase match ("words in order"): Matches exact phrase in name, type, or rules text
 * 3. Tokenized words search (e.g. "niv parun" or "parun niv"): Matches when all words exist on the card in any order
 */
export function matchesScryfallTextSearch(
  card: { name?: string; type_line?: string; oracle_text?: string },
  query: string
): boolean {
  if (!query || typeof query !== 'string' || !query.trim()) return true;
  if (!card) return false;

  const rawQuery = query.trim();
  const cardName = (typeof card.name === 'string' ? card.name : '').toLowerCase();
  const rawType = card.type_line || (card as any).typeLine || '';
  const typeLine = (typeof rawType === 'string' ? rawType : '').toLowerCase();
  const rawOracle = card.oracle_text || (card as any).oracleText || '';
  const oracleText = (typeof rawOracle === 'string' ? rawOracle : '').toLowerCase();
  const fullText = `${cardName} ${typeLine} ${oracleText}`;

  // 1. Exact Name Match Syntax: !"Card Name" or !Card Name
  if (rawQuery.startsWith('!')) {
    const target = rawQuery.slice(1).replace(/^["']|["']$/g, '').trim().toLowerCase();
    if (!target) return true;
    if (cardName === target) return true;
    // Handle double-faced cards (e.g., "Niv-Mizzet // ..." or "Valki, God of Lies // Tibalt...")
    if (cardName.includes('//')) {
      const faces = cardName.split('//').map((f) => f.trim());
      if (faces.some((f) => f === target)) return true;
    }
    return false;
  }

  // 2. Exact Phrase Match: "some phrase"
  if (/^["'].+["']$/.test(rawQuery)) {
    const phrase = rawQuery.replace(/^["']|["']$/g, '').trim().toLowerCase();
    if (!phrase) return true;
    return fullText.includes(phrase);
  }

  // 3. Multi-word search in any order (mimics Scryfall default terms search)
  // Split query into individual word tokens
  const words = rawQuery.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;

  // Check if all words appear in the card
  return words.every((word) => {
    // If the word is enclosed in quotes, strip them
    const cleanWord = word.replace(/^["']|["']$/g, '').trim();
    if (!cleanWord) return true;
    return fullText.includes(cleanWord);
  });
}

/**
 * Checks whether a card version has a foil finish available.
 * Traditional foil, etched foil (e.g. Commander Legends / Modern Horizons), and boosterfun etched finishes count as foil.
 */
export function cardCanBeFoil(
  card: {
    foil?: boolean;
    nonfoil?: boolean;
    finishes?: string[];
    frame_effects?: string[];
    promo_types?: string[];
    prices?: { usd_foil?: string | null; usd_etched?: string | null };
    priceUsdFoil?: number;
    isFoil?: boolean;
    scryfallId?: string;
    id?: string;
    name?: string;
  } | null | undefined
): boolean {
  if (!card) return false;

  // 1. Explicit foil flag
  if (card.foil === true) return true;

  // 2. Scryfall finishes array containing 'foil' or 'etched'
  if (Array.isArray(card.finishes)) {
    if (card.finishes.includes('foil') || card.finishes.includes('etched')) {
      return true;
    }
  }

  // 3. Frame effects or promo types containing 'etched'
  if (Array.isArray(card.frame_effects) && card.frame_effects.includes('etched')) {
    return true;
  }
  if (Array.isArray(card.promo_types) && card.promo_types.includes('etched')) {
    return true;
  }

  // 4. Prices object has usd_foil or usd_etched market price
  if (card.prices?.usd_foil || card.prices?.usd_etched) {
    return true;
  }
  if (typeof card.priceUsdFoil === 'number' && card.priceUsdFoil > 0) {
    return true;
  }

  // 5. If card explicitly has finishes array and it does not contain foil or etched
  if (Array.isArray(card.finishes) && card.finishes.length > 0) {
    return false;
  }

  // 6. Explicit nonfoil=true and foil=false with no foil prices
  if (card.nonfoil === true && card.foil === false) {
    return false;
  }

  // 7. Check cache lookup fallback if available and card is missing finish details
  if (cardCacheLookup) {
    const cardId = (card as any).scryfallId || (card as any).id;
    const cardName = card.name;
    const cached = (cardId ? cardCacheLookup(cardId) : null) || (cardName ? cardCacheLookup(cardName) : null);
    if (cached && cached !== card) {
      if (cached.foil === true) return true;
      if (Array.isArray(cached.finishes)) {
        return cached.finishes.includes('foil') || cached.finishes.includes('etched');
      }
      if (Array.isArray(cached.frame_effects) && cached.frame_effects.includes('etched')) return true;
      if (Array.isArray(cached.promo_types) && cached.promo_types.includes('etched')) return true;
      if (cached.prices?.usd_foil || cached.prices?.usd_etched) return true;
      if (cached.nonfoil === true && cached.foil === false) return false;
    }
  }

  // 8. If card already has isFoil flag
  if (card.isFoil) return true;

  return false;
}

/**
 * Checks whether a card version has a nonfoil/regular finish available.
 * Cards that are strictly foil-only or etched-only return false.
 */
export function cardCanBeNonfoil(
  card: {
    nonfoil?: boolean;
    foil?: boolean;
    finishes?: string[];
    prices?: { usd?: string | null };
    scryfallId?: string;
    id?: string;
    name?: string;
  } | null | undefined
): boolean {
  if (!card) return true;

  // 1. Explicit nonfoil=false from Scryfall
  if (card.nonfoil === false) return false;

  // 2. Finishes array provided: must contain 'nonfoil'
  if (Array.isArray(card.finishes) && card.finishes.length > 0) {
    return card.finishes.includes('nonfoil');
  }

  // 3. If prices has nonfoil usd
  if (card.prices?.usd) return true;

  // 4. Check cache lookup fallback if available
  if (cardCacheLookup) {
    const cardId = (card as any).scryfallId || (card as any).id;
    const cardName = card.name;
    const cached = (cardId ? cardCacheLookup(cardId) : null) || (cardName ? cardCacheLookup(cardName) : null);
    if (cached && cached !== card) {
      if (cached.nonfoil === false) return false;
      if (Array.isArray(cached.finishes) && cached.finishes.length > 0) {
        return cached.finishes.includes('nonfoil');
      }
    }
  }

  // Default to true
  return true;
}
