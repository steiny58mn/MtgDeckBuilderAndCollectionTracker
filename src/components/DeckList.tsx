import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { ConfirmModal } from "./ConfirmModal";
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Plus,
  Layers,
  Copy,
  Trash2,
  Search,
  FolderPlus,
  Upload,
  ExternalLink,
  Archive,
  ArchiveRestore,
  Boxes,
  Tag,
  X,
  Zap,
  CheckCircle2,
  AlertTriangle,
  FolderOpen,
} from 'lucide-react';
import { Deck, MTGFormat, CollectionCard } from '../types/mtg';
import {
  calculateDeckStats,
  buildCollectionLookup,
  calculateDeckCompletion,
  buildCrossDeckUsageMap,
  canHaveAnyNumberOfCopies,
  getDeckCommander,
  getDeckColorName,
  getResolvedCardColorIdentity,
  sortWUBRG,
  calculateCommanderSaltAndPower,
  detectGamechangers,
} from '../utils/deckUtils';
import { getCardNames, normalizeCardQuotes } from '../utils/cardNameUtils';
import { DeckExportModal } from './DeckExportModal';
import { DeckService } from '../services/deckService';
import { GamechangerService } from '../services/gamechangerService';
import { scrollToTop } from '../utils/scrollUtils';

interface DeckListProps {
  isActive?: boolean;
  decks: Deck[];
  onSelectDeck: (deck: Deck) => void;
  onCreateDeck: (newDeck: Partial<Deck>) => void;
  onDuplicateDeck: (deck: Deck) => void;
  onDeleteDeck: (deckId: string) => void;
  onToggleArchiveDeck?: (deck: Deck, isArchived: boolean) => Promise<void> | void;
  onUpdateDeckTags?: (deck: Deck, tags: string[]) => Promise<void> | void;
  onSaveDeck?: (deckToSave: Deck) => Promise<void> | void;
  onImportDeck?: (newDeck: Deck, shouldSaveCurrentDeck: boolean) => Promise<void>;
  onImportOverwriteDeck?: (overwrittenDeck: Deck, originalDeck?: Deck) => Promise<void>;
  onBatchImportCompleted?: (count: number) => void;
}

type SortOption =
  | 'name'
  | 'completion'
  | 'updated'
  | 'price-desc'
  | 'price-asc'
  | 'cards-desc'
  | 'bracket-desc'
  | 'color';

const COLOR_PIP_META: Record<
  'W' | 'U' | 'B' | 'R' | 'G' | 'C',
  { label: string; activeClass: string; pipClass: string }
> = {
  W: {
    label: 'White',
    activeClass: 'bg-amber-100 text-amber-950 border-amber-300 ring-2 ring-amber-300/60',
    pipClass: 'bg-amber-100 text-amber-950 border-amber-300',
  },
  U: {
    label: 'Blue',
    activeClass: 'bg-sky-500 text-white border-sky-300 ring-2 ring-sky-400/60',
    pipClass: 'bg-sky-600 text-white border-sky-400',
  },
  B: {
    label: 'Black',
    activeClass: 'bg-neutral-800 text-slate-100 border-slate-400 ring-2 ring-slate-400/50',
    pipClass: 'bg-neutral-800 text-slate-200 border-neutral-500',
  },
  R: {
    label: 'Red',
    activeClass: 'bg-rose-600 text-white border-rose-300 ring-2 ring-rose-400/60',
    pipClass: 'bg-rose-600 text-white border-rose-400',
  },
  G: {
    label: 'Green',
    activeClass: 'bg-emerald-600 text-white border-emerald-300 ring-2 ring-emerald-400/60',
    pipClass: 'bg-emerald-600 text-white border-emerald-400',
  },
  C: {
    label: 'Colorless',
    activeClass: 'bg-zinc-400 text-zinc-950 border-zinc-200 ring-2 ring-zinc-300/60',
    pipClass: 'bg-zinc-400 text-zinc-950 border-zinc-300',
  },
};

const COLOR_ORDER: ('W' | 'U' | 'B' | 'R' | 'G' | 'C')[] = ['W', 'U', 'B', 'R', 'G', 'C'];

const PRESET_DECK_TAGS = [
  'Precon Upgrade',
  'cEDH',
  'Casual',
  'Tribal',
  'Budget',
  'Combo',
  'Tokens',
  'Spellslinger',
  'Voltron',
];

