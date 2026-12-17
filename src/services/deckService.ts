/**
 * Consolidated MTG Deck, Collection & Remote API Service
 * Handles direct communication with remote C# Web API (api.frostpointlabs.com)
 * and manages reactive in-memory state for decks and binders.
 */

import { Deck, CollectionCard, DeckCard, Binder, DeckHistoryItem, DeckComparisonSummaryResult, MTGFormat } from '../types/mtg';
import {
  fetchBatchCardPrices,
  fetchBatchCardsCollection,
  getKnownMedianPrice,
  getCardById,
  getCardFromLocalCache,
  getCachedFullTypeLine,
  cardByIdCache,
  resolvePaperPrintingForDigitalCard,
  isConfirmedDigitalOnlyCard,
  getCachedPaperPrintingForDigitalCard,
} from './api';
import { isDigitalOnlyCard } from '../utils/cardUtils';
import { AuthService } from './authService';
import { GamechangerService } from './gamechangerService';
import {
  createDeckListApi,
  createDeckPickListApi,
  getDeckColorStyle,
  generateDeckPickListLocal,
  getDeckColorName,
  MTG_COLOR_NAMES,
  isCardGamechanger,
  getCardGamechangerCategory,
  getCardEffectiveColors,
  isBasicLandName,
  isCardLand,
  sortWUBRG,
  isBareStrippedCardType,
} from '../utils/deckUtils';
import { getTcgplayerMarketPrice } from '../utils/priceUtils';
import { KNOWN_CONSPIRACY_NAMES, isConspiracyCardName, KNOWN_CARD_TYPES, getKnownCardType, getCanonicalCardName, normalizeCardQuotes, stripCardQuotes } from '../utils/cardNameUtils';
import { isInvalidCardType } from '../utils/deckUtils';

// ============================================================================
// Types & Interfaces
// ============================================================================

export type Unsubscribe = () => void;
export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

export interface TursoStatusResponse {
  nexusTools?: {
    databaseUrl?: string;
    configured?: boolean;
    source?: string;
    token?: string;
    connected?: boolean;
  };
  deckBuilder?: {
    databaseUrl?: string;
    configured?: boolean;
    source?: string;
    token?: string;
    connected?: boolean;
  };
}

export interface ApiHealthResponse {
  service: string;
  description: string;
  status: string;
  endpoints: string[];
}


// ============================================================================
// Constants & Centralized API Configuration (Imported from config/apiConfig)
// ============================================================================

import {
  getApiBaseUrl,
  setApiBaseUrl,
  resetApiBaseUrl,
  getVaultId,
  setVaultId,
  resetVaultId,
  getAuthHeaders,
  buildApiUrl,
  apiFetch,
  DEFAULT_LOCAL_API_URL,
  DEFAULT_PROD_API_URL,
  STORAGE_API_BASE_KEY,
  STORAGE_VAULT_KEY,
  isLocalEnvironment,
} from '../config/apiConfig';

export {
  getApiBaseUrl,
  setApiBaseUrl,
  resetApiBaseUrl,
  getVaultId,
  setVaultId,
  resetVaultId,
  getAuthHeaders,
  buildApiUrl,
  apiFetch,
  DEFAULT_LOCAL_API_URL,
  DEFAULT_PROD_API_URL,
  STORAGE_API_BASE_KEY,
  STORAGE_VAULT_KEY,
};

export const DEFAULT_API_BASE_URL = DEFAULT_LOCAL_API_URL;

