import { useImageHoverPreview, ImageHoverPopup } from './ImageHoverPopup';
import { useCardDualClickPeek, DualClickCardModal } from './DualClickCardPopup';
import { ConfirmModal } from "./ConfirmModal";
import React, { useState, useEffect, useMemo, useRef, useDeferredValue, useTransition, useCallback, Suspense, lazy } from 'react';
import { 
  Bookmark, 
  Search, 
  RefreshCw, 
  Plus, 
  Minus, 
  Trash2, 
  Download, 
  Sparkles, 
  TrendingUp, 
  TrendingDown, 
  Filter, 
  Layers, 
  LayoutGrid,
  CheckSquare, 
  List,
  Check,
  FolderPlus,
  ArrowLeft,
  X,
  Swords,
  Zap,
  Shield,
  Mountain,
  Crown,
  BookOpen,
  Columns3,
  Upload,
  ArrowUp,
  ArrowDown,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Camera,
  ExternalLink,
  Flame,
  ShieldAlert,
  Scroll,
  Pencil,
  EyeOff
} from 'lucide-react';
import { CollectionCard, Deck, CardCondition, ScryfallCard, Binder } from '../types/mtg';
import { getCardNames, getCanonicalCardName, normalizeCardQuotes, isConspiracyCardName, getKnownCardType } from '../utils/cardNameUtils';
import { DeckService } from '../services/deckService';
import { handleCardImageError, getCardFromLocalCache, getCachedFullTypeLine, resolveMissingCardTypesInBackground } from '../services/api';
import { scrollToTop } from '../utils/scrollUtils';
import { getCardColorCategoryRank, getCardColorGroup, getCardEffectiveColors, getCardFrontTypeLine, cardCanBeFoil, cardCanBeNonfoil, buildCrossDeckUsageMap, CrossDeckUsage, isBareStrippedCardType, isInvalidCardType } from '../utils/deckUtils';
import { ManaCostBadge } from './ManaCostBadge';
import { combineCollectionCards, isSameCardPrinting } from '../utils/cardUtils';
import { ScrollToTopButton } from './ScrollToTopButton';
import { BinderSyncIndicator } from './BinderSyncIndicator';
import { BinderCardTile } from './BinderCardTile';
import { BinderQuickAddModal, AddedBinderCardTarget } from './BinderQuickAddModal';
import { SetIcon } from './SetIcon';
import { SetIconService } from '../services/setIconService';
import {
  getCardMarketPrice,
  cardToScryfallCard,
  getCardDisplayImageUrl,
  getCardLargeImageUrl,
} from '../utils/collectionCardUtils';

export {
  getCardMarketPrice,
  cardToScryfallCard,
  getCardDisplayImageUrl,
  getCardLargeImageUrl,
};

const BinderImportModal = lazy(() =>
  import('./BinderImportModal').then((m) => ({ default: m.BinderImportModal }))
);
const BinderChecklist = lazy(() =>
  import('./BinderChecklist').then((m) => ({ default: m.BinderChecklist }))
);

function getCanonicalDeckCardKey(card: { name?: string; [key: string]: any }): string {
  const canonicalName = getCardNames(card).oracleName || card.name || '';
  return normalizeCardQuotes(
    (typeof canonicalName === 'string' ? canonicalName : '')
      .split(' // ')[0]
      .replace(/\s*[\(\[].*?[\)\]]/g, '')
  )
    .trim()
    .toLowerCase();
}

const VALID_VIEW_MODES = ['grid', 'list', 'table', 'category-grid', 'checklist'] as const;
const VALID_COLOR_FILTERS = ['all', 'W', 'U', 'B', 'R', 'G', 'multicolor', 'colorless', 'land'] as const;
const VALID_RARITY_FILTERS = ['all', 'mythic', 'rare', 'uncommon', 'common'] as const;

interface PersistedBinderFilters {
  searchQuery: string;
  selectedRarity: string;
  selectedSet: string;
  excludedSets: string[];
  excludedTypes: string[];
  selectedColor: string;
  selectedDeck: string;
  onlyFoil: boolean;
  selectedCategoryTab: string;
}

const DEFAULT_BINDER_FILTERS: PersistedBinderFilters = {
  searchQuery: '',
  selectedRarity: 'all',
  selectedSet: 'all',
  excludedSets: [],
  excludedTypes: [],
  selectedColor: 'all',
  selectedDeck: 'all',
  onlyFoil: false,
  selectedCategoryTab: 'all',
};

const MTG_CARD_TYPE_DEFS: ReadonlyArray<{ key: string; label: string; isSupplemental?: boolean }> = [
  { key: 'conspiracy', label: 'Conspiracy', isSupplemental: true },
  { key: 'plane', label: 'Plane', isSupplemental: true },
  { key: 'phenomenon', label: 'Phenomenon', isSupplemental: true },
  { key: 'scheme', label: 'Scheme', isSupplemental: true },
  { key: 'vanguard', label: 'Vanguard', isSupplemental: true },
  { key: 'emblem', label: 'Emblem', isSupplemental: true },
  { key: 'token', label: 'Token', isSupplemental: true },
  { key: 'hero', label: 'Hero', isSupplemental: true },
  { key: 'dungeon', label: 'Dungeon', isSupplemental: true },
  { key: 'attraction', label: 'Attraction', isSupplemental: true },
  { key: 'contraption', label: 'Contraption', isSupplemental: true },
  { key: 'creature', label: 'Creature' },
  { key: 'planeswalker', label: 'Planeswalker' },
  { key: 'battle', label: 'Battle' },
  { key: 'instant', label: 'Instant' },
  { key: 'sorcery', label: 'Sorcery' },
  { key: 'artifact', label: 'Artifact' },
  { key: 'enchantment', label: 'Enchantment' },
  { key: 'land', label: 'Land' },
  { key: 'kindred', label: 'Kindred' },
];

const MTG_CARD_TYPE_LABEL_MAP = new Map<string, { label: string; order: number; isSupplemental: boolean }>(
  MTG_CARD_TYPE_DEFS.map((d, idx) => [d.key, { label: d.label, order: idx, isSupplemental: Boolean(d.isSupplemental) }])
);

function getResolvedCollectionCardTypeLine(c: CollectionCard): string {
  if (!c) return '';
  if (isConspiracyCardName(c.name)) {
    return 'Conspiracy';
  }
  const known = getKnownCardType(c.name);
  const rawTypeCandidate = c.type_line || c.typeLine;
  const rawType = (typeof rawTypeCandidate === 'string' ? rawTypeCandidate : '').trim();
  const cachedFull = getCachedFullTypeLine(c.name, c.scryfallId);
  const cachedCard =
    (c.scryfallId ? getCardFromLocalCache(c.scryfallId) : undefined) ||
    getCardFromLocalCache(c.name);
  const cachedTypeCandidate = cachedCard?.card_faces?.[0]?.type_line || cachedCard?.type_line;
  const cachedTypeLine = (typeof cachedTypeCandidate === 'string' ? cachedTypeCandidate : '').trim();

  const rawInvalid = isInvalidCardType(rawType);
  const rawBare = isBareStrippedCardType(rawType, c.name);
  const rawLower = rawType.toLowerCase();

  if (cachedFull && !isInvalidCardType(cachedFull)) {
    const cfLower = cachedFull.toLowerCase();
    if (
      rawInvalid ||
      rawBare ||
      (cfLower.includes('legendary') && !rawLower.includes('legendary')) ||
      (cfLower.includes('—') && !rawLower.includes('—'))
    ) {
      return cachedFull;
    }
  }

  if (cachedTypeLine && !isInvalidCardType(cachedTypeLine) && !isBareStrippedCardType(cachedTypeLine, c.name)) {
    const ctLower = cachedTypeLine.toLowerCase();
    if (
      rawInvalid ||
      rawBare ||
      (ctLower.includes('legendary') && !rawLower.includes('legendary')) ||
      (ctLower.includes('—') && !rawLower.includes('—'))
    ) {
      return cachedTypeLine;
    }
  }

  if (known && !isInvalidCardType(known)) {
    const kLower = known.toLowerCase();
    if (
      rawInvalid ||
      rawBare ||
      (kLower.includes('legendary') && !rawLower.includes('legendary'))
    ) {
      return known;
    }
  }

  if (!rawInvalid) {
    return rawType;
  }

  return cachedTypeLine || known || getCardFrontTypeLine(c) || '';
}

function getCollectionCardTypes(c: CollectionCard): string[] {
  if (!c) return [];
  const found = new Set<string>();
  const rawType = getResolvedCollectionCardTypeLine(c).trim();

  if (isConspiracyCardName(c.name)) {
    found.add('conspiracy');
  }

  if (rawType) {
    const faces = rawType.split(/\s*\/\/\s*/);
    for (const face of faces) {
      const leftOfDash = face.split(/\s*[—–-]{1,2}\s*/)[0] || '';
      const words = leftOfDash.toLowerCase().match(/[a-z]+/g) || [];
      for (const word of words) {
        const normalized =
          word === 'summon'
            ? 'creature'
            : word === 'tribal'
              ? 'kindred'
              : word;
        if (MTG_CARD_TYPE_LABEL_MAP.has(normalized)) {
          found.add(normalized);
        }
      }
    }
  }

  return Array.from(found);
}

function getCollectionCardSetIdentity(c: CollectionCard): { key: string; code: string; name: string } {
  const rawCode = (c.set || (c as any).set_code || (c as any).setCode || '').trim().toLowerCase();
  const resolvedName = (
    c.setName ||
    c.set_name ||
    (rawCode ? SetIconService.getSetName(rawCode) : '') ||
    rawCode.toUpperCase()
  ).trim();
  const key = rawCode || resolvedName.toLowerCase();
  return {
    key,
    code: rawCode.toUpperCase(),
    name: resolvedName || rawCode.toUpperCase(),
  };
}

function readPersistedBinderFilters(binderId?: string | null): PersistedBinderFilters {
  try {
    const raw = localStorage.getItem(`collection_filters_${binderId || 'all'}`);
    if (!raw) return { ...DEFAULT_BINDER_FILTERS, excludedSets: [], excludedTypes: [] };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_BINDER_FILTERS, excludedSets: [], excludedTypes: [] };
    }
    return {
      searchQuery: typeof parsed.searchQuery === 'string' ? parsed.searchQuery : '',
      selectedRarity: VALID_RARITY_FILTERS.includes(parsed.selectedRarity) ? parsed.selectedRarity : 'all',
      selectedSet: typeof parsed.selectedSet === 'string' ? parsed.selectedSet : 'all',
      excludedSets: Array.isArray(parsed.excludedSets)
        ? Array.from(
            new Set(
              parsed.excludedSets
                .filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
                .map((s: string) => s.toLowerCase().trim())
            )
          )
        : [],
      excludedTypes: Array.isArray(parsed.excludedTypes)
        ? Array.from(
            new Set(
              parsed.excludedTypes
                .filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0)
                .map((t: string) => t.toLowerCase().trim())
            )
          )
        : [],
      selectedColor: VALID_COLOR_FILTERS.includes(parsed.selectedColor) ? parsed.selectedColor : 'all',
      selectedDeck: typeof parsed.selectedDeck === 'string' ? parsed.selectedDeck : 'all',
      onlyFoil: Boolean(parsed.onlyFoil),
      selectedCategoryTab: typeof parsed.selectedCategoryTab === 'string' ? parsed.selectedCategoryTab : 'all',
    };
  } catch {
    return { ...DEFAULT_BINDER_FILTERS, excludedSets: [], excludedTypes: [] };
  }
}

interface CollectionManagerProps {
  collection: CollectionCard[];
  binders?: Binder[];
  activeBinder?: Binder | null;
  onBackToBinders?: () => void;
  onSelectBinder?: (binder: Binder) => void;
  onCreateBinder?: (name: string, description?: string) => Promise<void> | void;
  onRenameBinder?: (binderId: string, newName: string) => Promise<void> | void;
  onDeleteBinder?: (binderId: string) => Promise<void> | void;
  activeDeck: Deck | null;
  onUpdateCollectionCard: (card: CollectionCard) => void;
  onToggleCardFoil?: (cardId: string, options?: { countToConvert?: number; targetFoil?: boolean }) => Promise<void> | void;
  onDeleteCollectionCard: (cardId: string) => void;
  onAddCardToDeck: (card: CollectionCard) => void;
  onOpenSearch: () => void;
  onSelectCard: (card: ScryfallCard) => void;
  onOpenScanner?: () => void;
  onAddCardToBinder?: (card: ScryfallCard, isFoil: boolean, quantity?: number) => Promise<void> | void;
  onRemoveCardFromBinder?: (card: ScryfallCard, isFoil: boolean, quantity?: number) => Promise<void> | void;
}

