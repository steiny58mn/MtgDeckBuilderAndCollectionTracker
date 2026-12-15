/**
 * Authoritative Magic: The Gathering set icon lookup powered by Scryfall's /sets API.
 * Fetches the full set catalog once and caches code/name -> icon_svg_uri mappings in
 * memory and localStorage (7-day TTL) so promo, commander, secret lair, and subset icons
 * resolve accurately.
 */

interface CachedSetEntry {
  c: string; // lowercase set code
  n: string; // set display name
  i: string; // official Scryfall icon_svg_uri
  p?: string; // optional parent_set_code
}

interface StoredSetCatalog {
  version: number;
  fetchedAt: number;
  sets: CachedSetEntry[];
}

const STORAGE_KEY = 'mtg_scryfall_sets_catalog_v1';
const CATALOG_VERSION = 1;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const iconByCode = new Map<string, string>();
const iconByName = new Map<string, string>();
const nameByCode = new Map<string, string>();
const parentByCode = new Map<string, string>();

let hasHydratedFromStorage = false;
let hasFetchedRemote = false;
let fetchPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

function normalizeKey(value?: string | null): string {
  return (value || '').trim().toLowerCase();
}

function hydrateEntries(entries: CachedSetEntry[]): void {
  for (const entry of entries) {
    const code = normalizeKey(entry.c);
    const name = normalizeKey(entry.n);
    if (code && entry.i) {
      iconByCode.set(code, entry.i);
    }
    if (code && entry.n) {
      nameByCode.set(code, entry.n);
    }
    if (code && entry.p) {
      parentByCode.set(code, normalizeKey(entry.p));
    }
    if (name && entry.i && !iconByName.has(name)) {
      iconByName.set(name, entry.i);
    }
  }
}

function hydrateFromLocalStorage(): boolean {
  if (hasHydratedFromStorage) return iconByCode.size > 0;
  hasHydratedFromStorage = true;
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const parsed: StoredSetCatalog = JSON.parse(raw);
    if (
      parsed &&
      parsed.version === CATALOG_VERSION &&
      Array.isArray(parsed.sets) &&
      parsed.sets.length > 0
    ) {
      hydrateEntries(parsed.sets);
      const isFresh = Date.now() - (parsed.fetchedAt || 0) < CACHE_TTL_MS;
      if (isFresh) {
        hasFetchedRemote = true;
      }
      return true;
    }
  } catch {
    // Ignore storage read/parse errors
  }
  return false;
}

function notifyListeners(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

export const SetIconService = {
  /**
   * Ensures the full Scryfall set catalog is loaded into memory.
   * Safe to call repeatedly — deduplicates concurrent fetches.
   */
  ensureLoaded(): Promise<void> {
    hydrateFromLocalStorage();
    if (hasFetchedRemote && iconByCode.size > 0) {
      return Promise.resolve();
    }
    if (fetchPromise) return fetchPromise;

    fetchPromise = (async () => {
      try {
        const res = await fetch('https://api.scryfall.com/sets', {
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) return;
        const payload = await res.json();
        const rawSets = Array.isArray(payload?.data) ? payload.data : [];
        const compact: CachedSetEntry[] = [];
        for (const s of rawSets) {
          if (!s?.code || !s?.icon_svg_uri) continue;
          compact.push({
            c: String(s.code).toLowerCase(),
            n: String(s.name || ''),
            i: String(s.icon_svg_uri),
            ...(s.parent_set_code ? { p: String(s.parent_set_code).toLowerCase() } : {}),
          });
        }
        if (compact.length > 0) {
          hydrateEntries(compact);
          hasFetchedRemote = true;
          try {
            const toStore: StoredSetCatalog = {
              version: CATALOG_VERSION,
              fetchedAt: Date.now(),
              sets: compact,
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
          } catch {
            // Ignore quota errors
          }
          notifyListeners();
        }
      } catch {
        // Network error — fallback URLs still work
      } finally {
        fetchPromise = null;
      }
    })();

    return fetchPromise;
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /**
   * Returns the official Scryfall SVG URI for a set code or set name.
   */
  getSetIconUrl(setCode?: string | null, setName?: string | null): string | null {
    hydrateFromLocalStorage();
    const code = normalizeKey(setCode);
    const name = normalizeKey(setName);

    if (code) {
      const exact = iconByCode.get(code);
      if (exact) return exact;
      const parent = parentByCode.get(code);
      if (parent && iconByCode.has(parent)) {
        return iconByCode.get(parent)!;
      }
    }

    if (name) {
      const byName = iconByName.get(name);
      if (byName) return byName;
    }

    // Immediate direct fallback while the full /sets catalog finishes loading
    if (code && /^[a-z0-9]{2,6}$/.test(code)) {
      return `https://svgs.scryfall.io/sets/${code}.svg`;
    }

    return null;
  },

  /**
   * Returns a fallback SVG URL (for promo/token set codes like "pmkm" -> "mkm")
   * if a direct SVG fetch fails before the catalog finishes loading.
   */
  getFallbackSetIconUrl(setCode?: string | null): string | null {
    const code = normalizeKey(setCode);
    if (!code) return null;
    const parent = parentByCode.get(code);
    if (parent) {
      return iconByCode.get(parent) || `https://svgs.scryfall.io/sets/${parent}.svg`;
    }
    if (code.length === 4 && (code.startsWith('p') || code.startsWith('t') || code.startsWith('f'))) {
      const trimmed = code.slice(1);
      return iconByCode.get(trimmed) || `https://svgs.scryfall.io/sets/${trimmed}.svg`;
    }
    return null;
  },

  /**
   * Returns the canonical full set name for a given set code, if known.
   */
  getSetName(setCode?: string | null): string | null {
    hydrateFromLocalStorage();
    const code = normalizeKey(setCode);
    return code ? nameByCode.get(code) || null : null;
  },

  isCatalogLoaded(): boolean {
    hydrateFromLocalStorage();
    return iconByCode.size > 0;
  },
};