export const DEFAULT_BINDER: Binder = {
  id: 'binder-main',
  name: 'Main Binder',
  description: 'Primary trade and collection binder',
  cards: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

// ============================================================================
// Direct Remote API Endpoints (Using centralized apiFetch & buildApiUrl)
// ============================================================================

/**
 * Check backend service health and available endpoints
 */
export async function getApiHealth(): Promise<ApiHealthResponse | null> {
  try {
    const res = await apiFetch('/');
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.warn('[DeckService] Health check error:', err);
    return null;
  }
}

/**
 * Check Turso database connection status on backend
 */
export async function getTursoStatus(): Promise<TursoStatusResponse | null> {
  try {
    const res = await apiFetch('/mtgtools/turso/status');
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.warn('[DeckService] Error fetching Turso status:', err);
    return null;
  }
}

/**
 * Normalizes a raw card object into a standardized DeckCard.
 * Ensures both camelCase (C# API) and snake_case properties are populated.
 */
export function normalizeCard(card: any): DeckCard {
  if (!card || typeof card !== 'object') return card;
  const rawId = card.scryfallId || card.ScryfallId || card.id;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validUuid = (rawId && uuidRegex.test(rawId)) ? rawId.toLowerCase() : undefined;
  const cachedByIdRaw = validUuid ? cardByIdCache.get(validUuid) : null;
  const cachedById = cachedByIdRaw && !isDigitalOnlyCard(cachedByIdRaw) ? cachedByIdRaw : null;
  const cachedByName = getCardFromLocalCache(card.name);

  // If this card is from a digital-only set (e.g. om1 Through the Omenpaths) and we already have
  // a verified physical paper printing cached in memory, prefer the paper printing immediately.
  const cardIsDigital = isDigitalOnlyCard(card) || Boolean(cachedByIdRaw && isDigitalOnlyCard(cachedByIdRaw));
  const cachedPaperUpgrade = cardIsDigital ? getCachedPaperPrintingForDigitalCard(card) : null;

  const cached = cachedPaperUpgrade || cachedById || cachedByName;
  const effectiveName = cachedPaperUpgrade?.name || (typeof card.name === 'string' ? card.name : (typeof card.Name === 'string' ? card.Name : String(card.name ?? card.Name ?? '')));
  const isBasic = isBasicLandName(effectiveName);
  const rawTypeCandidate = card.type_line || card.typeLine || card.TypeLine || '';
  const rawType = typeof rawTypeCandidate === 'string' ? rawTypeCandidate : '';
  const isConspiracy = isConspiracyCardName(effectiveName);
  const knownType = getKnownCardType(effectiveName);

  const cachedFullType = getCachedFullTypeLine(effectiveName, cachedPaperUpgrade?.id || validUuid);
  const isRawBare = isBareStrippedCardType(rawType, effectiveName);
  const rawTypeMissingLegendary = Boolean(
    (typeof knownType === 'string' && knownType.toLowerCase().includes('legendary') && !rawType.toLowerCase().includes('legendary')) ||
    (typeof cachedFullType === 'string' && cachedFullType.toLowerCase().includes('legendary') && !rawType.toLowerCase().includes('legendary'))
  );
  let typeLine = (!isInvalidCardType(rawType) && !isRawBare && !rawTypeMissingLegendary)
    ? rawType
    : (cachedFullType && !isInvalidCardType(cachedFullType)
      ? cachedFullType
      : (!isInvalidCardType(cached?.type_line)
        ? cached.type_line
        : (!isInvalidCardType(cached?.card_faces?.[0]?.type_line)
          ? cached.card_faces[0].type_line
          : (knownType || rawType || (isBasic ? 'Basic Land' : '')))));
  if (isConspiracy) {
    typeLine = 'Conspiracy';
  }
  const manaCost = card.mana_cost || card.manaCost || card.ManaCost || cached?.mana_cost || cached?.card_faces?.[0]?.mana_cost || '';
  const setName = cachedPaperUpgrade
    ? (cachedPaperUpgrade.set_name || '')
    : (card.set_name || card.setName || card.SetName || (cachedById ? cachedById.set_name : '') || '');
  const collectorNumber = cachedPaperUpgrade
    ? (cachedPaperUpgrade.collector_number || '')
    : (card.collector_number || card.collectorNumber || card.CollectorNumber || (cachedById ? cachedById.collector_number : '') || '');
  const oracleText = card.oracle_text ?? card.OracleText ?? card.oracleText ?? cached?.oracle_text ?? cached?.card_faces?.[0]?.oracle_text;
  const rawColorIdentity = card.color_identity || card.colorIdentity || card.ColorIdentity || cached?.color_identity || [];
  const rawColors = card.colors || card.Colors || cached?.colors || cached?.card_faces?.[0]?.colors || [];
  const colors = getCardEffectiveColors(effectiveName ? { ...card, name: effectiveName, layout: card.layout || cached?.layout, type_line: typeLine, mana_cost: manaCost, oracle_text: oracleText, colors: rawColors, color_identity: rawColorIdentity } : card);
  const colorIdentity = (Array.isArray(rawColorIdentity) && rawColorIdentity.length > 0) ? rawColorIdentity : (cached?.color_identity?.length ? cached.color_identity : colors);
  const quantity = typeof card.quantity === 'number' ? card.quantity : (typeof card.Quantity === 'number' ? card.Quantity : 1);
  const category = (typeof card.category === 'string' ? card.category : (typeof card.Category === 'string' ? card.Category : 'main')).toLowerCase();
  const imageUrl = cachedPaperUpgrade
    ? (cachedPaperUpgrade.image_uris?.normal || cachedPaperUpgrade.card_faces?.[0]?.image_uris?.normal || card.imageUrl || card.ImageUrl)
    : (card.imageUrl || card.ImageUrl || cached?.image_uris?.normal || cached?.card_faces?.[0]?.image_uris?.normal);

  const verifiedGc = GamechangerService.getVerifiedStatus(card) ?? GamechangerService.getVerifiedStatus(cached);
  const isGc = verifiedGc !== undefined ? verifiedGc.isGamechanger : (isCardGamechanger(card) || isCardGamechanger(cached));
  const gcCategory = verifiedGc?.category ?? getCardGamechangerCategory(card) ?? getCardGamechangerCategory(cached) ?? null;

  const rawSetCandidate = cachedPaperUpgrade
    ? (cachedPaperUpgrade.set || '')
    : (card.set || card.Set || (cachedById ? cachedById.set : '') || '');
  const safeSet = (typeof rawSetCandidate === 'string' ? rawSetCandidate : String(rawSetCandidate || '')).toLowerCase();

  return {
    ...card,
    id: card.id || card.Id || card.cardId || card.CardId || `c-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    scryfallId: cachedPaperUpgrade?.id || card.scryfallId || card.ScryfallId || (cachedById ? cachedById.id : '') || '',
    name: effectiveName,
    printed_name: cachedPaperUpgrade ? (cachedPaperUpgrade.printed_name || undefined) : (card.printed_name || card.printedName || card.PrintedName || undefined),
    printedName: cachedPaperUpgrade ? (cachedPaperUpgrade.printed_name || undefined) : (card.printedName || card.printed_name || card.PrintedName || undefined),
    flavor_name: cachedPaperUpgrade ? (cachedPaperUpgrade.flavor_name || undefined) : (card.flavor_name || card.flavorName || card.FlavorName || undefined),
    flavorName: cachedPaperUpgrade ? (cachedPaperUpgrade.flavor_name || undefined) : (card.flavorName || card.flavor_name || card.FlavorName || undefined),
    set: safeSet,
    set_name: setName,
    setName,
    collector_number: collectorNumber,
    collectorNumber,
    category: category as any,
    quantity,
    isFoil: card.isFoil ?? card.IsFoil,
    mana_cost: manaCost,
    manaCost,
    cmc: card.cmc ?? card.Cmc ?? cached?.cmc ?? 0,
    type_line: typeLine,
    typeLine,
    oracle_text: oracleText,
    keywords: card.keywords ?? card.Keywords ?? cached?.keywords,
    colors,
    color_identity: colorIdentity,
    colorIdentity,
    rarity: cachedPaperUpgrade?.rarity || card.rarity || card.Rarity || cached?.rarity || 'common',
    imageUrl,
    backImageUrl: cachedPaperUpgrade
      ? (cachedPaperUpgrade.card_faces?.[1]?.image_uris?.normal || undefined)
      : (card.backImageUrl || card.BackImageUrl),
    priceUsd: cachedPaperUpgrade?.prices?.usd ? parseFloat(cachedPaperUpgrade.prices.usd) : (card.priceUsd ?? card.PriceUsd),
    priceUsdFoil: cachedPaperUpgrade?.prices?.usd_foil ? parseFloat(cachedPaperUpgrade.prices.usd_foil) : (card.priceUsdFoil ?? card.PriceUsdFoil),
    legalities: cachedPaperUpgrade?.legalities || card.legalities || card.Legalities || card.legalities_json || cached?.legalities || {},
    isGamechanger: isGc,
    game_changer: isGc,
    is_game_changer: isGc,
    isGameChanger: isGc,
    IsGameChanger: isGc,
    game_changer_category: gcCategory,
    gameChangerCategory: gcCategory,
    ...(cachedPaperUpgrade ? { digital: false, games: cachedPaperUpgrade.games } : {}),
  };
}

const ARCHIVED_DECK_TAG = '__archived__';
const ARCHIVED_DECKS_STORAGE_KEY = 'mtg_archived_decks';

function readArchivedDecksMap(): Record<string, { isArchived: boolean; archivedAt?: number }> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(ARCHIVED_DECKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeArchivedDeckFlag(deckId: string, isArchived: boolean, archivedAt?: number): void {
  if (!deckId || typeof window === 'undefined') return;
  try {
    const map = readArchivedDecksMap();
    if (isArchived) {
      map[deckId] = { isArchived: true, archivedAt: archivedAt || Date.now() };
    } else {
      delete map[deckId];
    }
    localStorage.setItem(ARCHIVED_DECKS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

/**
 * Normalizes a raw Deck object from remote C# API or local state.
 */
export function normalizeDeck(deck: any): Deck {
  if (!deck || typeof deck !== 'object') return deck;
  const rawCards = deck.cards || deck.Cards || [];
  const cards = Array.isArray(rawCards)
    ? rawCards.filter((c: any) => c && typeof c === 'object').map(normalizeCard)
    : [];

  const deckId = deck.id || deck.Id || deck.deckId || deck.DeckId || '';

  let mtgNexusEditThreadUrl =
    deck.mtgNexusEditThreadUrl ??
    deck.mtgNexusEditThreadURL ??
    deck.MtgNexusEditThreadUrl ??
    deck.MtgNexusEditThreadURL ??
    deck.mtgThreadUrl ??
    deck.MtgThreadUrl;

  if (!mtgNexusEditThreadUrl && deckId && typeof window !== 'undefined') {
    try {
      const cached = localStorage.getItem('mtgnexus_url_' + deckId);
      if (cached) mtgNexusEditThreadUrl = cached;
    } catch {}
  }

  if (deckId && mtgNexusEditThreadUrl && typeof window !== 'undefined') {
    try {
      localStorage.setItem('mtgnexus_url_' + deckId, mtgNexusEditThreadUrl);
    } catch {}
  }

  const rawTags: string[] = Array.isArray(deck.tags ?? deck.Tags) ? (deck.tags ?? deck.Tags) : [];
  const hasArchivedTag = rawTags.includes(ARCHIVED_DECK_TAG);
  const cleanTags = rawTags.filter((t) => t !== ARCHIVED_DECK_TAG);

  const explicitArchived =
    typeof deck.isArchived === 'boolean'
      ? deck.isArchived
      : typeof deck.IsArchived === 'boolean'
        ? deck.IsArchived
        : typeof deck.archived === 'boolean'
          ? deck.archived
          : undefined;

  const localArchivedEntry = deckId ? readArchivedDecksMap()[deckId] : undefined;
  const isArchived =
    explicitArchived !== undefined
      ? explicitArchived
      : hasArchivedTag
        ? true
        : Boolean(localArchivedEntry?.isArchived);

  const rawArchivedAt = deck.archivedAt ?? deck.ArchivedAt;
  const archivedAt = isArchived
    ? (rawArchivedAt ? parseTimestamp(rawArchivedAt) : localArchivedEntry?.archivedAt)
    : undefined;

  if (deckId && (explicitArchived !== undefined || hasArchivedTag)) {
    writeArchivedDeckFlag(deckId, isArchived, archivedAt);
  }

  return {
    ...deck,
    id: deckId,
    name: (typeof deck.name === 'string' && deck.name) ? deck.name : ((typeof deck.Name === 'string' && deck.Name) ? deck.Name : 'Untitled Deck'),
    description: deck.description ?? deck.Description,
    format: (typeof deck.format === 'string' ? deck.format : (typeof deck.Format === 'string' ? deck.Format : 'commander')).toLowerCase() as any,
    commanderId: deck.commanderId ?? deck.CommanderId,
    commanderName: deck.commanderName ?? deck.CommanderName,
    commanderArtUrl: deck.commanderArtUrl ?? deck.CommanderArtUrl,
    commanderColorIdentity: deck.commanderColorIdentity ?? deck.CommanderColorIdentity ?? [],
    coverCardUrl: deck.coverCardUrl ?? deck.CoverCardUrl,
    mtgNexusEditThreadUrl: typeof mtgNexusEditThreadUrl === 'string' ? mtgNexusEditThreadUrl.trim() : undefined,
    mtgNexusEditThreadURL: typeof mtgNexusEditThreadUrl === 'string' ? mtgNexusEditThreadUrl.trim() : undefined,
    tags: cleanTags,
    isArchived,
    archivedAt,
    createdAt: parseTimestamp(deck.createdAt ?? deck.CreatedAt),
    updatedAt: parseTimestamp(deck.updatedAt ?? deck.UpdatedAt),
    cards,
  };
}

export const isInvalidType = (t?: string): boolean => !t || typeof t !== 'string' || t.trim().toLowerCase() === 'no card type found';

/**
 * Normalizes a collection / binder card from remote C# API or local state.
 */
export function normalizeBinderCard(card: any): CollectionCard {
  if (!card || typeof card !== 'object') return card;
  const rawId = card.scryfallId || card.ScryfallId || card.id;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const validUuid = (rawId && uuidRegex.test(rawId)) ? rawId.toLowerCase() : undefined;
  const cachedById = validUuid ? cardByIdCache.get(validUuid) : null;
  const cachedByName = getCardFromLocalCache(card.name);
  const cached = cachedById || cachedByName;
  const isBasic = isBasicLandName(card.name);
  const isConspiracy = isConspiracyCardName(card.name);
  const knownType = getKnownCardType(card.name);

  // Preserve card's specific version / edition strictly - NEVER overwrite set/collectorNumber from generic name cache!
  const rawBinderSet = card.set || card.Set || (cachedById ? cachedById.set : '') || '';
  const set = (typeof rawBinderSet === 'string' ? rawBinderSet : String(rawBinderSet || '')).toLowerCase();
  const setName = card.setName || card.set_name || card.SetName || (cachedById ? cachedById.set_name : '') || '';
  const collectorNumber = card.collectorNumber || card.collector_number || card.CollectorNumber || (cachedById ? cachedById.collector_number : '') || '';
  const scryfallId = card.scryfallId || card.ScryfallId || (cachedById ? cachedById.id : '') || '';

  const rawTypeCandidate = card.type_line || card.typeLine || card.TypeLine || '';
  const rawType = typeof rawTypeCandidate === 'string' ? rawTypeCandidate : '';
  const cachedFullType = getCachedFullTypeLine(card.name, validUuid);
  const isRawBare = isBareStrippedCardType(rawType, card.name);
  const rawTypeMissingLegendary = Boolean(
    (typeof knownType === 'string' && knownType.toLowerCase().includes('legendary') && !rawType.toLowerCase().includes('legendary')) ||
    (typeof cachedFullType === 'string' && cachedFullType.toLowerCase().includes('legendary') && !rawType.toLowerCase().includes('legendary'))
  );
  let typeLine = (!isInvalidCardType(rawType) && !isRawBare && !rawTypeMissingLegendary)
    ? rawType
    : (cachedFullType && !isInvalidCardType(cachedFullType)
      ? cachedFullType
      : (!isInvalidCardType(cached?.type_line)
        ? cached?.type_line
        : (!isInvalidCardType(cached?.card_faces?.[0]?.type_line)
          ? cached?.card_faces?.[0]?.type_line
          : (knownType || rawType || (isBasic ? 'Basic Land' : '')))));
  if (isConspiracy) {
    typeLine = 'Conspiracy';
  }
  const manaCost = card.mana_cost || card.manaCost || card.ManaCost || cached?.mana_cost || cached?.card_faces?.[0]?.mana_cost || '';
  const oracleText = card.oracle_text ?? card.OracleText ?? card.oracleText ?? cached?.oracle_text ?? cached?.card_faces?.[0]?.oracle_text;
  const rawColorIdentity = card.colorIdentity || card.color_identity || card.ColorIdentity || cached?.color_identity || [];
  const rawColors = card.colors || card.Colors || cached?.colors || cached?.card_faces?.[0]?.colors || [];
  const colors = getCardEffectiveColors(card.name ? { ...card, layout: card.layout || cached?.layout, type_line: typeLine, mana_cost: manaCost, oracle_text: oracleText, colors: rawColors, color_identity: rawColorIdentity } : card);
  const colorIdentity = (Array.isArray(rawColorIdentity) && rawColorIdentity.length > 0) ? rawColorIdentity : (cached?.color_identity?.length ? cached.color_identity : colors);

  let imageUrl = card.imageUrl || card.ImageUrl;
  if (!imageUrl && scryfallId && uuidRegex.test(scryfallId)) {
    imageUrl = `https://api.scryfall.com/cards/${scryfallId}?format=image&version=normal`;
  } else if (!imageUrl && cachedById) {
    imageUrl = cachedById.image_uris?.normal || cachedById.card_faces?.[0]?.image_uris?.normal || '';
  }

  const verifiedGc = GamechangerService.getVerifiedStatus(card) ?? GamechangerService.getVerifiedStatus(cached);
  const isGc = verifiedGc !== undefined ? verifiedGc.isGamechanger : (isCardGamechanger(card) || isCardGamechanger(cached));
  const gcCategory = verifiedGc?.category ?? getCardGamechangerCategory(card) ?? getCardGamechangerCategory(cached) ?? null;

  return {
    ...card,
    id: card.id || card.Id || card.cardId || card.CardId || `bc-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
    scryfallId,
    name: card.name || card.Name || '',
    printed_name: card.printed_name || card.printedName || card.PrintedName || undefined,
    printedName: card.printedName || card.printed_name || card.PrintedName || undefined,
    flavor_name: card.flavor_name || card.flavorName || card.FlavorName || undefined,
    flavorName: card.flavorName || card.flavor_name || card.FlavorName || undefined,
    set,
    setName,
    set_name: setName,
    collectorNumber,
    collector_number: collectorNumber,
    quantity: typeof card.quantity === 'number' ? card.quantity : (typeof card.Quantity === 'number' ? card.Quantity : 1),
    isFoil: Boolean(card.isFoil ?? card.IsFoil),
    condition: card.condition || card.Condition || 'NM',
    cmc: card.cmc ?? card.Cmc ?? cached?.cmc ?? 0,
    mana_cost: manaCost,
    manaCost,
    type_line: typeLine,
    typeLine,
    oracle_text: oracleText,
    oracleText,
    colors,
    color_identity: colorIdentity,
    colorIdentity,
    rarity: card.rarity || card.Rarity || cached?.rarity || 'common',
    imageUrl: (imageUrl || '').replace('version=small', 'version=normal'),
    acquiredPrice: card.acquiredPrice ?? card.AcquiredPrice,
    currentPriceUsd: card.currentPriceUsd ?? card.CurrentPriceUsd ?? card.priceUsd,
    addedAt: parseTimestamp(card.addedAt ?? card.AddedAt),
    notes: card.notes ?? card.Notes,
    isGamechanger: isGc,
    game_changer: isGc,
    is_game_changer: isGc,
    game_changer_category: gcCategory,
    gameChangerCategory: gcCategory,
  };
}

export async function enrichDeckCards(deck: Deck, options?: { persist?: boolean }): Promise<Deck> {
  if (!deck || !Array.isArray(deck.cards) || deck.cards.length === 0) return deck;

  const isInvalidType = isInvalidCardType;

  const needsMetadataOrDigitalUpgrade = (c: DeckCard): boolean => {
    if (!c || typeof c !== 'object') return false;
    if (isDigitalOnlyCard(c) && !isConfirmedDigitalOnlyCard(c)) return true;
    const rawSet = typeof c.set === 'string' ? c.set.trim() : '';
    if (!rawSet && (Boolean(c.printed_name || c.printedName) || Boolean(c.scryfallId) || !isBasicLandName(c.name))) return true;
    const rawTypeCandidate = c.type_line || c.typeLine || '';
    const rawType = typeof rawTypeCandidate === 'string' ? rawTypeCandidate : '';
    const hasType = Boolean(rawType.trim()) && !isInvalidType(rawType);
    const rawManaCandidate = c.mana_cost || c.manaCost || '';
    const hasColorOrMana = Boolean((typeof rawManaCandidate === 'string' ? rawManaCandidate : '').trim()) || (Array.isArray(c.colors) && c.colors.length > 0);
    const isLand = isCardLand(c);
    const isConspiracy = isConspiracyCardName(c.name);
    if (isConspiracy && rawType.toLowerCase() !== 'conspiracy') return true;
    return !hasType || (!hasColorOrMana && !isLand);
  };

  const needsEnrichment = deck.cards.some(needsMetadataOrDigitalUpgrade);

  if (!needsEnrichment) {
    return deck;
  }

  try {
    const validCards = deck.cards.filter((c) => Boolean(c && c.name));
    if (validCards.length === 0) return deck;

    // 1. Proactively resolve paper printings for any digital-only cards (e.g. om1 "Ademi of the Silkchutes" -> spm "Spectacular Spider-Man")
    const paperReplacementByCardId = new Map<string, any>();
    const digitalCandidates = validCards.filter(
      (c) => (isDigitalOnlyCard(c) && !isConfirmedDigitalOnlyCard(c)) || (!String(c.set || '').trim() && Boolean(c.printed_name || c.printedName))
    );
    if (digitalCandidates.length > 0) {
      await Promise.all(
        digitalCandidates.map(async (c) => {
          try {
            const paper = await resolvePaperPrintingForDigitalCard(c);
            if (paper && !isDigitalOnlyCard(paper)) {
              paperReplacementByCardId.set(c.id, paper);
            }
          } catch {}
        })
      );
    }

    // 2. Fetch batch metadata for cards still needing type/color/mana/set hydration
    const remainingToFetch = validCards.filter((c) => !paperReplacementByCardId.has(c.id) && needsMetadataOrDigitalUpgrade(c));
    const scryfallMap = remainingToFetch.length > 0
      ? await fetchBatchCardsCollection(
          remainingToFetch.map((c) => ({
            name: getCanonicalCardName(c.name) || c.name,
            set: c.set,
            id: c.scryfallId,
            scryfallId: c.scryfallId,
            collectorNumber: c.collector_number || c.collectorNumber,
          }))
        )
      : new Map<string, any>();

    let changed = false;
    const upgradedCardIds = new Set<string>();
    const updatedCards = deck.cards.map((c) => {
      if (!c) return c;

      // Apply direct paper printing replacement for digital-only cards (when a paper printing exists)
      const paperUpgrade = paperReplacementByCardId.get(c.id);
      if (paperUpgrade && !isDigitalOnlyCard(paperUpgrade)) {
        upgradedCardIds.add(c.id);
        const isConspiracy = isConspiracyCardName(paperUpgrade.name || c.name);
        const knownType = getKnownCardType(paperUpgrade.name || c.name);
        let typeLine = (!isInvalidType(paperUpgrade.type_line) ? paperUpgrade.type_line : '') ||
          (!isInvalidType(paperUpgrade.card_faces?.[0]?.type_line) ? paperUpgrade.card_faces[0].type_line : '') ||
          (!isInvalidType(c.type_line) ? c.type_line : '') ||
          (!isInvalidType(c.typeLine) ? c.typeLine : '') ||
          knownType || '';
        if (isConspiracy) typeLine = 'Conspiracy';
        const manaCost = paperUpgrade.mana_cost || paperUpgrade.card_faces?.[0]?.mana_cost || c.mana_cost || c.manaCost || '';
        const img = paperUpgrade.image_uris?.normal || paperUpgrade.card_faces?.[0]?.image_uris?.normal || c.imageUrl;
        const backImg = paperUpgrade.card_faces?.[1]?.image_uris?.normal;
        const colors = getCardEffectiveColors(paperUpgrade);
        const colorIdentity = (Array.isArray(paperUpgrade.color_identity) && paperUpgrade.color_identity.length > 0)
          ? paperUpgrade.color_identity
          : (c.color_identity || []);
        const verifiedGc = GamechangerService.getVerifiedStatus(paperUpgrade) ?? GamechangerService.getVerifiedStatus(c);
        const isGc = verifiedGc !== undefined ? verifiedGc.isGamechanger : (isCardGamechanger(paperUpgrade) || isCardGamechanger(c));
        const gcCategory = verifiedGc?.category ?? getCardGamechangerCategory(paperUpgrade) ?? getCardGamechangerCategory(c) ?? null;
        const usdNum = paperUpgrade.prices?.usd ? parseFloat(paperUpgrade.prices.usd) : undefined;
        const usdFoilNum = paperUpgrade.prices?.usd_foil ? parseFloat(paperUpgrade.prices.usd_foil) : undefined;

        changed = true;
        return {
          ...c,
          scryfallId: paperUpgrade.id || c.scryfallId,
          name: paperUpgrade.name || c.name,
          printed_name: paperUpgrade.printed_name || undefined,
          printedName: paperUpgrade.printed_name || undefined,
          flavor_name: paperUpgrade.flavor_name || undefined,
          flavorName: paperUpgrade.flavor_name || undefined,
          type_line: typeLine,
          typeLine: typeLine,
          mana_cost: manaCost,
          manaCost: manaCost,
          oracle_text: paperUpgrade.oracle_text || paperUpgrade.card_faces?.[0]?.oracle_text || c.oracle_text,
          keywords: paperUpgrade.keywords || c.keywords,
          cmc: paperUpgrade.cmc ?? c.cmc ?? 0,
          imageUrl: img || c.imageUrl,
          backImageUrl: backImg,
          colors,
          color_identity: colorIdentity,
          colorIdentity: colorIdentity,
          rarity: paperUpgrade.rarity || c.rarity || 'common',
          set: (paperUpgrade.set || '').toLowerCase(),
          set_name: paperUpgrade.set_name || '',
          setName: paperUpgrade.set_name || '',
          collector_number: paperUpgrade.collector_number || '',
          collectorNumber: paperUpgrade.collector_number || '',
          priceUsd: Number.isFinite(usdNum) ? usdNum : c.priceUsd,
          priceUsdFoil: Number.isFinite(usdFoilNum) ? usdFoilNum : c.priceUsdFoil,
          legalities: paperUpgrade.legalities || c.legalities,
          digital: false,
          games: paperUpgrade.games,
          isGamechanger: isGc,
          game_changer: isGc,
          is_game_changer: isGc,
          game_changer_category: gcCategory,
          gameChangerCategory: gcCategory,
        };
      }

      const scryfallId = (typeof c.scryfallId === 'string' ? c.scryfallId : '').toLowerCase().trim();
      const rawName = typeof c.name === 'string' ? c.name : '';
      const exact = rawName.toLowerCase().trim();
      const front = exact.split(/\s*\/\/\s*/)[0].trim();
      const canonicalRaw = getCanonicalCardName(rawName);
      const canonical = (typeof canonicalRaw === 'string' ? canonicalRaw : '').toLowerCase().trim();
      const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
      const setCode = (typeof c.set === 'string' ? c.set : '').toLowerCase().trim();
      const collNum = String(c.collectorNumber ?? c.collector_number ?? '').trim();
      const stripQuotes = stripCardQuotes(exact).toLowerCase();
      const stripQuotesFront = stripCardQuotes(front).toLowerCase();

      const matched = (scryfallId ? (scryfallMap.get(scryfallId) || cardByIdCache.get(scryfallId)) : null)
        || (setCode && collNum ? scryfallMap.get(`${setCode}|${collNum}`) : null)
        || (setCode && exact ? scryfallMap.get(`${exact}|${setCode}`) : null)
        || (setCode && front ? scryfallMap.get(`${front}|${setCode}`) : null)
        || (setCode && canonicalFront ? scryfallMap.get(`${canonicalFront}|${setCode}`) : null)
        || (setCode && stripQuotesFront ? scryfallMap.get(`${stripQuotesFront}|${setCode}`) : null)
        || (!scryfallId && !setCode ? (
            scryfallMap.get(exact)
            || scryfallMap.get(front)
            || scryfallMap.get(canonical)
            || scryfallMap.get(canonicalFront)
            || scryfallMap.get(stripQuotes)
            || scryfallMap.get(stripQuotesFront)
            || getCardFromLocalCache(c.name)
            || getCardFromLocalCache(canonical)
            || getCardFromLocalCache(stripQuotes)
           ) : null);
      if (matched) {
        const isConspiracy = isConspiracyCardName(c.name);
        const knownType = getKnownCardType(c.name);
        let typeLine = (!isInvalidType(matched.type_line) ? matched.type_line : '') ||
          (!isInvalidType(matched.card_faces?.[0]?.type_line) ? matched.card_faces[0].type_line : '') ||
          (!isInvalidType(c.type_line) ? c.type_line : '') ||
          (!isInvalidType(c.typeLine) ? c.typeLine : '') ||
          knownType || '';
        if (isConspiracy) {
          typeLine = 'Conspiracy';
        }
        const manaCost = matched.mana_cost || matched.card_faces?.[0]?.mana_cost || c.mana_cost || c.manaCost || '';
        const img = matched.image_uris?.normal || matched.card_faces?.[0]?.image_uris?.normal || c.imageUrl;
        const colors = getCardEffectiveColors(matched);
        const colorIdentity = (Array.isArray(matched.color_identity) && matched.color_identity.length > 0)
          ? matched.color_identity
          : (c.color_identity || []);
        const verifiedGc = GamechangerService.getVerifiedStatus(matched) ?? GamechangerService.getVerifiedStatus(c);
        const isGc = verifiedGc !== undefined ? verifiedGc.isGamechanger : (isCardGamechanger(matched) || isCardGamechanger(c));
        const gcCategory = verifiedGc?.category ?? getCardGamechangerCategory(matched) ?? getCardGamechangerCategory(c) ?? null;

        const upgradedFromDigital =
          (isDigitalOnlyCard(c) && !isDigitalOnlyCard(matched)) ||
          (!isDigitalOnlyCard(matched) && Boolean(matched.id) && Boolean(scryfallId) && matched.id.toLowerCase() !== scryfallId) ||
          (!isDigitalOnlyCard(matched) && !setCode && Boolean(matched.name) && Boolean(c.name) &&
            matched.name.toLowerCase().trim() !== c.name.toLowerCase().trim() &&
            !matched.name.toLowerCase().startsWith(c.name.toLowerCase().trim() + ' //'));
        const typeMismatch = (isInvalidType(c.type_line) || isInvalidType(c.typeLine) || (isConspiracy && c.type_line?.toLowerCase() !== 'conspiracy')) && !isInvalidType(typeLine);
        const existingColsNorm = sortWUBRG(Array.isArray(c.colors) ? c.colors : []).join(',');
        const matchedColsNorm = sortWUBRG(colors).join(',');
        const colorMismatch = existingColsNorm !== matchedColsNorm;
        const manaMismatch = (!c.mana_cost || !c.manaCost) && Boolean(manaCost);
        const gcMismatch = isCardGamechanger(c) !== isGc;
        const gcCatMismatch = (c.game_changer_category ?? null) !== gcCategory;
        const oracleMismatch = !c.oracle_text && Boolean(matched.oracle_text || matched.card_faces?.[0]?.oracle_text);
        const imgMismatch = !c.imageUrl && Boolean(img);
        const setMismatch = !setCode && Boolean(matched.set);

        if (upgradedFromDigital || typeMismatch || colorMismatch || manaMismatch || gcMismatch || gcCatMismatch || oracleMismatch || imgMismatch || setMismatch) {
          changed = true;
          if (upgradedFromDigital) upgradedCardIds.add(c.id);
          return {
            ...c,
            scryfallId: matched.id || c.scryfallId,
            name: upgradedFromDigital ? (matched.name || c.name) : c.name,
            printed_name: upgradedFromDigital ? (matched.printed_name || undefined) : c.printed_name,
            printedName: upgradedFromDigital ? (matched.printed_name || undefined) : c.printedName,
            flavor_name: upgradedFromDigital ? (matched.flavor_name || undefined) : c.flavor_name,
            flavorName: upgradedFromDigital ? (matched.flavor_name || undefined) : c.flavorName,
            type_line: typeLine,
            typeLine: typeLine,
            mana_cost: manaCost,
            manaCost: manaCost,
            oracle_text: matched.oracle_text || matched.card_faces?.[0]?.oracle_text || c.oracle_text,
            cmc: matched.cmc ?? c.cmc ?? 0,
            imageUrl: upgradedFromDigital ? (img || c.imageUrl) : (c.imageUrl || img),
            colors,
            color_identity: colorIdentity,
            colorIdentity: colorIdentity,
            rarity: matched.rarity || c.rarity || 'common',
            set: upgradedFromDigital ? (matched.set || '').toLowerCase() : (c.set || matched.set || ''),
            set_name: upgradedFromDigital ? (matched.set_name || '') : (matched.set_name || c.set_name || c.setName),
            setName: upgradedFromDigital ? (matched.set_name || '') : (matched.set_name || c.setName || c.set_name),
            collector_number: upgradedFromDigital ? (matched.collector_number || '') : (c.collector_number || c.collectorNumber || matched.collector_number || ''),
            collectorNumber: upgradedFromDigital ? (matched.collector_number || '') : (c.collector_number || c.collectorNumber || matched.collector_number || ''),
            ...(upgradedFromDigital ? { digital: false, games: matched.games } : {}),
            isGamechanger: isGc,
            game_changer: isGc,
            is_game_changer: isGc,
            game_changer_category: gcCategory,
            gameChangerCategory: gcCategory,
          };
        }
      } else if (c.name && isBasicLandName(c.name)) {
        const clean = c.name.toLowerCase().trim();
        const bType = 'Basic Land';
        const bColor = clean.includes('plains') ? ['W'] : clean.includes('island') ? ['U'] : clean.includes('swamp') ? ['B'] : clean.includes('mountain') ? ['R'] : clean.includes('forest') ? ['G'] : [];
        if (!c.type_line || !c.typeLine) {
          changed = true;
          return {
            ...c,
            type_line: bType,
            typeLine: bType,
            colors: bColor,
            color_identity: bColor,
            colorIdentity: bColor,
          };
        }
      }
      return c;
    });

    if (changed) {
      // Also update commander / cover metadata if a commander card was upgraded from digital-only to paper
      const updatedCmdrs = updatedCards.filter((c) => c && c.category === 'commander');
      const commanderWasUpgraded = updatedCmdrs.some((c) => upgradedCardIds.has(c.id));
      const enrichedDeck: Deck = {
        ...deck,
        cards: updatedCards,
        ...(commanderWasUpgraded && updatedCmdrs.length > 0
          ? {
              commanderId: updatedCmdrs[0].scryfallId || deck.commanderId,
              commanderName: updatedCmdrs.length > 1
                ? updatedCmdrs.map((c) => c.name).join(' // ')
                : updatedCmdrs[0].name,
              commanderArtUrl: updatedCmdrs[0].imageUrl || deck.commanderArtUrl,
              coverCardUrl: updatedCmdrs[0].imageUrl || deck.coverCardUrl,
            }
          : {}),
        updatedAt: Date.now(),
      };
      if (options?.persist !== false) {
        await DeckService.saveDeck(enrichedDeck, { forceRemoteSave: true, skipSnapshot: true });
      }
      return enrichedDeck;
    }
  } catch (err) {
    console.warn('[DeckService] Failed to auto-enrich cards with Scryfall:', err);
  }
  return deck;
}

/**
 * Completely enriches all cards in a binder (or across all binders) with full Scryfall metadata:
 * - Card type_line (Creature, Instant, Sorcery, Artifact, Enchantment, Land, etc.)
 * - Colors and mana_cost
 * - High resolution image URLs
 * - Oracle text and gamechanger status
 * Saves updated binder to local and remote storage and notifies subscribers.
 */
export async function enrichBinderCards(binderIdOrAll?: string): Promise<{ enrichedCount: number; totalCards: number }> {
  const currentBinders = DeckService.getLocalBinders();
  const bindersToEnrich = (!binderIdOrAll || binderIdOrAll === 'all')
    ? currentBinders
    : currentBinders.filter((b) => b.id === binderIdOrAll);

  if (bindersToEnrich.length === 0) return { enrichedCount: 0, totalCards: 0 };

  const allCards = bindersToEnrich.flatMap((b) => b.cards || []);
  const cardsNeedingEnrichment = allCards.filter((c) => {
    if (!c) return false;
    const rawTypeCandidate = c.type_line || c.typeLine || '';
    const rawType = typeof rawTypeCandidate === 'string' ? rawTypeCandidate : '';
    const isBareType = isBareStrippedCardType(rawType, c.name);
    const hasType = Boolean(rawType.trim()) && !isInvalidType(rawType) && !isBareType;
    const rawMana = c.mana_cost || c.manaCost || '';
    const hasColorOrMana = Boolean((typeof rawMana === 'string' ? rawMana : '').trim()) || (Array.isArray(c.colors) && c.colors.length > 0);
    const isLand = isCardLand(c);
    const hasSet = Boolean((typeof c.set === 'string' ? c.set : '').trim());
    const cClean = (typeof c.name === 'string' ? c.name : '').toLowerCase().trim();
    const isConspiracy = KNOWN_CONSPIRACY_NAMES.has(cClean) || KNOWN_CONSPIRACY_NAMES.has(cClean.split(/\s*\/\/\s*/)[0].trim());
    if (isConspiracy && rawType.toLowerCase() !== 'conspiracy') return true;
    return !hasType || (!hasColorOrMana && !isLand) || !hasSet;
  });

  if (cardsNeedingEnrichment.length === 0) {
    return { enrichedCount: 0, totalCards: allCards.length };
  }

  try {
    const validCards = cardsNeedingEnrichment.filter((c) => Boolean(c && c.name));
    const cardsToFetch = validCards.map((c) => ({
      name: getCanonicalCardName(c.name) || c.name,
      set: c.set,
      id: c.scryfallId,
      scryfallId: c.scryfallId,
      collectorNumber: c.collectorNumber || c.collector_number,
    }));
    const scryfallMap = await fetchBatchCardsCollection(cardsToFetch);

    let totalEnriched = 0;

    for (const binder of bindersToEnrich) {
      let binderChanged = false;
      const updatedCards = (binder.cards || []).map((c) => {
        if (!c) return c;
        const scryfallId = (typeof c.scryfallId === 'string' ? c.scryfallId : '').toLowerCase().trim();
        const rawName = typeof c.name === 'string' ? c.name : '';
        const exact = rawName.toLowerCase().trim();
        const front = exact.split(/\s*\/\/\s*/)[0].trim();
        const canonicalRaw = getCanonicalCardName(rawName);
        const canonical = (typeof canonicalRaw === 'string' ? canonicalRaw : '').toLowerCase().trim();
        const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
        const setCode = (typeof c.set === 'string' ? c.set : '').toLowerCase().trim();
        const collNum = String(c.collectorNumber ?? c.collector_number ?? '').trim();
        const stripQuotes = stripCardQuotes(exact).toLowerCase();
        const stripQuotesFront = stripCardQuotes(front).toLowerCase();

        const matched = (scryfallId ? (scryfallMap.get(scryfallId) || cardByIdCache.get(scryfallId)) : null)
          || (setCode && collNum ? scryfallMap.get(`${setCode}|${collNum}`) : null)
          || (setCode && exact ? scryfallMap.get(`${exact}|${setCode}`) : null)
          || (setCode && front ? scryfallMap.get(`${front}|${setCode}`) : null)
          || (setCode && canonicalFront ? scryfallMap.get(`${canonicalFront}|${setCode}`) : null)
          || (setCode && stripQuotesFront ? scryfallMap.get(`${stripQuotesFront}|${setCode}`) : null)
          || (!scryfallId && !setCode ? (
              scryfallMap.get(exact)
              || scryfallMap.get(front)
              || scryfallMap.get(canonical)
              || scryfallMap.get(canonicalFront)
              || scryfallMap.get(stripQuotes)
              || scryfallMap.get(stripQuotesFront)
              || getCardFromLocalCache(c.name)
              || getCardFromLocalCache(canonical)
              || getCardFromLocalCache(stripQuotes)
             ) : null);
        if (matched) {
          const isConspiracy = isConspiracyCardName(c.name);
          const knownType = getKnownCardType(c.name);
          let typeLine = (!isInvalidType(matched.type_line) ? matched.type_line : '') ||
            (!isInvalidType(matched.card_faces?.[0]?.type_line) ? matched.card_faces[0].type_line : '') ||
            (!isInvalidType(c.type_line) ? c.type_line : '') ||
            (!isInvalidType(c.typeLine) ? c.typeLine : '') ||
            knownType || '';
          if (isConspiracy) {
            typeLine = 'Conspiracy';
          }
          const manaCost = matched.mana_cost || matched.card_faces?.[0]?.mana_cost || c.mana_cost || c.manaCost || '';
          const colors = getCardEffectiveColors(matched);
          const colorIdentity = (Array.isArray(matched.color_identity) && matched.color_identity.length > 0)
            ? matched.color_identity
            : (c.color_identity || []);
          const verifiedGc = GamechangerService.getVerifiedStatus(matched) ?? GamechangerService.getVerifiedStatus(c);
          const isGc = verifiedGc !== undefined ? verifiedGc.isGamechanger : (isCardGamechanger(matched) || isCardGamechanger(c));
          const gcCategory = verifiedGc?.category ?? getCardGamechangerCategory(matched) ?? getCardGamechangerCategory(c) ?? null;

          const isBareType = isBareStrippedCardType(c.type_line, c.name);
          const typeMismatch = (isInvalidType(c.type_line) || isInvalidType(c.typeLine) || (isBareType && typeLine !== c.type_line) || (isConspiracy && c.type_line?.toLowerCase() !== 'conspiracy')) && !isInvalidType(typeLine);
          const existingColsNorm = sortWUBRG(Array.isArray(c.colors) ? c.colors : []).join(',');
          const matchedColsNorm = sortWUBRG(colors).join(',');
          const colorMismatch = existingColsNorm !== matchedColsNorm;
          const manaMismatch = (!c.mana_cost || !c.manaCost) && Boolean(manaCost);
          const oracleMismatch = !c.oracle_text && Boolean(matched.oracle_text || matched.card_faces?.[0]?.oracle_text);
          const rarityMismatch = Boolean(matched.rarity && c.rarity !== matched.rarity);
          const flavorMismatch = Boolean(matched.flavor_name && !c.flavor_name && !c.flavorName);
          const printedMismatch = Boolean(matched.printed_name && !c.printed_name && !c.printedName);

          if (typeMismatch || colorMismatch || manaMismatch || oracleMismatch || rarityMismatch || flavorMismatch || printedMismatch) {
            binderChanged = true;
            totalEnriched++;
            const nextFlavor = c.flavor_name || c.flavorName || matched.flavor_name;
            const nextPrinted = c.printed_name || c.printedName || matched.printed_name;
            return {
              ...c,
              // Strictly preserve card's version / set / printing - NEVER touch or overwrite edition attributes!
              printed_name: nextPrinted,
              printedName: nextPrinted,
              flavor_name: nextFlavor,
              flavorName: nextFlavor,
              rarity: (matched.rarity as any) || c.rarity || 'common',
              type_line: typeLine,
              typeLine,
              mana_cost: manaCost,
              manaCost,
              oracle_text: matched.oracle_text || matched.card_faces?.[0]?.oracle_text || c.oracle_text,
              oracleText: matched.oracle_text || matched.card_faces?.[0]?.oracle_text || c.oracle_text,
              cmc: matched.cmc ?? c.cmc ?? 0,
              colors,
              color_identity: colorIdentity,
              colorIdentity: colorIdentity,
              isGamechanger: isGc,
              game_changer: isGc,
              is_game_changer: isGc,
              game_changer_category: gcCategory,
              gameChangerCategory: gcCategory,
            };
          }
        } else if (c.name && isBasicLandName(c.name)) {
          const clean = c.name.toLowerCase().trim();
          const bType = 'Basic Land';
          const bColor = clean.includes('plains') ? ['W'] : clean.includes('island') ? ['U'] : clean.includes('swamp') ? ['B'] : clean.includes('mountain') ? ['R'] : clean.includes('forest') ? ['G'] : [];
          if (!c.type_line || !c.typeLine) {
            binderChanged = true;
            totalEnriched++;
            return {
              ...c,
              type_line: bType,
              typeLine: bType,
              colors: bColor,
              color_identity: bColor,
              colorIdentity: bColor,
            };
          }
        }
        return c;
      });

      if (binderChanged) {
        const updatedBinder: Binder = {
          ...binder,
          cards: updatedCards,
        };
        await DeckService.saveBinder(updatedBinder);
      }
    }

    return { enrichedCount: totalEnriched, totalCards: allCards.length };
  } catch (err) {
    console.warn('[DeckService] Failed to enrich binder cards:', err);
    return { enrichedCount: 0, totalCards: allCards.length };
  }
}

/**
 * Fetch decks from remote C# API (/deckbuilder/decks)
 */
export async function getRemoteDecks(): Promise<Deck[]> {
  const targetUrl = buildApiUrl('/deckbuilder/decks');
  const headers = getAuthHeaders();
  const vaultId = headers['X-Vault-Id'];
  const start = performance.now();

  console.groupCollapsed(`[DeckService] 📡 Fetching decks from ${targetUrl} [Vault: ${vaultId}]`);
  console.log('[DeckService] Request URL:', targetUrl);
  console.log('[DeckService] Request Headers:', headers);

  try {
    const res = await apiFetch('/deckbuilder/decks');
    const durationMs = Math.round(performance.now() - start);

    console.log(`[DeckService] Response status: ${res.status} ${res.statusText} (${durationMs}ms)`);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[DeckService] ⚠️ getRemoteDecks returned HTTP ${res.status}:`, errText);
      console.groupEnd();
      return [];
    }

    const rawText = await res.text();
    let data: any;
    try {
      data = JSON.parse(rawText);
    } catch (parseErr) {
      console.error('[DeckService] ❌ Failed to parse deck JSON response:', parseErr, { rawTextPreview: rawText.slice(0, 300) });
      console.groupEnd();
      return [];
    }

    if (!Array.isArray(data)) {
      console.warn('[DeckService] ⚠️ getRemoteDecks returned non-array payload:', data);
      console.groupEnd();
      return [];
    }

    const normalizedDecks: Deck[] = data
      .filter((d: any) => d && typeof d === 'object')
      .map(normalizeDeck);

    console.log(`[DeckService] ✅ Loaded ${normalizedDecks.length} deck(s) from server (${durationMs}ms):`, normalizedDecks.map((d: any) => ({
      id: d.id,
      name: d.name,
      format: d.format,
      cardCount: Array.isArray(d.cards) ? d.cards.reduce((sum: number, c: any) => sum + (c?.quantity || 1), 0) : 0,
      vaultId: (d as any).vaultId ?? '(none/null)',
      userId: (d as any).userId ?? '(none/null)',
    })));

    if (normalizedDecks.length === 0) {
      console.warn(`[DeckService] ℹ️ 0 decks returned for Vault ID "${vaultId}". Note: If decks in the database were created with a different Vault ID or with NULL Vault ID, backend tenant filtering will exclude them.`);
    }

    console.groupEnd();
    return normalizedDecks;
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    console.warn(`[DeckService] ⚠️ Network/Fetch error in getRemoteDecks (${durationMs}ms) - using local fallback:`, err);
    console.groupEnd();
    return [];
  }
}

