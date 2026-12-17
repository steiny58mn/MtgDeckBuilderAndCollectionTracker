import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CheckSquare,
  Square,
  Boxes,
  Search,
  CheckCircle2,
  Copy,
  Check,
  RotateCcw,
  X,
  FileSpreadsheet,
  AlertTriangle,
  FolderOpen,
  ArrowUpDown,
  Table2,
  LayoutGrid,
  ExternalLink,
} from 'lucide-react';
import { Binder, Deck, DeckCard } from '../types/mtg';
import { compareCardsByColor } from '../utils/deckUtils';
import { toHighResImageUrl } from '../services/api';
import { useImageHoverPreview, ImageHoverPopup } from './ImageHoverPopup';
import {
  ChecklistPrintDeckUsage,
  abbreviateDeckName,
} from '../utils/checklistPrint';
import {
  ChecklistPrintButtonGroup,
  getSavedPrintColumns,
  CHECKLIST_COLS_SYNC_EVENT,
} from './ChecklistPrintButtonGroup';
import { getCardNames, normalizeCardQuotes } from '../utils/cardNameUtils';

export interface CrossDeckUsageInfo {
  cardName: string;
  totalUsed: number;
  decks: { deckId: string; deckName: string; quantity: number }[];
}

export interface DeckChecklistProps {
  deck: Deck;
  activeCategoryTab?: 'main' | 'sideboard' | 'maybeboard';
  binders?: Binder[];
  selectedBinderId: string;
  onSelectBinderId?: (binderId: string) => void;
  getCardOwnedQuantity: (
    cardOrName: { name?: string; scryfallId?: string } | string | null | undefined
  ) => number;
  crossDeckUsageMap: Map<string, CrossDeckUsageInfo>;
  ownershipStats: {
    owned: number;
    needed: number;
    missingPrice: number;
  };
  completionPct: number;
  onPrintChecklist: (columns?: 1 | 2 | 3 | 4) => void;
  onSelectCard: (card: DeckCard) => void;
  onOpenBinderChecklist?: () => void;
}

interface DeckChecklistEntry {
  card: DeckCard;
  id: string;
  displayName: string;
  subtitle?: string;
  hasAlternateName: boolean;
  oracleName: string;
  quantity: number;
  totalOwned: number;
  totalInOtherDecks: number;
  otherDecks: ChecklistPrintDeckUsage[];
  isOwned: boolean;
  isMissing: boolean;
  missingCount: number;
  setInfo: string;
  setCode: string;
  collectorNumber: string;
  category: string;
  categoryBadgeLabel: string | null;
  isFoil: boolean;
  unitPrice: number;
}

const ONE_COL_VIEW_STORAGE_KEY = 'mtg_checklist_1col_view';

const getSavedOneColView = (): 'table' | 'cards' => {
  try {
    const saved = localStorage.getItem(ONE_COL_VIEW_STORAGE_KEY);
    if (saved === 'cards' || saved === 'table') return saved;
  } catch {}
  return 'table';
};

const getCategoryBadgeLabel = (category?: string): string | null => {
  const cat = (category || 'main').toLowerCase();
  if (cat === 'commander') return 'Cmdr';
  if (cat === 'sideboard') return 'Side';
  if (cat === 'maybeboard') return 'Maybe';
  return null;
};

const getCategoryOrder = (category?: string): number => {
  const cat = (category || 'main').toLowerCase();
  if (cat === 'commander') return 0;
  if (cat === 'main') return 1;
  if (cat === 'sideboard') return 2;
  if (cat === 'maybeboard') return 3;
  return 4;
};

