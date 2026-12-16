import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Search,
  Plus,
  Minus,
  X,
  Sparkles,
  Check,
  Loader2,
  Layers,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  ArrowRight,
} from 'lucide-react';
import { CollectionCard, ScryfallCard } from '../types/mtg';
import {
  searchCards,
  getAutocomplete,
  fetchCardPrints,
  getCardImageUrl,
  handleCardImageError,
} from '../services/api';
import { getCardNames } from '../utils/cardNameUtils';
import { cardCanBeFoil, cardCanBeNonfoil } from '../utils/deckUtils';
import { getTcgplayerMarketPrice } from '../utils/priceUtils';
import { isSameCardPrinting } from '../utils/cardUtils';
import { SetIcon } from './SetIcon';

export interface AddedBinderCardTarget {
  scryfallId: string;
  name: string;
  set?: string;
  collectorNumber?: string;
  isFoil: boolean;
}

interface BinderQuickAddModalProps {
  isOpen: boolean;
  binderName: string;
  existingCards: CollectionCard[];
  onClose: () => void;
  onAddCard: (card: ScryfallCard, isFoil: boolean, quantity: number) => Promise<void> | void;
  onCardAdded?: (target: AddedBinderCardTarget) => void;
  onViewAddedInBinder?: () => void;
  onOpenFullSearch?: () => void;
}

interface QuickAddRowProps {
  card: ScryfallCard;
  existingCards: CollectionCard[];
  onAdd: (card: ScryfallCard, isFoil: boolean, qty: number) => Promise<void>;
}