const toDeckBannerArtUrl = (
  rawUrl?: string,
  fallbackScryfallId?: string
): { url: string | undefined; isArtCrop: boolean } => {
  if (rawUrl && typeof rawUrl === 'string') {
    const trimmed = rawUrl.trim();
    if (trimmed) {
      if (trimmed.includes('/art_crop/') || trimmed.includes('version=art_crop')) {
        return { url: trimmed, isArtCrop: true };
      }
      if (/cards\.scryfall\.io\/(normal|large|small|border_crop|png)\//.test(trimmed)) {
        return {
          url: trimmed
            .replace(/\/(normal|large|small|border_crop|png)\//, '/art_crop/')
            .replace(/\.png(\?|$)/, '.jpg$1'),
          isArtCrop: true,
        };
      }
      if (trimmed.includes('api.scryfall.com/cards/') && trimmed.includes('format=image')) {
        if (/version=(normal|large|small|border_crop|png)/.test(trimmed)) {
          return {
            url: trimmed.replace(/version=(normal|large|small|border_crop|png)/, 'version=art_crop'),
            isArtCrop: true,
          };
        }
        return { url: `${trimmed}&version=art_crop`, isArtCrop: true };
      }
      if (fallbackScryfallId) {
        return {
          url: `https://api.scryfall.com/cards/${fallbackScryfallId}?format=image&version=art_crop`,
          isArtCrop: true,
        };
      }
      return { url: trimmed, isArtCrop: false };
    }
  }
  if (fallbackScryfallId) {
    return {
      url: `https://api.scryfall.com/cards/${fallbackScryfallId}?format=image&version=art_crop`,
      isArtCrop: true,
    };
  }
  return { url: undefined, isArtCrop: false };
};

const getDeckColorIdentityList = (deck: Deck): ('W' | 'U' | 'B' | 'R' | 'G' | 'C')[] => {
  const cmdrInfo = getDeckCommander(deck);
  let colors: string[] = cmdrInfo.colorIdentity || [];

  if (colors.length === 0 && Array.isArray(deck.commanderColorIdentity) && deck.commanderColorIdentity.length > 0) {
    colors = deck.commanderColorIdentity;
  }

  if (colors.length === 0) {
    const inferred = new Set<string>();
    (Array.isArray(deck.cards) ? deck.cards : []).forEach((c) => {
      if (!c) return;
      const cat = (typeof c.category === 'string' ? c.category : 'main').toLowerCase();
      if (cat === 'sideboard' || cat === 'maybeboard') return;
      const resolved = getResolvedCardColorIdentity(c);
      resolved.forEach((col) => {
        const up = String(col || '').toUpperCase();
        if (up === 'W' || up === 'U' || up === 'B' || up === 'R' || up === 'G') {
          inferred.add(up);
        }
      });
    });
    colors = Array.from(inferred);
  }

  const sorted = sortWUBRG(colors).filter(
    (c): c is 'W' | 'U' | 'B' | 'R' | 'G' => c === 'W' || c === 'U' || c === 'B' || c === 'R' || c === 'G'
  );
  return sorted.length > 0 ? sorted : ['C'];
};

const getColorIdentitySortRank = (colors: ('W' | 'U' | 'B' | 'R' | 'G' | 'C')[]): string => {
  if (colors.length === 1 && colors[0] === 'C') return '0-C';
  const orderIndex = (c: string) => {
    const idx = ['W', 'U', 'B', 'R', 'G'].indexOf(c);
    return idx === -1 ? 9 : idx;
  };
  return `${colors.length}-${colors.map(orderIndex).join('')}`;
};

const getExpectedDeckTarget = (format?: MTGFormat): { target: number | null; exact: boolean } => {
  switch (format) {
    case 'commander':
      return { target: 100, exact: true };
    case 'brawl':
      return { target: 100, exact: true };
    case 'oathbreaker':
      return { target: 60, exact: true };
    case 'standard':
    case 'modern':
    case 'pioneer':
    case 'legacy':
    case 'vintage':
    case 'pauper':
      return { target: 60, exact: false };
    default:
      return { target: null, exact: false };
  }
};

export const DeckList: React.FC<DeckListProps> = ({
  isActive = true,
  decks,
  onSelectDeck,
  onCreateDeck,
  onDuplicateDeck,
  onDeleteDeck,
  onToggleArchiveDeck,
  onUpdateDeckTags,
  onSaveDeck,
  onImportDeck,
  onImportOverwriteDeck,
  onBatchImportCompleted,
}) => {
  const [filterFormat, setFilterFormat] = useState<string>('all');
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [selectedColors, setSelectedColors] = useState<('W' | 'U' | 'B' | 'R' | 'G' | 'C')[]>([]);
  const [colorMatchMode, setColorMatchMode] = useState<'includes' | 'exact'>('includes');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  }>({ isOpen: false, title: '', message: '', onConfirm: () => {} });
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importTargetDeck, setImportTargetDeck] = useState<Deck | null>(null);
  const [sortBy, setSortBy] = useState<SortOption>('name');
  const [editingTagDeckId, setEditingTagDeckId] = useState<string | null>(null);
  const [tagDraftInput, setTagDraftInput] = useState('');
  useBodyScrollLock(showCreateModal);

  const [collectionCards, setCollectionCards] = useState<CollectionCard[]>(() => DeckService.getLocalCollection());
  const [binders, setBinders] = useState(() => DeckService.getLocalBinders());
  const [gcVersion, setGcVersion] = useState(0);
  useEffect(() => {
    const unsubGc = GamechangerService.subscribe(() => setGcVersion((v) => v + 1));
    if (!isActive) {
      return () => {
        unsubGc();
      };
    }
    setCollectionCards(DeckService.getLocalCollection());
    setBinders(DeckService.getLocalBinders());
    const unsubCol = DeckService.subscribeCollection((cards) => setCollectionCards(cards));
    const unsubBinders = DeckService.subscribeBinders((b) => setBinders(b));
    return () => {
      unsubGc();
      unsubCol();
      unsubBinders();
    };
  }, [isActive]);

  const safeDecks = useMemo(() => (Array.isArray(decks) ? decks.filter(Boolean) : []), [decks]);
  const activeDecksCount = useMemo(() => safeDecks.filter((d) => !d.isArchived).length, [safeDecks]);
  const archivedDecksCount = useMemo(() => safeDecks.filter((d) => Boolean(d.isArchived)).length, [safeDecks]);

  const collectionLookupCache = useMemo(() => {
    return new Map<string, ReturnType<typeof buildCollectionLookup>>();
  }, [collectionCards]);

  const getLookupForDeck = useCallback(
    (d: Deck) => {
      const key = d.binderId || '__all__';
      let lookup = collectionLookupCache.get(key);
      if (!lookup) {
        lookup = buildCollectionLookup(collectionCards, d.binderId);
        collectionLookupCache.set(key, lookup);
      }
      return lookup;
    },
    [collectionCards, collectionLookupCache]
  );

  const crossDeckUsageMap = useMemo(() => buildCrossDeckUsageMap(safeDecks), [safeDecks]);

  // Precompute all deck metadata once per data change (instead of recomputing inside sort/render)
  const deckMetaMap = useMemo(() => {
    const map = new Map<
      string,
      {
        stats: ReturnType<typeof calculateDeckStats>;
        completion: ReturnType<typeof calculateDeckCompletion>;
        inUseCount: number;
        colorIdentity: ('W' | 'U' | 'B' | 'R' | 'G' | 'C')[];
        colorName: string;
        commanderCards: Deck['cards'];
        playableCount: number;
        powerBracket: ReturnType<typeof calculateCommanderSaltAndPower>['powerBracket'] | null;
        gamechangers: ReturnType<typeof detectGamechangers>;
        cleanTags: string[];
      }
    >();

    for (const d of safeDecks) {
      const stats = calculateDeckStats(d);
      const lookup = getLookupForDeck(d);
      const completion = calculateDeckCompletion(d, lookup);

      let inUseCount = 0;
      if (!d.isArchived) {
        const seen = new Set<string>();
        (Array.isArray(d?.cards) ? d.cards : []).forEach((c) => {
          if (!c) return;
          const cat = (typeof c.category === 'string' ? c.category : 'main').toLowerCase();
          if (cat === 'maybeboard') return;
          if (canHaveAnyNumberOfCopies(c)) return;

          const canonicalName = getCardNames(c).oracleName || c.name;
          const cleanName = normalizeCardQuotes(
            (typeof canonicalName === 'string' ? canonicalName : '')
              .split(' // ')[0]
              .replace(/\s*[\(\[].*?[\)\]]/g, '')
          )
            .trim()
            .toLowerCase();
          if (!cleanName || seen.has(cleanName)) return;

          const inCol = lookup.getQuantity(c);
          const cross = crossDeckUsageMap.get(cleanName);
          if (inCol > 0 && cross && cross.totalUsed > inCol) {
            seen.add(cleanName);
            inUseCount += 1;
          }
        });
      }

      const cmdrInfo = getDeckCommander(d);
      const colorIdentity = getDeckColorIdentityList(d);
      const colorName = getDeckColorName(d);
      const playableCount = stats.mainboardCount + stats.commanderCount;
      const isCommander = d.format === 'commander';
      const powerBracket =
        isCommander && playableCount > 0 ? calculateCommanderSaltAndPower(d).powerBracket : null;
      const gamechangers = playableCount > 0 ? detectGamechangers(d) : [];
      const cleanTags = Array.isArray(d.tags)
        ? d.tags.map((t) => String(t || '').trim()).filter((t) => Boolean(t) && !t.startsWith('__'))
        : [];

      map.set(d.id, {
        stats,
        completion,
        inUseCount,
        colorIdentity,
        colorName,
        commanderCards: cmdrInfo.commanderCards,
        playableCount,
        powerBracket,
        gamechangers,
        cleanTags,
      });
    }

    return map;
  }, [safeDecks, getLookupForDeck, crossDeckUsageMap, gcVersion]);

  // All unique custom tags across the library (for tag filter pills)
  const allLibraryTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const meta of deckMetaMap.values()) {
      for (const tag of meta.cleanTags) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }));
  }, [deckMetaMap]);

  useEffect(() => {
    if (selectedTag !== 'all' && !allLibraryTags.some((t) => t.tag.toLowerCase() === selectedTag.toLowerCase())) {
      setSelectedTag('all');
    }
  }, [allLibraryTags, selectedTag]);

  const toggleColorFilter = (color: 'W' | 'U' | 'B' | 'R' | 'G' | 'C') => {
    setSelectedColors((prev) => {
      if (color === 'C') {
        return prev.includes('C') ? [] : ['C'];
      }
      const withoutC = prev.filter((c) => c !== 'C');
      if (withoutC.includes(color)) {
        return withoutC.filter((c) => c !== color);
      }
      return [...withoutC, color];
    });
  };

  const handleAddTagToDeck = async (deck: Deck, rawTag: string) => {
    const clean = rawTag.trim();
    if (!clean) return;
    const existing = deckMetaMap.get(deck.id)?.cleanTags || [];
    if (existing.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTagDraftInput('');
      return;
    }
    const nextTags = [...existing, clean];
    setTagDraftInput('');
    if (onUpdateDeckTags) {
      await onUpdateDeckTags(deck, nextTags);
    } else if (onSaveDeck) {
      await onSaveDeck({ ...deck, tags: nextTags, updatedAt: Date.now() });
    }
  };

  const handleRemoveTagFromDeck = async (deck: Deck, tagToRemove: string) => {
    const existing = deckMetaMap.get(deck.id)?.cleanTags || [];
    const nextTags = existing.filter((t) => t.toLowerCase() !== tagToRemove.toLowerCase());
    if (onUpdateDeckTags) {
      await onUpdateDeckTags(deck, nextTags);
    } else if (onSaveDeck) {
      await onSaveDeck({ ...deck, tags: nextTags, updatedAt: Date.now() });
    }
  };

  // New deck form state
  const [newDeckName, setNewDeckName] = useState('');
  const [newDeckFormat, setNewDeckFormat] = useState<MTGFormat>('commander');
  const [newDeckDesc, setNewDeckDesc] = useState('');
  const [newDeckTagsInput, setNewDeckTagsInput] = useState('');

  const filteredDecks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return safeDecks
      .filter((d) => {
        const meta = deckMetaMap.get(d.id);
        const matchArchive =
          archiveFilter === 'all'
            ? true
            : archiveFilter === 'archived'
              ? Boolean(d.isArchived)
              : !d.isArchived;
        const matchFormat = filterFormat === 'all' || d.format === filterFormat;

        let matchColor = true;
        if (selectedColors.length > 0 && meta) {
          if (selectedColors.includes('C')) {
            matchColor = meta.colorIdentity.length === 1 && meta.colorIdentity[0] === 'C';
          } else if (colorMatchMode === 'exact') {
            matchColor =
              meta.colorIdentity.length === selectedColors.length &&
              selectedColors.every((c) => meta.colorIdentity.includes(c));
          } else {
            matchColor = selectedColors.every((c) => meta.colorIdentity.includes(c));
          }
        }

        const matchTag =
          selectedTag === 'all' ||
          Boolean(meta?.cleanTags.some((t) => t.toLowerCase() === selectedTag.toLowerCase()));

        const matchSearch =
          !q ||
          (typeof d.name === 'string' ? d.name : '').toLowerCase().includes(q) ||
          (typeof d.description === 'string' ? d.description : '').toLowerCase().includes(q) ||
          (typeof d.commanderName === 'string' ? d.commanderName : '').toLowerCase().includes(q) ||
          (meta?.colorName || '').toLowerCase().includes(q) ||
          Boolean(meta?.cleanTags.some((t) => t.toLowerCase().includes(q)));

        return matchArchive && matchFormat && matchColor && matchTag && matchSearch;
      })
      .sort((a, b) => {
        const metaA = deckMetaMap.get(a.id);
        const metaB = deckMetaMap.get(b.id);

        if (sortBy === 'completion') {
          const compA = metaA?.completion.pct ?? 0;
          const compB = metaB?.completion.pct ?? 0;
          if (compB !== compA) return compB - compA;
        } else if (sortBy === 'updated') {
          const timeA = a.updatedAt || a.createdAt || 0;
          const timeB = b.updatedAt || b.createdAt || 0;
          if (timeB !== timeA) return timeB - timeA;
        } else if (sortBy === 'price-desc') {
          const priceA = Number(metaA?.stats.totalPriceUsd) || 0;
          const priceB = Number(metaB?.stats.totalPriceUsd) || 0;
          if (priceB !== priceA) return priceB - priceA;
        } else if (sortBy === 'price-asc') {
          const priceA = Number(metaA?.stats.totalPriceUsd) || 0;
          const priceB = Number(metaB?.stats.totalPriceUsd) || 0;
          if (priceA !== priceB) return priceA - priceB;
        } else if (sortBy === 'cards-desc') {
          const countA = metaA?.playableCount ?? 0;
          const countB = metaB?.playableCount ?? 0;
          if (countB !== countA) return countB - countA;
        } else if (sortBy === 'bracket-desc') {
          const bA = metaA?.powerBracket?.bracket ?? 0;
          const bB = metaB?.powerBracket?.bracket ?? 0;
          if (bB !== bA) return bB - bA;
          const gcA = metaA?.gamechangers.length ?? 0;
          const gcB = metaB?.gamechangers.length ?? 0;
          if (gcB !== gcA) return gcB - gcA;
        } else if (sortBy === 'color') {
          const rankA = getColorIdentitySortRank(metaA?.colorIdentity || ['C']);
          const rankB = getColorIdentitySortRank(metaB?.colorIdentity || ['C']);
          if (rankA !== rankB) return rankA.localeCompare(rankB);
        }
        return String(a?.name || '').localeCompare(String(b?.name || ''), undefined, {
          sensitivity: 'base',
          numeric: true,
        });
      });
  }, [
    safeDecks,
    deckMetaMap,
    archiveFilter,
    filterFormat,
    selectedColors,
    colorMatchMode,
    selectedTag,
    searchQuery,
    sortBy,
  ]);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeckName.trim()) return;

    const parsedTags = Array.from(
      new Set(
        newDeckTagsInput
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      )
    );

    onCreateDeck({
      name: newDeckName.trim(),
      format: newDeckFormat,
      description: newDeckDesc.trim(),
      tags: parsedTags,
      cards: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    setNewDeckName('');
    setNewDeckDesc('');
    setNewDeckTagsInput('');
    setShowCreateModal(false);
  };

  const formats: { id: string; label: string }[] = [
    { id: 'all', label: 'All Formats' },
    { id: 'commander', label: 'Commander / EDH' },
    { id: 'modern', label: 'Modern' },
    { id: 'standard', label: 'Standard' },
    { id: 'pioneer', label: 'Pioneer' },
    { id: 'legacy', label: 'Legacy' },
    { id: 'pauper', label: 'Pauper' },
    { id: 'casual', label: 'Casual' },
  ];

  const hasActiveFilters =
    filterFormat !== 'all' ||
    selectedColors.length > 0 ||
    selectedTag !== 'all' ||
    Boolean(searchQuery.trim());

  const resetAllFilters = () => {
    setFilterFormat('all');
    setSelectedColors([]);
    setSelectedTag('all');
    setSearchQuery('');
  };

  return (
    <div className="space-y-4">
      {/* Top Controls: Search, Color Identity Filter & Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
          {/* Search bar */}
          <div className="relative flex-1 max-w-md min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search decks by name, commander, color, or tag..."
              className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-8 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-fuchsia-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* WUBRG + Colorless Filter Bar */}
          <div className="inline-flex items-center gap-1.5 bg-slate-900/90 border border-slate-800 rounded-xl px-2.5 py-1.5 self-start sm:self-auto shrink-0">
            <span className="text-[11px] text-slate-500 font-semibold mr-0.5 hidden xl:inline">
              Colors:
            </span>
            {COLOR_ORDER.map((col) => {
              const isSelected = selectedColors.includes(col);
              const meta = COLOR_PIP_META[col];
              return (
                <button
                  key={col}
                  type="button"
                  onClick={() => toggleColorFilter(col)}
                  className={`w-6 h-6 rounded-full border text-[11px] font-bold inline-flex items-center justify-center transition-all cursor-pointer select-none ${
                    isSelected
                      ? `${meta.activeClass} scale-105`
                      : 'bg-slate-950/90 text-slate-400 border-slate-700 hover:border-slate-500 hover:text-slate-200'
                  }`}
                  title={`Filter by ${meta.label}${isSelected ? ' (active)' : ''}`}
                >
                  {col}
                </button>
              );
            })}

            {selectedColors.length > 0 && !selectedColors.includes('C') && (
              <button
                type="button"
                onClick={() =>
                  setColorMatchMode((prev) => (prev === 'includes' ? 'exact' : 'includes'))
                }
                className="ml-1 px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-semibold text-fuchsia-300 transition-colors cursor-pointer"
                title={
                  colorMatchMode === 'includes'
                    ? 'Showing decks containing all selected colors. Click for exact color identity match.'
                    : 'Showing decks with this exact color identity. Click to include multi-color decks.'
                }
              >
                {colorMatchMode === 'exact' ? 'Exact' : 'Includes'}
              </button>
            )}

            {selectedColors.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedColors([])}
                className="p-0.5 rounded text-slate-400 hover:text-white cursor-pointer"
                title="Clear color filter"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Action Buttons: Import & New Deck */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => {
              setImportTargetDeck(null);
              setShowImportModal(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition-colors shrink-0 cursor-pointer"
            title="Import decklist from BBCode, TappedOut, Moxfield, MTGO, Excel, CSV, or text"
          >
            <Upload className="w-3.5 h-3.5 text-sky-400" />
            <span>Import Deck</span>
          </button>

          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-xs font-bold transition-colors shadow-lg shadow-fuchsia-500/10 shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Deck</span>
          </button>
        </div>
      </div>

      {/* Format Pills, Active/Archived Switcher & Sort Dropdown */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-1 text-xs">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {/* Active / Archived / All segmented toggle */}
          <div className="inline-flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 shrink-0 mr-1">
            <button
              type="button"
              onClick={() => setArchiveFilter('active')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                archiveFilter === 'active'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Active ({activeDecksCount})
            </button>
            <button
              type="button"
              onClick={() => setArchiveFilter('archived')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                archiveFilter === 'archived'
                  ? 'bg-amber-950/80 text-amber-300 border border-amber-500/30'
                  : 'text-slate-400 hover:text-amber-300'
              }`}
              title="Archived decks are still accessible, but their cards do not count as in use"
            >
              <Archive className="w-3 h-3" />
              <span>Archived ({archivedDecksCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setArchiveFilter('all')}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer tabular-nums ${
                archiveFilter === 'all'
                  ? 'bg-slate-800 text-fuchsia-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All ({safeDecks.length})
            </button>
          </div>

          {formats.map((fmt) => (
            <button
              key={fmt.id}
              onClick={() => setFilterFormat(fmt.id)}
              className={`px-3 py-1.5 rounded-lg whitespace-nowrap font-medium transition-colors cursor-pointer ${
                filterFormat === fmt.id
                  ? 'bg-slate-800 text-fuchsia-400 border border-fuchsia-500/30'
                  : 'bg-slate-900/60 text-slate-400 hover:text-slate-200 border border-slate-800/80'
              }`}
            >
              {fmt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 text-xs">
          <span className="text-slate-500 font-medium hidden sm:inline">Sort:</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="bg-slate-900 border border-slate-800 text-slate-300 rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:border-fuchsia-500 cursor-pointer"
          >
            <option value="name">Name (A–Z)</option>
            <option value="completion">Collection % (Can Build)</option>
            <option value="updated">Recently Updated</option>
            <option value="price-desc">Deck Value ($ High–Low)</option>
            <option value="price-asc">Deck Value ($ Low–High)</option>
            <option value="cards-desc">Card Count (High–Low)</option>
            <option value="bracket-desc">Commander Bracket (High–Low)</option>
            <option value="color">Color Identity (WUBRG)</option>
          </select>
        </div>
      </div>

      {/* Custom Tags Filter Strip (only displayed when at least one deck has tags) */}
      {allLibraryTags.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-0.5">
            <Tag className="w-3 h-3" />
            <span>Tags:</span>
          </span>
          <button
            type="button"
            onClick={() => setSelectedTag('all')}
            className={`px-2.5 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
              selectedTag === 'all'
                ? 'bg-slate-800 text-white border border-slate-700'
                : 'bg-slate-900/60 text-slate-400 hover:text-slate-200 border border-slate-800/80'
            }`}
          >
            All
          </button>
          {allLibraryTags.map(({ tag, count }) => {
            const isSelected = selectedTag.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag(isSelected ? 'all' : tag)}
                className={`px-2.5 py-0.5 rounded-md font-medium transition-colors cursor-pointer tabular-nums ${
                  isSelected
                    ? 'bg-fuchsia-950/80 text-fuchsia-300 border border-fuchsia-500/50'
                    : 'bg-slate-900/60 text-slate-400 hover:text-slate-200 border border-slate-800/80'
                }`}
              >
                {tag} <span className="text-[10px] opacity-70">({count})</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Decks Grid */}
      {filteredDecks.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {filteredDecks.map((deck) => {
            const meta = deckMetaMap.get(deck.id);
            const stats = meta?.stats || calculateDeckStats(deck);
            const completion = meta?.completion || { pct: 0, total: 0, owned: 0, unownedCardsCount: 0 };
            const inUseCount = meta?.inUseCount || 0;
            const colorIdentity = meta?.colorIdentity || ['C'];
            const colorName = meta?.colorName || 'Colorless';
            const commanderCards = meta?.commanderCards || [];
            const playableCount = meta?.playableCount ?? stats.mainboardCount + stats.commanderCount;
            const powerBracket = meta?.powerBracket || null;
            const gamechangers = meta?.gamechangers || [];
            const cleanTags = meta?.cleanTags || [];

            const hasPartnerArt = commanderCards.length >= 2;
            const firstCmdr = commanderCards[0];
            const secondCmdr = commanderCards[1];
            const coverCard = firstCmdr || deck.cards?.[0];
            const rawCoverArt =
              firstCmdr?.imageUrl || deck.commanderArtUrl || deck.coverCardUrl || deck.cards?.[0]?.imageUrl;
            const primaryArt = toDeckBannerArtUrl(rawCoverArt, coverCard?.scryfallId || deck.commanderId);
            const secondaryArt = hasPartnerArt
              ? toDeckBannerArtUrl(secondCmdr?.imageUrl, secondCmdr?.scryfallId)
              : { url: undefined, isArtCrop: false };

            const targetInfo = getExpectedDeckTarget(deck.format);
            const isCountComplete =
              targetInfo.target !== null
                ? targetInfo.exact
                  ? playableCount === targetInfo.target
                  : playableCount >= targetInfo.target
                : playableCount > 0;
            const isCountOver =
              targetInfo.target !== null && targetInfo.exact && playableCount > targetInfo.target;

            const activeBinderName =
              deck.binderId && deck.binderId !== 'all'
                ? binders.find((b) => b.id === deck.binderId)?.name || 'Binder'
                : 'All Binders';

            const isEditingTags = editingTagDeckId === deck.id;

            return (
              <div
                key={deck.id}
                className={`group relative bg-slate-900 border rounded-2xl overflow-hidden shadow-xl transition-all duration-200 hover:-translate-y-1 flex flex-col justify-between ${
                  deck.isArchived
                    ? 'border-amber-900/50 hover:border-amber-500/60'
                    : 'border-slate-800 hover:border-fuchsia-500/60'
                }`}
              >
                {/* Deck Card Banner — Clean & Unobstructed Commander Art (Split for Partner Commanders) */}
                <div
                  onClick={() => {
                    scrollToTop();
                    onSelectDeck(deck);
                  }}
                  className="cursor-pointer relative h-40 bg-slate-950 overflow-hidden"
                >
                  {hasPartnerArt && primaryArt.url && secondaryArt.url ? (
                    <div className="relative w-full h-full">
                      {/* Left Partner Art */}
                      <img
                        src={primaryArt.url}
                        alt={firstCmdr?.name || deck.name || 'Commander 1'}
                        style={{ clipPath: 'polygon(0 0, 56% 0, 44% 100%, 0 100%)' }}
                        className={`absolute inset-0 w-full h-full object-cover ${
                          primaryArt.isArtCrop ? 'object-[35%_20%]' : 'object-[35%_18%]'
                        } group-hover:scale-105 transition-transform duration-300 ${
                          deck.isArchived ? 'saturate-50 opacity-80' : ''
                        }`}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (firstCmdr?.imageUrl && img.src !== firstCmdr.imageUrl && !img.dataset.triedRaw) {
                            img.dataset.triedRaw = '1';
                            img.src = firstCmdr.imageUrl;
                          } else {
                            img.style.display = 'none';
                          }
                        }}
                      />
                      {/* Right Partner Art */}
                      <img
                        src={secondaryArt.url}
                        alt={secondCmdr?.name || deck.name || 'Commander 2'}
                        style={{ clipPath: 'polygon(56% 0, 100% 0, 100% 100%, 44% 100%)' }}
                        className={`absolute inset-0 w-full h-full object-cover ${
                          secondaryArt.isArtCrop ? 'object-[65%_20%]' : 'object-[65%_18%]'
                        } group-hover:scale-105 transition-transform duration-300 ${
                          deck.isArchived ? 'saturate-50 opacity-80' : ''
                        }`}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (secondCmdr?.imageUrl && img.src !== secondCmdr.imageUrl && !img.dataset.triedRaw) {
                            img.dataset.triedRaw = '1';
                            img.src = secondCmdr.imageUrl;
                          } else {
                            img.style.display = 'none';
                          }
                        }}
                      />
                      {/* Subtle Diagonal Seam */}
                      <svg
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        className="absolute inset-0 w-full h-full pointer-events-none"
                      >
                        <line
                          x1="56"
                          y1="0"
                          x2="44"
                          y2="100"
                          stroke="rgba(15, 23, 42, 0.85)"
                          strokeWidth="1.5"
                        />
                      </svg>
                    </div>
                  ) : primaryArt.url ? (
                    <img
                      src={primaryArt.url}
                      alt={deck.name || 'Deck'}
                      className={`w-full h-full object-cover ${
                        primaryArt.isArtCrop ? 'object-[50%_20%]' : 'object-[50%_18%]'
                      } group-hover:scale-105 transition-transform duration-300 ${
                        deck.isArchived ? 'saturate-50 opacity-80' : ''
                      }`}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        const img = e.currentTarget;
                        const fallbackId = coverCard?.scryfallId || deck.commanderId;
                        if (rawCoverArt && img.src !== rawCoverArt && !img.dataset.triedRaw) {
                          img.dataset.triedRaw = '1';
                          img.classList.remove('object-[50%_20%]');
                          img.classList.add('object-[50%_18%]');
                          img.src = rawCoverArt;
                        } else if (fallbackId && !img.src.includes('format=image')) {
                          img.src = `https://api.scryfall.com/cards/${fallbackId}?format=image&version=art_crop`;
                        } else {
                          img.style.display = 'none';
                        }
                      }}
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-900 to-slate-950">
                      <Layers className="w-10 h-10 text-slate-700" />
                    </div>
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/20 to-transparent" />

                  {/* Top-Left: Format & Archived only (clean unobstructed art) */}
                  <div className="absolute top-2.5 left-2.5 right-28 flex flex-col items-start gap-1 pointer-events-none">
                    <div className="flex items-center gap-1.5 max-w-full min-w-0">
                      <span className="px-2 py-0.5 rounded-md bg-slate-950/80 backdrop-blur-xs border border-slate-700/80 text-[10px] uppercase font-bold text-fuchsia-400 shrink-0">
                        {deck.format}
                      </span>
                      {deck.commanderName && (
                        <span
                          className="px-2 py-0.5 rounded-md bg-slate-950/75 backdrop-blur-xs border border-slate-700/70 text-[10px] font-semibold text-slate-200 truncate min-w-0"
                          title={deck.commanderName}
                        >
                          {deck.commanderName}
                        </span>
                      )}
                    </div>
                    {deck.isArchived && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-950/90 backdrop-blur-xs border border-amber-500/50 text-[10px] uppercase font-bold text-amber-300"
                        title="Archived deck — cards do not count toward in-use totals"
                      >
                        <Archive className="w-2.5 h-2.5" />
                        Archived
                      </span>
                    )}
                  </div>

                  {/* Top-Right: Compact Ownership / Missing / In-Use status */}
                  <div className="absolute top-2.5 right-2.5 flex flex-col items-end gap-1 pointer-events-none">
                    {completion.total > 0 && (
                      <span
                        className={`px-2 py-0.5 rounded-md backdrop-blur-xs border text-[10px] font-bold shadow-xs whitespace-nowrap tabular-nums ${
                          completion.pct === 100
                            ? 'bg-emerald-950/90 border-emerald-500 text-emerald-300'
                            : completion.pct >= 75
                              ? 'bg-sky-950/90 border-sky-500/80 text-sky-300'
                              : 'bg-slate-950/80 border-slate-700 text-slate-300'
                        }`}
                      >
                        {completion.pct === 100 ? '✓ 100% Owned' : `${completion.pct}% Owned`}
                      </span>
                    )}
                    {completion.unownedCardsCount > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-950/90 border border-amber-500/80 text-[10px] font-bold text-amber-300 shadow-xs backdrop-blur-xs whitespace-nowrap tabular-nums">
                        {completion.unownedCardsCount} Missing
                      </span>
                    )}
                    {inUseCount > 0 && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-950/90 border border-violet-500/80 text-[10px] font-bold text-violet-200 shadow-xs backdrop-blur-xs whitespace-nowrap tabular-nums"
                        title={`${inUseCount} card${inUseCount === 1 ? '' : 's'} in this deck have all collection copies in use across active decks`}
                      >
                        <Boxes className="w-2.5 h-2.5 text-violet-300" />
                        <span>{inUseCount} In Use</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Deck Info Body */}
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                  <div className="space-y-2">
                    {/* Title + WUBRG Color Identity Pips */}
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={`?deck=${encodeURIComponent(deck.id)}`}
                        onClick={(e) => {
                          if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                            e.preventDefault();
                            scrollToTop();
                            onSelectDeck(deck);
                          }
                        }}
                        className="block cursor-pointer group/title text-left min-w-0 flex-1"
                      >
                        <h3 className="text-sm sm:text-base font-bold text-white group-hover/title:text-fuchsia-400 transition-colors line-clamp-1">
                          {deck.name}
                        </h3>
                      </a>

                      <div
                        className="inline-flex items-center gap-0.5 shrink-0 pt-0.5"
                        title={`Color Identity: ${colorName} (${colorIdentity.join('')})`}
                      >
                        {colorIdentity.map((col) => (
                          <span
                            key={col}
                            className={`w-4 h-4 rounded-full border text-[9px] font-bold inline-flex items-center justify-center shadow-xs select-none ${COLOR_PIP_META[col].pipClass}`}
                          >
                            {col}
                          </span>
                        ))}
                      </div>
                    </div>

                    {deck.description && (
                      <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                        {deck.description}
                      </p>
                    )}

                    {/* Readiness Row: Card Count, Commander Bracket, Gamechangers & Price */}
                    <div className="flex items-center justify-between gap-1.5 flex-wrap pt-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {/* Card Count Readiness Badge */}
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-bold tabular-nums ${
                            targetInfo.target === null
                              ? 'bg-slate-950 border-slate-800 text-slate-300'
                              : isCountComplete
                                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                                : isCountOver
                                  ? 'bg-rose-950/60 border-rose-500/50 text-rose-300'
                                  : 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                          }`}
                          title={
                            targetInfo.target !== null
                              ? isCountComplete
                                ? `Deck ready (${playableCount}${targetInfo.exact ? `/${targetInfo.target}` : '+'} cards)`
                                : isCountOver
                                  ? `Over limit: ${playableCount}/${targetInfo.target} cards`
                                  : `Incomplete: ${playableCount}/${targetInfo.target} cards (${targetInfo.target - playableCount} more needed)`
                              : `${playableCount} cards in mainboard`
                          }
                        >
                          {targetInfo.target !== null &&
                            (isCountComplete ? (
                              <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                            ) : (
                              <AlertTriangle className="w-2.5 h-2.5" />
                            ))}
                          <span>
                            {targetInfo.target !== null
                              ? `${playableCount}/${targetInfo.target}`
                              : `${playableCount} cards`}
                          </span>
                        </span>

                        {stats.sideboardCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-mono text-slate-400 tabular-nums">
                            {stats.sideboardCount} SB
                          </span>
                        )}

                        {powerBracket && (
                          <span
                            className={`px-1.5 py-0.5 rounded-md border text-[10px] font-bold tabular-nums ${powerBracket.badgeColor}`}
                            title={`${powerBracket.name}${
                              powerBracket.reasons?.length
                                ? `\n• ${powerBracket.reasons.join('\n• ')}`
                                : ''
                            }\n${powerBracket.description}`}
                          >
                            B{powerBracket.bracket}
                          </span>
                        )}

                        {gamechangers.length > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-950/70 border border-amber-500/40 text-amber-300 text-[10px] font-bold tabular-nums"
                            title={`Gamechangers (${gamechangers.length}): ${gamechangers
                              .map((g) => g.card.name)
                              .join(', ')}`}
                          >
                            <Zap className="w-2.5 h-2.5 text-amber-400" />
                            <span>{gamechangers.length} GC</span>
                          </span>
                        )}
                      </div>

                      <span
                        className="text-xs font-mono font-bold text-emerald-400 tabular-nums shrink-0"
                        title="Estimated total deck value (USD)"
                      >
                        ${(Number(stats.totalPriceUsd) || 0).toFixed(2)}
                      </span>
                    </div>

                    {/* Custom Tags Row */}
                    <div className="flex items-center gap-1 flex-wrap">
                      {cleanTags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-[10px] font-medium text-slate-300 group/tag"
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedTag((prev) =>
                                prev.toLowerCase() === tag.toLowerCase() ? 'all' : tag
                              );
                            }}
                            className="hover:text-fuchsia-300 transition-colors cursor-pointer"
                            title={`Filter by tag "${tag}"`}
                          >
                            {tag}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleRemoveTagFromDeck(deck, tag);
                            }}
                            className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            title={`Remove tag "${tag}"`}
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </span>
                      ))}

                      {isEditingTags ? (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="w-full mt-1 p-2 rounded-lg bg-slate-950 border border-slate-700/80 space-y-1.5"
                        >
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleAddTagToDeck(deck, tagDraftInput);
                            }}
                            className="flex items-center gap-1"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={tagDraftInput}
                              onChange={(e) => setTagDraftInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setEditingTagDeckId(null);
                                  setTagDraftInput('');
                                }
                              }}
                              placeholder="Type tag & press Enter..."
                              className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-[11px] text-slate-100 placeholder-slate-500 focus:outline-none focus:border-fuchsia-500"
                            />
                            <button
                              type="submit"
                              className="px-2 py-1 rounded-md bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-[10px] font-bold cursor-pointer"
                            >
                              Add
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTagDeckId(null);
                                setTagDraftInput('');
                              }}
                              className="p-1 rounded-md text-slate-400 hover:text-white cursor-pointer"
                              title="Done editing tags"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </form>
                          <div className="flex items-center gap-1 flex-wrap">
                            {PRESET_DECK_TAGS.filter(
                              (preset) =>
                                !cleanTags.some((t) => t.toLowerCase() === preset.toLowerCase())
                            )
                              .slice(0, 6)
                              .map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => void handleAddTagToDeck(deck, preset)}
                                  className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-fuchsia-950/60 border border-slate-800 hover:border-fuchsia-500/40 text-[9.5px] text-slate-400 hover:text-fuchsia-300 transition-colors cursor-pointer"
                                >
                                  + {preset}
                                </button>
                              ))}
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingTagDeckId(deck.id);
                            setTagDraftInput('');
                          }}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-950/70 hover:bg-slate-800 border border-dashed border-slate-700 hover:border-fuchsia-500/50 text-[10px] text-slate-500 hover:text-fuchsia-300 transition-colors cursor-pointer"
                          title="Add custom tag to this deck"
                        >
                          <Tag className="w-2.5 h-2.5" />
                          <span>{cleanTags.length === 0 ? 'Add tag' : '+'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Footer: Binder Source + Action Buttons */}
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-400 pt-2 border-t border-slate-800/80">
                    <span
                      className="inline-flex items-center gap-1 text-[10.5px] text-slate-500 truncate min-w-0"
                      title={`Collection binder evaluated for ownership: ${activeBinderName}`}
                    >
                      <FolderOpen className="w-3 h-3 text-slate-500 shrink-0" />
                      <span className="truncate">{activeBinderName}</span>
                    </span>

                    {/* Action buttons */}
                    <div className="flex items-center gap-0.5 shrink-0">
                      <a
                        href={`?deck=${encodeURIComponent(deck.id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-sky-300 hover:bg-slate-800 transition-colors inline-flex items-center justify-center cursor-pointer"
                        title="Open deck in new tab"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setImportTargetDeck(deck);
                          setShowImportModal(true);
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-400 hover:bg-slate-800 transition-colors cursor-pointer"
                        title={`Import cards and overwrite "${deck.name}"`}
                      >
                        <Upload className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDuplicateDeck(deck);
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                        title="Duplicate deck"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {onToggleArchiveDeck && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleArchiveDeck(deck, !deck.isArchived);
                          }}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                            deck.isArchived
                              ? 'text-amber-300 hover:text-amber-200 hover:bg-amber-950/50'
                              : 'text-slate-400 hover:text-amber-300 hover:bg-slate-800'
                          }`}
                          title={
                            deck.isArchived
                              ? `Unarchive "${deck.name}"`
                              : `Archive "${deck.name}" (excludes cards from in-use counts)`
                          }
                        >
                          {deck.isArchived ? (
                            <ArchiveRestore className="w-3.5 h-3.5" />
                          ) : (
                            <Archive className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmState({
                            isOpen: true,
                            title: 'Delete Deck',
                            message: `Are you sure you want to delete the deck "${deck.name}"?`,
                            onConfirm: () => onDeleteDeck(deck.id),
                          });
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors cursor-pointer"
                        title="Delete deck"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-center py-16 px-4 rounded-2xl bg-slate-900/40 border border-slate-800/80 text-slate-400 space-y-3">
          {archiveFilter === 'archived' ? (
            <>
              <Archive className="w-10 h-10 mx-auto text-slate-600" />
              <h3 className="text-base font-semibold text-slate-200">No archived decks</h3>
              <p className="text-xs max-w-sm mx-auto text-slate-500">
                {hasActiveFilters
                  ? 'No archived decks match your active filters.'
                  : 'Archive retired or disassembled decks to keep them accessible without counting their cards as in use.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setArchiveFilter('active');
                  resetAllFilters();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors mt-2 cursor-pointer"
              >
                View Active Decks
              </button>
            </>
          ) : (
            <>
              <Layers className="w-10 h-10 mx-auto text-slate-600" />
              <h3 className="text-base font-semibold text-slate-200">No decks found</h3>
              <p className="text-xs max-w-sm mx-auto text-slate-500">
                {hasActiveFilters
                  ? 'No decks match your current search, format, color, or tag filters.'
                  : 'Create your first custom Magic: The Gathering deck to start building.'}
              </p>
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors mt-2 cursor-pointer"
                >
                  Reset Filters
                </button>
              ) : (
                <button
                  onClick={() => setShowCreateModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-xs font-bold transition-colors mt-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Create New Deck
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Create Deck Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="relative w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 text-slate-100 space-y-4">
            <h3 className="text-lg font-bold text-white flex items-center gap-2">
              <FolderPlus className="w-5 h-5 text-fuchsia-400" />
              Create New MTG Deck
            </h3>

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Deck Name</label>
                <input
                  type="text"
                  required
                  value={newDeckName}
                  onChange={(e) => setNewDeckName(e.target.value)}
                  placeholder="e.g. Urza, Lord High Artificer // Artifact Combo"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:border-fuchsia-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">Format</label>
                <select
                  value={newDeckFormat}
                  onChange={(e) => setNewDeckFormat(e.target.value as MTGFormat)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 capitalize focus:outline-none focus:border-fuchsia-500"
                >
                  <option value="commander">Commander / EDH (100 Cards Singleton)</option>
                  <option value="standard">Standard (60 Cards Min)</option>
                  <option value="modern">Modern (60 Cards Min)</option>
                  <option value="pioneer">Pioneer (60 Cards Min)</option>
                  <option value="legacy">Legacy (60 Cards Min)</option>
                  <option value="vintage">Vintage (60 Cards Min)</option>
                  <option value="pauper">Pauper (Commons Only)</option>
                  <option value="casual">Casual / Kitchen Table</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Tags (Optional, comma-separated)
                </label>
                <input
                  type="text"
                  value={newDeckTagsInput}
                  onChange={(e) => setNewDeckTagsInput(e.target.value)}
                  placeholder="e.g. Precon Upgrade, Tribal, Budget"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:border-fuchsia-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Strategy / Description (Optional)
                </label>
                <textarea
                  value={newDeckDesc}
                  onChange={(e) => setNewDeckDesc(e.target.value)}
                  placeholder="Win conditions, key synergy combos, notes..."
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:border-fuchsia-500 h-20"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
                >
                  Create Deck
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Modal */}
      {showImportModal && (
        <DeckExportModal
          deck={importTargetDeck}
          initialTab="import"
          existingDecks={decks}
          isOpen={showImportModal}
          onClose={() => setShowImportModal(false)}
          onImportAsNewDeck={async (newDeck, shouldSave) => {
            if (onImportDeck) {
              await onImportDeck(newDeck, shouldSave);
            }
            setShowImportModal(false);
          }}
          onImportOverwriteDeck={async (overwrittenDeck, targetDeck) => {
            if (onImportOverwriteDeck) {
              await onImportOverwriteDeck(overwrittenDeck, targetDeck);
            } else {
              const existingDeck = targetDeck || decks.find((d) => d.id === overwrittenDeck.id);
              if (existingDeck && DeckService.hasDeckAnyChanges(existingDeck)) {
                if (onSaveDeck) {
                  await onSaveDeck(existingDeck);
                } else {
                  await DeckService.saveDeck(existingDeck);
                }
              }
              if (onSaveDeck) {
                await onSaveDeck(overwrittenDeck);
              } else {
                await DeckService.saveDeck(overwrittenDeck);
              }
              onSelectDeck(overwrittenDeck);
            }
            setShowImportModal(false);
          }}
          onBatchImportCompleted={(count) => {
            setShowImportModal(false);
            if (onBatchImportCompleted) {
              onBatchImportCompleted(count);
            }
          }}
        />
      )}
      <ConfirmModal
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={confirmState.onConfirm}
        onCancel={() => setConfirmState((prev) => ({ ...prev, isOpen: false }))}
        confirmText="Delete"
      />
    </div>
  );
};