/**
 * Save/upsert deck to remote C# API (POST /deckbuilder/decks)
 */
export async function saveRemoteDeck(deck: Deck): Promise<boolean> {
  const targetUrl = buildApiUrl('/deckbuilder/decks');
  const headers = getAuthHeaders({ 'Content-Type': 'application/json' });
  const start = performance.now();

  const rawNexusUrl =
    deck.mtgNexusEditThreadUrl ||
    (deck as any).mtgNexusEditThreadURL ||
    (deck as any).MtgNexusEditThreadUrl ||
    (deck as any).MtgNexusEditThreadURL ||
    (deck.id && typeof window !== 'undefined' ? localStorage.getItem('mtgnexus_url_' + deck.id) : '') ||
    '';
  const mtgNexusEditThreadUrl = rawNexusUrl.trim() || undefined;

  const isArchived = Boolean(deck.isArchived);
  const archivedAt = isArchived ? (deck.archivedAt || Date.now()) : undefined;
  const baseTags = Array.isArray(deck.tags) ? deck.tags.filter((t) => t !== ARCHIVED_DECK_TAG) : [];
  const wireTags = isArchived ? [...baseTags, ARCHIVED_DECK_TAG] : baseTags;

  const preparedDeck = {
    ...deck,
    deckId: deck.id || (deck as any).deckId,
    id: deck.id || (deck as any).deckId,
    mtgNexusEditThreadUrl,
    mtgNexusEditThreadURL: mtgNexusEditThreadUrl,
    isArchived,
    IsArchived: isArchived,
    archivedAt,
    ArchivedAt: archivedAt,
    tags: wireTags,
    Tags: wireTags,
    totalCards: (deck.cards || []).reduce((sum, c) => sum + (c.quantity || 1), 0),
    cards: (deck.cards || []).map((c) => {
      const typeLine = c.type_line || (c as any).typeLine || (c as any).TypeLine || '';
      const manaCost = c.mana_cost || (c as any).manaCost || (c as any).ManaCost || '';
      const setName = c.set_name || (c as any).setName || (c as any).SetName || '';
      const collectorNumber = c.collector_number || (c as any).collectorNumber || (c as any).CollectorNumber || '';
      const colorIdentity = c.color_identity || (c as any).colorIdentity || (c as any).ColorIdentity || [];
      const verifiedGc = GamechangerService.getVerifiedStatus(c);
      const isGc = verifiedGc !== undefined
        ? verifiedGc.isGamechanger
        : (Boolean(c.game_changer || c.isGamechanger || c.is_gamechanger) || isCardGamechanger(c));
      const gcCategory = verifiedGc?.category ?? getCardGamechangerCategory(c) ?? null;
      return {
        ...c,
        type_line: typeLine,
        typeLine,
        mana_cost: manaCost,
        manaCost,
        set_name: setName,
        setName,
        collector_number: collectorNumber,
        collectorNumber,
        color_identity: colorIdentity,
        colorIdentity,
        legalities: c.legalities || (c as any).Legalities || {},
        isGameChanger: isGc,
        IsGameChanger: isGc,
        game_changer: isGc,
        is_game_changer: isGc,
        isGamechanger: isGc,
        game_changer_category: gcCategory,
        gameChangerCategory: gcCategory,
      };
    }),
  };

  console.log(`[DeckService] 💾 Saving deck "${deck.name}" (${deck.id}) to ${targetUrl}...`, {
    deckId: deck.id,
    name: deck.name,
    format: deck.format,
    mtgNexusEditThreadUrl,
    cardCount: preparedDeck.totalCards,
    vaultId: headers['X-Vault-Id'],
  });

  try {
    const res = await apiFetch('/deckbuilder/decks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(preparedDeck),
    });
    const durationMs = Math.round(performance.now() - start);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error(`[DeckService] ❌ Failed to save deck: HTTP ${res.status} ${res.statusText} (${durationMs}ms)`, {
        errorBody: errText,
        deckId: deck.id,
      });
      return false;
    }
    console.log(`[DeckService] ✅ Successfully saved deck "${deck.name}" (${durationMs}ms)`);
    return true;
  } catch (err) {
    console.error('[DeckService] ❌ Error saving remote deck:', err);
    return false;
  }
}

/**
 * Delete deck from remote C# API (DELETE /deckbuilder/decks/{id})
 */
export async function deleteRemoteDeck(deckId: string): Promise<boolean> {
  const start = performance.now();
  console.log(`[DeckService] 🗑️ Deleting deck ${deckId}...`);

  try {
    const res = await apiFetch(`/deckbuilder/decks/${encodeURIComponent(deckId)}`, {
      method: 'DELETE',
    });
    const durationMs = Math.round(performance.now() - start);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error(`[DeckService] ❌ Failed to delete deck: HTTP ${res.status} ${res.statusText} (${durationMs}ms)`, {
        errorBody: errText,
        deckId,
      });
      return false;
    }
    console.log(`[DeckService] ✅ Successfully deleted deck ${deckId} (${durationMs}ms)`);
    return true;
  } catch (err) {
    console.error('[DeckService] ❌ Error deleting remote deck:', err);
    return false;
  }
}

/**
 * Fetch binders from remote C# API (/deckbuilder/binders)
 */
/**
 * Safely parses any date/timestamp format (string digits ms, numeric epoch ms, unix seconds, ISO-8601 strings) into numeric milliseconds.
 */
export function parseTimestamp(val: any): number {
  if (val === null || val === undefined || val === '') return Date.now();
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number') {
    if (isNaN(val) || val <= 0) return Date.now();
    return val < 10000000000 ? val * 1000 : val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return Date.now();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (!isNaN(num) && num > 0) {
        return num < 10000000000 ? num * 1000 : num;
      }
    }
    const withT = trimmed.replace(' ', 'T');
    const parsedWithT = Date.parse(withT);
    if (!isNaN(parsedWithT) && parsedWithT > 0) {
      return parsedWithT;
    }
    const directParsed = Date.parse(trimmed);
    if (!isNaN(directParsed) && directParsed > 0) {
      return directParsed;
    }
  }
  return Date.now();
}

/**
 * Normalizes raw deck history JSON payloads from C# API (handles camelCase and PascalCase)
 */
export function normalizeHistoryItem(item: any): DeckHistoryItem {
  if (!item || typeof item !== 'object') {
    return item;
  }
  const historyId = item.historyId || item.HistoryId || item.id || item.Id || '';
  const deckId = item.deckId || item.DeckId || (item.historyId ? (item.id || item.Id) : '') || '';
  const archivedAtNum = parseTimestamp(item.archivedAt ?? item.ArchivedAt);
  const createdAtNum = (item.createdAt ?? item.CreatedAt) != null ? parseTimestamp(item.createdAt ?? item.CreatedAt) : undefined;
  const updatedAtNum = (item.updatedAt ?? item.UpdatedAt) != null ? parseTimestamp(item.updatedAt ?? item.UpdatedAt) : undefined;

  return {
    ...item,
    id: historyId,
    historyId: historyId,
    deckId: deckId,
    name: (typeof item.name === 'string' ? item.name : (typeof item.Name === 'string' ? item.Name : '')),
    format: (typeof item.format === 'string' ? item.format : (typeof item.Format === 'string' ? item.Format : 'commander')).toLowerCase(),
    archivedAt: archivedAtNum,
    createdAt: createdAtNum,
    updatedAt: updatedAtNum,
    description: item.description ?? item.Description,
    commanderName: item.commanderName ?? item.CommanderName,
    commanderArtUrl: item.commanderArtUrl ?? item.CommanderArtUrl,
    commanderColorIdentity: item.commanderColorIdentity ?? item.CommanderColorIdentity ?? [],
    cardCount: (() => {
      const rawCards = item.cards ?? item.Cards;
      const sum = Array.isArray(rawCards)
        ? rawCards
            .filter((c: any) => c && typeof c === 'object' && ((typeof c.category === 'string' ? c.category : (typeof c.Category === 'string' ? c.Category : 'main')).toLowerCase()) !== 'maybeboard')
            .reduce((s: number, c: any) => s + (c.quantity || c.Quantity || 1), 0)
        : undefined;
      return sum ?? item.cardCount ?? item.CardCount ?? item.totalCards ?? item.TotalCards;
    })(),
    changeSummary: item.changeSummary ?? item.ChangeSummary,
    cards: (Array.isArray(item.cards ?? item.Cards) ? (item.cards ?? item.Cards).filter((c: any) => c && typeof c === 'object').map(normalizeCard) : []),
  };
}

/**
 * Fetch deck history list from C# API
 * Primary route: GET /deckbuilder/decks/{id}/history
 * Alias route:   GET /deckbuilder/decks/history/{id}
 */
export async function getRemoteDeckHistory(
  deckId: string,
  useAliasRoute: boolean = false
): Promise<DeckHistoryItem[]> {
  const routePath = useAliasRoute
    ? `/deckbuilder/decks/history/${encodeURIComponent(deckId)}`
    : `/deckbuilder/decks/${encodeURIComponent(deckId)}/history`;
  const start = performance.now();

  console.groupCollapsed(`[DeckService] 📜 Fetching deck history for deck ${deckId}`);
  console.log('[DeckService] Deck ID:', deckId, 'Use Alias:', useAliasRoute);

  try {
    const res = await apiFetch(routePath);
    const durationMs = Math.round(performance.now() - start);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[DeckService] ⚠️ getRemoteDeckHistory returned HTTP ${res.status}:`, errText);
      console.groupEnd();
      return [];
    }

    const data = await res.json();
    if (!Array.isArray(data)) {
      console.warn('[DeckService] ⚠️ getRemoteDeckHistory returned non-array:', data);
      console.groupEnd();
      return [];
    }

    const normalized = data
      .filter((h: any) => h && typeof h === 'object')
      .map(normalizeHistoryItem);
    console.log(`[DeckService] ✅ Loaded ${normalized.length} history snapshot(s) (${durationMs}ms)`);
    console.groupEnd();
    return normalized;
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    console.debug(`[DeckService] ℹ️ getRemoteDeckHistory offline/unreachable (${durationMs}ms):`, (err as any)?.message || err);
    console.groupEnd();
    return [];
  }
}

/**
 * Fetch specific deck history snapshot by deckId and historyId
 * Route: GET /deckbuilder/decks/{id}/history/{historyId}
 */
export async function getRemoteDeckHistorySnapshot(
  deckId: string,
  historyId: string
): Promise<DeckHistoryItem | null> {
  const routePath = `/deckbuilder/decks/${encodeURIComponent(deckId)}/history/${encodeURIComponent(historyId)}`;
  const start = performance.now();

  console.groupCollapsed(`[DeckService] 📜 Fetching history snapshot ${historyId} for deck ${deckId}`);

  try {
    const res = await apiFetch(routePath);
    const durationMs = Math.round(performance.now() - start);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[DeckService] ⚠️ getRemoteDeckHistorySnapshot returned HTTP ${res.status}:`, errText);
      console.groupEnd();
      return null;
    }

    const data = await res.json();
    const normalized = normalizeHistoryItem(data);
    console.log(`[DeckService] ✅ Loaded snapshot ${historyId} (${durationMs}ms)`);
    console.groupEnd();
    return normalized;
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    console.debug(`[DeckService] ℹ️ getRemoteDeckHistorySnapshot offline/unreachable (${durationMs}ms):`, (err as any)?.message || err);
    console.groupEnd();
    return null;
  }
}

/**
 * Delete deck history snapshot from C# API
 * Primary route: DELETE /deckbuilder/decks/{id}/history/{historyId}
 * Alias route:   DELETE /deckbuilder/decks/history/{historyId}
 */
export async function deleteRemoteDeckHistory(
  deckId: string,
  historyId: string
): Promise<boolean> {
  const routePath = `/deckbuilder/decks/${encodeURIComponent(deckId)}/history/${encodeURIComponent(historyId)}`;
  const start = performance.now();

  console.groupCollapsed(`[DeckService] 🗑️ Deleting deck history snapshot ${historyId} for deck ${deckId}`);

  try {
    const res = await apiFetch(routePath, {
      method: 'DELETE',
    });
    const durationMs = Math.round(performance.now() - start);

    if (!res.ok) {
      // Try alias route DELETE /deckbuilder/decks/history/{historyId}
      const aliasPath = `/deckbuilder/decks/history/${encodeURIComponent(historyId)}`;
      const resAlias = await apiFetch(aliasPath, {
        method: 'DELETE',
      });
      if (!resAlias.ok) {
        const errText = await resAlias.text().catch(() => '');
        console.warn(`[DeckService] ⚠️ deleteRemoteDeckHistory failed: HTTP ${resAlias.status}:`, errText);
        console.groupEnd();
        return false;
      }
    }

    console.log(`[DeckService] ✅ Successfully deleted snapshot ${historyId} (${durationMs}ms)`);
    console.groupEnd();
    return true;
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    console.error(`[DeckService] ❌ Error in deleteRemoteDeckHistory (${durationMs}ms):`, err);
    console.groupEnd();
    return false;
  }
}

/**
 * Known canonical MTG split and aftermath cards (printed on a single card face with 2 castable halves).
 * For these cards, MTG APIs and parsers expect the full combined name (e.g. "Life // Death").
 * For all other multi-faced cards (MDFCs, Transform DFCs, Adventures, Flip cards),
 * APIs expect only the front face name (e.g. "Emeritus of Abundance" or "Bala Ged Recovery").
 */
export const KNOWN_SPLIT_CARDS = new Set<string>([
  "alive // well",
  "appeal // authority",
  "armed // dangerous",
  "assault // battery",
  "assure // assemble",
  "beck // call",
  "bedeck // bedazzle",
  "bind // liberate",
  "boom // bust",
  "bottomless pool // locker room",
  "bound // determined",
  "breaking // entering",
  "carnival // carnage",
  "catch // release",
  "cease // desist",
  "central elevator // promising stairs",
  "charred foyer // warped space",
  "chic // ago",
  "claim // fame",
  "collision // colossus",
  "commit // memory",
  "connive // concoct",
  "consecrate // consume",
  "consign // oblivion",
  "coward // killer",
  "cramped vents // access maze",
  "crime // punishment",
  "crude abattoir // unsavory kitchen",
  "cut // ribbons",
  "dazzling theater // prop room",
  "dead // gone",
  "defiled crypt // cadaver lab",
  "depose // deploy",
  "derelict attic // widow's walk",
  "destined // lead",
  "discovery // dispersal",
  "dollmaker's shop // porcelain gallery",
  "double jump // flying kick",
  "down // dirty",
  "driven // despair",
  "dusk // dawn",
  "expansion // explosion",
  "experimental lab // staff room",
  "failure // comply",
  "far // away",
  "farm // market",
  "fast // furious",
  "fear (split card) // loathing",
  "find // finality",
  "fire // ice",
  "flesh // blood",
  "flotsam // jetsam",
  "flower // flourish",
  "funeral room // awakening hall",
  "fuss // bother",
  "gallifrey falls // no more",
  "give // take",
  "glassworks // shattered yard",
  "grand entryway // elegant rotunda",
  "greenhouse // rickety gazebo",
  "grind // dust",
  "heaven // earth",
  "hide // seek",
  "hit // run",
  "hustle // bustle",
  "illusion // reality",
  "incubation // incongruity",
  "indulge // excess",
  "insult // injury",
  "integrity // intervention",
  "invert // invent",
  "knowing // half the battle",
  "leave // chance",
  "life // death",
  "meat locker // drowned diner",
  "mirror room // fractured realm",
  "moldering gym // weight room",
  "mouth // feed",
  "naughty // nice",
  "never // return",
  "night // day",
  "odds // ends",
  "onward // victory",
  "order // chaos",
  "pain // suffering",
  "painter's studio // defaced gallery",
  "polluted cistern // dim oubliette",
  "prepare // fight",
  "profit // loss",
  "protect // serve",
  "pure // simple",
  "push // pull",
  "rags // riches",
  "ready // willing",
  "reason // believe",
  "reduce // rubble",
  "refuse // cooperate",
  "repudiate // replicate",
  "research // development",
  "response // resurgence",
  "restricted office // lecture hall",
  "revival // revenge",
  "rise // fall",
  "road // ruin",
  "roaring furnace // steaming sauna",
  "rough // tumble",
  "said // done",
  "secret arcade // dusty parlor",
  "smelt // herd // saw",
  "smoky lounge // misty salon",
  "solitary study // endless corridor",
  "spiked corridor // torture pit",
  "spite // malice",
  "spring // mind",
  "stand // deliver",
  "start // finish",
  "start // fire",
  "status // statue",
  "struggle // survive",
  "supply // demand",
  "surgical suite // hospital room",
  "takesies // backsies",
  "there // they're // their",
  "thrash // threat",
  "ticket booth // tunnel of hate",
  "toil // trouble",
  "trial // error",
  "turn // burn",
  "underwater tunnel // slimy aquarium",
  "unholy annex // ritual chamber",
  "walk-in closet // forgotten cellar",
  "warrant // warden",
  "wax // wane",
  "wear // tear",
  "who // what // when // where // why",
  "yeah nah // nah yeah"
]);

/**
 * Checks if a card is a true MTG split or aftermath card (e.g. "Life // Death").
 */
export function isSplitCard(
  cardOrName: DeckCard | { name?: string; layout?: string; backImageUrl?: string; type_line?: string } | string
): boolean {
  if (!cardOrName) return false;

  let name = '';
  let layout = '';
  let hasBackImage = false;
  let typeLine = '';

  if (typeof cardOrName === 'string') {
    name = cardOrName;
  } else {
    name = typeof cardOrName.name === 'string' ? cardOrName.name : '';
    const rawLayout = (cardOrName as any).layout || (cardOrName as any).Layout || '';
    layout = typeof rawLayout === 'string' ? rawLayout : '';
    hasBackImage = !!((cardOrName as any).backImageUrl || (cardOrName as any).back_image_url);
    const rawTypeLine = (cardOrName as any).type_line || (cardOrName as any).typeLine || '';
    typeLine = typeof rawTypeLine === 'string' ? rawTypeLine : '';
  }

  // Cards with separate physical back faces (DFCs, MDFCs) are never split cards
  if (hasBackImage) {
    return false;
  }

  // Double-faced, adventure, flip, meld layouts are never split cards
  if (layout === 'modal_dfc' || layout === 'transform' || layout === 'adventure' || layout === 'flip' || layout === 'meld') {
    return false;
  }

  // Adventure cards have type_line with "Adventure" and are not split cards
  if (typeLine.includes('Adventure')) {
    return false;
  }

  // Explicit Scryfall layout tag
  if (layout === 'split' || layout === 'aftermath') {
    return true;
  }

  // If name doesn't contain a double-slash delimiter, it's not a multi-face name at all
  if (!name.includes('//')) {
    return false;
  }

  // Check against normalized canonical split card names
  const normalized = name
    .toLowerCase()
    .replace(/\s*\/\/\s*/g, ' // ')
    .trim();

  return KNOWN_SPLIT_CARDS.has(normalized);
}

/**
 * Resolves the appropriate card name to send when formatting card lists for remote MTG APIs
 * (such as /mtgtools/createdecklist, /mtgtools/createdeckpicklist, and /mtgtools/comparefiles).
 * 
 * - If the card is a split card (like "Life // Death"), returns the full name ("Life // Death").
 * - If the card is NOT a split card (such as MDFCs, e.g. "Emeritus of Abundance // Regrowth" or
 *   "Bala Ged Recovery // Bala Ged Sanctuary"), returns strictly the front face name.
 */
export function getCardApiName(
  cardOrName: DeckCard | { name?: string; layout?: string; backImageUrl?: string; type_line?: string } | string
): string {
  if (!cardOrName) return '';

  const rawName = typeof cardOrName === 'string' ? cardOrName : (typeof cardOrName.name === 'string' ? cardOrName.name : '');
  const trimmed = rawName.trim();

  if (!trimmed.includes('//')) {
    return trimmed;
  }

  if (isSplitCard(cardOrName)) {
    return trimmed;
  }

  // Not a split card: extract front face name
  const frontFace = trimmed.split(/\s*\/\/\s*/)[0].trim();
  return frontFace || trimmed;
}

/**
 * Formats a deck, snapshot, or card list into plain text card lines (qty name)
 * suitable for the C# API POST /mtgtools/comparefiles endpoint.
 * Ensures non-split multi-faced cards only send the front face name.
 */
