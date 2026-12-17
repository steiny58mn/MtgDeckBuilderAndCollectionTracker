import { useEscapeKey } from '../hooks/useEscapeKey';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { useImageHoverPreview, ImageHoverPopup } from './ImageHoverPopup';
import { useCardDualClickPeek, DualClickCardModal } from './DualClickCardPopup';
import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense, lazy } from 'react';
import { 
  GitCompare,
  Save,
  RotateCcw,
  Clock,
  Loader2, 
  Sparkles, 
  RefreshCw, 
  Play, 
  Share2, 
  Trash2, 
  Plus, 
  Minus, 
  X, 
  AlertTriangle, 
  Layers, 
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Pencil,
  Crown,
  LayoutGrid, 
  Columns3,
  List,
  Swords,
  Search,
  Zap,
  Flame,
  ShieldAlert,
  Ban,
  Shield,
  Mountain,
  Bookmark,
  HelpCircle,
  FileText,
  BarChart2,
  ArrowLeftRight,
  CheckCircle2,
  CheckSquare,
  AlertCircle,
  Check,
  Boxes,
  Upload,
  ExternalLink,
  Camera,
  Printer,
  Scroll,
  Archive,
  ArchiveRestore,
  MoreHorizontal
} from 'lucide-react';
import { ConfirmModal } from './ConfirmModal';
import { getCardNames, getAllCardMatchNames, getCanonicalCardName, isConspiracyCardName, getKnownCardType, normalizeCardQuotes } from '../utils/cardNameUtils';
import { Deck, DeckCard, MTGFormat, DeckCategory, ScryfallCard, DeckHistoryItem, CollectionCard } from '../types/mtg';
import { 
  calculateDeckStats, 
  getCardPartnerInfo, 
  canCardsPartnerTogether, 
  canBePrimaryCommander,
  canAssignCardAsPartner,
  canSwapCardAsCommander,
  getResolvedCardColorIdentity,
  canHaveAnyNumberOfCopies, 
  getCardCategorySortOrder,
  getCardEffectiveColors,
  getCardColorCategoryRank,
  compareCardsByColor,
  getCardColorGroup,
  getCardFrontTypeLine,
  isCardLand,
  detectGamechangers,
  isCardGamechanger,
  getCardGamechangerCategory,
  getGamechangerCategoryMeta,
  GamechangerCategoryMeta,
  sortWUBRG,
  getDeckCommander,
  isCardLegalInCommander,
  matchesScryfallTextSearch,
  buildCollectionLookup,
  calculateDeckCompletion,
  isBasicLandName,
  isInvalidCardType,
  cardCanBeFoil,
  cardCanBeNonfoil,
} from '../utils/deckUtils';
import { GamechangerService } from '../services/gamechangerService';
import { scrollToTop } from '../utils/scrollUtils';
import {
  DeckService,
  parseTimestamp,
  getDeckCardListChangeMetrics,
  formatDeckChangeIndicator,
} from '../services/deckService';
import { ManaCostBadge } from './ManaCostBadge';
import { ManaCurveChart } from './ManaCurveChart';
import { resolveMtgNexusEditUrl, generateExportContent } from '../utils/deckExport';
import { handleCardImageError, getCardImageUrl, getCardBackImageUrl, getCardFromLocalCache, isConfirmedDigitalOnlyCard } from '../services/api';
import { isDigitalOnlyCard } from '../utils/cardUtils';
import { printChecklist, ChecklistPrintItem, ChecklistPrintDeckUsage, abbreviateDeckName } from '../utils/checklistPrint';
import { ChecklistPrintButtonGroup, getSavedPrintColumns } from './ChecklistPrintButtonGroup';
import { cardToScryfallCard } from '../utils/collectionCardUtils';
import { CardFlipOverlayButton } from './CardFlipOverlayButton';

const DeckChecklist = lazy(() => import('./DeckChecklist').then((m) => ({ default: m.DeckChecklist })));
const DeckStatsModal = lazy(() => import('./DeckStatsModal').then((m) => ({ default: m.DeckStatsModal })));
const CommanderRecommendationsModal = lazy(() => import('./CommanderRecommendationsModal').then((m) => ({ default: m.CommanderRecommendationsModal })));
const BinderChecklistModal = lazy(() => import('./BinderChecklistModal').then((m) => ({ default: m.BinderChecklistModal })));
const SampleHandSimulator = lazy(() => import('./SampleHandSimulator').then((m) => ({ default: m.SampleHandSimulator })));
const DeckExportModal = lazy(() => import('./DeckExportModal').then((m) => ({ default: m.DeckExportModal })));
const DeckCompareModal = lazy(() => import('./DeckCompareModal').then((m) => ({ default: m.DeckCompareModal })));
const GameSummaryModal = lazy(() => import('./GameSummaryModal').then((m) => ({ default: m.GameSummaryModal })));

// Helper to safely get numeric card unit price
export const getCardUnitPrice = (card: DeckCard): number => {
  const rawPrice = card.isFoil && card.priceUsdFoil ? card.priceUsdFoil : card.priceUsd || 0;
  return typeof rawPrice === 'number' ? rawPrice : (parseFloat(String(rawPrice)) || 0);
};

interface DeckBuilderProps {
  isActive?: boolean;
  deck: Deck;
  onBack: () => void;
  onUpdateDeck: (deck: Deck, markUnsaved?: boolean) => void;
  onSaveDeck?: (deckToSave: Deck) => Promise<void> | void;
  onDeleteDeck: (deckId: string) => void;
  onOpenSearch: (category?: DeckCategory | 'partner') => void;
  onSelectCard: (card: ScryfallCard, context?: 'deck' | 'binder') => void;
  onCreateNewDeck?: (currentDeckToSave: Deck) => Promise<void> | void;
  onImportAsNewDeck?: (newDeck: Deck, shouldSaveCurrentDeck: boolean) => Promise<void>;
  onBatchImportCompleted?: (count: number) => void;
  onOpenScanner?: () => void;
  onToggleArchiveDeck?: (deck: Deck, isArchived: boolean) => Promise<void> | void;
  onShowToast?: (message: string, type?: 'success' | 'info', actionLabel?: string, onAction?: () => void) => void;
}

