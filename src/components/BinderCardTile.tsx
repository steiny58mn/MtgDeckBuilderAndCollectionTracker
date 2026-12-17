import React, { useState } from 'react';
import { Sparkles, Minus, Plus, Layers, Trash2 } from 'lucide-react';
import { CollectionCard, ScryfallCard } from '../types/mtg';
import { getCardNames } from '../utils/cardNameUtils';
import { handleCardImageError, getCardBackImageUrl } from '../services/api';
import { cardCanBeFoil, cardCanBeNonfoil } from '../utils/deckUtils';
import {
  getCardMarketPrice,
  getCardDisplayImageUrl,
  getCardLargeImageUrl,
  cardToScryfallCard,
} from '../utils/collectionCardUtils';
import { CardFlipOverlayButton } from './CardFlipOverlayButton';
import { SetIcon } from './SetIcon';

export interface BinderCardTileProps {
  card: CollectionCard;
  activeDeckName: string | null;
  isHighlighted?: boolean;
  wasChordTriggeredRecently: () => boolean;
  getCardChordProps: (cardInfo: any) => any;
  onImageClearPreview: () => void;
  onSelectCard: (card: ScryfallCard) => void;
  onUpdateCollectionCard: (card: CollectionCard) => void;
  onDeleteCollectionCard: (cardId: string) => void;
  onAddCardToDeck: (card: CollectionCard) => void;
  onFoilClick: (card: CollectionCard) => void;
}