export function formatCardsForApiComparison(
  deckOrCards: Deck | DeckHistoryItem | DeckCard[] | string
): string {
  if (typeof deckOrCards === 'string') {
    return deckOrCards
      .split(/\r?\n/)
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '';
        const match = trimmed.match(/^(\d+\s+)(.+)$/);
        if (match) {
          const qtyPrefix = match[1];
          const rawName = match[2];
          return `${qtyPrefix}${getCardApiName(rawName)}`;
        }
        return getCardApiName(trimmed);
      })
      .filter(Boolean)
      .join('\n');
  }
  let cards: DeckCard[] = [];
  if (Array.isArray(deckOrCards)) {
    cards = deckOrCards;
  } else if (deckOrCards && Array.isArray((deckOrCards as any).cards)) {
    cards = (deckOrCards as any).cards;
  }

  // Aggregate quantities by API-safe card name to handle multiple printings / entries accurately
  const cardMap = new Map<string, number>();
  for (const c of cards) {
    if (!c || !c.name || c.category === 'maybeboard') continue;
    const name = getCardApiName(c);
    if (!name) continue;
    const qty = c.quantity || 1;
    cardMap.set(name, (cardMap.get(name) || 0) + qty);
  }

  return Array.from(cardMap.entries())
    .map(([name, qty]) => `${qty} ${name}`)
    .join('\n');
}

export interface DeckCardListChangeMetrics {
  added: number;
  removed: number;
  totalChanges: number;
}

/**
 * Builds a normalized map of playable card name -> total quantity (excluding maybeboard),
 * aligned with /mtgtools/comparefiles so duplicate detection and change counts match Compare.
 */
export function buildDeckComparisonCardMap(cards?: DeckCard[] | null): Map<string, number> {
  const map = new Map<string, number>();
  if (!Array.isArray(cards)) return map;
  for (const c of cards) {
    if (!c || !c.name) continue;
    if ((c.category || 'main').toLowerCase() === 'maybeboard') continue;
    const apiName = getCardApiName(c).trim().toLowerCase();
    if (!apiName) continue;
    const qty = Number(c.quantity) > 0 ? Number(c.quantity) : 1;
    map.set(apiName, (map.get(apiName) || 0) + qty);
  }
  return map;
}

/**
 * Returns a deterministic canonical signature for a deck's playable card list.
 * Two snapshots with identical card lists produce the exact same signature.
 */
export function getDeckCardListSignature(cards?: DeckCard[] | null): string {
  const map = buildDeckComparisonCardMap(cards);
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, qty]) => `${qty}x ${name}`)
    .join('\n');
}

/**
 * Checks whether two deck card lists are identical (same playable cards and quantities).
 */
export function areDeckCardListsEqual(
  cardsA?: DeckCard[] | null,
  cardsB?: DeckCard[] | null
): boolean {
  return getDeckCardListSignature(cardsA) === getDeckCardListSignature(cardsB);
}

/**
 * Computes added, removed, and total change counts between an older card list and a newer card list.
 */
export function getDeckCardListChangeMetrics(
  olderCards?: DeckCard[] | null,
  newerCards?: DeckCard[] | null
): DeckCardListChangeMetrics {
  const olderMap = buildDeckComparisonCardMap(olderCards);
  const newerMap = buildDeckComparisonCardMap(newerCards);

  let added = 0;
  let removed = 0;

  newerMap.forEach((newQty, name) => {
    const oldQty = olderMap.get(name) || 0;
    if (newQty > oldQty) {
      added += newQty - oldQty;
    } else if (oldQty > newQty) {
      removed += oldQty - newQty;
    }
  });

  olderMap.forEach((oldQty, name) => {
    if (!newerMap.has(name)) {
      removed += oldQty;
    }
  });

  return {
    added,
    removed,
    totalChanges: added + removed,
  };
}

/**
 * Formats a concise change-count indicator comparing a newer iteration against its previous iteration.
 */
export function formatDeckChangeIndicator(metrics: DeckCardListChangeMetrics): string {
  if (metrics.totalChanges === 0) {
    return 'No changes';
  }
  const changeWord = metrics.totalChanges === 1 ? 'change' : 'changes';
  if (metrics.added > 0 && metrics.removed > 0) {
    return `${metrics.totalChanges} ${changeWord} (+${metrics.added}/-${metrics.removed})`;
  }
  if (metrics.added > 0) {
    return `${metrics.totalChanges} ${changeWord} (+${metrics.added})`;
  }
  return `${metrics.totalChanges} ${changeWord} (-${metrics.removed})`;
}

/**
 * Builds a full signature of deck cards including category, printing, finish, and prices
 * to distinguish metadata/detail edits from truly unchanged saves.
 */
function getDeckDetailedCardsSignature(cards?: DeckCard[] | null): string {
  if (!Array.isArray(cards) || cards.length === 0) return '';
  return cards
    .map((c) => {
      const name = (c.name || '').trim().toLowerCase();
      const cat = (c.category || 'main').toLowerCase();
      const qty = Number(c.quantity) > 0 ? Number(c.quantity) : 1;
      const scry = c.scryfallId || '';
      const foil = c.isFoil ? '1' : '0';
      const finish = (c as any).finish || (c as any).foilType || '';
      const price = c.priceUsd ?? '';
      const foilPrice = c.priceUsdFoil ?? '';
      const typeLine = c.type_line || (c as any).typeLine || '';
      return `${name}|${cat}|${qty}|${scry}|${foil}|${finish}|${price}|${foilPrice}|${typeLine}`;
    })
    .sort()
    .join('\n');
}

function areDeckMetadataAndDetailsEqual(deckA: Deck, deckB: Deck): boolean {
  if ((deckA.name || '').trim() !== (deckB.name || '').trim()) return false;
  if ((deckA.description || '').trim() !== (deckB.description || '').trim()) return false;
  if ((deckA.format || '') !== (deckB.format || '')) return false;
  if ((deckA.commanderId || '') !== (deckB.commanderId || '')) return false;
  if ((deckA.commanderName || '').trim() !== (deckB.commanderName || '').trim()) return false;
  if ((deckA.coverCardUrl || '') !== (deckB.coverCardUrl || '')) return false;
  if ((deckA.mtgNexusEditThreadUrl || '').trim() !== (deckB.mtgNexusEditThreadUrl || '').trim()) return false;
  if (Boolean(deckA.isArchived) !== Boolean(deckB.isArchived)) return false;
  return getDeckDetailedCardsSignature(deckA.cards) === getDeckDetailedCardsSignature(deckB.cards);
}

/**
 * Formats a deck into plain text card lines suitable for /mtgtools/createdecklist
 * and /mtgtools/createdeckpicklist.
 * - Trims multi-faced card names to front face (via getCardApiName)
 * - Flags the Commander(s) as being in the Sideboard section so the C# backend recognises them
 * - Includes any regular sideboard cards under Sideboard
 * - Excludes maybeboard cards
 */
export function formatCardsForDeckListApi(deck: Deck): string {
  if (!deck || !Array.isArray(deck.cards)) return '';

  const cards = deck.cards.filter((c): c is DeckCard => Boolean(c && typeof c === 'object'));
  let commanderCards = cards.filter((c) => c.category === 'commander');
  let mainCards = cards.filter((c) => c.category === 'main');
  const sideCards = cards.filter((c) => c.category === 'sideboard');

  // If no card has category 'commander' explicitly set, check commanderName/commanderId
  if (commanderCards.length === 0 && (deck.commanderName || deck.commanderId)) {
    const matchingIdx = mainCards.findIndex(
      (c) =>
        (deck.commanderId && c.scryfallId === deck.commanderId) ||
        (deck.commanderName &&
          (c?.name || '').toLowerCase().trim() === String(deck.commanderName).toLowerCase().trim())
    );
    if (matchingIdx !== -1) {
      commanderCards = [mainCards[matchingIdx]];
      mainCards = mainCards.filter((_, idx) => idx !== matchingIdx);
    }
  }

  // Aggregate mainboard cards
  const mainMap = new Map<string, number>();
  for (const c of mainCards) {
    if (!c || !c.name || c.category === 'maybeboard') continue;
    const name = getCardApiName(c);
    if (!name) continue;
    mainMap.set(name, (mainMap.get(name) || 0) + (c.quantity || 1));
  }

  // Aggregate sideboard & commander cards
  const sideMap = new Map<string, number>();
  // Commanders first in sideboard
  for (const c of commanderCards) {
    if (!c || !c.name) continue;
    const name = getCardApiName(c);
    if (!name) continue;
    sideMap.set(name, (sideMap.get(name) || 0) + (c.quantity || 1));
  }
  for (const c of sideCards) {
    if (!c || !c.name || c.category === 'maybeboard') continue;
    const name = getCardApiName(c);
    if (!name) continue;
    sideMap.set(name, (sideMap.get(name) || 0) + (c.quantity || 1));
  }

  const lines: string[] = [];
  for (const [name, qty] of mainMap.entries()) {
    lines.push(`${qty} ${name}`);
  }

  if (sideMap.size > 0) {
    lines.push('');
    lines.push('Sideboard');
    for (const [name, qty] of sideMap.entries()) {
      lines.push(`${qty} ${name}`);
    }
  }

  return lines.join('\n');
}

/**
 * Formats HTTP API error responses without dumping raw nginx/Cloudflare HTML pages.
 */
function formatApiErrorText(status: number, rawText: string, fallback: string): string {
  const trimmed = typeof rawText === 'string' ? rawText.trim() : '';
  if (!trimmed) {
    return `HTTP ${status}: ${fallback}`;
  }
  const looksLikeHtml =
    /^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b|<center\b)/i.test(trimmed) ||
    trimmed.includes('</html>');
  if (looksLikeHtml) {
    const titleMatch = trimmed.match(/<title>([^<]+)<\/title>/i);
    const title = titleMatch?.[1]?.trim();
    if (title) {
      return `HTTP ${status}: ${title} (temporary upstream error)`;
    }
    return `HTTP ${status}: ${fallback} (temporary upstream error)`;
  }
  const condensed = trimmed.replace(/\s+/g, ' ');
  return `HTTP ${status}: ${condensed.length > 220 ? condensed.slice(0, 220) + '...' : condensed}`;
}

/**
 * Unwraps and cleans raw diff output from /mtgtools/comparefiles, handling
 * potential JSON wrapping, escaped newlines, and surrounding quotes.
 */
export function cleanRawDiff(raw: string): string {
  if (raw == null) return '';
  let str = String(raw).trim();

  // Strip UTF-8 BOM if present
  if (str.charCodeAt(0) === 0xFEFF) {
    str = str.slice(1).trim();
  }

  if (
    (str.startsWith('{') && str.endsWith('}')) ||
    (str.startsWith('"') && str.endsWith('"')) ||
    (str.startsWith('[') && str.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(str);
      if (typeof parsed === 'string') {
        str = parsed;
      } else if (parsed && typeof parsed === 'object') {
        // Detect backend failure payload
        if (parsed.success === false) {
          throw new Error(parsed.fileInfo || parsed.message || 'Compare Decks Failed on backend');
        }
        const extracted =
          parsed.deckDifferences ??
          parsed.result ??
          parsed.diff ??
          parsed.data ??
          parsed.output ??
          parsed.text ??
          parsed.fileInfo;
        if (typeof extracted === 'string') {
          str = extracted;
        } else if (extracted != null) {
          str = String(extracted);
        }
      }
    } catch (e: any) {
      if (e.message && e.message.includes('Compare Decks Failed')) {
        throw e;
      }
      // not JSON or other parse error, keep as is
    }
  }

  str = typeof str === 'string' ? str : String(str ?? '');

  // Handle literal escaped newlines (e.g. \r\n or \n from JSON responses)
  if (str.includes('\\n')) {
    str = str.split('\\r\\n').join('\n').split('\\n').join('\n').split('\\r').join('\n');
  }
  if ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    str = str.slice(1, -1);
  }

  return str.trim();
}

/**
 * Deterministic client-side comparison diff generator used when /mtgtools/comparefiles
 * is temporarily unavailable (e.g., 502 Bad Gateway / network outage).
 */
function generateLocalDeckComparisonDiff(
  firstFileContent: string,
  secondFileContent: string,
  deckName?: string
): string {
  const parseList = (content: string): Map<string, { name: string; qty: number }> => {
    const map = new Map<string, { name: string; qty: number }>();
    const lines = String(content || '').split(/\r?\n/);
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || /^(?:sideboard|commander|mainboard|deck|maybeboard)\s*:?$/i.test(trimmed)) {
        continue;
      }
      const match = trimmed.match(/^(\d+)\s*x?\s+(.+)$/i);
      const qty = match ? parseInt(match[1], 10) : 1;
      const name = (match ? match[2] : trimmed).trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.qty += qty;
      } else {
        map.set(key, { name, qty });
      }
    }
    return map;
  };

  const baseMap = parseList(firstFileContent);
  const targetMap = parseList(secondFileContent);

  const cuts: { quantity: number; name: string }[] = [];
  const adds: { quantity: number; name: string }[] = [];

  for (const [key, baseEntry] of baseMap.entries()) {
    const targetEntry = targetMap.get(key);
    const targetQty = targetEntry ? targetEntry.qty : 0;
    if (baseEntry.qty > targetQty) {
      cuts.push({ quantity: baseEntry.qty - targetQty, name: baseEntry.name });
    }
  }

  for (const [key, targetEntry] of targetMap.entries()) {
    const baseEntry = baseMap.get(key);
    const baseQty = baseEntry ? baseEntry.qty : 0;
    if (targetEntry.qty > baseQty) {
      adds.push({ quantity: targetEntry.qty - baseQty, name: targetEntry.name });
    }
  }

  cuts.sort((a, b) => (a?.name || '').localeCompare(b?.name || ''));
  adds.sort((a, b) => (a?.name || '').localeCompare(b?.name || ''));

  const lines: string[] = [`[deck=${deckName || 'Deck Comparison'}]`];
  lines.push('CUTS');
  if (cuts.length > 0) {
    cuts.forEach((c) => lines.push(`${c.quantity} ${c.name}`));
  }
  lines.push('');
  lines.push('ADDS');
  if (adds.length > 0) {
    adds.forEach((c) => lines.push(`${c.quantity} ${c.name}`));
  }
  lines.push('[/deck]');
  return lines.join('\n');
}

/**
 * Calls remote C# API POST /mtgtools/comparefiles to compare two deck iterations.
 * The endpoint expects multipart/form-data with key "files" containing 2 .txt files:
 * - files[0]: Base / older deck iteration
 * - files[1]: Target / newer deck iteration
 *
 * Returns the raw diff output from the C# backend (e.g. [deck] ... CUTS ... ADDS ... [/deck]).
 */
export async function compareDeckFilesApi(
  firstFileContent: string,
  secondFileContent: string,
  firstFileName: string = 'iteration_a.txt',
  secondFileName: string = 'iteration_b.txt',
  commander?: string
): Promise<string> {
  const baseUrl = getApiBaseUrl();
  const query = commander && commander.trim() ? `?commander=${encodeURIComponent(commander.trim())}` : '';

  const candidates: string[] = [];
  const isLocalDev =
    typeof window !== 'undefined' &&
    window.location &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  if (isLocalDev) {
    candidates.push(`/mtgtools/comparefiles${query}`);
  }
  if (baseUrl) {
    candidates.push(`${baseUrl.replace(/\/+$/, '')}/mtgtools/comparefiles${query}`);
  }
  if (!candidates.some((c) => c.startsWith('/mtgtools/comparefiles'))) {
    candidates.push(`/mtgtools/comparefiles${query}`);
  }

  const buildFormData = () => {
    const fd = new FormData();
    fd.append(
      'files',
      new Blob([firstFileContent], { type: 'text/plain' }),
      firstFileName.endsWith('.txt') ? firstFileName : `${firstFileName}.txt`
    );
    fd.append(
      'files',
      new Blob([secondFileContent], { type: 'text/plain' }),
      secondFileName.endsWith('.txt') ? secondFileName : `${secondFileName}.txt`
    );
    if (commander && commander.trim()) {
      fd.append('commander', commander.trim());
    }
    return fd;
  };

  const safeFirstContent = typeof firstFileContent === 'string' ? firstFileContent : String(firstFileContent ?? '');
  const safeSecondContent = typeof secondFileContent === 'string' ? secondFileContent : String(secondFileContent ?? '');
  const safeFirstName = (typeof firstFileName === 'string' && firstFileName.trim()) ? firstFileName.trim() : 'version1.txt';
  const safeSecondName = (typeof secondFileName === 'string' && secondFileName.trim()) ? secondFileName.trim() : 'version2.txt';

  const start = performance.now();
  console.groupCollapsed('[DeckService] ⚖️ Calling /mtgtools/comparefiles');
  console.log('[DeckService] File 1:', safeFirstName, 'Length:', safeFirstContent.length);
  console.log('[DeckService] File 2:', safeSecondName, 'Length:', safeSecondContent.length);
  if (commander) console.log('[DeckService] Commander parameter:', commander);

  let lastError: any = null;

  for (const targetUrl of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        console.log(`[DeckService] Attempting comparison request via: ${targetUrl}${attempt > 0 ? ' (retry)' : ''}`);
        const res = await fetch(targetUrl, {
          method: 'POST',
          body: buildFormData(),
        });

        if (!res.ok) {
          const errorText = await res.text().catch(() => '');
          const cleanErrMsg = formatApiErrorText(res.status, errorText, res.statusText || 'Compare Decks Failed');
          console.warn(`[DeckService] ⚠️ ${targetUrl} returned ${cleanErrMsg}`);
          const err = new Error(cleanErrMsg);
          lastError = err;
          if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 350));
            continue;
          }
          break;
        }

        // Read response body robustly (supports Results.File, application/txt, octet-stream, and plain text)
        let rawOutput = '';
        try {
          const buffer = await res.arrayBuffer();
          rawOutput = new TextDecoder('utf-8').decode(buffer);
        } catch {
          rawOutput = await res.text();
        }

        if (rawOutput.charCodeAt(0) === 0xfeff) {
          rawOutput = rawOutput.slice(1);
        }

        const diffOutput = cleanRawDiff(rawOutput);
        const durationMs = Math.round(performance.now() - start);
        console.log(`[DeckService] ✅ Comparison received (${durationMs}ms), length: ${diffOutput.length}`);
        console.groupEnd();
        return diffOutput;
      } catch (err: any) {
        console.warn(`[DeckService] ⚠️ Failed comparison attempt at ${targetUrl}:`, err?.message || err);
        lastError = err;
        break;
      }
    }
  }

  const durationMs = Math.round(performance.now() - start);
  console.warn(`[DeckService] ⚠️ Remote comparison unavailable (${durationMs}ms):`, lastError?.message || lastError);
  console.groupEnd();

  const isNetworkFailure =
    lastError?.name === 'TypeError' ||
    lastError?.message?.includes('Failed to fetch') ||
    lastError?.message?.includes('NetworkError');

  if (isNetworkFailure) {
    throw new Error(
      `Unable to reach MTG API server (${candidates.join(', ')}).`
    );
  }

  throw lastError || new Error('Failed to compare deck iterations via /mtgtools/comparefiles');
}

/**
 * Formats the raw diff output from /mtgtools/comparefiles into a structured
 * Deck Summary text block and parsed data model.
 */
