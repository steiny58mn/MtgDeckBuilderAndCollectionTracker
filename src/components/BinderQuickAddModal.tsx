import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Search,
  Plus,
  Minus,
  X,
  Sparkles,
  Check,
  Loader2,
  Bookmark,
  ExternalLink,
  ArrowRight,
} from 'lucide-react';
import { CollectionCard, ScryfallCard } from '../types/mtg';
import {
  searchCards,
  getAutocomplete,
  getCardImageUrl,
  getCardBackImageUrl,
  handleCardImageError,
} from '../services/api';
import { getCardNames } from '../utils/cardNameUtils';
import { cardCanBeFoil, cardCanBeNonfoil } from '../utils/deckUtils';
import { getTcgplayerMarketPrice } from '../utils/priceUtils';
import { isSameCardPrinting } from '../utils/cardUtils';
import { SetIcon } from './SetIcon';
import { useImageHoverPreview, ImageHoverPopup } from './ImageHoverPopup';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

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
  onAddCard: (card: ScryfallCard, isFoil: boolean, quantity?: number) => Promise<void> | void;
  onRemoveCard?: (card: ScryfallCard, isFoil: boolean, quantity?: number) => Promise<void> | void;
  onCardAdded?: (target: AddedBinderCardTarget) => void;
  onViewAddedInBinder?: () => void;
  onOpenFullSearch?: () => void;
}

interface QuickAddPrintingRowProps {
  card: ScryfallCard;
  binderName: string;
  existingCards: CollectionCard[];
  onAdd: (card: ScryfallCard, isFoil: boolean) => Promise<void>;
  onRemove?: (card: ScryfallCard, isFoil: boolean) => Promise<void>;
  onHoverEnter: (e: React.MouseEvent, card: ScryfallCard) => void;
  onHoverMove: (e: React.MouseEvent) => void;
  onHoverLeave: () => void;
}

