import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { ConfirmModal } from "./ConfirmModal";
import React, { useState, useEffect } from 'react';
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
  Boxes
} from 'lucide-react';
import { Deck, MTGFormat, CollectionCard } from '../types/mtg';
import {
  calculateDeckStats,
  buildCollectionLookup,
  calculateDeckCompletion,
  buildCrossDeckUsageMap,
  canHaveAnyNumberOfCopies,
} from '../utils/deckUtils';
import { getCardNames, normalizeCardQuotes } from '../utils/cardNameUtils';
import { DeckExportModal } from './DeckExportModal';
import { DeckService } from '../services/deckService';
import { scrollToTop } from '../utils/scrollUtils';

interface DeckListProps {
  isActive?: boolean;
  decks: Deck[];
  onSelectDeck: (deck: Deck) => void;
  onCreateDeck: (newDeck: Partial<Deck>) => void;
  onDuplicateDeck: (deck: Deck) => void;
  onDeleteDeck: (deckId: string) => void;
  onToggleArchiveDeck?: (deck: Deck, isArchived: boolean) => Promise<void> | void;
  onSaveDeck?: (deckToSave: Deck) => Promise<void> | void;
  onImportDeck?: (newDeck: Deck, shouldSaveCurrentDeck: boolean) => Promise<void>;
  onImportOverwriteDeck?: (overwrittenDeck: Deck, originalDeck?: Deck) => Promise<void>;
  onBatchImportCompleted?: (count: number) => void;
}