export const CollectionManager: React.FC<CollectionManagerProps> = ({
  collection,
  binders = [],
  activeBinder,
  onBackToBinders,
  onSelectBinder,
  onCreateBinder,
  onRenameBinder,
  onDeleteBinder,
  activeDeck,
  onUpdateCollectionCard,
  onToggleCardFoil,
  onDeleteCollectionCard,
  onAddCardToDeck,
  onOpenSearch,
  onSelectCard,
  onOpenScanner,
  onAddCardToBinder,
  onRemoveCardFromBinder,
}) => {
  const [selectedBinderFilter, setSelectedBinderFilter] = useState<string>(
    activeBinder ? activeBinder.id : 'all'
  );
  const [isRenamingBinder, setIsRenamingBinder] = useState(false);
  const [renameBinderValue, setRenameBinderValue] = useState('');
  const renameBinderInputRef = useRef<HTMLInputElement | null>(null);

  // Always scroll back to top of screen when entering or switching a binder
  useEffect(() => {
    scrollToTop();
    setIsRenamingBinder(false);
    setRenameBinderValue('');
  }, [activeBinder?.id]);


  const currentFilterBinderId = activeBinder?.id || 'all';
  const initialFiltersRef = useRef<PersistedBinderFilters | null>(null);
  if (!initialFiltersRef.current) {
    initialFiltersRef.current = readPersistedBinderFilters(currentFilterBinderId);
  }
  const activeFilterBinderIdRef = useRef<string>(currentFilterBinderId);

  const [searchQuery, setSearchQuery] = useState(() => initialFiltersRef.current!.searchQuery);
  const [selectedRarity, setSelectedRarity] = useState<string>(() => initialFiltersRef.current!.selectedRarity);
  const [selectedSet, setSelectedSet] = useState<string>(() => initialFiltersRef.current!.selectedSet);
  const [excludedSets, setExcludedSets] = useState<string[]>(() => initialFiltersRef.current!.excludedSets);
  const [isExcludeSetsOpen, setIsExcludeSetsOpen] = useState(false);
  const [excludeSetSearch, setExcludeSetSearch] = useState('');
  const excludeSetsPopoverRef = useRef<HTMLDivElement | null>(null);
  const excludeSetInputRef = useRef<HTMLInputElement | null>(null);
  const [excludedTypes, setExcludedTypes] = useState<string[]>(() => initialFiltersRef.current!.excludedTypes);
  const [isExcludeTypesOpen, setIsExcludeTypesOpen] = useState(false);
  const [excludeTypeSearch, setExcludeTypeSearch] = useState('');
  const excludeTypesPopoverRef = useRef<HTMLDivElement | null>(null);
  const excludeTypeInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedColor, setSelectedColor] = useState<string>(() => initialFiltersRef.current!.selectedColor);
  const [selectedDeck, setSelectedDeck] = useState<string>(() => initialFiltersRef.current!.selectedDeck);
  const [onlyFoil, setOnlyFoil] = useState<boolean>(() => initialFiltersRef.current!.onlyFoil);

  // Live decks subscription for showing which active decks use each binder card & filtering by deck
  const [allDecks, setAllDecks] = useState<Deck[]>(() => DeckService.getLocalDecks());
  useEffect(() => {
    setAllDecks(DeckService.getLocalDecks());
    return DeckService.subscribeDecks((decks) => setAllDecks(decks));
  }, []);

  const crossDeckUsageMap = useMemo(() => buildCrossDeckUsageMap(allDecks), [allDecks]);

  const deckCardNamesMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const deck of allDecks) {
      const names = new Set<string>();
      for (const c of deck.cards || []) {
        const cat = (c.category || 'main').toLowerCase();
        if (cat === 'maybeboard') continue;
        const key = getCanonicalDeckCardKey(c);
        if (key) names.add(key);
      }
      map.set(deck.id, names);
    }
    return map;
  }, [allDecks]);

  const sortedDecksForFilter = useMemo(() => {
    return [...allDecks].sort((a, b) => {
      if (Boolean(a.isArchived) !== Boolean(b.isArchived)) {
        return a.isArchived ? 1 : -1;
      }
      return (a.name || '').localeCompare(b.name || '');
    });
  }, [allDecks]);

  useEffect(() => {
    if (
      allDecks.length > 0 &&
      selectedDeck !== 'all' &&
      selectedDeck !== 'in-any-deck' &&
      selectedDeck !== 'not-in-decks' &&
      !allDecks.some((d) => d.id === selectedDeck)
    ) {
      setSelectedDeck('all');
    }
  }, [selectedDeck, allDecks]);
  const [sortBy, setSortBy] = useState<'price-desc' | 'price-asc' | 'value' | 'name' | 'name-desc' | 'recent' | 'profit' | 'cmc' | 'color'>(() => {
    try {
      const saved = localStorage.getItem('collection_sort_by');
      if (saved && ['price-desc', 'price-asc', 'value', 'name', 'name-desc', 'recent', 'profit', 'cmc', 'color'].includes(saved)) {
        return saved as any;
      }
    } catch {}
    return 'name'; // Default sort in binder: Alphabetical (A-Z)
  });

  useEffect(() => {
    try {
      localStorage.setItem('collection_sort_by', sortBy);
    } catch {}
  }, [sortBy]);
  const [viewMode, setViewMode] = useState<'grid' | 'list' | 'table' | 'category-grid' | 'checklist'>(() => {
    try {
      const saved = localStorage.getItem('collection_view_mode');
      if (saved && (VALID_VIEW_MODES as readonly string[]).includes(saved)) {
        return saved as any;
      }
    } catch {}
    return 'grid';
  });

  useEffect(() => {
    try {
      localStorage.setItem('collection_view_mode', viewMode);
    } catch {}
  }, [viewMode]);

  const [confirmState, setConfirmState] = useState<{isOpen: boolean, title: string, message: string, onConfirm: () => void}>({isOpen: false, title: '', message: '', onConfirm: () => {}});
  const [selectedCategoryTab, setSelectedCategoryTab] = useState<string>(() => initialFiltersRef.current!.selectedCategoryTab);

  // Load saved filters when switching between binders
  useEffect(() => {
    if (activeFilterBinderIdRef.current !== currentFilterBinderId) {
      const next = readPersistedBinderFilters(currentFilterBinderId);
      activeFilterBinderIdRef.current = currentFilterBinderId;
      setSearchQuery(next.searchQuery);
      setSelectedRarity(next.selectedRarity);
      setSelectedSet(next.selectedSet);
      setExcludedSets(next.excludedSets);
      setExcludedTypes(next.excludedTypes);
      setSelectedColor(next.selectedColor);
      setSelectedDeck(next.selectedDeck);
      setOnlyFoil(next.onlyFoil);
      setSelectedCategoryTab(next.selectedCategoryTab);
      setIsExcludeSetsOpen(false);
      setIsExcludeTypesOpen(false);
    }
  }, [currentFilterBinderId]);

  useEffect(() => {
    if (!isExcludeSetsOpen) {
      setExcludeSetSearch('');
      return;
    }
    const timer = setTimeout(() => excludeSetInputRef.current?.focus(), 30);
    const handleOutside = (e: MouseEvent) => {
      if (excludeSetsPopoverRef.current && !excludeSetsPopoverRef.current.contains(e.target as Node)) {
        setIsExcludeSetsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExcludeSetsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isExcludeSetsOpen]);

  useEffect(() => {
    if (!isExcludeTypesOpen) {
      setExcludeTypeSearch('');
      return;
    }
    const timer = setTimeout(() => excludeTypeInputRef.current?.focus(), 30);
    const handleOutside = (e: MouseEvent) => {
      if (excludeTypesPopoverRef.current && !excludeTypesPopoverRef.current.contains(e.target as Node)) {
        setIsExcludeTypesOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExcludeTypesOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isExcludeTypesOpen]);

  // Persist current binder's filters across refreshes
  useEffect(() => {
    if (activeFilterBinderIdRef.current !== currentFilterBinderId) return;
    try {
      const payload: PersistedBinderFilters = {
        searchQuery,
        selectedRarity,
        selectedSet,
        excludedSets,
        excludedTypes,
        selectedColor,
        selectedDeck,
        onlyFoil,
        selectedCategoryTab,
      };
      localStorage.setItem(`collection_filters_${currentFilterBinderId}`, JSON.stringify(payload));
    } catch {}
  }, [
    currentFilterBinderId,
    searchQuery,
    selectedRarity,
    selectedSet,
    excludedSets,
    excludedTypes,
    selectedColor,
    selectedDeck,
    onlyFoil,
    selectedCategoryTab,
  ]);
  const [categoryLimits, setCategoryLimits] = useState<Record<string, number>>({});
  const [isRefreshingPrices, setIsRefreshingPrices] = useState(false);
  const [refreshToast, setRefreshToast] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [isSummaryCollapsed, setIsSummaryCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mtg_summary_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSummaryCollapse = useCallback(() => {
    setIsSummaryCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('mtg_summary_collapsed', String(next));
      } catch {}
      return next;
    });
  }, []);

  const [isPending, startTransition] = useTransition();

  const { peekCard, setPeekCard, wasChordTriggeredRecently, getCardChordProps } = useCardDualClickPeek();
  const {
    activePreview: hoverPreview,
    handleMouseEnter: onImageMouseEnter,
    handleMouseMove: onImageMouseMove,
    handleMouseLeave: onImageMouseLeave,
    clearPreview: onImageClearPreview,
  } = useImageHoverPreview(150);

  const [hoveredDeckList, setHoveredDeckList] = useState<{
    cardName: string;
    decks: CrossDeckUsage['decks'];
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    const dismissDeckList = () => setHoveredDeckList(null);
    window.addEventListener('scroll', dismissDeckList, true);
    window.addEventListener('resize', dismissDeckList);
    return () => {
      window.removeEventListener('scroll', dismissDeckList, true);
      window.removeEventListener('resize', dismissDeckList);
    };
  }, []);

  // Sync when activeBinder prop changes
  useEffect(() => {
    if (activeBinder) {
      setSelectedBinderFilter(activeBinder.id);
    } else {
      setSelectedBinderFilter('all');
    }
  }, [activeBinder]);

  // Progressive display pagination for high performance
  const INITIAL_PAGE_SIZE = 80;
  const [displayLimit, setDisplayLimit] = useState(INITIAL_PAGE_SIZE);
  const priceCheckAttempted = useRef<Set<string>>(new Set());
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Quick Add modal & reveal/highlight tracking for newly added binder cards
  const [showQuickAddModal, setShowQuickAddModal] = useState(false);
  const [pendingRevealTargets, setPendingRevealTargets] = useState<AddedBinderCardTarget[]>([]);
  const [highlightedCardIds, setHighlightedCardIds] = useState<string[]>([]);
  const lastAddedCardIdRef = useRef<string | null>(null);
  const sessionAddedIdsRef = useRef<string[]>([]);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightedIdSet = useMemo(() => new Set(highlightedCardIds), [highlightedCardIds]);

  // Multi-copy foil conversion dialog state
  const [foilModalData, setFoilModalData] = useState<{
    card: CollectionCard;
    targetFoil: boolean;
    convertQuantity: number;
  } | null>(null);

  const collectionRef = useRef(collection);
  collectionRef.current = collection;

  const executeToggleFoil = useCallback(async (
    cardId: string,
    options?: { countToConvert?: number; targetFoil?: boolean }
  ) => {
    if (onToggleCardFoil) {
      await onToggleCardFoil(cardId, options);
    } else {
      const target = collectionRef.current.find((c) => c.id === cardId);
      if (target) {
        onUpdateCollectionCard({
          ...target,
          isFoil: options?.targetFoil !== undefined ? options.targetFoil : !target.isFoil,
        });
      }
    }
  }, [onToggleCardFoil, onUpdateCollectionCard]);

  const handleFoilClick = useCallback((card: CollectionCard) => {
    const targetFoil = !card.isFoil;
    if (targetFoil && !cardCanBeFoil(card as any)) {
      return;
    }
    if (!targetFoil && !cardCanBeNonfoil(card as any)) {
      return;
    }
    if (card.quantity > 1) {
      setFoilModalData({
        card,
        targetFoil,
        convertQuantity: 1,
      });
    } else {
      executeToggleFoil(card.id, { countToConvert: 1, targetFoil });
    }
  }, [executeToggleFoil]);

  // Filter by selected binder if specified and combine same version & finish cards into one entry (memoized)
  const binderFilteredCollection = useMemo(() => {
    const raw = selectedBinderFilter === 'all'
      ? collection
      : collection.filter((c) => (c.binderId || 'binder-main') === selectedBinderFilter);
    return combineCollectionCards(raw);
  }, [collection, selectedBinderFilter]);

  // Pre-computed card market prices map for O(1) instant lookup and fast calculations
  const cardPriceMap = useMemo(() => {
    const map = new Map<string, { price: number; isMedian: boolean }>();
    for (const card of binderFilteredCollection) {
      map.set(card.id, getCardMarketPrice(card));
    }
    return map;
  }, [binderFilteredCollection]);

  const [typeCacheVersion, setTypeCacheVersion] = useState(0);

  // Pre-computed card search index to avoid repeated lowercasing and object lookups
  const cardSearchIndexMap = useMemo(() => {
    const map = new Map<string, {
      nameLower: string;
      setLower: string;
      setKey: string;
      setNameLower: string;
      notesLower: string;
      types: string[];
      colors: string[];
      colorGroup: 'W' | 'U' | 'B' | 'R' | 'G' | 'multi' | 'colorless' | 'land';
      oracleKey: string;
    }>();
    for (const c of binderFilteredCollection) {
      const names = getCardNames(c);
      const effectiveColors = getCardEffectiveColors(c as any);
      const setIdentity = getCollectionCardSetIdentity(c);
      const cardTypes = getCollectionCardTypes(c);
      const uniqueColors = Array.from(
        new Set(
          effectiveColors
            .map((col) => (col || '').toUpperCase())
            .filter((col) => col === 'W' || col === 'U' || col === 'B' || col === 'R' || col === 'G')
        )
      );
      map.set(c.id, {
        nameLower: `${names.actualName} ${names.oracleName} ${names.unofficialName || ''} ${c.name}`.toLowerCase(),
        setLower: (c.setName || c.set || '').toLowerCase(),
        setKey: setIdentity.key,
        setNameLower: setIdentity.name.toLowerCase(),
        notesLower: (c.notes || '').toLowerCase(),
        types: cardTypes,
        colors: uniqueColors,
        colorGroup: getCardColorGroup(c as any),
        oracleKey: getCanonicalDeckCardKey(c),
      });
    }
    return map;
  }, [binderFilteredCollection, typeCacheVersion]);

  // Pre-computed card sorting metadata (numeric prices, total value, profit, cmc, colorRank, nameLower)
  // This enables blazing-fast typed numeric sort comparisons without hash lookups or string lowercase calls
  const cardSortMetaMap = useMemo(() => {
    const map = new Map<string, {
      price: number;
      value: number;
      profit: number;
      cmc: number;
      colorRank: number;
      nameLower: string;
    }>();
    for (const c of binderFilteredCollection) {
      const pInfo = cardPriceMap.get(c.id) || { price: 0, isMedian: false };
      const price = pInfo.price;
      const acq = c.acquiredPrice !== undefined ? c.acquiredPrice : price;
      const names = getCardNames(c);
      map.set(c.id, {
        price,
        value: price * c.quantity,
        profit: (price - acq) * c.quantity,
        cmc: c.cmc || 0,
        colorRank: getCardColorCategoryRank(c),
        nameLower: (names.actualName || c.printed_name || c.name || '').toLowerCase(),
      });
    }
    return map;
  }, [binderFilteredCollection, cardPriceMap]);

  // Auto-refresh prices for unpriced cards in the current binder (once per card per session)
  useEffect(() => {
    const unpriced = binderFilteredCollection.filter(
      (c) => !c.currentPriceUsd && c.scryfallId && !priceCheckAttempted.current.has(c.scryfallId)
    );
    if (unpriced.length > 0 && !isRefreshingPrices) {
      unpriced.forEach((c) => priceCheckAttempted.current.add(c.scryfallId));
      DeckService.refreshCollectionPrices(unpriced).catch(() => {});
    }
  }, [selectedBinderFilter, binderFilteredCollection, isRefreshingPrices]);

  // Background-resolve full type lines (Legendary, Basic, secondary types) for cards stored with bare types
  useEffect(() => {
    if (!binderFilteredCollection || binderFilteredCollection.length === 0) return;
    const controller = new AbortController();
    resolveMissingCardTypesInBackground(binderFilteredCollection, {
      signal: controller.signal,
      onBatchResolved: () => {
        if (!controller.signal.aborted) {
          setTypeCacheVersion((v) => v + 1);
        }
      },
    }).catch(() => {});
    return () => controller.abort();
  }, [binderFilteredCollection]);

  // Statistics for currently viewed binder scope (memoized)
  const { totalCardsCount, totalFoilCount, totalMarketValue, totalAcquiredValue, totalGainLoss } = useMemo(() => {
    let count = 0;
    let foil = 0;
    let market = 0;
    let acquired = 0;

    for (const c of binderFilteredCollection) {
      const price = cardPriceMap.get(c.id)?.price || 0;
      count += c.quantity;
      if (c.isFoil) foil += c.quantity;
      market += price * c.quantity;
      acquired += (c.acquiredPrice || price) * c.quantity;
    }

    return {
      totalCardsCount: count,
      totalFoilCount: foil,
      totalMarketValue: market,
      totalAcquiredValue: acquired,
      totalGainLoss: market - acquired,
    };
  }, [binderFilteredCollection, cardPriceMap]);

  // Breakdown of collection cards by rarity (memoized)
  const rarityStats = useMemo(() => {
    let mythic = 0;
    let rare = 0;
    let uncommon = 0;
    let common = 0;
    let other = 0;

    for (const c of binderFilteredCollection) {
      const r = (c.rarity || '').toLowerCase().trim();
      const qty = c.quantity || 1;
      if (r === 'mythic' || r.includes('mythic')) {
        mythic += qty;
      } else if (r === 'rare') {
        rare += qty;
      } else if (r === 'uncommon') {
        uncommon += qty;
      } else if (r === 'common') {
        common += qty;
      } else {
        other += qty;
      }
    }

    const total = mythic + rare + uncommon + common + other;

    const items = [
      {
        key: 'mythic',
        label: 'Mythic Rare',
        shortLabel: 'Mythic',
        count: mythic,
        percentage: total > 0 ? (mythic / total) * 100 : 0,
        color: 'from-orange-500 to-amber-500',
        textColor: 'text-orange-400',
        dotColor: 'bg-orange-500',
      },
      {
        key: 'rare',
        label: 'Rare',
        shortLabel: 'Rare',
        count: rare,
        percentage: total > 0 ? (rare / total) * 100 : 0,
        color: 'from-yellow-400 to-amber-400',
        textColor: 'text-yellow-400',
        dotColor: 'bg-yellow-400',
      },
      {
        key: 'uncommon',
        label: 'Uncommon',
        shortLabel: 'Uncommon',
        count: uncommon,
        percentage: total > 0 ? (uncommon / total) * 100 : 0,
        color: 'from-sky-400 to-cyan-400',
        textColor: 'text-sky-400',
        dotColor: 'bg-sky-400',
      },
      {
        key: 'common',
        label: 'Common',
        shortLabel: 'Common',
        count: common,
        percentage: total > 0 ? (common / total) * 100 : 0,
        color: 'from-slate-400 to-slate-300',
        textColor: 'text-slate-300',
        dotColor: 'bg-slate-400',
      },
    ];

    if (other > 0) {
      items.push({
        key: 'other',
        label: 'Other',
        shortLabel: 'Other',
        count: other,
        percentage: (other / total) * 100,
        color: 'from-purple-400 to-indigo-400',
        textColor: 'text-purple-400',
        dotColor: 'bg-purple-400',
      });
    }

    return { total, items };
  }, [binderFilteredCollection]);

  // Pre-computed available sets (memoized)
  const availableSets = useMemo(() => {
    const setNames = new Set<string>();
    for (const c of binderFilteredCollection) {
      const name = c.setName || c.set;
      if (name) setNames.add(name);
    }
    return Array.from(setNames).sort();
  }, [binderFilteredCollection]);

  const availableSetEntries = useMemo(() => {
    const map = new Map<string, { key: string; code: string; name: string; count: number }>();
    for (const c of binderFilteredCollection) {
      const { key, code, name } = getCollectionCardSetIdentity(c);
      if (!key) continue;
      const existing = map.get(key);
      const qty = c.quantity || 1;
      if (existing) {
        existing.count += qty;
        if (!existing.code && code) existing.code = code;
        if (existing.name === existing.code && name && name !== existing.code) {
          existing.name = name;
        }
      } else {
        map.set(key, { key, code, name, count: qty });
      }
    }
    return Array.from(map.values()).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [binderFilteredCollection]);

  const excludedSetSet = useMemo(() => new Set(excludedSets), [excludedSets]);

  const unstableAndConspiracyKeys = useMemo(() => {
    return availableSetEntries
      .filter((entry) => {
        const lower = entry.name.toLowerCase();
        return (
          entry.key === 'ust' ||
          entry.key === 'cns' ||
          entry.key === 'cn2' ||
          lower.includes('unstable') ||
          lower.includes('conspiracy')
        );
      })
      .map((entry) => entry.key);
  }, [availableSetEntries]);

  const allUnstableAndConspiracyExcluded =
    unstableAndConspiracyKeys.length > 0 &&
    unstableAndConspiracyKeys.every((k) => excludedSetSet.has(k));

  const excludedSetEntries = useMemo(() => {
    if (excludedSetSet.size === 0) return [];
    return availableSetEntries.filter(
      (e) => excludedSetSet.has(e.key) || excludedSetSet.has(e.name.toLowerCase())
    );
  }, [availableSetEntries, excludedSetSet]);

  const excludedHiddenCardCount = useMemo(
    () => excludedSetEntries.reduce((sum, e) => sum + e.count, 0),
    [excludedSetEntries]
  );

  const availableTypeEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of binderFilteredCollection) {
      const idx = cardSearchIndexMap.get(c.id);
      const types = idx?.types || getCollectionCardTypes(c);
      const qty = c.quantity || 1;
      for (const t of types) {
        counts.set(t, (counts.get(t) || 0) + qty);
      }
    }
    return Array.from(counts.entries())
      .map(([key, count]) => {
        const meta = MTG_CARD_TYPE_LABEL_MAP.get(key);
        return {
          key,
          label: meta?.label || (key.charAt(0).toUpperCase() + key.slice(1)),
          order: meta?.order ?? 999,
          isSupplemental: Boolean(meta?.isSupplemental),
          count,
        };
      })
      .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  }, [binderFilteredCollection, cardSearchIndexMap]);

  const excludedTypeSet = useMemo(() => new Set(excludedTypes), [excludedTypes]);

  const supplementalTypeKeys = useMemo(() => {
    return availableTypeEntries.filter((e) => e.isSupplemental).map((e) => e.key);
  }, [availableTypeEntries]);

  const allSupplementalTypesExcluded =
    supplementalTypeKeys.length > 0 &&
    supplementalTypeKeys.every((k) => excludedTypeSet.has(k));

  const excludedTypeEntries = useMemo(() => {
    if (excludedTypeSet.size === 0) return [];
    return availableTypeEntries.filter((e) => excludedTypeSet.has(e.key));
  }, [availableTypeEntries, excludedTypeSet]);

  // Deferred search query to prevent keyboard lag while typing
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Reset displayLimit whenever filters or sort criteria change
  useEffect(() => {
    setDisplayLimit(INITIAL_PAGE_SIZE);
  }, [selectedBinderFilter, deferredSearchQuery, selectedRarity, selectedSet, excludedSets, excludedTypes, selectedColor, selectedDeck, onlyFoil, sortBy, selectedCategoryTab]);

  // Fast filtered cards (memoized using pre-indexed search strings)
  const filteredCards = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();

    return binderFilteredCollection.filter((item) => {
      const idx = cardSearchIndexMap.get(item.id);
      if (q && idx) {
        if (!idx.nameLower.includes(q) && !idx.setLower.includes(q) && !idx.notesLower.includes(q)) {
          return false;
        }
      }

      if (selectedRarity !== 'all' && item.rarity !== selectedRarity) return false;
      if (selectedSet !== 'all' && item.setName !== selectedSet && item.set !== selectedSet) return false;
      if (excludedSetSet.size > 0 && idx) {
        if (excludedSetSet.has(idx.setKey) || excludedSetSet.has(idx.setNameLower)) {
          return false;
        }
      }
      if (excludedTypeSet.size > 0 && idx) {
        if (idx.types.some((t) => excludedTypeSet.has(t))) {
          return false;
        }
      }
      if (selectedColor !== 'all' && idx) {
        if (selectedColor === 'land') {
          if (idx.colorGroup !== 'land') return false;
        } else if (selectedColor === 'colorless') {
          if (idx.colorGroup !== 'colorless') return false;
        } else if (selectedColor === 'multicolor') {
          if (idx.colorGroup !== 'multi') return false;
        } else if (idx.colorGroup !== selectedColor) {
          return false;
        }
      }
      if (selectedDeck !== 'all' && idx) {
        if (selectedDeck === 'in-any-deck') {
          if (!crossDeckUsageMap.has(idx.oracleKey)) return false;
        } else if (selectedDeck === 'not-in-decks') {
          if (crossDeckUsageMap.has(idx.oracleKey)) return false;
        } else {
          const deckNames = deckCardNamesMap.get(selectedDeck);
          if (!deckNames || !deckNames.has(idx.oracleKey)) return false;
        }
      }
      if (onlyFoil && !item.isFoil) return false;

      return true;
    });
  }, [binderFilteredCollection, cardSearchIndexMap, deferredSearchQuery, selectedRarity, selectedSet, excludedSetSet, excludedTypeSet, selectedColor, selectedDeck, crossDeckUsageMap, deckCardNamesMap, onlyFoil]);



  // High-performance sorting using pre-indexed metadata
  const sortedCards = useMemo(() => {
    const list = [...filteredCards];
    if (list.length <= 1) return list;

    list.sort((a, b) => {
      const metaA = cardSortMetaMap.get(a.id);
      const metaB = cardSortMetaMap.get(b.id);
      if (!metaA || !metaB) return 0;

      if (sortBy === 'price-desc') {
        const diff = metaB.price - metaA.price;
        if (diff !== 0) return diff;
        return metaA.nameLower < metaB.nameLower ? -1 : metaA.nameLower > metaB.nameLower ? 1 : 0;
      }
      if (sortBy === 'price-asc') {
        const diff = metaA.price - metaB.price;
        if (diff !== 0) return diff;
        return metaA.nameLower < metaB.nameLower ? -1 : metaA.nameLower > metaB.nameLower ? 1 : 0;
      }
      if (sortBy === 'value') {
        const diff = metaB.value - metaA.value;
        if (diff !== 0) return diff;
        return metaA.nameLower < metaB.nameLower ? -1 : metaA.nameLower > metaB.nameLower ? 1 : 0;
      }
      if (sortBy === 'name') {
        return metaA.nameLower < metaB.nameLower ? -1 : metaA.nameLower > metaB.nameLower ? 1 : 0;
      }
      if (sortBy === 'name-desc') {
        return metaB.nameLower < metaA.nameLower ? -1 : metaB.nameLower > metaA.nameLower ? 1 : 0;
      }
      if (sortBy === 'recent') {
        return (b.addedAt || 0) - (a.addedAt || 0);
      }
      if (sortBy === 'profit') {
        const diff = metaB.profit - metaA.profit;
        if (diff !== 0) return diff;
        return metaA.nameLower < metaB.nameLower ? -1 : metaA.nameLower > metaB.nameLower ? 1 : 0;
      }
      if (sortBy === 'cmc') {
        const diff = metaA.cmc - metaB.cmc;
        if (diff !== 0) return diff;
        return metaA.nameLower < metaB.nameLower ? -1 : metaA.nameLower > metaB.nameLower ? 1 : 0;
      }
      if (sortBy === 'color') {
        const diffRank = metaA.colorRank - metaB.colorRank;
        if (diffRank !== 0) return diffRank;
        const nameDiff = metaA.nameLower.localeCompare(metaB.nameLower, undefined, { sensitivity: 'base', numeric: true }) ||
          (a.name || '').localeCompare(b.name || '');
        if (nameDiff !== 0) return nameDiff;
        const collA = a.collectorNumber || a.collector_number || '';
        const collB = b.collectorNumber || b.collector_number || '';
        return collA.localeCompare(collB, undefined, { numeric: true });
      }
      return 0;
    });

    return list;
  }, [filteredCards, sortBy, cardSortMetaMap]);

  // Group collection cards by MTG card category (memoized)
  const groupedCategories = useMemo(() => {
    const groups: Record<string, CollectionCard[]> = {
      'Creatures': [],
      'Planeswalkers': [],
      'Battles': [],
      'Instants': [],
      'Sorceries': [],
      'Artifacts': [],
      'Enchantments': [],
      'Conspiracies': [],
      'Lands': [],
      'Other': [],
    };

    for (const c of sortedCards) {
      let t = getCardFrontTypeLine(c);
      if (!t && c.name) {
        const cached = getCardFromLocalCache(c.name);
        if (cached) {
          t = getCardFrontTypeLine(cached);
        }
      }
      if (!t && c.name) {
        const canonical = getCanonicalCardName(c.name);
        const cachedCan = getCardFromLocalCache(canonical);
        if (cachedCan) {
          t = getCardFrontTypeLine(cachedCan);
        }
      }
      if (t.includes('creature') || t.includes('summon')) groups['Creatures'].push(c);
      else if (t.includes('planeswalker')) groups['Planeswalkers'].push(c);
      else if (t.includes('battle')) groups['Battles'].push(c);
      else if (t.includes('instant')) groups['Instants'].push(c);
      else if (t.includes('sorcery')) groups['Sorceries'].push(c);
      else if (t.includes('land')) groups['Lands'].push(c);
      else if (t.includes('artifact')) groups['Artifacts'].push(c);
      else if (t.includes('enchantment')) groups['Enchantments'].push(c);
      else if (t.includes('conspiracy')) groups['Conspiracies'].push(c);
      else groups['Other'].push(c);
    }

    return groups;
  }, [sortedCards, typeCacheVersion]);

  // Pre-computed category summaries to prevent O(N) calls on every render
  const categoryConfigs = useMemo(() => [
    {
      name: 'Creatures',
      icon: <Swords className="w-4 h-4 text-emerald-400" />,
      cards: groupedCategories['Creatures'] || [],
      totalQty: (groupedCategories['Creatures'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Creatures'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Creatures'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Planeswalkers',
      icon: <Sparkles className="w-4 h-4 text-violet-400" />,
      cards: groupedCategories['Planeswalkers'] || [],
      totalQty: (groupedCategories['Planeswalkers'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Planeswalkers'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Planeswalkers'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Battles',
      icon: <ShieldAlert className="w-4 h-4 text-rose-400" />,
      cards: groupedCategories['Battles'] || [],
      totalQty: (groupedCategories['Battles'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Battles'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Battles'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Instants',
      icon: <Zap className="w-4 h-4 text-sky-400" />,
      cards: groupedCategories['Instants'] || [],
      totalQty: (groupedCategories['Instants'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Instants'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Instants'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Sorceries',
      icon: <Flame className="w-4 h-4 text-amber-400" />,
      cards: groupedCategories['Sorceries'] || [],
      totalQty: (groupedCategories['Sorceries'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Sorceries'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Sorceries'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Artifacts',
      icon: <Shield className="w-4 h-4 text-cyan-400" />,
      cards: groupedCategories['Artifacts'] || [],
      totalQty: (groupedCategories['Artifacts'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Artifacts'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Artifacts'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Enchantments',
      icon: <Bookmark className="w-4 h-4 text-purple-400" />,
      cards: groupedCategories['Enchantments'] || [],
      totalQty: (groupedCategories['Enchantments'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Enchantments'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Enchantments'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Conspiracies',
      icon: <Scroll className="w-4 h-4 text-orange-400" />,
      cards: groupedCategories['Conspiracies'] || [],
      totalQty: (groupedCategories['Conspiracies'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Conspiracies'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Conspiracies'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Lands',
      icon: <Mountain className="w-4 h-4 text-fuchsia-600" />,
      cards: groupedCategories['Lands'] || [],
      totalQty: (groupedCategories['Lands'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Lands'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Lands'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
    {
      name: 'Other',
      icon: <BookOpen className="w-4 h-4 text-slate-400" />,
      cards: groupedCategories['Other'] || [],
      totalQty: (groupedCategories['Other'] || []).reduce((s, c) => s + c.quantity, 0),
      totalValue: (groupedCategories['Other'] || []).reduce((s, c) => s + ((cardPriceMap.get(c.id)?.price || 0) * c.quantity), 0),
      totalFoils: (groupedCategories['Other'] || []).filter((c) => c.isFoil).reduce((s, c) => s + c.quantity, 0),
    },
  ], [groupedCategories, cardPriceMap]);

  const displayedCards = useMemo(() => {
    return selectedCategoryTab === 'all'
      ? sortedCards
      : (groupedCategories[selectedCategoryTab] || sortedCards);
  }, [selectedCategoryTab, sortedCards, groupedCategories]);

  // Progressive slicing for instant DOM rendering
  const visibleCards = useMemo(() => {
    if (viewMode === 'category-grid') return displayedCards;
    return displayedCards.slice(0, displayLimit);
  }, [displayedCards, displayLimit, viewMode]);

  // Map deck usage strictly to the FIRST row for each canonical card name in the current list order,
  // because decks track cards by name rather than specific printing/finish.
  const listDeckUsageByCardId = useMemo(() => {
    const result = new Map<string, { usage: CrossDeckUsage | null; isDuplicatePrinting: boolean }>();
    if (viewMode !== 'table' && viewMode !== 'list') return result;

    const seenNames = new Set<string>();
    for (const card of visibleCards) {
      const cleanName = getCanonicalDeckCardKey(card);

      if (!cleanName) {
        result.set(card.id, { usage: null, isDuplicatePrinting: false });
        continue;
      }

      if (seenNames.has(cleanName)) {
        result.set(card.id, { usage: null, isDuplicatePrinting: true });
        continue;
      }

      seenNames.add(cleanName);
      const usage = crossDeckUsageMap.get(cleanName) || null;
      result.set(card.id, { usage, isDuplicatePrinting: false });
    }
    return result;
  }, [visibleCards, crossDeckUsageMap, viewMode]);

  // Infinite scroll intersection observer to seamlessly load subsequent chunks
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || viewMode === 'category-grid' || viewMode === 'checklist') return;
    if (visibleCards.length >= displayedCards.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setDisplayLimit((prev) => Math.min(displayedCards.length, prev + 80));
        }
      },
      { rootMargin: '400px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [displayedCards.length, visibleCards.length, viewMode]);

  const scrollToAndHighlightCards = useCallback((ids: string[], focusId?: string | null) => {
    if (ids.length === 0) return;
    setHighlightedCardIds((prev) => Array.from(new Set([...prev, ...ids])));
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedCardIds([]);
      highlightTimerRef.current = null;
    }, 4000);

    const scrollTargetId = focusId || ids[ids.length - 1];
    if (scrollTargetId) {
      lastAddedCardIdRef.current = scrollTargetId;
      requestAnimationFrame(() => {
        setTimeout(() => {
          const el = document.querySelector(`[data-binder-card-id="${scrollTargetId}"]`);
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }, 60);
      });
    }
  }, []);

  // Automatically reveal, paginate to, scroll to, and highlight newly added card(s) in their sorted/grouped position
  useEffect(() => {
    if (pendingRevealTargets.length === 0) return;

    const findMatchingCard = (target: AddedBinderCardTarget): CollectionCard | undefined => {
      const targetFoil = Boolean(target.isFoil);
      const exactIdMatch = binderFilteredCollection.find(
        (c) => Boolean(c.isFoil) === targetFoil && c.scryfallId && target.scryfallId && c.scryfallId === target.scryfallId
      );
      if (exactIdMatch) return exactIdMatch;

      const printingMatch = binderFilteredCollection.find(
        (c) =>
          Boolean(c.isFoil) === targetFoil &&
          isSameCardPrinting(c, {
            id: target.scryfallId,
            name: target.name,
            set: target.set,
            collector_number: target.collectorNumber,
          })
      );
      if (printingMatch) return printingMatch;

      const targetKey = getCanonicalDeckCardKey({ name: target.name });
      return binderFilteredCollection.find(
        (c) => Boolean(c.isFoil) === targetFoil && getCanonicalDeckCardKey(c) === targetKey
      );
    };

    const matchedCards: CollectionCard[] = [];
    for (const t of pendingRevealTargets) {
      const match = findMatchingCard(t);
      if (match && !matchedCards.some((m) => m.id === match.id)) {
        matchedCards.push(match);
      }
    }

    if (matchedCards.length === 0) return;

    // 1. Ensure checklist mode switches to a card layout so the added card is shown
    if (viewMode === 'checklist') {
      setViewMode('grid');
      return;
    }

    // 2. Relax only active filters that would hide the newly added card(s)
    const visibleFilteredIds = new Set(filteredCards.map((c) => c.id));
    const hiddenMatches = matchedCards.filter((m) => !visibleFilteredIds.has(m.id));
    if (hiddenMatches.length > 0) {
      let relaxedAny = false;
      for (const m of hiddenMatches) {
        const idx = cardSearchIndexMap.get(m.id);
        const q = searchQuery.trim().toLowerCase();
        if (q && idx && !idx.nameLower.includes(q) && !idx.setLower.includes(q) && !idx.notesLower.includes(q)) {
          setSearchQuery('');
          relaxedAny = true;
        }
        if (selectedRarity !== 'all' && m.rarity !== selectedRarity) {
          setSelectedRarity('all');
          relaxedAny = true;
        }
        if (selectedSet !== 'all' && m.setName !== selectedSet && m.set !== selectedSet) {
          setSelectedSet('all');
          relaxedAny = true;
        }
        if (excludedSetSet.size > 0 && idx && (excludedSetSet.has(idx.setKey) || excludedSetSet.has(idx.setNameLower))) {
          setExcludedSets((prev) => prev.filter((k) => k !== idx.setKey && k !== idx.setNameLower));
          relaxedAny = true;
        }
        if (excludedTypeSet.size > 0 && idx && idx.types.some((t) => excludedTypeSet.has(t))) {
          setExcludedTypes((prev) => prev.filter((t) => !idx.types.includes(t)));
          relaxedAny = true;
        }
        if (selectedColor !== 'all' && idx) {
          const colorMatches =
            selectedColor === 'land'
              ? idx.colorGroup === 'land'
              : selectedColor === 'colorless'
                ? idx.colorGroup === 'colorless'
                : selectedColor === 'multicolor'
                  ? idx.colorGroup === 'multi'
                  : idx.colorGroup === selectedColor;
          if (!colorMatches) {
            setSelectedColor('all');
            relaxedAny = true;
          }
        }
        if (selectedDeck !== 'all' && idx) {
          const deckMatches =
            selectedDeck === 'in-any-deck'
              ? crossDeckUsageMap.has(idx.oracleKey)
              : selectedDeck === 'not-in-decks'
                ? !crossDeckUsageMap.has(idx.oracleKey)
                : Boolean(deckCardNamesMap.get(selectedDeck)?.has(idx.oracleKey));
          if (!deckMatches) {
            setSelectedDeck('all');
            relaxedAny = true;
          }
        }
        if (onlyFoil && !m.isFoil) {
          setOnlyFoil(false);
          relaxedAny = true;
        }
      }
      if (relaxedAny) return;
      // Wait for deferredSearchQuery to catch up if searchQuery was just cleared
      if (deferredSearchQuery !== searchQuery) return;
    }

    // 3. Ensure category-grid limits or selectedCategoryTab expose all matched cards
    if (viewMode === 'category-grid') {
      const limitUpdates: Record<string, number> = {};
      for (const cat of categoryConfigs) {
        const currentLimit = categoryLimits[cat.name] || 25;
        let maxCatIdx = -1;
        for (const m of matchedCards) {
          const idx = cat.cards.findIndex((c) => c.id === m.id);
          if (idx > maxCatIdx) maxCatIdx = idx;
        }
        if (maxCatIdx >= currentLimit) {
          limitUpdates[cat.name] = maxCatIdx + 12;
        }
      }
      if (Object.keys(limitUpdates).length > 0) {
        setCategoryLimits((prev) => ({ ...prev, ...limitUpdates }));
        return;
      }
    } else {
      const displayedIdSet = new Set(displayedCards.map((c) => c.id));
      if (selectedCategoryTab !== 'all' && matchedCards.some((m) => !displayedIdSet.has(m.id))) {
        setSelectedCategoryTab('all');
        return;
      }

      let maxIdx = -1;
      for (const m of matchedCards) {
        const idx = displayedCards.findIndex((c) => c.id === m.id);
        if (idx > maxIdx) maxIdx = idx;
      }
      if (maxIdx >= displayLimit) {
        setDisplayLimit(maxIdx + 20);
        return;
      }
    }

    // 4. Cards are now in the rendered DOM slice — scroll to the latest card & highlight all added cards
    const matchedIds = matchedCards.map((m) => m.id);
    const latestId = matchedIds[matchedIds.length - 1];
    sessionAddedIdsRef.current = Array.from(new Set([...sessionAddedIdsRef.current, ...matchedIds]));
    setPendingRevealTargets([]);
    scrollToAndHighlightCards(matchedIds, latestId);
  }, [
    pendingRevealTargets,
    binderFilteredCollection,
    filteredCards,
    displayedCards,
    categoryConfigs,
    categoryLimits,
    displayLimit,
    viewMode,
    selectedCategoryTab,
    cardSearchIndexMap,
    searchQuery,
    deferredSearchQuery,
    selectedRarity,
    selectedSet,
    excludedSetSet,
    excludedTypeSet,
    selectedColor,
    selectedDeck,
    onlyFoil,
    crossDeckUsageMap,
    deckCardNamesMap,
    scrollToAndHighlightCards,
  ]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Smooth concurrent transition setters
  const updateSortBy = useCallback((val: typeof sortBy) => {
    startTransition(() => {
      setSortBy(val);
    });
  }, [startTransition]);

  const updateRarity = useCallback((val: string) => {
    startTransition(() => {
      setSelectedRarity(val);
    });
  }, [startTransition]);


  const updateSet = useCallback((val: string) => {
    startTransition(() => {
      setSelectedSet(val);
      if (val !== 'all') {
        const lowerVal = val.toLowerCase();
        const matchingEntry = availableSetEntries.find(
          (e) => e.name.toLowerCase() === lowerVal || e.key === lowerVal
        );
        setExcludedSets((prev) =>
          prev.filter(
            (k) =>
              k !== lowerVal &&
              (!matchingEntry || (k !== matchingEntry.key && k !== matchingEntry.name.toLowerCase()))
          )
        );
      }
    });
  }, [startTransition, availableSetEntries]);

  const updateExcludedSets = useCallback((vals: string[]) => {
    startTransition(() => {
      setExcludedSets(Array.from(new Set(vals.map((v) => v.toLowerCase().trim()).filter(Boolean))));
    });
  }, [startTransition]);

  const toggleExcludedSet = useCallback((entry: { key: string; name: string }) => {
    startTransition(() => {
      setExcludedSets((prev) => {
        const isAlready = prev.includes(entry.key) || prev.includes(entry.name.toLowerCase());
        if (isAlready) {
          return prev.filter((k) => k !== entry.key && k !== entry.name.toLowerCase());
        }
        if (selectedSet !== 'all') {
          const selLower = selectedSet.toLowerCase();
          if (selLower === entry.key || selLower === entry.name.toLowerCase()) {
            setSelectedSet('all');
          }
        }
        return [...prev, entry.key];
      });
    });
  }, [startTransition, selectedSet]);

  const toggleUnstableAndConspiracy = useCallback(() => {
    if (unstableAndConspiracyKeys.length === 0) return;
    startTransition(() => {
      setExcludedSets((prev) => {
        const keySet = new Set(unstableAndConspiracyKeys);
        const allHidden = unstableAndConspiracyKeys.every((k) => prev.includes(k));
        if (allHidden) {
          return prev.filter((k) => !keySet.has(k));
        }
        if (selectedSet !== 'all') {
          const selLower = selectedSet.toLowerCase();
          const matching = availableSetEntries.find(
            (e) => e.name.toLowerCase() === selLower || e.key === selLower
          );
          if (matching && keySet.has(matching.key)) {
            setSelectedSet('all');
          }
        }
        return Array.from(new Set([...prev, ...unstableAndConspiracyKeys]));
      });
    });
  }, [startTransition, unstableAndConspiracyKeys, availableSetEntries, selectedSet]);

  const updateExcludedTypes = useCallback((vals: string[]) => {
    startTransition(() => {
      setExcludedTypes(Array.from(new Set(vals.map((v) => v.toLowerCase().trim()).filter(Boolean))));
    });
  }, [startTransition]);

  const toggleExcludedType = useCallback((typeKey: string) => {
    const normalized = typeKey.toLowerCase().trim();
    if (!normalized) return;
    startTransition(() => {
      setExcludedTypes((prev) =>
        prev.includes(normalized)
          ? prev.filter((t) => t !== normalized)
          : [...prev, normalized]
      );
    });
  }, [startTransition]);

  const toggleSupplementalTypes = useCallback(() => {
    if (supplementalTypeKeys.length === 0) return;
    startTransition(() => {
      setExcludedTypes((prev) => {
        const keySet = new Set(supplementalTypeKeys);
        const allHidden = supplementalTypeKeys.every((k) => prev.includes(k));
        if (allHidden) {
          return prev.filter((k) => !keySet.has(k));
        }
        return Array.from(new Set([...prev, ...supplementalTypeKeys]));
      });
    });
  }, [startTransition, supplementalTypeKeys]);

  const updateColor = useCallback((val: string) => {
    startTransition(() => {
      setSelectedColor(val);
    });
  }, [startTransition]);

  const updateDeckFilter = useCallback((val: string) => {
    startTransition(() => {
      setSelectedDeck(val);
    });
  }, [startTransition]);

  const updateOnlyFoil = useCallback((val: boolean) => {
    startTransition(() => {
      setOnlyFoil(val);
    });
  }, [startTransition]);

  const updateCategoryTab = useCallback((val: string) => {
    startTransition(() => {
      setSelectedCategoryTab(val);
    });
  }, [startTransition]);

  const handleLivePriceRefresh = async () => {
    setIsRefreshingPrices(true);
    setRefreshToast(null);
    try {
      await DeckService.refreshCollectionPrices(collection);
      setRefreshToast('Collection prices synced with live market!');
      setTimeout(() => setRefreshToast(null), 3000);
    } catch (err: any) {
      setRefreshToast('Price refresh error: ' + (err.message || 'Error'));
    } finally {
      setIsRefreshingPrices(false);
    }
  };

  const handleExportCsv = () => {
    const headers = ['Name', 'Set Code', 'Set Name', 'Collector Number', 'Quantity', 'Foil', 'Condition', 'Current Price USD', 'Acquired Price USD', 'Notes'];
    const rows = collection.map((c) => [
      `"${c.name.replace(/"/g, '""')}"`,
      c.set,
      `"${(c.setName || '').replace(/"/g, '""')}"`,
      c.collectorNumber,
      c.quantity,
      c.isFoil ? 'Yes' : 'No',
      c.condition,
      c.currentPriceUsd || 0,
      c.acquiredPrice || 0,
      `"${(c.notes || '').replace(/"/g, '""')}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `mtg_collection_export_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6 pb-20 max-w-full overflow-x-clip">
      {/* Binder Management Bar */}
      <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 shadow-xl space-y-3 max-w-full overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            {onBackToBinders && (
              <button
                type="button"
                onClick={onBackToBinders}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold transition-colors cursor-pointer mr-1 shrink-0"
                title="Return to main binder screen"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-slate-400" />
                <span>All Binders</span>
              </button>
            )}
            <Bookmark className="w-4 h-4 text-emerald-400 shrink-0" />
            {(() => {
              const currentBinderObj =
                selectedBinderFilter !== 'all'
                  ? binders.find((b) => b.id === selectedBinderFilter) || activeBinder
                  : null;
              const canRename = Boolean(currentBinderObj && onRenameBinder);

              if (canRename && isRenamingBinder && currentBinderObj) {
                return (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const trimmed = renameBinderValue.trim();
                      setIsRenamingBinder(false);
                      if (!trimmed || trimmed === currentBinderObj.name || !onRenameBinder) return;
                      await onRenameBinder(currentBinderObj.id, trimmed);
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      ref={renameBinderInputRef}
                      type="text"
                      value={renameBinderValue}
                      onChange={(e) => setRenameBinderValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setIsRenamingBinder(false);
                          setRenameBinderValue(currentBinderObj.name);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-950 border border-emerald-500/70 text-xs font-bold text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500 min-w-[140px] sm:min-w-[200px]"
                      placeholder="Binder name..."
                      aria-label="Rename binder"
                    />
                    <button
                      type="submit"
                      disabled={!renameBinderValue.trim()}
                      className="p-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer"
                      title="Save name (Enter)"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsRenamingBinder(false);
                        setRenameBinderValue(currentBinderObj.name);
                      }}
                      className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
                      title="Cancel (Esc)"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                );
              }

              const startInlineRename = () => {
                if (!currentBinderObj) return;
                setRenameBinderValue(currentBinderObj.name);
                setIsRenamingBinder(true);
                setTimeout(() => {
                  renameBinderInputRef.current?.focus();
                  renameBinderInputRef.current?.select();
                }, 0);
              };

              return (
                <>
                  {canRename && currentBinderObj ? (
                    <button
                      type="button"
                      onClick={startInlineRename}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-200 hover:text-emerald-300 uppercase tracking-wider truncate cursor-pointer group/rename"
                      title={`Click to rename "${currentBinderObj.name}"`}
                    >
                      <span className="truncate">{currentBinderObj.name}</span>
                      <Pencil className="w-3 h-3 text-slate-400 group-hover/rename:text-emerald-400 shrink-0 transition-colors" />
                    </button>
                  ) : (
                    <span className="text-xs font-bold text-slate-200 uppercase tracking-wider truncate">
                      {currentBinderObj ? currentBinderObj.name : 'Collection Binders'}
                    </span>
                  )}
                </>
              );
            })()}
            {activeBinder && (
              <a
                href={`?binder=${encodeURIComponent(activeBinder.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="p-1 rounded text-slate-400 hover:text-emerald-400 hover:bg-slate-800 transition-colors inline-flex items-center justify-center cursor-pointer ml-1"
                title={`Open "${activeBinder.name}" in a new tab`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            {activeBinder && onDeleteBinder && (
              <button
                type="button"
                onClick={() => {
                  setConfirmState({
                    isOpen: true,
                    title: 'Delete Binder',
                    message: `Are you sure you want to delete the binder "${activeBinder.name}"? Cards within the binder will remain in your collection.`,
                    onConfirm: async () => {
                      await onDeleteBinder(activeBinder.id);
                      if (onBackToBinders) onBackToBinders();
                    }
                  });
                }}
                className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 transition-colors inline-flex items-center justify-center cursor-pointer ml-0.5"
                title={`Delete binder "${activeBinder.name}"`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            <span className="text-xs text-slate-500 shrink-0 tabular-nums">
              {selectedBinderFilter !== 'all'
                ? `(${binderFilteredCollection.length} cards)`
                : `(${binders.length} ${binders.length === 1 ? 'binder' : 'binders'})`}
            </span>
            <BinderSyncIndicator className="ml-1 shrink-0" />
          </div>

          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
            <button
              onClick={onOpenSearch}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all shadow-md cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Cards</span>
            </button>
            {onOpenScanner && (
              <button
                type="button"
                onClick={onOpenScanner}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-all shadow-md cursor-pointer shrink-0"
                title="Scan cards with camera to add to this binder"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Scan Cards</span>
              </button>
            )}
          </div>
        </div>
      </div>
      {/* Summary Dashboard */}
      <div className={`bg-slate-900 border border-slate-800 rounded-2xl shadow-xl transition-all duration-200 ${
        isSummaryCollapsed ? 'p-3 sm:p-4' : 'p-4 sm:p-5 space-y-4'
      }`}>
        {/* Dashboard Top Header & Actions */}
        <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          isSummaryCollapsed ? '' : 'pb-3.5 border-b border-slate-800/80'
        }`}>
          <div 
            onClick={toggleSummaryCollapse}
            className="flex items-center gap-2.5 cursor-pointer group/header select-none flex-1 min-w-0"
            title={isSummaryCollapsed ? "Click to expand summary dashboard" : "Click to collapse summary dashboard"}
          >
            <div className="p-2 rounded-xl bg-slate-800/90 border border-slate-700/80 text-emerald-400 group-hover/header:border-emerald-500/50 group-hover/header:text-emerald-300 transition-colors shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xs font-bold text-slate-200 tracking-wider uppercase group-hover/header:text-white transition-colors">
                  Collection Summary Dashboard
                </h2>
                {isSummaryCollapsed && (
                  <span className="text-[10px] text-slate-500 font-medium hidden sm:inline">
                    (Click to expand)
                  </span>
                )}
              </div>
              {isSummaryCollapsed ? (
                /* Compact summary preview when collapsed */
                <div className="flex items-center gap-2 flex-wrap text-xs font-mono mt-1">
                  <span className="text-emerald-400 font-bold bg-emerald-950/70 border border-emerald-800/50 px-2 py-0.5 rounded-md text-[11px]">
                    ${totalMarketValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                  <span className="text-slate-300 bg-slate-950/80 border border-slate-800 px-2 py-0.5 rounded-md text-[11px]">
                    {totalCardsCount.toLocaleString()} cards
                  </span>
                  {totalFoilCount > 0 && (
                    <span className="text-violet-400 bg-violet-950/60 border border-violet-800/40 px-2 py-0.5 rounded-md text-[11px] flex items-center gap-1">
                      <Sparkles className="w-2.5 h-2.5 text-violet-400" />
                      {totalFoilCount} foils
                    </span>
                  )}
                  {rarityStats.total > 0 && (
                    <span className="text-amber-300 bg-amber-950/50 border border-amber-800/40 px-2 py-0.5 rounded-md text-[11px] hidden md:inline">
                      {rarityStats.items.find(i => i.key === 'mythic')?.count || 0}M · {rarityStats.items.find(i => i.key === 'rare')?.count || 0}R · {rarityStats.items.find(i => i.key === 'uncommon')?.count || 0}U
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Overview of portfolio valuations, card inventory, and rarity distribution
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              onClick={handleLivePriceRefresh}
              disabled={isRefreshingPrices}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700/80 text-slate-200 text-xs font-semibold transition-all disabled:opacity-50 cursor-pointer shadow-sm"
              title="Query database API for current market prices"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingPrices ? 'animate-spin text-emerald-400' : 'text-slate-400'}`} />
              <span className="hidden sm:inline">{isRefreshingPrices ? 'Syncing...' : 'Live Prices'}</span>
            </button>

            <button
              onClick={() => setShowImportModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700/80 text-emerald-400 hover:text-emerald-300 text-xs font-semibold transition-all cursor-pointer shadow-sm"
              title="Import Collection from CSV"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Import</span>
            </button>
            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700/80 text-slate-300 hover:text-white text-xs font-semibold transition-all cursor-pointer shadow-sm"
              title="Export Collection as CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export</span>
            </button>
            <button
              type="button"
              onClick={toggleSummaryCollapse}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800/90 hover:bg-slate-750 border border-slate-700/80 text-slate-300 hover:text-white text-xs font-semibold transition-all cursor-pointer shadow-sm"
              title={isSummaryCollapsed ? "Expand summary dashboard" : "Collapse summary dashboard"}
            >
              {isSummaryCollapsed ? (
                <>
                  <ChevronDown className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-[11px]">Expand</span>
                </>
              ) : (
                <>
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                  <span className="text-[11px]">Collapse</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Dashboard Metrics & Rarity Bar Chart Grid (Collapsible) */}
        {!isSummaryCollapsed && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-4 items-stretch pt-0.5">
            {/* Metric 1: Total Card Count */}
            <div className="lg:col-span-3 p-4 rounded-xl bg-slate-950/70 border border-slate-800/90 flex flex-col justify-between shadow-inner">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                  Total Card Count
                </span>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-black text-slate-100 font-mono tracking-tight">
                    {totalCardsCount.toLocaleString()}
                  </span>
                  <span className="text-xs text-slate-400 font-medium">cards</span>
                </div>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
                <span>{binderFilteredCollection.length} unique titles</span>
                <span className="flex items-center gap-1 text-violet-400 font-medium">
                  <Sparkles className="w-3 h-3 text-violet-400" />
                  {totalFoilCount} foils ({totalCardsCount > 0 ? ((totalFoilCount / totalCardsCount) * 100).toFixed(0) : 0}%)
                </span>
              </div>
            </div>

            {/* Metric 2: Estimated Collection Value */}
            <div className="lg:col-span-4 p-4 rounded-xl bg-slate-950/70 border border-slate-800/90 flex flex-col justify-between shadow-inner">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                    Estimated Collection Value
                  </span>
                  {totalGainLoss !== 0 && (
                    <span className={`text-[10px] font-bold font-mono px-1.5 py-0.5 rounded ${
                      totalGainLoss >= 0 ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/50' : 'bg-rose-950 text-rose-400 border border-rose-800/50'
                    }`}>
                      {totalGainLoss >= 0 ? '+' : ''}${(Number(totalGainLoss) || 0).toFixed(2)}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-black text-emerald-400 font-mono tracking-tight">
                    ${totalMarketValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold">USD</span>
                </div>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
                <span>Basis: ${(Number(totalAcquiredValue) || 0).toFixed(2)}</span>
                <span className="text-slate-500 font-mono text-[10px]">Market Price</span>
              </div>
            </div>

            {/* Metric 3: Rarity Breakdown Simple Bar Chart */}
            <div className="lg:col-span-5 p-4 rounded-xl bg-slate-950/70 border border-slate-800/90 space-y-3 shadow-inner">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                    Cards by Rarity
                  </span>
                  {selectedRarity !== 'all' && (
                    <button
                      onClick={() => updateRarity('all')}
                      className="text-[10px] text-emerald-400 hover:underline cursor-pointer"
                    >
                      (show all)
                    </button>
                  )}
                </div>
                <span className="text-[10px] text-slate-500 font-mono">
                  {rarityStats.total} cards · click bar to filter
                </span>
              </div>

              {/* Composite Stacked Ratio Bar */}
              <div className="h-2 rounded-full bg-slate-900 overflow-hidden flex w-full border border-slate-800">
                {rarityStats.items.map((item) => (
                  item.percentage > 0 && (
                    <div
                      key={item.key}
                      style={{ width: `${item.percentage}%` }}
                      className={`h-full bg-gradient-to-r ${item.color} transition-all duration-300`}
                      title={`${item.label}: ${item.count} (${item.percentage.toFixed(1)}%)`}
                    />
                  )
                ))}
              </div>

              {/* Simple Bar Chart Rows */}
              <div className="space-y-1.5 pt-0.5">
                {rarityStats.items.map((item) => {
                  const isSelected = selectedRarity === item.key;
                  return (
                    <div
                      key={item.key}
                      onClick={() => updateRarity(isSelected ? 'all' : item.key)}
                      className={`group flex items-center gap-2 px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                        isSelected 
                          ? 'bg-slate-800/90 ring-1 ring-emerald-500/60' 
                          : 'hover:bg-slate-900/80'
                      }`}
                      title={`Click to filter cards by ${item.label}`}
                    >
                      {/* Dot & Label */}
                      <div className="w-24 shrink-0 flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${item.dotColor} shrink-0`} />
                        <span className={`text-[11px] font-medium truncate ${isSelected ? 'text-white font-bold' : 'text-slate-300 group-hover:text-white'}`}>
                          {item.shortLabel}
                        </span>
                      </div>

                      {/* Simple Bar */}
                      <div className="flex-1 h-2.5 rounded bg-slate-900 border border-slate-800 overflow-hidden relative">
                        <div
                          style={{ width: `${item.percentage.toFixed(1)}%` }}
                          className={`h-full bg-gradient-to-r ${item.color} rounded transition-all duration-500`}
                        />
                      </div>

                      {/* Numeric Count & Percentage */}
                      <div className="w-20 text-right shrink-0 font-mono text-[11px]">
                        <span className={`font-bold ${isSelected ? 'text-emerald-400' : 'text-slate-200'}`}>
                          {item.count}
                        </span>
                        <span className="text-slate-500 text-[10px] ml-1">
                          ({item.percentage.toFixed(0)}%)
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {refreshToast && (
        <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-xs text-center font-semibold">
          {refreshToast}
        </div>
      )}

      {/* Category Navigation Bar */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pb-1 text-xs max-w-full">
        {/* Category Grid Navigation Option */}
        <button
          type="button"
          onClick={() => setViewMode('category-grid')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold whitespace-nowrap transition-all cursor-pointer ${
            viewMode === 'category-grid'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
          }`}
          title="Show each category available in a grid layout"
        >
          <Columns3 className="w-3.5 h-3.5" />
          <span>Category Grid</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
            viewMode === 'category-grid' ? 'bg-slate-950/30 text-white' : 'bg-slate-800 text-emerald-400'
          }`}>
            {categoryConfigs.filter((c) => c.cards.length > 0).length}
          </span>
        </button>

        <span className="text-slate-700 hidden sm:inline select-none">|</span>

        {/* All Cards Tab */}
        <button
          type="button"
          onClick={() => {
            updateCategoryTab('all');
            if (viewMode === 'category-grid') setViewMode('grid');
          }}
          className={`px-3 py-1.5 rounded-xl font-bold whitespace-nowrap transition-all cursor-pointer ${
            viewMode !== 'category-grid' && selectedCategoryTab === 'all'
              ? 'bg-slate-800 text-emerald-400 border border-emerald-500/30'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          All Cards ({filteredCards.length})
        </button>

        {categoryConfigs.map((cat) => {
          const count = cat.cards.length;
          if (count === 0 && selectedCategoryTab !== cat.name) return null;
          const isSelected = viewMode !== 'category-grid' && selectedCategoryTab === cat.name;

          return (
            <button
              key={cat.name}
              type="button"
              onClick={() => {
                updateCategoryTab(cat.name);
                if (viewMode === 'category-grid') setViewMode('grid');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold whitespace-nowrap transition-all cursor-pointer ${
                isSelected
                  ? 'bg-slate-800 text-emerald-400 border border-emerald-500/30'
                  : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {cat.icon}
              <span>{cat.name}</span>
              <span className="text-[10px] opacity-75 font-mono">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Search and Filters Bar (Sticky on desktop for fast filtering in large binders) */}
      <div className={`md:sticky md:top-16 ${(isExcludeSetsOpen || isExcludeTypesOpen) ? 'z-40' : 'z-20'} bg-slate-900/95 backdrop-blur-md border border-slate-800 p-3.5 sm:p-4 rounded-2xl shadow-xl space-y-3 max-w-full overflow-visible`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Search box */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (searchQuery) {
                    setSearchQuery('');
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
              placeholder="Search your collection binder by card name, set, or notes..."
              className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-8 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-fuchsia-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 transition-colors cursor-pointer"
                aria-label="Clear binder search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto shrink-0">
            <button
              onClick={onOpenSearch}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors shadow-lg shadow-emerald-900/20 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add Cards</span>
            </button>
            {onOpenScanner && (
              <button
                type="button"
                onClick={onOpenScanner}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-colors shadow-lg shadow-violet-900/20 shrink-0 cursor-pointer"
                title="Scan cards with camera to add to this binder"
              >
                <Camera className="w-4 h-4" />
                <span>Scan Cards</span>
              </button>
            )}
          </div>
        </div>

        {/* Filters Row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 text-xs border-t border-slate-800/80 pt-3">
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            {/* Rarity */}
            <select
              value={selectedRarity}
              onChange={(e) => updateRarity(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2 sm:px-2.5 py-1.5 text-slate-300 focus:outline-none shrink-0"
            >
              <option value="all">All Rarities</option>
              <option value="mythic">Mythic</option>
              <option value="rare">Rare</option>
              <option value="uncommon">Uncommon</option>
              <option value="common">Common</option>
            </select>

            

            {/* Foil Toggle */}
            <label className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={onlyFoil}
                onChange={(e) => updateOnlyFoil(e.target.checked)}
                className="rounded border-slate-700 bg-slate-800 text-violet-400 focus:ring-0"
              />
              <span className="flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-violet-400" /> Foils Only
              </span>
            </label>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap w-full sm:w-auto justify-between sm:justify-end">
            {/* Set Filter */}
            <select
              value={selectedSet}
              onChange={(e) => updateSet(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2 sm:px-2.5 py-1.5 text-slate-300 focus:outline-none max-w-[105px] sm:max-w-[120px] truncate shrink-0"
              aria-label="Include set"
              title="Show only cards from a specific set"
            >
              <option value="all">All Sets</option>
              {availableSets.map(set => (
                <option key={set} value={set}>{set}</option>
              ))}
            </select>

            {/* Exclude Sets Dropdown Popover */}
            <div className="relative shrink-0" ref={excludeSetsPopoverRef}>
              <button
                type="button"
                onClick={() => {
                  setIsExcludeTypesOpen(false);
                  setIsExcludeSetsOpen((prev) => !prev);
                }}
                className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                  excludedSets.length > 0
                    ? 'bg-rose-950/60 border-rose-500/50 text-rose-200 hover:bg-rose-950/80 font-semibold'
                    : isExcludeSetsOpen
                      ? 'bg-slate-800 border-slate-700 text-slate-100'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-slate-100'
                }`}
                aria-expanded={isExcludeSetsOpen}
                aria-label="Exclude sets from binder view"
                title={
                  excludedSetEntries.length > 0
                    ? `Excluding: ${excludedSetEntries.map((e) => e.name).join(', ')}`
                    : 'Filter out specific sets (e.g. Unstable, Conspiracy)'
                }
              >
                <EyeOff className={`w-3.5 h-3.5 ${excludedSets.length > 0 ? 'text-rose-400' : 'text-slate-400'}`} />
                <span>
                  {excludedSets.length > 0
                    ? `Hide ${excludedSets.length} ${excludedSets.length === 1 ? 'Set' : 'Sets'}`
                    : 'Exclude Sets'}
                </span>
                <ChevronDown className={`w-3 h-3 transition-transform ${isExcludeSetsOpen ? 'rotate-180' : ''}`} />
              </button>

              {isExcludeSetsOpen && (
                <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 w-[min(20rem,calc(100vw-2rem))] sm:w-80 bg-slate-900 border border-slate-700/90 rounded-xl shadow-2xl z-50 overflow-hidden">
                  <div className="px-3 py-2.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <EyeOff className="w-3.5 h-3.5 text-rose-400" />
                      <span>Filter Out Sets</span>
                    </span>
                    {excludedSets.length > 0 && (
                      <button
                        type="button"
                        onClick={() => updateExcludedSets([])}
                        className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        Show all sets
                      </button>
                    )}
                  </div>

                  {(() => {
                    const q = excludeSetSearch.trim().toLowerCase();
                    const filteredEntries = availableSetEntries.filter((entry) => {
                      if (!q) return true;
                      return (
                        entry.name.toLowerCase().includes(q) ||
                        entry.code.toLowerCase().includes(q)
                      );
                    });
                    const orderedEntries = [...filteredEntries].sort((a, b) => {
                      const aEx = excludedSetSet.has(a.key) || excludedSetSet.has(a.name.toLowerCase());
                      const bEx = excludedSetSet.has(b.key) || excludedSetSet.has(b.name.toLowerCase());
                      if (aEx !== bEx) return aEx ? -1 : 1;
                      return (a.name || '').localeCompare(b.name || '');
                    });
                    const unexcludedMatches = orderedEntries.filter(
                      (e) => !excludedSetSet.has(e.key) && !excludedSetSet.has(e.name.toLowerCase())
                    );

                    const excludeMatchingSets = () => {
                      if (unexcludedMatches.length === 0) return;
                      updateExcludedSets(
                        Array.from(new Set([...excludedSets, ...unexcludedMatches.map((e) => e.key)]))
                      );
                    };

                    return (
                      <>
                        <div className="p-2.5 border-b border-slate-800/80 space-y-2">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              ref={excludeSetInputRef}
                              type="text"
                              value={excludeSetSearch}
                              onChange={(e) => setExcludeSetSearch(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && q && orderedEntries.length > 0) {
                                  e.preventDefault();
                                  if (orderedEntries.length === 1) {
                                    toggleExcludedSet(orderedEntries[0]);
                                  } else if (unexcludedMatches.length > 0) {
                                    excludeMatchingSets();
                                  }
                                }
                              }}
                              placeholder="Search sets (e.g. Unstable, Conspiracy)..."
                              className="w-full bg-slate-950 border border-slate-800 focus:border-rose-500/70 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none"
                            />
                            {excludeSetSearch && (
                              <button
                                type="button"
                                onClick={() => setExcludeSetSearch('')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
                                aria-label="Clear set filter search"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>

                          {q && unexcludedMatches.length > 0 && (
                            <button
                              type="button"
                              onClick={excludeMatchingSets}
                              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-rose-950/40 hover:bg-rose-950/70 text-[11px] font-semibold text-rose-200 transition-colors cursor-pointer"
                            >
                              <span className="truncate">
                                Hide {unexcludedMatches.length === 1 ? `"${unexcludedMatches[0].name}"` : `all ${unexcludedMatches.length} matching sets`}
                              </span>
                              <span className="text-[10px] font-mono text-rose-300/80 shrink-0">Enter</span>
                            </button>
                          )}

                          {unstableAndConspiracyKeys.length > 0 && (
                            <button
                              type="button"
                              onClick={toggleUnstableAndConspiracy}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                                allUnstableAndConspiracyExcluded
                                  ? 'bg-rose-950/60 border-rose-500/50 text-rose-200 hover:bg-rose-950/80'
                                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                              }`}
                            >
                              <span className="truncate">
                                {allUnstableAndConspiracyExcluded
                                  ? 'Unstable & Conspiracy Hidden'
                                  : 'Hide Unstable & Conspiracy'}
                              </span>
                              <span className="font-mono text-[10px] text-slate-400 shrink-0">
                                {allUnstableAndConspiracyExcluded ? 'Click to show' : `${unstableAndConspiracyKeys.length} ${unstableAndConspiracyKeys.length === 1 ? 'set' : 'sets'}`}
                              </span>
                            </button>
                          )}
                        </div>

                        <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/50">
                          {orderedEntries.length === 0 ? (
                            <div className="py-6 px-3 text-center text-xs text-slate-500">
                              No sets in this binder match &ldquo;{excludeSetSearch.trim()}&rdquo;.
                            </div>
                          ) : (
                            orderedEntries.map((entry) => {
                        const isExcluded =
                          excludedSetSet.has(entry.key) ||
                          excludedSetSet.has(entry.name.toLowerCase());
                        return (
                          <label
                            key={entry.key}
                            className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                              isExcluded ? 'bg-rose-950/25 hover:bg-rose-950/40' : 'hover:bg-slate-800/60'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isExcluded}
                              onChange={() => toggleExcludedSet(entry)}
                              className="rounded border-slate-700 bg-slate-950 text-rose-500 focus:ring-0 shrink-0"
                            />
                            <SetIcon
                              setCode={entry.code}
                              setName={entry.name}
                              className="w-4 h-4 shrink-0"
                            />
                            <div className="min-w-0 flex-1 flex items-center gap-1.5">
                              <span
                                className={`text-xs truncate ${
                                  isExcluded ? 'text-rose-200 line-through decoration-rose-400/70' : 'text-slate-200'
                                }`}
                                title={entry.name}
                              >
                                {entry.name}
                              </span>
                              {entry.code && (
                                <span className="text-[10px] font-mono uppercase text-slate-500 shrink-0">
                                  {entry.code}
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] font-mono text-slate-500 tabular-nums shrink-0">
                              {entry.count}
                            </span>
                            </label>
                          );
                          })
                        )}
                        </div>
                      </>
                    );
                  })()}

                  <div className="px-3 py-2 bg-slate-950/90 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      {excludedSetEntries.length > 0
                        ? `Hiding ${excludedHiddenCardCount} ${excludedHiddenCardCount === 1 ? 'card' : 'cards'}`
                        : 'Select sets to hide'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsExcludeSetsOpen(false)}
                      className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Exclude Card Types Dropdown Popover */}
            <div className="relative shrink-0" ref={excludeTypesPopoverRef}>
              <button
                type="button"
                onClick={() => {
                  setIsExcludeSetsOpen(false);
                  setIsExcludeTypesOpen((prev) => !prev);
                }}
                className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                  excludedTypes.length > 0
                    ? 'bg-rose-950/60 border-rose-500/50 text-rose-200 hover:bg-rose-950/80 font-semibold'
                    : isExcludeTypesOpen
                      ? 'bg-slate-800 border-slate-700 text-slate-100'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-slate-100'
                }`}
                aria-expanded={isExcludeTypesOpen}
                aria-label="Exclude card types from binder view"
                title={
                  excludedTypeEntries.length > 0
                    ? `Excluding types: ${excludedTypeEntries.map((e) => e.label).join(', ')}`
                    : 'Filter out specific card types (e.g. Conspiracy, Plane, Scheme, Vanguard)'
                }
              >
                <EyeOff className={`w-3.5 h-3.5 ${excludedTypes.length > 0 ? 'text-rose-400' : 'text-slate-400'}`} />
                <span>
                  {excludedTypes.length > 0
                    ? `Hide ${excludedTypes.length} ${excludedTypes.length === 1 ? 'Type' : 'Types'}`
                    : 'Exclude Types'}
                </span>
                <ChevronDown className={`w-3 h-3 transition-transform ${isExcludeTypesOpen ? 'rotate-180' : ''}`} />
              </button>

              {isExcludeTypesOpen && (
                <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 w-[min(20rem,calc(100vw-2rem))] sm:w-80 bg-slate-900 border border-slate-700/90 rounded-xl shadow-2xl z-50 overflow-hidden">
                  <div className="px-3 py-2.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                      <EyeOff className="w-3.5 h-3.5 text-rose-400" />
                      <span>Filter Out Card Types</span>
                    </span>
                    {excludedTypes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => updateExcludedTypes([])}
                        className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        Show all types
                      </button>
                    )}
                  </div>

                  {(() => {
                    const q = excludeTypeSearch.trim().toLowerCase();
                    const filteredTypeEntries = availableTypeEntries.filter((entry) => {
                      if (!q) return true;
                      return (
                        entry.label.toLowerCase().includes(q) ||
                        entry.key.includes(q)
                      );
                    });
                    const orderedTypeEntries = [...filteredTypeEntries].sort((a, b) => {
                      const aEx = excludedTypeSet.has(a.key);
                      const bEx = excludedTypeSet.has(b.key);
                      if (aEx !== bEx) return aEx ? -1 : 1;
                      return a.order - b.order || a.label.localeCompare(b.label);
                    });
                    const unexcludedTypeMatches = orderedTypeEntries.filter(
                      (e) => !excludedTypeSet.has(e.key)
                    );

                    const excludeMatchingTypes = () => {
                      if (unexcludedTypeMatches.length === 0) return;
                      updateExcludedTypes([...excludedTypes, ...unexcludedTypeMatches.map((e) => e.key)]);
                    };

                    return (
                      <>
                        <div className="p-2.5 border-b border-slate-800/80 space-y-2">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              ref={excludeTypeInputRef}
                              type="text"
                              value={excludeTypeSearch}
                              onChange={(e) => setExcludeTypeSearch(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && q && orderedTypeEntries.length > 0) {
                                  e.preventDefault();
                                  if (orderedTypeEntries.length === 1) {
                                    toggleExcludedType(orderedTypeEntries[0].key);
                                  } else if (unexcludedTypeMatches.length > 0) {
                                    excludeMatchingTypes();
                                  }
                                }
                              }}
                              placeholder="Search types (e.g. Conspiracy, Plane, Scheme)..."
                              className="w-full bg-slate-950 border border-slate-800 focus:border-rose-500/70 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none"
                            />
                            {excludeTypeSearch && (
                              <button
                                type="button"
                                onClick={() => setExcludeTypeSearch('')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
                                aria-label="Clear type filter search"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>

                          {q && unexcludedTypeMatches.length > 0 && (
                            <button
                              type="button"
                              onClick={excludeMatchingTypes}
                              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-rose-500/40 bg-rose-950/40 hover:bg-rose-950/70 text-[11px] font-semibold text-rose-200 transition-colors cursor-pointer"
                            >
                              <span className="truncate">
                                Hide {unexcludedTypeMatches.length === 1 ? `"${unexcludedTypeMatches[0].label}"` : `all ${unexcludedTypeMatches.length} matching types`}
                              </span>
                              <span className="text-[10px] font-mono text-rose-300/80 shrink-0">Enter</span>
                            </button>
                          )}

                          {supplementalTypeKeys.length > 0 && (
                            <button
                              type="button"
                              onClick={toggleSupplementalTypes}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                                allSupplementalTypesExcluded
                                  ? 'bg-rose-950/60 border-rose-500/50 text-rose-200 hover:bg-rose-950/80'
                                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                              }`}
                            >
                              <span className="truncate">
                                {allSupplementalTypesExcluded
                                  ? 'Non-Deck Types Hidden'
                                  : 'Hide Conspiracy, Plane, Scheme…'}
                              </span>
                              <span className="font-mono text-[10px] text-slate-400 shrink-0">
                                {allSupplementalTypesExcluded ? 'Click to show' : `${supplementalTypeKeys.length} ${supplementalTypeKeys.length === 1 ? 'type' : 'types'}`}
                              </span>
                            </button>
                          )}
                        </div>

                        <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/50">
                          {orderedTypeEntries.length === 0 ? (
                            <div className="py-6 px-3 text-center text-xs text-slate-500">
                              {availableTypeEntries.length === 0
                                ? 'No card types detected in this binder yet.'
                                : <>No card types in this binder match &ldquo;{excludeTypeSearch.trim()}&rdquo;.</>}
                            </div>
                          ) : (
                            orderedTypeEntries.map((entry) => {
                              const isExcluded = excludedTypeSet.has(entry.key);
                              return (
                                <label
                                  key={entry.key}
                                  className={`flex items-center gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                                    isExcluded ? 'bg-rose-950/25 hover:bg-rose-950/40' : 'hover:bg-slate-800/60'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isExcluded}
                                    onChange={() => toggleExcludedType(entry.key)}
                                    className="rounded border-slate-700 bg-slate-950 text-rose-500 focus:ring-0 shrink-0"
                                  />
                                  <span
                                    className={`text-xs flex-1 truncate ${
                                      isExcluded ? 'text-rose-200 line-through decoration-rose-400/70' : 'text-slate-200'
                                    }`}
                                  >
                                    {entry.label}
                                  </span>
                                  {entry.isSupplemental && (
                                    <span className="text-[9px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 shrink-0">
                                      Extra
                                    </span>
                                  )}
                                  <span className="text-[10px] font-mono text-slate-500 tabular-nums shrink-0">
                                    {entry.count}
                                  </span>
                                </label>
                              );
                            })
                          )}
                        </div>
                      </>
                    );
                  })()}

                  <div className="px-3 py-2 bg-slate-950/90 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      {excludedTypeEntries.length > 0
                        ? `Hiding ${excludedTypeEntries.length} ${excludedTypeEntries.length === 1 ? 'type' : 'types'}`
                        : 'Select types to hide'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsExcludeTypesOpen(false)}
                      className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>
            {/* Color Filter */}
            <select
              value={selectedColor}
              onChange={(e) => updateColor(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2 sm:px-2.5 py-1.5 text-slate-300 focus:outline-none shrink-0"
              aria-label="Filter by exact color"
              title="Filter by exact color or Lands (e.g., White shows mono-White non-land cards only)"
            >
              <option value="all">All Colors</option>
              <option value="W">White</option>
              <option value="U">Blue</option>
              <option value="B">Black</option>
              <option value="R">Red</option>
              <option value="G">Green</option>
              <option value="multicolor">Multicolor</option>
              <option value="colorless">Colorless</option>
              <option value="land">Lands</option>
            </select>

            {/* Deck Filter */}
            <select
              value={selectedDeck}
              onChange={(e) => updateDeckFilter(e.target.value)}
              className="bg-slate-950 border border-slate-800 rounded-lg px-2 sm:px-2.5 py-1.5 text-slate-300 focus:outline-none max-w-[140px] sm:max-w-[175px] truncate shrink-0"
              aria-label="Filter by deck"
              title="Show only binder cards included in the selected deck"
            >
              <option value="all">All Decks</option>
              <option value="in-any-deck">In Active Decks</option>
              <option value="not-in-decks">Not in Active Decks</option>
              {sortedDecksForFilter.length > 0 && (
                <optgroup label="Specific Deck">
                  {sortedDecksForFilter.map((deck) => (
                    <option key={deck.id} value={deck.id}>
                      {deck.name || 'Untitled Deck'}{deck.isArchived ? ' (Archived)' : ''}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>

            {/* Sort */}
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0 max-w-full">
              <select
                value={sortBy}
                onChange={(e) => updateSortBy(e.target.value as any)}
                className="bg-slate-950 border border-slate-800 rounded-lg px-2 sm:px-2.5 py-1.5 text-emerald-400 font-semibold focus:outline-none max-w-[135px] xs:max-w-[165px] sm:max-w-[200px] md:max-w-none truncate min-w-0"
              >
                <option value="name">Name (A-Z)</option>
                <option value="name-desc">Name (Z-A)</option>
                <option value="price-desc">Market Price (High to Low)</option>
                <option value="price-asc">Market Price (Low to High)</option>
                <option value="value">Total Value (Qty × Price)</option>
                <option value="cmc">Mana Value</option>
                <option value="color">Color</option>
                <option value="profit">Highest Profit / Gain</option>
                <option value="recent">Recently Added</option>
              </select>
            </div>

            {/* View Mode Toggle */}
            <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg p-0.5 shrink-0 ml-auto sm:ml-0">
              <button
                type="button"
                onClick={() => setViewMode('category-grid')}
                className={`p-1.5 rounded inline-flex items-center gap-1 cursor-pointer text-xs ${
                  viewMode === 'category-grid' ? 'bg-slate-800 text-emerald-400 font-bold' : 'text-slate-500 hover:text-slate-300'
                }`}
                title="Category Grid Layout — Show each category in a grid layout"
              >
                <Columns3 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">Categories</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`p-1.5 rounded inline-flex items-center gap-1 cursor-pointer text-xs ${
                  viewMode === 'grid' ? 'bg-slate-800 text-emerald-400 font-bold' : 'text-slate-500 hover:text-slate-300'
                }`}
                title="Card Grid View"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">Grid</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`p-1.5 rounded inline-flex items-center gap-1 cursor-pointer text-xs ${
                  viewMode === 'table' || viewMode === 'list' ? 'bg-slate-800 text-emerald-400 font-bold' : 'text-slate-500 hover:text-slate-300'
                }`}
                title="Compact List View with Hover Popups"
              >
                <List className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">List</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('checklist')}
                className={`p-1.5 rounded inline-flex items-center gap-1 cursor-pointer text-xs ${
                  viewMode === 'checklist' ? 'bg-slate-800 text-emerald-400 font-bold' : 'text-slate-500 hover:text-slate-300'
                }`}
                title="Binder Checklist / Audit Mode — Verify physical cards and cross-reference deck usage"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">Checklist</span>
              </button>
            </div>
          </div>
        </div>

        {/* Active Excluded Sets & Types Bars */}
        {(excludedSetEntries.length > 0 || excludedTypeEntries.length > 0) && (
          <div className="space-y-1.5 pt-2 border-t border-slate-800/60 text-[11px]">
            {excludedSetEntries.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-slate-400 flex items-center gap-1 mr-0.5">
                  <EyeOff className="w-3 h-3 text-rose-400" />
                  <span>Hiding sets:</span>
                </span>
                {excludedSetEntries.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => toggleExcludedSet(entry)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/40 text-rose-200 transition-colors cursor-pointer"
                    title={`Click to show ${entry.name} cards again`}
                  >
                    <SetIcon setCode={entry.code} setName={entry.name} className="w-3 h-3 shrink-0" />
                    <span className="truncate max-w-[150px]">{entry.name}</span>
                    <X className="w-3 h-3 text-rose-400 shrink-0" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => updateExcludedSets([])}
                  className="text-slate-400 hover:text-emerald-300 underline ml-1 cursor-pointer"
                >
                  Show all
                </button>
              </div>
            )}

            {excludedTypeEntries.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-slate-400 flex items-center gap-1 mr-0.5">
                  <EyeOff className="w-3 h-3 text-rose-400" />
                  <span>Hiding types:</span>
                </span>
                {excludedTypeEntries.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => toggleExcludedType(entry.key)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/40 text-rose-200 transition-colors cursor-pointer"
                    title={`Click to show ${entry.label} cards again`}
                  >
                    <span className="truncate max-w-[150px]">{entry.label}</span>
                    <X className="w-3 h-3 text-rose-400 shrink-0" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => updateExcludedTypes([])}
                  className="text-slate-400 hover:text-emerald-300 underline ml-1 cursor-pointer"
                >
                  Show all
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Cards Display */}
      {viewMode === 'checklist' ? (
        <Suspense
          fallback={
            <div className="py-12 text-center text-xs text-slate-400">Loading binder checklist…</div>
          }
        >
          <BinderChecklist
            cards={collection}
            binders={binders}
            selectedBinderId={selectedBinderFilter}
            onSelectBinderId={(bId) => {
              setSelectedBinderFilter(bId);
              if (onSelectBinder && bId !== 'all') {
                const bObj = binders.find((b) => b.id === bId);
                if (bObj) onSelectBinder(bObj);
              }
            }}
            onUpdateCollectionCard={onUpdateCollectionCard}
            onAddCardToDeck={onAddCardToDeck}
            onSelectCard={(c) => onSelectCard(cardToScryfallCard(c))}
            activeDeck={activeDeck}
          />
        </Suspense>
      ) : filteredCards.length > 0 ? (
        viewMode === 'category-grid' ? (
          /* Category Grid View - Show each category available in a grid layout */
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-400 px-1">
              <span className="flex items-center gap-1.5 font-medium">
                <Columns3 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Category Grid Layout — showing each available card category in a grid</span>
              </span>
              <span className="font-mono text-slate-400">
                {categoryConfigs.filter((c) => c.cards.length > 0).length} categories with cards
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-start">
              {categoryConfigs
                .filter((cat) => cat.cards.length > 0)
                .map((cat) => {
                  const categoryQty = cat.totalQty;
                  const categoryValue = cat.totalValue;
                  const categoryFoils = cat.totalFoils;
                  const catLimit = categoryLimits[cat.name] || 25;
                  const catVisibleCards = cat.cards.slice(0, catLimit);

                  return (
                    <div
                      key={cat.name}
                      className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl flex flex-col"
                    >
                      {/* Category Header */}
                      <div className="p-3.5 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {cat.icon}
                          <h4 className="text-xs font-bold text-slate-200 break-words leading-tight">{cat.name}</h4>
                          <span className="px-2 py-0.5 rounded-full bg-slate-800 text-[10px] font-mono text-emerald-400 font-bold shrink-0">
                            {categoryQty}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-mono text-emerald-400 font-bold">
                            ${(Number(categoryValue) || 0).toFixed(2)}
                          </span>
                          {categoryFoils > 0 && (
                            <span className="text-[10px] font-mono text-violet-400 flex items-center gap-0.5">
                              <Sparkles className="w-2.5 h-2.5" />
                              {categoryFoils}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={onOpenSearch}
                            className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
                            title={`Add cards to ${cat.name}`}
                          >
                            <Plus className="w-3 h-3 text-emerald-400" />
                          </button>
                        </div>
                      </div>

                      {/* Cards in Category */}
                      <div className="divide-y divide-slate-800/60 max-h-[480px] overflow-y-auto">
                        {catVisibleCards.map((card) => {
                          const priceInfo = getCardMarketPrice(card);
                          const unitPrice = priceInfo.price;
                          const lineTotal = unitPrice * card.quantity;

                          return (
                            <div
                              key={card.id}
                              data-binder-card-id={card.id}
                              className={`group px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                                highlightedIdSet.has(card.id)
                                  ? 'bg-emerald-950/60 ring-2 ring-inset ring-emerald-400/90'
                                  : 'hover:bg-slate-800/50'
                              }`}
                            >
                              {/* Left: Thumbnail & Name */}
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <div
                                  onClick={() => {
                                    onImageClearPreview();
                                    onSelectCard(cardToScryfallCard(card));
                                  }}
                                  onMouseEnter={(e) =>
                                    onImageMouseEnter(e, {
                                      imageUrl: getCardLargeImageUrl(card),
                                      fallbackUrl: card.imageUrl,
                                      name: card.name,
                                      scryfallId: card.scryfallId,
                                    })
                                  }
                                  onMouseMove={onImageMouseMove}
                                  onMouseLeave={onImageMouseLeave}
                                  className="w-8 h-11 bg-slate-950 rounded overflow-hidden shrink-0 cursor-pointer border border-slate-800 hover:border-emerald-500 transition-colors relative"
                                >
                                  <img
                                    src={getCardDisplayImageUrl(card)}
                                    alt={card.name}
                                    loading="lazy"
                                    className="w-full h-full object-cover"
                                    referrerPolicy="no-referrer"
                                    onError={(e) => {
                                      if (card) {
                                        handleCardImageError(e, card);
                                      }
                                    }}
                                  />
                                  {card.isFoil && (
                                    <div className="absolute inset-0 bg-fuchsia-400/10 pointer-events-none" />
                                  )}
                                </div>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start gap-1.5 flex-wrap">
                                    {(() => {
                                      const names = getCardNames(card);
                                      return (
                                        <div className="min-w-0 max-w-[150px] sm:max-w-[200px]">
                                          <span
                                            onClick={() => onSelectCard(cardToScryfallCard(card))}
                                            className="text-xs font-semibold text-slate-200 hover:text-emerald-400 cursor-pointer break-words leading-tight block"
                                            title={names.hasAlternateName ? (names.isFlavorVariant ? `${names.actualName} (aka ${names.unofficialName})` : `${names.actualName} (Oracle: ${names.oracleName})`) : names.actualName}
                                          >
                                            {names.actualName}
                                          </span>
                                          {names.hasAlternateName && names.subtitle && (
                                            <span
                                              className="text-[10px] text-slate-400 italic truncate block"
                                              title={names.isFlavorVariant ? `Flavor title: ${names.unofficialName}` : `Official Oracle name: ${names.oracleName}`}
                                            >
                                              {names.subtitle}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })()}
                                    {(() => {
                                      const canFoil = cardCanBeFoil(card as any);
                                      const canNonfoil = cardCanBeNonfoil(card as any);
                                      const isLocked = (!canFoil && !card.isFoil) || (!canNonfoil && card.isFoil);
                                      const btnTitle = !canFoil
                                        ? "This version is not available in foil"
                                        : !canNonfoil
                                          ? "This version is only available in foil/etched"
                                          : card.isFoil
                                            ? "Click to change to Non-foil"
                                            : "Click to change to Foil";

                                      return (
                                        <button
                                          type="button"
                                          disabled={isLocked}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (!isLocked) handleFoilClick(card);
                                          }}
                                          title={btnTitle}
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 transition-all border ${
                                            isLocked
                                              ? "opacity-60 cursor-not-allowed " + (card.isFoil ? "bg-fuchsia-950/90 border-amber-600/70 text-fuchsia-300" : "bg-slate-900 border-slate-800 text-slate-500")
                                              : card.isFoil
                                                ? "bg-fuchsia-950/90 hover:bg-fuchsia-900 border-amber-600/70 text-fuchsia-300 hover:text-white shadow-xs cursor-pointer active:scale-95"
                                                : "bg-slate-800/80 hover:bg-slate-750 border-slate-700 hover:border-slate-600 text-slate-400 hover:text-slate-200 cursor-pointer active:scale-95"
                                          }`}
                                        >
                                          {card.isFoil ? (
                                            <>
                                              <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                                              <span>Foil</span>
                                            </>
                                          ) : (
                                            <>
                                              <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                                              <span>Non-foil</span>
                                            </>
                                          )}
                                        </button>
                                      );
                                    })()}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                                    {(() => {
                                      const setCode = (card.set || (card as any).set_code || (card as any).setCode || '').toUpperCase();
                                      const setName = card.setName || card.set_name || SetIconService.getSetName(setCode) || '';
                                      const collNum = card.collectorNumber || card.collector_number || (card as any).CollectorNumber || '';
                                      const versionText = setCode ? (collNum ? `${setCode} #${collNum}` : setCode) : (collNum ? `#${collNum}` : '');
                                      return versionText ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onSelectCard(cardToScryfallCard(card));
                                            }}
                                            className="inline-flex items-center gap-1 uppercase font-mono italic text-[10px] text-slate-400 hover:text-violet-300 hover:underline cursor-pointer transition-colors"
                                            title={setName ? `${setName} (${versionText}) — click to view printings` : 'Click to change edition or view all printings'}
                                          >
                                            <SetIcon
                                              setCode={setCode}
                                              setName={setName}
                                              rarity={card.rarity}
                                              className="w-3.5 h-3.5"
                                            />
                                            <span>{versionText}</span>
                                          </button>
                                          <span>·</span>
                                        </>
                                      ) : null;
                                    })()}
                                    <span className="text-emerald-400 font-mono font-medium">${(Number(lineTotal) || 0).toFixed(2)}</span>
                                    {priceInfo.isMedian && (
                                      <span className="text-[9px] text-amber-300 font-mono">(med)</span>
                                    )}
                                    {card.quantity > 1 && (
                                      <span className="text-slate-400">(${(Number(unitPrice) || 0).toFixed(2)} ea)</span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Right: Quantity controls & Actions */}
                              <div className="flex items-center gap-1.5 shrink-0">
                                <div className="flex items-center bg-slate-950 border border-slate-800 rounded-md overflow-hidden text-xs">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (card.quantity > 1) {
                                        onUpdateCollectionCard({ ...card, quantity: card.quantity - 1 });
                                      } else {
                                        onDeleteCollectionCard(card.id);
                                      }
                                    }}
                                    className="px-1.5 py-0.5 hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
                                    title="Decrease quantity"
                                  >
                                    <Minus className="w-2.5 h-2.5" />
                                  </button>
                                  <span className="w-6 text-center font-bold text-slate-200 text-[11px] font-mono">
                                    {card.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onUpdateCollectionCard({ ...card, quantity: card.quantity + 1 })}
                                    className="px-1.5 py-0.5 hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
                                    title="Increase quantity"
                                  >
                                    <Plus className="w-2.5 h-2.5" />
                                  </button>
                                </div>

                                {activeDeck && (
                                  <button
                                    type="button"
                                    onClick={() => onAddCardToDeck(card)}
                                    className="p-1 rounded-md bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-md shadow-indigo-500/25 border-0 text-slate-300 transition-colors cursor-pointer"
                                    title={`Add 1 to active deck: ${activeDeck.name}`}
                                  >
                                    <Layers className="w-3 h-3" />
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => onDeleteCollectionCard(card.id)}
                                  className="p-1 rounded-md text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
                                  title="Remove card"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                        {cat.cards.length > catLimit && (
                          <div className="p-2.5 text-center bg-slate-950/70 border-t border-slate-800/80">
                            <button
                              type="button"
                              onClick={() => setCategoryLimits((prev) => ({ ...prev, [cat.name]: (prev[cat.name] || 25) + 40 }))}
                              className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer py-1 px-2.5 rounded-lg hover:bg-slate-800 transition-colors"
                            >
                              Show more in {cat.name} (+40 of {cat.cards.length - catLimit} remaining)
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        ) : displayedCards.length > 0 ? (
          viewMode === 'grid' ? (
            /* Grid View */
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-5 gap-4 sm:gap-5">
                {visibleCards.map((card) => (
                  <BinderCardTile
                    key={card.id}
                    card={card}
                    activeDeckName={activeDeck?.name || null}
                    isHighlighted={highlightedIdSet.has(card.id)}
                    wasChordTriggeredRecently={wasChordTriggeredRecently}
                    getCardChordProps={getCardChordProps}
                    onImageClearPreview={onImageClearPreview}
                    onSelectCard={onSelectCard}
                    onUpdateCollectionCard={onUpdateCollectionCard}
                    onDeleteCollectionCard={onDeleteCollectionCard}
                    onAddCardToDeck={onAddCardToDeck}
                    onFoilClick={handleFoilClick}
                  />
                ))}
              </div>

              {visibleCards.length < displayedCards.length && (
                <div
                  ref={sentinelRef}
                  className="py-6 flex flex-col sm:flex-row items-center justify-center gap-3 text-xs text-slate-400 border-t border-slate-800/80 mt-4"
                >
                  <span className="font-mono text-slate-500">
                    Showing {visibleCards.length} of {displayedCards.length} cards
                  </span>
                  <button
                    type="button"
                    onClick={() => setDisplayLimit((prev) => Math.min(displayedCards.length, prev + 80))}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700/80 hover:border-emerald-500/50 font-semibold transition-all cursor-pointer shadow-sm"
                  >
                    Load More Cards (+80)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayLimit(displayedCards.length)}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-850 text-slate-400 hover:text-slate-200 border border-slate-800 text-[11px] transition-colors cursor-pointer"
                  >
                    Show All ({displayedCards.length})
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Compact List View - No images for maximum density, with full hover popups */
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
              <div className="py-2.5 px-4 bg-slate-950/80 border-b border-slate-800/80 flex items-center justify-between text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
                  <List className="w-4 h-4 text-emerald-400" />
                  <span>List View — Hover over any card row to pop up its artwork.</span>
                </span>
                <span className="font-mono text-emerald-400 font-bold text-sm">{displayedCards.length} cards</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-950 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wide text-xs">
                    <tr>
                      <th className="py-3 pl-4 pr-2 w-28">Qty</th>
                      <th 
                        className="py-3 px-3 cursor-pointer select-none hover:text-slate-200 transition-colors"
                        onClick={() => updateSortBy(sortBy === 'name' ? 'name-desc' : 'name')}
                        title="Click to sort by Card Name"
                      >
                        <div className="inline-flex items-center gap-1">
                          <span>Card Name</span>
                          {sortBy === 'name' && <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />}
                          {sortBy === 'name-desc' && <ArrowUp className="w-3.5 h-3.5 text-emerald-400" />}
                        </div>
                      </th>
                      <th className="py-3 px-3">Set</th>
                      <th className="py-3 px-3">Decks</th>
                      <th 
                        className="py-3 px-3 text-right cursor-pointer select-none hover:text-emerald-300 transition-colors"
                        onClick={() => updateSortBy(sortBy === 'price-desc' ? 'price-asc' : 'price-desc')}
                        title="Click to sort by Market Price (toggles High to Low / Low to High)"
                      >
                        <div className="inline-flex items-center gap-1 justify-end">
                          <span>Market Price</span>
                          {sortBy === 'price-desc' && <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />}
                          {sortBy === 'price-asc' && <ArrowUp className="w-3.5 h-3.5 text-emerald-400" />}
                        </div>
                      </th>
                      <th 
                        className="py-3 px-3 text-right cursor-pointer select-none hover:text-emerald-300 transition-colors"
                        onClick={() => updateSortBy(sortBy === 'value' ? 'price-desc' : 'value')}
                        title="Click to sort by Total Value"
                      >
                        <div className="inline-flex items-center gap-1 justify-end">
                          <span>Total Value</span>
                          {sortBy === 'value' && <ArrowDown className="w-3.5 h-3.5 text-emerald-400" />}
                        </div>
                      </th>
                      <th className="py-3 px-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {visibleCards.map((card) => {
                      const priceInfo = getCardMarketPrice(card);
                      const unitPrice = priceInfo.price;
                      const lineTotal = unitPrice * card.quantity;
                      const canFoil = cardCanBeFoil(card as any);
                      const canNonfoil = cardCanBeNonfoil(card as any);
                      const isFoilLocked = (!canFoil && !card.isFoil) || (!canNonfoil && card.isFoil);
                      const foilBtnTitle = !canFoil
                        ? 'This version is not available in foil'
                        : !canNonfoil
                          ? 'This version is only available in foil/etched'
                          : card.isFoil
                            ? 'Foil — click to convert to Regular'
                            : 'Click to convert to Foil';
                      const setCode = (card.set || (card as any).set_code || (card as any).setCode || '').toUpperCase();
                      const setDisplayName = card.setName || card.set_name || SetIconService.getSetName(setCode) || '';
                      const collNum = card.collectorNumber || card.collector_number || (card as any).CollectorNumber || '';

                      const deckEntry = listDeckUsageByCardId.get(card.id);
                      const deckUsage = deckEntry?.usage;
                      const hasDeckUsage = Boolean(deckUsage && deckUsage.decks.length > 0);
                      const cardHoverInfo = {
                        imageUrl: getCardLargeImageUrl(card),
                        fallbackUrl: card.imageUrl,
                        name: card.name,
                        scryfallId: card.scryfallId,
                      };

                      return (
                        <tr 
                          key={card.id}
                          data-binder-card-id={card.id}
                          className={`transition-colors group/row cursor-pointer ${
                            highlightedIdSet.has(card.id)
                              ? 'bg-emerald-950/60 ring-2 ring-inset ring-emerald-400/90'
                              : 'hover:bg-slate-800/60'
                          }`}
                          onMouseLeave={() => {
                            onImageMouseLeave();
                            setHoveredDeckList(null);
                          }}
                          onClick={() => {
                            onImageClearPreview();
                            setHoveredDeckList(null);
                            onSelectCard(cardToScryfallCard(card));
                          }}
                        >
                          {/* 1. Qty (First Column) */}
                          <td className="py-2.5 pl-4 pr-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  if (card.quantity > 1) {
                                    onUpdateCollectionCard({ ...card, quantity: card.quantity - 1 });
                                  } else {
                                    onDeleteCollectionCard(card.id);
                                  }
                                }}
                                className="w-6 h-6 rounded flex items-center justify-center text-slate-500 hover:text-slate-100 hover:bg-slate-700/80 opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                                title="Decrease quantity"
                                aria-label={`Decrease quantity of ${card.name}`}
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="min-w-[1.75rem] text-center font-bold text-slate-100 font-mono text-sm tabular-nums">
                                {card.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => onUpdateCollectionCard({ ...card, quantity: card.quantity + 1 })}
                                className="w-6 h-6 rounded flex items-center justify-center text-slate-500 hover:text-emerald-300 hover:bg-slate-700/80 opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                                title="Increase quantity"
                                aria-label={`Increase quantity of ${card.name}`}
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </td>

                          {/* 2. Card Name + Inline Foil Icon */}
                          <td className="py-2.5 px-3">
                            {(() => {
                              const names = getCardNames(card);
                              return (
                                <div className="flex flex-col min-w-0">
                                  <div className="inline-flex items-center gap-1.5 max-w-full">
                                    <span
                                      onMouseEnter={(e) => onImageMouseEnter(e, cardHoverInfo)}
                                      onMouseMove={onImageMouseMove}
                                      onMouseLeave={onImageMouseLeave}
                                      className={`font-bold text-sm transition-colors truncate ${
                                        card.isFoil
                                          ? 'text-fuchsia-200 group-hover/row:text-amber-200'
                                          : 'text-slate-100 group-hover/row:text-emerald-400'
                                      }`}
                                      title={names.hasAlternateName ? (names.isFlavorVariant ? `${names.actualName} (aka ${names.unofficialName})` : `${names.actualName} (Oracle: ${names.oracleName})`) : names.actualName}
                                    >
                                      {names.actualName}
                                    </span>
                                    {card.isFoil ? (
                                      <button
                                        type="button"
                                        disabled={isFoilLocked}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (!isFoilLocked) handleFoilClick(card);
                                        }}
                                        title={foilBtnTitle}
                                        aria-label={`Foil finish for ${names.actualName}`}
                                        className={`inline-flex items-center justify-center p-0.5 rounded bg-fuchsia-950/90 border border-amber-500/60 text-amber-300 shrink-0 transition-all ${
                                          isFoilLocked
                                            ? 'opacity-70 cursor-default'
                                            : 'hover:bg-fuchsia-900 hover:border-amber-400 cursor-pointer active:scale-90'
                                        }`}
                                      >
                                        <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                                      </button>
                                    ) : canFoil ? (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleFoilClick(card);
                                        }}
                                        title={foilBtnTitle}
                                        aria-label={`Convert ${names.actualName} to foil`}
                                        className="inline-flex items-center justify-center p-0.5 rounded text-slate-600 hover:text-amber-300 hover:bg-slate-800 opacity-0 group-hover/row:opacity-100 focus:opacity-100 shrink-0 transition-all cursor-pointer active:scale-90"
                                      >
                                        <Sparkles className="w-3.5 h-3.5" />
                                      </button>
                                    ) : null}
                                    {(() => {
                                      const resolved = getResolvedCollectionCardTypeLine(card);
                                      const frontRaw = typeof resolved === 'string' && resolved
                                        ? resolved.split(/\s*\/\/\s*/)[0].split(/\s*[—–]\s*/)[0].trim()
                                        : '';
                                      const frontT = !frontRaw ? getCardFrontTypeLine(card) : '';
                                      const formatTypeTitle = (t: string) =>
                                        (typeof t === 'string' ? t : '')
                                          .split(/\s*[—–]\s*/)[0]
                                          .trim()
                                          .split(/\s+/)
                                          .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
                                          .join(' ');
                                      const displayType = frontRaw || (frontT ? formatTypeTitle(frontT) : '');
                                      return displayType ? (
                                        <span className="text-xs text-slate-400 hidden md:inline truncate">
                                          · {displayType}
                                        </span>
                                      ) : null;
                                    })()}
                                  </div>
                                  {names.hasAlternateName && names.subtitle && (
                                    <span
                                      onMouseEnter={(e) => onImageMouseEnter(e, cardHoverInfo)}
                                      onMouseMove={onImageMouseMove}
                                      onMouseLeave={onImageMouseLeave}
                                      className="text-xs text-slate-400 italic truncate self-start"
                                      title={names.isFlavorVariant ? `Flavor title: ${names.unofficialName}` : `Official Oracle name: ${names.oracleName}`}
                                    >
                                      {names.subtitle}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          {/* 3. Set with Official Set Icon */}
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <SetIcon
                                setCode={setCode}
                                setName={setDisplayName}
                                rarity={card.rarity}
                                className="w-5 h-5"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm text-slate-200 font-medium truncate max-w-[190px]" title={setDisplayName || setCode}>
                                    {setDisplayName || setCode}
                                  </span>
                                </div>
                                <span className="font-mono uppercase text-slate-400 block text-xs">
                                  {setCode}{collNum ? ` #${collNum}` : ''}
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* 4. Decks (shown once on the first printing row for each card name) */}
                          <td
                            className="py-2.5 px-3 max-w-[270px]"
                            onMouseEnter={(e) => {
                              if (!hasDeckUsage || !deckUsage) return;
                              setHoveredDeckList({
                                cardName: getCardNames(card).actualName,
                                decks: deckUsage.decks,
                                x: e.clientX,
                                y: e.clientY,
                              });
                            }}
                            onMouseMove={(e) => {
                              if (!hasDeckUsage || !deckUsage) return;
                              setHoveredDeckList((prev) =>
                                prev
                                  ? { ...prev, x: e.clientX, y: e.clientY }
                                  : {
                                      cardName: getCardNames(card).actualName,
                                      decks: deckUsage.decks,
                                      x: e.clientX,
                                      y: e.clientY,
                                    }
                              );
                            }}
                            onMouseLeave={() => {
                              if (!hasDeckUsage) return;
                              setHoveredDeckList(null);
                            }}
                          >
                            {(() => {
                              if (deckUsage && deckUsage.decks.length > 0) {
                                const visibleDecks = deckUsage.decks.slice(0, 3);
                                const remainingCount = deckUsage.decks.length - visibleDecks.length;
                                return (
                                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm leading-snug">
                                    {visibleDecks.map((d, idx) => (
                                      <span key={d.deckId} className="inline-flex items-center text-violet-300 font-medium">
                                        <span className="truncate max-w-[175px]">{d.deckName}</span>
                                        {d.quantity > 1 && (
                                          <span className="ml-0.5 text-xs font-mono text-violet-400/80">
                                            ({d.quantity}×)
                                          </span>
                                        )}
                                        {(idx < visibleDecks.length - 1 || remainingCount > 0) && (
                                          <span className="text-slate-600 ml-0.5">,</span>
                                        )}
                                      </span>
                                    ))}
                                    {remainingCount > 0 && (
                                      <span className="text-xs font-mono text-slate-400 whitespace-nowrap">
                                        +{remainingCount} more
                                      </span>
                                    )}
                                  </div>
                                );
                              }
                              if (deckEntry?.isDuplicatePrinting) {
                                return null;
                              }
                              return <span className="text-slate-700 select-none">—</span>;
                            })()}
                          </td>

                          {/* 5. Market Price */}
                          <td className="py-2.5 px-3 text-right font-mono text-sm tabular-nums">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-medium text-slate-200">
                                ${(Number(unitPrice) || 0).toFixed(2)}
                              </span>
                              {priceInfo.isMedian && (
                                <span 
                                  className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 uppercase tracking-wider"
                                  title="Median market price across printings used because direct market price is not published"
                                >
                                  median
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 6. Total Value */}
                          <td className="py-2.5 px-3 text-right font-bold text-emerald-400 font-mono text-sm tabular-nums">
                            ${(Number(lineTotal) || 0).toFixed(2)}
                          </td>

                          {/* 7. Actions */}
                          <td className="py-2.5 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-center gap-1.5">
                              {activeDeck && (
                                <button
                                  type="button"
                                  onClick={() => onAddCardToDeck(card)}
                                  className="p-1.5 rounded text-slate-400 hover:text-emerald-400 cursor-pointer transition-colors"
                                  title={`Add to Deck "${activeDeck.name}"`}
                                >
                                  <Layers className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onDeleteCollectionCard(card.id)}
                                className="p-1.5 rounded text-slate-500 hover:text-rose-400 cursor-pointer transition-colors"
                                title="Remove from binder"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {visibleCards.length < displayedCards.length && (
                <div
                  ref={sentinelRef}
                  className="py-3.5 px-4 bg-slate-950/80 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400"
                >
                  <span className="font-mono text-slate-500">
                    Showing {visibleCards.length} of {displayedCards.length} cards
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDisplayLimit((prev) => Math.min(displayedCards.length, prev + 80))}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 font-semibold transition-colors cursor-pointer"
                    >
                      Load More (+80)
                    </button>
                    <button
                      type="button"
                      onClick={() => setDisplayLimit(displayedCards.length)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-850 text-slate-400 hover:text-slate-200 border border-slate-800 text-[11px] transition-colors cursor-pointer"
                    >
                      Show All ({displayedCards.length})
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        ) : (
          <div className="text-center py-12 px-4 rounded-2xl bg-slate-900/40 border border-slate-800 text-slate-400 space-y-2">
            <p className="text-sm text-slate-300">No {selectedCategoryTab} found in this binder matching current filter criteria.</p>
            <button
              onClick={() => setSelectedCategoryTab('all')}
              className="text-xs text-emerald-400 hover:underline cursor-pointer"
            >
              Show all cards ({filteredCards.length})
            </button>
          </div>
        )
      ) : (
        <div className="text-center py-16 px-4 rounded-2xl bg-slate-900/40 border border-slate-800/80 text-slate-400 space-y-3">
          <Bookmark className="w-10 h-10 mx-auto text-slate-600" />
          {(() => {
            const hasActiveFilters = Boolean(
              searchQuery.trim() ||
              selectedRarity !== 'all' ||
              selectedSet !== 'all' ||
              excludedSets.length > 0 ||
              excludedTypes.length > 0 ||
              selectedColor !== 'all' ||
              selectedDeck !== 'all' ||
              onlyFoil
            );
            return (
              <>
                <h3 className="text-base font-semibold text-slate-200">
                  {hasActiveFilters ? 'No cards match your filters' : 'Your binder is empty'}
                </h3>
                <p className="text-xs max-w-sm mx-auto text-slate-500">
                  {hasActiveFilters
                    ? 'Try adjusting or clearing your search and color, deck, set, excluded sets/types, rarity, or foil filters.'
                    : 'Search cards and click "Add to Collection" to catalog your physical or digital Magic cards.'}
                </p>
                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      updateRarity('all');
                      updateSet('all');
                      updateExcludedSets([]);
                      updateExcludedTypes([]);
                      updateColor('all');
                      updateDeckFilter('all');
                      updateOnlyFoil(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors mt-2 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Clear Filters
                  </button>
                ) : (
                  <button
                    onClick={onOpenSearch}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors mt-2"
                  >
                    <Plus className="w-4 h-4" />
                    Search Cards to Catalog
                  </button>
                )}
              </>
            );
          })()}
        </div>
      )}
      <ConfirmModal 
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={() => {
          confirmState.onConfirm();
          setConfirmState(prev => ({ ...prev, isOpen: false }));
        }}
        onCancel={() => setConfirmState(prev => ({ ...prev, isOpen: false }))}
        confirmText="Delete"
      />
      <ImageHoverPopup preview={hoverPreview} />
      {hoveredDeckList && (() => {
        const popWidth = 280;
        const estimatedHeight = Math.min(340, 52 + hoveredDeckList.decks.length * 26);
        const padding = 14;
        const winWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
        const winHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
        let left = hoveredDeckList.x + 16;
        if (left + popWidth + padding > winWidth) {
          left = hoveredDeckList.x - popWidth - 16;
        }
        left = Math.max(padding, Math.min(winWidth - popWidth - padding, left));
        let top = hoveredDeckList.y + 14;
        if (top + estimatedHeight + padding > winHeight) {
          top = hoveredDeckList.y - estimatedHeight - 14;
        }
        top = Math.max(padding, Math.min(winHeight - estimatedHeight - padding, top));

        return (
          <div
            className="pointer-events-none fixed z-[9999] w-[280px] rounded-xl border border-slate-700/90 bg-slate-950/95 backdrop-blur-md shadow-2xl p-3.5 space-y-2"
            style={{ left: `${left}px`, top: `${top}px` }}
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
              <span className="text-sm font-bold text-slate-100 truncate">
                {hoveredDeckList.cardName}
              </span>
              <span className="text-xs font-mono text-violet-300 shrink-0">
                {hoveredDeckList.decks.length} {hoveredDeckList.decks.length === 1 ? 'deck' : 'decks'}
              </span>
            </div>
            <ul className="space-y-1.5 max-h-[260px] overflow-hidden">
              {hoveredDeckList.decks.map((d) => (
                <li key={d.deckId} className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-violet-200 font-medium truncate">{d.deckName}</span>
                  {d.quantity > 1 && (
                    <span className="text-xs font-mono text-violet-400 shrink-0">
                      {d.quantity}×
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })()}
      <DualClickCardModal card={peekCard} onClose={() => setPeekCard(null)} />

      {showImportModal && (
        <Suspense fallback={null}>
          <BinderImportModal
            isOpen={showImportModal}
            onClose={() => setShowImportModal(false)}
            existingBinders={binders}
            onImportComplete={(importedBinder) => {
              if (onSelectBinder) {
                onSelectBinder(importedBinder);
              }
            }}
          />
        </Suspense>
      )}

      {/* Multi-quantity Foil / Non-foil Conversion Modal */}
      {foilModalData && (
        <div className="fixed inset-0 z-60 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                {foilModalData.targetFoil ? (
                  <Sparkles className="w-5 h-5 text-amber-300 animate-pulse" />
                ) : (
                  <Layers className="w-5 h-5 text-slate-400" />
                )}
                <h3 className="text-sm font-bold text-white">
                  {foilModalData.targetFoil ? 'Convert to Foil' : 'Convert to Non-foil'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setFoilModalData(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800">
              <img
                src={getCardDisplayImageUrl(foilModalData.card)}
                alt={foilModalData.card.name}
                className="w-12 h-16 object-cover rounded-md border border-slate-700 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <h4 className="text-xs font-bold text-white truncate">{foilModalData.card.name}</h4>
                <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                  {(foilModalData.card.set || '').toUpperCase()} · #{foilModalData.card.collectorNumber}
                </div>
                <div className="flex items-center gap-1.5 mt-1">
                  <span className="text-[10px] font-semibold text-slate-300 bg-slate-800 px-1.5 py-0.5 rounded">
                    Total: {foilModalData.card.quantity} copies
                  </span>
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                    foilModalData.card.isFoil
                      ? 'bg-fuchsia-950 text-fuchsia-300 border-amber-600/60'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}>
                    {foilModalData.card.isFoil ? 'Currently Foil' : 'Currently Regular'}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-semibold text-slate-300 block">
                How many copies to convert to {foilModalData.targetFoil ? 'Foil' : 'Regular'}?
              </label>

              <div className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl p-2.5">
                <span className="text-xs text-slate-400">Selected copies:</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setFoilModalData((prev) =>
                        prev ? { ...prev, convertQuantity: Math.max(1, prev.convertQuantity - 1) } : null
                      )
                    }
                    disabled={foilModalData.convertQuantity <= 1}
                    className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-8 text-center font-bold text-white font-mono text-sm">
                    {foilModalData.convertQuantity}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setFoilModalData((prev) =>
                        prev
                          ? {
                              ...prev,
                              convertQuantity: Math.min(prev.card.quantity, prev.convertQuantity + 1),
                            }
                          : null
                      )
                    }
                    disabled={foilModalData.convertQuantity >= foilModalData.card.quantity}
                    className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  const data = foilModalData;
                  setFoilModalData(null);
                  await executeToggleFoil(data.card.id, {
                    countToConvert: data.convertQuantity,
                    targetFoil: data.targetFoil,
                  });
                }}
                className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-violet-600/30 transition-all cursor-pointer active:scale-98"
              >
                {foilModalData.targetFoil && <Sparkles className="w-3.5 h-3.5 text-amber-300" />}
                <span>
                  Convert {foilModalData.convertQuantity}x to {foilModalData.targetFoil ? 'Foil' : 'Regular'}
                </span>
              </button>

              {foilModalData.card.quantity > 1 && foilModalData.convertQuantity < foilModalData.card.quantity && (
                <button
                  type="button"
                  onClick={async () => {
                    const data = foilModalData;
                    setFoilModalData(null);
                    await executeToggleFoil(data.card.id, {
                      countToConvert: data.card.quantity,
                      targetFoil: data.targetFoil,
                    });
                  }}
                  className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors cursor-pointer"
                >
                  Convert ALL ({foilModalData.card.quantity}x) to {foilModalData.targetFoil ? 'Foil' : 'Regular'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setFoilModalData(null)}
                className="w-full py-2 text-slate-400 hover:text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {onAddCardToBinder && (
        <BinderQuickAddModal
          isOpen={showQuickAddModal}
          binderName={activeBinder?.name || 'Binder'}
          existingCards={binderFilteredCollection}
          onClose={() => {
            setShowQuickAddModal(false);
            const activeIds = new Set(binderFilteredCollection.map((c) => c.id));
            const remainingSessionIds = sessionAddedIdsRef.current.filter((id) => activeIds.has(id));
            sessionAddedIdsRef.current = remainingSessionIds;
            if (remainingSessionIds.length > 0) {
              const focusId =
                lastAddedCardIdRef.current && activeIds.has(lastAddedCardIdRef.current)
                  ? lastAddedCardIdRef.current
                  : remainingSessionIds[remainingSessionIds.length - 1];
              scrollToAndHighlightCards(remainingSessionIds, focusId);
            }
          }}
          onAddCard={async (card, isFoil, qty = 1) => {
            await onAddCardToBinder(card, isFoil, qty);
          }}
          onRemoveCard={
            onRemoveCardFromBinder
              ? async (card, isFoil, qty = 1) => {
                  await onRemoveCardFromBinder(card, isFoil, qty);
                }
              : undefined
          }
          onCardAdded={(target) => {
            setPendingRevealTargets((prev) => [...prev, target]);
          }}
          onViewAddedInBinder={() => {
            const activeIds = new Set(binderFilteredCollection.map((c) => c.id));
            const remainingSessionIds = sessionAddedIdsRef.current.filter((id) => activeIds.has(id));
            if (remainingSessionIds.length > 0) {
              const focusId =
                lastAddedCardIdRef.current && activeIds.has(lastAddedCardIdRef.current)
                  ? lastAddedCardIdRef.current
                  : remainingSessionIds[remainingSessionIds.length - 1];
              scrollToAndHighlightCards(remainingSessionIds, focusId);
            } else if (lastAddedCardIdRef.current && activeIds.has(lastAddedCardIdRef.current)) {
              scrollToAndHighlightCards([lastAddedCardIdRef.current], lastAddedCardIdRef.current);
            }
          }}
          onOpenFullSearch={onOpenSearch}
        />
      )}

      {/* Floating Go to Top Button (stacked cleanly above Add Cards FAB) */}
      <ScrollToTopButton className="bottom-20 right-6" />

      {/* Floating Add Cards Button */}
      <button
        type="button"
        onClick={() => {
          if (onAddCardToBinder) {
            sessionAddedIdsRef.current = [];
            lastAddedCardIdRef.current = null;
            setShowQuickAddModal(true);
          } else {
            onOpenSearch();
          }
        }}
        className="fixed bottom-6 right-6 z-40 inline-flex items-center gap-2 px-4 py-3 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/40 shadow-2xl shadow-emerald-950/80 text-xs sm:text-sm font-bold transition-all cursor-pointer active:scale-95"
        title="Add cards to this binder"
      >
        <Plus className="w-4 h-4 shrink-0" />
        <span>Add Cards</span>
      </button>
    </div>
  );
};
