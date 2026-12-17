/**
 * Gamechanger Service
 * Centralized service for tracking and querying MTG Gamechangers and their categories
 * exclusively from API responses (Frostpoint /deckbuilder/cards/lookup & /deckbuilder/cards/search).
 *
 * Zero card names are hardcoded — IsGamechanger and Category always come from API data.
 */

import { getApiBaseUrl } from '../config/apiConfig';
import { Deck, DeckCard } from '../types/mtg';

const STORAGE_CACHE_KEY = 'mtg_gamechangers_cache_v4';
const PREVIOUS_CACHE_KEYS = ['mtg_gamechangers_cache_v3', 'mtg_gamechangers_cache_v2'];

export interface GamechangerCacheEntry {
  isGamechanger: boolean;
  category: string | null;
  verifiedFromApi?: boolean;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class GamechangerService {
  // Map of normalized card name (lowercase) -> { isGamechanger, category, verifiedFromApi }
  private static cache: Map<string, GamechangerCacheEntry> = new Map();
  private static sessionVerifiedNames: Set<string> = new Set();
  private static isInitialized = false;
  private static listeners: Set<() => void> = new Set();
  private static activeQueries: Map<string, Promise<boolean>> = new Map();
  private static activeHydration: Promise<void> | null = null;

  /**
   * Initialize cache from localStorage
   */
  private static init() {
    if (this.isInitialized) return;
    this.isInitialized = true;

    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem(STORAGE_CACHE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (typeof parsed === 'object' && parsed !== null) {
            for (const [k, v] of Object.entries(parsed)) {
              const key = this.normalizeName(k);
              if (!key) continue;
              if (typeof v === 'boolean') {
                this.cache.set(key, {
                  isGamechanger: v,
                  category: null,
                  verifiedFromApi: false,
                });
              } else if (v && typeof v === 'object') {
                const entry = v as any;
                const cat =
                  typeof entry.category === 'string' && entry.category.trim() !== ''
                    ? entry.category.trim().toLowerCase()
                    : null;
                this.cache.set(key, {
                  isGamechanger: Boolean(entry.isGamechanger),
                  category: cat,
                  verifiedFromApi: Boolean(entry.verifiedFromApi),
                });
              }
            }
          }
        } else {
          // Seed only positive gamechanger hints (unverified) from older cache keys so any poisoned false entries are discarded
          for (const legacyKey of PREVIOUS_CACHE_KEYS) {
            const legacyRaw = localStorage.getItem(legacyKey);
            if (!legacyRaw) continue;
            try {
              const legacyParsed = JSON.parse(legacyRaw);
              if (typeof legacyParsed === 'object' && legacyParsed !== null) {
                for (const [k, v] of Object.entries(legacyParsed)) {
                  const key = this.normalizeName(k);
                  if (!key || this.cache.has(key)) continue;
                  if (v === true) {
                    this.cache.set(key, {
                      isGamechanger: true,
                      category: null,
                      verifiedFromApi: false,
                    });
                  } else if (v && typeof v === 'object' && (v as any).isGamechanger === true) {
                    const entry = v as any;
                    const cat =
                      typeof entry.category === 'string' && entry.category.trim() !== ''
                        ? entry.category.trim().toLowerCase()
                        : null;
                    this.cache.set(key, {
                      isGamechanger: true,
                      category: cat,
                      verifiedFromApi: false,
                    });
                  }
                }
              }
            } catch {
              // ignore malformed legacy cache
            }
          }
          localStorage.removeItem('mtg_gamechangers_cache_v3');
        }
      } catch (err) {
        console.warn('[GamechangerService] Error reading cached gamechangers:', err);
      }
    }
  }

  /**
   * Persist in-memory cache to localStorage
   */
  private static persistCache() {
    if (typeof window === 'undefined') return;
    try {
      const obj: Record<string, GamechangerCacheEntry> = {};
      this.cache.forEach((val, key) => {
        // Persist gamechangers (with category) and API-verified non-gamechangers
        if (val.isGamechanger || val.verifiedFromApi) {
          obj[key] = {
            isGamechanger: val.isGamechanger,
            category: val.category,
            verifiedFromApi: val.verifiedFromApi,
          };
        }
      });
      localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(obj));
    } catch (err) {
      console.warn('[GamechangerService] Error persisting cache:', err);
    }
  }

  /**
   * Subscribe to cache updates
   */
  static subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private static notify() {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.error(e);
      }
    });
  }

  /**
   * Normalize a card name for cache lookup
   */
  static normalizeName(name: string): string {
    if (!name || typeof name !== 'string') return '';
    return name
      .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035`]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
      .split(' // ')[0]
      .replace(/\s*[\(\[].*?[\)\]]/g, '')
      .toLowerCase()
      .trim();
  }

  /**
   * Extracts gamechanger boolean status directly from API payload property
   */
  static extractIsGamechanger(raw: any): boolean {
    if (!raw) return false;
    return Boolean(
      raw.isGameChanger === true ||
      raw.isGameChanger === 'true' ||
      raw.IsGameChanger === true ||
      raw.IsGameChanger === 'true' ||
      raw.isGamechanger === true ||
      raw.isGamechanger === 'true' ||
      raw.is_gamechanger === true ||
      raw.is_gamechanger === 'true' ||
      raw.game_changer === true ||
      raw.game_changer === 'true' ||
      raw.is_game_changer === true ||
      raw.is_game_changer === 'true' ||
      raw.gameChanger === true ||
      raw.IsGamechanger === true ||
      raw.GameChanger === true ||
      raw.gamechanger === true
    );
  }

  /**
   * Extracts gamechanger category directly from API payload property
   */
  static extractGamechangerCategory(raw: any): string | null {
    if (!raw || typeof raw !== 'object') return null;
    const val =
      raw.game_changer_category ??
      raw.gameChangerCategory ??
      raw.GameChangerCategory ??
      raw.gamechanger_category ??
      raw.game_changer_type ??
      raw.gameChangerType;
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim().toLowerCase();
    }
    return null;
  }

  private static hasExplicitFrostpointFields(raw: any): boolean {
    if (!raw || typeof raw !== 'object') return false;
    return (
      Object.prototype.hasOwnProperty.call(raw, 'game_changer_category') ||
      Object.prototype.hasOwnProperty.call(raw, 'gameChangerCategory') ||
      Object.prototype.hasOwnProperty.call(raw, 'GameChangerCategory') ||
      Object.prototype.hasOwnProperty.call(raw, 'is_game_changer')
    );
  }

  /**
   * Detects Frostpoint /lookup unresolved placeholder stubs so they never overwrite real card state.
   * Frostpoint returns two stub shapes on misses:
   *  1) { id: null, scryfall_id: null, oracle_id: null, name: "<name>", is_game_changer: false }
   *  2) { id: "<uuid>", scryfall_id: "<uuid>", oracle_id: null, name: "<uuid>", set: null, type_line: "" }
   */
  private static isUnresolvedStub(raw: any): boolean {
    if (!raw || typeof raw !== 'object') return true;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) return true;
    if (raw.id === null || raw.id === undefined) return true;
    if (raw.scryfall_id === null) return true;
    if (UUID_REGEX.test(name) && raw.oracle_id == null) return true;
    if (
      raw.oracle_id == null &&
      !raw.set &&
      !raw.set_code &&
      !raw.type_line &&
      !raw.type &&
      !raw.image_url &&
      !raw.image_uris
    ) {
      return true;
    }
    return false;
  }

  /**
   * Identifies raw Frostpoint catalog API records (distinguishing them from normalized DeckCard/CollectionCard objects).
   */
  private static isFrostpointCatalogRecord(raw: any): boolean {
    if (!raw || typeof raw !== 'object') return false;
    if (this.isUnresolvedStub(raw)) return false;
    const isAppDeckOrBinderCard =
      Object.prototype.hasOwnProperty.call(raw, 'quantity') ||
      Object.prototype.hasOwnProperty.call(raw, 'scryfallId') ||
      Object.prototype.hasOwnProperty.call(raw, 'acquiredPrice') ||
      Object.prototype.hasOwnProperty.call(raw, 'currentPriceUsd');
    if (isAppDeckOrBinderCard) return false;
    return this.hasExplicitFrostpointFields(raw) && Boolean(raw.oracle_id || raw.scryfall_id || raw.related_uris);
  }

  /**
   * Returns API-verified status & category if available in cache (or on a raw Frostpoint catalog record).
   */
  static getVerifiedStatus(cardOrName: any): { isGamechanger: boolean; category: string | null } | undefined {
    this.init();
    if (!cardOrName) return undefined;

    const nameStr = typeof cardOrName === 'string' ? cardOrName : cardOrName?.name;
    const clean = this.normalizeName(nameStr || '');
    const cached = clean ? this.cache.get(clean) : undefined;

    if (cached && cached.verifiedFromApi) {
      return {
        isGamechanger: cached.isGamechanger,
        category: cached.category,
      };
    }

    if (typeof cardOrName === 'object' && this.isFrostpointCatalogRecord(cardOrName)) {
      const isGc = this.extractIsGamechanger(cardOrName);
      const cat = this.extractGamechangerCategory(cardOrName);
      if (!isGc || cat !== null) {
        return { isGamechanger: isGc, category: cat };
      }
    }

    return undefined;
  }

  /**
   * Check if a card is currently known as a gamechanger in cache or on card object
   */
  static isKnownGamechanger(cardOrName: any): boolean {
    this.init();
    if (!cardOrName) return false;

    const verified = this.getVerifiedStatus(cardOrName);
    if (verified !== undefined) {
      return verified.isGamechanger;
    }

    if (typeof cardOrName === 'object') {
      if (this.extractIsGamechanger(cardOrName)) {
        return true;
      }
    }

    const nameStr = typeof cardOrName === 'string' ? cardOrName : cardOrName?.name;
    const clean = this.normalizeName(nameStr || '');
    if (!clean) return false;

    return this.cache.get(clean)?.isGamechanger === true;
  }

  /**
   * Returns the gamechanger category (e.g. 'disruption', 'tutor', 'fastmana', 'advantage', 'combo')
   * from either the card object or API cache.
   */
  static getKnownCategory(cardOrName: any): string | null {
    this.init();
    if (!cardOrName) return null;

    if (typeof cardOrName === 'object') {
      const directCat = this.extractGamechangerCategory(cardOrName);
      if (directCat) {
        const clean = this.normalizeName(cardOrName.name || '');
        if (clean) {
          const prev = this.cache.get(clean);
          if (!prev || prev.category !== directCat) {
            this.cache.set(clean, {
              isGamechanger: prev?.isGamechanger || this.extractIsGamechanger(cardOrName),
              category: directCat,
              verifiedFromApi: prev?.verifiedFromApi || this.isFrostpointCatalogRecord(cardOrName),
            });
          }
        }
        return directCat;
      }
    }

    const nameStr = typeof cardOrName === 'string' ? cardOrName : cardOrName?.name;
    const clean = this.normalizeName(nameStr || '');
    if (!clean) return null;

    return this.cache.get(clean)?.category ?? null;
  }

  /**
   * Determines whether a card still needs a Frostpoint API sync in the current browser session
   * (either not checked this session, or marked gamechanger without a category).
   */
  static needsFrostpointSync(cardOrName: any): boolean {
    this.init();
    const nameStr = typeof cardOrName === 'string' ? cardOrName : cardOrName?.name;
    const clean = this.normalizeName(nameStr || '');
    if (!clean) return false;
    if (!this.sessionVerifiedNames.has(clean)) return true;
    const entry = this.cache.get(clean);
    if (entry?.isGamechanger && !entry.category) return true;
    return false;
  }

  /**
   * Query a single card from API and update cache
   */
  static async queryCardGamechanger(cardName: string): Promise<boolean> {
    this.init();
    const clean = this.normalizeName(cardName);
    if (!clean) return false;

    if (this.activeQueries.has(clean)) {
      return this.activeQueries.get(clean)!;
    }

    const queryPromise = (async () => {
      try {
        const results = await this.queryGamechangersFromApi([cardName]);
        return results.get(clean) ?? this.cache.get(clean)?.isGamechanger ?? false;
      } finally {
        this.activeQueries.delete(clean);
      }
    })();

    this.activeQueries.set(clean, queryPromise);
    return queryPromise;
  }

  /**
   * Register card gamechanger data directly from any lookup/search response
   */
  static registerCardsFromLookup(cardList: Array<any>) {
    this.init();
    if (!cardList || !Array.isArray(cardList) || cardList.length === 0) return;

    let anyChanged = false;
    for (const raw of cardList) {
      if (this.isUnresolvedStub(raw)) continue;

      const clean = this.normalizeName(raw.name);
      if (!clean) continue;

      const isFromFrostpoint = this.isFrostpointCatalogRecord(raw);
      const isGc = this.extractIsGamechanger(raw);
      const rawCat = this.extractGamechangerCategory(raw);
      const previous = this.cache.get(clean);

      if (isFromFrostpoint) {
        this.sessionVerifiedNames.add(clean);
      }

      // Preserve existing Frostpoint category/status if incoming payload (e.g. Scryfall fallback) lacks Frostpoint category fields
      const nextIsGc = isFromFrostpoint
        ? isGc
        : (previous?.verifiedFromApi ? previous.isGamechanger : (isGc || Boolean(previous?.isGamechanger)));
      const nextCat = isFromFrostpoint
        ? rawCat
        : (previous?.verifiedFromApi ? previous.category : (rawCat ?? previous?.category ?? null));
      const nextVerified = Boolean(isFromFrostpoint || previous?.verifiedFromApi);

      if (
        !previous ||
        previous.isGamechanger !== nextIsGc ||
        previous.category !== nextCat ||
        previous.verifiedFromApi !== nextVerified
      ) {
        this.cache.set(clean, {
          isGamechanger: nextIsGc,
          category: nextCat,
          verifiedFromApi: nextVerified,
        });
        anyChanged = true;
      }
    }

    if (anyChanged) {
      this.persistCache();
      this.notify();
    }
  }

  /**
   * Query gamechanger status and categories for cards directly from Frostpoint API.
   * Uses POST /deckbuilder/cards/lookup (preferring Scryfall IDs for batch efficiency),
   * and falls back to GET /deckbuilder/cards/search for any cards without valid Scryfall IDs
   * or unresolved by /lookup (e.g. alternate printings not in local catalog).
   */
  static async queryGamechangersFromApi(
    cardsOrNames: Array<string | { name?: string; scryfallId?: string; id?: string }>
  ): Promise<Map<string, boolean>> {
    this.init();
    const results = new Map<string, boolean>();
    if (!cardsOrNames || cardsOrNames.length === 0) return results;

    const uniqueItems = new Map<string, { clean: string; rawName: string; id?: string }>();

    for (const item of cardsOrNames) {
      const rawName = typeof item === 'string' ? item : (typeof item?.name === 'string' ? item.name : '');
      const clean = this.normalizeName(rawName);
      if (!clean) continue;

      const frontName = rawName
        .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035`]/g, "'")
        .split(' // ')[0]
        .replace(/\s*[\(\[].*?[\)\]]/g, '')
        .trim();

      const isAppCard =
        typeof item === 'object' &&
        item !== null &&
        (Object.prototype.hasOwnProperty.call(item, 'scryfallId') ||
          Object.prototype.hasOwnProperty.call(item, 'quantity'));
      const rawId =
        typeof item === 'object' && item !== null
          ? (isAppCard ? item.scryfallId : (item.scryfallId || item.id))
          : undefined;
      const validId = rawId && UUID_REGEX.test(rawId) ? rawId : undefined;

      const existing = uniqueItems.get(clean);
      if (!existing) {
        uniqueItems.set(clean, { clean, rawName: frontName || rawName, id: validId });
      } else if (!existing.id && validId) {
        existing.id = validId;
      }
    }

    if (uniqueItems.size === 0) return results;

    const frostpointBase = getApiBaseUrl().replace(/\/+$/, '');
    const itemsWithId = Array.from(uniqueItems.values()).filter((it) => Boolean(it.id));
    const unresolvedByName: Array<{ clean: string; rawName: string }> = Array.from(uniqueItems.values())
      .filter((it) => !it.id)
      .map(({ clean, rawName }) => ({ clean, rawName }));

    let anyChanged = false;

    const ingestCard = (raw: any, requestedClean?: string) => {
      if (this.isUnresolvedStub(raw)) return false;

      const clean = this.normalizeName(raw.name) || requestedClean || '';
      if (!clean) return false;

      const isGc = this.extractIsGamechanger(raw);
      const cat = this.extractGamechangerCategory(raw);
      const previous = this.cache.get(clean);

      this.sessionVerifiedNames.add(clean);
      results.set(clean, isGc);

      if (
        !previous ||
        previous.isGamechanger !== isGc ||
        previous.category !== cat ||
        !previous.verifiedFromApi
      ) {
        this.cache.set(clean, {
          isGamechanger: isGc,
          category: cat,
          verifiedFromApi: true,
        });
        anyChanged = true;
      }
      return true;
    };

    // 1. Batch lookup by Scryfall UUID via POST /deckbuilder/cards/lookup
    const chunkSize = 75;
    for (let i = 0; i < itemsWithId.length; i += chunkSize) {
      const chunk = itemsWithId.slice(i, i + chunkSize);
      try {
        const res = await fetch(`${frostpointBase}/deckbuilder/cards/lookup`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
          },
          body: JSON.stringify(chunk.map((it) => ({ id: it.id }))),
        });

        const resolvedInChunk = new Set<string>();
        if (res.ok) {
          const json = await res.json();
          const cardList = json.data && Array.isArray(json.data) ? json.data : [];
          for (const raw of cardList) {
            const clean = this.normalizeName(raw?.name || '');
            if (clean && ingestCard(raw, clean)) {
              resolvedInChunk.add(clean);
            }
          }
        }

        // Queue any chunk items that /lookup failed to resolve for exact-name search fallback
        for (const it of chunk) {
          if (!resolvedInChunk.has(it.clean)) {
            unresolvedByName.push({ clean: it.clean, rawName: it.rawName });
          }
        }
      } catch (err) {
        console.warn('[GamechangerService] Error querying API lookup:', err);
        for (const it of chunk) {
          unresolvedByName.push({ clean: it.clean, rawName: it.rawName });
        }
      }
    }

    // 2. Fallback via GET /deckbuilder/cards/search?name=... for any items without valid UUID or missed by /lookup
    if (unresolvedByName.length > 0) {
      const seenFallback = new Set<string>();
      const fallbackQueue = unresolvedByName.filter((it) => {
        if (seenFallback.has(it.clean) || results.has(it.clean)) return false;
        seenFallback.add(it.clean);
        return true;
      });

      const concurrency = 6;
      for (let i = 0; i < fallbackQueue.length; i += concurrency) {
        const batch = fallbackQueue.slice(i, i + concurrency);
        await Promise.all(
          batch.map(async (item) => {
            try {
              const res = await fetch(
                `${frostpointBase}/deckbuilder/cards/search?name=${encodeURIComponent(item.rawName)}&limit=25`,
                { headers: { 'Accept': 'application/json' } }
              );
              if (res.ok) {
                const json = await res.json();
                const rows: any[] = Array.isArray(json?.data) ? json.data : [];
                const exact = rows.find(
                  (r) => this.normalizeName(r?.name || '') === item.clean
                );
                if (exact) {
                  ingestCard(exact, item.clean);
                }
              }
            } catch {
              // Non-fatal fallback error
            }
          })
        );
      }
    }

    if (anyChanged) {
      this.persistCache();
      this.notify();
    }

    return results;
  }

  /**
   * Hydrates Gamechanger flags and categories for all cards in a list that need Frostpoint API verification.
   */
  static async hydrateCardsFromApi(
    cards: Array<{ name?: string; scryfallId?: string; id?: string }>
  ): Promise<void> {
    this.init();
    if (!cards || cards.length === 0) return;
    const pending = cards.filter((c) => c?.name && this.needsFrostpointSync(c));
    if (pending.length === 0) return;

    if (this.activeHydration) {
      await this.activeHydration;
      const stillPending = cards.filter((c) => c?.name && this.needsFrostpointSync(c));
      if (stillPending.length === 0) return;
    }

    const run = (async () => {
      try {
        await this.queryGamechangersFromApi(pending);
      } finally {
        this.activeHydration = null;
      }
    })();
    this.activeHydration = run;
    await run;
  }

  /**
   * Synchronizes an entire Deck with pre-hydrated card metadata in-memory.
   * Returns the updated Deck with accurate game_changer, isGamechanger, and game_changer_category flags.
   */
  static async syncDeckGamechangers(
    deck: Deck
  ): Promise<{ deck: Deck; hasChanges: boolean }> {
    this.init();
    if (!deck || !Array.isArray(deck.cards) || deck.cards.length === 0) {
      return { deck, hasChanges: false };
    }

    let hasChanges = false;
    const updatedCards = deck.cards.map((c: DeckCard) => {
      const clean = this.normalizeName(c.name);
      const cacheEntry = this.cache.get(clean);
      const cardVal = this.extractIsGamechanger(c);
      const cardCat = this.extractGamechangerCategory(c);

      const isGc = cacheEntry?.verifiedFromApi
        ? cacheEntry.isGamechanger
        : (cardVal || cacheEntry?.isGamechanger || false);
      const nextCat = cacheEntry?.verifiedFromApi
        ? cacheEntry.category
        : (cacheEntry?.category ?? cardCat ?? null);

      if (
        c.game_changer !== isGc ||
        c.isGamechanger !== isGc ||
        (c as any).isGameChanger !== isGc ||
        (c as any).IsGameChanger !== isGc ||
        (c.game_changer_category ?? null) !== nextCat ||
        (c.gameChangerCategory ?? null) !== nextCat
      ) {
        hasChanges = true;
        return {
          ...c,
          game_changer: isGc,
          is_game_changer: isGc,
          isGamechanger: isGc,
          isGameChanger: isGc,
          IsGameChanger: isGc,
          game_changer_category: nextCat,
          gameChangerCategory: nextCat,
        };
      }
      return c;
    });

    if (hasChanges) {
      return {
        deck: {
          ...deck,
          cards: updatedCards,
        },
        hasChanges: true,
      };
    }

    return { deck, hasChanges: false };
  }
}