export function formatDeckSummaryTextBlock(
  rawDiff: string,
  options?: {
    deckName?: string;
    versionAName?: string;
    versionBName?: string;
    commander?: string;
  }
): DeckComparisonSummaryResult {
  const cleanedDiff = cleanRawDiff(rawDiff) || '';
  const lines = (typeof cleanedDiff === 'string' ? cleanedDiff : '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let currentSection: 'CUTS' | 'ADDS' | '' = '';
  const cutCards: { quantity: number; name: string }[] = [];
  const addedCards: { quantity: number; name: string }[] = [];

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (/^(?:CUTS?|CARDS?\s+CUT|REMOVED?|CARDS?\s+REMOVED?|DELETIONS?)(?:\s*[:(]|\b)/i.test(upper)) {
      currentSection = 'CUTS';
      continue;
    }
    if (/^(?:ADDS?|CARDS?\s+ADDED?|ADDED?|INSERTIONS?)(?:\s*[:(]|\b)/i.test(upper)) {
      currentSection = 'ADDS';
      continue;
    }

    if (line.startsWith('[/') || line.startsWith('[deck')) {
      continue;
    }

    let effectiveSection = currentSection;
    if (line.startsWith('-') || line.startsWith('–') || line.startsWith('—')) {
      effectiveSection = 'CUTS';
    } else if (line.startsWith('+')) {
      effectiveSection = 'ADDS';
    }

    const match = line.match(/^[-+*•]?\s*(\d+)\s*x?\s+(.+)$/i);
    if (match) {
      const qty = parseInt(match[1], 10);
      let name = match[2].trim();
      name = name.replace(/^\[card\]/i, '').replace(/\[\/card\]$/i, '').trim();
      name = name.replace(/^["']/, '').replace(/["']$/, '').trim();

      if (effectiveSection === 'CUTS') {
        cutCards.push({ quantity: qty, name });
      } else if (effectiveSection === 'ADDS') {
        addedCards.push({ quantity: qty, name });
      }
    } else if (effectiveSection && !line.startsWith('[') && !line.startsWith('=')) {
      let name = line.replace(/^[-+*•]\s*/, '').trim();
      name = name.replace(/^\[card\]/i, '').replace(/\[\/card\]$/i, '').trim();
      if (name) {
        if (effectiveSection === 'CUTS') {
          cutCards.push({ quantity: 1, name });
        } else if (effectiveSection === 'ADDS') {
          addedCards.push({ quantity: 1, name });
        }
      }
    }
  }

  const cutsCount = cutCards.reduce((acc, c) => acc + c.quantity, 0);
  const addsCount = addedCards.reduce((acc, c) => acc + c.quantity, 0);
  const netChange = addsCount - cutsCount;

  const deckTitle = options?.deckName || 'MTG Deck';
  const verA = options?.versionAName || 'Base Version';
  const verB = options?.versionBName || 'Target Version';
  const nowStr = new Date().toLocaleString();

  const cutsFormatted =
    cutCards.length > 0
      ? cutCards.map((c) => `- ${c.quantity} ${c.name}`).join('\n')
      : '(No cards cut)';

  const addsFormatted =
    addedCards.length > 0
      ? addedCards.map((c) => `+ ${c.quantity} ${c.name}`).join('\n')
      : '(No cards added)';

  const netStr =
    netChange > 0
      ? `+${netChange} cards`
      : netChange < 0
      ? `${netChange} cards`
      : '0 cards (even)';

  const summaryTextBlock = [
    '==================================================',
    `DECK COMPARISON: ${deckTitle}`,
    `Baseline:   ${verA}`,
    `Comparison: ${verB}`,
    `Generated:  ${nowStr}`,
    '==================================================',
    '',
    'CHANGE OVERVIEW:',
    `• Cards Added: +${addsCount}`,
    `• Cards Cut:   -${cutsCount}`,
    `• Net Change:  ${netStr}`,
    '',
    '--------------------------------------------------',
    `CUTS (${cutsCount} total):`,
    cutsFormatted,
    '',
    '--------------------------------------------------',
    `ADDS (${addsCount} total):`,
    addsFormatted,
    '==================================================',
  ].join('\n');

  return {
    rawApiOutput: cleanedDiff,
    diffText: cleanedDiff,
    summaryTextBlock,
    cutsCount,
    addsCount,
    netChange,
    cutCards,
    addedCards,
  };
}

/**
 * Compare two deck iterations via C# API POST /mtgtools/comparefiles
 * and return the structured Deck Summary result including text block.
 */
export async function compareDeckIterationsWithApi(
  iterationA: Deck | DeckHistoryItem | DeckCard[] | string,
  iterationB: Deck | DeckHistoryItem | DeckCard[] | string,
  options?: {
    deckName?: string;
    versionAName?: string;
    versionBName?: string;
    commander?: string;
  }
): Promise<DeckComparisonSummaryResult> {
  const contentA = formatCardsForApiComparison(iterationA);
  const contentB = formatCardsForApiComparison(iterationB);

  const safeNameA = (options?.versionAName || 'iteration_a').replace(/[^a-zA-Z0-9_-]+/g, '_');
  const safeNameB = (options?.versionBName || 'iteration_b').replace(/[^a-zA-Z0-9_-]+/g, '_');

  // Auto-detect or use explicit commander parameter
  const resolvedCommander =
    options?.commander ||
    (typeof iterationB === 'object' && iterationB !== null ? (iterationB as any).commanderName : undefined) ||
    (typeof iterationA === 'object' && iterationA !== null ? (iterationA as any).commanderName : undefined) ||
    (() => {
      const cardsB = Array.isArray(iterationB) ? iterationB : (iterationB as any)?.cards;
      if (Array.isArray(cardsB)) {
        const cmdrCard = cardsB.find((c: any) => c.category === 'commander');
        if (cmdrCard?.name) return cmdrCard.name;
      }
      const cardsA = Array.isArray(iterationA) ? iterationA : (iterationA as any)?.cards;
      if (Array.isArray(cardsA)) {
        const cmdrCard = cardsA.find((c: any) => c.category === 'commander');
        if (cmdrCard?.name) return cmdrCard.name;
      }
      return undefined;
    })();

  let rawDiff = '';
  try {
    rawDiff = await compareDeckFilesApi(contentA, contentB, `${safeNameA}.txt`, `${safeNameB}.txt`, resolvedCommander);
  } catch (err: any) {
    console.warn('[DeckService] ⚠️ Falling back to local deck comparison after remote error:', err?.message || err);
    rawDiff = generateLocalDeckComparisonDiff(contentA, contentB, options?.deckName);
  }
  return formatDeckSummaryTextBlock(rawDiff, options);
}

export const compareDecks = compareDeckIterationsWithApi;
export const CompareDecks = compareDeckIterationsWithApi;

async function fetchRemoteBindersResult(): Promise<{ ok: boolean; binders: Binder[] }> {
  const start = performance.now();
  console.groupCollapsed(`[DeckService] 📡 Fetching binders`);

  try {
    const res = await apiFetch('/deckbuilder/binders');
    const durationMs = Math.round(performance.now() - start);

    console.log(`[DeckService] Response status: ${res.status} ${res.statusText} (${durationMs}ms)`);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[DeckService] ⚠️ getRemoteBinders returned HTTP ${res.status}:`, errText);
      console.groupEnd();
      return { ok: false, binders: [] };
    }

    const rawText = await res.text();
    let data: any;
    try {
      data = JSON.parse(rawText);
    } catch (parseErr) {
      console.error('[DeckService] ❌ Failed to parse binder JSON response:', parseErr, { rawTextPreview: rawText.slice(0, 300) });
      console.groupEnd();
      return { ok: false, binders: [] };
    }

    if (!Array.isArray(data)) {
      console.warn('[DeckService] ⚠️ getRemoteBinders returned non-array payload:', data);
      console.groupEnd();
      return { ok: false, binders: [] };
    }

    const normalizedBinders: Binder[] = data
      .filter((b: any) => b && typeof b === 'object')
      .map((b: any) => ({
        ...b,
        id: b.id || b.Id || b.binderId || b.BinderId || '',
        name: (typeof b.name === 'string' && b.name) ? b.name : ((typeof b.Name === 'string' && b.Name) ? b.Name : 'Untitled Binder'),
        description: b.description ?? b.Description,
        coverCardUrl: b.coverCardUrl ?? b.CoverCardUrl,
        createdAt: parseTimestamp(b.createdAt ?? b.CreatedAt),
        updatedAt: parseTimestamp(b.updatedAt ?? b.UpdatedAt),
        cards: (Array.isArray(b.cards ?? b.Cards) ? (b.cards ?? b.Cards).filter((c: any) => c && typeof c === 'object').map(normalizeBinderCard) : []),
      }));

    console.log(`[DeckService] ✅ Loaded ${normalizedBinders.length} binder(s) from server (${durationMs}ms):`, normalizedBinders.map((b: any) => ({
      id: b.id,
      name: b.name,
      cardCount: Array.isArray(b.cards) ? b.cards.reduce((sum: number, c: any) => sum + (c?.quantity || 1), 0) : 0,
      vaultId: (b as any).vaultId ?? '(none/null)',
      userId: (b as any).userId ?? '(none/null)',
    })));

    console.groupEnd();
    return { ok: true, binders: normalizedBinders };
  } catch (err) {
    const durationMs = Math.round(performance.now() - start);
    console.warn(`[DeckService] ⚠️ Network/Fetch error in getRemoteBinders (${durationMs}ms):`, err);
    console.groupEnd();
    return { ok: false, binders: [] };
  }
}

export async function getRemoteBinders(): Promise<Binder[]> {
  const result = await fetchRemoteBindersResult();
  return result.binders;
}

/**
 * Save/upsert binder to remote C# API (POST /deckbuilder/binders)
 */
export async function saveRemoteBinder(binder: Binder): Promise<boolean> {
  const preparedCards = (binder.cards || []).map((c) => {
    const typeLine = c.type_line || (c as any).typeLine || (c as any).TypeLine || '';
    const manaCost = c.mana_cost || (c as any).manaCost || (c as any).ManaCost || '';
    const setName = c.setName || c.set_name || (c as any).SetName || '';
    const collectorNumber = String(c.collectorNumber || c.collector_number || (c as any).CollectorNumber || '');
    const colorIdentity = (Array.isArray(c.color_identity) && c.color_identity.length > 0)
      ? c.color_identity
      : (Array.isArray(c.colorIdentity) && c.colorIdentity.length > 0)
        ? c.colorIdentity
        : [];
    const colors = Array.isArray(c.colors) ? c.colors : [];

    // Lean DTO matching backend BinderCardDto (omits massive oracle_text and redundant casing)
    return {
      id: c.id,
      cardId: c.id,
      binderId: binder.id,
      scryfallId: c.scryfallId || '',
      name: c.name,
      set: (c.set || '').toLowerCase(),
      setName,
      collectorNumber,
      quantity: c.quantity || 1,
      isFoil: Boolean(c.isFoil),
      condition: c.condition || 'NM',
      cmc: c.cmc || 0,
      manaCost,
      typeLine,
      colors,
      colorIdentity,
      rarity: c.rarity || 'common',
      currentPriceUsd: c.currentPriceUsd,
      acquiredPrice: c.acquiredPrice,
      addedAt: c.addedAt || Date.now(),
      notes: c.notes || undefined,
    };
  });

  const preparedBinder = {
    ...binder,
    cards: preparedCards,
  };

  const start = performance.now();
  console.log(`[DeckService] 💾 Saving binder "${binder.name}" (${binder.id})...`, {
    binderId: binder.id,
    name: binder.name,
    cardCount: preparedCards.reduce((sum, c) => sum + (c.quantity || 1), 0),
  });

  try {
    const res = await apiFetch('/deckbuilder/binders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(preparedBinder),
    });
    const durationMs = Math.round(performance.now() - start);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error(`[DeckService] ❌ Failed to save binder: HTTP ${res.status} ${res.statusText} (${durationMs}ms)`, {
        errorBody: errText,
        binderId: binder.id,
      });
      return false;
    }
    console.log(`[DeckService] ✅ Successfully saved binder "${binder.name}" (${durationMs}ms)`);
    return true;
  } catch (err) {
    console.error('[DeckService] ❌ Error saving remote binder:', err);
    return false;
  }
}

/**
 * Delete binder from remote C# API (DELETE /deckbuilder/binders/{id})
 */
export async function deleteRemoteBinder(binderId: string): Promise<boolean> {
  const start = performance.now();
  console.log(`[DeckService] 🗑️ Deleting binder ${binderId}...`);

  try {
    const res = await apiFetch(`/deckbuilder/binders/${encodeURIComponent(binderId)}`, {
      method: 'DELETE',
    });
    const durationMs = Math.round(performance.now() - start);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error(`[DeckService] ❌ Failed to delete binder: HTTP ${res.status} ${res.statusText} (${durationMs}ms)`, {
        errorBody: errText,
        binderId,
      });
      return false;
    }
    console.log(`[DeckService] ✅ Successfully deleted binder ${binderId} (${durationMs}ms)`);
    return true;
  } catch (err) {
    console.error('[DeckService] ❌ Error deleting remote binder:', err);
    return false;
  }
}

// ============================================================================
// Reactive In-Memory Store & State Manager (DeckService)
// ============================================================================

/**
 * Deck & Collection Service
 * Maintains reactive in-memory state and syncs directly with remote C# Web API.
 */
/**
 * Calls remote C# API GET /mtgtools/getbbcode to retrieve generated BBCode markup.
 * @param color The MTG color or color combination name (e.g. 'Izzet', 'Esper', 'White', 'Colorless')
 * @param bbCodeType 1 = DeckUpdate, 2 = SetReviews, 3 = GameSummary
 */
export async function getRemoteBBCode(color: string, bbCodeType: number = 3): Promise<string> {
  let res = await apiFetch('/mtgtools/getbbcode', {
    method: 'GET',
    query: { color, bbCodeType },
  });

  if (!res.ok && (res.status === 502 || res.status === 503 || res.status === 504)) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    res = await apiFetch('/mtgtools/getbbcode', {
      method: 'GET',
      query: { color, bbCodeType },
    });
  }

  if (!res.ok) {
    const errorText = await res.text().catch(() => '');
    throw new Error(formatApiErrorText(res.status, errorText, res.statusText || 'Failed to fetch BBCode'));
  }

  let text = await res.text();
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed === 'string') text = parsed;
  } catch {
    // raw string
  }
  return text;
}

export class DeckService {
  private static statusListeners: Set<(status: SyncStatus, error?: string) => void> = new Set();
  private static currentStatus: SyncStatus = 'syncing';
  private static deckListeners: Set<(decks: Deck[]) => void> = new Set();
  private static colListeners: Set<(cards: CollectionCard[]) => void> = new Set();
  private static binderListeners: Set<(binders: Binder[]) => void> = new Set();
  private static bindersLoadingListeners: Set<(loading: boolean) => void> = new Set();

  private static inMemoryDecks: Deck[] = [];
  private static inMemoryBinders: Binder[] = [];
  private static lastSyncedRemoteBinders: Map<string, Binder> = new Map();
  private static inMemoryDeckHistory: Map<string, DeckHistoryItem[]> = new Map();
  private static historySnapshotCache: Map<string, DeckHistoryItem> = new Map();
  private static historyCleanupInFlight: Map<string, Promise<{ history: DeckHistoryItem[]; removedCount: number }>> = new Map();
  private static lastSaveOutcome: Map<string, 'saved_with_snapshot' | 'saved_no_snapshot' | 'no_changes' | 'failed'> = new Map();
  private static hasInitialized = false;
  private static bindersLoadedFromDb = false;
  private static bindersLoading = false;
  private static syncInFlight: Promise<void> | null = null;
  private static quietBinderRefreshInFlight: Promise<void> | null = null;
  private static lastQuietBinderRefreshAt = 0;
  private static lastAuthUserKey: string | null = null;

  private static unsavedDeckIds: Set<string> = new Set();
  private static unsavedListeners: Set<(unsavedIds: Set<string>) => void> = new Set();
  private static lastSavedDecks: Map<string, Deck> = new Map();

  private static cachedFlatCollection: CollectionCard[] | null = null;
  private static decksCachePersistTimer: ReturnType<typeof setTimeout> | null = null;
  private static bindersCachePersistTimer: ReturnType<typeof setTimeout> | null = null;
  private static binderRemoteSaveTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private static binderRemoteSaveInFlight: Set<string> = new Set();
  private static binderRemoteSaveQueued: Set<string> = new Set();
  private static binderSaveState: 'idle' | 'saving' | 'saved' | 'error' = 'idle';
  private static binderSaveStateListeners: Set<(state: 'idle' | 'saving' | 'saved' | 'error') => void> = new Set();
  private static binderSavedResetTimer: ReturnType<typeof setTimeout> | null = null;
  private static hasUnloadFlushListener = false;
  private static hasCrossTabSyncListeners = false;
  private static binderBroadcastChannel: BroadcastChannel | null = null;
  private static readonly TAB_ID = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  private static setBindersLoading(loading: boolean) {
    if (this.bindersLoading === loading) return;
    this.bindersLoading = loading;
    this.bindersLoadingListeners.forEach((fn) => fn(loading));
  }

  public static isBindersLoading(): boolean {
    return this.bindersLoading;
  }

  public static hasLoadedBindersFromDb(): boolean {
    return this.bindersLoadedFromDb;
  }

  public static onBindersLoadingChange(callback: (loading: boolean) => void): () => void {
    this.bindersLoadingListeners.add(callback);
    callback(this.bindersLoading);
    return () => this.bindersLoadingListeners.delete(callback);
  }

  private static getCacheKey(type: 'decks' | 'binders'): string {
    const user = AuthService.getCurrentUser();
    const id = user?.userId || user?.username || 'guest';
    return `mtg_cached_${type}_${id}`;
  }

  private static loadCachedBindersForOffline(): Binder[] {
    if (typeof window === 'undefined') return [];
    try {
      const bindersKey = this.getCacheKey('binders');
      const rawBinders = localStorage.getItem(bindersKey);
      if (!rawBinders) return [];
      const parsedB = JSON.parse(rawBinders);
      if (!Array.isArray(parsedB)) return [];
      return parsedB
        .filter((b: any) => Boolean(b && typeof b === 'object'))
        .map((b: any) => ({
          ...b,
          cards: (Array.isArray(b.cards) ? b.cards : []).filter(Boolean).map(normalizeBinderCard),
        }))
        .filter((b: Binder) => !(b.id === 'binder-main' && (!b.cards || b.cards.length === 0)));
    } catch {
      return [];
    }
  }

  private static loadCachedState() {
    if (typeof window === 'undefined') return;
    try {
      const decksKey = this.getCacheKey('decks');
      const rawDecks = localStorage.getItem(decksKey);
      if (rawDecks && this.inMemoryDecks.length === 0) {
        const parsed = JSON.parse(rawDecks);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const validParsed = parsed.filter((d: any) => Boolean(d && typeof d === 'object'));
          console.log(`[DeckService] ⚡ Loaded ${validParsed.length} cached deck(s) from localStorage.`);
          this.inMemoryDecks = validParsed.map(normalizeDeck).filter(Boolean);
          for (const d of this.inMemoryDecks) {
            if (d?.id && !this.lastSavedDecks.has(d.id)) {
              this.lastSavedDecks.set(d.id, JSON.parse(JSON.stringify(d)));
            }
          }
        }
      }
      // Note: Binders are preloaded directly from the remote DB on startup rather than
      // hydrated up front from localStorage, so removed/placeholder binders never flash.
    } catch (e) {
      console.warn('[DeckService] Error reading cached library:', e);
    }
  }

  public static persistDecksToCache(decks: Deck[]) {
    if (typeof window === 'undefined') return;
    if (this.decksCachePersistTimer) {
      clearTimeout(this.decksCachePersistTimer);
      this.decksCachePersistTimer = null;
    }
    try {
      const key = this.getCacheKey('decks');
      localStorage.setItem(key, JSON.stringify(decks));
    } catch {}
  }

  private static scheduleDecksCachePersist(delayMs: number = 400) {
    if (typeof window === 'undefined') return;
    this.ensureUnloadFlushListener();
    if (this.decksCachePersistTimer) {
      clearTimeout(this.decksCachePersistTimer);
    }
    this.decksCachePersistTimer = setTimeout(() => {
      this.decksCachePersistTimer = null;
      this.persistDecksToCache(this.inMemoryDecks);
    }, delayMs);
  }

  public static persistBindersToCache(binders: Binder[]) {
    if (typeof window === 'undefined') return;
    if (this.bindersCachePersistTimer) {
      clearTimeout(this.bindersCachePersistTimer);
      this.bindersCachePersistTimer = null;
    }
    try {
      const key = this.getCacheKey('binders');
      localStorage.setItem(key, JSON.stringify(binders));
    } catch {}
  }

  private static scheduleBindersCachePersist(delayMs: number = 350) {
    if (typeof window === 'undefined') return;
    this.ensureUnloadFlushListener();
    if (this.bindersCachePersistTimer) {
      clearTimeout(this.bindersCachePersistTimer);
    }
    this.bindersCachePersistTimer = setTimeout(() => {
      this.bindersCachePersistTimer = null;
      this.persistBindersToCache(this.inMemoryBinders);
    }, delayMs);
  }

  private static setBinderSaveState(state: 'idle' | 'saving' | 'saved' | 'error') {
    if (this.binderSavedResetTimer) {
      clearTimeout(this.binderSavedResetTimer);
      this.binderSavedResetTimer = null;
    }
    if (this.binderSaveState !== state) {
      this.binderSaveState = state;
      this.binderSaveStateListeners.forEach((fn) => fn(state));
    }
    if (state === 'saved') {
      this.binderSavedResetTimer = setTimeout(() => {
        this.binderSavedResetTimer = null;
        if (this.binderSaveState === 'saved') {
          this.binderSaveState = 'idle';
          this.binderSaveStateListeners.forEach((fn) => fn('idle'));
        }
      }, 2500);
    }
  }

  public static onBinderSaveStateChange(
    callback: (state: 'idle' | 'saving' | 'saved' | 'error') => void
  ): () => void {
    this.binderSaveStateListeners.add(callback);
    callback(this.binderSaveState);
    return () => this.binderSaveStateListeners.delete(callback);
  }

  public static async flushPendingBinderSaves(): Promise<void> {
    if (this.bindersCachePersistTimer) {
      clearTimeout(this.bindersCachePersistTimer);
      this.bindersCachePersistTimer = null;
      this.persistBindersToCache(this.inMemoryBinders);
    }
    const pendingIds = Array.from(this.binderRemoteSaveTimers.keys());
    const promises: Promise<void>[] = [];
    for (const id of pendingIds) {
      const timer = this.binderRemoteSaveTimers.get(id);
      if (timer) clearTimeout(timer);
      this.binderRemoteSaveTimers.delete(id);
      promises.push(this.flushRemoteBinderSave(id));
    }
    if (promises.length > 0) {
      await Promise.all(promises);
    }
  }

  private static cloneBinderSnapshot(binder: Binder): Binder {
    return JSON.parse(JSON.stringify(binder));
  }

  private static hasPendingBinderSave(binderId: string): boolean {
    return (
      this.binderRemoteSaveTimers.has(binderId) ||
      this.binderRemoteSaveInFlight.has(binderId) ||
      this.binderRemoteSaveQueued.has(binderId)
    );
  }

  private static getBinderCardIdentityKey(c: CollectionCard): string {
    const scry = (c.scryfallId || '').trim().toLowerCase();
    const set = (c.set || '').trim().toLowerCase();
    const num = String(c.collectorNumber || c.collector_number || '')
      .trim()
      .toLowerCase()
      .replace(/^0+([0-9]+[a-z]?)$/i, '$1');
    const foil = Boolean(c.isFoil) ? '1' : '0';
    const cond = (c.condition || 'NM').toUpperCase();
    if (scry) return `scry:${scry}:${foil}:${cond}`;
    if (set && num) return `print:${set}:${num}:${foil}:${cond}`;
    return `name:${(c.name || '').trim().toLowerCase()}:${set}:${foil}:${cond}`;
  }

  private static areBinderCardsEqual(a: CollectionCard, b: CollectionCard): boolean {
    if (a === b) return true;
    return (
      (a.quantity || 1) === (b.quantity || 1) &&
      Boolean(a.isFoil) === Boolean(b.isFoil) &&
      (a.condition || 'NM') === (b.condition || 'NM') &&
      (a.scryfallId || '').toLowerCase() === (b.scryfallId || '').toLowerCase() &&
      (a.set || '').toLowerCase() === (b.set || '').toLowerCase() &&
      String(a.collectorNumber || a.collector_number || '').trim().toLowerCase() ===
        String(b.collectorNumber || b.collector_number || '').trim().toLowerCase() &&
      (a.notes || '') === (b.notes || '') &&
      (a.acquiredPrice ?? null) === (b.acquiredPrice ?? null) &&
      (a.currentPriceUsd ?? null) === (b.currentPriceUsd ?? null)
    );
  }

  private static haveBindersChanged(a: Binder, b: Binder): boolean {
    if ((a.name || '') !== (b.name || '')) return true;
    if ((a.description || '') !== (b.description || '')) return true;
    if ((a.coverCardUrl || '') !== (b.coverCardUrl || '')) return true;
    const cardsA = a.cards || [];
    const cardsB = b.cards || [];
    if (cardsA.length !== cardsB.length) return true;
    const mapB = new Map<string, CollectionCard>();
    for (const c of cardsB) {
      mapB.set(c.id, c);
    }
    for (const cA of cardsA) {
      const cB = mapB.get(cA.id);
      if (!cB || !this.areBinderCardsEqual(cA, cB)) return true;
    }
    return false;
  }

  private static mergeBinderCardsThreeWay(
    baseCards: CollectionCard[],
    localCards: CollectionCard[],
    remoteCards: CollectionCard[],
    options?: { unknownBase?: boolean }
  ): CollectionCard[] {
    const unknownBase = Boolean(options?.unknownBase);
    const baseById = new Map<string, CollectionCard>();
    if (!unknownBase) {
      for (const c of baseCards) baseById.set(c.id, c);
    }

    const localById = new Map<string, CollectionCard>();
    for (const c of localCards) localById.set(c.id, c);

    const localNewByIdentity = new Map<string, CollectionCard[]>();
    for (const c of localCards) {
      if (!baseById.has(c.id)) {
        const key = this.getBinderCardIdentityKey(c);
        const list = localNewByIdentity.get(key) || [];
        list.push(c);
        localNewByIdentity.set(key, list);
      }
    }

    const pickField = <K extends keyof CollectionCard>(
      b: CollectionCard,
      l: CollectionCard,
      r: CollectionCard,
      key: K
    ): CollectionCard[K] => {
      const lVal = l[key];
      const bVal = b[key];
      const rVal = r[key];
      if (lVal !== bVal) return lVal;
      if (rVal !== bVal) return rVal;
      return bVal;
    };

    const consumedLocalIds = new Set<string>();
    const merged: CollectionCard[] = [];

    // 1. Walk remote cards (preserves newly added remote cards & remote card updates)
    for (const r of remoteCards) {
      const b = baseById.get(r.id);
      const l = localById.get(r.id);

      if (b) {
        if (l) {
          consumedLocalIds.add(l.id);
          const localChanged = !this.areBinderCardsEqual(l, b);
          const remoteChanged = !this.areBinderCardsEqual(r, b);

          if (!localChanged) {
            merged.push(r);
          } else if (!remoteChanged) {
            merged.push(l);
          } else {
            const baseQty = b.quantity || 1;
            const localDelta = (l.quantity || 1) - baseQty;
            const remoteDelta = (r.quantity || 1) - baseQty;
            const mergedQty = Math.max(1, baseQty + localDelta + remoteDelta);

            merged.push({
              ...r,
              ...l,
              quantity: mergedQty,
              isFoil: pickField(b, l, r, 'isFoil'),
              condition: pickField(b, l, r, 'condition'),
              notes: pickField(b, l, r, 'notes'),
              acquiredPrice: pickField(b, l, r, 'acquiredPrice'),
              currentPriceUsd: pickField(b, l, r, 'currentPriceUsd'),
              scryfallId: pickField(b, l, r, 'scryfallId'),
              set: pickField(b, l, r, 'set'),
              setName: pickField(b, l, r, 'setName'),
              collectorNumber: pickField(b, l, r, 'collectorNumber'),
              collector_number: pickField(b, l, r, 'collector_number'),
              imageUrl: pickField(b, l, r, 'imageUrl'),
            });
          }
        } else {
          // Deleted locally vs base: honor delete if remote didn't modify it; keep remote edit otherwise
          if (!this.areBinderCardsEqual(r, b)) {
            merged.push(r);
          }
        }
      } else {
        // Added remotely (not in base)
        if (l) {
          // Same exact card ID already present locally (e.g. synced via BroadcastChannel) — do NOT double-count
          consumedLocalIds.add(l.id);
          merged.push((l.quantity || 1) !== (r.quantity || 1) || (l.notes || '') !== (r.notes || '') ? l : r);
        } else {
          // Check if local independently added the same printing+finish+condition with a different ID
          const idKey = this.getBinderCardIdentityKey(r);
          const matchingLocalNew = localNewByIdentity.get(idKey);
          const pairedLocal = matchingLocalNew?.find((cand) => !consumedLocalIds.has(cand.id));
          if (pairedLocal) {
            consumedLocalIds.add(pairedLocal.id);
            const rQty = r.quantity || 1;
            const lQty = pairedLocal.quantity || 1;
            merged.push({
              ...r,
              quantity: unknownBase ? Math.max(rQty, lQty) : (rQty + lQty),
              notes: pairedLocal.notes || r.notes,
              acquiredPrice: pairedLocal.acquiredPrice ?? r.acquiredPrice,
              currentPriceUsd: pairedLocal.currentPriceUsd ?? r.currentPriceUsd,
            });
          } else {
            merged.push(r);
          }
        }
      }
    }

    // 2. Walk remaining local cards (new local additions, or locally edited cards deleted remotely)
    for (const l of localCards) {
      if (consumedLocalIds.has(l.id)) continue;
      const b = baseById.get(l.id);
      if (!b) {
        // Added locally in this tab
        merged.push(l);
      } else if (!this.areBinderCardsEqual(l, b)) {
        // Modified locally after remote deleted it — preserve local edit
        merged.push(l);
      }
    }

    return merged;
  }

  private static mergeBinderThreeWay(
    base: Binder,
    local: Binder,
    remote: Binder,
    options?: { unknownBase?: boolean }
  ): Binder {
    const mergedCards = this.mergeBinderCardsThreeWay(
      base.cards || [],
      local.cards || [],
      remote.cards || [],
      options
    );
    const name =
      (local.name || '') !== (base.name || '')
        ? local.name
        : (remote.name || '') !== (base.name || '')
          ? remote.name
          : base.name;
    const description =
      (local.description || '') !== (base.description || '')
        ? local.description
        : (remote.description || '') !== (base.description || '')
          ? remote.description
          : base.description;
    const coverCardUrl =
      (local.coverCardUrl || '') !== (base.coverCardUrl || '')
        ? local.coverCardUrl
        : (remote.coverCardUrl || '') !== (base.coverCardUrl || '')
          ? remote.coverCardUrl
          : base.coverCardUrl;

    return {
      ...remote,
      ...local,
      name,
      description,
      coverCardUrl,
      cards: mergedCards,
      cardCount: mergedCards.reduce((acc, c) => acc + (c.quantity || 1), 0),
      updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0, Date.now()),
    };
  }

  private static getCurrentUserSyncKey(): string {
    const user = AuthService.getCurrentUser();
    return user?.userId || user?.username || 'guest';
  }

  private static broadcastBinderSync(
    payload:
      | { type: 'binder_local_updated' | 'binder_remote_synced'; binder: Binder }
      | { type: 'binder_deleted'; binderId: string }
  ) {
    if (typeof window === 'undefined' || !this.binderBroadcastChannel) return;
    try {
      this.binderBroadcastChannel.postMessage({
        ...payload,
        sourceTabId: this.TAB_ID,
        userKey: this.getCurrentUserSyncKey(),
        timestamp: Date.now(),
      });
    } catch {}
  }

  private static applyIncomingTabBinders(incomingBinders: Binder[], isRemoteConfirmed: boolean) {
    let changed = false;
    const nextBinders = [...this.inMemoryBinders];

    for (const incoming of incomingBinders) {
      if (!incoming?.id) continue;
      // Capture the previous synced baseline BEFORE updating it so pending local edits
      // are diffed against what this tab originally started from, not against incoming itself.
      const prevBase = this.lastSyncedRemoteBinders.get(incoming.id);
      if (isRemoteConfirmed) {
        this.lastSyncedRemoteBinders.set(incoming.id, this.cloneBinderSnapshot(incoming));
      }

      const localIdx = nextBinders.findIndex((b) => b.id === incoming.id);
      if (localIdx === -1) {
        nextBinders.unshift(incoming);
        changed = true;
      } else {
        const localBinder = nextBinders[localIdx];
        if (this.hasPendingBinderSave(incoming.id)) {
          const merged = prevBase
            ? this.mergeBinderThreeWay(prevBase, localBinder, incoming)
            : {
                ...incoming,
                ...localBinder,
                cards: this.mergeBinderCardsThreeWay([], localBinder.cards || [], incoming.cards || [], {
                  unknownBase: true,
                }),
                updatedAt: Math.max(localBinder.updatedAt || 0, incoming.updatedAt || 0),
              };
          merged.cardCount = (merged.cards || []).reduce((acc, c) => acc + (c.quantity || 1), 0);
          if (this.haveBindersChanged(localBinder, merged)) {
            nextBinders[localIdx] = merged;
            changed = true;
          }
        } else if (this.haveBindersChanged(localBinder, incoming)) {
          nextBinders[localIdx] = incoming;
          changed = true;
        }
      }
    }

    if (changed) {
      this.inMemoryBinders = nextBinders;
      this.notifyBinders();
    }
  }

  private static ensureCrossTabSyncListeners() {
    if (this.hasCrossTabSyncListeners || typeof window === 'undefined') return;
    this.hasCrossTabSyncListeners = true;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.binderBroadcastChannel = new BroadcastChannel('mtg_binder_sync_v1');
        this.binderBroadcastChannel.onmessage = (event: MessageEvent) => {
          const msg = event.data;
          if (!msg || msg.sourceTabId === this.TAB_ID) return;
          if (msg.userKey && msg.userKey !== this.getCurrentUserSyncKey()) return;

          if ((msg.type === 'binder_local_updated' || msg.type === 'binder_remote_synced') && msg.binder) {
            this.applyIncomingTabBinders([msg.binder], msg.type === 'binder_remote_synced');
          } else if (msg.type === 'binder_deleted' && msg.binderId) {
            const timer = this.binderRemoteSaveTimers.get(msg.binderId);
            if (timer) {
              clearTimeout(timer);
              this.binderRemoteSaveTimers.delete(msg.binderId);
            }
            this.binderRemoteSaveQueued.delete(msg.binderId);
            this.lastSyncedRemoteBinders.delete(msg.binderId);
            const prevLen = this.inMemoryBinders.length;
            this.inMemoryBinders = this.inMemoryBinders.filter((b) => b.id !== msg.binderId);
            if (this.inMemoryBinders.length !== prevLen) {
              this.notifyBinders();
            }
          }
        };
      } catch {}
    }

    // Fallback sync via localStorage 'storage' event across tabs
    window.addEventListener('storage', (e: StorageEvent) => {
      if (!e.key || e.key !== this.getCacheKey('binders') || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue);
        if (!Array.isArray(parsed)) return;
        const normalized: Binder[] = parsed.map((b: any) => ({
          ...b,
          cards: (b.cards || []).map(normalizeBinderCard),
        }));
        this.applyIncomingTabBinders(normalized, false);
      } catch {}
    });

    // Silently pull & merge remote binder updates when returning focus to an open tab
    const onTabFocus = () => {
      if (document.visibilityState === 'hidden') return;
      if (!AuthService.isLoggedIn() || !this.hasInitialized || !this.bindersLoadedFromDb) return;
      if (Date.now() - this.lastQuietBinderRefreshAt < 3000) return;
      void this.refreshBindersQuietly();
    };
    window.addEventListener('focus', onTabFocus);
    document.addEventListener('visibilitychange', onTabFocus);
  }

  public static async refreshBindersQuietly(): Promise<void> {
    if (!AuthService.isLoggedIn()) return;
    if (this.quietBinderRefreshInFlight) return this.quietBinderRefreshInFlight;
    this.lastQuietBinderRefreshAt = Date.now();

    const run = (async () => {
      try {
        const result = await fetchRemoteBindersResult();
        if (!result.ok) return;

        let changed = false;
        const mergedBinders: Binder[] = [];
        const seenIds = new Set<string>();

        for (const remoteB of result.binders) {
          seenIds.add(remoteB.id);
          const prevBase = this.lastSyncedRemoteBinders.get(remoteB.id);
          this.lastSyncedRemoteBinders.set(remoteB.id, this.cloneBinderSnapshot(remoteB));

          const localB = this.inMemoryBinders.find((b) => b.id === remoteB.id);
          if (!localB) {
            mergedBinders.push(remoteB);
            changed = true;
          } else if (this.hasPendingBinderSave(remoteB.id)) {
            if (prevBase && this.haveBindersChanged(prevBase, remoteB)) {
              const merged = this.mergeBinderThreeWay(prevBase, localB, remoteB);
              mergedBinders.push(merged);
              if (this.haveBindersChanged(localB, merged)) changed = true;
            } else {
              mergedBinders.push(localB);
            }
          } else if (this.haveBindersChanged(localB, remoteB)) {
            mergedBinders.push(remoteB);
            changed = true;
          } else {
            mergedBinders.push(localB);
          }
        }

        // Preserve any brand-new local binder waiting to flush
        for (const localB of this.inMemoryBinders) {
          if (!seenIds.has(localB.id) && this.hasPendingBinderSave(localB.id)) {
            mergedBinders.push(localB);
          } else if (!seenIds.has(localB.id)) {
            changed = true;
          }
        }

        if (changed) {
          this.inMemoryBinders = mergedBinders;
          this.scheduleBindersCachePersist();
          this.notifyBinders();
        }
      } catch {}
    })().finally(() => {
      this.quietBinderRefreshInFlight = null;
    });

    this.quietBinderRefreshInFlight = run;
    return run;
  }

  private static ensureUnloadFlushListener() {
    if (this.hasUnloadFlushListener || typeof window === 'undefined') return;
    this.hasUnloadFlushListener = true;
    const flushAll = () => {
      if (this.decksCachePersistTimer) {
        clearTimeout(this.decksCachePersistTimer);
        this.decksCachePersistTimer = null;
        this.persistDecksToCache(this.inMemoryDecks);
      }
      if (this.bindersCachePersistTimer) {
        clearTimeout(this.bindersCachePersistTimer);
        this.bindersCachePersistTimer = null;
        this.persistBindersToCache(this.inMemoryBinders);
      }
      if (this.binderRemoteSaveTimers.size > 0) {
        const pendingIds = Array.from(this.binderRemoteSaveTimers.keys());
        for (const id of pendingIds) {
          const timer = this.binderRemoteSaveTimers.get(id);
          if (timer) clearTimeout(timer);
          this.binderRemoteSaveTimers.delete(id);
          void this.flushRemoteBinderSave(id);
        }
      }
    };
    window.addEventListener('pagehide', flushAll);
    window.addEventListener('beforeunload', flushAll);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushAll();
      }
    });
  }

  static onSyncStatusChange(callback: (status: SyncStatus, error?: string) => void): () => void {
    this.statusListeners.add(callback);
    callback(this.currentStatus);
    return () => this.statusListeners.delete(callback);
  }

  private static setStatus(status: SyncStatus, error?: string) {
    if (this.currentStatus === status && !error) return;
    this.currentStatus = status;
    this.statusListeners.forEach((fn) => fn(status, error));
  }

  public static getStatus(): SyncStatus {
    return this.currentStatus;
  }

  /**
   * Helper to derive flat collection from all binders without unnecessary object cloning
   */
  private static getCollectionFromBinders(binders: Binder[]): CollectionCard[] {
    const result: CollectionCard[] = [];
    for (let i = 0; i < binders.length; i++) {
      const b = binders[i];
      const cards = b.cards;
      if (!cards || cards.length === 0) continue;
      for (let j = 0; j < cards.length; j++) {
        const c = cards[j];
        if (c.binderId === b.id) {
          result.push(c);
        } else {
          result.push({ ...c, binderId: b.id });
        }
      }
    }
    return result;
  }

  private static notifyDecks() {
    this.inMemoryDecks.sort((a, b) => (typeof a?.name === 'string' ? a.name : '').localeCompare(typeof b?.name === 'string' ? b.name : '', undefined, { sensitivity: 'base', numeric: true }));
    console.log(`[DeckService] 📢 Notifying ${this.deckListeners.size} deck listener(s) with ${this.inMemoryDecks.length} deck(s).`);
    this.deckListeners.forEach((cb) => cb([...this.inMemoryDecks]));
  }

  private static notifyBinders() {
    this.inMemoryBinders.sort((a, b) => (typeof a?.name === 'string' ? a.name : '').localeCompare(typeof b?.name === 'string' ? b.name : '', undefined, { sensitivity: 'base', numeric: true }));
    this.cachedFlatCollection = this.getCollectionFromBinders(this.inMemoryBinders);
    const bindersSnapshot = [...this.inMemoryBinders];
    this.binderListeners.forEach((cb) => cb(bindersSnapshot));
    const col = this.cachedFlatCollection;
    this.colListeners.forEach((cb) => cb(col));
  }

  private static notifyUnsavedChanges() {
    const copy = new Set(this.unsavedDeckIds);
    this.unsavedListeners.forEach((cb) => {
      try {
        cb(copy);
      } catch (err) {
        console.error('[DeckService] Error in unsaved listener:', err);
      }
    });
  }

  /**
   * Check if a deck has pending unsaved changes in memory.
   */
  static hasUnsavedChanges(deckId: string): boolean {
    return this.unsavedDeckIds.has(deckId);
  }

  /**
   * Explicitly set or clear the unsaved status of a deck.
   */
  static setDeckHasUnsavedChanges(deckId: string, hasUnsaved: boolean): void {
    if (hasUnsaved) {
      this.unsavedDeckIds.add(deckId);
    } else {
      this.unsavedDeckIds.delete(deckId);
    }
    this.notifyUnsavedChanges();
  }

  /**
   * Clear all unsaved statuses (or for a specific deck).
   */
  static clearUnsavedChanges(deckId?: string): void {
    if (deckId) {
      this.unsavedDeckIds.delete(deckId);
    } else {
      this.unsavedDeckIds.clear();
    }
    this.notifyUnsavedChanges();
  }

  /**
   * Revert an in-memory deck back to its last saved remote state.
   */
  static getLastSavedDeck(deckId: string): Deck | undefined {
    return this.lastSavedDecks.get(deckId);
  }

  static setLastSavedDeck(deck: Deck): void {
    if (!deck?.id) return;
    this.lastSavedDecks.set(deck.id, JSON.parse(JSON.stringify(deck)));
  }

  static revertDeck(deckId: string): Deck | null {
    const original = this.lastSavedDecks.get(deckId);
    if (original) {
      const cloned = JSON.parse(JSON.stringify(original));
      const idx = this.inMemoryDecks.findIndex((d) => d.id === deckId);
      if (idx >= 0) {
        this.inMemoryDecks[idx] = cloned;
      }
      this.unsavedDeckIds.delete(deckId);
      this.notifyDecks();
      this.notifyUnsavedChanges();
      return cloned;
    }
    // If it was never saved to remote (brand new draft deck discarded by user), remove from in-memory decks
    this.inMemoryDecks = this.inMemoryDecks.filter((d) => d.id !== deckId);
    this.unsavedDeckIds.delete(deckId);
    this.notifyDecks();
    this.notifyUnsavedChanges();
    return null;
  }

  /**
   * Subscribe to changes in the unsaved deck IDs set.
   */
  static subscribeUnsavedChanges(onUpdate: (unsavedIds: Set<string>) => void): Unsubscribe {
    this.unsavedListeners.add(onUpdate);
    onUpdate(new Set(this.unsavedDeckIds));
    return () => {
      this.unsavedListeners.delete(onUpdate);
    };
  }

  /**
   * Fetch all decks and binders from the remote API (preloading both in parallel)
   */
  public static async syncWithRemote(): Promise<void> {
    if (!AuthService.isLoggedIn()) {
      console.log('[DeckService] User is not logged in. Operating in local guest mode.');
      this.inMemoryBinders = [];
      this.bindersLoadedFromDb = false;
      this.setBindersLoading(false);
      this.notifyBinders();
      this.setStatus('synced');
      return;
    }

    if (this.syncInFlight) {
      return this.syncInFlight;
    }

    console.log('[DeckService] 🔄 Starting syncWithRemote()...');
    this.hasInitialized = true;
    this.setStatus('syncing');
    if (!this.bindersLoadedFromDb) {
      this.setBindersLoading(true);
    }

    const runSync = (async () => {
      try {
        // Flush any queued local binder edits before pulling from remote so nothing is overwritten
        await this.flushPendingBinderSaves();

        // Unblock decks from binders: update and render each immediately as soon as its DB fetch resolves!
        const decksPromise = getRemoteDecks().then((remoteDecks) => {
          this.inMemoryDecks = remoteDecks;
          this.lastSavedDecks.clear();
          for (const d of remoteDecks) {
            this.lastSavedDecks.set(d.id, JSON.parse(JSON.stringify(d)));
          }
          this.unsavedDeckIds.clear();
          this.notifyUnsavedChanges();
          this.scheduleDecksCachePersist();
          this.notifyDecks();
          console.log(`[DeckService] ⚡ Decks retrieved and notified immediately (${remoteDecks.length} deck(s)).`);
          return remoteDecks;
        });

        const bindersPromise = fetchRemoteBindersResult().then((result) => {
          if (result.ok) {
            const seenIds = new Set<string>();
            // Preserve & 3-way merge any binder that received local edits while this fetch was in flight
            const mergedBinders = result.binders.map((remoteB) => {
              seenIds.add(remoteB.id);
              const prevBase = this.lastSyncedRemoteBinders.get(remoteB.id);
              this.lastSyncedRemoteBinders.set(remoteB.id, this.cloneBinderSnapshot(remoteB));

              if (this.hasPendingBinderSave(remoteB.id)) {
                const localB = this.inMemoryBinders.find((b) => b.id === remoteB.id);
                if (localB) {
                  return prevBase && this.haveBindersChanged(prevBase, remoteB)
                    ? this.mergeBinderThreeWay(prevBase, localB, remoteB)
                    : localB;
                }
              }
              return remoteB;
            });
            for (const localB of this.inMemoryBinders) {
              if (!seenIds.has(localB.id) && this.hasPendingBinderSave(localB.id)) {
                mergedBinders.push(localB);
              }
            }
            this.inMemoryBinders = mergedBinders;
            this.bindersLoadedFromDb = true;
            this.lastQuietBinderRefreshAt = Date.now();
            this.scheduleBindersCachePersist();
            this.setBindersLoading(false);
            this.notifyBinders();
            console.log(`[DeckService] ⚡ Binders retrieved from DB and notified (${this.inMemoryBinders.length} binder(s)).`);
          } else {
            // Only use cached binders as an offline fallback when the DB request actually fails
            if (!this.bindersLoadedFromDb && this.inMemoryBinders.length === 0) {
              const offlineCached = this.loadCachedBindersForOffline();
              if (offlineCached.length > 0) {
                this.inMemoryBinders = offlineCached;
              }
            }
            this.setBindersLoading(false);
            this.notifyBinders();
            console.warn(`[DeckService] ⚠️ Failed to load binders from DB; retaining ${this.inMemoryBinders.length} fallback binder(s).`);
          }
          return result;
        });

        const [, binderResult] = await Promise.all([decksPromise, bindersPromise]);
        this.setStatus(binderResult.ok ? 'synced' : 'offline');
        console.log('[DeckService] ✅ syncWithRemote complete. All library data synced.');
      } catch (e: any) {
        console.error('[DeckService] ❌ Error syncing with remote API:', e);
        this.setBindersLoading(false);
        this.setStatus('offline', e?.message);
      } finally {
        this.syncInFlight = null;
      }
    })();

    this.syncInFlight = runSync;
    return runSync;
  }

  private static initSync() {
    this.ensureCrossTabSyncListeners();
    this.loadCachedState();
    if (this.hasInitialized) return;
    this.hasInitialized = true;
    this.syncWithRemote();
  }

  static subscribeDecks(onUpdate: (decks: Deck[]) => void): Unsubscribe {
    this.loadCachedState();
    this.deckListeners.add(onUpdate);
    console.log(`[DeckService] 📥 Subscribed new deck listener (total: ${this.deckListeners.size}). Initializing with ${this.inMemoryDecks.length} cached deck(s).`);
    onUpdate([...this.inMemoryDecks]);
    this.initSync();

    return () => {
      this.deckListeners.delete(onUpdate);
      console.log(`[DeckService] 📤 Unsubscribed deck listener (remaining: ${this.deckListeners.size}).`);
    };
  }

  static subscribeBinders(onUpdate: (binders: Binder[]) => void): Unsubscribe {
    this.binderListeners.add(onUpdate);
    console.log(`[DeckService] 📥 Subscribed new binder listener (total: ${this.binderListeners.size}). Initializing with ${this.inMemoryBinders.length} binder(s).`);
    onUpdate([...this.inMemoryBinders]);
    this.initSync();

    return () => {
      this.binderListeners.delete(onUpdate);
      console.log(`[DeckService] 📤 Unsubscribed binder listener (remaining: ${this.binderListeners.size}).`);
    };
  }

  static subscribeCollection(onUpdate: (cards: CollectionCard[]) => void): Unsubscribe {
    this.colListeners.add(onUpdate);
    onUpdate(this.getCollectionFromBinders(this.inMemoryBinders));
    this.initSync();

    return () => {
      this.colListeners.delete(onUpdate);
    };
  }

  static getLocalDecks(): Deck[] {
    return [...this.inMemoryDecks].sort((a, b) =>
      (a?.name || '').localeCompare(b?.name || '', undefined, { sensitivity: 'base', numeric: true })
    );
  }

  static getLocalBinders(): Binder[] {
    return [...this.inMemoryBinders].sort((a, b) =>
      (a?.name || '').localeCompare(b?.name || '', undefined, { sensitivity: 'base', numeric: true })
    );
  }

  static getLocalCollection(): CollectionCard[] {
    if (!this.cachedFlatCollection) {
      this.cachedFlatCollection = this.getCollectionFromBinders(this.inMemoryBinders);
    }
    return this.cachedFlatCollection;
  }

  /**
   * Update in-memory deck state without persisting/archiving to the remote API.
   * Use this for working draft changes (card additions, removals, quantity changes)
   * until the user explicitly commits a save.
   */
  static updateDeckInMemory(deck: Deck): void {
    const normalized = normalizeDeck(deck);
    const idx = this.inMemoryDecks.findIndex((d) => d.id === normalized.id);
    if (idx >= 0) {
      this.inMemoryDecks[idx] = { ...normalized };
    } else {
      this.inMemoryDecks.unshift({ ...normalized });
    }
    this.unsavedDeckIds.add(normalized.id);
    this.notifyDecks();
    this.notifyUnsavedChanges();
  }

  /**
   * Update deck metadata (like card gamechanger flags or types) in-memory without marking unsaved.
   */
  static updateDeckMetadataInMemory(deck: Deck): void {
    const normalized = normalizeDeck(deck);
    const idx = this.inMemoryDecks.findIndex((d) => d.id === normalized.id);
    if (idx >= 0) {
      this.inMemoryDecks[idx] = { ...normalized };
    } else {
      this.inMemoryDecks.unshift({ ...normalized });
    }
    this.lastSavedDecks.set(normalized.id, JSON.parse(JSON.stringify(normalized)));
    this.unsavedDeckIds.delete(normalized.id);
    this.notifyDecks();
    this.notifyUnsavedChanges();
  }

  /**
   * Returns true if the given deck differs from its last saved state (either card list or metadata/card details).
   */
  static hasDeckAnyChanges(deck: Deck): boolean {
    if (!deck?.id) return true;
    const lastSaved = this.lastSavedDecks.get(deck.id);
    if (!lastSaved) return true;
    const normalized = normalizeDeck(deck);
    if (!areDeckCardListsEqual(lastSaved.cards, normalized.cards)) return true;
    return !areDeckMetadataAndDetailsEqual(lastSaved, normalized);
  }

  /**
   * Returns true if the given deck's playable card list differs from its last saved state.
   */
  static hasDeckCardListChanges(deck: Deck): boolean {
    if (!deck?.id) return true;
    const lastSaved = this.lastSavedDecks.get(deck.id);
    if (!lastSaved) return true;
    const normalized = normalizeDeck(deck);
    return !areDeckCardListsEqual(lastSaved.cards, normalized.cards);
  }

  /**
   * Returns the outcome of the most recent saveDeck call for a given deck ID.
   */
  static getLastSaveOutcome(
    deckId: string
  ): 'saved_with_snapshot' | 'saved_no_snapshot' | 'no_changes' | 'failed' | undefined {
    return this.lastSaveOutcome.get(deckId);
  }

  /**
   * Save or update a Deck on the remote server.
   * Skips saving completely when there are no changes, and avoids creating duplicate
   * historical snapshots when the playable card list has not changed.
   */
  static async saveDeck(
    deck: Deck,
    options?: { skipSnapshot?: boolean; forceRemoteSave?: boolean }
  ): Promise<boolean> {
    const updated: Deck = normalizeDeck({
      ...deck,
      updatedAt: Date.now(),
    });

    const lastSaved = this.lastSavedDecks.get(updated.id);
    const idx = this.inMemoryDecks.findIndex((d) => d.id === updated.id);
    const existing = idx >= 0 ? this.inMemoryDecks[idx] : undefined;
    const referenceDeck = lastSaved || existing;
    const isExistingDeck = Boolean(lastSaved || existing);

    const hasCardListChanged = !referenceDeck
      ? true
      : !areDeckCardListsEqual(referenceDeck.cards, updated.cards);
    const hasAnyChanges = !lastSaved
      ? true
      : hasCardListChanged || !areDeckMetadataAndDetailsEqual(lastSaved, updated);

    // 1) If nothing changed at all compared to the last saved version, skip saving so no duplicate snapshot is created
    if (!hasAnyChanges && !options?.forceRemoteSave) {
      if (idx >= 0) {
        this.inMemoryDecks[idx] = updated;
      }
      this.unsavedDeckIds.delete(updated.id);
      this.notifyUnsavedChanges();
      this.lastSaveOutcome.set(updated.id, 'no_changes');
      return true;
    }

    const shouldAvoidSnapshot = Boolean(options?.skipSnapshot) || !hasCardListChanged;

    // 2) Record remote history IDs before a metadata/price/no-card-change save so we can
    // immediately prune any identical snapshot the backend auto-creates on POST /deckbuilder/decks.
    let priorRemoteHistoryIds: Set<string> | null = null;
    if (shouldAvoidSnapshot && isExistingDeck) {
      try {
        const beforeHist = await getRemoteDeckHistory(updated.id);
        priorRemoteHistoryIds = new Set(
          (beforeHist || []).map((h) => h.id || h.historyId).filter(Boolean)
        );
      } catch {
        priorRemoteHistoryIds = null;
      }
    }

    // 3) Update in-memory deck and only append an in-memory snapshot when card lists actually changed
    if (idx >= 0) {
      const snapshotSource = lastSaved || existing;
      if (
        !shouldAvoidSnapshot &&
        snapshotSource &&
        snapshotSource.cards &&
        snapshotSource.cards.length > 0 &&
        !areDeckCardListsEqual(snapshotSource.cards, updated.cards)
      ) {
        const currentHist = this.inMemoryDeckHistory.get(snapshotSource.id) || [];
        const sourceSig = getDeckCardListSignature(snapshotSource.cards);
        const alreadyHasIdentical = currentHist.some(
          (h) => Array.isArray(h.cards) && h.cards.length > 0 && getDeckCardListSignature(h.cards) === sourceSig
        );
        if (!alreadyHasIdentical) {
          const snapshotId = `deckhist-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
          const historyItem: DeckHistoryItem = {
            id: snapshotId,
            historyId: snapshotId,
            deckId: snapshotSource.id,
            name: snapshotSource.name,
            description: snapshotSource.description,
            format: snapshotSource.format,
            commanderId: snapshotSource.commanderId,
            commanderName: snapshotSource.commanderName,
            commanderArtUrl: snapshotSource.commanderArtUrl,
            commanderColorIdentity: snapshotSource.commanderColorIdentity,
            coverCardUrl: snapshotSource.coverCardUrl,
            mtgNexusEditThreadUrl: snapshotSource.mtgNexusEditThreadUrl,
            totalCards: (snapshotSource.cards || []).filter((c) => (c.category || 'main').toLowerCase() !== 'maybeboard').reduce((s, c) => s + (c.quantity || 1), 0),
            createdAt: snapshotSource.createdAt,
            updatedAt: snapshotSource.updatedAt,
            archivedAt: Date.now(),
            cards: JSON.parse(JSON.stringify(snapshotSource.cards)),
          };
          this.inMemoryDeckHistory.set(snapshotSource.id, [historyItem, ...currentHist]);
        }
      }
      this.inMemoryDecks[idx] = updated;
    } else {
      this.inMemoryDecks.unshift(updated);
    }
    this.notifyDecks();

    this.setStatus('syncing');
    const ok = await saveRemoteDeck(updated);
    if (ok) {
      this.lastSavedDecks.set(updated.id, JSON.parse(JSON.stringify(updated)));
      this.unsavedDeckIds.delete(updated.id);
      this.notifyUnsavedChanges();
      this.clearDeckFormatCache(updated.id);
      this.scheduleDecksCachePersist();

      // If this save had no card list changes (e.g. metadata/price/enrichment update),
      // remove the spurious snapshot the backend auto-archived during POST.
      if (shouldAvoidSnapshot && priorRemoteHistoryIds !== null) {
        try {
          const afterHist = await getRemoteDeckHistory(updated.id);
          const newlyCreated = (afterHist || []).filter((h) => {
            const hId = h.id || h.historyId;
            return hId && !priorRemoteHistoryIds!.has(hId);
          });
          for (const extra of newlyCreated) {
            const extraId = extra.id || extra.historyId;
            if (extraId) {
              await this.deleteDeckHistory(updated.id, extraId);
            }
          }
        } catch (err) {
          console.warn('[DeckService] Failed to prune metadata-only snapshot:', err);
        }
        this.lastSaveOutcome.set(updated.id, 'saved_no_snapshot');
      } else {
        this.lastSaveOutcome.set(updated.id, hasCardListChanged && isExistingDeck ? 'saved_with_snapshot' : 'saved_no_snapshot');
      }

      this.setStatus('synced');
    } else {
      this.lastSaveOutcome.set(updated.id, 'failed');
      this.setStatus('offline');
    }
    return ok;
  }

  /**
   * Archive or unarchive a deck without creating a deck history snapshot.
   * Archived decks remain accessible but are excluded from cross-deck "in use" card counts.
   */
  static async setDeckArchived(deckId: string, isArchived: boolean): Promise<Deck | null> {
    const existing = this.inMemoryDecks.find((d) => d.id === deckId);
    if (!existing) return null;

    const archivedAt = isArchived ? Date.now() : undefined;
    writeArchivedDeckFlag(deckId, isArchived, archivedAt);

    const updatedDeck: Deck = normalizeDeck({
      ...existing,
      isArchived,
      archivedAt,
      updatedAt: Date.now(),
    });

    await this.saveDeck(updatedDeck, { skipSnapshot: true, forceRemoteSave: true });
    return updatedDeck;
  }

  /**
   * Delete a deck from the remote server
   */
  static async deleteDeck(deckId: string): Promise<void> {
    writeArchivedDeckFlag(deckId, false);
    this.clearDeckFormatCache(deckId);
    this.unsavedDeckIds.delete(deckId);
    this.lastSavedDecks.delete(deckId);
    this.inMemoryDeckHistory.delete(deckId);
    this.lastSaveOutcome.delete(deckId);
    Array.from(this.historySnapshotCache.keys()).forEach((key) => {
      if (key.startsWith(`${deckId}::`)) {
        this.historySnapshotCache.delete(key);
      }
    });
    this.notifyUnsavedChanges();
    this.inMemoryDecks = this.inMemoryDecks.filter((d) => d.id !== deckId);
    this.notifyDecks();
    this.scheduleDecksCachePersist();

    this.setStatus('syncing');
    const ok = await deleteRemoteDeck(deckId);
    if (ok) {
      this.setStatus('synced');
    } else {
      this.setStatus('offline');
    }
  }

  /**
   * Flush a serialized remote save for a single binder ID using its latest in-memory state.
   * Performs a pre-save 3-way merge against the latest server copy if another tab/device modified
   * this binder since it was last synced, preventing lost card additions or quantity changes.
   */
  private static async flushRemoteBinderSave(
    binderId: string,
    options?: { skipRemoteMerge?: boolean }
  ): Promise<void> {
    if (this.binderRemoteSaveInFlight.has(binderId)) {
      this.binderRemoteSaveQueued.add(binderId);
      return;
    }

    this.binderRemoteSaveInFlight.add(binderId);
    try {
      let lastOk = true;
      // Loop in case additional edits arrived while the previous HTTP request was in flight
      // eslint-disable-next-line no-constant-condition
      while (true) {
        this.binderRemoteSaveQueued.delete(binderId);
        let latestBinder = this.inMemoryBinders.find((b) => b.id === binderId);
        if (!latestBinder) break;

        this.setStatus('syncing');
        this.setBinderSaveState('saving');

        // Check for concurrent remote edits from another tab/device before overwriting the binder
        const baseBinder = this.lastSyncedRemoteBinders.get(binderId);
        if (!options?.skipRemoteMerge && AuthService.isLoggedIn()) {
          try {
            const remoteResult = await fetchRemoteBindersResult();
            if (remoteResult.ok) {
              const remoteBinder = remoteResult.binders.find((b) => b.id === binderId);
              if (remoteBinder) {
                this.lastSyncedRemoteBinders.set(binderId, this.cloneBinderSnapshot(remoteBinder));
                // Re-read in-memory state in case user interacted while remote GET was in flight
                latestBinder = this.inMemoryBinders.find((b) => b.id === binderId) || latestBinder;

                const shouldMergeWithBase = Boolean(baseBinder && this.haveBindersChanged(baseBinder, remoteBinder));
                const shouldMergeWithoutBase = Boolean(!baseBinder && this.haveBindersChanged(latestBinder, remoteBinder));
                if (shouldMergeWithBase || shouldMergeWithoutBase) {
                  const merged = baseBinder
                    ? this.mergeBinderThreeWay(baseBinder, latestBinder, remoteBinder)
                    : this.mergeBinderThreeWay({ ...remoteBinder, cards: [] }, latestBinder, remoteBinder, {
                        unknownBase: true,
                      });
                  latestBinder = merged;
                  const idx = this.inMemoryBinders.findIndex((b) => b.id === binderId);
                  if (idx >= 0) {
                    this.inMemoryBinders[idx] = merged;
                  } else {
                    this.inMemoryBinders.unshift(merged);
                  }
                  this.notifyBinders();
                  this.scheduleBindersCachePersist();
                }
              }
            }
          } catch {}
        }

        lastOk = await saveRemoteBinder(latestBinder);
        if (lastOk) {
          this.lastSyncedRemoteBinders.set(binderId, this.cloneBinderSnapshot(latestBinder));
          this.broadcastBinderSync({ type: 'binder_remote_synced', binder: latestBinder });
        }

        if (!this.binderRemoteSaveQueued.has(binderId)) {
          break;
        }
      }

      if (this.binderRemoteSaveInFlight.size <= 1 && this.binderRemoteSaveTimers.size === 0) {
        this.setStatus(lastOk ? 'synced' : 'offline');
        this.setBinderSaveState(lastOk ? 'saved' : 'error');
      }
    } finally {
      this.binderRemoteSaveInFlight.delete(binderId);
      if (this.binderRemoteSaveQueued.has(binderId)) {
        this.binderRemoteSaveQueued.delete(binderId);
        void this.flushRemoteBinderSave(binderId);
      }
    }
  }

  /**
   * Save or update a Binder on the remote server.
   * Updates in-memory state and notifies UI listeners immediately before any
   * JSON serialization, cache write, or network request.
   */
  static async saveBinder(binder: Binder, options?: { debounceMs?: number }): Promise<void> {
    this.ensureCrossTabSyncListeners();

    const updated: Binder = {
      ...binder,
      cards: binder.cards || [],
      cardCount: (binder.cards || []).reduce((acc, c) => acc + (c.quantity || 1), 0),
      updatedAt: Date.now(),
    };

    const idx = this.inMemoryBinders.findIndex((b) => b.id === updated.id);
    if (idx >= 0) {
      this.inMemoryBinders[idx] = updated;
    } else {
      this.inMemoryBinders.unshift(updated);
    }

    // Notify UI first so clicks paint on the very next frame
    this.notifyBinders();

    // Immediately broadcast to other open tabs in the same browser
    this.broadcastBinderSync({ type: 'binder_local_updated', binder: updated });

    // Defer localStorage JSON serialization off the click frame
    this.scheduleBindersCachePersist();

    const debounceMs = options?.debounceMs ?? 0;
    const existingTimer = this.binderRemoteSaveTimers.get(updated.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      this.binderRemoteSaveTimers.delete(updated.id);
    }

    if (debounceMs > 0) {
      this.ensureUnloadFlushListener();
      this.setBinderSaveState('saving');
      const timer = setTimeout(() => {
        this.binderRemoteSaveTimers.delete(updated.id);
        void this.flushRemoteBinderSave(updated.id);
      }, debounceMs);
      this.binderRemoteSaveTimers.set(updated.id, timer);
      return;
    }

    await this.flushRemoteBinderSave(updated.id);
  }

  /**
   * Create a new Binder
   */
  static async createBinder(name: string, description?: string): Promise<Binder> {
    const newBinder: Binder = {
      id: `binder-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      name: (typeof name === 'string' ? name : 'New Binder').trim() || 'New Binder',
      description: typeof description === 'string' ? description.trim() : '',
      cards: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await this.saveBinder(newBinder);
    return newBinder;
  }

  /**
   * Delete a binder from the remote server
   */
  static async deleteBinder(binderId: string): Promise<void> {
    const pendingTimer = this.binderRemoteSaveTimers.get(binderId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.binderRemoteSaveTimers.delete(binderId);
    }
    this.binderRemoteSaveQueued.delete(binderId);
    this.lastSyncedRemoteBinders.delete(binderId);

    this.inMemoryBinders = this.inMemoryBinders.filter((b) => b.id !== binderId);
    this.notifyBinders();
    this.broadcastBinderSync({ type: 'binder_deleted', binderId });
    this.scheduleBindersCachePersist(0);

    this.setStatus('syncing');
    const ok = await deleteRemoteBinder(binderId);
    if (ok) {
      this.setStatus('synced');
    } else {
      this.setStatus('offline');
    }
  }

  /**
   * Add or update a card inside its binder
   */
  static async saveCollectionCard(card: CollectionCard, options?: { debounceMs?: number }): Promise<void> {
    let safeCard: CollectionCard;
    const hasCoreMetadata = Boolean((card.type_line || card.typeLine) && Array.isArray(card.colors));
    if (hasCoreMetadata) {
      const typeLine = card.type_line || card.typeLine || '';
      const manaCost = card.mana_cost || card.manaCost || '';
      const colors = getCardEffectiveColors({ ...card, type_line: typeLine, mana_cost: manaCost });
      const colorIdentity = (card.color_identity && card.color_identity.length > 0)
        ? card.color_identity
        : (card.colorIdentity || colors);
      safeCard = {
        ...card,
        type_line: typeLine,
        typeLine,
        mana_cost: manaCost,
        manaCost,
        colors,
        color_identity: colorIdentity,
        colorIdentity,
        cmc: card.cmc ?? 0,
      };
    } else {
      const rawId = card.scryfallId || card.id;
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const validUuid = (rawId && uuidRegex.test(rawId)) ? rawId.toLowerCase() : undefined;
      const cachedById = validUuid ? cardByIdCache.get(validUuid) : null;
      const cachedByName = getCardFromLocalCache(card.name);
      const cached = cachedById || cachedByName;
      const isBasic = isBasicLandName(card.name);

      const typeLine = card.type_line || card.typeLine || cached?.type_line || (isBasic ? 'Basic Land' : '');
      const manaCost = card.mana_cost || card.manaCost || cached?.mana_cost || '';
      const oracleText = card.oracle_text || cached?.oracle_text || card.oracleText || '';
      const rawColors = (card.colors && card.colors.length > 0) ? card.colors : (cached?.colors || []);
      const colors = getCardEffectiveColors({ ...card, layout: (card as any).layout || cached?.layout, type_line: typeLine, mana_cost: manaCost, oracle_text: oracleText, colors: rawColors });
      const colorIdentity = (card.color_identity && card.color_identity.length > 0) ? card.color_identity : (cached?.color_identity || colors);

      safeCard = {
        ...card,
        type_line: typeLine || card.type_line || '',
        typeLine: typeLine || card.typeLine || '',
        mana_cost: manaCost || card.mana_cost || '',
        manaCost: manaCost || card.manaCost || '',
        colors,
        color_identity: colorIdentity,
        colorIdentity,
        cmc: card.cmc ?? cached?.cmc ?? 0,
        oracle_text: oracleText,
        oracleText: oracleText,
      };
    }

    let targetBinder = this.inMemoryBinders.find((b) => b.id === (card.binderId || 'binder-main'));
    if (!targetBinder) {
      if (this.inMemoryBinders.length > 0) {
        targetBinder = this.inMemoryBinders[0];
      } else {
        targetBinder = await this.createBinder('Main Binder', 'Primary collection binder');
      }
    }

    const currentCards = [...(targetBinder.cards || [])];
    const idx = currentCards.findIndex((c) => c.id === card.id);
    if (idx >= 0) {
      currentCards[idx] = safeCard;
    } else {
      currentCards.unshift(safeCard);
    }

    const updatedBinder: Binder = {
      ...targetBinder,
      cards: currentCards,
      cardCount: currentCards.reduce((acc, c) => acc + (c.quantity || 1), 0),
      updatedAt: Date.now(),
    };

    await this.saveBinder(updatedBinder, options);
  }

  /**
   * Change a card in a collection binder between foil and nonfoil.
   * If a matching card with the target finish already exists in the binder,
   * merges the converted copies into the existing stack.
   * If the card has multiple copies, allows converting 1 copy, a custom amount, or all copies.
   */
  static async toggleCollectionCardFoil(
    cardId: string,
    options?: { countToConvert?: number; targetFoil?: boolean }
  ): Promise<{ newFoil: boolean; countConverted: number; merged: boolean }> {
    let targetBinder: Binder | undefined;
    let card: CollectionCard | undefined;

    for (const b of this.inMemoryBinders) {
      const found = (b.cards || []).find((c) => c.id === cardId);
      if (found) {
        targetBinder = b;
        card = found;
        break;
      }
    }

    if (!targetBinder || !card) {
      throw new Error('Card not found in binder');
    }

    const currentFoil = Boolean(card.isFoil);
    const newFoil = options?.targetFoil !== undefined ? Boolean(options.targetFoil) : !currentFoil;

    if (currentFoil === newFoil) {
      return { newFoil, countConverted: 0, merged: false };
    }

    const totalQty = card.quantity || 1;
    const qtyToConvert = options?.countToConvert !== undefined 
      ? Math.min(Math.max(1, options.countToConvert), totalQty)
      : totalQty;
    const remainingQty = totalQty - qtyToConvert;

    // Use locally cached price immediately so the foil toggle updates without waiting on network
    let targetPrice = card.currentPriceUsd;
    const cachedScryfall = card.scryfallId
      ? cardByIdCache.get(card.scryfallId.toLowerCase())
      : undefined;
    if (cachedScryfall) {
      targetPrice = getTcgplayerMarketPrice(cachedScryfall, newFoil) || targetPrice;
    }

    const currentCards = [...(targetBinder.cards || [])];
    const cardIndex = currentCards.findIndex((c) => c.id === cardId);
    if (cardIndex === -1) {
      throw new Error('Card not found in binder');
    }

    // Look for existing card in the same binder with matching finish and condition
    const matchingOtherIdx = currentCards.findIndex(
      (c) =>
        c.id !== cardId &&
        c.scryfallId === card.scryfallId &&
        Boolean(c.isFoil) === newFoil &&
        (c.condition || 'NM') === (card.condition || 'NM')
    );

    let merged = false;
    let affectedCardId = cardId;

    if (matchingOtherIdx >= 0) {
      // Merge into existing card stack
      merged = true;
      affectedCardId = currentCards[matchingOtherIdx].id;
      currentCards[matchingOtherIdx] = {
        ...currentCards[matchingOtherIdx],
        quantity: currentCards[matchingOtherIdx].quantity + qtyToConvert,
        currentPriceUsd: targetPrice !== undefined ? targetPrice : currentCards[matchingOtherIdx].currentPriceUsd,
      };

      if (remainingQty > 0) {
        currentCards[cardIndex] = {
          ...card,
          quantity: remainingQty,
        };
      } else {
        currentCards.splice(cardIndex, 1);
      }
    } else {
      // No existing card with target finish
      if (remainingQty > 0) {
        currentCards[cardIndex] = {
          ...card,
          quantity: remainingQty,
        };
        const newId = `col-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        affectedCardId = newId;
        const newCardEntry: CollectionCard = {
          ...card,
          id: newId,
          isFoil: newFoil,
          quantity: qtyToConvert,
          currentPriceUsd: targetPrice !== undefined ? targetPrice : card.currentPriceUsd,
          acquiredPrice: targetPrice !== undefined ? targetPrice : card.acquiredPrice,
          addedAt: Date.now(),
        };
        currentCards.unshift(newCardEntry);
      } else {
        // Convert in-place
        currentCards[cardIndex] = {
          ...card,
          isFoil: newFoil,
          currentPriceUsd: targetPrice !== undefined ? targetPrice : card.currentPriceUsd,
          acquiredPrice: targetPrice !== undefined ? targetPrice : card.acquiredPrice,
        };
      }
    }

    const updatedBinder: Binder = {
      ...targetBinder,
      cards: currentCards,
      cardCount: currentCards.reduce((acc, c) => acc + (c.quantity || 1), 0),
      updatedAt: Date.now(),
    };

    await this.saveBinder(updatedBinder, { debounceMs: 400 });

    // If Scryfall data wasn't already cached, refresh the finish price in the background
    if (!cachedScryfall && card.scryfallId) {
      const targetBinderId = targetBinder.id;
      const scryfallId = card.scryfallId;
      void (async () => {
        try {
          const scryfallCard = await getCardById(scryfallId);
          if (!scryfallCard) return;
          const fetchedPrice = getTcgplayerMarketPrice(scryfallCard, newFoil);
          if (!fetchedPrice || fetchedPrice === targetPrice) return;
          const latestBinder = this.inMemoryBinders.find((b) => b.id === targetBinderId);
          if (!latestBinder) return;
          const latestCards = [...(latestBinder.cards || [])];
          const idx = latestCards.findIndex((c) => c.id === affectedCardId && Boolean(c.isFoil) === newFoil);
          if (idx === -1) return;
          latestCards[idx] = { ...latestCards[idx], currentPriceUsd: fetchedPrice };
          await this.saveBinder(
            { ...latestBinder, cards: latestCards, updatedAt: Date.now() },
            { debounceMs: 400 }
          );
        } catch {}
      })();
    }

    return {
      newFoil,
      countConverted: qtyToConvert,
      merged,
    };
  }

  /**
   * Remove a card from its binder and return the removed card so callers can offer Undo.
   */
  static async deleteCollectionCard(
    cardId: string,
    options?: { debounceMs?: number }
  ): Promise<{ card: CollectionCard; binderId: string } | null> {
    for (const binder of this.inMemoryBinders) {
      const cards = binder.cards || [];
      const removed = cards.find((c) => c.id === cardId);
      if (removed) {
        const updatedCards = cards.filter((c) => c.id !== cardId);
        const updatedBinder: Binder = {
          ...binder,
          cards: updatedCards,
          cardCount: updatedCards.reduce((acc, c) => acc + (c.quantity || 1), 0),
          updatedAt: Date.now(),
        };
        await this.saveBinder(updatedBinder, options);
        return { card: { ...removed, binderId: removed.binderId || binder.id }, binderId: binder.id };
      }
    }
    return null;
  }

  /**
   * Real-time refresh prices for all cards in a deck via Scryfall batch lookup
   */
  static async refreshDeckPrices(deck: Deck): Promise<Deck> {
    const scryfallIds = deck.cards.map((c) => c.scryfallId).filter(Boolean);
    if (scryfallIds.length === 0) return deck;

    this.setStatus('syncing');
    const priceMap = await fetchBatchCardPrices(scryfallIds);

    const updatedCards: DeckCard[] = deck.cards.map((card) => {
      const fresh = priceMap.get(card.scryfallId);
      if (fresh) {
        return {
          ...card,
          priceUsd: fresh.usd ?? card.priceUsd,
          priceUsdFoil: fresh.usdFoil ?? card.priceUsdFoil,
        };
      }
      return card;
    });

    const updatedDeck: Deck = {
      ...deck,
      cards: updatedCards,
      updatedAt: Date.now(),
    };

    await this.saveDeck(updatedDeck, { skipSnapshot: true });
    return updatedDeck;
  }

  /**
   * Real-time refresh prices for all cards in binders
   */
  static async refreshCollectionPrices(cards: CollectionCard[]): Promise<CollectionCard[]> {
    const scryfallIds = cards.map((c) => c.scryfallId).filter(Boolean);
    if (scryfallIds.length === 0) return cards;

    this.setStatus('syncing');
    const priceMap = await fetchBatchCardPrices(scryfallIds);

    for (const binder of this.inMemoryBinders) {
      if (!binder.cards || binder.cards.length === 0) continue;
      let hasChanges = false;
      const updatedCards = binder.cards.map((item) => {
        const fresh = priceMap.get(item.scryfallId);
        if (fresh) {
          const freshPrice = item.isFoil
            ? (fresh.usdFoil !== undefined ? fresh.usdFoil : fresh.usd)
            : (fresh.usd !== undefined ? fresh.usd : fresh.usdFoil);
          if (freshPrice !== undefined && freshPrice > 0) {
            if (freshPrice !== item.currentPriceUsd || fresh.isEstimated !== item.isPriceEstimated) {
              hasChanges = true;
              return {
                ...item,
                currentPriceUsd: freshPrice,
                medianPriceUsd: fresh.isEstimated ? freshPrice : item.medianPriceUsd,
                isPriceEstimated: fresh.isEstimated,
              };
            }
          }
        } else if (!item.currentPriceUsd || item.currentPriceUsd === 0) {
          const knownMedian = getKnownMedianPrice(item.name);
          if (knownMedian && knownMedian > 0) {
            hasChanges = true;
            return {
              ...item,
              currentPriceUsd: knownMedian,
              medianPriceUsd: knownMedian,
              isPriceEstimated: true,
            };
          }
        }
        return item;
      });

      if (hasChanges) {
        await this.saveBinder({
          ...binder,
          cards: updatedCards,
          updatedAt: Date.now(),
        });
      }
    }

    return this.getLocalCollection();
  }

  private static deckListCache = new Map<string, string>();
  private static pickListCache = new Map<string, string>();
  private static deckListInFlight = new Map<string, Promise<string>>();
  private static pickListInFlight = new Map<string, Promise<string>>();

  private static getDeckCacheKey(deck: Deck): string {
    const cardSummary = (deck.cards || [])
      .filter((c) => c.category !== 'maybeboard')
      .map((c) => `${getCardApiName(c)}:${c.quantity}:${c.category}`)
      .sort()
      .join('|');
    return `${deck.id || 'deck'}::${deck.name}::${cardSummary}`;
  }

  static clearDeckFormatCache(deckId?: string): void {
    if (deckId) {
      for (const key of this.deckListCache.keys()) {
        if (key.startsWith(`${deckId}::`)) this.deckListCache.delete(key);
      }
      for (const key of this.pickListCache.keys()) {
        if (key.startsWith(`${deckId}::`)) this.pickListCache.delete(key);
      }
    } else {
      this.deckListCache.clear();
      this.pickListCache.clear();
    }
  }

  /**
   * Request remote BBCode layout from /mtgtools/createdecklist
   */
  static async createDeckList(deck: Deck, forceRefresh = false): Promise<string> {
    const key = this.getDeckCacheKey(deck);
    if (!forceRefresh && this.deckListCache.has(key)) {
      return this.deckListCache.get(key)!;
    }
    if (!forceRefresh && this.deckListInFlight.has(key)) {
      return this.deckListInFlight.get(key)!;
    }

    const promise = (async () => {
      try {
        const result = await createDeckListApi(deck);
        this.deckListCache.set(key, result);
        return result;
      } finally {
        this.deckListInFlight.delete(key);
      }
    })();

    this.deckListInFlight.set(key, promise);
    return promise;
  }

  /**
   * Request remote physical picklist layout from /mtgtools/createdeckpicklist
   */
  static async createDeckPickList(deck: Deck, forceRefresh = false): Promise<string> {
    const key = this.getDeckCacheKey(deck);
    if (!forceRefresh && this.pickListCache.has(key)) {
      return this.pickListCache.get(key)!;
    }
    if (!forceRefresh && this.pickListInFlight.has(key)) {
      return this.pickListInFlight.get(key)!;
    }

    const promise = (async () => {
      try {
        const result = await createDeckPickListApi(deck);
        this.pickListCache.set(key, result);
        return result;
      } finally {
        this.pickListInFlight.delete(key);
      }
    })();

    this.pickListInFlight.set(key, promise);
    return promise;
  }

  /**
   * Preload both decklist (BBCode) and picklist via API for current deck.
   * Strictly only loads for current decks, never for historical iterations.
   */
  static async preloadDeckFormats(
    deck: Deck,
    isHistorical: boolean = false
  ): Promise<{ deckList?: string; pickList?: string }> {
    if (isHistorical || !deck || !deck.cards || deck.cards.length === 0) {
      return {};
    }
    const [deckListRes, pickListRes] = await Promise.allSettled([
      this.createDeckList(deck),
      this.createDeckPickList(deck),
    ]);
    return {
      deckList: deckListRes.status === "fulfilled" ? deckListRes.value : undefined,
      pickList: pickListRes.status === "fulfilled" ? pickListRes.value : undefined,
    };
  }

  /**
   * Fetch all archived iterations for a deck in descending order of ArchivedAt
   * GET /deckbuilder/decks/{id}/history (or alias GET /deckbuilder/decks/history/{id})
   */
  static async getDeckHistory(deckId: string, useAliasRoute = false): Promise<DeckHistoryItem[]> {
    const remote = await getRemoteDeckHistory(deckId, useAliasRoute);
    const items = remote && remote.length > 0 ? remote : (this.inMemoryDeckHistory.get(deckId) || []);
    return [...items]
      .map((item) => {
        const hId = item.id || item.historyId;
        const cached = hId ? this.historySnapshotCache.get(`${deckId}::${hId}`) : undefined;
        if ((!Array.isArray(item.cards) || item.cards.length === 0) && cached && cached.cards && cached.cards.length > 0) {
          return { ...item, cards: cached.cards };
        }
        if (hId && Array.isArray(item.cards) && item.cards.length > 0) {
          this.historySnapshotCache.set(`${deckId}::${hId}`, item);
        }
        return item;
      })
      .sort((a, b) => parseTimestamp(b.archivedAt) - parseTimestamp(a.archivedAt));
  }

  /**
   * Fetch a specific history snapshot by deck ID and history ID (with in-memory caching)
   * GET /deckbuilder/decks/{id}/history/{historyId}
   */
  static async getDeckHistorySnapshot(deckId: string, historyId: string): Promise<DeckHistoryItem | null> {
    const cacheKey = `${deckId}::${historyId}`;
    const cached = this.historySnapshotCache.get(cacheKey);
    if (cached && Array.isArray(cached.cards) && cached.cards.length > 0) {
      return cached;
    }
    const snapshot = await getRemoteDeckHistorySnapshot(deckId, historyId);
    if (snapshot) {
      this.historySnapshotCache.set(cacheKey, snapshot);
      return snapshot;
    }
    const inMem = (this.inMemoryDeckHistory.get(deckId) || []).find(
      (h) => (h.id || h.historyId) === historyId || h.historyId === historyId || h.id === historyId
    );
    return inMem || null;
  }

  /**
   * Ensures all history snapshots have their card lists hydrated (sorted newest-first).
   */
  static async hydrateDeckHistory(
    deckId: string,
    items?: DeckHistoryItem[]
  ): Promise<DeckHistoryItem[]> {
    const baseList = items ? [...items] : await this.getDeckHistory(deckId);
    const sorted = [...baseList].sort(
      (a, b) => parseTimestamp(b.archivedAt) - parseTimestamp(a.archivedAt)
    );

    const hydrated: DeckHistoryItem[] = [...sorted];
    const indicesNeedingFetch: number[] = [];

    for (let i = 0; i < hydrated.length; i++) {
      const item = hydrated[i];
      const hId = item.id || item.historyId;
      if (!hId) continue;

      if (Array.isArray(item.cards) && item.cards.length > 0) {
        this.historySnapshotCache.set(`${deckId}::${hId}`, item);
        continue;
      }

      const cached = this.historySnapshotCache.get(`${deckId}::${hId}`);
      if (cached && Array.isArray(cached.cards) && cached.cards.length > 0) {
        hydrated[i] = { ...item, cards: cached.cards };
        continue;
      }

      const expectedCount = item.cardCount ?? item.totalCards;
      if (expectedCount === undefined || expectedCount > 0) {
        indicesNeedingFetch.push(i);
      }
    }

    // Fetch missing snapshot card lists in controlled batches of 6
    const batchSize = 6;
    for (let start = 0; start < indicesNeedingFetch.length; start += batchSize) {
      const batch = indicesNeedingFetch.slice(start, start + batchSize);
      await Promise.all(
        batch.map(async (idx) => {
          const item = hydrated[idx];
          const hId = item.id || item.historyId;
          if (!hId) return;
          try {
            const full = await this.getDeckHistorySnapshot(deckId, hId);
            if (full && Array.isArray(full.cards)) {
              const merged: DeckHistoryItem = {
                ...item,
                ...full,
                id: item.id || full.id,
                historyId: item.historyId || full.historyId,
                archivedAt: item.archivedAt || full.archivedAt,
                cards: full.cards,
              };
              hydrated[idx] = merged;
              this.historySnapshotCache.set(`${deckId}::${hId}`, merged);
            }
          } catch (err) {
            console.warn(`[DeckService] Failed to hydrate snapshot ${hId}:`, err);
          }
        })
      );
    }

    return hydrated;
  }

  /**
   * Cleans up duplicate deck history snapshots where the playable card lists are identical,
   * keeping the OLDEST snapshot for each unique card list and deleting newer duplicates.
   */
  static async cleanupDuplicateDeckHistory(
    deckId: string,
    existingItems?: DeckHistoryItem[]
  ): Promise<{ history: DeckHistoryItem[]; removedCount: number }> {
    if (!deckId) {
      return { history: [], removedCount: 0 };
    }

    const inFlight = this.historyCleanupInFlight.get(deckId);
    if (inFlight) {
      return inFlight;
    }

    const run = (async () => {
      try {
        const hydrated = await this.hydrateDeckHistory(deckId, existingItems);
        if (hydrated.length === 0) {
          this.inMemoryDeckHistory.set(deckId, hydrated);
          return { history: hydrated, removedCount: 0 };
        }

        // Walk chronologically from OLDEST -> NEWEST so the oldest snapshot for each unique card list is kept
        const chronological = [...hydrated].reverse();
        const seenSignatures = new Map<string, string>();
        const duplicateIds: string[] = [];
        const survivingChronological: DeckHistoryItem[] = [];

        for (const item of chronological) {
          const hId = item.id || item.historyId;
          if (!hId) {
            survivingChronological.push(item);
            continue;
          }

          // Safety guard: never treat a snapshot as duplicate if its cards failed to load
          const expectedCount = item.cardCount ?? item.totalCards ?? 0;
          if ((!Array.isArray(item.cards) || item.cards.length === 0) && expectedCount > 0) {
            survivingChronological.push(item);
            continue;
          }

          const signature = getDeckCardListSignature(item.cards);
          if (seenSignatures.has(signature)) {
            duplicateIds.push(hId);
          } else {
            seenSignatures.set(signature, hId);
            survivingChronological.push(item);
          }
        }

        // Also prune the newest surviving snapshot if its playable card list is identical to the
        // currently saved deck (history should only hold prior versions, not a copy of Current Version).
        const savedDeck =
          this.lastSavedDecks.get(deckId) ||
          (!this.hasUnsavedChanges(deckId) ? this.inMemoryDecks.find((d) => d.id === deckId) : undefined);

        if (
          savedDeck &&
          Array.isArray(savedDeck.cards) &&
          savedDeck.cards.length > 0 &&
          survivingChronological.length > 0
        ) {
          const currentSavedSig = getDeckCardListSignature(savedDeck.cards);
          const newestSurviving = survivingChronological[survivingChronological.length - 1];
          const newestId = newestSurviving?.id || newestSurviving?.historyId;
          const expectedCount = newestSurviving?.cardCount ?? newestSurviving?.totalCards ?? 0;
          const hasLoadedCards =
            Array.isArray(newestSurviving?.cards) &&
            (newestSurviving.cards.length > 0 || expectedCount === 0);

          if (
            newestId &&
            hasLoadedCards &&
            getDeckCardListSignature(newestSurviving.cards) === currentSavedSig
          ) {
            duplicateIds.push(newestId);
          }
        }

        if (duplicateIds.length === 0) {
          this.inMemoryDeckHistory.set(deckId, hydrated);
          return { history: hydrated, removedCount: 0 };
        }

        const deletedIds = new Set<string>();
        const deleteBatchSize = 4;
        for (let i = 0; i < duplicateIds.length; i += deleteBatchSize) {
          const batch = duplicateIds.slice(i, i + deleteBatchSize);
          await Promise.all(
            batch.map(async (dupId) => {
              try {
                const ok = await this.deleteDeckHistory(deckId, dupId);
                if (ok) {
                  deletedIds.add(dupId);
                }
              } catch (err) {
                console.warn(`[DeckService] Failed to delete duplicate snapshot ${dupId}:`, err);
              }
            })
          );
        }

        const cleanedHistory = hydrated.filter((item) => {
          const hId = item.id || item.historyId;
          return !hId || !deletedIds.has(hId);
        });

        this.inMemoryDeckHistory.set(deckId, cleanedHistory);
        if (deletedIds.size > 0) {
          console.log(
            `[DeckService] Cleaned up ${deletedIds.size} duplicate snapshot(s) for deck ${deckId} (kept oldest for each unique list).`
          );
        }
        return { history: cleanedHistory, removedCount: deletedIds.size };
      } finally {
        this.historyCleanupInFlight.delete(deckId);
      }
    })();

    this.historyCleanupInFlight.set(deckId, run);
    return run;
  }

  /**
   * Revert a deck to a previous historical iteration snapshot.
   * Restores the snapshot cards, metadata, and commits it as the active deck.
   */
  static async revertToIteration(deckId: string, historyId: string): Promise<Deck | null> {
    const snapshot = await this.getDeckHistorySnapshot(deckId, historyId);
    if (!snapshot) {
      throw new Error(`Historical snapshot ${historyId} not found`);
    }

    const currentDeck = this.inMemoryDecks.find((d) => d.id === deckId);
    if (!currentDeck) {
      throw new Error(`Deck ${deckId} not found in memory`);
    }

    const restoredDeck: Deck = normalizeDeck({
      ...currentDeck,
      cards: snapshot.cards || [],
      commanderName: snapshot.commanderName !== undefined ? snapshot.commanderName : currentDeck.commanderName,
      commanderArtUrl: snapshot.commanderArtUrl !== undefined ? snapshot.commanderArtUrl : currentDeck.commanderArtUrl,
      commanderId: snapshot.commanderId !== undefined ? snapshot.commanderId : currentDeck.commanderId,
      commanderColorIdentity: snapshot.commanderColorIdentity !== undefined ? snapshot.commanderColorIdentity : currentDeck.commanderColorIdentity,
      format: (snapshot.format as MTGFormat) || currentDeck.format,
      updatedAt: Date.now(),
    });

    this.updateDeckInMemory(restoredDeck);
    await this.saveDeck(restoredDeck);
    return restoredDeck;
  }

  /**
   * Delete a specific historical iteration snapshot from Turso DB and memory
   * DELETE /deckbuilder/decks/{id}/history/{historyId}
   */
  static async deleteDeckHistory(deckId: string, historyId: string): Promise<boolean> {
    const inMem = this.inMemoryDeckHistory.get(deckId) || [];
    this.inMemoryDeckHistory.set(
      deckId,
      inMem.filter((h) => (h.id || h.historyId) !== historyId && h.historyId !== historyId && h.id !== historyId)
    );
    this.historySnapshotCache.delete(`${deckId}::${historyId}`);
    return deleteRemoteDeckHistory(deckId, historyId);
  }

  /**
   * Compare two deck iterations using remote API /mtgtools/comparefiles
   * and returns the generated Deck Summary text block and parsed diff.
   */
  static async compareDeckIterations(
    iterationA: Deck | DeckHistoryItem | DeckCard[] | string,
    iterationB: Deck | DeckHistoryItem | DeckCard[] | string,
    options?: {
      deckName?: string;
      versionAName?: string;
      versionBName?: string;
      commander?: string;
    }
  ): Promise<DeckComparisonSummaryResult> {
    return compareDeckIterationsWithApi(iterationA, iterationB, options);
  }

  /**
   * Compare two deck iterations (CompareDecks) using remote API /mtgtools/comparefiles
   * with optional Commander parameter passed in.
   */
  static async compareDecks(
    iterationA: Deck | DeckHistoryItem | DeckCard[] | string,
    iterationB: Deck | DeckHistoryItem | DeckCard[] | string,
    options?: {
      deckName?: string;
      versionAName?: string;
      versionBName?: string;
      commander?: string;
    }
  ): Promise<DeckComparisonSummaryResult> {
    return compareDeckIterationsWithApi(iterationA, iterationB, options);
  }

  static async CompareDecks(
    iterationA: Deck | DeckHistoryItem | DeckCard[] | string,
    iterationB: Deck | DeckHistoryItem | DeckCard[] | string,
    options?: {
      deckName?: string;
      versionAName?: string;
      versionBName?: string;
      commander?: string;
    }
  ): Promise<DeckComparisonSummaryResult> {
    return compareDeckIterationsWithApi(iterationA, iterationB, options);
  }

  /**
   * Resolves card name for API requests: preserves full name for split cards (Life // Death),
   * but sends only front face for non-split cards (Emeritus of Abundance).
   */
  static getCardApiName(
    cardOrName: DeckCard | { name?: string; layout?: string; backImageUrl?: string; type_line?: string } | string
  ): string {
    return getCardApiName(cardOrName);
  }

  /**
   * Checks if a card is an MTG split card (Life // Death).
   */
  static isSplitCard(
    cardOrName: DeckCard | { name?: string; layout?: string; backImageUrl?: string; type_line?: string } | string
  ): boolean {
    return isSplitCard(cardOrName);
  }

  static normalizeCard(card: any): DeckCard {
    return normalizeCard(card);
  }

  static normalizeDeck(deck: any): Deck {
    return normalizeDeck(deck);
  }

  static normalizeBinderCard(card: any): CollectionCard {
    return normalizeBinderCard(card);
  }

  static async enrichDeckCards(deck: Deck, options?: { persist?: boolean }): Promise<Deck> {
    return enrichDeckCards(deck, options);
  }

  static async enrichBinderCards(binderIdOrAll?: string): Promise<{ enrichedCount: number; totalCards: number }> {
    return enrichBinderCards(binderIdOrAll);
  }

  /**
   * Request BBCode markup from /mtgtools/getbbcode
   * @param color The MTG color or color combination name (e.g. 'Izzet', 'White', 'Colorless')
   * @param bbCodeType 1 = DeckUpdate, 2 = SetReviews, 3 = GameSummary (default: 3)
   */
  static async getBBCode(color: string, bbCodeType: number = 3): Promise<string> {
    return getRemoteBBCode(color, bbCodeType);
  }

  /**
   * Resolve canonical deck color name (e.g. 'Izzet', 'Azorius', 'Esper', 'White', 'Colorless')
   */
  static getDeckColorName(deck: Deck): string {
    return getDeckColorName(deck);
  }

  /**
   * Generates Game Summary BBCode (BBCodeType = 3) for a deck by passing in its color
   */
  static async getGameSummaryBBCode(deck: Deck): Promise<string> {
    const color = getDeckColorName(deck);
    return getRemoteBBCode(color, 3);
  }

  /**
   * Reset in-memory library state on user logout
   */
  public static clearUserData(): void {
    console.log('[DeckService] 🧹 Clearing user data on logout.');
    if (this.decksCachePersistTimer) {
      clearTimeout(this.decksCachePersistTimer);
      this.decksCachePersistTimer = null;
    }
    if (this.bindersCachePersistTimer) {
      clearTimeout(this.bindersCachePersistTimer);
      this.bindersCachePersistTimer = null;
    }
    if (this.binderSavedResetTimer) {
      clearTimeout(this.binderSavedResetTimer);
      this.binderSavedResetTimer = null;
    }
    this.binderRemoteSaveTimers.forEach((timer) => clearTimeout(timer));
    this.binderRemoteSaveTimers.clear();
    this.binderRemoteSaveQueued.clear();
    this.setBinderSaveState('idle');
    this.cachedFlatCollection = null;
    try {
      localStorage.removeItem(this.getCacheKey('decks'));
      localStorage.removeItem(this.getCacheKey('binders'));
      localStorage.removeItem(ARCHIVED_DECKS_STORAGE_KEY);
    } catch {}
    this.inMemoryDecks = [];
    this.inMemoryDeckHistory.clear();
    this.lastSavedDecks.clear();
    this.unsavedDeckIds.clear();
    this.inMemoryBinders = [];
    this.lastSyncedRemoteBinders.clear();
    this.bindersLoadedFromDb = false;
    this.hasInitialized = false;
    this.syncInFlight = null;
    this.quietBinderRefreshInFlight = null;
    this.setBindersLoading(false);
    this.notifyDecks();
    this.notifyBinders();
    this.notifyUnsavedChanges();
    this.setStatus('synced');
  }

  public static handleAuthChange(user: { userId?: string; username?: string } | null): void {
    const nextUserKey = user ? (user.userId || user.username || '__authenticated__') : null;
    if (nextUserKey) {
      if (this.lastAuthUserKey === nextUserKey && (this.syncInFlight || this.bindersLoadedFromDb)) {
        return;
      }
      const userChanged = this.lastAuthUserKey !== null && this.lastAuthUserKey !== nextUserKey;
      this.lastAuthUserKey = nextUserKey;
      if (userChanged) {
        this.inMemoryBinders = [];
        this.lastSyncedRemoteBinders.clear();
        this.bindersLoadedFromDb = false;
        this.notifyBinders();
      }
      console.log(`[DeckService] 🔑 User authenticated as "${user?.username}". Preloading decks and binders from DB...`);
      this.syncWithRemote();
    } else {
      this.lastAuthUserKey = null;
      console.log('[DeckService] 🔒 User logged out. Clearing local library data.');
      this.clearUserData();
    }
  }
}

// Wire auth state changes to DeckService sync & cleanup (immediately preloads decks & binders on startup when logged in)
AuthService.onAuthStateChanged((user) => {
  DeckService.handleAuthChange(user);
});

/**
 * Re-export remote API layout and picklist helpers
 */
export { createDeckListApi, createDeckPickListApi, getDeckColorStyle, generateDeckPickListLocal };

/**
 * Backward compatibility alias
 */
export const StorageService = DeckService;