export const DeckChecklist: React.FC<DeckChecklistProps> = ({
  deck,
  activeCategoryTab = 'main',
  binders = [],
  selectedBinderId = 'all',
  onSelectBinderId,
  getCardOwnedQuantity = (_cardOrName) => 0,
  crossDeckUsageMap = new Map(),
  onPrintChecklist,
  onSelectCard,
  onOpenBinderChecklist,
}) => {
  // Synchronized columns (1, 2, 3, or 4) shared with print preview & More dropdown
  const [columns, setColumns] = useState<1 | 2 | 3 | 4>(getSavedPrintColumns);
  const [oneColView, setOneColView] = useState<'table' | 'cards'>(getSavedOneColView);

  useEffect(() => {
    const handleSync = (e: Event) => {
      const customEvent = e as CustomEvent<1 | 2 | 3 | 4>;
      if (customEvent.detail && [1, 2, 3, 4].includes(customEvent.detail)) {
        setColumns(customEvent.detail);
      } else {
        setColumns(getSavedPrintColumns());
      }
    };

    window.addEventListener(CHECKLIST_COLS_SYNC_EVENT, handleSync);
    window.addEventListener('storage', handleSync);
    return () => {
      window.removeEventListener(CHECKLIST_COLS_SYNC_EVENT, handleSync);
      window.removeEventListener('storage', handleSync);
    };
  }, []);

  const handleSetOneColView = useCallback((mode: 'table' | 'cards') => {
    setOneColView(mode);
    try {
      localStorage.setItem(ONE_COL_VIEW_STORAGE_KEY, mode);
    } catch {}
  }, []);

  // Search, filter & sort
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<
    'all' | 'owned' | 'missing' | 'other-decks' | 'unchecked' | 'checked'
  >('all');
  const [sortBy, setSortBy] = useState<
    'name' | 'color' | 'category' | 'price-desc' | 'missing-first'
  >(() => {
    try {
      const saved = localStorage.getItem('deck_checklist_sort_by');
      if (
        saved === 'name' ||
        saved === 'color' ||
        saved === 'category' ||
        saved === 'price-desc' ||
        saved === 'missing-first'
      ) {
        return saved;
      }
    } catch {}
    return 'name';
  });

  useEffect(() => {
    try {
      localStorage.setItem('deck_checklist_sort_by', sortBy);
    } catch {}
  }, [sortBy]);

  const [copiedToast, setCopiedToast] = useState<string | null>(null);

  // Interactive checkoff state persisted per deck in localStorage
  const storageKey = `deck_checklist_checked_${deck.id || 'draft'}`;
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return new Set(parsed);
      }
    } catch {}
    return new Set<string>();
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        setCheckedIds(Array.isArray(parsed) ? new Set(parsed) : new Set());
      } else {
        setCheckedIds(new Set());
      }
    } catch {
      setCheckedIds(new Set());
    }
  }, [storageKey]);

  const toggleCheck = useCallback(
    (cardId: string) => {
      setCheckedIds((prev) => {
        const next = new Set(prev);
        if (next.has(cardId)) {
          next.delete(cardId);
        } else {
          next.add(cardId);
        }
        try {
          localStorage.setItem(storageKey, JSON.stringify(Array.from(next)));
        } catch {}
        return next;
      });
    },
    [storageKey]
  );

  const checkAll = useCallback(
    (ids: string[]) => {
      setCheckedIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.add(id));
        try {
          localStorage.setItem(storageKey, JSON.stringify(Array.from(next)));
        } catch {}
        return next;
      });
    },
    [storageKey]
  );

  const uncheckPile = useCallback(
    (pileIds: string[]) => {
      const idSet = new Set(pileIds);
      setCheckedIds((prev) => {
        const next = new Set(prev);
        idSet.forEach((id) => next.delete(id));
        try {
          if (next.size === 0) {
            localStorage.removeItem(storageKey);
          } else {
            localStorage.setItem(storageKey, JSON.stringify(Array.from(next)));
          }
        } catch {}
        return next;
      });
    },
    [storageKey]
  );

  const activePileLabel =
    activeCategoryTab === 'sideboard'
      ? 'Sideboard'
      : activeCategoryTab === 'maybeboard'
      ? 'Maybeboard'
      : 'Mainboard';

  // Build checklist entries strictly from the chosen pile (Mainboard+Commander, Sideboard, or Maybeboard)
  const entries = useMemo<DeckChecklistEntry[]>(() => {
    return (Array.isArray(deck?.cards) ? deck.cards : [])
      .filter((card): card is DeckCard => {
        if (!card || typeof card !== 'object') return false;
        const cat = (card.category || 'main').toLowerCase();
        if (activeCategoryTab === 'sideboard') return cat === 'sideboard';
        if (activeCategoryTab === 'maybeboard') return cat === 'maybeboard';
        return cat === 'main' || cat === 'commander';
      })
      .map((card) => {
      const names = getCardNames(card);
      const displayName = names.actualName || (typeof card.name === 'string' ? card.name : '') || 'Unknown Card';
      const canonicalName = names.oracleName || (typeof card.name === 'string' ? card.name : '') || '';
      const cleanName = normalizeCardQuotes(
        (typeof canonicalName === 'string' ? canonicalName : '')
          .split(' // ')[0]
          .replace(/\s*[\(\[].*?[\)\]]/g, '')
      )
        .trim()
        .toLowerCase();

      const totalOwned = getCardOwnedQuantity(card);
      const quantity = card.quantity || 1;
      const isOwned = totalOwned >= quantity;
      const isMissing = !isOwned;
      const missingCount = isMissing ? Math.max(1, quantity - totalOwned) : 0;

      const cross = cleanName ? crossDeckUsageMap.get(cleanName) : undefined;
      const rawOtherDecks =
        cross && cross.decks ? cross.decks.filter((d) => d.deckId !== deck.id) : [];
      const totalInOtherDecks = rawOtherDecks.reduce(
        (sum, d) => sum + (d.quantity || 1),
        0
      );
      const otherDecks: ChecklistPrintDeckUsage[] = rawOtherDecks.map((d) => ({
        deckId: d.deckId,
        deckName: abbreviateDeckName(d.deckName),
        quantity: d.quantity,
      }));

      const rawSetVal =
        card.set ||
        (card as any).set_code ||
        (card as any).setCode ||
        '';
      const setCode = (typeof rawSetVal === 'string' ? rawSetVal : String(rawSetVal || '')).toUpperCase();
      const collectorNumber = String(
        card.collector_number ||
          card.collectorNumber ||
          (card as any).CollectorNumber ||
          ''
      );
      const setInfo = setCode
        ? collectorNumber
          ? `${setCode} #${collectorNumber}`
          : setCode
        : collectorNumber
        ? `#${collectorNumber}`
        : '';

      const rawPrice =
        card.isFoil && card.priceUsdFoil ? card.priceUsdFoil : card.priceUsd || 0;
      const unitPrice =
        typeof rawPrice === 'number' ? rawPrice : parseFloat(String(rawPrice)) || 0;

      return {
        card,
        id: card.id,
        displayName,
        subtitle: names.subtitle,
        hasAlternateName: names.hasAlternateName,
        oracleName: names.oracleName || card.name || '',
        quantity,
        totalOwned,
        totalInOtherDecks,
        otherDecks,
        isOwned,
        isMissing,
        missingCount,
        setInfo,
        setCode,
        collectorNumber,
        category: card.category || 'main',
        categoryBadgeLabel: getCategoryBadgeLabel(card.category),
        isFoil: Boolean(card.isFoil),
        unitPrice,
      };
    });
  }, [deck.cards, deck.id, activeCategoryTab, getCardOwnedQuantity, crossDeckUsageMap]);

  // Filter and sort entries
  const displayedEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = entries.filter((entry) => {
      if (q) {
        const haystack = `${entry.displayName} ${entry.oracleName} ${
          entry.card.name || ''
        } ${entry.setCode} ${entry.card.type_line || ''} ${entry.category}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      const isChecked = checkedIds.has(entry.id);
      if (filterMode === 'owned') return entry.isOwned;
      if (filterMode === 'missing') return entry.isMissing;
      if (filterMode === 'other-decks') return entry.totalInOtherDecks > 0;
      if (filterMode === 'unchecked') return !isChecked;
      if (filterMode === 'checked') return isChecked;
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'color') {
        return compareCardsByColor(a.card, b.card);
      }
      if (sortBy === 'category') {
        const catDiff = getCategoryOrder(a.category) - getCategoryOrder(b.category);
        if (catDiff !== 0) return catDiff;
        return a.displayName.localeCompare(b.displayName);
      }
      if (sortBy === 'price-desc') {
        if (b.unitPrice !== a.unitPrice) return b.unitPrice - a.unitPrice;
        return a.displayName.localeCompare(b.displayName);
      }
      if (sortBy === 'missing-first') {
        if (a.isMissing !== b.isMissing) return a.isMissing ? -1 : 1;
        return a.displayName.localeCompare(b.displayName);
      }
      return a.displayName.localeCompare(b.displayName);
    });
  }, [entries, searchQuery, filterMode, sortBy, checkedIds]);

  // Summary metrics scoped to the active pile
  const totalCopies = useMemo(
    () => entries.reduce((sum, e) => sum + e.quantity, 0),
    [entries]
  );
  const pileOwnedCopies = useMemo(
    () => entries.reduce((sum, e) => sum + Math.min(e.quantity, e.totalOwned), 0),
    [entries]
  );
  const pileCompletionPct =
    totalCopies > 0 ? Math.round((pileOwnedCopies / totalCopies) * 100) : 0;
  const ownedEntryCount = useMemo(
    () => entries.filter((e) => e.isOwned).length,
    [entries]
  );
  const missingEntryCount = entries.length - ownedEntryCount;
  const inOtherDecksCount = useMemo(
    () => entries.filter((e) => e.totalInOtherDecks > 0).length,
    [entries]
  );
  const checkedCount = useMemo(
    () => entries.filter((e) => checkedIds.has(e.id)).length,
    [entries, checkedIds]
  );
  const checkedPct =
    entries.length > 0 ? Math.round((checkedCount / entries.length) * 100) : 0;

  // Hover preview
  const {
    activePreview: hoverPreview,
    handleMouseEnter: onImageMouseEnter,
    handleMouseMove: onImageMouseMove,
    handleMouseLeave: onImageMouseLeave,
    clearPreview: onImageClearPreview,
  } = useImageHoverPreview(150);

  const activeBinderName =
    selectedBinderId === 'all'
      ? 'All Binders (Collection)'
      : binders.find((b) => b.id === selectedBinderId)?.name || 'Selected Binder';

  const handleCopyTextChecklist = () => {
    const lines = displayedEntries.map((entry) => {
      const mark = checkedIds.has(entry.id) ? '[X]' : '[ ]';
      const cmdrTag = entry.category === 'commander' ? ' (Cmdr)' : entry.categoryBadgeLabel ? ` (${entry.categoryBadgeLabel})` : '';
      const foilTag = entry.isFoil ? ' *Foil*' : '';
      const setPart = entry.setInfo ? ` (${entry.setInfo})` : '';
      const otherDecksPart =
        entry.otherDecks.length > 0
          ? ` -> OTHER DECKS: ${entry.otherDecks.map((d) => d.deckName).join(', ')}`
          : '';
      const missingPart = entry.isMissing
        ? ` [MISSING ${entry.missingCount}x]`
        : '';
      return `${mark} ${entry.quantity}x ${entry.displayName}${cmdrTag}${setPart}${foilTag} [Owned: ${entry.totalOwned}]${otherDecksPart}${missingPart}`;
    });

    const header = `=== Deck Checklist (${activePileLabel}): ${deck.name || 'Untitled Deck'} (${pileOwnedCopies}/${totalCopies} owned - ${pileCompletionPct}%) ===\n\n`;
    navigator.clipboard.writeText(header + lines.join('\n'));
    setCopiedToast(`Copied ${displayedEntries.length} cards`);
    setTimeout(() => setCopiedToast(null), 2500);
  };

  // Multi-column grid classes respecting selected 1C / 2C / 3C / 4C layout
  const gridColsClass =
    columns === 1
      ? 'grid grid-cols-1 gap-1.5'
      : columns === 2
      ? 'grid grid-cols-1 sm:grid-cols-2 gap-2'
      : columns === 3
      ? 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2'
      : 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-1.5';

  const showOneColTable = columns === 1 && oneColView === 'table';

  return (
    <div className="flex flex-col bg-slate-950 text-slate-100 rounded-2xl border border-slate-800 shadow-2xl p-4 sm:p-5">
      {/* Header Bar - Mirrors Print Checklist Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-950/80 border border-emerald-500/40 text-emerald-400 shrink-0">
            <CheckSquare className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-white tracking-tight truncate">
                Deck Checklist: {deck.name || 'Untitled Deck'}
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-violet-950/70 border border-violet-500/40 text-violet-300 text-[10px] font-bold uppercase tracking-wider">
                {activePileLabel}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-bold uppercase tracking-wider">
                {deck.format || 'Commander'}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs font-mono font-semibold">
                {pileCompletionPct}% Owned
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px]">
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                {activePileLabel}: <strong className="text-white">{entries.length}</strong> cards (
                <strong className="text-white">{totalCopies}</strong> copies)
              </span>
              <span className="px-2 py-0.5 rounded bg-emerald-950/50 border border-emerald-500/30 text-emerald-300">
                Owned: <strong>{pileOwnedCopies} / {totalCopies}</strong>
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                Layout: <strong className="text-emerald-400">{columns} Column{columns > 1 ? 's' : ''}</strong>
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-400">
                Binder: <strong className="text-slate-200">{activeBinderName}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Right Controls: Binder selector, 1-Col Table/Cards, Copy, Print + Columns */}
        <div className="flex items-center gap-2 flex-wrap">
          {binders.length > 0 && onSelectBinderId && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300">
              <FolderOpen className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              <select
                value={selectedBinderId}
                onChange={(e) => onSelectBinderId(e.target.value)}
                className="bg-transparent text-white font-semibold text-xs focus:outline-none cursor-pointer max-w-[140px]"
                title="Choose which binder to check deck ownership against"
              >
                <option value="all" className="bg-slate-900 text-white">
                  All Binders
                </option>
                {binders.map((b) => (
                  <option key={b.id} value={b.id} className="bg-slate-900 text-white">
                    {b.name}
                  </option>
                ))}
              </select>
              <a
                href={
                  selectedBinderId && selectedBinderId !== 'all'
                    ? `?binder=${encodeURIComponent(selectedBinderId)}`
                    : '?tab=collection'
                }
                target="_blank"
                rel="noopener noreferrer"
                className="p-0.5 rounded text-slate-400 hover:text-emerald-400 transition-colors"
                title="Open binder in a new tab"
              >
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}

          {/* 1-Column Table / Cards Toggle (mirrors print preview) */}
          {columns === 1 && (
            <div className="inline-flex items-center bg-slate-900 border border-slate-800 rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => handleSetOneColView('table')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  oneColView === 'table'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="1-Column Table Layout (mirrors print table)"
              >
                <Table2 className="w-3 h-3" />
                <span>Table</span>
              </button>
              <button
                type="button"
                onClick={() => handleSetOneColView('cards')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  oneColView === 'cards'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="1-Column Card Entries Layout"
              >
                <LayoutGrid className="w-3 h-3" />
                <span>Cards</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleCopyTextChecklist}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 transition-colors cursor-pointer shadow-xs"
            title="Copy deck checklist to clipboard"
          >
            {copiedToast ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-300" />
            )}
            <span>{copiedToast ? 'Copied!' : 'Copy List'}</span>
          </button>

          {/* Column Switcher (1C, 2C, 3C, 4C) + Print button synchronized with print layout */}
          <ChecklistPrintButtonGroup
            onPrint={onPrintChecklist}
            columns={columns}
            onColumnsChange={setColumns}
            size="normal"
          />

          {onOpenBinderChecklist && (
            <button
              type="button"
              onClick={onOpenBinderChecklist}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-emerald-300 text-xs font-medium transition-colors cursor-pointer"
              title="Open Full Physical Binder Checklist Audit Modal"
            >
              <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden xl:inline">Binder Audit</span>
            </button>
          )}
        </div>
      </div>

      {/* Gathering Verification Progress Banner */}
      <div className="py-2.5 px-3.5 my-3 rounded-xl bg-slate-900/90 border border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
        <div className="flex-1 space-y-1.5">
          <div className="flex items-center justify-between text-slate-300 font-medium">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Checked off <strong className="text-white font-mono">{checkedCount}</strong> of{' '}
                <strong className="text-white font-mono">{entries.length}</strong> deck entries
              </span>
            </span>
            <span className="font-mono text-emerald-400 font-bold">{checkedPct}%</span>
          </div>
          <div className="w-full bg-slate-950 rounded-full h-1.5 overflow-hidden border border-slate-800">
            <div
              className="bg-emerald-500 h-full transition-all duration-300 rounded-full"
              style={{ width: `${checkedPct}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <div
            className="px-2.5 py-1 rounded-lg bg-violet-950/60 border border-violet-600/40 text-violet-300 font-mono text-[11px] flex items-center gap-1.5"
            title="Deck cards that also have copies in other active decks"
          >
            <Boxes className="w-3.5 h-3.5 text-violet-400" />
            <span>{inOtherDecksCount} in Other Decks</span>
          </div>

          <button
            type="button"
            onClick={() => checkAll(displayedEntries.map((e) => e.id))}
            className="px-2.5 py-1 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-500/50 text-emerald-300 font-semibold text-[11px] transition-colors cursor-pointer"
            title="Check all currently displayed cards"
          >
            Check All Filtered
          </button>

          {checkedCount > 0 && (
            <button
              type="button"
              onClick={() => uncheckPile(entries.map((e) => e.id))}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-400 hover:text-slate-200 text-[11px] transition-colors cursor-pointer flex items-center gap-1"
              title={`Reset checkmarks for ${activePileLabel}`}
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Search, Sort & Filter Pills */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pb-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter deck checklist by card name, set, or type..."
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-7 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500/60"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 shrink-0">
            <ArrowUpDown className="w-3 h-3 text-slate-400" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="bg-transparent text-emerald-400 font-semibold text-xs focus:outline-none cursor-pointer"
              title="Sort checklist cards"
            >
              <option value="name" className="bg-slate-900 text-white">
                Sort: A-Z (Print Default)
              </option>
              <option value="color" className="bg-slate-900 text-white">
                Sort: Color (WUBRG • Multi • Lands)
              </option>
              <option value="category" className="bg-slate-900 text-white">
                Sort: Category (Cmdr / Main / Side)
              </option>
              <option value="price-desc" className="bg-slate-900 text-white">
                Sort: Highest Price
              </option>
              <option value="missing-first" className="bg-slate-900 text-white">
                Sort: Missing First
              </option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
              filterMode === 'all'
                ? 'bg-emerald-600 text-white font-bold'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            All ({entries.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('owned')}
            className={`px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
              filterMode === 'owned'
                ? 'bg-emerald-700 text-white font-bold'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            Owned ({ownedEntryCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('missing')}
            className={`px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
              filterMode === 'missing'
                ? 'bg-amber-600 text-white font-bold'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            Missing ({missingEntryCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('other-decks')}
            className={`px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer flex items-center gap-1 ${
              filterMode === 'other-decks'
                ? 'bg-violet-600 text-white font-bold'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
            title="Show deck cards that also appear in other active decks"
          >
            <Boxes className="w-3 h-3" />
            <span>Other Decks ({inOtherDecksCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('unchecked')}
            className={`px-2.5 py-1 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
              filterMode === 'unchecked'
                ? 'bg-slate-700 text-white font-bold'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            Unchecked ({entries.length - checkedCount})
          </button>
        </div>
      </div>

      {/* Checklist Content - Mirrors Print View (1-Col Table OR 1/2/3/4-Col Card Grid) */}
      <div
        className={`rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden ${
          showOneColTable ? '' : 'p-2 sm:p-2.5'
        }`}
      >
        {displayedEntries.length === 0 ? (
          <div className="py-12 text-center text-slate-400 space-y-2">
            <FileSpreadsheet className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-medium">
              {entries.length === 0
                ? `No cards in ${activePileLabel}.`
                : `No ${activePileLabel.toLowerCase()} cards match the current checklist filter.`}
            </p>
            {(searchQuery || filterMode !== 'all') && entries.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilterMode('all');
                }}
                className="text-xs text-emerald-400 hover:underline cursor-pointer"
              >
                Reset checklist filters
              </button>
            )}
          </div>
        ) : showOneColTable ? (
          /* 1-Column Table View (exact mirror of generateChecklistHtml 1-Col Table) */
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="bg-slate-900/95 border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <th className="py-2 px-2.5 w-9 text-center">✓</th>
                  <th className="py-2 px-2 w-16 text-center">Deck Qty</th>
                  <th className="py-2 px-2.5">Card Name</th>
                  <th className="py-2 px-2 w-16 text-center">Finish</th>
                  <th
                    className="py-2 px-2 w-24 text-center"
                    title="Total copies owned in collection"
                  >
                    Total Owned
                  </th>
                  <th
                    className="py-2 px-2 w-24 text-center"
                    title="Copies currently in other decks"
                  >
                    Other Decks
                  </th>
                  <th className="py-2 px-2.5">Other Decks with Copies / Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {displayedEntries.map((entry) => {
                  const isChecked = checkedIds.has(entry.id);
                  return (
                    <tr
                      key={entry.id}
                      className={`transition-colors ${
                        isChecked
                          ? 'bg-emerald-950/20 text-slate-400 hover:bg-emerald-950/30'
                          : entry.isMissing
                          ? 'bg-amber-950/15 hover:bg-amber-950/25 text-slate-200'
                          : 'hover:bg-slate-800/40 text-slate-200'
                      }`}
                    >
                      <td className="py-2 px-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => toggleCheck(entry.id)}
                          className={`p-0.5 rounded transition-transform active:scale-90 cursor-pointer ${
                            isChecked
                              ? 'text-emerald-400 hover:text-emerald-300'
                              : 'text-slate-600 hover:text-slate-300'
                          }`}
                          title={isChecked ? 'Mark unchecked' : 'Mark checked'}
                        >
                          {isChecked ? (
                            <CheckSquare className="w-4 h-4 fill-emerald-950" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="py-2 px-2 text-center font-mono font-bold">
                        <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-white text-[11px]">
                          {entry.quantity}x
                        </span>
                      </td>
                      <td className="py-2 px-2.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            onClick={() => onSelectCard(entry.card)}
                            onMouseEnter={(e) =>
                              onImageMouseEnter(e, {
                                imageUrl: toHighResImageUrl(
                                  entry.card.imageUrl,
                                  entry.card.scryfallId
                                ),
                                fallbackUrl: entry.card.imageUrl,
                                name: entry.displayName,
                              })
                            }
                            onMouseMove={onImageMouseMove}
                            onMouseLeave={onImageMouseLeave}
                            className={`font-semibold cursor-pointer transition-colors ${
                              isChecked
                                ? 'line-through text-slate-400'
                                : 'text-white hover:text-emerald-300'
                            }`}
                            title={
                              entry.hasAlternateName
                                ? `${entry.displayName} (Oracle: ${entry.oracleName}) — Click to inspect`
                                : 'Click to inspect card'
                            }
                          >
                            {entry.displayName}
                          </span>
                          {entry.setInfo && (
                            <span className="font-mono italic text-[10px] text-slate-400 uppercase">
                              {entry.setInfo}
                            </span>
                          )}
                          {entry.categoryBadgeLabel && (
                            <span className="px-1.5 py-0.2 rounded bg-indigo-950/80 border border-indigo-500/40 text-indigo-300 text-[10px] font-semibold">
                              {entry.categoryBadgeLabel}
                            </span>
                          )}
                        </div>
                        {entry.hasAlternateName && entry.subtitle && (
                          <div className="text-[10px] text-slate-400 italic">
                            {entry.subtitle}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2 text-center">
                        {entry.isFoil ? (
                          <span
                            className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-fuchsia-950/80 border border-amber-500/50 text-amber-300 text-[10px] font-bold"
                            title="Foil"
                          >
                            ★
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500">Normal</span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-center font-mono font-bold">
                        <span
                          className={
                            entry.totalOwned >= entry.quantity
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }
                        >
                          {entry.totalOwned}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-center font-mono font-bold">
                        <span
                          className={
                            entry.totalInOtherDecks > 0
                              ? 'text-violet-300'
                              : 'text-slate-500 font-normal'
                          }
                        >
                          {entry.totalInOtherDecks}
                        </span>
                      </td>
                      <td className="py-2 px-2.5 text-[11px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {entry.isMissing && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/80 border border-amber-500/50 text-amber-300 font-bold text-[10px]">
                              <AlertTriangle className="w-2.5 h-2.5 text-amber-400" />
                              <span>Missing ({entry.missingCount}x needed)</span>
                            </span>
                          )}
                          {entry.otherDecks.length > 0 ? (
                            entry.otherDecks.map((d, idx) => (
                              <span
                                key={d.deckId || idx}
                                className="px-1.5 py-0.5 rounded bg-violet-950/60 border border-violet-500/35 text-violet-200 text-[10px]"
                              >
                                <b>{d.quantity}x</b> in &ldquo;{d.deckName}&rdquo;
                              </span>
                            ))
                          ) : !entry.isMissing ? (
                            <span className="text-slate-500">—</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* Multi-Column Card Grid View (mirrors print card-entry layout across 1C, 2C, 3C, 4C) */
          <div className={gridColsClass}>
            {displayedEntries.map((entry) => {
              const isChecked = checkedIds.has(entry.id);
              const isFourCol = columns === 4;
              const compactDecksText =
                entry.otherDecks.length > 0
                  ? `${isFourCol ? 'D: ' : 'Decks: '}${entry.otherDecks
                      .map((d) => d.deckName)
                      .join(', ')}`
                  : '';

              return (
                <div
                  key={entry.id}
                  className={`rounded-lg border transition-all flex flex-col justify-between gap-1 ${
                    isFourCol ? 'p-1.5' : columns === 3 ? 'p-2' : 'p-2.5'
                  } ${
                    isChecked
                      ? 'bg-emerald-950/25 border-emerald-500/35 text-slate-400 hover:bg-emerald-950/35'
                      : entry.isMissing
                      ? 'bg-amber-950/20 border-amber-500/40 hover:border-amber-400/60 text-slate-200'
                      : 'bg-slate-950/80 border-slate-800/90 hover:border-slate-700 hover:bg-slate-900/90 text-slate-200'
                  }`}
                >
                  {/* Entry Header: Checkbox + Qty + Name + Foil/Cat + Owned/Other/Missing Pills */}
                  <div className="flex items-start justify-between gap-1.5 min-w-0">
                    <div className="flex items-start gap-1.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleCheck(entry.id)}
                        className={`mt-0.5 rounded transition-transform active:scale-90 cursor-pointer shrink-0 ${
                          isChecked
                            ? 'text-emerald-400 hover:text-emerald-300'
                            : 'text-slate-600 hover:text-slate-300'
                        }`}
                        title={isChecked ? 'Mark unchecked' : 'Mark checked'}
                      >
                        {isChecked ? (
                          <CheckSquare
                            className={`${isFourCol ? 'w-3.5 h-3.5' : 'w-4 h-4'} fill-emerald-950`}
                          />
                        ) : (
                          <Square className={isFourCol ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span
                            className={`px-1 py-0.2 rounded bg-slate-800 border border-slate-700 font-mono font-bold text-white shrink-0 ${
                              isFourCol ? 'text-[9px]' : 'text-[10px]'
                            }`}
                          >
                            {entry.quantity}x
                          </span>
                          <span
                            onClick={() => onSelectCard(entry.card)}
                            onMouseEnter={(e) =>
                              onImageMouseEnter(e, {
                                imageUrl: toHighResImageUrl(
                                  entry.card.imageUrl,
                                  entry.card.scryfallId
                                ),
                                fallbackUrl: entry.card.imageUrl,
                                name: entry.displayName,
                              })
                            }
                            onMouseMove={onImageMouseMove}
                            onMouseLeave={onImageMouseLeave}
                            className={`font-semibold cursor-pointer truncate max-w-full transition-colors ${
                              isFourCol ? 'text-[11px]' : 'text-xs'
                            } ${
                              isChecked
                                ? 'line-through text-slate-400'
                                : 'text-white hover:text-emerald-300'
                            }`}
                            title={
                              entry.hasAlternateName
                                ? `${entry.displayName} (Oracle: ${entry.oracleName}) — Click to inspect`
                                : `${entry.displayName} — Click to inspect`
                            }
                          >
                            {entry.displayName}
                          </span>
                          {entry.isFoil && (
                            <span
                              className="inline-flex items-center justify-center px-1 py-0 rounded bg-fuchsia-950/80 border border-amber-500/60 text-amber-300 text-[9px] font-bold shrink-0"
                              title="Foil"
                            >
                              ★
                            </span>
                          )}
                          {entry.categoryBadgeLabel && (
                            <span className="px-1 py-0 rounded bg-indigo-950/80 border border-indigo-500/40 text-indigo-300 text-[9px] font-semibold shrink-0">
                              {entry.categoryBadgeLabel}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right Status Pills (mirrors Tot / Oth / !MISS in print view) */}
                    <div className="flex items-center gap-1 shrink-0">
                      {entry.isMissing && (
                        <span
                          className={`px-1 py-0.2 rounded bg-amber-950/90 border border-amber-500/60 text-amber-300 font-bold ${
                            isFourCol ? 'text-[8.5px]' : 'text-[9.5px]'
                          }`}
                          title={`Missing ${entry.missingCount} copy/copies`}
                        >
                          {isFourCol ? '!M' : '!MISS'}
                        </span>
                      )}
                      <span
                        className={`px-1 py-0.2 rounded bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 font-mono ${
                          isFourCol ? 'text-[8.5px]' : 'text-[9.5px]'
                        }`}
                        title={`Total copies owned in collection: ${entry.totalOwned}`}
                      >
                        {isFourCol ? 'T:' : 'Tot:'}
                        <b>{entry.totalOwned}</b>
                      </span>
                      <span
                        className={`px-1 py-0.2 rounded border font-mono ${
                          isFourCol ? 'text-[8.5px]' : 'text-[9.5px]'
                        } ${
                          entry.totalInOtherDecks > 0
                            ? 'bg-violet-950/80 border-violet-500/50 text-violet-200'
                            : 'bg-slate-900 border-slate-700/80 text-slate-400'
                        }`}
                        title={`Copies in other active decks: ${entry.totalInOtherDecks}`}
                      >
                        {isFourCol ? 'O:' : 'Oth:'}
                        <b>{entry.totalInOtherDecks}</b>
                      </span>
                    </div>
                  </div>

                  {/* Entry Bottom: Other Decks Usage + Set # */}
                  <div
                    className={`flex items-center justify-between gap-2 pl-5 ${
                      isFourCol ? 'text-[9px]' : 'text-[10px]'
                    }`}
                  >
                    <div className="min-w-0 truncate text-violet-300 font-medium">
                      {compactDecksText ? (
                        <span title={compactDecksText}>{compactDecksText}</span>
                      ) : entry.isMissing ? (
                        <span className="text-amber-400/90">
                          Need {entry.missingCount}x
                        </span>
                      ) : null}
                    </div>
                    {entry.setInfo && (
                      <span className="font-mono italic text-slate-500 uppercase shrink-0 ml-auto">
                        {entry.setInfo}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Hover Card Image Preview */}
      <ImageHoverPopup preview={hoverPreview} onDismiss={onImageClearPreview} />
    </div>
  );
};