export const DeckBuilder: React.FC<DeckBuilderProps> = ({
  isActive = true,
  deck,
  onBack,
  onUpdateDeck,
  onSaveDeck,
  onDeleteDeck,
  onOpenSearch,
  onSelectCard,
  onCreateNewDeck,
  onImportAsNewDeck: onImportAsNewDeckProp,
  onBatchImportCompleted,
  onOpenScanner,
  onToggleArchiveDeck,
  onShowToast,
}) => {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [title, setTitle] = useState(deck.name);
  const [description, setDescription] = useState(deck.description || '');
  const [nexusUrl, setNexusUrl] = useState(deck.mtgNexusEditThreadUrl || '');
  const [format, setFormat] = useState<MTGFormat>(deck.format);
  const [isRefreshingPrices, setIsRefreshingPrices] = useState(false);
  const [priceRefreshMessage, setPriceRefreshMessage] = useState<string | null>(null);
  const [isNexusSyncing, setIsNexusSyncing] = useState(false);
  const [nexusSyncToast, setNexusSyncToast] = useState<string | null>(null);
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [dragOverCategory, setDragOverCategory] = useState<DeckCategory | null>(null);
  const [showStats, setShowStats] = useState(false);
  const [showFormatNoticeDetails, setShowFormatNoticeDetails] = useState(false);
  const [showGamechangersDetails, setShowGamechangersDetails] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [flippedDeckCardIds, setFlippedDeckCardIds] = useState<Set<string>>(() => new Set());

  const closeHeaderPopovers = useCallback(() => {
    setShowFormatNoticeDetails(false);
    setShowGamechangersDetails(false);
    setShowInUseDetails(false);
    setShowToolsMenu(false);
  }, []);

  const toggleDeckCardFlip = useCallback((cardId: string) => {
    setFlippedDeckCardIds((prev) => {
      const next = new Set(prev);
      if (next.has(cardId)) {
        next.delete(cardId);
      } else {
        next.add(cardId);
      }
      return next;
    });
  }, []);

  // Close dropdown popups when scrolling so they do not overlap top layout or navbar
  useEffect(() => {
    const handleScroll = () => {
      setShowFormatNoticeDetails(false);
      setShowGamechangersDetails(false);
      setShowInUseDetails(false);
      setShowToolsMenu(false);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);
  const [showHandSimulator, setShowHandSimulator] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportModalInitialTab, setExportModalInitialTab] = useState<'export' | 'import' | 'proxy' | 'nexus'>('export');
  const [showGameSummaryModal, setShowGameSummaryModal] = useState(false);
  const [showPendingChangesModal, setShowPendingChangesModal] = useState(false);
  useBodyScrollLock(showPendingChangesModal);
  useEscapeKey(showPendingChangesModal, () => setShowPendingChangesModal(false));
  const [activeCategoryTab, setActiveCategoryTab] = useState<'main' | 'sideboard' | 'maybeboard'>(() => {
    try {
      const saved = localStorage.getItem('deck_builder_category_tab');
      if (saved === 'main' || saved === 'sideboard' || saved === 'maybeboard') return saved;
    } catch {}
    return 'main';
  });
  const [viewMode, setViewMode] = useState<'tabbed' | 'category-grid' | 'grid' | 'piles' | 'checklist'>(() => {
    try {
      const saved = localStorage.getItem('deck_builder_view_mode');
      if (saved === 'grid' || saved === 'tabbed' || saved === 'category-grid' || saved === 'piles' || saved === 'checklist') return saved;
    } catch {}
    return 'grid'; // Default the display to a grid
  });
  const [sortCardsBy, setSortCardsBy] = useState<'name' | 'cmc' | 'color' | 'category' | 'price'>(() => {
    try {
      const saved = localStorage.getItem('deck_builder_sort_by');
      if (saved === 'name' || saved === 'cmc' || saved === 'color' || saved === 'category' || saved === 'price') return saved as any;
    } catch {}
    return 'name';
  });

  useEffect(() => {
    try {
      localStorage.setItem('deck_builder_view_mode', viewMode);
    } catch {}
  }, [viewMode]);

  useEffect(() => {
    try {
      localStorage.setItem('deck_builder_sort_by', sortCardsBy);
    } catch {}
  }, [sortCardsBy]);

  useEffect(() => {
    try {
      localStorage.setItem('deck_builder_category_tab', activeCategoryTab);
    } catch {}
  }, [activeCategoryTab]);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [showRecommendationsModal, setShowRecommendationsModal] = useState(false);
  const [showBinderChecklistModal, setShowBinderChecklistModal] = useState(false);
  const handleCloseBinderChecklistModal = useCallback(() => {
    setShowBinderChecklistModal(false);
  }, []);
  const [selectedCmcFilter, setSelectedCmcFilter] = useState<string | number | null>(null);
  const [cardFilterQuery, setCardFilterQuery] = useState<string>('');
  const [statsScope, setStatsScope] = useState<'main' | 'all'>('main');
  const [cardToSwap, setCardToSwap] = useState<DeckCard | null>(null);
  const [ownershipFilter, setOwnershipFilter] = useState<'all' | 'owned' | 'unowned' | 'in-use'>('all');
  const [showInUseDetails, setShowInUseDetails] = useState<boolean>(false);

  useEscapeKey(
    showFormatNoticeDetails || showGamechangersDetails || showInUseDetails || showToolsMenu,
    closeHeaderPopovers
  );

  // Subscribe to all decks for cross-deck collection usage tracking
  const [allDecks, setAllDecks] = useState<Deck[]>(() => DeckService.getLocalDecks());
  useEffect(() => {
    return DeckService.subscribeDecks((decks) => setAllDecks(decks));
  }, []);


  const [missingCardsCopied, setMissingCardsCopied] = useState<boolean>(false);

  const cycleOwnershipFilter = () => {
    setOwnershipFilter((prev) => {
      if (prev === 'all') return 'owned';
      if (prev === 'owned') return 'unowned';
      return 'all';
    });
  };

  // Collection tracking (paused when hidden to keep Add Cards screen instantaneous)
  const [collectionCards, setCollectionCards] = useState<CollectionCard[]>(() => DeckService.getLocalCollection());
  const [binders, setBinders] = useState(() => DeckService.getLocalBinders());
  useEffect(() => {
    if (!isActive) return;
    setCollectionCards(DeckService.getLocalCollection());
    setBinders(DeckService.getLocalBinders());
    const unsubCol = DeckService.subscribeCollection((cards) => setCollectionCards(cards));
    const unsubBinders = DeckService.subscribeBinders((b) => setBinders(b));
    return () => {
      unsubCol();
      unsubBinders();
    };
  }, [isActive]);


  const handleExportMissingCards = async () => {
    if (ownershipStats.missingList.length === 0) return;
    const lines = ownershipStats.missingList.map((item) => `${item.missingQty} ${item.card.name}`);
    await navigator.clipboard.writeText(lines.join('\n'));
    setMissingCardsCopied(true);
    setTimeout(() => setMissingCardsCopied(false), 2500);
  };

  const handleApplyBasicBalance = (recommended: Record<string, number>) => {
    const basicDefaults: Record<string, { typeLine: string; colors: string[] }> = {
      Plains: { typeLine: 'Basic Land — Plains', colors: ['W'] },
      Island: { typeLine: 'Basic Land — Island', colors: ['U'] },
      Swamp: { typeLine: 'Basic Land — Swamp', colors: ['B'] },
      Mountain: { typeLine: 'Basic Land — Mountain', colors: ['R'] },
      Forest: { typeLine: 'Basic Land — Forest', colors: ['G'] },
    };

    const effectiveRecommended = { ...recommended };
    if (activeDeck.format === 'commander' && deckColorIdentity.length > 0) {
      const basicColors: Record<string, string> = {
        Plains: 'W',
        Island: 'U',
        Swamp: 'B',
        Mountain: 'R',
        Forest: 'G',
      };
      // Filter out basic lands outside the commander's color identity
      for (const name of Object.keys(effectiveRecommended)) {
        const color = basicColors[name];
        if (color && !deckColorIdentity.includes(color)) {
          delete effectiveRecommended[name];
        }
      }
    }

    let updatedCards = [...activeDeck.cards];
    const basicNames = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
    const existingFound = new Set<string>();

    updatedCards = updatedCards.map((c) => {
      if (c.category !== 'main') return c;
      const cleanName = String(c?.name || '').split(' // ')[0].trim();
      if (basicNames.includes(cleanName)) {
        existingFound.add(cleanName);
        const newQty = effectiveRecommended[cleanName] !== undefined ? effectiveRecommended[cleanName] : c.quantity;
        return { ...c, quantity: newQty };
      }
      return c;
    }).filter((c) => {
      const cleanName = String(c?.name || '').split(' // ')[0].trim();
      if (basicNames.includes(cleanName) && c.category === 'main') {
        return c.quantity > 0;
      }
      return true;
    });

    basicNames.forEach((name) => {
      const targetQty = effectiveRecommended[name] || 0;
      if (targetQty > 0 && !existingFound.has(name)) {
        updatedCards.push({
          id: `basic-${name.toLowerCase()}-${Date.now()}`,
          scryfallId: `basic-${name.toLowerCase()}`,
          set: 'basics',
          name,
          category: 'main' as DeckCategory,
          quantity: targetQty,
          cmc: 0,
          mana_cost: '',
          type_line: basicDefaults[name].typeLine,
          colors: basicDefaults[name].colors,
          color_identity: basicDefaults[name].colors,
          rarity: 'common',
        });
      }
    });

    onUpdateDeck({ ...activeDeck, cards: updatedCards });
  };

  const handleAddRecommendation = (cardName: string, category: DeckCategory) => {
    if (activeDeck.format === 'commander' && category !== 'commander') {
      const cmdrColors = deckColorIdentity;
      if (cmdrColors.length > 0) {
        const legality = isCardLegalInCommander({ name: cardName }, cmdrColors, { allowBanned: true });
        if (!legality.isLegal) {
          setPriceRefreshMessage(`"${cardName}" is outside Commander color identity (${cmdrColors.join('') || 'C'}).`);
          setTimeout(() => setPriceRefreshMessage(null), 3500);
          return;
        }
      }
    }
    const safeTargetName = typeof cardName === 'string' ? cardName : '';
    const safeCards = Array.isArray(activeDeck?.cards) ? activeDeck.cards.filter(Boolean) : [];
    const existing = safeCards.find(
      (c) => (typeof c?.name === 'string' ? c.name : '').toLowerCase().trim() === safeTargetName.toLowerCase().trim() && c.category === category
    );
    if (existing) {
      const updated = safeCards.map((c) => (c.id === existing.id ? { ...c, quantity: c.quantity + 1 } : c));
      onUpdateDeck({ ...activeDeck, cards: updated });
    } else {
      const isGc = GamechangerService.isKnownGamechanger(safeTargetName);
      const gcCategory = getCardGamechangerCategory(safeTargetName);
      const newCard: DeckCard = {
        id: `rec-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        scryfallId: `rec-${safeTargetName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        set: 'rec',
        name: cardName,
        category,
        quantity: 1,
        cmc: 0,
        mana_cost: '',
        type_line: '',
        rarity: 'rare',
        isGamechanger: isGc,
        game_changer: isGc,
        is_game_changer: isGc,
        isGameChanger: isGc,
        IsGameChanger: isGc,
        game_changer_category: gcCategory,
        gameChangerCategory: gcCategory,
      };
      onUpdateDeck({ ...activeDeck, cards: [...safeCards, newCard] });
    }
  };

  const handleExecuteSwap = (newCard: DeckCard) => {
    if (!cardToSwap) return;
    const allCards = (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).filter(Boolean);
    if (cardToSwap.category === 'commander' || newCard.category === 'commander') {
      const incoming = cardToSwap.category === 'commander' ? newCard : cardToSwap;
      const currentCmdrs = allCards.filter((c) => c.category === 'commander');
      const swapCheck = canSwapCardAsCommander(incoming, currentCmdrs);
      if (!swapCheck.canSwap) {
        setPriceRefreshMessage(swapCheck.reason || 'Card cannot be swapped in as Commander.');
        setTimeout(() => setPriceRefreshMessage(null), 3500);
        setCardToSwap(null);
        return;
      }
    }
    const updatedCards = allCards.map((c) => {
      if (c.id === cardToSwap.id) {
        return { ...c, category: newCard.category };
      }
      if (c.id === newCard.id) {
        return { ...c, category: cardToSwap.category === 'commander' ? ('commander' as DeckCategory) : ('main' as DeckCategory) };
      }
      return c;
    });
    onUpdateDeck({ ...activeDeck, cards: updatedCards });
    setCardToSwap(null);
  };
  const [historyList, setHistoryList] = useState<DeckHistoryItem[]>([]);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string>('current');
  const [isHistoricalLoading, setIsHistoricalLoading] = useState<boolean>(false);
  const [historicalDeck, setHistoricalDeck] = useState<Deck | null>(null);
  const [gamechangerTick, setGamechangerTick] = useState(0);

  // Subscribe to Frostpointlabs gamechanger cache updates
  useEffect(() => {
    return GamechangerService.subscribe(() => {
      setGamechangerTick((t) => t + 1);
    });
  }, []);

  const isHistoricalView = selectedHistoryId !== 'current';
  const activeDeck: Deck = (isHistoricalView && historicalDeck) ? historicalDeck : deck;

  const deckGamechangerHydrationKey = useMemo(
    () => (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).filter(Boolean).map((c) => `${c.scryfallId || ''}:${c.name || ''}`).join('|'),
    [activeDeck?.cards]
  );

  // Hydrate gamechanger flags & categories from Frostpoint API for active deck cards
  useEffect(() => {
    if (!activeDeck?.cards?.length) return;
    GamechangerService.hydrateCardsFromApi(activeDeck.cards.filter(Boolean));
  }, [activeDeck?.id, deckGamechangerHydrationKey]);

  const collectionLookup = useMemo(() => {
    return buildCollectionLookup(collectionCards, activeDeck.binderId);
  }, [collectionCards, activeDeck.binderId]);

  const getCardOwnedQuantity = useCallback((cardOrName: { name?: string; scryfallId?: string } | string | null | undefined): number => {
    return collectionLookup.getQuantity(cardOrName);
  }, [collectionLookup]);
  const gamechangers = useMemo(() => detectGamechangers(activeDeck), [activeDeck, gamechangerTick]);
  const totalGamechangerCards = useMemo(() => gamechangers.reduce((sum, g) => sum + (g.card.quantity || 1), 0), [gamechangers]);

  const deckFormat = (typeof activeDeck?.format === 'string' && activeDeck.format ? activeDeck.format : 'commander').toLowerCase();

  // Unified Watchlist: Detection of Gamechangers & Banned cards in the deck
  const watchlistItems = useMemo(() => {
    const itemMap = new Map<string, {
      card: DeckCard;
      isGamechanger: boolean;
      isBanned: boolean;
      rawCategory: string | null;
      categoryMeta: GamechangerCategoryMeta | null;
      quantity: number;
    }>();

    // 1. Add gamechangers from API / database
    gamechangers.forEach((gc) => {
      if (!gc?.card) return;
      const cleanName = (typeof gc.card.name === 'string' ? gc.card.name : '').split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim().toLowerCase();
      itemMap.set(cleanName, {
        card: gc.card,
        isGamechanger: true,
        isBanned: false,
        rawCategory: gc.rawCategory,
        categoryMeta: getGamechangerCategoryMeta(gc.rawCategory),
        quantity: gc.card.quantity || 1,
      });
    });

    // 2. Add banned cards in activeDeck format
    (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).forEach((c) => {
      if (!c) return;
      const cat = (typeof c.category === 'string' ? c.category : 'main').toLowerCase();
      if (cat === 'sideboard' || cat === 'maybeboard') return;
      const leg = c.legalities?.[deckFormat] || c.legalities?.[deckFormat.toLowerCase()];
      const isBanned = leg === 'banned';
      if (isBanned) {
        const cleanName = (typeof c?.name === 'string' ? c.name : '').split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '').trim().toLowerCase();
        const existing = itemMap.get(cleanName);
        if (existing) {
          existing.isBanned = true;
        } else {
          const isGc = isCardGamechanger(c);
          const rawCat = isGc ? getCardGamechangerCategory(c) : null;
          itemMap.set(cleanName, {
            card: c,
            isGamechanger: isGc,
            isBanned: true,
            rawCategory: rawCat,
            categoryMeta: rawCat ? getGamechangerCategoryMeta(rawCat) : null,
            quantity: c.quantity || 1,
          });
        }
      }
    });

    const list = Array.from(itemMap.values());
    list.sort((a, b) => {
      if (a.isBanned !== b.isBanned) return a.isBanned ? -1 : 1;
      const priceA = (a.card.isFoil && a.card.priceUsdFoil) ? a.card.priceUsdFoil : (a.card.priceUsd || 0);
      const priceB = (b.card.isFoil && b.card.priceUsdFoil) ? b.card.priceUsdFoil : (b.card.priceUsd || 0);
      if (priceB !== priceA) return priceB - priceA;
      return (typeof a?.card?.name === 'string' ? a.card.name : '').localeCompare(typeof b?.card?.name === 'string' ? b.card.name : '');
    });

    return list;
  }, [activeDeck.cards, deckFormat, gamechangers]);

  const watchlistBannedCount = useMemo(() => watchlistItems.filter((i) => i.isBanned).length, [watchlistItems]);
  const watchlistGamechangerCount = useMemo(() => watchlistItems.filter((i) => i.isGamechanger).length, [watchlistItems]);
  const totalWatchlistCards = useMemo(() => watchlistItems.reduce((sum, i) => sum + i.quantity, 0), [watchlistItems]);
  const deckCompletion = useMemo(() => {
    return calculateDeckCompletion(activeDeck, collectionLookup);
  }, [activeDeck, collectionLookup]);

  const ownershipStats = useMemo(() => {
    return {
      owned: deckCompletion.owned,
      needed: deckCompletion.total,
      missingPrice: deckCompletion.missingPrice,
      missingList: deckCompletion.missingList,
    };
  }, [deckCompletion]);

  const missingCount = deckCompletion.unownedCardsCount;
  const ownedCount = deckCompletion.owned;

  interface DeckUsageEntry {
    deckId: string;
    deckName: string;
    quantity: number;
  }

  interface CrossDeckUsage {
    cardName: string;
    totalUsed: number;
    decks: DeckUsageEntry[];
  }

  // Cross-deck usage demand calculation
  const crossDeckUsageMap = useMemo(() => {
    const map = new Map<string, CrossDeckUsage>();
    const effectiveDecks = [...allDecks];
    const activeIdx = effectiveDecks.findIndex((d) => d.id === activeDeck.id);
    if (activeIdx !== -1) {
      effectiveDecks[activeIdx] = activeDeck;
    } else {
      effectiveDecks.push(activeDeck);
    }

    effectiveDecks.forEach((d) => {
      if (!d) return;
      // Archived decks remain accessible but do not count toward in-use collection totals
      if (d.isArchived) return;
      (Array.isArray(d.cards) ? d.cards : []).forEach((c) => {
        if (!c) return;
        const cat = (typeof c.category === 'string' ? c.category : 'main').toLowerCase();
        // Maybeboard is not part of the active deck and does not claim collection copies
        if (cat === 'maybeboard') return;
        // Basic lands have unlimited availability and should not trigger in-use warnings
        if (canHaveAnyNumberOfCopies(c)) return;

        const canonicalName = getCardNames(c).oracleName || c.name;
        const cleanName = normalizeCardQuotes((typeof canonicalName === 'string' ? canonicalName : '').split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '')).trim().toLowerCase();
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
  }, [allDecks, activeDeck]);

  // Cards in the current deck where collection copies are exceeded across all active decks
  const overcommittedCards = useMemo(() => {
    if (activeDeck.isArchived) return [];

    const list: {
      card: DeckCard;
      cleanName: string;
      ownedInCollection: number;
      totalUsedAcrossDecks: number;
      deficit: number;
      decks: DeckUsageEntry[];
    }[] = [];

    const seen = new Set<string>();

    (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).forEach((c) => {
      if (!c) return;
      const cat = (typeof c.category === 'string' ? c.category : 'main').toLowerCase();
      if (cat === 'maybeboard') return;
      if (canHaveAnyNumberOfCopies(c)) return;

      const canonicalName = getCardNames(c).oracleName || c.name;
      const cleanName = normalizeCardQuotes((typeof canonicalName === 'string' ? canonicalName : '').split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '')).trim().toLowerCase();
      if (!cleanName || seen.has(cleanName)) return;

      const inCol = getCardOwnedQuantity(c);
      const cross = crossDeckUsageMap.get(cleanName);
      if (inCol > 0 && cross && cross.totalUsed > inCol) {
        seen.add(cleanName);
        list.push({
          card: c,
          cleanName,
          ownedInCollection: inCol,
          totalUsedAcrossDecks: cross.totalUsed,
          deficit: cross.totalUsed - inCol,
          decks: cross.decks,
        });
      }
    });

    return list;
  }, [activeDeck.cards, getCardOwnedQuantity, crossDeckUsageMap]);

  const handleSelectBinderId = useCallback(async (newBinderId: string) => {
    const updatedDeck = { ...activeDeck, binderId: newBinderId, updatedAt: Date.now() };
    await onUpdateDeck(updatedDeck);
  }, [activeDeck, onUpdateDeck]);

  const handleUpdateCollectionCardFromModal = useCallback(async (updatedCard: CollectionCard) => {
    await DeckService.saveCollectionCard(updatedCard);
  }, []);

  const handlePrintDeckChecklist = useCallback((colsOverride?: 1 | 2 | 3 | 4) => {
    const activeBinderName = activeDeck.binderId && activeDeck.binderId !== 'all'
      ? binders.find((b) => b && b.id === activeDeck.binderId)?.name || 'Selected Binder'
      : 'All Binders (Collection)';

    const effectiveCols = colsOverride || getSavedPrintColumns();
    const activePileLabel =
      activeCategoryTab === 'sideboard'
        ? 'Sideboard'
        : activeCategoryTab === 'maybeboard'
        ? 'Maybeboard'
        : 'Mainboard';

    const pileCards = (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).filter((card) => {
      if (!card) return false;
      const cat = (card.category || 'main').toLowerCase();
      if (activeCategoryTab === 'sideboard') return cat === 'sideboard';
      if (activeCategoryTab === 'maybeboard') return cat === 'maybeboard';
      return cat === 'main' || cat === 'commander';
    });

    const printItems: ChecklistPrintItem[] = pileCards.map((card) => {
      const names = getCardNames(card);
      const displayName = names.actualName || card.name;
      const canonicalName = names.oracleName || card.name;
      const cleanName = normalizeCardQuotes((typeof canonicalName === 'string' ? canonicalName : '').split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '')).trim().toLowerCase();
      const inCollection = getCardOwnedQuantity(card);
      const neededQty = card.quantity || 1;
      const isOwned = inCollection >= neededQty;
      const cross = crossDeckUsageMap.get(cleanName);

      // Separate copies needed in this deck from copies in other decks
      const otherDecks = cross && cross.decks ? cross.decks.filter((d) => d.deckId !== activeDeck.id) : [];
      const totalInOtherDecks = otherDecks.reduce((sum, d) => sum + (d.quantity || 1), 0);
      const decksList: ChecklistPrintDeckUsage[] = otherDecks.map((d) => ({
        deckId: d.deckId,
        deckName: abbreviateDeckName(d.deckName),
        quantity: d.quantity,
      }));

      let usageText = '';
      if (otherDecks.length > 0) {
        usageText = otherDecks.map((d) => abbreviateDeckName(d.deckName)).join(', ');
      }

      if (!isOwned) {
        const missingQty = Math.max(1, neededQty - inCollection);
        usageText = usageText ? `${usageText} • MISSING (${missingQty}x needed)` : `MISSING (${missingQty}x needed)`;
      }

      return {
        id: card.id,
        name: displayName,
        quantity: neededQty,
        totalOwned: inCollection,
        totalInDecks: totalInOtherDecks,
        decksList: decksList,
        set: card.set,
        collectorNumber: card.collector_number || card.collectorNumber || '',
        typeLine: card.type_line,
        colors: card.colors || [],
        manaCost: card.mana_cost || card.manaCost || '',
        isFoil: Boolean(card.isFoil),
        price: getCardUnitPrice(card),
        isChecked: isOwned,
        deckUsageText: usageText,
        category: card.category,
        isMissing: !isOwned,
      };
    });

    // Sort items according to active deck sort preference (Color, Price, or Alphabetical)
    if (sortCardsBy === 'color') {
      printItems.sort((a, b) => compareCardsByColor(a, b));
    } else if (sortCardsBy === 'price') {
      printItems.sort((a, b) => {
        const priceA = Number(a.price || 0);
        const priceB = Number(b.price || 0);
        if (priceB !== priceA) return priceB - priceA;
        return (a.name || '').localeCompare(b.name || '');
      });
    } else {
      printItems.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }

    const pileNeededTotal = printItems.reduce((sum, item) => sum + (item.quantity || 1), 0);
    const pileOwnedTotal = printItems.reduce((sum, item) => sum + Math.min(item.quantity || 1, item.totalOwned || 0), 0);
    const pilePct = pileNeededTotal > 0 ? Math.round((pileOwnedTotal / pileNeededTotal) * 100) : 0;

    printChecklist({
      title: `Deck Checklist (${activePileLabel}): ${activeDeck.name}`,
      subtitle: `${activeDeck.format ? activeDeck.format.toUpperCase() : 'COMMANDER'} DECK • ${activePileLabel.toUpperCase()} PHYSICAL AUDIT & GATHERING CHECKLIST`,
      binderName: activeBinderName,
      deckName: activeDeck.name,
      deckFormat: activeDeck.format,
      verifiedCount: pileOwnedTotal,
      totalCards: pileNeededTotal,
      percentVerified: pilePct,
      filterLabel: `${activePileLabel} (${printItems.length} cards)`,
      columns: effectiveCols,
      items: printItems,
    });
  }, [activeDeck, activeCategoryTab, binders, getCardOwnedQuantity, crossDeckUsageMap, sortCardsBy]);

  const selectedHistoryItem = historyList.find(
    (h) => (h.id || h.historyId) === selectedHistoryId || h.historyId === selectedHistoryId
  );
  const [isSaving, setIsSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const { peekCard, setPeekCard, wasChordTriggeredRecently, getCardChordProps } = useCardDualClickPeek();

  // Saved baseline cards tracking (to compute unsaved additions and deletions)
  const [savedCards, setSavedCards] = useState<DeckCard[]>(() => {
    const fromService = DeckService.getLastSavedDeck(deck.id);
    if (fromService && fromService.cards) {
      return JSON.parse(JSON.stringify(fromService.cards));
    }
    DeckService.setLastSavedDeck(deck);
    return JSON.parse(JSON.stringify(deck.cards || []));
  });

  // Keep saved baseline synced when switching to a different deck
  useEffect(() => {
    scrollToTop();

    const fromService = DeckService.getLastSavedDeck(deck.id);
    if (fromService && fromService.cards) {
      setSavedCards(JSON.parse(JSON.stringify(fromService.cards)));
    } else {
      DeckService.setLastSavedDeck(deck);
      setSavedCards(JSON.parse(JSON.stringify(deck.cards || [])));
    }
  }, [deck.id]);

  // Automatically hydrate deck cards that are missing type, colors, or mana cost,
  // OR that are from digital-only sets (e.g. om1 Through the Omenpaths) and have a paper printing available
  const lastEnrichedRef = useRef<string>('');
  useEffect(() => {
    if (!deck || !Array.isArray(deck.cards) || deck.cards.length === 0) return;
    let missingCount = 0;
    let digitalUpgradeCount = 0;
    for (const c of deck.cards) {
      if (!c) continue;
      if (
        (isDigitalOnlyCard(c) && !isConfirmedDigitalOnlyCard(c)) ||
        (!String(c.set || '').trim() && (Boolean(c.printed_name || c.printedName) || Boolean(c.scryfallId)))
      ) {
        digitalUpgradeCount++;
      }
      const rawType = (c.type_line || c.typeLine || '').trim();
      const hasType = Boolean(rawType) && !isInvalidCardType(rawType);
      const hasColorOrMana = Boolean((c.mana_cost || c.manaCost || '').trim()) || (Array.isArray(c.colors) && c.colors.length > 0);
      const isLand = isCardLand(c);
      if (!hasType || (!hasColorOrMana && !isLand)) {
        missingCount++;
      }
    }

    if (missingCount === 0 && digitalUpgradeCount === 0) return;

    const enrichmentKey = `${deck.id}:${missingCount}:${digitalUpgradeCount}:${deck.cards.length}`;
    if (lastEnrichedRef.current === enrichmentKey) return;
    lastEnrichedRef.current = enrichmentKey;

    let isMounted = true;
    DeckService.enrichDeckCards(deck).then((enrichedDeck) => {
      if (!isMounted) return;
      if (enrichedDeck && enrichedDeck !== deck) {
        onUpdateDeck(enrichedDeck, false);
      }
    }).catch((err) => {
      console.warn('[DeckBuilder] Auto-enrich failed:', err);
    });

    return () => {
      isMounted = false;
    };
  }, [deck?.id, deck?.cards]);

  useEffect(() => {
    if (!hasUnsavedChanges) {
      const fromService = DeckService.getLastSavedDeck(deck.id);
      if (fromService && fromService.cards) {
        setSavedCards(JSON.parse(JSON.stringify(fromService.cards)));
      } else {
        setSavedCards(JSON.parse(JSON.stringify(deck.cards || [])));
      }
    }
  }, [hasUnsavedChanges, deck.id]);
  const pendingChanges = useMemo(() => {
    if (isHistoricalView) return { added: [], deleted: [] };

    const baseline = savedCards || [];
    const current = (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).filter(Boolean);

    const baselineMap = new Map<string, DeckCard>();
    const baselineKeyMap = new Map<string, DeckCard>();
    for (const b of baseline) {
      if (!b) continue;
      baselineMap.set(b.id, b);
      const bSafeName = typeof b.name === 'string' ? b.name.toLowerCase() : '';
      const key = `${b.scryfallId || bSafeName}_${b.category}`;
      baselineKeyMap.set(key, b);
    }

    const currentMap = new Map<string, DeckCard>();
    const currentKeyMap = new Map<string, DeckCard>();
    for (const c of current) {
      if (!c) continue;
      currentMap.set(c.id, c);
      const cSafeName = typeof c.name === 'string' ? c.name.toLowerCase() : '';
      const key = `${c.scryfallId || cSafeName}_${c.category}`;
      currentKeyMap.set(key, c);
    }

    interface DiffItem {
      card: DeckCard;
      diffQuantity: number;
      category: DeckCategory;
      previousQuantity?: number;
      newQuantity?: number;
    }

    const added: DiffItem[] = [];
    const deleted: DiffItem[] = [];

    // Find cards added or quantities increased
    for (const c of current) {
      if (!c) continue;
      const cSafeName = typeof c.name === 'string' ? c.name.toLowerCase() : '';
      const match = baselineMap.get(c.id) || baselineKeyMap.get(`${c.scryfallId || cSafeName}_${c.category}`);
      if (!match) {
        added.push({
          card: c,
          diffQuantity: c.quantity,
          category: c.category,
          newQuantity: c.quantity,
          previousQuantity: 0,
        });
      } else if (c.quantity > match.quantity) {
        added.push({
          card: c,
          diffQuantity: c.quantity - match.quantity,
          category: c.category,
          newQuantity: c.quantity,
          previousQuantity: match.quantity,
        });
      }
    }

    // Find cards deleted or quantities decreased
    for (const b of baseline) {
      if (!b) continue;
      const bSafeName = typeof b.name === 'string' ? b.name.toLowerCase() : '';
      const match = currentMap.get(b.id) || currentKeyMap.get(`${b.scryfallId || bSafeName}_${b.category}`);
      if (!match) {
        deleted.push({
          card: b,
          diffQuantity: b.quantity,
          category: b.category,
          newQuantity: 0,
          previousQuantity: b.quantity,
        });
      } else if (b.quantity > match.quantity) {
        deleted.push({
          card: b,
          diffQuantity: b.quantity - match.quantity,
          category: b.category,
          newQuantity: match.quantity,
          previousQuantity: b.quantity,
        });
      }
    }

    return { added, deleted };
  }, [savedCards, activeDeck.cards, isHistoricalView]);

  const handleUndoAddedCard = (item: { card: DeckCard; diffQuantity: number; previousQuantity?: number }) => {
    const existingCards = [...deck.cards];
    if (item.previousQuantity && item.previousQuantity > 0) {
      const idx = existingCards.findIndex((c) => c.id === item.card.id);
      if (idx >= 0) {
        existingCards[idx] = { ...existingCards[idx], quantity: item.previousQuantity };
      }
    } else {
      const idx = existingCards.findIndex((c) => c.id === item.card.id);
      if (idx >= 0) {
        existingCards.splice(idx, 1);
      }
    }
    onUpdateDeck({ ...deck, cards: existingCards, updatedAt: Date.now() });
    setHasUnsavedChanges(true);
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
  };

  const handleRestoreDeletedCard = (item: { card: DeckCard; diffQuantity: number; previousQuantity?: number; category: DeckCategory }) => {
    const existingCards = [...deck.cards];
    const idx = existingCards.findIndex((c) => c.id === item.card.id);
    if (idx >= 0) {
      existingCards[idx] = { ...existingCards[idx], quantity: item.previousQuantity || (existingCards[idx].quantity + item.diffQuantity) };
    } else {
      existingCards.push({
        ...item.card,
        quantity: item.diffQuantity,
      });
    }
    onUpdateDeck({ ...deck, cards: existingCards, updatedAt: Date.now() });
    setHasUnsavedChanges(true);
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
  };
  const {
    activePreview: hoverPreview,
    handleMouseEnter: onImageMouseEnter,
    handleMouseMove: onImageMouseMove,
    handleMouseLeave: onImageMouseLeave,
    clearPreview: onImageClearPreview,
  } = useImageHoverPreview(500);

  const getCardLargeImageUrl = (card: DeckCard): string => {
    if (card.imageUrl) {
      if (card.imageUrl.includes('version=small')) {
        return card.imageUrl.replace('version=small', 'version=large');
      }
      return card.imageUrl;
    }
    if (card.scryfallId) {
      return `https://api.scryfall.com/cards/${card.scryfallId}?format=image&version=large`;
    }
    return '';
  };
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    onConfirm: () => void;
    onCancel?: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  // Keep internal state in sync with deck updates
  React.useEffect(() => {
    setTitle(deck.name);
    setDescription(deck.description || '');
    setNexusUrl(deck.mtgNexusEditThreadUrl || '');
    setFormat(deck.format);
    setSelectedHistoryId('current');
    setHistoricalDeck(null);
    setHasUnsavedChanges(DeckService.hasUnsavedChanges(deck.id));
  }, [deck.id, deck.mtgNexusEditThreadUrl]);

  // Subscribe to unsaved status changes
  React.useEffect(() => {
    if (!deck?.id) return;
    const unsub = DeckService.subscribeUnsavedChanges((unsavedIds) => {
      setHasUnsavedChanges(unsavedIds.has(deck.id));
    });
    return unsub;
  }, [deck?.id]);

  const handleSave = async (deckOverride?: Deck) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const baseDeck = deckOverride || deck;
      let currentDeckToSave: Deck = {
        ...baseDeck,
        name: title.trim() || baseDeck.name,
        description: description.trim(),
        format: format,
        mtgNexusEditThreadUrl: (nexusUrl || baseDeck.mtgNexusEditThreadUrl || '').trim() || undefined,
        updatedAt: Date.now(),
      };

      if (onSaveDeck) {
        await onSaveDeck(currentDeckToSave);
      } else {
        await DeckService.saveDeck(currentDeckToSave);
      }
      const outcome = DeckService.getLastSaveOutcome(currentDeckToSave.id);
      DeckService.setLastSavedDeck(currentDeckToSave);
      setSavedCards(JSON.parse(JSON.stringify(currentDeckToSave.cards || [])));
      setHasUnsavedChanges(false);
      DeckService.setDeckHasUnsavedChanges(deck.id, false);
      if (outcome === 'no_changes') {
        setPriceRefreshMessage('No changes to save — no new snapshot created.');
      } else if (outcome === 'saved_no_snapshot') {
        setPriceRefreshMessage('Deck details saved (no card list changes — no new snapshot).');
      } else {
        await refreshHistory(true);
        setPriceRefreshMessage('Deck saved & iteration snapshot created!');
      }
      setTimeout(() => setPriceRefreshMessage(null), 3000);
    } catch (e: any) {
      setPriceRefreshMessage('Failed to save deck: ' + (e.message || 'Error'));
    } finally {
      setIsSaving(false);
    }
  };

  // Keyboard shortcut: Ctrl+S or Cmd+S
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setExportModalInitialTab('import');
        setShowExportModal(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [deck, title, description, format, onSaveDeck, isSaving]);

  // Refresh deck history snapshots (with optional duplicate snapshot cleanup keeping oldest)
  const refreshHistory = async (runCleanup = false, notifyCleanup = false) => {
    if (deck?.id) {
      try {
        if (runCleanup) {
          const { history, removedCount } = await DeckService.cleanupDuplicateDeckHistory(deck.id);
          setHistoryList(history || []);
          if (notifyCleanup && removedCount > 0) {
            setPriceRefreshMessage(
              `Cleaned up ${removedCount} duplicate snapshot${removedCount === 1 ? '' : 's'} (kept oldest).`
            );
            setTimeout(() => setPriceRefreshMessage(null), 3500);
          }
        } else {
          const items = await DeckService.hydrateDeckHistory(deck.id);
          setHistoryList(items || []);
        }
      } catch (err) {
        console.warn('Failed to load history list', err);
      }
    }
  };

  React.useEffect(() => {
    if (deck?.id) {
      refreshHistory(true, true);
    }
  }, [deck?.id]);

  // Load snapshot cards when an iteration is selected
  React.useEffect(() => {
    if (selectedHistoryId === 'current') {
      setHistoricalDeck(null);
      return;
    }

    const existing = historyList.find(
      (h) => (h.id || h.historyId) === selectedHistoryId || h.historyId === selectedHistoryId
    );

    let isMounted = true;

    const applyHistoricalDeckWithPaperUpgrade = (candidateDeck: Deck) => {
      setHistoricalDeck(candidateDeck);
      const hasDigital = (candidateDeck.cards || []).some(
        (c) => c && ((isDigitalOnlyCard(c) && !isConfirmedDigitalOnlyCard(c)) || (!String(c.set || '').trim() && Boolean(c.printed_name || c.printedName)))
      );
      if (hasDigital) {
        DeckService.enrichDeckCards(candidateDeck, { persist: false })
          .then((upgraded) => {
            if (isMounted && upgraded && upgraded !== candidateDeck) {
              setHistoricalDeck(upgraded);
            }
          })
          .catch(() => {});
      }
    };

    if (existing && Array.isArray(existing.cards) && existing.cards.length > 0) {
      applyHistoricalDeckWithPaperUpgrade({
        ...deck,
        name: existing.name || deck.name,
        description: existing.description ?? deck.description,
        format: (existing.format as MTGFormat) || deck.format,
        commanderId: existing.commanderId ?? deck.commanderId,
        commanderName: existing.commanderName ?? deck.commanderName,
        commanderArtUrl: existing.commanderArtUrl ?? deck.commanderArtUrl,
        commanderColorIdentity: existing.commanderColorIdentity ?? deck.commanderColorIdentity,
        cards: existing.cards,
        updatedAt: existing.archivedAt || deck.updatedAt,
      });
      return () => {
        isMounted = false;
      };
    }

    setIsHistoricalLoading(true);
    DeckService.getDeckHistorySnapshot(deck.id, selectedHistoryId)
      .then((snapshot) => {
        if (!isMounted) return;
        if (snapshot) {
          applyHistoricalDeckWithPaperUpgrade({
            ...deck,
            name: snapshot.name || deck.name,
            description: snapshot.description ?? deck.description,
            format: (snapshot.format as MTGFormat) || deck.format,
            commanderId: snapshot.commanderId ?? deck.commanderId,
            commanderName: snapshot.commanderName ?? deck.commanderName,
            commanderArtUrl: snapshot.commanderArtUrl ?? deck.commanderArtUrl,
            commanderColorIdentity: snapshot.commanderColorIdentity ?? deck.commanderColorIdentity,
            cards: snapshot.cards || [],
            updatedAt: snapshot.archivedAt || deck.updatedAt,
          });
        } else {
          setPriceRefreshMessage('Unable to load historical snapshot.');
          setTimeout(() => setPriceRefreshMessage(null), 3000);
          setSelectedHistoryId('current');
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error('Failed to fetch snapshot:', err);
        setSelectedHistoryId('current');
      })
      .finally(() => {
        if (isMounted) setIsHistoricalLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedHistoryId, deck.id, historyList]);

  const currentDeckCardCount = useMemo(() => {
    return (Array.isArray(deck?.cards) ? deck.cards : [])
      .filter((c) => c && (typeof c.category === 'string' ? c.category : 'main').toLowerCase() !== 'maybeboard')
      .reduce((sum, c) => sum + (c.quantity || 1), 0);
  }, [deck?.cards]);

  const hasLoadedSnapshotCards = (item?: DeckHistoryItem | null): boolean => {
    if (!item || !Array.isArray(item.cards)) return false;
    if (item.cards.length > 0) return true;
    const expected = item.cardCount ?? (item as any).totalCards;
    return expected === 0;
  };

  const historyChangeIndicators = useMemo(() => {
    const map = new Map<string, string>();
    for (let i = 0; i < historyList.length; i++) {
      const item = historyList[i];
      const key = item.id || item.historyId || `idx-${i}`;
      if (i === historyList.length - 1) {
        map.set(key, 'Initial');
      } else {
        const prevItem = historyList[i + 1];
        if (hasLoadedSnapshotCards(item) && hasLoadedSnapshotCards(prevItem)) {
          const metrics = getDeckCardListChangeMetrics(prevItem.cards, item.cards);
          map.set(key, formatDeckChangeIndicator(metrics));
        }
      }
    }
    return map;
  }, [historyList]);

  const currentVersionChangeIndicator = useMemo(() => {
    if (historyList.length === 0) return null;
    const latest = historyList[0];
    if (!hasLoadedSnapshotCards(latest)) return null;
    const metrics = getDeckCardListChangeMetrics(latest.cards, deck.cards || []);
    return formatDeckChangeIndicator(metrics);
  }, [historyList, deck.cards]);

  const formatIterationLabel = (
    item: DeckHistoryItem,
    idx?: number,
    includeChangeIndicator = true
  ): string => {
    const ts = parseTimestamp(item.archivedAt);
    const d = new Date(ts);
    const dateStr = !isNaN(d.getTime())
      ? d.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
      : `Iteration #${idx !== undefined ? historyList.length - idx : ''}`;
    const cardsSum = Array.isArray(item.cards) && item.cards.length > 0
      ? item.cards
          .filter((c) => (c.category || 'main').toLowerCase() !== 'maybeboard')
          .reduce((sum, c) => sum + (c.quantity || 1), 0)
      : undefined;
    const count = cardsSum ?? item.cardCount ?? (item as any).totalCards ?? 0;
    const prefix = idx !== undefined ? `Iteration #${historyList.length - idx} • ` : '';
    const baseLabel = `${prefix}${dateStr} (${count} cards)`;
    if (!includeChangeIndicator || idx === undefined) return baseLabel;
    const key = item.id || item.historyId || `idx-${idx}`;
    const indicator = historyChangeIndicators.get(key);
    return indicator ? `${baseLabel} • ${indicator}` : baseLabel;
  };

  const handleRestoreHistoricalIteration = async () => {
    if (!isHistoricalView || selectedHistoryId === 'current') return;
    const selectedItem = historyList.find((h) => (h.id || h.historyId) === selectedHistoryId || h.historyId === selectedHistoryId);
    const label = selectedItem ? formatIterationLabel(selectedItem) : 'this historical iteration';

    setConfirmState({
      isOpen: true,
      title: 'Restore Historical Version',
      message: `Are you sure you want to restore ${label}? This will replace your current deck list with this snapshot and commit it as your active version.`,
      confirmText: 'Restore Version',
      cancelText: 'Cancel',
      onConfirm: async () => {
        setConfirmState((prev) => ({ ...prev, isOpen: false }));
        try {
          setIsSaving(true);
          const restored = await DeckService.revertToIteration(deck.id, selectedHistoryId);
          if (restored) {
            onUpdateDeck(restored);
            setSelectedHistoryId('current');
            setHistoricalDeck(null);
            setHasUnsavedChanges(false);
            DeckService.setDeckHasUnsavedChanges(deck.id, false);
            await refreshHistory();
            setPriceRefreshMessage('Restored historical version successfully!');
            setTimeout(() => setPriceRefreshMessage(null), 3500);
          }
        } catch (err: any) {
          setPriceRefreshMessage('Failed to restore iteration: ' + (err.message || 'Error'));
          setTimeout(() => setPriceRefreshMessage(null), 4000);
        } finally {
          setIsSaving(false);
        }
      },
    });
  };

  const handleDeleteHistoricalIteration = (historyIdToDelete: string) => {
    if (!historyIdToDelete || historyIdToDelete === 'current') return;
    const targetItem = historyList.find((h) => (h.id || h.historyId) === historyIdToDelete || h.historyId === historyIdToDelete);
    const label = targetItem ? formatIterationLabel(targetItem) : 'this historical iteration';

    setConfirmState({
      isOpen: true,
      title: 'Delete Historical Snapshot',
      message: `Are you sure you want to permanently delete ${label}? This snapshot cannot be recovered.`,
      confirmText: 'Delete Permanently',
      cancelText: 'Cancel',
      onConfirm: async () => {
        try {
          const success = await DeckService.deleteDeckHistory(deck.id, historyIdToDelete);
          if (success) {
            // Keep the same deck open and just display the current live version
            setSelectedHistoryId('current');
            setHistoricalDeck(null);
            setShowCompareModal(false);
            await refreshHistory();
            setPriceRefreshMessage('Historical snapshot deleted. Displaying current live version.');
            setTimeout(() => setPriceRefreshMessage(null), 3000);
          } else {
            setPriceRefreshMessage('Failed to delete historical snapshot.');
            setTimeout(() => setPriceRefreshMessage(null), 3000);
          }
        } catch (err: any) {
          setPriceRefreshMessage('Error deleting snapshot: ' + (err.message || 'Error'));
          setTimeout(() => setPriceRefreshMessage(null), 3000);
        }
      },
    });
  };

  const handleSyncMtgNexus = async () => {
    const targetNexusUrl = nexusUrl.trim() || deck.mtgNexusEditThreadUrl || '';
    if (!targetNexusUrl) return;

    setIsNexusSyncing(true);
    try {
      let textToCopy = '';
      try {
        textToCopy = await DeckService.createDeckList(activeDeck);
      } catch {
        textToCopy = generateExportContent('bbcode', activeDeck);
      }

      if (textToCopy) {
        await navigator.clipboard.writeText(textToCopy);
      }

      const targetUrl = resolveMtgNexusEditUrl(targetNexusUrl);
      window.open(targetUrl, '_blank', 'noopener');
      setNexusSyncToast('BBCode copied to clipboard! Opening MTGNexus...');
      setTimeout(() => setNexusSyncToast(null), 3500);
    } catch (err) {
      console.error('Failed to automated sync with MTGNexus:', err);
      const targetUrl = resolveMtgNexusEditUrl(targetNexusUrl);
      window.open(targetUrl, '_blank', 'noopener');
    } finally {
      setIsNexusSyncing(false);
    }
  };

  const handleDropOnCategory = (e: React.DragEvent, targetCategory: DeckCategory) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverCategory(null);
    const cardId = e.dataTransfer.getData('text/plain') || draggedCardId;
    setDraggedCardId(null);
    if (!cardId) return;

    const card = (Array.isArray(deck?.cards) ? deck.cards : []).find((c) => c && c.id === cardId);
    if (!card) return;

    if (card.category === targetCategory) return;

    handleChangeCardCategory(cardId, targetCategory);
    if (targetCategory !== 'commander') {
      setPriceRefreshMessage(`Moved "${card.name}" to ${targetCategory.charAt(0).toUpperCase() + targetCategory.slice(1)}`);
      setTimeout(() => setPriceRefreshMessage(null), 3000);
    }
  };

  const stats = calculateDeckStats(activeDeck, statsScope);

  // Commander calculations
  const commanderCards = (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).filter((c) => c && c.category === 'commander');
  const firstCmdrPartnerInfo = commanderCards.length === 1 ? getCardPartnerInfo(commanderCards[0]) : null;
  const commanderName = commanderCards.length > 1
    ? commanderCards.map((c) => c.name).join(' // ')
    : commanderCards[0]?.name || deck.commanderName;
  const isCommanderDeck = (typeof deck?.format === 'string' ? deck.format : (typeof format === 'string' ? format : '')).toLowerCase() === 'commander' || commanderCards.length > 0;

  const deckColorIdentity = useMemo(() => {
    const cmdrCards = (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).filter((c) => c && c.category === 'commander');
    if (cmdrCards.length > 0) {
      const pips: string[] = [];
      cmdrCards.forEach((c) => {
        const cols = (c.color_identity || c.colors || []) as unknown[];
        cols.forEach((col) => { if (typeof col === 'string') pips.push(col); });
      });
      if (pips.length > 0) return sortWUBRG(Array.from(new Set(pips)));
    }
    if (activeDeck.commanderColorIdentity && activeDeck.commanderColorIdentity.length > 0) {
      return sortWUBRG(activeDeck.commanderColorIdentity);
    }
    return [];
  }, [activeDeck.cards, activeDeck.commanderColorIdentity]);

  const handleUpdateDeckNameToCommander = () => {
    if (!commanderName) return;
    setTitle(commanderName);
    onUpdateDeck({
      ...deck,
      name: commanderName,
      updatedAt: Date.now(),
    });
    setHasUnsavedChanges(true);
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
    setPriceRefreshMessage(`Deck name updated to "${commanderName}"`);
    setTimeout(() => setPriceRefreshMessage(null), 3000);
  };

  const handleSaveInfo = () => {
    const updated: Deck = {
      ...deck,
      name: title.trim() || 'Untitled Deck',
      description: description.trim(),
      format,
      mtgNexusEditThreadUrl: nexusUrl.trim() || undefined,
    };
    onUpdateDeck(updated);
    setIsEditingTitle(false);
    setHasUnsavedChanges(true);
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
  };

  const handleUpdateCardQuantity = (cardId: string, delta: number) => {
    const existingCards = [...(Array.isArray(deck?.cards) ? deck.cards.filter(Boolean) : [])];
    const idx = existingCards.findIndex((c) => c.id === cardId);
    if (idx === -1) return;

    const newQty = existingCards[idx].quantity + delta;

    // Commanders and singleton deck cards in Commander cannot exceed quantity 1
    if (existingCards[idx].category === 'commander' && delta > 0 && newQty > 1) {
      setPriceRefreshMessage('Commander cards cannot have a quantity greater than 1.');
      setTimeout(() => setPriceRefreshMessage(null), 3000);
      return;
    }

    if (isCommanderDeck && !canHaveAnyNumberOfCopies(existingCards[idx]) && delta > 0) {
      const cleanName = String(existingCards[idx]?.name || '').split(' // ')[0].trim().toLowerCase();
      const totalCopies = existingCards
        .filter((c) => String(c?.name || '').split(' // ')[0].trim().toLowerCase() === cleanName)
        .reduce((sum, c) => sum + c.quantity, 0);
      if (totalCopies + delta > 1) {
        setPriceRefreshMessage(`In Commander format, "${existingCards[idx].name}" is limited to 1 copy across all boards.`);
        setTimeout(() => setPriceRefreshMessage(null), 3000);
        return;
      }
    }

    if (newQty <= 0) {
      existingCards.splice(idx, 1);
    } else {
      existingCards[idx] = { ...existingCards[idx], quantity: newQty };
    }

    // Recompute commander metadata if a commander was removed
    const remainingCmdrs = existingCards.filter((c) => c.category === 'commander');
    const newCommanderName = remainingCmdrs.length > 1
      ? remainingCmdrs.map((c) => c.name).join(' // ')
      : remainingCmdrs[0]?.name;
    const newCommanderArt = remainingCmdrs[0]?.imageUrl;
    const newCover = remainingCmdrs[0]?.imageUrl || existingCards[0]?.imageUrl;
    const newCommanderId = remainingCmdrs[0]?.scryfallId;
    const newCommanderColorIdentity = remainingCmdrs.length > 1
      ? Array.from(new Set(remainingCmdrs.flatMap((c) => c.color_identity || [])))
      : remainingCmdrs[0]?.color_identity || [];

    onUpdateDeck({
      ...deck,
      cards: existingCards,
      commanderName: newCommanderName,
      commanderArtUrl: newCommanderArt,
      commanderId: newCommanderId,
      commanderColorIdentity: newCommanderColorIdentity,
      coverCardUrl: newCover,
      updatedAt: Date.now(),
    });
    setHasUnsavedChanges(true);
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
  };

  const handleToggleCardFoil = (cardId: string) => {
    const existingCards = [...deck.cards];
    const idx = existingCards.findIndex((c) => c.id === cardId);
    if (idx === -1) return;

    existingCards[idx] = {
      ...existingCards[idx],
      isFoil: !existingCards[idx].isFoil,
    };

    onUpdateDeck({
      ...deck,
      cards: existingCards,
      updatedAt: Date.now(),
    });
    setHasUnsavedChanges(true);
  };

  const handleChangeCardCategory = (cardId: string, newCategory: DeckCategory) => {
    const existingCards = [...deck.cards];
    const idx = existingCards.findIndex((c) => c.id === cardId);
    if (idx === -1) return;

    if (newCategory === 'commander') {
      const currentCmdrs = existingCards.filter((c) => c.category === 'commander' && c.id !== cardId);
      const partnerCheck = canAssignCardAsPartner(existingCards[idx], currentCmdrs);
      if (partnerCheck.canAssign) {
        handleAssignAsPartner(cardId);
        return;
      }
      const swapCheck = canSwapCardAsCommander(existingCards[idx], currentCmdrs);
      if (swapCheck.canSwap) {
        handleAssignAsCommander(cardId);
        return;
      }
      setPriceRefreshMessage(swapCheck.reason || 'Card cannot be assigned as Commander.');
      setTimeout(() => setPriceRefreshMessage(null), 3500);
      return;
    }

    existingCards[idx] = {
      ...existingCards[idx],
      category: newCategory,
    };

    // Update commander metadata
    const updatedCmdrs = existingCards.filter((c) => c.category === 'commander');
    const newCommanderName = updatedCmdrs.length > 1
      ? updatedCmdrs.map((c) => c.name).join(' // ')
      : updatedCmdrs[0]?.name;
    const newCommanderArt = updatedCmdrs[0]?.imageUrl || deck.commanderArtUrl;
    const newCover = updatedCmdrs[0]?.imageUrl || deck.coverCardUrl;
    const newCommanderId = updatedCmdrs[0]?.scryfallId;
    const newCommanderColorIdentity = updatedCmdrs.length > 1
      ? Array.from(new Set(updatedCmdrs.flatMap((c) => c.color_identity || [])))
      : updatedCmdrs[0]?.color_identity || [];

    onUpdateDeck({
      ...deck,
      cards: existingCards,
      commanderName: newCommanderName,
      commanderArtUrl: newCommanderArt,
      commanderId: newCommanderId,
      commanderColorIdentity: newCommanderColorIdentity,
      coverCardUrl: newCover,
      updatedAt: Date.now(),
    });
    setHasUnsavedChanges(true);
  };

  const handleRemoveCard = (cardId: string) => {
    const removedCard = deck.cards.find((c) => c.id === cardId);
    const removedIndex = deck.cards.findIndex((c) => c.id === cardId);
    const filtered = deck.cards.filter((c) => c.id !== cardId);
    const updatedCmdrs = filtered.filter((c) => c.category === 'commander');
    const newCommanderName = updatedCmdrs.length > 1
      ? updatedCmdrs.map((c) => c.name).join(' // ')
      : updatedCmdrs[0]?.name;
    const newCommanderArt = updatedCmdrs[0]?.imageUrl;
    const newCover = updatedCmdrs[0]?.imageUrl || filtered[0]?.imageUrl;
    const newCommanderId = updatedCmdrs[0]?.scryfallId;
    const newCommanderColorIdentity = updatedCmdrs.length > 1
      ? Array.from(new Set(updatedCmdrs.flatMap((c) => c.color_identity || [])))
      : updatedCmdrs[0]?.color_identity || [];

    onUpdateDeck({
      ...deck,
      cards: filtered,
      commanderName: newCommanderName,
      commanderArtUrl: newCommanderArt,
      commanderId: newCommanderId,
      commanderColorIdentity: newCommanderColorIdentity,
      coverCardUrl: newCover,
      updatedAt: Date.now(),
    });
    setHasUnsavedChanges(true);
    DeckService.setDeckHasUnsavedChanges(deck.id, true);

    if (removedCard && onShowToast) {
      const targetDeckId = deck.id;
      onShowToast(
        `Removed ${removedCard.quantity > 1 ? `${removedCard.quantity}x ` : ''}"${removedCard.name}" from deck`,
        'info',
        'Undo',
        () => {
          const latestDeck = DeckService.getLocalDecks().find((d) => d.id === targetDeckId) || deck;
          if (!latestDeck || latestDeck.cards.some((c) => c.id === removedCard.id)) return;
          const restoredCards = [...latestDeck.cards];
          const insertAt = Math.min(Math.max(0, removedIndex), restoredCards.length);
          restoredCards.splice(insertAt, 0, removedCard);
          const restoredCmdrs = restoredCards.filter((c) => c.category === 'commander');
          onUpdateDeck({
            ...latestDeck,
            cards: restoredCards,
            commanderName:
              restoredCmdrs.length > 1
                ? restoredCmdrs.map((c) => c.name).join(' // ')
                : restoredCmdrs[0]?.name || latestDeck.commanderName,
            commanderArtUrl: restoredCmdrs[0]?.imageUrl || latestDeck.commanderArtUrl,
            commanderId: restoredCmdrs[0]?.scryfallId || latestDeck.commanderId,
            commanderColorIdentity:
              restoredCmdrs.length > 1
                ? Array.from(new Set(restoredCmdrs.flatMap((c) => c.color_identity || [])))
                : restoredCmdrs[0]?.color_identity || latestDeck.commanderColorIdentity,
            coverCardUrl: restoredCmdrs[0]?.imageUrl || restoredCards[0]?.imageUrl || latestDeck.coverCardUrl,
            updatedAt: Date.now(),
          });
        }
      );
    }
  };

  const handleAssignAsCommander = (cardId: string) => {
    const existingCards = [...deck.cards];
    const idx = existingCards.findIndex((c) => c.id === cardId);
    if (idx === -1) return;
    const targetCard = existingCards[idx];
    const currentCmdrs = existingCards.filter((c) => c.category === 'commander' && c.id !== cardId);

    const swapCheck = canSwapCardAsCommander(targetCard, currentCmdrs);
    if (!swapCheck.canSwap) {
      setPriceRefreshMessage(swapCheck.reason || 'Card cannot be assigned as Commander.');
      setTimeout(() => setPriceRefreshMessage(null), 3500);
      return;
    }

    if (swapCheck.swapMode === 'replace_partner_0' && currentCmdrs[0]) {
      const replaceId = currentCmdrs[0].id;
      for (let i = 0; i < existingCards.length; i++) {
        if (existingCards[i].id === replaceId) {
          existingCards[i] = { ...existingCards[i], category: 'main' };
        }
      }
    } else if (swapCheck.swapMode === 'replace_partner_1' && currentCmdrs[1]) {
      const replaceId = currentCmdrs[1].id;
      for (let i = 0; i < existingCards.length; i++) {
        if (existingCards[i].id === replaceId) {
          existingCards[i] = { ...existingCards[i], category: 'main' };
        }
      }
    } else {
      // Demote any existing commanders to 'main'
      for (let i = 0; i < existingCards.length; i++) {
        if (existingCards[i].category === 'commander' && existingCards[i].id !== cardId) {
          existingCards[i] = { ...existingCards[i], category: 'main' };
        }
      }
    }

    // Promote target card to commander (quantity capped at 1)
    existingCards[idx] = {
      ...targetCard,
      category: 'commander',
      quantity: 1,
    };

    const updatedCmdrs = existingCards.filter((c) => c.category === 'commander');
    const combinedIdentity = sortWUBRG(
      Array.from(new Set(updatedCmdrs.flatMap((c) => getResolvedCardColorIdentity(c))))
    );
    const primaryCmdr = updatedCmdrs[0] || targetCard;

    const updatedDeck: Deck = {
      ...deck,
      format: 'commander',
      cards: existingCards,
      commanderName: updatedCmdrs.length > 1
        ? updatedCmdrs.map((c) => c.name).join(' // ')
        : primaryCmdr.name,
      commanderArtUrl: primaryCmdr.imageUrl || deck.commanderArtUrl,
      commanderId: primaryCmdr.scryfallId,
      commanderColorIdentity: combinedIdentity,
      coverCardUrl: primaryCmdr.imageUrl || deck.coverCardUrl,
      updatedAt: Date.now(),
    };

    setFormat('commander');
    onUpdateDeck(updatedDeck);
    setHasUnsavedChanges(true);
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
    const swapMsg =
      (swapCheck.swapMode === 'replace_partner_0' || swapCheck.swapMode === 'replace_partner_1') &&
      swapCheck.replacedCommanderName
        ? `Swapped "${targetCard.name}" in for "${swapCheck.replacedCommanderName}".`
        : `Assigned "${targetCard.name}" as Commander.`;
    setPriceRefreshMessage(swapMsg);
    setTimeout(() => setPriceRefreshMessage(null), 3000);
  };

  const handleAssignAsPartner = (cardId: string) => {
    const existingCards = [...deck.cards];
    const idx = existingCards.findIndex((c) => c.id === cardId);
    if (idx === -1) return;
    const targetCard = existingCards[idx];
    const currentCmdrs = existingCards.filter((c) => c.category === 'commander' && c.id !== cardId);

    const partnerCheck = canAssignCardAsPartner(targetCard, currentCmdrs);
    if (!partnerCheck.canAssign) {
      setPriceRefreshMessage(partnerCheck.reason || 'These cards cannot partner together.');
      setTimeout(() => setPriceRefreshMessage(null), 3500);
      return;
    }

    existingCards[idx] = {
      ...targetCard,
      category: 'commander',
      quantity: 1,
    };

    const updatedCmdrs = [currentCmdrs[0], existingCards[idx]];
    const combinedIdentity = sortWUBRG(
      Array.from(new Set(updatedCmdrs.flatMap((c) => getResolvedCardColorIdentity(c))))
    );

    const updatedDeck: Deck = {
      ...deck,
      format: 'commander',
      cards: existingCards,
      commanderName: updatedCmdrs.map((c) => c.name).join(' // '),
      commanderArtUrl: currentCmdrs[0]?.imageUrl || targetCard.imageUrl || deck.commanderArtUrl,
      commanderId: currentCmdrs[0]?.scryfallId || targetCard.scryfallId,
      commanderColorIdentity: combinedIdentity,
      updatedAt: Date.now(),
    };

    setFormat('commander');
    onUpdateDeck(updatedDeck);
    setHasUnsavedChanges(true);
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
    setPriceRefreshMessage(`Assigned "${targetCard.name}" as Partner Commander.`);
    setTimeout(() => setPriceRefreshMessage(null), 3000);
  };

  const handleLivePriceRefresh = async () => {
    setIsRefreshingPrices(true);
    setPriceRefreshMessage(null);
    try {
      const updated = await DeckService.refreshDeckPrices(deck);
      onUpdateDeck(updated);
      setPriceRefreshMessage('Prices updated live from database!');
      setTimeout(() => setPriceRefreshMessage(null), 3000);
    } catch (e: any) {
      setPriceRefreshMessage('Price refresh failed: ' + (e.message || 'Error'));
    } finally {
      setIsRefreshingPrices(false);
    }
  };

  const handleOverwriteDeck = async (overwrittenDeck: Deck, originalTargetDeck?: Deck) => {
    // 1. Gather the current state of the existing deck before overwriting
    const existingDeckToArchive: Deck = originalTargetDeck || {
      ...deck,
      name: title,
      description: description,
      format: format,
      updatedAt: Date.now(),
    };

    // 2. Only pre-save the existing deck if it has unsaved local modifications
    if (DeckService.hasDeckAnyChanges(existingDeckToArchive)) {
      if (onSaveDeck) {
        await onSaveDeck(existingDeckToArchive);
      } else {
        await DeckService.saveDeck(existingDeckToArchive);
      }
    }

    // 3. Now save the newly imported overwritten deck, which replaces the current deck in DB
    // and triggers the backend to snapshot the existing deck in history (if card list changed)
    if (onSaveDeck) {
      await onSaveDeck(overwrittenDeck);
    } else {
      await DeckService.saveDeck(overwrittenDeck);
    }

    // 4. Update the editor state to reflect the newly imported deck
    onUpdateDeck(overwrittenDeck);
    setTitle(overwrittenDeck.name);
    setFormat(overwrittenDeck.format);
    setDescription(overwrittenDeck.description || '');
    setHasUnsavedChanges(false);
    DeckService.setDeckHasUnsavedChanges(overwrittenDeck.id, false);

    // 5. Refresh and deduplicate history list so comparison and rollback stay clean
    try {
      const { history: updatedHistory } = await DeckService.cleanupDuplicateDeckHistory(overwrittenDeck.id);
      setHistoryList(updatedHistory || []);
    } catch (e) {
      console.warn('Failed to refresh deck history after overwrite:', e);
    }

    setPriceRefreshMessage(`Deck "${overwrittenDeck.name}" overwritten with ${overwrittenDeck.cards.reduce((s, c) => s + c.quantity, 0)} cards! Existing deck saved to history.`);
    setTimeout(() => setPriceRefreshMessage(null), 3500);
  };

  // Import handlers
  const handleImportAsNewDeck = async (newDeck: Deck, shouldSaveCurrentDeck: boolean) => {
    if (shouldSaveCurrentDeck) {
      onUpdateDeck({ ...deck, updatedAt: Date.now() });
    }
    if (onImportAsNewDeckProp) {
      await onImportAsNewDeckProp(newDeck, shouldSaveCurrentDeck);
    }
  };

  const handleAppendCardsToDeck = async (cardsToAdd: DeckCard[]) => {
    let validCardsToAdd = cardsToAdd;
    if (deck.format === 'commander') {
      const cmdrInfo = getDeckCommander(deck);
      const cmdrColors = cmdrInfo.colorIdentity.length > 0
        ? cmdrInfo.colorIdentity
        : (deck.commanderColorIdentity && deck.commanderColorIdentity.length > 0 ? sortWUBRG(deck.commanderColorIdentity) : []);
      if (cmdrColors.length > 0) {
        const filtered = cardsToAdd.filter((card) => {
          if (card.category === 'commander') return true;
          return isCardLegalInCommander(card, cmdrColors, { allowBanned: true }).isLegal;
        });
        const skippedCount = cardsToAdd.length - filtered.length;
        if (skippedCount > 0) {
          setPriceRefreshMessage(`Filtered out ${skippedCount} card(s) outside commander color identity (${cmdrColors.join('') || 'C'})`);
          setTimeout(() => setPriceRefreshMessage(null), 4000);
        }
        validCardsToAdd = filtered;
      }
    }

    if (validCardsToAdd.length === 0) return;

    // Determine gamechanger status and category immediately from API property/cache on card objects
    const preparedCards = validCardsToAdd.map((card) => {
      const isGc = isCardGamechanger(card);
      const gcCategory = getCardGamechangerCategory(card);
      return {
        ...card,
        isGamechanger: isGc,
        game_changer: isGc,
        is_game_changer: isGc,
        isGameChanger: isGc,
        IsGameChanger: isGc,
        game_changer_category: gcCategory,
        gameChangerCategory: gcCategory,
      };
    });

    const currentCards = [...deck.cards];
    for (const card of preparedCards) {
      const existingIdx = currentCards.findIndex(
        (c) => (typeof c?.name === 'string' ? c.name : '').toLowerCase() === (typeof card?.name === 'string' ? card.name : '').toLowerCase() && c.category === card.category
      );
      if (existingIdx >= 0) {
        currentCards[existingIdx].quantity += card.quantity;
      } else {
        currentCards.push(card);
      }
    }
    const updatedDeck = {
      ...deck,
      cards: currentCards,
      updatedAt: Date.now(),
    };
    onUpdateDeck(updatedDeck);
    setHasUnsavedChanges(true);
    setPriceRefreshMessage(`Added ${cardsToAdd.reduce((s, c) => s + c.quantity, 0)} cards to deck`);
    setTimeout(() => setPriceRefreshMessage(null), 3500);
  };

  const handleAddCardFromCompare = (cardName: string, cardData?: DeckCard) => {
    // Explicitly guarantee we are operating on the live current deck, not a historical iteration
    if (selectedHistoryId !== 'current') {
      setSelectedHistoryId('current');
      setHistoricalDeck(null);
    }

    if (deck.format === 'commander' && cardData && cardData.category !== 'commander') {
      const cmdrInfo = getDeckCommander(deck);
      const cmdrColors = cmdrInfo.colorIdentity.length > 0
        ? cmdrInfo.colorIdentity
        : (deck.commanderColorIdentity && deck.commanderColorIdentity.length > 0 ? sortWUBRG(deck.commanderColorIdentity) : []);
      if (cmdrColors.length > 0) {
        const legality = isCardLegalInCommander(cardData, cmdrColors, { allowBanned: true });
        if (!legality.isLegal) {
          setPriceRefreshMessage(`"${cardName}" is outside Commander color identity (${cmdrColors.join('') || 'C'}).`);
          setTimeout(() => setPriceRefreshMessage(null), 3500);
          return;
        }
      }
    }

    const safeCardName = typeof cardName === 'string' ? cardName : '';
    const existing = deck.cards.find(
      (c) => (typeof c?.name === 'string' ? c.name : '').toLowerCase() === safeCardName.toLowerCase()
    );
    if (existing) {
      handleUpdateCardQuantity(existing.id, 1);
    } else if (cardData) {
      const isGc = isCardGamechanger(cardData);
      const gcCategory = getCardGamechangerCategory(cardData);
      const newCard: DeckCard = {
        ...cardData,
        id: `deckcard-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        quantity: 1,
        category: cardData.category || 'main',
        isGamechanger: isGc,
        game_changer: isGc,
        is_game_changer: isGc,
        isGameChanger: isGc,
        IsGameChanger: isGc,
        game_changer_category: gcCategory,
        gameChangerCategory: gcCategory,
      };
      handleAppendCardsToDeck([newCard]);
    } else {
      const newCard: DeckCard = {
        id: `deckcard-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
        scryfallId: '',
        name: cardName,
        set: '',
        cmc: 0,
        type_line: 'Card',
        quantity: 1,
        category: 'main',
        isGamechanger: false,
        game_changer: false,
        is_game_changer: false,
        isGameChanger: false,
        IsGameChanger: false,
      };
      handleAppendCardsToDeck([newCard]);
    }
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
  };

  const handleRemoveCardFromCompare = (cardName: string) => {
    // Explicitly guarantee we are operating on the live current deck, not a historical iteration
    if (selectedHistoryId !== 'current') {
      setSelectedHistoryId('current');
      setHistoricalDeck(null);
    }

    const safeCardName = typeof cardName === 'string' ? cardName : '';
    const existing = deck.cards.find(
      (c) => (typeof c?.name === 'string' ? c.name : '').toLowerCase() === safeCardName.toLowerCase()
    );
    if (!existing) return;
    if (existing.quantity > 1) {
      handleUpdateCardQuantity(existing.id, -1);
    } else {
      handleRemoveCard(existing.id);
    }
    DeckService.setDeckHasUnsavedChanges(deck.id, true);
  };

  // Return back to deck list
  const handleBack = () => {
    if (hasUnsavedChanges) {
      setConfirmState({
        isOpen: true,
        title: 'Unsaved Changes',
        message: 'You have unsaved changes in this deck session. Would you like to save them before leaving?',
        confirmText: 'Save & Exit',
        cancelText: 'Discard & Exit',
        onConfirm: async () => {
          await handleSave();
          onBack();
        },
        onCancel: () => {
          setHasUnsavedChanges(false);
          DeckService.revertDeck(deck.id);
          onBack();
        },
      });
      return;
    }
    onBack();
  };

  // Group cards for the current view
  const sortCards = (cards: DeckCard[]) => {
    return [...cards].sort((a, b) => {
      const nameA = getCardNames(a).actualName || a.printed_name || a.name || '';
      const nameB = getCardNames(b).actualName || b.printed_name || b.name || '';

      if (sortCardsBy === 'category') {
        const catA = getCardCategorySortOrder(a);
        const catB = getCardCategorySortOrder(b);
        if (catA !== catB) return catA - catB;
        // When sorting by category, sort them by actual name within the category
        return nameA.localeCompare(nameB);
      }
      if (sortCardsBy === 'price') {
        const priceA = getCardUnitPrice(a);
        const priceB = getCardUnitPrice(b);
        if (priceA !== priceB) return priceB - priceA; // Highest price first
        return nameA.localeCompare(nameB);
      }
      if (sortCardsBy === 'cmc') {
        const cmcA = a.cmc || 0;
        const cmcB = b.cmc || 0;
        if (cmcA !== cmcB) return cmcA - cmcB;
        // Secondary sort by color rank
        const rankA = getCardColorCategoryRank(a);
        const rankB = getCardColorCategoryRank(b);
        if (rankA !== rankB) return rankA - rankB;
        // Tertiary sort by actual name
        return nameA.localeCompare(nameB);
      }
      if (sortCardsBy === 'color') {
        return compareCardsByColor(a, b);
      }
      return nameA.localeCompare(nameB);
    });
  };

  const matchesCardFilter = (c: DeckCard) => {
    if (cardFilterQuery.trim()) {
      if (!matchesScryfallTextSearch(c, cardFilterQuery)) {
        return false;
      }
    }

    if (ownershipFilter === 'owned') {
      const inCol = getCardOwnedQuantity(c);
      return inCol > 0;
    }

    if (ownershipFilter === 'unowned') {
      const inCol = getCardOwnedQuantity(c);
      return inCol < (c.quantity || 1);
    }

    if (ownershipFilter === 'in-use') {
      const canonicalName = getCardNames(c).oracleName || c.name;
      const cleanName = normalizeCardQuotes((typeof canonicalName === 'string' ? canonicalName : '').split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '')).trim().toLowerCase();
      const inCol = getCardOwnedQuantity(c);
      const cross = crossDeckUsageMap.get(cleanName);
      return !canHaveAnyNumberOfCopies(c) && inCol > 0 && Boolean(cross && cross.totalUsed > inCol);
    }

    return true;
  };

  // Main cards include all mainboard cards; commanders are kept separate in their own panel at the top
  const safeActiveCards = (Array.isArray(activeDeck?.cards) ? activeDeck.cards : []).filter(Boolean);
  const rawMainCards = sortCards(safeActiveCards.filter((c) => c.category === 'main'));
  const rawSideCards = sortCards(safeActiveCards.filter((c) => c.category === 'sideboard'));
  const rawMaybeCards = sortCards(safeActiveCards.filter((c) => c.category === 'maybeboard'));

  const mainCards = rawMainCards.filter(matchesCardFilter);
  const sideCards = rawSideCards.filter(matchesCardFilter);
  const maybeCards = rawMaybeCards.filter(matchesCardFilter);

  const canShowAssignPartnerButton = (c: DeckCard) => {
    if (!isCommanderDeck) return false;
    return canAssignCardAsPartner(c, commanderCards).canAssign;
  };

  const canShowAssignCommanderButton = (c: DeckCard) => {
    return canSwapCardAsCommander(c, commanderCards).canSwap;
  };

  // Subgroup mainboard cards by Type (with cards sorted alphabetically by name within each category)
  const groupCardsByType = (cards: DeckCard[]) => {
    const groups: Record<string, DeckCard[]> = {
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

    cards.forEach((c) => {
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
      if (!t && c.name && isBasicLandName(c.name)) {
        t = 'basic land';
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
    });

    // Ensure all cards within each type category are sorted by actual name
    Object.keys(groups).forEach((key) => {
      groups[key].sort((a, b) => {
        const nameA = getCardNames(a).actualName || a.printed_name || a.name || '';
        const nameB = getCardNames(b).actualName || b.printed_name || b.name || '';
        return nameA.localeCompare(nameB);
      });
    });

    return groups;
  };

  const groupedMain = groupCardsByType(mainCards);
  const activePileCardsForCategoryGrid =
    activeCategoryTab === 'sideboard'
      ? sideCards
      : activeCategoryTab === 'maybeboard'
      ? maybeCards
      : mainCards;
  const groupedActivePile = activeCategoryTab === 'main' ? groupedMain : groupCardsByType(activePileCardsForCategoryGrid);
  const activePileGridTotalCards =
    activePileCardsForCategoryGrid.reduce((s, c) => s + (c.quantity || 1), 0) +
    (activeCategoryTab === 'main' ? commanderCards.reduce((s, c) => s + (c.quantity || 1), 0) : 0);
  const activePileGridTotalPrice =
    activePileCardsForCategoryGrid.reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * (c.quantity || 1)), 0) +
    (activeCategoryTab === 'main'
      ? commanderCards.reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * (c.quantity || 1)), 0)
      : 0);

  // Available categories for Category Grid view — strictly limited to the active pile (Main, Sideboard, or Maybeboard)
  const availableCategories = [
    {
      id: 'creatures',
      title: 'Creatures',
      icon: <Swords className="w-4 h-4 text-emerald-400" />,
      cards: groupedActivePile['Creatures'],
      totalQty: groupedActivePile['Creatures'].reduce((s, c) => s + c.quantity, 0),
      totalPrice: groupedActivePile['Creatures'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
    },
    {
      id: 'planeswalkers',
      title: 'Planeswalkers',
      icon: <Sparkles className="w-4 h-4 text-violet-400" />,
      cards: groupedActivePile['Planeswalkers'],
      totalQty: groupedActivePile['Planeswalkers'].reduce((s, c) => s + c.quantity, 0),
      totalPrice: groupedActivePile['Planeswalkers'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
    },
    {
      id: 'instants',
      title: 'Instants',
      icon: <Zap className="w-4 h-4 text-sky-400" />,
      cards: groupedActivePile['Instants'],
      totalQty: groupedActivePile['Instants'].reduce((s, c) => s + c.quantity, 0),
      totalPrice: groupedActivePile['Instants'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
    },
    {
      id: 'sorceries',
      title: 'Sorceries',
      icon: <Flame className="w-4 h-4 text-amber-400" />,
      cards: groupedActivePile['Sorceries'],
      totalQty: groupedActivePile['Sorceries'].reduce((s, c) => s + c.quantity, 0),
      totalPrice: groupedActivePile['Sorceries'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
    },
    {
      id: 'artifacts',
      title: 'Artifacts',
      icon: <Shield className="w-4 h-4 text-teal-400" />,
      cards: groupedActivePile['Artifacts'],
      totalQty: groupedActivePile['Artifacts'].reduce((s, c) => s + c.quantity, 0),
      totalPrice: groupedActivePile['Artifacts'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
    },
    {
      id: 'enchantments',
      title: 'Enchantments',
      icon: <Bookmark className="w-4 h-4 text-purple-400" />,
      cards: groupedActivePile['Enchantments'],
      totalQty: groupedActivePile['Enchantments'].reduce((s, c) => s + c.quantity, 0),
      totalPrice: groupedActivePile['Enchantments'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
    },
    ...(groupedActivePile['Battles'].length > 0
      ? [{
          id: 'battles',
          title: 'Battles',
          icon: <ShieldAlert className="w-4 h-4 text-rose-400" />,
          cards: groupedActivePile['Battles'],
          totalQty: groupedActivePile['Battles'].reduce((s, c) => s + c.quantity, 0),
          totalPrice: groupedActivePile['Battles'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
        }]
      : []),
    ...((groupedActivePile['Conspiracies'] || []).length > 0
      ? [{
          id: 'conspiracies',
          title: 'Conspiracies',
          icon: <Scroll className="w-4 h-4 text-orange-400" />,
          cards: groupedActivePile['Conspiracies'],
          totalQty: groupedActivePile['Conspiracies'].reduce((s, c) => s + c.quantity, 0),
          totalPrice: groupedActivePile['Conspiracies'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
        }]
      : []),
    {
      id: 'lands',
      title: 'Lands',
      icon: <Mountain className="w-4 h-4 text-fuchsia-600" />,
      cards: groupedActivePile['Lands'],
      totalQty: groupedActivePile['Lands'].reduce((s, c) => s + c.quantity, 0),
      totalPrice: groupedActivePile['Lands'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
    },
    ...(groupedActivePile['Other'].length > 0
      ? [{
          id: 'other',
          title: 'Other Cards',
          icon: <Layers className="w-4 h-4 text-slate-400" />,
          cards: groupedActivePile['Other'],
          totalQty: groupedActivePile['Other'].reduce((s, c) => s + c.quantity, 0),
          totalPrice: groupedActivePile['Other'].reduce((s, c) => s + ((c.isFoil && c.priceUsdFoil ? c.priceUsdFoil : c.priceUsd || 0) * c.quantity), 0),
        }]
      : []),
  ];

  const toScryfallCard = (card: DeckCard): ScryfallCard => ({
    id: card.scryfallId,
    deckCardId: card.id,
    name: card.name,
    printed_name: card.printed_name || card.printedName,
    flavor_name: card.flavor_name || card.flavorName,
    set: card.set,
    collector_number: card.collector_number || card.collectorNumber || '',
    cmc: card.cmc,
    mana_cost: card.mana_cost,
    type_line: card.type_line,
    rarity: card.rarity || 'common',
    color_identity: card.color_identity || [],
    legalities: {},
    prices: { usd: card.priceUsd?.toString(), usd_foil: card.priceUsdFoil?.toString() },
    image_uris: {
      small: card.imageUrl,
      normal: card.imageUrl,
      large: card.imageUrl,
      art_crop: card.imageUrl,
    },
    imageUrl: card.imageUrl,
    backImageUrl: getCardBackImageUrl(card) || card.backImageUrl,
    layout: (card as any).layout,
    card_faces: (card as any).card_faces,
    scryfallId: card.scryfallId,
    set_name: card.set_name || '',
    finishes: card.finishes,
    frame_effects: card.frame_effects,
    promo_types: card.promo_types,
    foil: card.foil,
    nonfoil: card.nonfoil,
    isFoil: card.isFoil,
  } as any);

  const renderCommanderPanel = () => {
    if (!isCommanderDeck && commanderCards.length === 0) return null;

    const totalCommanderPrice = commanderCards.reduce(
      (s, c) => s + (getCardUnitPrice(c) * c.quantity),
      0
    );

    const canShowAddPartner = commanderCards.length === 0 || (commanderCards.length === 1 && Boolean(firstCmdrPartnerInfo?.canHavePartner));

    return (
      <div className="bg-slate-900 border border-fuchsia-500/40 rounded-2xl overflow-hidden shadow-xl shadow-fuchsia-500/5 mb-4">
        <div className="p-3.5 bg-gradient-to-r from-fuchsia-950/70 via-slate-950/80 to-slate-950/80 border-b border-fuchsia-500/30 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-fuchsia-500/20 text-fuchsia-400 border border-fuchsia-500/30 shrink-0">
              <Crown className="w-4 h-4 text-fuchsia-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold text-fuchsia-200 tracking-wide uppercase">
                  {commanderCards.length > 1 ? 'Commanders (Partner / Background)' : 'Commander'}
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-fuchsia-950 text-[10px] font-mono text-fuchsia-300 border border-fuchsia-500/40 font-bold">
                  {commanderCards.reduce((s, c) => s + c.quantity, 0)} {commanderCards.length === 2 ? '/ 2' : '/ 1'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {commanderCards.length === 2
                  ? '2 commanders designated. Remaining mainboard is limited to 98 cards.'
                  : commanderCards.length === 1
                  ? firstCmdrPartnerInfo?.canHavePartner
                    ? `1 commander designated (${firstCmdrPartnerInfo.description}). Remaining mainboard is limited to 99 cards.`
                    : '1 commander designated (does not support Partner/Background). Remaining mainboard is limited to 99 cards.'
                  : 'Designate your legendary creature or planeswalker as Commander.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {commanderName && (deck.name || '').trim().toLowerCase() !== commanderName.trim().toLowerCase() && (
              <button
                type="button"
                onClick={handleUpdateDeckNameToCommander}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-fuchsia-500/20 hover:bg-fuchsia-500/30 text-fuchsia-300 border border-fuchsia-500/40 text-[11px] font-semibold transition-colors cursor-pointer"
                title={`Update deck name to Commander: "${commanderName}"`}
              >
                <Crown className="w-3 h-3 text-fuchsia-400" />
                <span className="hidden sm:inline">Name deck after Commander</span>
              </button>
            )}

            {commanderCards.length > 0 && (
              <span className="text-xs font-mono text-emerald-400 font-bold">
                ${(Number(totalCommanderPrice) || 0).toFixed(2)}
              </span>
            )}

            {canShowAddPartner && (
              <button
                type="button"
                onClick={() => onOpenSearch(commanderCards.length === 1 ? 'partner' : activeCategoryTab)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-fuchsia-500/20 hover:bg-fuchsia-500/30 text-fuchsia-300 border border-fuchsia-500/40 text-xs font-bold transition-all cursor-pointer"
                title={commanderCards.length === 0 ? 'Search and add Commander' : `Search and add Partner (${firstCmdrPartnerInfo?.description})`}
              >
                <Plus className="w-3 h-3" />
                <span>{commanderCards.length === 0 ? 'Add Commander' : '+ Partner'}</span>
              </button>
            )}
          </div>
        </div>

        {commanderCards.length > 0 ? (
          (() => {
            const visibleCommanders = commanderCards.filter(matchesCardFilter);
            if (visibleCommanders.length === 0 && (ownershipFilter !== 'all' || cardFilterQuery.trim())) {
              return (
                <div className="p-3.5 text-center text-xs text-slate-400 bg-slate-950/40 border-t border-slate-800/60">
                  <span>Commander ({commanderCards.map(c => c.name).join(', ')}) is hidden by active {ownershipFilter !== 'all' ? `${ownershipFilter} ownership` : 'search'} filter.</span>
                </div>
              );
            }
            return viewMode === 'grid' ? (
              <div className="p-4 grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                {visibleCommanders.map((card) => renderCardGridItem(card))}
              </div>
            ) : (
              <div className="p-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {visibleCommanders.map((card) => renderCardRow(card))}
              </div>
            );
          })()
        ) : (
          <div className="p-6 text-center text-xs text-slate-400 flex flex-col items-center justify-center gap-2">
            <Crown className="w-6 h-6 text-slate-600 animate-pulse" />
            <p>No commander assigned yet. Click <strong>&quot;+ Add Commander&quot;</strong> or assign any legendary card from your deck.</p>
          </div>
        )}

      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Deck Banner & Controls */}
      <div className="relative rounded-2xl bg-slate-900 border border-slate-800 shadow-lg">
        {/* Cover Art Backdrop */}
        {deck.coverCardUrl && (
          <div className="absolute inset-0 opacity-15 overflow-hidden rounded-2xl pointer-events-none">
            <img
              src={deck.coverCardUrl}
              alt="Deck Cover Art"
              className="w-full h-full object-cover blur-xs scale-110"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/85 to-transparent" />
          </div>
        )}

        <div className="relative p-3 sm:p-4 space-y-2.5">
          {isEditingTitle ? (
            <div className="space-y-2.5 bg-slate-950/80 p-3 rounded-xl border border-slate-800">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Deck Name"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-sm font-bold text-white focus:outline-none focus:border-fuchsia-500"
              />
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional deck strategy or notes..."
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1 text-xs text-slate-300 focus:outline-none focus:border-fuchsia-500"
              />
              <input
                type="url"
                value={nexusUrl}
                onChange={(e) => setNexusUrl(e.target.value)}
                placeholder="MTGNexus Thread / Edit URL (e.g. https://www.mtgnexus.com/viewtopic.php?t=...)"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1 text-xs text-slate-300 focus:outline-none focus:border-fuchsia-500"
              />
              <div className="flex items-center justify-between gap-2 flex-wrap">
                {isCommanderDeck && commanderName && (
                  <button
                    type="button"
                    onClick={() => setTitle(commanderName)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-fuchsia-500/20 text-fuchsia-300 hover:bg-fuchsia-500/30 text-[11px] font-semibold border border-fuchsia-500/40 cursor-pointer"
                    title={`Set title to Commander: "${commanderName}"`}
                  >
                    <Crown className="w-3 h-3 text-violet-400" />
                    <span>Use Commander: {commanderName}</span>
                  </button>
                )}
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    onClick={() => setIsEditingTitle(false)}
                    className="px-3 py-1 rounded-lg bg-slate-800 hover:bg-indigo-500/20 text-slate-300 hover:text-indigo-200 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveInfo}
                    className="px-3.5 py-1 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-md shadow-indigo-500/20 text-xs font-bold cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {/* Row 1: Identity (Title, Colors, Commander) + Primary Meta & Save */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                {/* Left: Title, Inline Color Pips & Commander */}
                <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                  <div
                    onClick={() => setIsEditingTitle(true)}
                    className="group flex items-center gap-1.5 cursor-pointer min-w-0"
                    title="Click to edit name, description, and MTGNexus URL"
                  >
                    <h1 className="text-base sm:text-lg font-bold tracking-tight text-white group-hover:text-violet-400 transition-colors truncate max-w-[200px] sm:max-w-xs md:max-w-sm">
                      {deck.name}
                    </h1>
                    <Pencil className="w-3 h-3 text-slate-500 group-hover:text-violet-400 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                  </div>

                  {/* Color Identity Pips */}
                  {deckColorIdentity.length > 0 && (
                    <div className="flex items-center gap-1 shrink-0" title={`Color Identity: ${deckColorIdentity.join('')}`}>
                      {deckColorIdentity.map((color) => {
                        let bgClass = 'bg-slate-700 text-slate-200 border-slate-600';
                        switch (color) {
                          case 'W': bgClass = 'bg-amber-100 text-amber-950 border-amber-300 font-bold'; break;
                          case 'U': bgClass = 'bg-sky-600 text-white border-sky-400 font-bold'; break;
                          case 'B': bgClass = 'bg-neutral-800 text-slate-200 border-neutral-600 font-bold'; break;
                          case 'R': bgClass = 'bg-rose-600 text-white border-rose-400 font-bold'; break;
                          case 'G': bgClass = 'bg-emerald-600 text-white border-emerald-400 font-bold'; break;
                          case 'C': bgClass = 'bg-zinc-400 text-zinc-900 border-zinc-300 font-bold'; break;
                        }
                        return (
                          <span
                            key={color}
                            className={`inline-flex items-center justify-center rounded-full border shadow-xs w-4 h-4 text-[9px] select-none ${bgClass}`}
                            title={color}
                          >
                            {color}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* Commander Link(s) */}
                  {isCommanderDeck && commanderCards.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      {commanderCards.map((cmdr, cIdx) => (
                        <button
                          key={cmdr.id}
                          type="button"
                          onClick={() => onSelectCard(toScryfallCard(cmdr))}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-950/60 hover:bg-slate-950 border border-fuchsia-500/25 hover:border-fuchsia-400/50 text-xs transition-colors cursor-pointer"
                          title={`${cIdx === 0 ? 'Commander' : 'Partner'}: ${cmdr.name}`}
                        >
                          <Crown className="w-3 h-3 text-fuchsia-400 shrink-0" />
                          <span className="font-semibold text-slate-100 hover:text-fuchsia-300 truncate max-w-[150px] sm:max-w-[200px]">
                            {cmdr.name}
                          </span>
                          {cmdr.mana_cost && (
                            <span className="shrink-0 scale-85">
                              <ManaCostBadge manaCost={cmdr.mana_cost} size="sm" />
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Right: Version, Format, Pending Changes, Save */}
                <div className="flex items-center gap-2 shrink-0 ml-auto flex-wrap">
                  {/* Condensed Historical Version / Iteration Dropdown */}
                  <div
                    className={`relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors border cursor-pointer whitespace-nowrap ${
                      isHistoricalView
                        ? 'bg-amber-950/40 border-amber-500/50 text-amber-200'
                        : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                    title="Click to select historical iteration snapshot"
                  >
                    <Clock className={`w-3.5 h-3.5 shrink-0 pointer-events-none ${isHistoricalView ? 'text-amber-400' : 'text-slate-400'}`} />
                    <span className="font-semibold text-xs pointer-events-none select-none tabular-nums">
                      {isHistoricalView && selectedHistoryItem ? (
                        (() => {
                          const hIdx = historyList.findIndex(h => (h.id || h.historyId) === selectedHistoryId || h.historyId === selectedHistoryId);
                          const vNum = hIdx !== -1 ? historyList.length - hIdx : '';
                          return `v#${vNum}`;
                        })()
                      ) : (
                        'Live'
                      )}
                    </span>
                    <ChevronDown className="w-3 h-3 text-slate-500 shrink-0 pointer-events-none" />

                    <select
                      value={selectedHistoryId}
                      onChange={(e) => setSelectedHistoryId(e.target.value)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-slate-900"
                      title="Select historical iteration to view"
                    >
                      <option value="current" className="bg-slate-900 text-slate-200 py-1">
                        Current Version ({currentDeckCardCount} cards) {historyList.length === 0 ? '(No History)' : '(Live Draft)'}{currentVersionChangeIndicator ? ` • ${currentVersionChangeIndicator}` : ''}
                      </option>
                      {historyList.map((item, idx) => {
                        const hId = item.id || item.historyId;
                        return (
                          <option key={hId || idx} value={hId} className="bg-slate-900 text-slate-200 py-1">
                            {formatIterationLabel(item, idx)}
                          </option>
                        );
                      })}
                    </select>

                    {isHistoricalView && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteHistoricalIteration(selectedHistoryId);
                        }}
                        className="relative z-10 p-0.5 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800/80 transition-colors cursor-pointer shrink-0 ml-0.5"
                        title="Delete this historical iteration"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                      </button>
                    )}
                  </div>

                  {/* Format Dropdown */}
                  <select
                    value={deck.format}
                    onChange={(e) => {
                      const newFormat = e.target.value as MTGFormat;
                      setFormat(newFormat);
                      onUpdateDeck({ ...deck, format: newFormat, updatedAt: Date.now() });
                      setHasUnsavedChanges(true);
                    }}
                    className="bg-slate-950/60 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 capitalize font-semibold outline-none cursor-pointer focus:border-violet-500/50 hover:border-slate-700"
                    title="Deck format"
                  >
                    <option value="commander">Commander / EDH</option>
                    <option value="standard">Standard</option>
                    <option value="modern">Modern</option>
                    <option value="pioneer">Pioneer</option>
                    <option value="legacy">Legacy</option>
                    <option value="vintage">Vintage</option>
                    <option value="pauper">Pauper</option>
                    <option value="casual">Casual</option>
                  </select>

                  {!isHistoricalView && (pendingChanges.added.length > 0 || pendingChanges.deleted.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setShowPendingChangesModal(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 transition-all cursor-pointer whitespace-nowrap shrink-0"
                      title="View pending unsaved additions and deletions"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" />
                      <span>Pending</span>
                      <span className="font-mono text-[11px] tabular-nums text-amber-200">
                        {pendingChanges.added.length > 0 && `+${pendingChanges.added.reduce((sum, i) => sum + i.diffQuantity, 0)}`}
                        {pendingChanges.added.length > 0 && pendingChanges.deleted.length > 0 && ' '}
                        {pendingChanges.deleted.length > 0 && `-${pendingChanges.deleted.reduce((sum, i) => sum + i.diffQuantity, 0)}`}
                      </span>
                    </button>
                  )}

                  {isHistoricalView ? (
                    <button
                      type="button"
                      onClick={handleRestoreHistoricalIteration}
                      disabled={isSaving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold bg-amber-600 hover:bg-amber-500 text-white shadow-md shadow-amber-600/30 active:scale-98 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                      title="Restore this historical version as your active deck"
                    >
                      {isSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin text-white" />
                      ) : (
                        <RotateCcw className="w-4 h-4 text-white" />
                      )}
                      <span>{isSaving ? 'Restoring...' : 'Restore Version'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSave()}
                      disabled={isSaving}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap active:scale-98 ${
                        hasUnsavedChanges
                          ? 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-md shadow-indigo-500/25 ring-1 ring-violet-400/70'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700'
                      }`}
                      title={hasUnsavedChanges ? 'Save changes to API (Ctrl+S)' : 'Deck saved (Ctrl+S)'}
                    >
                      {isSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin text-white" />
                      ) : (
                        <Save className={`w-3.5 h-3.5 ${hasUnsavedChanges ? 'text-amber-300' : 'text-slate-400'}`} />
                      )}
                      <span>{isSaving ? 'Saving...' : hasUnsavedChanges ? 'Save *' : 'Save'}</span>
                    </button>
                  )}
                </div>
              </div>

              {deck.isArchived && !isHistoricalView && (
                <div className="flex items-center justify-between gap-3 flex-wrap px-3 py-2 rounded-xl bg-amber-950/35 border border-amber-500/30 text-xs text-amber-200/90">
                  <div className="flex items-center gap-2 min-w-0">
                    <Archive className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>
                      <strong className="text-amber-200">Archived Deck</strong> — still editable and accessible, excluded from in-use collection card counts.
                    </span>
                  </div>
                  {onToggleArchiveDeck && (
                    <button
                      type="button"
                      onClick={() => onToggleArchiveDeck(deck, false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-semibold transition-colors cursor-pointer shrink-0"
                    >
                      <ArchiveRestore className="w-3 h-3" />
                      <span>Unarchive</span>
                    </button>
                  )}
                </div>
              )}

              {/* Row 2: Unboxed Inline Deck Summary (Left) + Compact Alerts & Tool Menus (Right) */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-800/80">
                {/* Left: Clean Inline Typographic Metrics & Quick Filters */}
                <div className="flex items-center gap-x-2.5 gap-y-1 flex-wrap text-xs text-slate-400">
                  <span
                    className="font-mono font-bold text-emerald-400 tabular-nums"
                    title="Total deck market value"
                  >
                    ${(Number(stats.totalPriceUsd) || 0).toFixed(2)}
                  </span>

                  <span className="text-slate-700 select-none" aria-hidden="true">·</span>

                  <button
                    type="button"
                    onClick={() => setOwnershipFilter('all')}
                    className={`inline-flex items-center gap-1 transition-colors cursor-pointer ${
                      ownershipFilter === 'all'
                        ? 'text-slate-200 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                    title={`Mainboard cards: ${stats.mainboardCount}. Click to show all cards in list.`}
                  >
                    <span className="font-mono font-bold text-white tabular-nums">{stats.mainboardCount}</span>
                    <span>cards</span>
                  </button>

                  <span className="text-slate-700 select-none" aria-hidden="true">·</span>

                  <span
                    className="inline-flex items-center gap-1"
                    title={`${deckCompletion.owned} of ${deckCompletion.total} cards owned in ${
                      activeDeck.binderId && activeDeck.binderId !== 'all'
                        ? binders.find((b) => b.id === activeDeck.binderId)?.name || 'Binder'
                        : 'Entire Collection'
                    }`}
                  >
                    <span className={`font-mono font-bold tabular-nums ${deckCompletion.pct === 100 ? 'text-emerald-400' : 'text-sky-300'}`}>
                      {deckCompletion.pct}%
                    </span>
                    <span>owned</span>
                  </span>

                  <span className="text-slate-700 select-none" aria-hidden="true">·</span>

                  <button
                    type="button"
                    onClick={() => setOwnershipFilter((prev) => (prev === 'unowned' ? 'all' : 'unowned'))}
                    className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors cursor-pointer ${
                      ownershipFilter === 'unowned'
                        ? 'bg-amber-500/20 text-amber-300 font-semibold'
                        : missingCount > 0
                        ? 'text-slate-300 hover:text-amber-300 hover:bg-slate-800/70'
                        : 'text-slate-500 hover:text-slate-300'
                    }`}
                    title={
                      ownershipFilter === 'unowned'
                        ? `Showing only missing cards (${missingCount} missing · est. $${(Number(ownershipStats.missingPrice) || 0).toFixed(2)}). Click to show all cards.`
                        : `Click to filter and show only missing cards (${missingCount} missing from collection).`
                    }
                  >
                    <span>Missing</span>
                    <span className={`font-mono font-bold tabular-nums ${missingCount > 0 ? 'text-amber-300' : 'text-slate-400'}`}>
                      {missingCount}
                    </span>
                  </button>

                  {(overcommittedCards.length > 0 || ownershipFilter === 'in-use') && (
                    <>
                      <span className="text-slate-700 select-none" aria-hidden="true">·</span>
                      <div className="relative z-30">
                        <button
                          type="button"
                          onClick={() => {
                            const next = !showInUseDetails;
                            closeHeaderPopovers();
                            if (overcommittedCards.length > 0) {
                              setShowInUseDetails(next);
                            } else {
                              setOwnershipFilter('all');
                            }
                          }}
                          className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors cursor-pointer ${
                            ownershipFilter === 'in-use' || showInUseDetails
                              ? 'bg-amber-500/20 text-amber-300 font-semibold'
                              : 'text-amber-300/90 hover:text-amber-200 hover:bg-slate-800/70'
                          }`}
                          title={`${overcommittedCards.length} cards in this deck have all collection copies in use across your decks. Click for details or to filter.`}
                        >
                          <Boxes className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span>In Use</span>
                          <span className="font-mono font-bold tabular-nums">{overcommittedCards.length}</span>
                          {overcommittedCards.length > 0 && (
                            <ChevronDown className={`w-3 h-3 transition-transform ${showInUseDetails ? 'rotate-180' : ''}`} />
                          )}
                        </button>

                        {showInUseDetails && overcommittedCards.length > 0 && (
                          <>
                            <div
                              className="fixed inset-0 z-40 bg-transparent"
                              onClick={() => setShowInUseDetails(false)}
                            />
                            <div className="fixed left-3 right-3 top-24 sm:absolute sm:top-full sm:left-0 sm:right-auto sm:w-96 sm:max-w-[calc(100vw-2rem)] mt-2 rounded-2xl bg-slate-900 border border-amber-500/50 shadow-2xl z-50 p-3 max-h-[360px] overflow-y-auto animate-in fade-in zoom-in-95 duration-100">
                              <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800">
                                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                                  <Boxes className="w-4 h-4 text-amber-400" />
                                  <span>Copies In Use Across Decks ({overcommittedCards.length})</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOwnershipFilter((prev) => (prev === 'in-use' ? 'all' : 'in-use'));
                                    setShowInUseDetails(false);
                                  }}
                                  className="text-[10px] font-bold text-amber-400 hover:underline cursor-pointer"
                                >
                                  {ownershipFilter === 'in-use' ? 'Show All Cards' : 'Filter Deck'}
                                </button>
                              </div>
                              <p className="text-[11px] text-slate-400 mb-2 leading-relaxed">
                                These cards are in your collection, but the total copies required across all your decks exceeds what you own in your binder. An extra copy may need to be acquired.
                              </p>
                              <div className="space-y-1.5">
                                {overcommittedCards.map((item) => (
                                  <div
                                    key={item.cleanName}
                                    className="p-2 rounded-xl bg-slate-950/70 border border-slate-800/90 text-xs"
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      {(() => {
                                        const names = getCardNames(item.card);
                                        return (
                                          <div className="min-w-0">
                                            <span className="font-bold text-slate-200 truncate block">
                                              {names.actualName}
                                            </span>
                                            {names.hasAlternateName && names.subtitle && (
                                              <span className="text-[10px] text-slate-400 italic truncate block">
                                                {names.subtitle}
                                              </span>
                                            )}
                                          </div>
                                        );
                                      })()}
                                      <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-950 border border-amber-700/60 text-amber-300 shrink-0">
                                        +{item.deficit} needed
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-[11px] text-slate-400 mt-1 font-mono">
                                      <span>Owned in binder: <strong className="text-emerald-400">{item.ownedInCollection}</strong></span>
                                      <span>Used across decks: <strong className="text-amber-300">{item.totalUsedAcrossDecks}</strong></span>
                                    </div>
                                    <div className="mt-1 text-[10px] text-slate-500 truncate" title={item.decks.map((d) => abbreviateDeckName(d.deckName)).join(', ')}>
                                      Used in: {item.decks.map((d) => abbreviateDeckName(d.deckName)).join(', ')}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Right: Key Alerts, Quick Actions & Consolidated Menus */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {/* Watchlist Dropdown */}
                  <div className="relative z-30">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !showGamechangersDetails;
                        closeHeaderPopovers();
                        setShowGamechangersDetails(next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap border ${
                        watchlistBannedCount > 0
                          ? 'bg-rose-950/70 border-rose-500/60 text-rose-300 hover:bg-rose-900/70'
                          : watchlistItems.length > 0
                          ? 'bg-amber-950/60 border-amber-500/50 text-amber-300 hover:bg-amber-900/60'
                          : 'bg-slate-950/50 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                      title={
                        watchlistItems.length > 0
                          ? `Click to view ${watchlistItems.length} Watchlist cards (${watchlistGamechangerCount} Gamechangers, ${watchlistBannedCount} Banned)`
                          : 'Click to view Watchlist (0 Gamechangers or Banned cards detected)'
                      }
                    >
                      {watchlistBannedCount > 0 ? (
                        <Ban className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                      ) : (
                        <Zap className={`w-3.5 h-3.5 shrink-0 ${watchlistItems.length > 0 ? 'text-amber-400 fill-amber-400' : 'text-slate-500'}`} />
                      )}
                      <span>Watchlist ({watchlistItems.length})</span>
                      <ChevronDown className={`w-3 h-3 transition-transform ${showGamechangersDetails ? 'rotate-180' : ''}`} />
                    </button>

                    {showGamechangersDetails && (
                      <>
                        <div
                          className="fixed inset-0 z-40 bg-transparent cursor-default"
                          onClick={() => setShowGamechangersDetails(false)}
                        />
                        <div
                          className="fixed left-3 right-3 top-24 sm:absolute sm:top-full sm:right-0 sm:left-auto sm:w-96 sm:max-w-[calc(100vw-2rem)] mt-2 z-50 p-3.5 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl ring-1 ring-slate-600/30 text-xs space-y-2.5 animate-in fade-in zoom-in-95 duration-150 max-h-[80vh] overflow-y-auto"
                        >
                          <div className="font-semibold text-slate-200 flex items-center justify-between text-xs pb-1.5 border-b border-slate-800">
                            <span className="flex items-center gap-1.5 font-bold">
                              {watchlistBannedCount > 0 ? (
                                <Ban className="w-4 h-4 text-rose-400 shrink-0" />
                              ) : (
                                <Zap className="w-4 h-4 text-amber-400 shrink-0 fill-amber-400" />
                              )}
                              <span>Deck Watchlist ({watchlistItems.length} Flagged, {totalWatchlistCards} Cards):</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowGamechangersDetails(false)}
                              className="text-slate-400 hover:text-white p-1 rounded-md hover:bg-slate-800 transition-colors cursor-pointer"
                              title="Close"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="text-[10px] px-2 py-0.5 rounded-md bg-amber-950/60 border border-amber-500/30 text-amber-300 font-semibold flex items-center gap-1">
                              <Zap className="w-3 h-3 text-amber-400" /> {watchlistGamechangerCount} Gamechangers
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded-md bg-rose-950/60 border border-rose-500/30 text-rose-300 font-semibold flex items-center gap-1">
                              <Ban className="w-3 h-3 text-rose-400" /> {watchlistBannedCount} Banned ({activeDeck.format || 'Commander'})
                            </span>
                          </div>

                          {watchlistItems.length === 0 ? (
                            <div className="p-4 text-center bg-slate-950/70 rounded-lg border border-slate-800 text-slate-400 space-y-1.5">
                              <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-400">
                                <Sparkles className="w-4 h-4 text-emerald-400" />
                                <span>No Flagged Cards</span>
                              </div>
                              <p className="text-[11px] text-slate-400 leading-relaxed max-w-xs mx-auto">
                                This deck contains no banned cards or notorious high-salt gamechangers. Well-suited for casual play and pods!
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                              {watchlistItems.map((item, i) => (
                                <div
                                  key={i}
                                  onClick={() => {
                                    if (onSelectCard && item.card) {
                                      onSelectCard(item.card as any);
                                    }
                                    setShowGamechangersDetails(false);
                                  }}
                                  className={`flex items-center justify-between p-2 rounded-lg bg-slate-950/70 border cursor-pointer transition-colors group ${
                                    item.isBanned
                                      ? 'border-rose-900/60 hover:border-rose-500/50'
                                      : 'border-slate-800 hover:border-amber-500/50'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    {item.card.imageUrl && (
                                      <img src={item.card.imageUrl} alt="" className="w-7 h-9 object-cover rounded shadow-xs shrink-0" />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span className={`font-bold truncate transition-colors ${item.isBanned ? 'text-rose-200 group-hover:text-rose-300' : 'text-slate-200 group-hover:text-amber-300'}`}>
                                          {item.card.name}
                                        </span>
                                        {item.isGamechanger && item.categoryMeta && (
                                          <span
                                            className={`shrink-0 text-[9px] uppercase tracking-wide font-extrabold rounded-full px-2 py-0.5 border ${item.categoryMeta.badgeBg} ${item.categoryMeta.badgeBorder} ${item.categoryMeta.badgeText}`}
                                            title={item.categoryMeta.impactReason}
                                          >
                                            {item.categoryMeta.label}
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                        {item.isBanned && (
                                          <span className="text-[9px] uppercase tracking-wide font-extrabold text-rose-300 bg-rose-950/90 border border-rose-500/40 rounded px-1.5 py-0.2 flex items-center gap-1">
                                            <Ban className="w-2.5 h-2.5 text-rose-400" />
                                            <span>Banned ({activeDeck.format || 'Commander'})</span>
                                          </span>
                                        )}
                                        {item.isGamechanger && (
                                          <span className="text-[9px] uppercase tracking-wide font-extrabold text-amber-300 bg-amber-950/90 border border-amber-500/40 rounded px-1.5 py-0.2 flex items-center gap-1">
                                            <Zap className="w-2.5 h-2.5 text-amber-400 fill-amber-400" />
                                            <span>Gamechanger</span>
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                  <span className="text-[11px] font-mono font-bold text-slate-400 shrink-0 ml-2">
                                    ×{item.quantity}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Format Legality Notice Dropdown (conditional) */}
                  {stats.illegalCards.length > 0 && (
                    <div className="relative shrink-0 z-30">
                      <button
                        type="button"
                        onClick={() => {
                          const next = !showFormatNoticeDetails;
                          closeHeaderPopovers();
                          setShowFormatNoticeDetails(next);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-fuchsia-950/80 border border-fuchsia-600/60 text-xs font-bold text-fuchsia-300 hover:bg-fuchsia-900/70 transition-colors cursor-pointer whitespace-nowrap"
                        title="Click to view format legality notices"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        <span>Notice ({stats.illegalCards.length})</span>
                        <ChevronDown className={`w-3 h-3 transition-transform ${showFormatNoticeDetails ? 'rotate-180' : ''}`} />
                      </button>

                      {showFormatNoticeDetails && (
                        <>
                          <div
                            className="fixed inset-0 z-40 bg-transparent cursor-default"
                            onClick={() => setShowFormatNoticeDetails(false)}
                          />
                          <div
                            className="fixed left-3 right-3 top-24 sm:absolute sm:top-full sm:right-0 sm:left-auto sm:w-96 sm:max-w-[calc(100vw-2rem)] mt-2 z-50 p-3.5 rounded-xl bg-slate-900 border border-fuchsia-600 shadow-2xl ring-1 ring-fuchsia-500/30 text-xs space-y-2 animate-in fade-in zoom-in-95 duration-150 max-h-[80vh] overflow-y-auto"
                          >
                            <div className="font-semibold text-fuchsia-300 flex items-center justify-between text-xs pb-1.5 border-b border-slate-800">
                              <span className="flex items-center gap-1.5 font-bold">
                                <AlertTriangle className="w-4 h-4 text-violet-400 shrink-0" />
                                Format Notice ({deck.format.toUpperCase()}):
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowFormatNoticeDetails(false)}
                                className="text-slate-400 hover:text-white p-1 rounded-md hover:bg-slate-800 transition-colors cursor-pointer"
                                title="Close notice"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <ul className="list-disc list-inside space-y-1.5 text-slate-200 text-xs max-h-56 overflow-y-auto pr-1">
                              {stats.illegalCards.map((msg, i) => (
                                <li key={i} className="leading-relaxed">{msg}</li>
                              ))}
                            </ul>
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {/* Quick 1-click History (Compare Iterations), Game Summary & Sync buttons */}
                  <button
                    type="button"
                    onClick={() => {
                      closeHeaderPopovers();
                      setShowCompareModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-800 hover:border-cyan-500/40 text-slate-300 hover:text-cyan-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    title="Compare deck iterations via /mtgtools/comparefiles"
                  >
                    <GitCompare className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span>{isHistoricalView ? 'Compare with Live' : 'History'}</span>
                    {!isHistoricalView && (pendingChanges.added.length > 0 || pendingChanges.deleted.length > 0) && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-cyan-950/80 border border-cyan-500/40">
                        {pendingChanges.added.length > 0 && (
                          <span className="text-emerald-400">+{pendingChanges.added.reduce((s, i) => s + i.diffQuantity, 0)}</span>
                        )}
                        {pendingChanges.deleted.length > 0 && (
                          <span className="text-rose-400">-{pendingChanges.deleted.reduce((s, i) => s + i.diffQuantity, 0)}</span>
                        )}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      closeHeaderPopovers();
                      setShowGameSummaryModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 border border-slate-800 hover:border-emerald-500/40 text-slate-300 hover:text-emerald-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    title="Generate Game Summary BBCode (BBCodeType 3 via /mtgtools/getbbcode)"
                  >
                    <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Game Summary</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      closeHeaderPopovers();
                      if (nexusUrl.trim() || deck.mtgNexusEditThreadUrl) {
                        handleSyncMtgNexus();
                      } else {
                        setIsEditingTitle(true);
                        setNexusSyncToast('Enter an MTGNexus Thread / Edit URL to enable 1-click Sync.');
                        setTimeout(() => setNexusSyncToast(null), 3500);
                      }
                    }}
                    disabled={isNexusSyncing}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                      nexusUrl.trim() || deck.mtgNexusEditThreadUrl
                        ? 'bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-500/40 text-emerald-300 hover:text-emerald-200'
                        : 'bg-slate-800/70 hover:bg-slate-800 border-slate-800 hover:border-slate-700 text-slate-400 hover:text-slate-200'
                    }`}
                    title={
                      nexusUrl.trim() || deck.mtgNexusEditThreadUrl
                        ? 'Automated Sync: Copy BBCode & Open MTGNexus in new tab'
                        : 'Set an MTGNexus Thread / Edit URL to sync'
                    }
                  >
                    {isNexusSyncing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />
                    ) : (
                      <Zap className={`w-3.5 h-3.5 shrink-0 ${nexusUrl.trim() || deck.mtgNexusEditThreadUrl ? 'text-emerald-400' : 'text-slate-400'}`} />
                    )}
                    <span>{isNexusSyncing ? 'Syncing...' : 'Sync'}</span>
                    {(nexusUrl.trim() || deck.mtgNexusEditThreadUrl) && (
                      <ExternalLink className="w-3 h-3 text-emerald-400/80 shrink-0" />
                    )}
                  </button>

                  {/* Consolidated More / Tools Menu */}
                  <div className="relative z-30">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !showToolsMenu;
                        closeHeaderPopovers();
                        setShowToolsMenu(next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        showToolsMenu
                          ? 'bg-slate-800 border-violet-500/50 text-white'
                          : 'bg-slate-800/70 hover:bg-slate-800 border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white'
                      }`}
                      title="Stats, Sample Hand, Binder & Checklist, Recommendations, Export/Import, MTGNexus URL, and Archive"
                    >
                      <MoreHorizontal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>More</span>
                      <ChevronDown className={`w-3 h-3 text-slate-400 transition-transform ${showToolsMenu ? 'rotate-180' : ''}`} />
                    </button>

                    {showToolsMenu && (
                      <>
                        <div
                          className="fixed inset-0 z-40 bg-transparent cursor-default"
                          onClick={() => setShowToolsMenu(false)}
                        />
                        <div className="fixed left-3 right-3 top-24 sm:absolute sm:top-full sm:right-0 sm:left-auto sm:w-80 sm:max-w-[calc(100vw-2rem)] mt-2 z-50 p-2 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl ring-1 ring-slate-600/30 text-xs space-y-1 animate-in fade-in zoom-in-95 duration-150 max-h-[82vh] overflow-y-auto">
                          <div className="flex items-center justify-between px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            <span>Deck Tools &amp; Actions</span>
                            <button
                              type="button"
                              onClick={() => setShowToolsMenu(false)}
                              className="text-slate-400 hover:text-white p-0.5 rounded hover:bg-slate-800 cursor-pointer"
                              title="Close"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              setShowStatsModal(true);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-slate-800 text-slate-200 hover:text-violet-200 font-semibold transition-colors cursor-pointer text-left"
                          >
                            <BarChart2 className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                            <span>Curve &amp; Stats</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              setShowHandSimulator(true);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-slate-800 text-slate-200 hover:text-emerald-200 font-semibold transition-colors cursor-pointer text-left"
                          >
                            <Play className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span>Sample Hand</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              setShowRecommendationsModal(true);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-slate-800 text-slate-200 hover:text-amber-200 font-semibold transition-colors cursor-pointer text-left"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span>Recommendations</span>
                          </button>

                          {/* Binder, Checklist & Print Section */}
                          <div className="mt-1 pt-2 px-2 pb-1.5 border-t border-slate-800 space-y-2">
                            <div className="space-y-1">
                              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                Ownership Binder
                              </label>
                              <div className="flex items-center gap-1.5">
                                <select
                                  value={activeDeck.binderId || 'all'}
                                  onChange={async (e) => {
                                    const targetBinderId = e.target.value;
                                    const updatedDeck = { ...activeDeck, binderId: targetBinderId, updatedAt: Date.now() };
                                    await onUpdateDeck(updatedDeck);
                                    const binderObj = binders.find((b) => b.id === targetBinderId);
                                    const binderLabel = targetBinderId === 'all' ? 'All Binders' : (binderObj?.name || 'Selected Binder');
                                    setNexusSyncToast(`Checking deck ownership against ${binderLabel}`);
                                    setTimeout(() => setNexusSyncToast(null), 3000);
                                  }}
                                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-semibold text-xs focus:outline-none focus:border-violet-500 cursor-pointer"
                                  title="Choose which Collection Binder to look at to determine owned vs missing cards for this deck"
                                >
                                  <option value="all" className="bg-slate-900 text-white">All Binders (Collection)</option>
                                  {binders.map((b) => (
                                    <option key={b.id} value={b.id} className="bg-slate-900 text-white">
                                      {b.name} ({b.cards?.length || 0} cards)
                                    </option>
                                  ))}
                                </select>
                                <a
                                  href={
                                    activeDeck.binderId && activeDeck.binderId !== 'all'
                                      ? `?binder=${encodeURIComponent(activeDeck.binderId)}`
                                      : '?tab=collection'
                                  }
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-2 rounded-lg bg-slate-950 border border-slate-700 text-slate-400 hover:text-emerald-400 hover:border-emerald-500/50 transition-colors inline-flex items-center justify-center shrink-0"
                                  title={
                                    activeDeck.binderId && activeDeck.binderId !== 'all'
                                      ? `Open "${binders.find((b) => b.id === activeDeck.binderId)?.name || 'Binder'}" in a new tab`
                                      : 'Open Collection Binders in a new tab'
                                  }
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                setShowToolsMenu(false);
                                setShowBinderChecklistModal(true);
                              }}
                              className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-slate-950/80 hover:bg-slate-800 border border-slate-800 hover:border-emerald-500/40 text-slate-200 hover:text-emerald-300 font-semibold transition-colors cursor-pointer"
                            >
                              <span className="flex items-center gap-2">
                                <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                                <span>Physical Binder Checklist</span>
                              </span>
                              <span className="text-[10px] text-slate-500">Audit</span>
                            </button>

                            <div className="flex items-center justify-between gap-2 pt-0.5">
                              <span className="text-[11px] text-slate-400 font-medium">Print layout:</span>
                              <ChecklistPrintButtonGroup
                                onPrint={(cols) => {
                                  setShowToolsMenu(false);
                                  handlePrintDeckChecklist(cols);
                                }}
                                size="compact"
                              />
                            </div>
                          </div>

                          <div className="my-1 border-t border-slate-800" />

                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              setExportModalInitialTab('export');
                              setShowExportModal(true);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-slate-800 text-slate-200 hover:text-indigo-200 font-semibold transition-colors cursor-pointer text-left"
                          >
                            <Share2 className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                            <span>Export Deck</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              setExportModalInitialTab('import');
                              setShowExportModal(true);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-slate-800 text-slate-200 hover:text-fuchsia-200 font-semibold transition-colors cursor-pointer text-left"
                          >
                            <Upload className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                            <span>Import Decklist</span>
                          </button>

                          {/* MTGNexus URL */}
                          <div className="mt-1 pt-2 px-2 pb-1.5 border-t border-slate-800 space-y-1.5">
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              MTGNexus Sync URL
                            </label>
                            <input
                              type="url"
                              value={nexusUrl}
                              onChange={(e) => {
                                const newUrl = e.target.value;
                                setNexusUrl(newUrl);
                                onUpdateDeck({
                                  ...deck,
                                  mtgNexusEditThreadUrl: newUrl.trim() || undefined,
                                });
                                setHasUnsavedChanges(true);
                                DeckService.setDeckHasUnsavedChanges(deck.id, true);
                              }}
                              placeholder="Thread / Edit URL..."
                              className="w-full bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:outline-none transition-colors"
                              title="MTGNexus Thread or Edit URL for 1-click sync"
                            />
                          </div>

                          {!isHistoricalView && onToggleArchiveDeck && (
                            <>
                              <div className="my-1 border-t border-slate-800" />
                              <button
                                type="button"
                                onClick={() => {
                                  setShowToolsMenu(false);
                                  onToggleArchiveDeck(deck, !deck.isArchived);
                                }}
                                className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg font-semibold transition-colors cursor-pointer text-left ${
                                  deck.isArchived
                                    ? 'text-amber-300 hover:bg-amber-500/15'
                                    : 'text-slate-300 hover:bg-amber-500/10 hover:text-amber-200'
                                }`}
                              >
                                {deck.isArchived ? (
                                  <>
                                    <ArchiveRestore className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    <span>Unarchive Deck</span>
                                  </>
                                ) : (
                                  <>
                                    <Archive className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    <span>Archive Deck</span>
                                  </>
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Toast feedback */}
          {priceRefreshMessage && (
            <div className="py-1 px-2.5 rounded-lg bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-xs text-center font-medium animate-in fade-in duration-150">
              {priceRefreshMessage}
            </div>
          )}
          {nexusSyncToast && (
            <div className="py-1 px-2.5 rounded-lg bg-emerald-950/90 border border-emerald-500/80 text-emerald-200 text-xs text-center font-bold flex items-center justify-center gap-1.5 shadow-lg animate-in fade-in duration-150">
              <Zap className="w-3.5 h-3.5 text-emerald-400" />
              <span>{nexusSyncToast}</span>
            </div>
          )}
        </div>
      </div>

      {/* Historical Loading Indicator */}
      {isHistoricalLoading && (
        <div className="mb-4 p-4 rounded-2xl bg-slate-900/90 border border-amber-500/40 flex items-center justify-center gap-2 text-xs text-amber-300 shadow-md">
          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
          <span>Loading historical iteration snapshot...</span>
        </div>
      )}

      {/* Historical Version Active Banner */}
      {isHistoricalView && !isHistoricalLoading && (
        <div className="mb-4 p-3.5 rounded-2xl bg-gradient-to-r from-amber-950/80 via-slate-900 to-amber-950/80 border border-amber-500/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-xl animate-in fade-in duration-200">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-amber-200 text-sm">
                  Historical Snapshot: {selectedHistoryItem ? formatIterationLabel(selectedHistoryItem) : 'Archived Iteration'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[10px] font-bold uppercase tracking-wider">
                  Read-Only
                </span>
              </div>
              <p className="text-amber-300/70 text-[11px] mt-0.5">
                You are viewing an archived snapshot of this deck. Restore this version to make it your current active deck, or delete it from history.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center flex-wrap">
            <button
              type="button"
              onClick={() => setShowCompareModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs shadow-md shadow-violet-600/25 active:scale-98 transition-all cursor-pointer"
              title="Compare this historical snapshot against the current live version"
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Compare with Live Version</span>
            </button>
            <button
              type="button"
              onClick={handleRestoreHistoricalIteration}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shadow-md shadow-amber-600/25 active:scale-98 transition-all cursor-pointer disabled:opacity-50"
              title="Restore this version as your current working deck"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Version</span>
            </button>

            <button
              type="button"
              onClick={() => handleDeleteHistoricalIteration(selectedHistoryId)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-950/80 hover:bg-rose-900 border border-rose-500/50 text-rose-300 font-semibold text-xs transition-colors cursor-pointer"
              title="Permanently delete this snapshot from history"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-400" />
              <span>Delete Snapshot</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedHistoryId('current');
                setHistoricalDeck(null);
              }}
              className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-xs border border-slate-700 transition-colors cursor-pointer"
              title="Return to the live current version of this deck"
            >
              <span>Live Version &rarr;</span>
            </button>
          </div>
        </div>
      )}

      {/* Category Navigation & Layout Options Row */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3 flex-wrap">
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          {/* Individual Category Tab Navigation Options */}
          <button
            type="button"
            onClick={() => {
              setActiveCategoryTab('main');
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeCategoryTab === 'main'
                ? 'bg-slate-800 text-violet-400 border border-fuchsia-500/30'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Mainboard ({stats.mainboardCount})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveCategoryTab('sideboard');
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeCategoryTab === 'sideboard'
                ? 'bg-slate-800 text-violet-400 border border-fuchsia-500/30'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Sideboard ({stats.sideboardCount})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveCategoryTab('maybeboard');
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeCategoryTab === 'maybeboard'
                ? 'bg-slate-800 text-violet-400 border border-fuchsia-500/30'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Maybeboard ({stats.maybeboardCount})</span>
          </button>
        </div>

        {/* View Mode Switcher and Add Cards Button */}
        <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto sm:ml-auto flex-wrap justify-between sm:justify-end min-w-0 max-w-full">
          {/* Quick Search / Filter Input */}
          <div className="relative min-w-0">
            <input
              type="text"
              value={cardFilterQuery}
              onChange={(e) => setCardFilterQuery(e.target.value)}
              placeholder="Filter deck..."
              className="w-24 xs:w-28 sm:w-36 lg:w-44 bg-slate-900 border border-slate-800 rounded-lg text-xs pl-7 pr-6 py-1.5 text-slate-200 placeholder-slate-500 focus:outline-none focus:border-violet-500 focus:w-48 transition-all"
            />
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-2 pointer-events-none" />
            {cardFilterQuery && (
              <button
                type="button"
                onClick={() => setCardFilterQuery('')}
                className="absolute right-1.5 top-1.5 p-0.5 text-slate-500 hover:text-slate-300 rounded cursor-pointer"
                title="Clear filter"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Sort By */}
          <select
            value={sortCardsBy}
            onChange={(e) => setSortCardsBy(e.target.value as 'name' | 'cmc' | 'color' | 'category' | 'price')}
            className="bg-slate-900 border border-slate-800 rounded-lg text-xs px-2 py-1.5 text-slate-300 focus:outline-none cursor-pointer max-w-[125px] sm:max-w-none truncate shrink-0"
          >
            <option value="name">Name (A-Z)</option>
            <option value="category">Category (Lands at bottom)</option>
            <option value="price">Price ($ High to Low)</option>
            <option value="cmc">Mana Value</option>
            <option value="color">Color</option>
          </select>

          <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                viewMode === 'grid' ? 'bg-slate-800 text-violet-400 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Card Grid View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Grid</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('tabbed')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                viewMode === 'tabbed' ? 'bg-slate-800 text-violet-400 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Tabbed List View"
            >
              <List className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('piles')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                viewMode === 'piles' ? 'bg-slate-800 text-violet-400 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Visual Piles / Stacks View"
            >
              <Layers className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Piles</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('checklist')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                viewMode === 'checklist' ? 'bg-slate-800 text-emerald-400 font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Checklist View & Physical Audit"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Checklist</span>
            </button>
          </div>

          <button
            onClick={() => {
              if (isHistoricalView) {
                setPriceRefreshMessage('Cannot add cards to a historical iteration. Restore this version first.');
                setTimeout(() => setPriceRefreshMessage(null), 3000);
                return;
              }
              onOpenSearch(activeCategoryTab);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all shadow-md cursor-pointer ${
              isHistoricalView
                ? 'bg-slate-800 text-slate-500 cursor-not-allowed opacity-50'
                : 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-indigo-500/20 hover:scale-102 active:scale-98'
            }`}
            title={isHistoricalView ? 'Historical snapshot is read-only' : 'Search and add cards to this deck'}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Cards</span>
          </button>
          {onOpenScanner && (
            <button
              type="button"
              onClick={onOpenScanner}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-md cursor-pointer bg-slate-800 hover:bg-slate-700 text-violet-300 border border-violet-500/30 hover:border-violet-500/60"
              title="Scan card with camera to add to binder"
            >
              <Camera className="w-3.5 h-3.5 text-violet-400" />
              <span className="hidden sm:inline">Scan to Binder</span>
              <span className="sm:hidden">Scan</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Ownership Filter Banner */}
      {ownershipFilter !== 'all' && (
        <div className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl border text-xs shadow-sm animate-in fade-in duration-150 ${
          ownershipFilter === 'owned'
            ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
            : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
        }`}>
          <div className="flex items-center gap-2 flex-wrap">
            {ownershipFilter === 'owned' ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  Filtering deck: Showing <strong className="text-emerald-300">Owned cards only</strong> ({ownershipStats.owned} of {ownershipStats.needed} copies in your collection).
                </span>
              </>
            ) : ownershipFilter === 'in-use' ? (
              <>
                <Boxes className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  Filtering deck: Showing <strong className="text-amber-300">All Copies In Use</strong> ({overcommittedCards.length} cards where total deck usage exceeds your binder collection).
                </span>
              </>
            ) : (
              <>
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  Filtering deck: Showing <strong className="text-amber-300">Unowned / Missing cards only</strong> ({ownershipStats.needed - ownershipStats.owned} copies needed · est. ${(Number(ownershipStats.missingPrice) || 0).toFixed(2)}).
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {ownershipFilter === 'unowned' && ownershipStats.missingList.length > 0 && (
              <button
                type="button"
                onClick={handleExportMissingCards}
                className="px-2.5 py-1 rounded-lg bg-amber-950/60 hover:bg-amber-900/60 border border-amber-500/40 text-[11px] font-semibold text-amber-300 transition-colors cursor-pointer"
                title="Copy missing cards list to clipboard"
              >
                {missingCardsCopied ? 'Copied to Clipboard!' : 'Copy Missing List'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOwnershipFilter('all')}
              className="text-xs text-violet-400 hover:text-violet-300 underline font-semibold cursor-pointer"
            >
              Show All Cards
            </button>
          </div>
        </div>
      )}

      {/* Checklist View Mode */}
      {viewMode === 'checklist' ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden p-3 sm:p-4">
          <Suspense
            fallback={
              <div className="py-12 text-center text-xs text-slate-400">Loading deck checklist…</div>
            }
          >
            <DeckChecklist
              deck={activeDeck}
              activeCategoryTab={activeCategoryTab}
              binders={binders}
              selectedBinderId={activeDeck.binderId || 'all'}
              onSelectBinderId={handleSelectBinderId}
              getCardOwnedQuantity={getCardOwnedQuantity}
              crossDeckUsageMap={crossDeckUsageMap}
              ownershipStats={ownershipStats}
              completionPct={deckCompletion.pct}
              onPrintChecklist={handlePrintDeckChecklist}
              onSelectCard={(c) => onSelectCard(toScryfallCard(c), 'deck')}
              onOpenBinderChecklist={() => setShowBinderChecklistModal(true)}
            />
          </Suspense>
        </div>
      ) : viewMode === 'category-grid' ? (
        <div className="space-y-4">
          {activeCategoryTab === 'main' && renderCommanderPanel()}
          <div className="flex items-center justify-between text-xs text-slate-400 px-1">
            <span className="flex items-center gap-1.5 font-medium">
              <LayoutGrid className="w-3.5 h-3.5 text-violet-400" />
              <span>
                Category Grid View — {activeCategoryTab === 'sideboard' ? 'Sideboard' : activeCategoryTab === 'maybeboard' ? 'Maybeboard' : 'Mainboard'}
              </span>
            </span>
            <span className="font-mono text-slate-400">
              Total: {activePileGridTotalCards} cards (${(Number(activePileGridTotalPrice) || 0).toFixed(2)})
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
            {availableCategories
              .filter((cat) => cat.totalQty > 0)
              .map((cat) => (
                <div
                  key={cat.id}
                  className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-lg flex flex-col"
                >
                  <div className="p-3.5 bg-slate-950/80 border-b border-slate-800/80 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {cat.icon}
                      <h4 className="text-xs font-bold text-slate-200 truncate">{cat.title}</h4>
                      <span className="px-2 py-0.5 rounded-full bg-slate-800 text-[10px] font-mono text-violet-400 font-bold shrink-0">
                        {cat.totalQty}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-mono text-slate-400">
                        ${(Number(cat.totalPrice) || 0).toFixed(2)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenSearch(activeCategoryTab)}
                        className="p-1 rounded-md bg-slate-800 hover:bg-indigo-500/20 text-slate-300 hover:text-indigo-200 hover:text-white transition-colors cursor-pointer"
                        title={`Add cards to ${cat.title}`}
                      >
                        <Plus className="w-3 h-3 text-violet-400" />
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-800/60 max-h-[500px] overflow-y-auto">
                    {cat.cards.length > 0 ? (
                      cat.cards.map((card) => renderCardRow(card))
                    ) : (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No cards in {cat.title.toLowerCase()}.
                      </div>
                    )}
                  </div>
                </div>
              ))}
          </div>

          {activePileCardsForCategoryGrid.length === 0 && (
            <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 space-y-3">
              <Layers className="w-8 h-8 mx-auto text-slate-600" />
              <p className="text-xs font-medium">
                {activeCategoryTab === 'sideboard'
                  ? 'Sideboard is empty. Move cards here to swap between matches.'
                  : activeCategoryTab === 'maybeboard'
                  ? 'Maybeboard is empty. Save experimental cards and upgrades here.'
                  : 'Your mainboard is empty. Click "Add Cards" to search or import a complete decklist.'}
              </p>
              <div className="flex items-center justify-center gap-2.5 flex-wrap pt-1">
                <button
                  onClick={() => onOpenSearch(activeCategoryTab)}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-md shadow-indigo-500/20 text-xs font-bold transition-colors cursor-pointer"
                >
                  Search Cards Now
                </button>
                <button
                  onClick={() => {
                    setExportModalInitialTab('import');
                    setShowExportModal(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5 text-fuchsia-400" />
                  <span>Import Deck</span>
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Tabbed Content */
        <div className="space-y-6">
          {/* Mainboard Tab */}
          {activeCategoryTab === 'main' && (
            <div className="space-y-6">
              {renderCommanderPanel()}
              {viewMode === 'piles' ? (
                renderPilesView(mainCards)
              ) : sortCardsBy === 'category' ? (
                Object.entries(groupedMain).map(([groupTitle, cardsInGroup]) => {
                  if (cardsInGroup.length === 0) return null;
                  const groupTotalQty = cardsInGroup.reduce((a, b) => a + b.quantity, 0);

                  return (
                    <div key={groupTitle} className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-300 border-b border-slate-800 pb-1">
                        <span>{groupTitle}</span>
                        <span className="text-violet-400 font-mono">({groupTotalQty})</span>
                      </div>

                      {renderCardListOrGrid(cardsInGroup)}
                    </div>
                  );
                })
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-400 border-b border-slate-800 pb-1">
                    <span>
                      {sortCardsBy === 'name'
                        ? 'All Cards (Alphabetical A-Z)'
                        : sortCardsBy === 'price'
                        ? 'All Cards (Sorted by Price High to Low)'
                        : sortCardsBy === 'cmc'
                        ? 'All Cards (Sorted by Mana Value)'
                        : 'All Cards (Sorted by Color)'}
                    </span>
                    <span className="text-violet-400 font-mono">
                      ({mainCards.reduce((s, c) => s + (c.quantity || 1), 0)} cards)
                    </span>
                  </div>

                  {renderCardListOrGrid(mainCards)}
                </div>
              )}

              {mainCards.length === 0 && (
                <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 space-y-3">
                  <Layers className="w-8 h-8 mx-auto text-slate-600" />
                  <p className="text-xs font-medium">
                    {commanderCards.length > 0
                      ? `Commander is set. Add ${isCommanderDeck ? (commanderCards.length === 2 ? 98 : 99) : ''} cards to complete your deck.`
                      : 'Your deck is empty. Click "+ Add Cards" to search or import a complete decklist.'}
                  </p>
                  <div className="flex items-center justify-center gap-2.5 flex-wrap pt-1">
                    <button
                      onClick={() => onOpenSearch(activeCategoryTab)}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-md shadow-indigo-500/20 text-xs font-bold transition-colors cursor-pointer"
                    >
                      Search Cards Now
                    </button>
                    <button
                      onClick={() => {
                        setExportModalInitialTab('import');
                        setShowExportModal(true);
                      }}
                      className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5 text-fuchsia-400" />
                      <span>Import Deck</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Sideboard Tab */}
          {activeCategoryTab === 'sideboard' && (
            <div className="space-y-3">
              <h3 className="flex items-center gap-1.5 text-xs uppercase font-semibold text-slate-400"><Shield className="w-3.5 h-3.5 text-sky-400" /><span>Sideboard ({stats.sideboardCount})</span></h3>
              {sideCards.length > 0 ? (
                viewMode === 'piles' ? renderPilesView(sideCards) : renderCardListOrGrid(sideCards)
              ) : (
                <div className="p-8 text-center bg-slate-900/50 rounded-2xl border border-slate-800 text-slate-500 text-xs">
                  Sideboard is empty. Move cards here to swap between matches.
                </div>
              )}
            </div>
          )}

          {/* Maybeboard Tab */}
          {activeCategoryTab === 'maybeboard' && (
            <div className="space-y-3">
              <h3 className="flex items-center gap-1.5 text-xs uppercase font-semibold text-slate-400"><HelpCircle className="w-3.5 h-3.5 text-amber-400" /><span>Maybeboard / Tech ({stats.maybeboardCount})</span></h3>
              {maybeCards.length > 0 ? (
                viewMode === 'piles' ? renderPilesView(maybeCards) : renderCardListOrGrid(maybeCards)
              ) : (
                <div className="p-8 text-center bg-slate-900/50 rounded-2xl border border-slate-800 text-slate-500 text-xs">
                  Maybeboard is empty. Save experimental cards and upgrades here.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mana Curve & Stats Accordion (collapsed by default) */}
      <div className="pt-2">
        <button
          onClick={() => setShowStats(!showStats)}
          className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-900/60 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-violet-400" />
            Deck Statistics &amp; Mana Curve Analysis
          </span>
          {showStats ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showStats && (
          <div className="mt-3">
            <ManaCurveChart
                  stats={stats}
                  scope={statsScope}
                  onScopeChange={setStatsScope}
                  selectedCmc={selectedCmcFilter}
                  onSelectCmc={setSelectedCmcFilter}
                />
          </div>
        )}
      </div>

      {/* Delete Deck Footer Action */}
      <div className="pt-4 border-t border-slate-800 flex justify-end">
        <button
          onClick={() => {
            setConfirmState({
              isOpen: true,
              title: 'Delete Deck',
              message: `Are you sure you want to delete the deck "${deck.name}"?`,
              onConfirm: () => onDeleteDeck(deck.id)
            });
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-rose-400 hover:bg-rose-950/40 text-xs font-medium transition-colors cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
          <span>Delete This Deck</span>
        </button>
      </div>

      {/* Confirmation Modal */}
      <ConfirmModal
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        confirmText={confirmState.confirmText || 'Confirm'}
        cancelText={confirmState.cancelText || 'Cancel'}
        onConfirm={() => {
          confirmState.onConfirm();
          setConfirmState((prev) => ({ ...prev, isOpen: false }));
        }}
        onCancel={() => {
          if (confirmState.onCancel) {
            confirmState.onCancel();
          }
          setConfirmState((prev) => ({ ...prev, isOpen: false }));
        }}
      />

      {/* Card Detail / Oracle Inspector */}
      {showHandSimulator && (
        <Suspense fallback={null}>
          <SampleHandSimulator
            deck={deck}
            isOpen={showHandSimulator}
            onClose={() => setShowHandSimulator(false)}
            onSelectCard={onSelectCard}
          />
        </Suspense>
      )}

      {/* Export / Import Multi-format Modal */}
      {showExportModal && (
        <Suspense fallback={null}>
          <DeckExportModal
            initialTab={exportModalInitialTab}
            deck={{
              ...activeDeck,
              name: isHistoricalView ? activeDeck.name : title,
              description: isHistoricalView ? activeDeck.description : description,
              format: activeDeck.format,
              mtgNexusEditThreadUrl: nexusUrl || activeDeck.mtgNexusEditThreadUrl,
            }}
            isHistorical={isHistoricalView}
            existingDecks={DeckService.getLocalDecks()}
            isOpen={showExportModal}
            onClose={() => {
              setShowExportModal(false);
            }}
            onUpdateNexusUrl={(newUrl: string) => {
              const trimmed = newUrl.trim() || undefined;
              setNexusUrl(newUrl);
              const updated: Deck = {
                ...activeDeck,
                mtgNexusEditThreadUrl: trimmed,
              };
              onUpdateDeck(updated);
              setHasUnsavedChanges(true);
              DeckService.setDeckHasUnsavedChanges(activeDeck.id, true);
            }}
            onImportAsNewDeck={handleImportAsNewDeck}
            onImportAppendToDeck={handleAppendCardsToDeck}
            onImportOverwriteDeck={handleOverwriteDeck}
            onBatchImportCompleted={(count) => {
              setShowExportModal(false);
              if (onBatchImportCompleted) {
                onBatchImportCompleted(count);
              } else {
                onBack();
              }
            }}
          />
        </Suspense>
      )}

      {/* Pending Unsaved Changes Modal */}
      {showPendingChangesModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-in fade-in duration-200">
          <div
            className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pending-changes-modal-title"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-900/50">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="pending-changes-modal-title" className="text-base font-bold text-slate-100 flex items-center gap-2">
                    <span>Pending Changes</span>
                    <div className="flex items-center gap-1.5">
                      {pendingChanges.added.length > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold font-mono">
                          +{pendingChanges.added.reduce((sum, i) => sum + i.diffQuantity, 0)} Added
                        </span>
                      )}
                      {pendingChanges.deleted.length > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[11px] font-bold font-mono">
                          -{pendingChanges.deleted.reduce((sum, i) => sum + i.diffQuantity, 0)} Deleted
                        </span>
                      )}
                    </div>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Changes are in memory. Saving your deck will permanently persist them to the database.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowPendingChangesModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                title="Close pending changes modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* New Cards Added Section */}
              <div className="rounded-xl bg-slate-950/60 border border-emerald-500/30 p-3 flex flex-col">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-emerald-500/20">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-400 uppercase tracking-wider">
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Cards Added</span>
                    <span className="text-[11px] font-mono text-emerald-300 bg-emerald-950/80 px-1.5 py-0.5 rounded">
                      {pendingChanges.added.reduce((sum, i) => sum + i.diffQuantity, 0)}
                    </span>
                  </div>
                </div>

                {pendingChanges.added.length === 0 ? (
                  <div className="py-4 text-center text-slate-500 text-xs italic">
                    No cards have been added.
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                    {pendingChanges.added.map((item) => (
                      <div
                        key={`modal-added-${item.card.id}-${item.category}`}
                        className="group flex items-center justify-between gap-2 p-1.5 rounded-lg bg-emerald-950/20 hover:bg-emerald-950/40 border border-emerald-900/40 transition-colors text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold font-mono text-[11px] shrink-0">
                            +{item.diffQuantity}
                          </span>
                          <div
                            onClick={() => onSelectCard(toScryfallCard(item.card))}
                            onMouseEnter={(e) =>
                              onImageMouseEnter(e, {
                                imageUrl: getCardLargeImageUrl(item.card),
                                fallbackUrl: item.card.imageUrl,
                                name: item.card.name,
                                backImageUrl: item.card.backImageUrl,
                                scryfallId: item.card.scryfallId,
                              })
                            }
                            onMouseMove={onImageMouseMove}
                            onMouseLeave={onImageMouseLeave}
                            className="w-7 h-9 bg-slate-900 rounded overflow-hidden shrink-0 cursor-pointer border border-emerald-700/50"
                          >
                            <img
                              src={getCardImageUrl(item.card as any, 'small')}
                              alt={item.card.name}
                              className="w-full h-full object-cover"
                              onError={(e) => handleCardImageError(e, item.card as any)}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div
                              onClick={() => onSelectCard(toScryfallCard(item.card))}
                              className="font-medium text-slate-200 truncate hover:text-emerald-300 cursor-pointer"
                              title={item.card.name}
                            >
                              {item.card.name}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                              <span className="capitalize text-slate-500">{item.category}</span>
                              {item.card.manaCost && (
                                <ManaCostBadge manaCost={item.card.manaCost} size="xs" />
                              )}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleUndoAddedCard(item)}
                          className="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-slate-800/80 transition-colors shrink-0"
                          title="Undo addition (remove from deck)"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Cards Deleted Section */}
              <div className="rounded-xl bg-slate-950/60 border border-rose-500/30 p-3 flex flex-col">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-rose-500/20">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-rose-400 uppercase tracking-wider">
                    <Minus className="w-3.5 h-3.5" />
                    <span>Cards Deleted</span>
                    <span className="text-[11px] font-mono text-rose-300 bg-rose-950/80 px-1.5 py-0.5 rounded">
                      {pendingChanges.deleted.reduce((sum, i) => sum + i.diffQuantity, 0)}
                    </span>
                  </div>
                </div>

                {pendingChanges.deleted.length === 0 ? (
                  <div className="py-4 text-center text-slate-500 text-xs italic">
                    No cards have been deleted.
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                    {pendingChanges.deleted.map((item) => (
                      <div
                        key={`modal-deleted-${item.card.id}-${item.category}`}
                        className="group flex items-center justify-between gap-2 p-1.5 rounded-lg bg-rose-950/20 hover:bg-rose-950/40 border border-rose-900/40 transition-colors text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold font-mono text-[11px] shrink-0">
                            -{item.diffQuantity}
                          </span>
                          <div
                            onClick={() => onSelectCard(toScryfallCard(item.card))}
                            onMouseEnter={(e) =>
                              onImageMouseEnter(e, {
                                imageUrl: getCardLargeImageUrl(item.card),
                                fallbackUrl: item.card.imageUrl,
                                name: item.card.name,
                                backImageUrl: item.card.backImageUrl,
                                scryfallId: item.card.scryfallId,
                              })
                            }
                            onMouseMove={onImageMouseMove}
                            onMouseLeave={onImageMouseLeave}
                            className="w-7 h-9 bg-slate-900 rounded overflow-hidden shrink-0 cursor-pointer border border-rose-700/50 opacity-80"
                          >
                            <img
                              src={getCardImageUrl(item.card as any, 'small')}
                              alt={item.card.name}
                              className="w-full h-full object-cover grayscale-30"
                              onError={(e) => handleCardImageError(e, item.card as any)}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div
                              onClick={() => onSelectCard(toScryfallCard(item.card))}
                              className="font-medium text-slate-300 truncate hover:text-rose-300 cursor-pointer line-through text-slate-400"
                              title={item.card.name}
                            >
                              {item.card.name}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                              <span className="capitalize text-slate-500">{item.category}</span>
                              {item.card.manaCost && (
                                <ManaCostBadge manaCost={item.card.manaCost} size="xs" />
                              )}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRestoreDeletedCard(item)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors text-[11px] shrink-0 cursor-pointer"
                          title="Restore card back to deck"
                        >
                          <RotateCcw className="w-3 h-3 text-rose-300" />
                          <span>Restore</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
              <span className="text-xs text-slate-400">
                {pendingChanges.added.length === 0 && pendingChanges.deleted.length === 0
                  ? 'All changes have been undone or saved.'
                  : 'Undoing or restoring changes updates your draft instantly without shifting the background view.'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPendingChangesModal(false)}
                  className="px-4 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await handleSave();
                    setShowPendingChangesModal(false);
                  }}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/25 active:scale-98 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isSaving ? 'Saving...' : 'Save Deck'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Deck Comparison Modal */}
      {showCompareModal && (
        <Suspense fallback={null}>
          <DeckCompareModal
            isOpen={showCompareModal}
            onClose={() => setShowCompareModal(false)}
            deck={deck}
            historyList={historyList}
            initialBaseId={isHistoricalView ? selectedHistoryId : undefined}
            onHistoryUpdated={setHistoryList}
            onDeleteIteration={handleDeleteHistoricalIteration}
            onAddCard={handleAddCardFromCompare}
            onRemoveCard={handleRemoveCardFromCompare}
          />
        </Suspense>
      )}

      {/* Game Summary Modal */}
      {showGameSummaryModal && (
        <Suspense fallback={null}>
          <GameSummaryModal
            isOpen={showGameSummaryModal}
            onClose={() => setShowGameSummaryModal(false)}
            deck={activeDeck}
          />
        </Suspense>
      )}

      {/* Deck Stats & Mana Analysis Modal */}
      {showStatsModal && (
        <Suspense fallback={null}>
          <DeckStatsModal
            isOpen={showStatsModal}
            onClose={() => setShowStatsModal(false)}
            deck={activeDeck}
            stats={stats}
            scope={statsScope}
            onScopeChange={setStatsScope}
            selectedCmc={selectedCmcFilter}
            onSelectCmc={setSelectedCmcFilter}
            onApplyBasicBalance={handleApplyBasicBalance}
          />
        </Suspense>
      )}

      {/* Commander Recommendations Modal */}
      {showRecommendationsModal && (
        <Suspense fallback={null}>
          <CommanderRecommendationsModal
            isOpen={showRecommendationsModal}
            onClose={() => setShowRecommendationsModal(false)}
            deck={activeDeck}
            onAddCard={handleAddRecommendation}
          />
        </Suspense>
      )}

      {/* Binder Physical Checklist Modal */}
      {showBinderChecklistModal && (
        <Suspense fallback={null}>
          <BinderChecklistModal
            isOpen={showBinderChecklistModal}
            onClose={handleCloseBinderChecklistModal}
            cards={collectionCards}
            binders={binders}
            selectedBinderId={activeDeck.binderId || 'all'}
            onSelectBinderId={handleSelectBinderId}
            onUpdateCollectionCard={handleUpdateCollectionCardFromModal}
            onSelectCard={(c) => onSelectCard(cardToScryfallCard(c), 'binder')}
            activeDeck={activeDeck}
          />
        </Suspense>
      )}

      {/* 1-Second Delayed Image Hover Popup */}
      <ImageHoverPopup preview={hoverPreview} />
      <DualClickCardModal card={peekCard} onClose={() => setPeekCard(null)} />

      {/* Floating Action Dock: Live Card Count, Always-Available Save, and Go to Top */}
      <div className="fixed bottom-6 right-4 sm:right-6 z-40 flex items-center gap-2 bg-slate-900/95 backdrop-blur-md p-1.5 sm:p-2 rounded-2xl border border-slate-700/80 shadow-2xl shadow-black/80 ring-1 ring-white/10 transition-all">
        {/* Live Card Count Pill */}
        <div
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800/90 border border-slate-700 text-xs font-semibold text-slate-200 shadow-xs select-none"
          title={
            isCommanderDeck
              ? `Mainboard: ${stats.mainboardCount}/${commanderCards.length === 2 ? 98 : commanderCards.length === 1 ? 99 : 100}${commanderCards.length > 0 ? ` (Cmdr: ${commanderCards.length})` : ''}`
              : `Mainboard: ${stats.mainboardCount} cards`
          }
        >
          <Layers className="w-3.5 h-3.5 text-violet-400 shrink-0" />
          <span className="text-[11px] text-slate-400 font-medium hidden xs:inline">Main:</span>
          <span
            className={`font-mono font-bold ${
              isCommanderDeck
                ? stats.mainboardCount === (commanderCards.length === 2 ? 98 : commanderCards.length === 1 ? 99 : 100)
                  ? 'text-emerald-400'
                  : stats.mainboardCount > (commanderCards.length === 2 ? 98 : commanderCards.length === 1 ? 99 : 100)
                  ? 'text-rose-400'
                  : 'text-fuchsia-300'
                : 'text-violet-300'
            }`}
          >
            {stats.mainboardCount}{isCommanderDeck ? `/${commanderCards.length === 2 ? 98 : commanderCards.length === 1 ? 99 : 100}` : ''}
          </span>
        </div>

        {/* Floating Save Button */}
        {isHistoricalView ? (
          <button
            type="button"
            onClick={handleRestoreHistoricalIteration}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold bg-amber-600 hover:bg-amber-500 text-white shadow-md shadow-amber-600/30 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
            title="Restore this historical version as your active deck"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5 text-white" />
            )}
            <span>Restore</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => handleSave()}
            disabled={isSaving}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 sm:px-3.5 sm:py-1.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer disabled:opacity-50 shrink-0 shadow-md active:scale-95 ${
              hasUnsavedChanges
                ? 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white ring-2 ring-violet-400/80 shadow-indigo-500/30 animate-pulse-subtle'
                : 'bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700'
            }`}
            title={hasUnsavedChanges ? 'Save changes to API (Ctrl+S)' : 'Deck saved (Ctrl+S)'}
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
            ) : (
              <Save className={`w-3.5 h-3.5 ${hasUnsavedChanges ? 'text-amber-300' : 'text-slate-400'}`} />
            )}
            <span>{isSaving ? 'Saving...' : hasUnsavedChanges ? 'Save *' : 'Save'}</span>
          </button>
        )}

        {/* Go to Top Button */}
        <button
          type="button"
          onClick={() => scrollToTop({ smooth: true })}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-xs font-semibold transition-all cursor-pointer shadow-xs active:scale-95"
          title="Scroll back to top of deckbuilder"
        >
          <ChevronUp className="w-4 h-4 text-violet-400" />
          <span className="hidden sm:inline">Top</span>
        </button>
      </div>
    </div>
  );


  interface PileGroup {
    id: string;
    title: string;
    cards: DeckCard[];
    totalQuantity: number;
    totalPrice: number;
  }

  function groupCardsIntoPiles(cards: DeckCard[], sortBy: 'category' | 'cmc' | 'color' | 'name' | 'price'): PileGroup[] {
    if (cards.length === 0) return [];

    if (sortBy === 'price') {
      const priceBrackets = [
        { key: 'p50', title: '$50+', min: 50, max: Infinity },
        { key: 'p20', title: '$20 - $50', min: 20, max: 50 },
        { key: 'p10', title: '$10 - $20', min: 10, max: 20 },
        { key: 'p5', title: '$5 - $10', min: 5, max: 10 },
        { key: 'p2', title: '$2 - $5', min: 2, max: 5 },
        { key: 'p1', title: '$1 - $2', min: 1, max: 2 },
        { key: 'p0', title: 'Under $1', min: 0, max: 1 },
      ];

      const priceMap = new Map<string, DeckCard[]>();
      priceBrackets.forEach((b) => priceMap.set(b.key, []));

      cards.forEach((c) => {
        const price = getCardUnitPrice(c);
        const bracket = priceBrackets.find((b) => price >= b.min && price < b.max) || priceBrackets[priceBrackets.length - 1];
        priceMap.get(bracket.key)!.push(c);
      });

      const piles: PileGroup[] = [];
      priceBrackets.forEach((b) => {
        const pileCards = priceMap.get(b.key) || [];
        if (pileCards.length > 0) {
          pileCards.sort((a, b) => getCardUnitPrice(b) - getCardUnitPrice(a) || (typeof a?.name === 'string' ? a.name : '').localeCompare(typeof b?.name === 'string' ? b.name : ''));
          piles.push({
            id: `price-${b.key}`,
            title: b.title,
            cards: pileCards,
            totalQuantity: pileCards.reduce((s, c) => s + (c.quantity || 1), 0),
            totalPrice: pileCards.reduce((s, c) => s + (Number(getCardUnitPrice(c)) || 0) * (c.quantity || 1), 0),
          });
        }
      });
      return piles;
    }

    if (sortBy === 'cmc') {
      const cmcMap = new Map<string, DeckCard[]>();
      const cmcKeys = ['0', '1', '2', '3', '4', '5', '6', '7+'];
      cmcKeys.forEach((k) => cmcMap.set(k, []));

      cards.forEach((c) => {
        const cmc = Math.floor(c.cmc || 0);
        const key = cmc >= 7 ? '7+' : String(Math.max(0, cmc));
        if (!cmcMap.has(key)) cmcMap.set(key, []);
        cmcMap.get(key)!.push(c);
      });

      const piles: PileGroup[] = [];
      cmcKeys.forEach((key) => {
        const pileCards = cmcMap.get(key) || [];
        if (pileCards.length > 0) {
          pileCards.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base', numeric: true }) || (a.name || '').localeCompare(b.name || ''));
          piles.push({
            id: `cmc-${key}`,
            title: `${key} MV`,
            cards: pileCards,
            totalQuantity: pileCards.reduce((s, c) => s + (c.quantity || 1), 0),
            totalPrice: pileCards.reduce((s, c) => s + (Number(getCardUnitPrice(c)) || 0) * (c.quantity || 1), 0),
          });
        }
      });
      return piles;
    }

    if (sortBy === 'color') {
      const colorOrder = [
        { key: 'W', title: 'White' },
        { key: 'U', title: 'Blue' },
        { key: 'B', title: 'Black' },
        { key: 'R', title: 'Red' },
        { key: 'G', title: 'Green' },
        { key: 'multi', title: 'Multicolor' },
        { key: 'colorless', title: 'Artifacts & Colorless' },
        { key: 'land', title: 'Lands' },
      ];

      const colorMap = new Map<string, DeckCard[]>();
      colorOrder.forEach((o) => colorMap.set(o.key, []));

      cards.forEach((c) => {
        const group = getCardColorGroup(c);
        if (colorMap.has(group)) {
          colorMap.get(group)!.push(c);
        } else {
          colorMap.get('colorless')!.push(c);
        }
      });

      const piles: PileGroup[] = [];
      colorOrder.forEach((o) => {
        const pileCards = colorMap.get(o.key) || [];
        if (pileCards.length > 0) {
          pileCards.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base', numeric: true }) || (a.name || '').localeCompare(b.name || ''));
          piles.push({
            id: `color-${o.key}`,
            title: o.title,
            cards: pileCards,
            totalQuantity: pileCards.reduce((s, c) => s + (c.quantity || 1), 0),
            totalPrice: pileCards.reduce((s, c) => s + (Number(getCardUnitPrice(c)) || 0) * (c.quantity || 1), 0),
          });
        }
      });
      return piles;
    }

    if (sortBy === 'category') {
      const catOrder = [
        'Creatures',
        'Planeswalkers',
        'Battles',
        'Instants',
        'Sorceries',
        'Artifacts',
        'Enchantments',
        'Conspiracies',
        'Lands',
        'Other',
      ];

      const catMap = new Map<string, DeckCard[]>();
      catOrder.forEach((k) => catMap.set(k, []));

      cards.forEach((c) => {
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
        if (!t && c.name && isBasicLandName(c.name)) {
          t = 'basic land';
        }
        if (t.includes('creature') || t.includes('summon')) catMap.get('Creatures')!.push(c);
        else if (t.includes('planeswalker')) catMap.get('Planeswalkers')!.push(c);
        else if (t.includes('battle')) catMap.get('Battles')!.push(c);
        else if (t.includes('instant')) catMap.get('Instants')!.push(c);
        else if (t.includes('sorcery')) catMap.get('Sorceries')!.push(c);
        else if (t.includes('land')) catMap.get('Lands')!.push(c);
        else if (t.includes('artifact')) catMap.get('Artifacts')!.push(c);
        else if (t.includes('enchantment')) catMap.get('Enchantments')!.push(c);
        else if (t.includes('conspiracy')) catMap.get('Conspiracies')!.push(c);
        else catMap.get('Other')!.push(c);
      });

      const piles: PileGroup[] = [];
      catOrder.forEach((title) => {
        const pileCards = catMap.get(title) || [];
        if (pileCards.length > 0) {
          // When sorting by category, sort cards alphabetically by name within each category pile
          pileCards.sort((a, b) => (typeof a?.name === 'string' ? a.name : '').localeCompare(typeof b?.name === 'string' ? b.name : ''));
          piles.push({
            id: `cat-${title}`,
            title,
            cards: pileCards,
            totalQuantity: pileCards.reduce((s, c) => s + (c.quantity || 1), 0),
            totalPrice: pileCards.reduce((s, c) => s + (Number(getCardUnitPrice(c)) || 0) * (c.quantity || 1), 0),
          });
        }
      });
      return piles;
    }

    // Name sort: group into alphabetical buckets (A-C, D-F, G-I, J-L, M-O, P-R, S-U, V-Z)
    const alphaBuckets = [
      { key: 'A-C', regex: /^[A-C]/i },
      { key: 'D-F', regex: /^[D-F]/i },
      { key: 'G-I', regex: /^[G-I]/i },
      { key: 'J-L', regex: /^[J-L]/i },
      { key: 'M-O', regex: /^[M-O]/i },
      { key: 'P-R', regex: /^[P-R]/i },
      { key: 'S-U', regex: /^[S-U]/i },
      { key: 'V-Z', regex: /^[V-Z]/i },
      { key: 'Other', regex: /^[^A-Z]/i },
    ];

    const alphaMap = new Map<string, DeckCard[]>();
    alphaBuckets.forEach((b) => alphaMap.set(b.key, []));

    cards.forEach((c) => {
      const names = getCardNames(c);
      const effectiveName = (names.actualName || c.printed_name || c.name || '').trim();
      const bucket = alphaBuckets.find((b) => b.regex.test(effectiveName)) || alphaBuckets[alphaBuckets.length - 1];
      alphaMap.get(bucket.key)!.push(c);
    });

    const piles: PileGroup[] = [];
    alphaBuckets.forEach((b) => {
      const pileCards = alphaMap.get(b.key) || [];
      if (pileCards.length > 0) {
        pileCards.sort((a, b) => {
          const nameA = getCardNames(a).actualName || a.printed_name || a.name || '';
          const nameB = getCardNames(b).actualName || b.printed_name || b.name || '';
          return nameA.localeCompare(nameB);
        });
        piles.push({
          id: `alpha-${b.key}`,
          title: b.key,
          cards: pileCards,
          totalQuantity: pileCards.reduce((s, c) => s + (c.quantity || 1), 0),
          totalPrice: pileCards.reduce((s, c) => s + (Number(getCardUnitPrice(c)) || 0) * (c.quantity || 1), 0),
        });
      }
    });
    return piles;
  }

  interface PileCardsColumnProps {
    pile: PileGroup;
    renderCardPileItem: (card: DeckCard, index: number, totalInPile: number, isActive: boolean) => React.ReactNode;
  }

  function PileCardsColumn({ pile, renderCardPileItem }: PileCardsColumnProps) {
    const [activeCardIndex, setActiveCardIndex] = useState<number | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    const handleMouseEnter = () => {
      if (pile.cards.length === 1) {
        setActiveCardIndex(0);
      }
    };

    const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!containerRef.current || pile.cards.length === 0) return;

      if (pile.cards.length === 1) {
        setActiveCardIndex(0);
        return;
      }

      const rect = containerRef.current.getBoundingClientRect();
      const mouseY = e.clientY - rect.top;

      if (mouseY < 0) {
        setActiveCardIndex(null);
        return;
      }

      const children = containerRef.current.children;
      const BUTTON_ZONE_HEIGHT = 65; // px: gives plenty of room to click the buttons on the card before switching

      setActiveCardIndex((currentIdx) => {
        if (currentIdx === null) {
          // Initial entry into pile: activate whichever card is at mouseY
          for (let i = children.length - 1; i >= 0; i--) {
            const child = children[i] as HTMLElement;
            if (child && mouseY >= child.offsetTop) {
              return i;
            }
          }
          return 0;
        }

        const currentChild = children[currentIdx] as HTMLElement;
        const currentTop = currentChild ? currentChild.offsetTop : 0;

        // If mouse moved above current card's top, switch to the card above
        if (mouseY < currentTop) {
          for (let i = children.length - 1; i >= 0; i--) {
            const child = children[i] as HTMLElement;
            if (child && mouseY >= child.offsetTop) {
              return i;
            }
          }
          return 0;
        }

        // If mouse is within current card's button zone, DO NOT switch - let the user click the buttons!
        if (mouseY < currentTop + BUTTON_ZONE_HEIGHT) {
          return currentIdx;
        }

        // Mouse moved further down past the button zone: advance down the pile
        for (let i = children.length - 1; i > currentIdx; i--) {
          const prevChild = children[i - 1] as HTMLElement;
          if (prevChild && mouseY >= prevChild.offsetTop + BUTTON_ZONE_HEIGHT) {
            return i;
          }
        }

        return currentIdx;
      });
    };

    const handleMouseLeave = () => {
      setActiveCardIndex(null);
    };

    return (
      <div
        ref={containerRef}
        onMouseEnter={handleMouseEnter}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        className="flex flex-col relative w-full pt-1 pb-1"
      >
        {pile.cards.map((card, idx) =>
          renderCardPileItem(card, idx, pile.cards.length, activeCardIndex === idx)
        )}
      </div>
    );
  }

  function renderPilesView(cards: DeckCard[]) {
    if (cards.length === 0) {
      if (cardFilterQuery.trim() || ownershipFilter !== 'all') {
        return (
          <div className="text-center py-12 text-slate-400 text-sm bg-slate-900/40 rounded-2xl border border-slate-800/60 my-4 space-y-2">
            <div>
              No {ownershipFilter !== 'all' ? (ownershipFilter === 'owned' ? 'owned' : 'unowned / missing') : ''} cards match {cardFilterQuery ? `"${cardFilterQuery}"` : 'current filter criteria'}.
            </div>
            <button
              type="button"
              onClick={() => { setCardFilterQuery(''); setOwnershipFilter('all'); }}
              className="text-xs text-violet-400 hover:text-violet-300 underline font-semibold cursor-pointer"
            >
              Reset filters to show all cards
            </button>
          </div>
        );
      }
      return null;
    }
    const piles = groupCardsIntoPiles(cards, sortCardsBy);

    return (
      <div
        className="grid justify-center justify-items-center gap-2 sm:gap-2.5 items-start pt-2 pb-36 w-full"
        style={{
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 125px), 1fr))',
        }}
      >
        {piles.map((pile) => (
          <div key={pile.id} className="flex flex-col min-w-0 w-full max-w-[250px] bg-slate-900/40 rounded-xl p-1.5 sm:p-2 border border-slate-800/60 shadow-sm">
            {/* Pile Header */}
            <div className="flex items-center justify-between gap-1.5 pb-2 mb-2 border-b border-slate-800 text-xs">
              <span className="font-bold text-slate-200 truncate">{pile.title}</span>
              <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono">
                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-violet-300 font-bold">
                  {pile.totalQuantity}
                </span>
                <span className="text-slate-400">
                  ${pile.totalPrice.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Cascading Cards Stack with Scrub-down Hover */}
            <PileCardsColumn
              pile={pile}
              renderCardPileItem={renderCardPileItem}
            />
          </div>
        ))}
      </div>
    );
  }

  function renderCardPileItem(card: DeckCard, index: number, totalInPile: number, isActive: boolean) {
    const unitPrice = getCardUnitPrice(card);
    const thumbUrl =
      (card.imageUrl ? card.imageUrl.replace('version=small', 'version=normal') : undefined) ||
      (card.scryfallId ? `https://api.scryfall.com/cards/${card.scryfallId}?format=image&version=normal` : undefined);
    const backImgUrl = getCardBackImageUrl(card);
    const isFlipped = Boolean(backImgUrl && flippedDeckCardIds.has(card.id));
    const activePileImgUrl = isFlipped && backImgUrl ? backImgUrl : (thumbUrl || 'https://cards.scryfall.io/back.jpg');
    const isThisCommander =
      card.category === 'commander' ||
      commanderCards.some((c) => c.id === card.id || (c.name && card.name && c.name.toLowerCase() === card.name.toLowerCase()));

    return (
      <div
        key={card.id}
        style={{
          marginTop: index > 0 ? 'calc(-140% + 30px)' : '0',
          zIndex: isActive ? 50 : undefined,
        }}
        onClick={(e) => {
          if (wasChordTriggeredRecently()) return;
          if (e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (!(isThisCommander && card.quantity >= 1)) {
              handleUpdateCardQuantity(card.id, 1);
            }
            return;
          }
          if (e.altKey) {
            e.preventDefault();
            e.stopPropagation();
            handleUpdateCardQuantity(card.id, -1);
            return;
          }
          onImageClearPreview();
          onSelectCard(toScryfallCard(card));
        }}
        {...getCardChordProps({
          name: card.name,
          imageUrl: getCardLargeImageUrl(card),
          backImageUrl: backImgUrl || card.backImageUrl,
          scryfallId: card.scryfallId,
          manaCost: card.manaCost || card.mana_cost,
          typeLine: card.type_line || card.typeLine,
          price: unitPrice,
          isFoil: card.isFoil,
        })}
        className={`group relative aspect-[5/7] w-full rounded-xl overflow-hidden shadow-md transition-all duration-150 select-none cursor-pointer border bg-slate-950 ${
          isActive
            ? 'z-50 shadow-2xl scale-[1.55] origin-top border-violet-400 ring-2 ring-violet-500/70 shadow-black/90'
            : isThisCommander
            ? 'border-fuchsia-500/80 shadow-fuchsia-500/20'
            : 'border-slate-800'
        }`}
        title="Click to inspect | Shift+Click to +1 | Alt+Click to -1 | scrub mouse down pile | Right-Click / Dual-Click for large popup"
      >
        {/* Full Card Image */}
        <img
          src={activePileImgUrl}
          alt={card.name}
          loading="lazy"
          className="w-full h-full object-cover pointer-events-none select-none"
          referrerPolicy="no-referrer"
          onError={(e) => {
            if (isFlipped && thumbUrl && e.currentTarget.src !== thumbUrl) {
              e.currentTarget.src = thumbUrl;
            } else if (card.scryfallId && !e.currentTarget.src.includes('format=image')) {
              e.currentTarget.src = `https://api.scryfall.com/cards/${card.scryfallId}?format=image&version=normal`;
            }
          }}
        />
        {backImgUrl && (
          <CardFlipOverlayButton
            isFlipped={isFlipped}
            onToggle={() => toggleDeckCardFlip(card.id)}
            cardName={card.name}
            size="sm"
          />
        )}

        {/* Resting Badges on Top (visible when NOT hovered) */}
        <div
          className={`absolute top-1 left-1.5 flex items-center gap-1 z-10 pointer-events-none transition-opacity duration-150 ${
            isActive ? 'opacity-0' : 'opacity-100'
          }`}
        >
          {card.quantity > 1 && (
            <span className="px-1.5 py-0.5 rounded bg-slate-950/90 text-violet-300 font-mono font-bold text-[10px] border border-violet-500/40 shadow-sm backdrop-blur-xs">
              {card.quantity}x
            </span>
          )}
          {isThisCommander && (
            <span className="px-1.5 py-0.5 rounded bg-fuchsia-950/90 text-fuchsia-300 font-bold text-[9px] border border-fuchsia-500/40 shadow-sm flex items-center gap-0.5">
              <Crown className="w-2.5 h-2.5 text-fuchsia-400" /> Cmdr
            </span>
          )}
        </div>

        {card.isFoil && (
          <div
            className={`absolute top-1 right-1.5 z-10 bg-amber-950/90 border border-amber-600/60 rounded px-1 py-0.5 text-[9px] font-bold text-amber-300 flex items-center gap-0.5 shadow-sm pointer-events-none transition-opacity duration-150 ${
              isActive ? 'opacity-0' : 'opacity-100'
            }`}
          >
            <Sparkles className="w-2.5 h-2.5 text-amber-400" />
          </div>
        )}

        {/* Transparent Floating Action Bar on Hover */}
        <div
          className={`absolute top-1.5 inset-x-1.5 px-0.5 py-0.5 bg-transparent transition-all duration-150 flex items-center justify-between gap-1 z-30 pointer-events-none ${
            isActive ? 'opacity-100 scale-100' : 'opacity-0 scale-95'
          }`}
        >
          {/* Left: Compact Quantity Stepper */}
          <div className="flex items-center gap-0.5 bg-slate-950/75 backdrop-blur-xs rounded px-1 py-0.5 border border-slate-700/60 shadow-md shrink-0 pointer-events-auto">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleUpdateCardQuantity(card.id, -1);
              }}
              className="p-0.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
              title="Decrease quantity"
            >
              <Minus className="w-2.5 h-2.5" />
            </button>
            <span className="text-[10px] font-mono font-bold text-slate-200 px-0.5 min-w-[14px] text-center">
              {card.quantity}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleUpdateCardQuantity(card.id, 1);
              }}
              disabled={(isThisCommander || (isCommanderDeck && !canHaveAnyNumberOfCopies(card))) && card.quantity >= 1}
              className="p-0.5 rounded hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer disabled:opacity-20 disabled:cursor-not-allowed"
              title={(isThisCommander || (isCommanderDeck && !canHaveAnyNumberOfCopies(card))) ? 'Limited to 1 copy in Commander format' : 'Increase quantity'}
            >
              <Plus className="w-2.5 h-2.5" />
            </button>
          </div>

          {/* Right: Other Action Buttons (Category Selectors + Trash) */}
          <div className="flex items-center gap-1 shrink-0 pointer-events-auto">
            {/* Category Selector (or Commander Badge) */}
            {isThisCommander ? (
              <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-fuchsia-500/20 text-fuchsia-300 font-bold text-[10px] border border-fuchsia-500/30 shrink-0">
                <Crown className="w-2.5 h-2.5 text-fuchsia-400" /> Cmdr
              </span>
            ) : (
              <div className="flex items-center bg-slate-950/75 backdrop-blur-xs border border-slate-700/60 rounded overflow-hidden divide-x divide-slate-800 text-[10px] font-bold shadow-md shrink-0">
                {card.category !== 'main' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleChangeCardCategory(card.id, 'main');
                    }}
                    className="p-1 text-center text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    title="Move to Mainboard"
                  >
                    <Layers className="w-3 h-3 text-violet-400" />
                  </button>
                )}
                {/* Crown in category selector in Pile View */}
                {(canShowAssignPartnerButton(card) || canShowAssignCommanderButton(card)) && (() => {
                  const canPartnerPile = canShowAssignPartnerButton(card);
                  return (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (canPartnerPile) {
                          handleAssignAsPartner(card.id);
                        } else {
                          handleAssignAsCommander(card.id);
                        }
                      }}
                      className="p-1 text-center text-fuchsia-400 hover:text-white hover:bg-fuchsia-600/50 transition-colors cursor-pointer"
                      title={canPartnerPile ? 'Assign as Partner Commander' : 'Assign as Commander'}
                    >
                      <Crown className="w-3 h-3" />
                    </button>
                  );
                })()}
                {card.category !== 'sideboard' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleChangeCardCategory(card.id, 'sideboard');
                    }}
                    className="p-1 text-center text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    title="Move to Sideboard"
                  >
                    <Shield className="w-3 h-3 text-sky-400" />
                  </button>
                )}
                {card.category !== 'maybeboard' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleChangeCardCategory(card.id, 'maybeboard');
                    }}
                    className="p-1 text-center text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    title="Move to Maybeboard"
                  >
                    <HelpCircle className="w-3 h-3 text-amber-400" />
                  </button>
                )}
              </div>
            )}

            {/* Trash button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleRemoveCard(card.id);
              }}
              className="p-1 rounded bg-rose-950/80 hover:bg-rose-900 border border-rose-700/50 text-rose-300 transition-colors cursor-pointer shadow-md"
              title="Remove from deck"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          </div>
        </div>

        {/* Bottom Action Bar in Pile View: Full-width Assign as Commander / Partner Buttons */}
        {(canShowAssignCommanderButton(card) || canShowAssignPartnerButton(card)) && (
          <div
            className={`absolute bottom-1.5 inset-x-1.5 z-30 flex flex-col gap-1 transition-all duration-150 pointer-events-auto ${
              isActive ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-1 scale-95 pointer-events-none'
            }`}
          >
            {canShowAssignCommanderButton(card) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleAssignAsCommander(card.id);
                }}
                className="w-full flex items-center justify-center gap-1.5 py-1 px-2 rounded-lg text-[10px] font-bold shadow-lg transition-all cursor-pointer backdrop-blur-xs border bg-fuchsia-600/95 hover:bg-fuchsia-500 text-white border-fuchsia-400/70 shadow-fuchsia-500/25"
                title="Assign this card as Commander"
              >
                <Crown className="w-3 h-3 text-amber-300" />
                <span>Assign as Commander</span>
              </button>
            )}
            {canShowAssignPartnerButton(card) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleAssignAsPartner(card.id);
                }}
                className="w-full flex items-center justify-center gap-1.5 py-1 px-2 rounded-lg text-[10px] font-bold shadow-lg transition-all cursor-pointer backdrop-blur-xs border bg-gradient-to-r from-fuchsia-600 to-amber-600 hover:from-fuchsia-500 hover:to-amber-500 text-white border-fuchsia-400/70 shadow-fuchsia-500/25"
                title={`Assign ${card.name} as Partner Commander`}
              >
                <Crown className="w-3 h-3 text-amber-300" />
                <span>Assign as Partner</span>
              </button>
            )}
          </div>
        )}

      </div>
    );
  }

  function renderCardListOrGrid(cards: DeckCard[]) {
    if (cards.length === 0) {
      if (cardFilterQuery.trim() || ownershipFilter !== 'all') {
        return (
          <div className="text-center py-8 text-slate-400 text-sm bg-slate-900/40 rounded-xl border border-slate-800/60 my-2 space-y-2">
            <div>
              No {ownershipFilter !== 'all' ? (ownershipFilter === 'owned' ? 'owned' : 'unowned / missing') : ''} cards match {cardFilterQuery ? `"${cardFilterQuery}"` : 'current filter criteria'}.
            </div>
            <button
              type="button"
              onClick={() => { setCardFilterQuery(''); setOwnershipFilter('all'); }}
              className="text-xs text-violet-400 hover:text-violet-300 underline font-semibold cursor-pointer"
            >
              Reset filters to show all cards
            </button>
          </div>
        );
      }
      return null;
    }
    if (viewMode === 'grid') {
      return (
        <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-5 gap-4 sm:gap-5 pt-2">
          {cards.map((c) => renderCardGridItem(c))}
        </div>
      );
    }
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {cards.map((c) => renderCardRow(c))}
      </div>
    );
  }

  // Helper to extract high quality art-crop thumbnail URL for list view
  function getCardArtThumbnailUrl(card: DeckCard): string {
    const imgUris = (card as any).image_uris || (card as any).card_faces?.[0]?.image_uris;
    if (imgUris?.art_crop) return imgUris.art_crop;

    const rawUrl = card.imageUrl || (card as any).image_url;
    if (rawUrl && typeof rawUrl === 'string' && rawUrl.trim() !== '') {
      if (rawUrl.includes('/normal/')) {
        return rawUrl.replace('/normal/', '/art_crop/');
      }
      if (rawUrl.includes('/large/')) {
        return rawUrl.replace('/large/', '/art_crop/');
      }
      if (rawUrl.includes('/small/')) {
        return rawUrl.replace('/small/', '/art_crop/');
      }
      if (rawUrl.includes('version=normal') || rawUrl.includes('version=large') || rawUrl.includes('version=small')) {
        return rawUrl.replace(/version=(normal|large|small)/, 'version=art_crop');
      }
      if (rawUrl.includes('format=image') && !rawUrl.includes('version=')) {
        return `${rawUrl}&version=art_crop`;
      }
      if (rawUrl.includes('/art_crop/')) {
        return rawUrl;
      }
    }

    const scryId = card.scryfallId || (card as any).id;
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (scryId && uuidRegex.test(scryId)) {
      return `https://api.scryfall.com/cards/${scryId}?format=image&version=art_crop`;
    }

    if (card.name && typeof card.name === 'string') {
      const cleanName = card.name.split(' // ')[0].trim();
      return `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(cleanName)}&format=image&version=art_crop`;
    }

    return 'https://cards.scryfall.io/back.jpg';
  }

  // Helper row renderer
  function renderCardRow(card: DeckCard) {
    const unitPrice = getCardUnitPrice(card);
    const lineTotal = ((Number(unitPrice) || 0) * card.quantity).toFixed(2);
    const artThumbUrl = getCardArtThumbnailUrl(card);

    const isThisCommander = card.category === 'commander';
    const canPartnerRow = canShowAssignPartnerButton(card);
    const canSwapCmdrRow = canShowAssignCommanderButton(card);
    const canAddAsCommander = !isThisCommander && (canPartnerRow || canSwapCmdrRow);

    return (
      <div
        key={card.id}
        className={`group p-3 rounded-xl flex flex-col justify-between gap-2.5 transition-all border shadow-sm ${
          isThisCommander
            ? 'bg-fuchsia-950/25 border-fuchsia-500/50 shadow-fuchsia-500/5 hover:border-fuchsia-500'
            : 'bg-slate-900/80 border-slate-800 hover:border-slate-700 hover:bg-slate-900'
        }`}
      >
        {/* Top Row: Card Details */}
        <div className="flex items-center gap-3">
          {/* Card Art Thumbnail */}
          <div
            onClick={() => {
              if (wasChordTriggeredRecently()) return;
              onImageClearPreview();
              onSelectCard(toScryfallCard(card));
            }}
            {...getCardChordProps({
              name: card.name,
              imageUrl: getCardLargeImageUrl(card),
              backImageUrl: card.backImageUrl,
              scryfallId: card.scryfallId,
              manaCost: card.manaCost,
              typeLine: card.type_line,
              price: unitPrice,
              isFoil: card.isFoil,
            })}
            onMouseEnter={(e) =>
              onImageMouseEnter(e, {
                imageUrl: getCardLargeImageUrl(card),
                fallbackUrl: artThumbUrl,
                name: card.name,
                backImageUrl: card.backImageUrl,
                scryfallId: card.scryfallId,
              })
            }
            onMouseMove={onImageMouseMove}
            onMouseLeave={onImageMouseLeave}
            className="w-14 h-11 sm:w-16 sm:h-12 aspect-[4/3] rounded-lg bg-slate-950 overflow-hidden shrink-0 border border-slate-800 cursor-pointer hover:border-violet-400 transition-colors shadow-sm relative group/thumb"
            title="Click to inspect card | Hover for full card preview"
          >
            {artThumbUrl ? (
              <img
                src={artThumbUrl}
                alt={card.name}
                loading="lazy"
                className="w-full h-full object-cover transition-transform duration-200 group-hover/thumb:scale-105"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const target = e.currentTarget;
                  if (card.scryfallId && !target.src.includes(`cards/${card.scryfallId}`)) {
                    target.src = `https://api.scryfall.com/cards/${card.scryfallId}?format=image&version=art_crop`;
                  } else if (card.name && typeof card.name === 'string' && !target.src.includes('/cards/named')) {
                    const clean = card.name.split(' // ')[0].trim();
                    target.src = `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(clean)}&format=image&version=art_crop`;
                  } else if (card.imageUrl && target.src !== card.imageUrl) {
                    target.src = card.imageUrl;
                  } else if (!target.src.includes('back.jpg')) {
                    target.src = 'https://cards.scryfall.io/back.jpg';
                  }
                }}
              />
            ) : (
              <div className="w-full h-full bg-slate-800 flex items-center justify-center text-[10px] text-slate-400 font-bold">MTG</div>
            )}
          </div>

          {/* Info */}
          <div className="min-w-0 flex-1 flex flex-col justify-center">
            <div className="flex flex-wrap items-center gap-2">
              {(() => {
                const names = getCardNames(card);
                return (
                  <div className="flex flex-col min-w-0">
                    <span
                      onClick={() => onSelectCard(toScryfallCard(card))}
                      className="text-sm font-bold text-slate-200 hover:text-violet-400 cursor-pointer break-words leading-tight"
                      title={names.hasAlternateName ? `${names.actualName} (Oracle: ${names.oracleName})` : names.actualName}
                    >
                      {names.actualName}
                    </span>
                    {names.hasAlternateName && names.subtitle && (
                      <span
                        className="text-[10px] text-slate-400 italic truncate"
                        title={`Official Oracle name: ${names.oracleName}`}
                      >
                        {names.subtitle}
                      </span>
                    )}
                  </div>
                );
              })()}
              <div className="shrink-0 flex items-center gap-1.5 mt-0.5">
                <ManaCostBadge manaCost={card.mana_cost} size="sm" />
              </div>
            </div>
            
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 mt-1.5">
              {(() => {
                const rawType = (card.type_line || card.typeLine || '').trim();
                const isInvalid = isInvalidCardType(rawType);
                const frontT = getCardFrontTypeLine(card);
                const displayType = (!isInvalid ? rawType : (frontT ? (frontT.charAt(0).toUpperCase() + frontT.slice(1)) : (isBasicLandName(card.name) ? 'Basic Land' : '')));
                return displayType ? (
                  <span className="truncate max-w-[140px] sm:max-w-none">{displayType}</span>
                ) : null;
              })()}
              {isCardGamechanger(card) && (() => {
                const gcMeta = getGamechangerCategoryMeta(getCardGamechangerCategory(card));
                return (
                  <span
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/80 border border-amber-500/50 text-amber-300 font-bold text-[10px]"
                    title={gcMeta ? `Commander Gamechanger — ${gcMeta.label}` : 'Commander Gamechanger'}
                  >
                    <Zap className="w-2.5 h-2.5 text-amber-400 fill-amber-400" />
                    <span>{gcMeta ? `Gamechanger · ${gcMeta.label}` : 'Gamechanger'}</span>
                  </span>
                );
              })()}
              {(() => {
                const inCol = getCardOwnedQuantity(card);
                const canonicalName = getCardNames(card).oracleName || card.name;
                const cleanName = normalizeCardQuotes((typeof canonicalName === 'string' ? canonicalName : '').split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '')).trim().toLowerCase();
                const cross = crossDeckUsageMap.get(cleanName);
                const isOvercommitted = !activeDeck.isArchived && !canHaveAnyNumberOfCopies(card) && inCol > 0 && cross && cross.totalUsed > inCol;

                if (isOvercommitted) {
                  const deckListSummary = cross.decks.map((d) => abbreviateDeckName(d.deckName)).join(', ');
                  return (
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/80 border border-amber-500/50 text-amber-300 text-[10px] font-mono font-semibold"
                      title={`All ${inCol} copies in collection are in use across ${cross.decks.length} deck${cross.decks.length === 1 ? '' : 's'} (${deckListSummary}). Total used: ${cross.totalUsed}. Another copy may be required.`}
                    >
                      <Boxes className="w-2.5 h-2.5 text-amber-400" />
                      <span>In Use (${cross.totalUsed}/${inCol})</span>
                    </span>
                  );
                }

                if (inCol >= card.quantity) {
                  return (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-[10px] font-mono font-semibold" title={`Owned in collection (${inCol} copies)`}>
                      <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                      <span>Owned ({inCol})</span>
                    </span>
                  );
                }
                if (inCol > 0) {
                  return (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-500/40 text-amber-300 text-[10px] font-mono font-semibold" title={`Partially owned (${inCol} of ${card.quantity})`}>
                      <AlertCircle className="w-2.5 h-2.5 text-amber-400" />
                      <span>Have {inCol}/{card.quantity}</span>
                    </span>
                  );
                }
                return (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/70 border border-slate-800 text-slate-400 text-[10px] font-mono" title="Not owned in collection">
                    <span>Unowned</span>
                  </span>
                );
              })()}
            </div>
          </div>

          {/* Price */}
          <div className="text-right shrink-0 min-w-[3.5rem]">
            <span className="text-xs font-bold text-emerald-400 block">${lineTotal}</span>
            <span className="text-[10px] text-slate-500 block">${(Number(unitPrice) || 0).toFixed(2)}</span>
          </div>
        </div>

        {/* Bottom Row: Controls (Quantity, Location, Commander status, Remove) */}
        <div className="flex items-center justify-between gap-2">
          {isHistoricalView ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs font-bold text-slate-200 shadow-sm">
                {card.quantity}x
              </span>
              {isThisCommander && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40 text-[10px] font-bold">
                  <Crown className="w-3 h-3 text-fuchsia-400" />
                  <span>{commanderCards.length > 1 && commanderCards[1]?.id === card.id ? 'Partner' : 'Commander'}</span>
                </span>
              )}
              {card.isFoil && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-300 border border-amber-500/20 text-[10px] font-bold">
                  <Sparkles className="w-2.5 h-2.5" /> Foil
                </span>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 flex-wrap">
                {/* Quantity stepper */}
                <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg overflow-hidden shrink-0 shadow-sm">
                  <button
                    onClick={() => handleUpdateCardQuantity(card.id, -1)}
                    className="px-2 py-1 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                    title="Decrease"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-7 text-center text-xs font-bold text-slate-100">{card.quantity}</span>
                  <button
                    onClick={() => handleUpdateCardQuantity(card.id, 1)}
                    disabled={(isThisCommander || (isCommanderDeck && !canHaveAnyNumberOfCopies(card))) && card.quantity >= 1}
                    className="px-2 py-1 text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    title={(isThisCommander || (isCommanderDeck && !canHaveAnyNumberOfCopies(card))) ? 'Limited to 1 copy in Commander format' : 'Increase'}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Foil Toggle Button */}
                {(() => {
                  const canFoil = cardCanBeFoil(card as any);
                  const canNonfoil = cardCanBeNonfoil(card as any);
                  const isLocked = (!canFoil && !card.isFoil) || (!canNonfoil && card.isFoil);
                  const isEtched = Boolean(
                    card.finishes?.includes('etched') ||
                    card.frame_effects?.includes('etched') ||
                    card.promo_types?.includes('etched')
                  );
                  const foilLabel = isEtched && !card.foil && !card.finishes?.includes('foil') ? 'Etched' : 'Foil';
                  const btnTitle = !canFoil
                    ? "This version is not available in foil"
                    : !canNonfoil
                      ? `This version is only available in ${foilLabel.toLowerCase()}`
                      : card.isFoil
                        ? "Click to switch to Regular (non-foil)"
                        : `Click to switch to ${foilLabel}`;

                  return (
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => handleToggleCardFoil(card.id)}
                      title={btnTitle}
                      className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all border ${
                        isLocked
                          ? "opacity-60 cursor-not-allowed " + (card.isFoil ? "bg-fuchsia-950/80 border-amber-600/60 text-fuchsia-300" : "bg-slate-900 border-slate-800 text-slate-500")
                          : card.isFoil
                            ? "bg-fuchsia-950/80 hover:bg-fuchsia-900 border-amber-600/60 text-fuchsia-300 hover:text-white shadow-xs cursor-pointer active:scale-95"
                            : "bg-slate-900 hover:bg-slate-800 border-slate-800 hover:border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer active:scale-95"
                      }`}
                    >
                      {card.isFoil ? (
                        <>
                          <Sparkles className="w-3 h-3 text-amber-300" />
                          <span>{foilLabel}</span>
                        </>
                      ) : (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                          <span>Reg</span>
                        </>
                      )}
                    </button>
                  );
                })()}

                {/* Category Quick Move Buttons (EXCLUDED from Commander and current section) */}
                {!isThisCommander && (
                  <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg overflow-hidden divide-x divide-slate-800 shrink-0 font-medium shadow-sm">
                    {card.category !== 'main' && (
                      <button
                        onClick={() => handleChangeCardCategory(card.id, 'main')}
                        className="p-1.5 transition-colors text-slate-400 hover:bg-slate-800 hover:text-violet-300 cursor-pointer"
                        title="Move to Mainboard"
                      >
                        <Layers className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canAddAsCommander && (
                      <button
                        onClick={() => canPartnerRow ? handleAssignAsPartner(card.id) : handleAssignAsCommander(card.id)}
                        className="p-1.5 transition-colors text-slate-400 hover:bg-slate-800 hover:text-fuchsia-300 cursor-pointer"
                        title={canPartnerRow ? 'Assign as Partner Commander' : 'Assign as Commander'}
                      >
                        <Crown className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {card.category !== 'sideboard' && (
                      <button
                        onClick={() => handleChangeCardCategory(card.id, 'sideboard')}
                        className="p-1.5 transition-colors text-slate-400 hover:bg-slate-800 hover:text-sky-300 cursor-pointer"
                        title="Move to Sideboard"
                      >
                        <Shield className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {card.category !== 'maybeboard' && (
                      <button
                        onClick={() => handleChangeCardCategory(card.id, 'maybeboard')}
                        className="p-1.5 transition-colors text-slate-400 hover:bg-slate-800 hover:text-amber-300 cursor-pointer"
                        title="Move to Maybeboard"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {/* Commander Badge if active commander */}
                {isThisCommander && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40 text-[10px] font-bold">
                    <Crown className="w-3 h-3 text-fuchsia-400" />
                    <span>{commanderCards.length > 1 && commanderCards[1]?.id === card.id ? 'Partner' : 'Commander'}</span>
                  </span>
                )}

                {/* Assign as Commander Button */}
                {canSwapCmdrRow && (
                  <button
                    type="button"
                    onClick={() => handleAssignAsCommander(card.id)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all shadow-sm cursor-pointer bg-fuchsia-500/20 hover:bg-fuchsia-500 hover:text-slate-950 text-fuchsia-300 border border-fuchsia-500/40 hover:shadow-fuchsia-500/20"
                    title="Assign this card as Commander"
                  >
                    <Crown className="w-3.5 h-3.5 text-fuchsia-400" />
                    <span>Assign as Commander</span>
                  </button>
                )}

                {/* Assign as Partner Button */}
                {canPartnerRow && (
                  <button
                    type="button"
                    onClick={() => handleAssignAsPartner(card.id)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-fuchsia-600 to-amber-600 hover:from-fuchsia-500 hover:to-amber-500 text-white border border-fuchsia-400/40 text-xs font-bold transition-all shadow-sm cursor-pointer"
                    title={`Assign ${card.name} as Partner Commander`}
                  >
                    <Crown className="w-3.5 h-3.5 text-amber-300" />
                    <span>Assign as Partner</span>
                  </button>
                )}
              </div>

              {/* Remove Card */}
              <button
                onClick={() => handleRemoveCard(card.id)}
                className="p-1.5 rounded-md text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
                title="Remove card"
              >
                <X className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  function renderCardGridItem(card: DeckCard) {
    const unitPrice = getCardUnitPrice(card);
    const lineTotal = ((Number(unitPrice) || 0) * card.quantity).toFixed(2);
    const thumbUrl = card.imageUrl || (card.scryfallId ? `https://api.scryfall.com/cards/${card.scryfallId}?format=image&version=small` : undefined);
    const backImgUrl = getCardBackImageUrl(card);
    const isFlipped = Boolean(backImgUrl && flippedDeckCardIds.has(card.id));
    const activeGridImgUrl = isFlipped && backImgUrl ? backImgUrl : (thumbUrl || 'https://cards.scryfall.io/back.jpg');
    const isThisCommander = card.category === 'commander';
    const canPartnerGrid = canShowAssignPartnerButton(card);
    const canSwapCmdrGrid = canShowAssignCommanderButton(card);
    const canAddAsCommander = !isThisCommander && (canPartnerGrid || canSwapCmdrGrid);

    return (
      <div
        key={card.id}
        className={`group relative bg-slate-900 border rounded-xl overflow-hidden shadow-lg transition-all duration-200 flex flex-col justify-between ${
          isThisCommander ? 'border-fuchsia-500/70 shadow-fuchsia-500/10' : 'border-slate-800 hover:border-fuchsia-500/60'
        }`}
      >
        <div
          onClick={() => {
            if (wasChordTriggeredRecently()) return;
            onImageClearPreview();
            onSelectCard(toScryfallCard(card));
          }}
          {...getCardChordProps({
            name: card.name,
            imageUrl: getCardLargeImageUrl(card),
            backImageUrl: backImgUrl || card.backImageUrl,
            scryfallId: card.scryfallId,
            manaCost: card.manaCost,
            typeLine: card.type_line,
            price: unitPrice,
            isFoil: card.isFoil,
          })}
          className="cursor-pointer relative aspect-[5/7] bg-slate-950 overflow-hidden"
          title="Click to inspect, or Right+Left click together to pop up larger image"
        >
          <img
            src={activeGridImgUrl}
            alt={card.name}
            loading="lazy"
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
            referrerPolicy="no-referrer"
            onError={(e) => {
              if (isFlipped && thumbUrl && e.currentTarget.src !== thumbUrl) {
                e.currentTarget.src = thumbUrl;
              } else if (card.scryfallId && !e.currentTarget.src.includes('format=image')) {
                e.currentTarget.src = `https://api.scryfall.com/cards/${card.scryfallId}?format=image&version=small`;
              }
            }}
          />
          {backImgUrl && (
            <CardFlipOverlayButton
              isFlipped={isFlipped}
              onToggle={() => toggleDeckCardFlip(card.id)}
              cardName={card.name}
            />
          )}
          {isThisCommander && (
            <div className="absolute top-1.5 left-1.5 bg-fuchsia-950/95 border border-fuchsia-500/60 rounded-md px-1.5 py-0.5 text-[10px] font-bold text-fuchsia-300 flex items-center gap-1 shadow-md z-10">
              <Crown className="w-2.5 h-2.5 text-fuchsia-400" />
              {commanderCards.length > 1 && commanderCards[1]?.id === card.id ? 'Partner' : 'Commander'}
            </div>
          )}
          {isCardGamechanger(card) && (() => {
            const gcMeta = getGamechangerCategoryMeta(getCardGamechangerCategory(card));
            return (
              <div
                className={`absolute top-1.5 ${isThisCommander ? 'left-24' : 'left-1.5'} bg-amber-950/95 border border-amber-500/70 rounded-md px-1.5 py-0.5 text-[9px] font-bold text-amber-300 flex items-center gap-0.5 shadow-md z-10`}
                title={gcMeta ? `Commander Gamechanger (${gcMeta.label})` : 'Commander Gamechanger'}
              >
                <Zap className="w-2.5 h-2.5 text-amber-400 fill-amber-400" /> {gcMeta ? gcMeta.label : 'GC'}
              </div>
            );
          })()}
          {card.isFoil && (
            <div
              className="absolute top-1.5 right-1.5 bg-fuchsia-950/90 border border-amber-500/70 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-amber-300 flex items-center justify-center shadow-md z-10"
              title="Foil"
            >
              ★
            </div>
          )}
          <div className="absolute bottom-1.5 left-1.5 bg-slate-950/90 backdrop-blur-xs border border-slate-800 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-emerald-400 z-10">
            ${lineTotal}
          </div>
          {/* Ownership Badge in Grid Card */}
          <div className="absolute bottom-1.5 right-1.5 z-10">
            {(() => {
              const inCol = getCardOwnedQuantity(card);
              const canonicalName = getCardNames(card).oracleName || card.name;
              const cleanName = normalizeCardQuotes((typeof canonicalName === 'string' ? canonicalName : '').split(' // ')[0].replace(/\s*[\(\[].*?[\)\]]/g, '')).trim().toLowerCase();
              const cross = crossDeckUsageMap.get(cleanName);
              const isOvercommitted = !activeDeck.isArchived && !canHaveAnyNumberOfCopies(card) && inCol > 0 && cross && cross.totalUsed > inCol;

              if (isOvercommitted) {
                const deckListSummary = cross.decks.map((d) => abbreviateDeckName(d.deckName)).join(', ');
                return (
                  <span
                    className="bg-amber-950/95 border border-amber-500/80 rounded px-1.5 py-0.5 text-[9px] font-bold text-amber-300 flex items-center gap-0.5 shadow-xs backdrop-blur-xs"
                    title={`All ${inCol} collection copies in use across ${cross.decks.length} deck${cross.decks.length === 1 ? '' : 's'} (${deckListSummary}). Total used: ${cross.totalUsed}. Another copy may be required.`}
                  >
                    <Boxes className="w-2.5 h-2.5 text-amber-400" />
                    <span>In Use (${cross.totalUsed}/${inCol})</span>
                  </span>
                );
              }

              if (inCol >= card.quantity) {
                return (
                  <span className="bg-emerald-950/90 border border-emerald-500/60 rounded px-1.5 py-0.5 text-[9px] font-bold text-emerald-300 flex items-center gap-0.5 shadow-xs backdrop-blur-xs" title={`Owned in collection (${inCol} copies)`}>
                    <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400" />
                    <span>Owned</span>
                  </span>
                );
              }
              if (inCol > 0) {
                return (
                  <span className="bg-amber-950/90 border border-amber-500/60 rounded px-1.5 py-0.5 text-[9px] font-bold text-amber-300 flex items-center gap-0.5 shadow-xs backdrop-blur-xs" title={`Partially owned: ${inCol} of ${card.quantity}`}>
                    <AlertCircle className="w-2.5 h-2.5 text-amber-400" />
                    <span>{inCol}/{card.quantity}</span>
                  </span>
                );
              }
              return (
                <span className="bg-slate-950/90 border border-slate-800 rounded px-1.5 py-0.5 text-[9px] font-bold text-slate-400 flex items-center gap-0.5 shadow-xs backdrop-blur-xs" title="Unowned in collection">
                  <span>Unowned</span>
                </span>
              );
            })()}
          </div>
        </div>

        <div className="p-2.5 flex flex-col justify-between gap-2">
          <div>
            {(() => {
              const names = getCardNames(card);
              return (
                <div>
                  <h4
                    onClick={() => onSelectCard(toScryfallCard(card))}
                    className="text-xs font-semibold text-slate-200 break-words leading-tight hover:text-violet-400 cursor-pointer"
                    title={names.hasAlternateName ? `${names.actualName} (Oracle: ${names.oracleName})` : names.actualName}
                  >
                    {names.actualName}
                  </h4>
                  {names.hasAlternateName && names.subtitle && (
                    <div
                      className="text-[10px] text-slate-400 italic truncate"
                      title={`Official Oracle name: ${names.oracleName}`}
                    >
                      {names.subtitle}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="flex items-center justify-between border-t border-slate-800/60 pt-2">
            {isHistoricalView ? (
              <div className="flex items-center justify-between w-full text-xs text-slate-400 font-mono">
                <span className="font-bold text-slate-200">{card.quantity}x</span>
                <span className="text-[10px] uppercase font-semibold text-amber-400/80">Archived</span>
              </div>
            ) : (
              <>
                <div className="flex items-center bg-slate-950 border border-slate-800 rounded-md overflow-hidden text-xs">
                  <button
                    type="button"
                    onClick={() => handleUpdateCardQuantity(card.id, -1)}
                    className="px-1.5 py-0.5 hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    <Minus className="w-2.5 h-2.5" />
                  </button>
                  <span className="w-6 text-center font-bold text-slate-200 text-[11px] font-mono">
                    {card.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleUpdateCardQuantity(card.id, 1)}
                    disabled={(isThisCommander || (isCommanderDeck && !canHaveAnyNumberOfCopies(card))) && card.quantity >= 1}
                    className="px-1.5 py-0.5 hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                    title={(isThisCommander || (isCommanderDeck && !canHaveAnyNumberOfCopies(card))) ? 'Limited to 1 copy in Commander format' : 'Increase'}
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                </div>

                {/* Foil Toggle in Grid View */}
                {(() => {
                  const canFoil = cardCanBeFoil(card as any);
                  const canNonfoil = cardCanBeNonfoil(card as any);
                  const isLocked = (!canFoil && !card.isFoil) || (!canNonfoil && card.isFoil);
                  const isEtched = Boolean(
                    card.finishes?.includes('etched') ||
                    card.frame_effects?.includes('etched') ||
                    card.promo_types?.includes('etched')
                  );
                  const foilLabel = isEtched && !card.foil && !card.finishes?.includes('foil') ? 'Etched' : 'Foil';
                  const btnTitle = !canFoil
                    ? "This version is not available in foil"
                    : !canNonfoil
                      ? `This version is only available in ${foilLabel.toLowerCase()}`
                      : card.isFoil
                        ? "Click to switch to Regular (non-foil)"
                        : `Click to switch to ${foilLabel}`;

                  return (
                    <button
                      type="button"
                      disabled={isLocked}
                      onClick={() => handleToggleCardFoil(card.id)}
                      title={btnTitle}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 transition-all border ${
                        isLocked
                          ? "opacity-60 cursor-not-allowed " + (card.isFoil ? "bg-fuchsia-950/80 border-amber-600/60 text-fuchsia-300" : "bg-slate-900 border-slate-800 text-slate-500")
                          : card.isFoil
                            ? "bg-fuchsia-950/80 hover:bg-fuchsia-900 border-amber-600/60 text-fuchsia-300 hover:text-white shadow-xs cursor-pointer active:scale-95"
                            : "bg-slate-900 hover:bg-slate-800 border-slate-800 hover:border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer active:scale-95"
                      }`}
                    >
                      {card.isFoil ? (
                        <>
                          <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                          <span>{foilLabel}</span>
                        </>
                      ) : (
                        <>
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                          <span>Reg</span>
                        </>
                      )}
                    </button>
                  );
                })()}

                <button
                  type="button"
                  onClick={() => handleRemoveCard(card.id)}
                  className="p-1 rounded-md text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
                  title="Remove from deck"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </>
            )}
          </div>

          {/* Quick Category Relocation Buttons (EXCLUDED from Commander and current section) */}
          {!isThisCommander && (
            <div className="flex items-center bg-slate-950 border border-slate-800 rounded-lg overflow-hidden divide-x divide-slate-800 shadow-xs mt-1 w-full justify-around">
              {card.category !== 'main' && (
                <button
                  type="button"
                  onClick={() => handleChangeCardCategory(card.id, 'main')}
                  className="flex-1 py-1 flex items-center justify-center transition-colors text-slate-400 hover:bg-slate-800 hover:text-violet-300 cursor-pointer"
                  title="Move to Mainboard"
                >
                  <Layers className="w-3.5 h-3.5" />
                </button>
              )}

              {canAddAsCommander && (
                <button
                  type="button"
                  onClick={() => canPartnerGrid ? handleAssignAsPartner(card.id) : handleAssignAsCommander(card.id)}
                  className="flex-1 py-1 flex items-center justify-center transition-colors text-fuchsia-400 hover:bg-slate-800 hover:text-fuchsia-300 cursor-pointer"
                  title={canPartnerGrid ? 'Assign as Partner Commander' : 'Assign as Commander'}
                >
                  <Crown className="w-3.5 h-3.5" />
                </button>
              )}

              {card.category !== 'sideboard' && (
                <button
                  type="button"
                  onClick={() => handleChangeCardCategory(card.id, 'sideboard')}
                  className="flex-1 py-1 flex items-center justify-center transition-colors text-slate-400 hover:bg-slate-800 hover:text-sky-300 cursor-pointer"
                  title="Move to Sideboard"
                >
                  <Shield className="w-3.5 h-3.5" />
                </button>
              )}

              {card.category !== 'maybeboard' && (
                <button
                  type="button"
                  onClick={() => handleChangeCardCategory(card.id, 'maybeboard')}
                  className="flex-1 py-1 flex items-center justify-center transition-colors text-slate-400 hover:bg-slate-800 hover:text-amber-300 cursor-pointer"
                  title="Move to Maybeboard"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Dedicated Assign as Commander button in Grid View */}
          {canSwapCmdrGrid && (
            <button
              type="button"
              onClick={() => handleAssignAsCommander(card.id)}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all shadow-sm cursor-pointer mt-1 bg-fuchsia-500/25 hover:bg-fuchsia-500 hover:text-slate-950 text-fuchsia-300 border border-fuchsia-500/40 hover:shadow-fuchsia-500/20"
              title="Assign this card as Commander"
            >
              <Crown className="w-3.5 h-3.5 text-fuchsia-400" />
              <span>Assign as Commander</span>
            </button>
          )}

          {/* Dedicated Assign as Partner button in Grid View */}
          {canPartnerGrid && (
            <button
              type="button"
              onClick={() => handleAssignAsPartner(card.id)}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-gradient-to-r from-fuchsia-600 to-amber-600 hover:from-fuchsia-500 hover:to-amber-500 text-white border border-fuchsia-400/40 text-[10px] font-bold transition-all shadow-sm cursor-pointer mt-1"
              title={`Assign ${card.name} as Partner Commander`}
            >
              <Crown className="w-3.5 h-3.5 text-amber-300" />
              <span>Assign as Partner</span>
            </button>
          )}

        </div>
      </div>
    );
  }
};