const QuickAddPrintingRow: React.FC<QuickAddPrintingRowProps> = ({
  card,
  binderName,
  existingCards,
  onAdd,
  onRemove,
  onHoverEnter,
  onHoverMove,
  onHoverLeave,
}) => {
  const [busyKey, setBusyKey] = useState<'reg-add' | 'reg-sub' | 'foil-add' | 'foil-sub' | null>(null);

  const { binderNormal, binderFoil } = useMemo(() => {
    let normal = 0;
    let foil = 0;
    for (const c of existingCards) {
      if (isSameCardPrinting(c, card)) {
        if (c.isFoil) {
          foil += c.quantity || 1;
        } else {
          normal += c.quantity || 1;
        }
      }
    }
    return { binderNormal: normal, binderFoil: foil };
  }, [existingCards, card]);

  const canFoil = cardCanBeFoil(card);
  const canNonfoil = cardCanBeNonfoil(card);
  const isEtched = Boolean(
    card.finishes?.includes('etched') ||
      card.frame_effects?.includes('etched') ||
      card.promo_types?.includes('etched')
  );
  const foilLabel = isEtched && !card.foil && !card.finishes?.includes('foil') ? 'Etched' : 'Foil';

  const names = getCardNames(card);
  const regularPrice = getTcgplayerMarketPrice(card, false);
  const foilPrice = getTcgplayerMarketPrice(card, true, isEtched);
  const setCode = (card.set || '').toUpperCase();
  const collNum = card.collector_number || (card as any).collectorNumber || '';
  const imgUrl = getCardImageUrl(card, 'small') || getCardImageUrl(card, 'normal');

  const runAction = async (
    key: 'reg-add' | 'reg-sub' | 'foil-add' | 'foil-sub',
    fn: () => Promise<void>
  ) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="rounded-xl bg-slate-950/80 border border-slate-800/90 hover:border-slate-700 transition-colors p-3 flex flex-col sm:flex-row sm:items-center gap-3">
      {/* Card Thumbnail & Printing Details */}
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div
          className="w-12 h-17 rounded-lg bg-slate-900 border border-slate-800 overflow-hidden shrink-0 cursor-pointer"
          onMouseEnter={(e) => onHoverEnter(e, card)}
          onMouseMove={onHoverMove}
          onMouseLeave={onHoverLeave}
        >
          <img
            src={imgUrl}
            alt={names.actualName}
            loading="lazy"
            className="w-full h-full object-cover"
            referrerPolicy="no-referrer"
            onError={(e) => handleCardImageError(e, card)}
          />
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="text-sm font-bold text-slate-100 truncate">
              {names.actualName}
            </h4>
            {card.rarity && (
              <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 bg-slate-900 border border-slate-800 px-1.5 py-0.5 rounded">
                {card.rarity}
              </span>
            )}
          </div>
          {names.hasAlternateName && names.subtitle && (
            <p className="text-[11px] text-slate-400 italic truncate">
              {names.subtitle}
            </p>
          )}
          <div className="flex items-center gap-2 flex-wrap text-xs text-slate-400">
            <span className="inline-flex items-center gap-1 font-mono uppercase text-[11px] text-slate-200 font-semibold">
              <SetIcon
                setCode={setCode}
                setName={card.set_name}
                rarity={card.rarity}
                className="w-3.5 h-3.5"
              />
              <span>{setCode}{collNum ? ` #${collNum}` : ''}</span>
            </span>
            {card.set_name && (
              <span className="text-[11px] text-slate-500 truncate max-w-[180px]">
                {card.set_name}
              </span>
            )}
            <span className="text-slate-700">·</span>
            <span className="font-mono text-[11px] text-emerald-400 font-semibold tabular-nums">
              {regularPrice > 0 ? `$${regularPrice.toFixed(2)}` : '—'}
            </span>
            {canFoil && foilPrice > 0 && (
              <span className="font-mono text-[11px] text-fuchsia-400 inline-flex items-center gap-0.5 tabular-nums">
                <Sparkles className="w-2.5 h-2.5" />
                ${foilPrice.toFixed(2)}
              </span>
            )}
          </div>
          {/* Live in-binder counter matching SearchCardTile */}
          <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums">
            <span className="text-slate-500 font-sans text-[10px]">In Binder:</span>
            <span className={binderNormal > 0 ? 'text-emerald-300 font-bold' : 'text-slate-500'}>
              {binderNormal} Non-Foil
            </span>
            <span className="text-slate-700">·</span>
            <span className={`inline-flex items-center gap-0.5 ${binderFoil > 0 ? 'text-fuchsia-300 font-bold' : 'text-slate-500'}`}>
              <Sparkles className="w-2.5 h-2.5" />
              {binderFoil} {foilLabel}
            </span>
          </div>
        </div>
      </div>

      {/* Add / Foil / Decrement Buttons matching SearchCardTile */}
      <div className="flex items-center gap-2 shrink-0 sm:w-[240px]">
        {(canNonfoil || binderNormal > 0) &&
          (binderNormal > 0 && onRemove ? (
            <div className="flex-1 flex items-stretch rounded-lg overflow-hidden border border-emerald-500/40 shadow-sm min-w-0">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => runAction('reg-sub', () => onRemove(card, false))}
                className="px-2.5 py-2 bg-slate-800/95 hover:bg-rose-600 text-slate-300 hover:text-white border-r border-slate-700/80 transition-colors cursor-pointer active:scale-95 flex items-center justify-center shrink-0 disabled:opacity-50"
                title={`Remove 1 non-foil copy from ${binderName} (Currently: ${binderNormal})`}
                aria-label={`Remove 1 non-foil ${names.actualName} from binder`}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canNonfoil || busyKey !== null}
                onClick={() => canNonfoil && runAction('reg-add', () => onAdd(card, false))}
                className="flex-1 flex items-center justify-center gap-1 py-2 px-2 text-xs font-bold transition-all cursor-pointer active:scale-95 bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-200 disabled:opacity-60 disabled:cursor-not-allowed min-w-0"
                title={`Add 1 non-foil copy to ${binderName} (Currently: ${binderNormal})`}
              >
                <Bookmark className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Add</span>
                <span className="text-[11px] font-mono font-semibold opacity-90 tabular-nums">
                  ({binderNormal})
                </span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canNonfoil || busyKey !== null}
              onClick={() => runAction('reg-add', () => onAdd(card, false))}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95 bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-200 border border-slate-700/80 disabled:opacity-50"
              title={`Add 1 non-foil copy to ${binderName}`}
            >
              <Bookmark className="w-3.5 h-3.5 text-emerald-400" />
              <span>Add</span>
            </button>
          ))}

        {(canFoil || binderFoil > 0) &&
          (binderFoil > 0 && onRemove ? (
            <div className="flex-1 flex items-stretch rounded-lg overflow-hidden border border-fuchsia-500/40 shadow-sm min-w-0">
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() => runAction('foil-sub', () => onRemove(card, true))}
                className="px-2.5 py-2 bg-slate-800/95 hover:bg-rose-600 text-slate-300 hover:text-white border-r border-slate-700/80 transition-colors cursor-pointer active:scale-95 flex items-center justify-center shrink-0 disabled:opacity-50"
                title={`Remove 1 ${foilLabel.toLowerCase()} copy from ${binderName} (Currently: ${binderFoil})`}
                aria-label={`Remove 1 ${foilLabel.toLowerCase()} ${names.actualName} from binder`}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canFoil || busyKey !== null}
                onClick={() => canFoil && runAction('foil-add', () => onAdd(card, true))}
                className="flex-1 flex items-center justify-center gap-1 py-2 px-2 text-xs font-bold transition-all cursor-pointer active:scale-95 bg-slate-800 hover:bg-fuchsia-600 hover:text-white text-slate-200 disabled:opacity-60 disabled:cursor-not-allowed min-w-0"
                title={`Add 1 ${foilLabel.toLowerCase()} copy to ${binderName} (Currently: ${binderFoil})`}
              >
                <Sparkles className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                <span>{foilLabel}</span>
                <span className="text-[11px] font-mono font-semibold opacity-90 tabular-nums">
                  ({binderFoil})
                </span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canFoil || busyKey !== null}
              onClick={() => runAction('foil-add', () => onAdd(card, true))}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-sm active:scale-95 bg-slate-800 hover:bg-fuchsia-600 hover:text-white text-slate-200 border border-slate-700/80 disabled:opacity-50"
              title={`Add 1 ${foilLabel.toLowerCase()} copy to ${binderName}`}
            >
              <Sparkles className="w-3.5 h-3.5 text-fuchsia-400" />
              <span>{foilLabel}</span>
            </button>
          ))}
      </div>
    </div>
  );
};