const BinderCardTileInner: React.FC<BinderCardTileProps> = ({
  card,
  activeDeckName,
  isHighlighted = false,
  wasChordTriggeredRecently,
  getCardChordProps,
  onImageClearPreview,
  onSelectCard,
  onUpdateCollectionCard,
  onDeleteCollectionCard,
  onAddCardToDeck,
  onFoilClick,
}) => {
  const [isFlipped, setIsFlipped] = useState(false);

  const priceInfo = getCardMarketPrice(card);
  const unitPrice = priceInfo.price;
  const lineTotal = unitPrice * card.quantity;
  const acqPrice = card.acquiredPrice || unitPrice;
  const gain = (unitPrice - acqPrice) * card.quantity;

  const frontImgUrl = getCardDisplayImageUrl(card);
  const backImgUrl = getCardBackImageUrl(card);
  const activeImgUrl = isFlipped && backImgUrl ? backImgUrl : frontImgUrl;

  const canFoil = cardCanBeFoil(card as any);
  const canNonfoil = cardCanBeNonfoil(card as any);
  const isFoilLocked = (!canFoil && !card.isFoil) || (!canNonfoil && card.isFoil);

  const names = getCardNames(card);
  const actualNameStr = typeof names.actualName === 'string' ? names.actualName : '';
  const faceParts = actualNameStr.includes(' // ') ? actualNameStr.split(' // ') : null;
  const displayName = isFlipped && faceParts && faceParts[1] ? faceParts[1].trim() : actualNameStr;

  const setCode = (card.set || (card as any).set_code || (card as any).setCode || '').toUpperCase();
  const collNum = card.collectorNumber || card.collector_number || (card as any).CollectorNumber || '';
  const versionText = setCode ? (collNum ? `${setCode} #${collNum}` : setCode) : (collNum ? `#${collNum}` : '');

  const foilBtnTitle = !canFoil
    ? 'This version is not available in foil'
    : !canNonfoil
      ? 'This version is only available in foil/etched'
      : card.isFoil
        ? 'Click to change to Non-foil'
        : 'Click to change to Foil';

  return (
    <div
      data-binder-card-id={card.id}
      className={`group relative bg-slate-900 border rounded-xl overflow-hidden shadow-lg transition-all duration-300 flex flex-col justify-between ${
        isHighlighted
          ? 'border-emerald-400 ring-2 ring-emerald-400/90 shadow-emerald-500/30 shadow-2xl scale-[1.01]'
          : 'border-slate-800 hover:border-emerald-500/60'
      }`}
    >
      {/* Card Visual */}
      <div
        onClick={() => {
          if (wasChordTriggeredRecently()) return;
          onImageClearPreview();
          onSelectCard(cardToScryfallCard(card));
        }}
        {...getCardChordProps({
          name: card.name,
          imageUrl: getCardLargeImageUrl(card),
          backImageUrl: backImgUrl || card.backImageUrl,
          scryfallId: card.scryfallId,
          price: unitPrice,
        })}
        className="cursor-pointer relative aspect-[5/7] bg-slate-950 overflow-hidden"
        title="Click to inspect, or Right+Left click together to pop up larger image"
      >
        <img
          src={activeImgUrl}
          alt={displayName}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          referrerPolicy="no-referrer"
          onError={(e) => {
            if (isFlipped && backImgUrl && e.currentTarget.src !== frontImgUrl) {
              e.currentTarget.src = frontImgUrl;
            } else if (card) {
              handleCardImageError(e, card);
            }
          }}
        />

        {backImgUrl && (
          <CardFlipOverlayButton
            isFlipped={isFlipped}
            onToggle={() => setIsFlipped((prev) => !prev)}
            cardName={card.name}
          />
        )}

        {card.isFoil ? (
          <button
            type="button"
            disabled={isFoilLocked}
            onClick={(e) => {
              e.stopPropagation();
              if (!isFoilLocked) onFoilClick(card);
            }}
            title={!canNonfoil ? 'This version is only available in foil/etched' : 'Click to change to Non-foil'}
            className={`absolute top-1.5 right-1.5 bg-fuchsia-950/90 border border-amber-600/80 rounded-md px-1.5 py-0.5 text-[10px] font-bold text-fuchsia-300 flex items-center gap-0.5 shadow-md transition-all z-10 ${
              isFoilLocked
                ? 'opacity-75 cursor-default'
                : 'hover:bg-fuchsia-900 hover:border-amber-400 hover:text-white cursor-pointer active:scale-95'
            }`}
          >
            <Sparkles className="w-2.5 h-2.5 text-amber-300" /> Foil
          </button>
        ) : canFoil ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onFoilClick(card);
            }}
            title="Click to change to Foil"
            className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 bg-slate-900/90 hover:bg-violet-950/90 border border-slate-700 hover:border-violet-500/80 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:text-violet-200 flex items-center gap-1 shadow-md transition-all cursor-pointer active:scale-95 z-10"
          >
            <Sparkles className="w-2.5 h-2.5 text-violet-400" /> + Foil
          </button>
        ) : null}

        <div className="absolute bottom-1.5 left-1.5 bg-slate-950/90 backdrop-blur-xs border border-slate-800 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-emerald-400 flex items-center gap-1 tabular-nums">
          <span>${(Number(lineTotal) || 0).toFixed(2)}</span>
          {priceInfo.isMedian && (
            <span className="text-[9px] font-normal text-amber-300" title="Median price used">
              (med)
            </span>
          )}
        </div>
      </div>

      {/* Body & Controls */}
      <div className="p-2.5 space-y-2">
        <div>
          <div>
            <h4
              onClick={() => onSelectCard(cardToScryfallCard(card))}
              className="text-xs font-semibold text-slate-200 break-words leading-tight hover:text-emerald-400 cursor-pointer"
              title={names.hasAlternateName ? (names.isFlavorVariant ? `${names.actualName} (aka ${names.unofficialName})` : `${names.actualName} (Oracle: ${names.oracleName})`) : names.actualName}
            >
              {displayName}
            </h4>
            {names.hasAlternateName && names.subtitle && !isFlipped && (
              <div
                className="text-[10px] text-slate-400 italic truncate"
                title={names.isFlavorVariant ? `Flavor title: ${names.unofficialName}` : `Official Oracle name: ${names.oracleName}`}
              >
                {names.subtitle}
              </div>
            )}
            {versionText && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectCard(cardToScryfallCard(card));
                }}
                className="inline-flex items-center gap-1 uppercase font-mono italic text-[10px] text-slate-400 hover:text-violet-300 hover:underline cursor-pointer text-left mt-0.5"
                title="Click to change edition or view all printings"
              >
                <SetIcon
                  setCode={setCode}
                  setName={card.setName || card.set_name}
                  rarity={card.rarity}
                  className="w-3.5 h-3.5"
                />
                <span>{versionText}</span>
              </button>
            )}
          </div>
          {gain !== 0 && (
            <div className="flex items-center justify-end text-[10px] text-slate-400 mt-0.5 tabular-nums">
              <span className={`font-semibold ${gain > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {gain > 0 ? '+' : ''}${(Number(gain) || 0).toFixed(2)}
              </span>
            </div>
          )}
        </div>

        {/* Stepper & Actions */}
        <div className="flex items-center justify-between pt-1 border-t border-slate-800/80">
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
              className="px-1 py-0.5 hover:bg-slate-800 text-slate-400 cursor-pointer"
              aria-label={`Decrease quantity of ${card.name}`}
            >
              <Minus className="w-2.5 h-2.5" />
            </button>
            <span className="w-5 text-center font-bold text-slate-200 text-[11px] tabular-nums">
              {card.quantity}
            </span>
            <button
              type="button"
              onClick={() => onUpdateCollectionCard({ ...card, quantity: card.quantity + 1 })}
              className="px-1 py-0.5 hover:bg-slate-800 text-slate-400 cursor-pointer"
              aria-label={`Increase quantity of ${card.name}`}
            >
              <Plus className="w-2.5 h-2.5" />
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={isFoilLocked}
              onClick={(e) => {
                e.stopPropagation();
                if (!isFoilLocked) onFoilClick(card);
              }}
              title={foilBtnTitle}
              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 transition-all border ${
                isFoilLocked
                  ? 'opacity-60 cursor-not-allowed ' +
                    (card.isFoil
                      ? 'bg-fuchsia-950/80 border-amber-600/60 text-fuchsia-300'
                      : 'bg-slate-900 border-slate-800 text-slate-500')
                  : card.isFoil
                    ? 'bg-fuchsia-950/80 hover:bg-fuchsia-900 border-amber-600/60 text-fuchsia-300 hover:text-white shadow-xs cursor-pointer active:scale-95'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-800 hover:border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer active:scale-95'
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
                  <span>Reg</span>
                </>
              )}
            </button>

            {activeDeckName && (
              <button
                type="button"
                onClick={() => onAddCardToDeck(card)}
                className="p-1 rounded bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-md shadow-indigo-500/25 border-0 transition-colors cursor-pointer"
                title={`Add 1 to deck "${activeDeckName}"`}
              >
                <Layers className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDeleteCollectionCard(card.id)}
              className="p-1 rounded text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
              title="Remove from binder"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Card Version & Collector Number at bottom of pane */}
        {(versionText || card.rarity) && (
          <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono italic pt-1 border-t border-slate-800/40 mt-1 select-none">
            <span title={`${card.setName || card.set_name || setCode} ${collNum ? `#${collNum}` : ''}`.trim()}>
              {versionText}
            </span>
            {card.rarity && (
              <span className="capitalize text-[9px] text-slate-500/70 not-italic font-sans">
                {card.rarity}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const BinderCardTile = React.memo(BinderCardTileInner, (prev, next) => {
  return (
    prev.card.id === next.card.id &&
    prev.card.quantity === next.card.quantity &&
    prev.card.isFoil === next.card.isFoil &&
    prev.card.currentPriceUsd === next.card.currentPriceUsd &&
    prev.card.acquiredPrice === next.card.acquiredPrice &&
    prev.card.imageUrl === next.card.imageUrl &&
    prev.card.backImageUrl === next.card.backImageUrl &&
    prev.card.set === next.card.set &&
    prev.card.collectorNumber === next.card.collectorNumber &&
    prev.card.name === next.card.name &&
    prev.activeDeckName === next.activeDeckName &&
    prev.isHighlighted === next.isHighlighted
  );
});