export const DeckList: React.FC<DeckListProps> = ({
  isActive = true,
  decks,
  onSelectDeck,
  onCreateDeck,
  onDuplicateDeck,
  onDeleteDeck,
  onToggleArchiveDeck,
  onSaveDeck,
  onImportDeck,
  onImportOverwriteDeck,
  onBatchImportCompleted,
}) => {
  const [filterFormat, setFilterFormat] = useState<string>('all');
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [confirmState, setConfirmState] = useState<{isOpen: boolean, title: string, message: string, onConfirm: () => void}>({isOpen: false, title: '', message: '', onConfirm: () => {}});
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importTargetDeck, setImportTargetDeck] = useState<Deck | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'completion' | 'updated'>('name');
  useBodyScrollLock(showCreateModal);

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

  const collectionLookupCache = React.useMemo(() => {
    return new Map<string, ReturnType<typeof buildCollectionLookup>>();
  }, [collectionCards]);

  const getLookupForDeck = React.useCallback((d: Deck) => {
    const key = d.binderId || '__all__';
    let lookup = collectionLookupCache.get(key);
    if (!lookup) {
      lookup = buildCollectionLookup(collectionCards, d.binderId);
      collectionLookupCache.set(key, lookup);
    }
    return lookup;
  }, [collectionCards, collectionLookupCache]);

  const getDeckCompletion = React.useCallback((d: Deck) => {
    return calculateDeckCompletion(d, getLookupForDeck(d));
  }, [getLookupForDeck]);

  const crossDeckUsageMap = React.useMemo(() => buildCrossDeckUsageMap(decks), [decks]);

  const getDeckInUseCount = React.useCallback((d: Deck): number => {
    if (d.isArchived) return 0;
    const lookup = getLookupForDeck(d);
    const seen = new Set<string>();
    let count = 0;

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
        count += 1;
      }
    });

    return count;
  }, [getLookupForDeck, crossDeckUsageMap]);

  // New deck form state
  const [newDeckName, setNewDeckName] = useState('');
  const [newDeckFormat, setNewDeckFormat] = useState<MTGFormat>('commander');
  const [newDeckDesc, setNewDeckDesc] = useState('');

  const safeDecks = React.useMemo(() => (Array.isArray(decks) ? decks.filter(Boolean) : []), [decks]);
  const activeDecksCount = React.useMemo(() => safeDecks.filter((d) => !d.isArchived).length, [safeDecks]);
  const archivedDecksCount = React.useMemo(() => safeDecks.filter((d) => Boolean(d.isArchived)).length, [safeDecks]);

  const filteredDecks = safeDecks
    .filter((d) => {
      const matchArchive =
        archiveFilter === 'all'
          ? true
          : archiveFilter === 'archived'
            ? Boolean(d.isArchived)
            : !d.isArchived;
      const matchFormat = filterFormat === 'all' || d.format === filterFormat;
      const matchSearch = 
        !searchQuery.trim() || 
        (typeof d.name === 'string' ? d.name : '').toLowerCase().includes(searchQuery.toLowerCase()) || 
        (typeof d.description === 'string' ? d.description : '').toLowerCase().includes(searchQuery.toLowerCase()) ||
        (typeof d.commanderName === 'string' ? d.commanderName : '').toLowerCase().includes(searchQuery.toLowerCase());
      return matchArchive && matchFormat && matchSearch;
    })
    .sort((a, b) => {
      if (sortBy === 'completion') {
        const compA = getDeckCompletion(a).pct;
        const compB = getDeckCompletion(b).pct;
        if (compB !== compA) return compB - compA;
      } else if (sortBy === 'updated') {
        const timeA = a.updatedAt || a.createdAt || 0;
        const timeB = b.updatedAt || b.createdAt || 0;
        if (timeB !== timeA) return timeB - timeA;
      }
      return String(a?.name || '').localeCompare(String(b?.name || ''), undefined, { sensitivity: 'base', numeric: true });
    });

  useEffect(() => {
    console.log(`[DeckList] 📋 State check: ${decks.length} total deck(s), ${filteredDecks.length} matching filter.`, {
      totalDecks: decks.length,
      filteredDecks: filteredDecks.length,
      filterFormat,
      searchQuery,
      deckSummaries: decks.map(d => ({ id: d.id, name: d.name, format: d.format, cardCount: d.cards?.length || 0 })),
    });
    if (decks.length === 0) {
      console.warn('[DeckList] ⚠️ Showing "No decks found": decks prop array is empty (0 decks loaded from storage/API).');
    } else if (filteredDecks.length === 0) {
      console.warn(`[DeckList] ⚠️ Showing "No decks found": all ${decks.length} deck(s) were filtered out by format "${filterFormat}" or search query "${searchQuery}".`);
    }
  }, [decks, filteredDecks.length, filterFormat, searchQuery]);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeckName.trim()) return;

    onCreateDeck({
      name: newDeckName.trim(),
      format: newDeckFormat,
      description: newDeckDesc.trim(),
      cards: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    setNewDeckName('');
    setNewDeckDesc('');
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

  return (
    <div className="space-y-6">
      {/* Top Controls: Filter tabs & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {/* Search bar */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search decks by name, commander, or tag..."
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-4 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-fuchsia-500"
          />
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
              All ({decks.length})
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
            onChange={(e) => setSortBy(e.target.value as any)}
            className="bg-slate-900 border border-slate-800 text-slate-300 rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:border-fuchsia-500 cursor-pointer"
          >
            <option value="name">Name (A–Z)</option>
            <option value="completion">Collection % (Can Build)</option>
            <option value="updated">Recently Updated</option>
          </select>
        </div>
      </div>

      {/* Decks Grid */}
      {filteredDecks.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {filteredDecks.map((deck) => {
            const stats = calculateDeckStats(deck);
            const completion = getDeckCompletion(deck);
            const inUseCount = getDeckInUseCount(deck);
            const coverArt = deck.commanderArtUrl || deck.coverCardUrl || (deck.cards?.[0]?.imageUrl);

            return (
              <div
                key={deck.id}
                className={`group relative bg-slate-900 border rounded-2xl overflow-hidden shadow-xl transition-all duration-200 hover:-translate-y-1 flex flex-col justify-between ${
                  deck.isArchived
                    ? 'border-amber-900/50 hover:border-amber-500/60'
                    : 'border-slate-800 hover:border-fuchsia-500/60'
                }`}
              >
                {/* Deck Card Banner */}
                <div
                  onClick={() => {
                    scrollToTop();
                    onSelectDeck(deck);
                  }}
                  className="cursor-pointer relative h-36 bg-slate-950 overflow-hidden"
                >
                  {coverArt ? (
                    <img
                      src={coverArt}
                      alt={deck.name || 'Deck'}
                      className={`w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ${
                        deck.isArchived ? 'saturate-50 opacity-80' : ''
                      }`}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        if (deck.cards?.[0]?.scryfallId && !e.currentTarget.src.includes('format=image')) {
                          e.currentTarget.src = `https://api.scryfall.com/cards/${deck.cards[0].scryfallId}?format=image&version=art_crop`;
                        } else {
                          e.currentTarget.style.display = 'none';
                        }
                      }}
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-900 to-slate-950">
                      <Layers className="w-10 h-10 text-slate-700" />
                    </div>
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/40 to-transparent" />

                  {/* Top-Left: Format followed by Commander Name (+ Archived underneath if archived) */}
                  <div className="absolute top-2.5 left-2.5 right-28 flex flex-col items-start gap-1 pointer-events-none">
                    <div className="flex items-center gap-1.5 max-w-full min-w-0">
                      <span className="px-2 py-0.5 rounded-md bg-slate-950/80 backdrop-blur-xs border border-slate-700/80 text-[10px] uppercase font-bold text-fuchsia-400 shrink-0">
                        {deck.format}
                      </span>
                      {deck.commanderName && (
                        <span
                          className="px-2 py-0.5 rounded-md bg-fuchsia-950/80 backdrop-blur-xs border border-amber-700/80 text-[10px] font-semibold text-fuchsia-300 truncate min-w-0"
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

                  {/* Top-Right: Owned badge with Missing badge stacked underneath */}
                  <div className="absolute top-2.5 right-2.5 flex flex-col items-end gap-1 pointer-events-none">
                    {completion.total > 0 && (
                      <span className={`px-2 py-0.5 rounded-md backdrop-blur-xs border text-[10px] font-bold shadow-xs whitespace-nowrap tabular-nums ${
                        completion.pct === 100
                          ? 'bg-emerald-950/90 border-emerald-500 text-emerald-300'
                          : completion.pct >= 75
                          ? 'bg-sky-950/90 border-sky-500/80 text-sky-300'
                          : 'bg-slate-950/80 border-slate-700 text-slate-300'
                      }`}>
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

                  <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1">
                    <span className="px-1.5 py-0.5 rounded bg-slate-950/80 backdrop-blur-xs border border-slate-800 text-[9.5px] font-medium text-slate-400" title="Collection binder evaluated for ownership">
                      {deck.binderId && deck.binderId !== 'all'
                        ? `📁 ${binders.find((b) => b.id === deck.binderId)?.name || 'Binder'}`
                        : '🌐 All Binders'}
                    </span>
                  </div>

                  <div className="absolute bottom-2.5 right-2.5 bg-slate-950/90 backdrop-blur-xs px-2 py-0.5 rounded-md border border-slate-800 text-xs font-bold text-emerald-400">
                    ${(Number(stats.totalPriceUsd) || 0).toFixed(2)}
                  </div>
                </div>

                {/* Deck Info Body */}
                <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                  <a
                    href={`?deck=${encodeURIComponent(deck.id)}`}
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                        e.preventDefault();
                        scrollToTop();
                        onSelectDeck(deck);
                      }
                    }}
                    className="block cursor-pointer group/title text-left"
                  >
                    <h3 className="text-base font-bold text-white group-hover/title:text-fuchsia-400 transition-colors line-clamp-1">
                      {deck.name}
                    </h3>
                    {deck.description && (
                      <p className="text-xs text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                        {deck.description}
                      </p>
                    )}
                  </a>

                  {/* Stats snippet */}
                  <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-800/80">
                    <div className="flex items-center gap-3">
                      {stats.sideboardCount > 0 && (
                        <span>
                          <strong className="text-slate-300 font-mono">{stats.sideboardCount}</strong> SB
                        </span>
                      )}
                    </div>

                    {/* Action buttons */}
                    <div className="flex items-center gap-1">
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
                            onConfirm: () => onDeleteDeck(deck.id)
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
                {searchQuery
                  ? 'No archived decks match your filter criteria.'
                  : 'Archive retired or disassembled decks to keep them accessible without counting their cards as in use.'}
              </p>
              <button
                type="button"
                onClick={() => setArchiveFilter('active')}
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
                {searchQuery ? 'No decks match your filter criteria.' : 'Create your first custom Magic: The Gathering deck to start building.'}
              </p>
              <button
                onClick={() => setShowCreateModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-xs font-bold transition-colors mt-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Create New Deck
              </button>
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
                <label className="block text-xs font-semibold text-slate-300 mb-1">Strategy / Description (Optional)</label>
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
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-xs font-bold transition-colors"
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
        onCancel={() => setConfirmState(prev => ({ ...prev, isOpen: false }))}
        confirmText="Delete"
      />
    </div>
  );
};