export const BinderQuickAddModal: React.FC<BinderQuickAddModalProps> = ({
  isOpen,
  binderName,
  existingCards,
  onClose,
  onAddCard,
  onRemoveCard,
  onCardAdded,
  onViewAddedInBinder,
  onOpenFullSearch,
}) => {
  useBodyScrollLock(isOpen);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ScryfallCard[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [sessionAddedCount, setSessionAddedCount] = useState(0);
  const [lastAddedName, setLastAddedName] = useState<string | null>(null);
  const activeExactModeRef = useRef(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const {
    activePreview,
    handleMouseEnter: onImageMouseEnter,
    handleMouseMove: onImageMouseMove,
    handleMouseLeave: onImageMouseLeave,
    clearPreview: onImageClearPreview,
  } = useImageHoverPreview(150);

  const clearPreviewRef = useRef(onImageClearPreview);
  clearPreviewRef.current = onImageClearPreview;

  useEffect(() => {
    if (isOpen) {
      setSessionAddedCount(0);
      setLastAddedName(null);
      const timer = setTimeout(() => {
        const input = inputRef.current;
        if (input) {
          input.focus();
          if (input.value) {
            input.select();
            requestAnimationFrame(() => {
              if (inputRef.current && document.activeElement === inputRef.current && inputRef.current.value) {
                inputRef.current.select();
              }
            });
          }
        }
      }, 40);
      return () => clearTimeout(timer);
    } else {
      abortRef.current?.abort();
      clearPreviewRef.current();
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

  // Live search returning ALL printings (unique: 'prints')
  const runSearch = async (searchText: string, exact = false, pageNum = 1, append = false) => {
    const trimmed = searchText.trim();
    if (!trimmed) {
      setResults([]);
      setTotalCount(0);
      setHasMore(false);
      setSearchError(null);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    activeExactModeRef.current = exact;

    if (append) {
      setIsLoadingMore(true);
    } else {
      setIsSearching(true);
    }
    setSearchError(null);

    try {
      const q = exact ? `!"${trimmed}"` : trimmed;
      const res = await searchCards({
        query: q,
        unique: 'prints',
        order: exact ? 'released' : 'name',
        dir: exact ? 'desc' : 'asc',
        page: pageNum,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        const nextData = res.data || [];
        setResults((prev) => (append ? [...prev, ...nextData] : nextData));
        setTotalCount(res.total_cards || nextData.length);
        setHasMore(Boolean(res.has_more));
        setPage(pageNum);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError' && !controller.signal.aborted) {
        setSearchError('Could not load card printings. Try another query.');
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsSearching(false);
        setIsLoadingMore(false);
      }
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setTotalCount(0);
      setHasMore(false);
      return;
    }

    const timer = setTimeout(() => {
      runSearch(trimmed, false, 1, false);
    }, 320);

    return () => clearTimeout(timer);
  }, [query, isOpen]);

  if (!isOpen) return null;

  const handleAdd = async (card: ScryfallCard, isFoil: boolean) => {
    await onAddCard(card, isFoil, 1);
    const names = getCardNames(card);
    setSessionAddedCount((c) => c + 1);
    setLastAddedName(names.actualName || card.name);
    onCardAdded?.({
      scryfallId: card.id,
      name: card.name,
      set: card.set,
      collectorNumber: card.collector_number,
      isFoil,
    });
  };

  const handleRemove = onRemoveCard
    ? async (card: ScryfallCard, isFoil: boolean) => {
        await onRemoveCard(card, isFoil, 1);
        setSessionAddedCount((c) => Math.max(0, c - 1));
      }
    : undefined;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overscroll-contain"
      onClick={onClose}
    >
      <div
        className="bg-slate-900 border border-slate-700/90 rounded-t-2xl sm:rounded-2xl w-full max-w-3xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden"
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
              All printings are shown below — click Add for Regular, Foil for Foil/Etched, or − to decrement.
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
              runSearch(query, false, 1, false);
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
                  setTotalCount(0);
                  setHasMore(false);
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

          {/* Autocomplete Quick Picks */}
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
                    runSearch(item, true, 1, false);
                  }}
                  className="px-2 py-0.5 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-emerald-500/50 text-[11px] text-slate-300 hover:text-emerald-300 transition-colors cursor-pointer"
                >
                  {item}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* All Printings Results */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-2.5 min-h-[260px]">
          {isSearching ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-400 gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span className="text-xs font-medium">Loading all printings…</span>
            </div>
          ) : searchError ? (
            <div className="text-center py-10 text-xs text-rose-400">{searchError}</div>
          ) : results.length > 0 ? (
            <>
              <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5 pb-1">
                <span>
                  Showing <strong className="text-slate-200">{results.length}</strong>
                  {totalCount > results.length ? ` of ${totalCount}` : ''} printings
                </span>
                <span className="text-slate-500">Hover artwork to enlarge</span>
              </div>
              {results.map((card) => (
                <QuickAddPrintingRow
                  key={card.id}
                  card={card}
                  binderName={binderName}
                  existingCards={existingCards}
                  onAdd={handleAdd}
                  onRemove={handleRemove}
                  onHoverEnter={(e, hoveredCard) => {
                    onImageMouseEnter(e, {
                      imageUrl: getCardImageUrl(hoveredCard, 'large'),
                      fallbackUrl: getCardImageUrl(hoveredCard, 'normal'),
                      backImageUrl: getCardBackImageUrl(hoveredCard),
                      name: getCardNames(hoveredCard).actualName,
                      scryfallId: hoveredCard.id,
                    });
                  }}
                  onHoverMove={onImageMouseMove}
                  onHoverLeave={onImageMouseLeave}
                />
              ))}
              {hasMore && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    disabled={isLoadingMore}
                    onClick={() => runSearch(query, activeExactModeRef.current, page + 1, true)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {isLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />}
                    <span>{isLoadingMore ? 'Loading More Printings…' : 'Load More Printings'}</span>
                  </button>
                </div>
              )}
            </>
          ) : query.trim().length >= 2 ? (
            <div className="text-center py-12 text-slate-400 space-y-2">
              <p className="text-sm text-slate-300">No matching paper printings found for &ldquo;{query.trim()}&rdquo;.</p>
              <p className="text-xs text-slate-500">Check spelling or try the full search view for advanced filters.</p>
            </div>
          ) : (
            <div className="text-center py-12 text-slate-400 space-y-2">
              <Search className="w-8 h-8 mx-auto text-slate-600" />
              <p className="text-sm text-slate-300 font-medium">Start typing a card name above</p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Every printing will appear with Add (Regular) and Foil buttons so you can quickly catalog copies.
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

      <ImageHoverPopup preview={activePreview} />
    </div>
  );
};