const QuickAddResultRow: React.FC<QuickAddRowProps> = ({
  card: initialCard,
  existingCards,
  onAdd,
}) => {
  const [selectedCard, setSelectedCard] = useState<ScryfallCard>(initialCard);
  const [quantity, setQuantity] = useState(1);
  const [isFoil, setIsFoil] = useState<boolean>(() => {
    const canNon = cardCanBeNonfoil(initialCard);
    const canFoil = cardCanBeFoil(initialCard);
    return !canNon && canFoil;
  });
  const [isAdding, setIsAdding] = useState(false);
  const [justAdded, setJustAdded] = useState(false);

  const [showPrints, setShowPrints] = useState(false);
  const [prints, setPrints] = useState<ScryfallCard[] | null>(null);
  const [loadingPrints, setLoadingPrints] = useState(false);

  useEffect(() => {
    setSelectedCard(initialCard);
    const canNon = cardCanBeNonfoil(initialCard);
    const canFoil = cardCanBeFoil(initialCard);
    setIsFoil(!canNon && canFoil);
    setShowPrints(false);
    setPrints(null);
  }, [initialCard.id]);

  const canFoil = cardCanBeFoil(selectedCard);
  const canNonfoil = cardCanBeNonfoil(selectedCard);

  useEffect(() => {
    if (isFoil && !canFoil && canNonfoil) {
      setIsFoil(false);
    } else if (!isFoil && !canNonfoil && canFoil) {
      setIsFoil(true);
    }
  }, [selectedCard.id, canFoil, canNonfoil, isFoil]);

  const inBinderCount = useMemo(() => {
    return existingCards.reduce((sum, c) => {
      if (Boolean(c.isFoil) === Boolean(isFoil) && isSameCardPrinting(c, selectedCard)) {
        return sum + (c.quantity || 1);
      }
      return sum;
    }, 0);
  }, [existingCards, selectedCard, isFoil]);

  const names = getCardNames(selectedCard);
  const unitPrice = getTcgplayerMarketPrice(selectedCard, isFoil);
  const setCode = (selectedCard.set || '').toUpperCase();
  const collNum = selectedCard.collector_number || '';
  const imgUrl = getCardImageUrl(selectedCard, 'small') || getCardImageUrl(selectedCard, 'normal');

  const handleTogglePrints = async () => {
    if (showPrints) {
      setShowPrints(false);
      return;
    }
    setShowPrints(true);
    if (!prints) {
      setLoadingPrints(true);
      try {
        const fetched = await fetchCardPrints(names.oracleName || selectedCard.name);
        setPrints(fetched.length > 0 ? fetched : [selectedCard]);
      } catch {
        setPrints([selectedCard]);
      } finally {
        setLoadingPrints(false);
      }
    }
  };

  const handleAddClick = async () => {
    if (isAdding) return;
    setIsAdding(true);
    try {
      await onAdd(selectedCard, isFoil, quantity);
      setJustAdded(true);
      setQuantity(1);
      setTimeout(() => setJustAdded(false), 1600);
    } finally {
      setIsAdding(false);
    }
  };

  return (
    <div className="rounded-xl bg-slate-950/80 border border-slate-800/90 hover:border-slate-700 transition-colors overflow-hidden">
      <div className="p-3 flex flex-col sm:flex-row sm:items-center gap-3">
        {/* Card Thumb & Identity */}
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="w-11 h-15 rounded-lg bg-slate-900 border border-slate-800 overflow-hidden shrink-0">
            <img
              src={imgUrl}
              alt={names.actualName}
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
              onError={(e) => handleCardImageError(e, selectedCard)}
            />
          </div>

          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-sm font-bold text-slate-100 truncate">
                {names.actualName}
              </h4>
              {inBinderCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-950/90 border border-emerald-700/60 text-emerald-300 text-[10px] font-bold font-mono shrink-0">
                  In binder: {inBinderCount}×
                </span>
              )}
            </div>
            {names.hasAlternateName && names.subtitle && (
              <p className="text-[11px] text-slate-400 italic truncate">
                {names.subtitle}
              </p>
            )}
            <div className="flex items-center gap-2 flex-wrap text-xs text-slate-400">
              <span className="inline-flex items-center gap-1 font-mono uppercase text-[11px] text-slate-300">
                <SetIcon
                  setCode={setCode}
                  setName={selectedCard.set_name}
                  rarity={selectedCard.rarity}
                  className="w-3.5 h-3.5"
                />
                <span>{setCode}{collNum ? ` #${collNum}` : ''}</span>
              </span>
              {selectedCard.set_name && (
                <span className="text-[11px] text-slate-500 truncate max-w-[160px]">
                  {selectedCard.set_name}
                </span>
              )}
              <span className="text-slate-600">·</span>
              <span className="font-mono text-[11px] text-emerald-400 font-semibold">
                {unitPrice > 0 ? `$${unitPrice.toFixed(2)}` : 'No price'}
              </span>
              <button
                type="button"
                onClick={handleTogglePrints}
                className="inline-flex items-center gap-0.5 text-[11px] text-violet-300 hover:text-violet-200 font-semibold cursor-pointer ml-1"
              >
                <Layers className="w-3 h-3" />
                <span>Printings</span>
                {showPrints ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            </div>
          </div>
        </div>

        {/* Controls: Finish, Quantity, Add */}
        <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-800/70">
          {/* Foil Toggle */}
          <button
            type="button"
            disabled={(!canFoil && !isFoil) || (!canNonfoil && isFoil)}
            onClick={() => setIsFoil((prev) => !prev)}
            title={
              !canFoil
                ? 'Not available in foil'
                : !canNonfoil
                  ? 'Only available in foil'
                  : isFoil
                    ? 'Switch to Regular'
                    : 'Switch to Foil'
            }
            className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 border transition-colors ${
              (!canFoil && !isFoil) || (!canNonfoil && isFoil)
                ? 'opacity-50 cursor-not-allowed bg-slate-900 border-slate-800 text-slate-500'
                : isFoil
                  ? 'bg-fuchsia-950/90 border-amber-500/70 text-fuchsia-200 hover:bg-fuchsia-900 cursor-pointer'
                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer'
            }`}
          >
            <Sparkles className={`w-3.5 h-3.5 ${isFoil ? 'text-amber-300' : 'text-slate-500'}`} />
            <span>{isFoil ? 'Foil' : 'Reg'}</span>
          </button>

          {/* Quantity Stepper */}
          <div className="flex items-center bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              disabled={quantity <= 1}
              className="px-2 py-1.5 text-slate-300 hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              aria-label="Decrease add quantity"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="w-7 text-center text-xs font-bold font-mono text-white tabular-nums">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(99, q + 1))}
              className="px-2 py-1.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
              aria-label="Increase add quantity"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          {/* Add Button */}
          <button
            type="button"
            onClick={handleAddClick}
            disabled={isAdding}
            className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer min-w-[84px] ${
              justAdded
                ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/30'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md shadow-emerald-900/30 active:scale-95'
            }`}
          >
            {isAdding ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : justAdded ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Added</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Expandable Printings Picker */}
      {showPrints && (
        <div className="px-3 pb-3 pt-2 border-t border-slate-800/80 bg-slate-900/60">
          {loadingPrints ? (
            <div className="flex items-center gap-2 text-xs text-slate-400 py-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-400" />
              <span>Loading printings…</span>
            </div>
          ) : prints && prints.length > 0 ? (
            <div className="flex items-center gap-1.5 flex-wrap max-h-36 overflow-y-auto pr-1">
              {prints.map((p) => {
                const pSet = (p.set || '').toUpperCase();
                const pNum = p.collector_number || '';
                const pPrice = getTcgplayerMarketPrice(p, isFoil);
                const isCurrent = p.id === selectedCard.id;
                const pNames = getCardNames(p);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedCard(p);
                      setShowPrints(false);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-emerald-950/90 border-emerald-500/80 text-emerald-200 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600 hover:text-white'
                    }`}
                    title={`${pNames.actualName} — ${p.set_name || pSet} #${pNum}`}
                  >
                    <SetIcon
                      setCode={pSet}
                      setName={p.set_name}
                      rarity={p.rarity}
                      className="w-3 h-3"
                    />
                    <span>{pSet} #{pNum}</span>
                    {pPrice > 0 && (
                      <span className="text-emerald-400">${pPrice.toFixed(2)}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500">No alternate printings found.</p>
          )}
        </div>
      )}
    </div>
  );
};

export const BinderQuickAddModal: React.FC<BinderQuickAddModalProps> = ({
  isOpen,
  binderName,
  existingCards,
  onClose,
  onAddCard,
  onCardAdded,
  onViewAddedInBinder,
  onOpenFullSearch,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ScryfallCard[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [sessionAddedCount, setSessionAddedCount] = useState(0);
  const [lastAddedName, setLastAddedName] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSessionAddedCount(0);
      setLastAddedName(null);
      setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      abortRef.current?.abort();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  // Autocomplete suggestions as user types
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const items = await getAutocomplete(trimmed);
        if (!cancelled) {
          setSuggestions(items.slice(0, 8));
        }
      } catch {
        if (!cancelled) setSuggestions([]);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, isOpen]);

  // Live search debounced while typing
  const runSearch = async (searchText: string, exact = false) => {
    const trimmed = searchText.trim();
    if (!trimmed) {
      setResults([]);
      setSearchError(null);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsSearching(true);
    setSearchError(null);

    try {
      const q = exact ? `!"${trimmed}"` : trimmed;
      const res = await searchCards({
        query: q,
        order: 'name',
        dir: 'asc',
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setResults(res.data || []);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError' && !controller.signal.aborted) {
        setSearchError('Could not load card search results. Try another query.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsSearching(false);
      }
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }

    const timer = setTimeout(() => {
      runSearch(trimmed, false);
    }, 320);

    return () => clearTimeout(timer);
  }, [query, isOpen]);

  if (!isOpen) return null;

  const handleAdd = async (card: ScryfallCard, isFoil: boolean, qty: number) => {
    await onAddCard(card, isFoil, qty);
    const names = getCardNames(card);
    setSessionAddedCount((c) => c + qty);
    setLastAddedName(names.actualName || card.name);
    onCardAdded?.({
      scryfallId: card.id,
      name: card.name,
      set: card.set,
      collectorNumber: card.collector_number,
      isFoil,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-slate-900 border border-slate-700/90 rounded-t-2xl sm:rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Add cards to ${binderName}`}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 truncate">
              <Plus className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">Add Cards to {binderName}</span>
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Search by card name, pick set printing or foil finish, and add directly to your binder.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            aria-label="Close add cards modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input */}
        <div className="p-4 border-b border-slate-800/80 bg-slate-900/95 space-y-2 relative">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setShowSuggestions(false);
              runSearch(query, false);
            }}
            className="relative"
          >
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setShowSuggestions(true);
              }}
              onFocus={() => setShowSuggestions(true)}
              placeholder="Search card name (e.g. Sol Ring, Rhystic Study, E. Honda)..."
              className="w-full bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded-xl pl-10 pr-20 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setResults([]);
                  setSuggestions([]);
                  inputRef.current?.focus();
                }}
                className="absolute right-14 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-200 cursor-pointer"
                aria-label="Clear card search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="submit"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              Find
            </button>
          </form>

          {/* Autocomplete Dropdown */}
          {showSuggestions && suggestions.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap pt-1">
              <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mr-0.5">
                Quick pick:
              </span>
              {suggestions.slice(0, 6).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => {
                    setQuery(item);
                    setShowSuggestions(false);
                    runSearch(item, true);
                  }}
                  className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-emerald-500/50 text-[11px] text-slate-300 hover:text-emerald-300 transition-colors cursor-pointer"
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 min-h-[240px]">
          {isSearching ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-400 gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span className="text-xs font-medium">Searching cards…</span>
            </div>
          ) : searchError ? (
            <div className="text-center py-10 text-xs text-rose-400">{searchError}</div>
          ) : results.length > 0 ? (
            results.slice(0, 40).map((card) => (
              <QuickAddResultRow
                key={card.id}
                card={card}
                existingCards={existingCards}
                onAdd={handleAdd}
              />
            ))
          ) : query.trim().length >= 2 ? (
            <div className="text-center py-12 text-slate-400 space-y-2">
              <p className="text-sm text-slate-300">No matching paper cards found for &ldquo;{query.trim()}&rdquo;.</p>
              <p className="text-xs text-slate-500">Check spelling or try the full search view for advanced filters.</p>
            </div>
          ) : (
            <div className="text-center py-12 text-slate-400 space-y-2">
              <Search className="w-8 h-8 mx-auto text-slate-600" />
              <p className="text-sm text-slate-300 font-medium">Start typing a card name above</p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Cards you add appear immediately in the right place in your binder view.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-slate-950/95 border-t border-slate-800 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            {sessionAddedCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 truncate">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="truncate">
                  Added {sessionAddedCount} {sessionAddedCount === 1 ? 'card' : 'cards'}
                  {lastAddedName ? ` (latest: ${lastAddedName})` : ''}
                </span>
              </span>
            ) : onOpenFullSearch ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullSearch();
                }}
                className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-emerald-300 transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Advanced Card Search</span>
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {sessionAddedCount > 0 && onViewAddedInBinder ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onViewAddedInBinder();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg shadow-emerald-900/30 transition-all cursor-pointer"
              >
                <span>View in Binder</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors cursor-pointer"
              >
                Done
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
