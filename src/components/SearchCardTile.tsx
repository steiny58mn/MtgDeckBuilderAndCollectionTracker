import React, { useState } from 'react';
import {
  Bookmark,
  Crown,
  HelpCircle,
  Layers,
  Minus,
  Shield,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { ScryfallCard, DeckCategory, DeckCard } from '../types/mtg';
import { getCardImageUrl, getCardBackImageUrl, handleCardImageError } from '../services/api';
import { getTcgplayerMarketPrice, formatTcgplayerPrice } from '../utils/priceUtils';
import {
  canBePrimaryCommander,
  canCardsPartnerTogether,
  canAssignCardAsPartner,
  canSwapCardAsCommander,
  isCardLegalInCommander,
  cardCanBeFoil,
  cardCanBeNonfoil,
} from '../utils/deckUtils';
import { ManaCostBadge } from './ManaCostBadge';
import { CommanderDeckCount, CardSynergyPercentage } from './EdhrecStats';
import { CardFlipOverlayButton } from './CardFlipOverlayButton';
import { getCardNames } from '../utils/cardNameUtils';

export interface SearchCardTileProps {
  card: ScryfallCard;
  searchContext: 'deck' | 'binder';
  isDeckContext: boolean;
  isBinderContext: boolean;
  hasActiveDeck: boolean;
  activeBinderName: string;
  isCommanderDeck: boolean;
  hasCommander: boolean;
  commanderName?: string;
  primaryCommanderCard?: DeckCard;
  commanderCards?: DeckCard[];
  commanderCount: number;
  commanderColorIdentity: string[];
  initialTargetCategory?: DeckCategory;
  deckCopies: number;
  deckLimit: number;
  mainCopies: number;
  sideCopies: number;
  maybeCopies: number;
  binderNormal: number;
  binderFoil: number;
  deckFoilOverride?: boolean;
  onToggleDeckFoil: (cardId: string, nextFoil: boolean) => void;
  onSelectCard: (card: ScryfallCard) => void;
  onCardHoverEnter: (card: ScryfallCard, x: number, y: number) => void;
  onCardHoverMove: (card: ScryfallCard, x: number, y: number) => void;
  onCardHoverLeave: () => void;
  onSelectPrimaryCommander: (card: ScryfallCard) => void;
  onSelectPartner: (card: ScryfallCard) => void;
  onQuickAddToDeck?: (card: ScryfallCard, category: DeckCategory, isFoil?: boolean) => void;
  onQuickRemoveFromDeck?: (card: ScryfallCard, category: DeckCategory) => void;
  onQuickAddBinder?: (card: ScryfallCard, isFoil: boolean) => void;
  onQuickRemoveBinder?: (card: ScryfallCard, isFoil: boolean) => void;
  wasChordTriggeredRecently: () => boolean;
  getCardChordProps: (card: any) => Record<string, any>;
}

const SearchCardTileInner: React.FC<SearchCardTileProps> = ({
  card,
  searchContext,
  isDeckContext,
  isBinderContext,
  hasActiveDeck,
  activeBinderName,
  isCommanderDeck,
  hasCommander,
  commanderName,
  primaryCommanderCard,
  commanderCards,
  commanderCount,
  commanderColorIdentity,
  initialTargetCategory,
  deckCopies,
  deckLimit,
  mainCopies,
  sideCopies,
  maybeCopies,
  binderNormal,
  binderFoil,
  deckFoilOverride,
  onToggleDeckFoil,
  onSelectCard,
  onCardHoverEnter,
  onCardHoverMove,
  onCardHoverLeave,
  onSelectPrimaryCommander,
  onSelectPartner,
  onQuickAddToDeck,
  onQuickRemoveFromDeck,
  onQuickAddBinder,
  onQuickRemoveBinder,
  wasChordTriggeredRecently,
  getCardChordProps,
}) => {
  const [isFlipped, setIsFlipped] = useState(false);

  const regVal = getTcgplayerMarketPrice(card, false);
  const foilVal = getTcgplayerMarketPrice(card, true);
  const price = regVal > 0 ? formatTcgplayerPrice(regVal) : '—';
  const foilPrice = foilVal > 0 && foilVal !== regVal ? formatTcgplayerPrice(foilVal) : null;
  const frontImgUrl = getCardImageUrl(card, 'normal');
  const backImgUrl = getCardBackImageUrl(card);
  const displayImgUrl = isFlipped && backImgUrl ? backImgUrl : frontImgUrl;

  const isAtLimit = deckLimit < 999 && deckCopies >= deckLimit;
  const binderTotal = binderNormal + binderFoil;

  const names = getCardNames(card);
  const actualNameStr = typeof names.actualName === 'string' ? names.actualName : '';
  const oracleStatsName = names.oracleName || card.name;
  const faceParts = actualNameStr.includes(' // ') ? actualNameStr.split(' // ') : null;
  const displayName =
    isFlipped && faceParts && faceParts[1]
      ? faceParts[1].trim()
      : isFlipped && card.card_faces && card.card_faces[1]?.name && !names.hasAlternateName
        ? card.card_faces[1].name
        : actualNameStr;
  const displayTypeLine =
    isFlipped && card.card_faces && card.card_faces[1]?.type_line
      ? card.card_faces[1].type_line
      : card.type_line;
  const displayManaCost =
    isFlipped && card.card_faces && card.card_faces[1]?.mana_cost !== undefined
      ? card.card_faces[1].mana_cost
      : card.mana_cost;

  return (
    <div className="group relative bg-slate-900 border border-slate-800/90 hover:border-fuchsia-500/80 rounded-xl overflow-hidden shadow-lg transition-all duration-200 hover:-translate-y-1 flex flex-col justify-between">
      {/* Image Container with Click to Inspect */}
      <div
        onClick={() => {
          if (wasChordTriggeredRecently()) return;
          onCardHoverLeave();
          onSelectCard(card);
        }}
        {...getCardChordProps({
          name: names.actualName,
          imageUrl: getCardImageUrl(card, 'large'),
          backImageUrl: backImgUrl,
          scryfallId: card.id,
          manaCost: card.mana_cost,
          typeLine: card.type_line,
          price: card.prices?.usd,
        })}
        className="cursor-pointer relative overflow-hidden aspect-[5/7] bg-slate-950"
        title="Click to inspect, or Right+Left click together to pop up larger image"
      >
        {/* Edhrec Stats */}
        {isCommanderDeck && !hasCommander && /Legendary/i.test(card.type_line || '') && (
          <div className="absolute top-1.5 right-1.5 z-10">
            <CommanderDeckCount commanderName={oracleStatsName} />
          </div>
        )}
        {isCommanderDeck && commanderName && (
          <div className="absolute top-1.5 right-1.5 z-10">
            <CardSynergyPercentage commanderName={commanderName} cardName={oracleStatsName} />
          </div>
        )}

        <img
          src={displayImgUrl}
          alt={displayName}
          loading="lazy"
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          referrerPolicy="no-referrer"
          onError={(e) => handleCardImageError(e, card)}
        />
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 pointer-events-none">
          <span className="px-2.5 py-1 rounded-lg bg-slate-900/90 text-fuchsia-300 text-xs font-semibold shadow-lg backdrop-blur-xs">
            Inspect Card
          </span>
        </div>

        {/* Double-Faced Card Flip Button Overlay */}
        {backImgUrl && (
          <CardFlipOverlayButton
            isFlipped={isFlipped}
            onToggle={() => setIsFlipped((prev) => !prev)}
            cardName={names.actualName}
          />
        )}

        {/* Quantity In Deck Overlay Badge */}
        {isDeckContext && hasActiveDeck && deckCopies > 0 && (
          <div
            className={`absolute top-1.5 left-1.5 z-10 px-2 py-0.5 rounded-md text-[10px] font-bold shadow-md flex items-center gap-1 ${
              isAtLimit
                ? 'bg-fuchsia-500 text-slate-950 border border-fuchsia-400 font-extrabold'
                : 'bg-slate-900/95 text-fuchsia-300 border border-fuchsia-500/50 backdrop-blur-xs'
            }`}
            title={`${deckCopies} in deck (Format limit: ${deckLimit < 999 ? deckLimit : 'No limit'})`}
          >
            <Layers className="w-2.5 h-2.5" />
            <span>
              {deckCopies}
              {deckLimit < 999 ? `/${deckLimit}` : ''} in deck
            </span>
          </div>
        )}

        {/* Quantity In Binder Overlay Badge (this specific printing) */}
        {searchContext === 'binder' && (
          <div
            className={`absolute top-1.5 left-1.5 z-10 px-2 py-0.5 rounded-md text-[10px] font-bold shadow-md flex items-center gap-1 ${
              binderTotal > 0
                ? 'bg-emerald-950/95 text-emerald-300 border border-emerald-500/60 backdrop-blur-xs'
                : 'bg-slate-900/90 text-slate-400 border border-slate-700/60'
            }`}
            title={`This printing in ${activeBinderName}: ${binderTotal} total (${binderNormal} non-foil, ${binderFoil} foil)`}
          >
            <Bookmark className={`w-2.5 h-2.5 ${binderTotal > 0 ? 'text-emerald-400' : 'text-slate-500'}`} />
            <span>{binderTotal} in binder</span>
          </div>
        )}

        {/* Price Tag Overlay */}
        <div className="absolute bottom-1.5 left-1.5 bg-slate-950/90 backdrop-blur-xs border border-slate-800 rounded-md px-1.5 py-0.5 text-[11px] font-bold text-emerald-400 shadow-sm flex items-center gap-1 tabular-nums">
          {price}
          {foilPrice && (
            <span className="text-[10px] text-fuchsia-400 font-normal flex items-center">
              <Sparkles className="w-2.5 h-2.5 mr-0.5" />
              {foilPrice}
            </span>
          )}
        </div>

        {/* Card Number Overlay in Binder Context */}
        {isBinderContext && (card.collector_number || (card as any).collectorNumber) && (
          <div
            className="absolute bottom-1.5 right-1.5 bg-slate-950/90 backdrop-blur-xs border border-slate-800 rounded-md px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-300 shadow-sm flex items-center gap-0.5"
            title={`Card #${card.collector_number || (card as any).collectorNumber}`}
          >
            <span className="text-slate-500 text-[9px]">#</span>
            {card.collector_number || (card as any).collectorNumber}
          </div>
        )}
      </div>

      {/* Card Info & Quick Actions */}
      <div className="p-2.5 flex flex-col gap-1.5">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h4
            onClick={() => {
              onCardHoverLeave();
              onSelectCard(card);
            }}
            onMouseEnter={(e) => onCardHoverEnter(card, e.clientX, e.clientY)}
            onMouseMove={(e) => onCardHoverMove(card, e.clientX, e.clientY)}
            onMouseLeave={onCardHoverLeave}
            className="text-xs font-semibold text-slate-200 line-clamp-1 hover:text-fuchsia-400 cursor-pointer"
            title={names.hasAlternateName ? (names.isFlavorVariant ? `${names.actualName} (aka ${names.unofficialName})` : `${names.actualName} (Oracle: ${names.oracleName})`) : displayName}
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
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span className="truncate max-w-[90px]">{typeof displayTypeLine === 'string' ? displayTypeLine.split('—')[0] : ''}</span>
          <ManaCostBadge manaCost={displayManaCost} size="sm" />
        </div>

        {isBinderContext && (
          <div
            className="flex items-center justify-between text-[10px] text-slate-400 mt-0.5"
            title={`${card.set_name || card.set || ''}${
              card.collector_number || (card as any).collectorNumber
                ? ` #${card.collector_number || (card as any).collectorNumber}`
                : ''
            }`}
          >
            <div className="flex items-center truncate min-w-0 mr-1.5">
              <span className="uppercase font-bold mr-1 text-slate-300">{card.set}</span>
              <span className="truncate text-slate-500">{card.set_name}</span>
            </div>
            {(card.collector_number || (card as any).collectorNumber) && (
              <span className="font-mono font-bold text-slate-300 bg-slate-950/80 px-1 py-0.5 rounded border border-slate-800 shrink-0 text-[10px]">
                #{card.collector_number || (card as any).collectorNumber}
              </span>
            )}
          </div>
        )}

        {/* Contextual In-Deck Counter */}
        {isDeckContext && hasActiveDeck && (
          <div className="flex items-center justify-between text-[10px] text-slate-400 bg-slate-950/60 px-1.5 py-0.5 rounded border border-slate-800/80">
            <span>In Deck:</span>
            <span
              className={`font-mono font-bold tabular-nums ${
                isAtLimit ? 'text-fuchsia-400' : deckCopies > 0 ? 'text-fuchsia-300' : 'text-slate-500'
              }`}
            >
              {deckCopies} / {deckLimit < 999 ? deckLimit : '∞'}
              {isAtLimit ? ' (Max)' : ''}
            </span>
          </div>
        )}

        {/* Contextual In-Binder Counter (specific printing: Non-Foil & Foil) */}
        {isBinderContext && (
          <div
            className={`flex items-center justify-between gap-1 text-[10px] px-1.5 py-0.5 rounded border ${
              binderTotal > 0
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                : 'bg-slate-950/60 border-slate-800/80 text-slate-400'
            }`}
            title={`This printing (${(card.set || '').toUpperCase()}${
              card.collector_number ? ` #${card.collector_number}` : ''
            }) in ${activeBinderName}: ${binderNormal} non-foil, ${binderFoil} foil`}
          >
            <span className="text-slate-400 font-semibold shrink-0">In Binder:</span>
            <div className="flex items-center gap-1 font-mono font-bold tabular-nums">
              <span className={binderNormal > 0 ? 'text-emerald-300' : 'text-slate-500'}>
                {binderNormal} Non-Foil
              </span>
              <span className="text-slate-600">·</span>
              <span
                className={`inline-flex items-center gap-0.5 ${
                  binderFoil > 0 ? 'text-fuchsia-300' : 'text-slate-500'
                }`}
              >
                <Sparkles className="w-2.5 h-2.5" />
                {binderFoil} Foil
              </span>
            </div>
          </div>
        )}

        {/* Contextual Action Button */}
        <div className="mt-1 pt-1.5 border-t border-slate-800/80">
          {isDeckContext ? (
            hasActiveDeck && onQuickAddToDeck ? (
              (() => {
                const effectiveCommanderCards = Array.isArray(commanderCards)
                  ? commanderCards
                  : primaryCommanderCard
                    ? [primaryCommanderCard]
                    : [];

                const swapEligibility =
                  isCommanderDeck && !isAtLimit
                    ? canSwapCardAsCommander(card, effectiveCommanderCards)
                    : { canSwap: false, swapMode: 'none' as const };

                const isCandidatePrimaryCommander =
                  isCommanderDeck && !hasCommander && swapEligibility.canSwap;

                const isCandidatePartner =
                  isCommanderDeck &&
                  hasCommander &&
                  commanderCount === 1 &&
                  canAssignCardAsPartner(card, effectiveCommanderCards).canAssign &&
                  !isAtLimit;

                if (isCandidatePrimaryCommander) {
                  return (
                    <button
                      onClick={() => onSelectPrimaryCommander(card)}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-fuchsia-500/20 border border-fuchsia-500/50 hover:bg-fuchsia-500 hover:text-slate-950 text-fuchsia-300 text-xs font-bold transition-all cursor-pointer shadow-sm"
                      title="Assign this card as Commander"
                    >
                      <Crown className="w-3.5 h-3.5" />
                      <span>Assign as Commander</span>
                    </button>
                  );
                }

                if (isCandidatePartner) {
                  return (
                    <button
                      onClick={() => onSelectPartner(card)}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-gradient-to-r from-fuchsia-600 to-amber-600 hover:from-fuchsia-500 hover:to-amber-500 text-white text-xs font-bold transition-all cursor-pointer shadow-md"
                      title={`Assign ${card.name} as Partner Commander`}
                    >
                      <Crown className="w-3.5 h-3.5 text-amber-300" />
                      <span>Assign as Partner</span>
                    </button>
                  );
                }

                const legality =
                  isCommanderDeck && hasCommander
                    ? isCardLegalInCommander(card, commanderColorIdentity)
                    : { isLegal: true };

                if (!legality.isLegal) {
                  return (
                    <button
                      disabled
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg bg-slate-900 border border-red-900/50 text-slate-500 text-xs font-medium cursor-not-allowed opacity-60"
                      title={legality.reason}
                    >
                      <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                      <span>Illegal in Deck</span>
                    </button>
                  );
                }

                const canAlsoAssignAsCommander =
                  isCommanderDeck && hasCommander && swapEligibility.canSwap;

                const canFoil = cardCanBeFoil(card);
                const canNonfoil = cardCanBeNonfoil(card);
                const isEtched = Boolean(
                  card.finishes?.includes('etched') ||
                    card.frame_effects?.includes('etched') ||
                    card.promo_types?.includes('etched')
                );
                const foilLabel = isEtched && !card.foil && !card.finishes?.includes('foil') ? 'Etched' : 'Foil';
                const cardFoilSetting =
                  deckFoilOverride !== undefined ? deckFoilOverride : !canNonfoil && canFoil;
                const isFinishLocked =
                  (!canFoil && !cardFoilSetting) || (!canNonfoil && cardFoilSetting);

                return (
                  <div className="flex flex-col gap-1.5 w-full">
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        disabled={isFinishLocked}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isFinishLocked) {
                            onToggleDeckFoil(card.id, !cardFoilSetting);
                          }
                        }}
                        title={
                          !canFoil
                            ? 'This version is not available in foil'
                            : !canNonfoil
                              ? `This version is only available in ${foilLabel.toLowerCase()}`
                              : cardFoilSetting
                                ? 'Click to switch quick-add to Regular'
                                : `Click to switch quick-add to ${foilLabel}`
                        }
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold flex items-center gap-1 transition-all border ${
                          isFinishLocked
                            ? 'opacity-60 cursor-not-allowed ' +
                              (cardFoilSetting
                                ? 'bg-fuchsia-950/80 border-amber-600/60 text-fuchsia-300'
                                : 'bg-slate-900 border-slate-800 text-slate-500')
                            : cardFoilSetting
                              ? 'bg-fuchsia-950/80 hover:bg-fuchsia-900 border-amber-600/60 text-fuchsia-300 hover:text-white shadow-xs cursor-pointer active:scale-95'
                              : 'bg-slate-900 hover:bg-slate-800 border-slate-800 hover:border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer active:scale-95'
                        }`}
                      >
                        {cardFoilSetting ? (
                          <>
                            <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                            <span>{foilLabel}</span>
                          </>
                        ) : (
                          <span>Regular</span>
                        )}
                      </button>
                      <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                        {cardFoilSetting
                          ? card.prices?.usd_foil
                            ? `${Number(card.prices.usd_foil).toFixed(2)}`
                            : card.prices?.usd_etched
                              ? `${Number(card.prices.usd_etched).toFixed(2)}`
                              : 'Foil'
                          : card.prices?.usd
                            ? `${Number(card.prices.usd).toFixed(2)}`
                            : 'Reg'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 w-full">
                      {/* Mainboard Add / Decrement */}
                      {mainCopies > 0 && onQuickRemoveFromDeck ? (
                        <div className="flex-1 flex items-stretch rounded-lg overflow-hidden border border-violet-500/40 shadow-sm min-w-0">
                          <button
                            type="button"
                            onClick={() => onQuickRemoveFromDeck(card, 'main')}
                            className="px-1.5 py-1.5 bg-slate-800/95 hover:bg-rose-600 text-slate-300 hover:text-white border-r border-slate-700/80 transition-colors cursor-pointer active:scale-95 flex items-center justify-center shrink-0"
                            title={`Remove 1 copy from Mainboard (Currently: ${mainCopies})`}
                            aria-label={`Remove 1 ${card.name} from Mainboard`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onQuickAddToDeck(card, 'main', cardFoilSetting)}
                            disabled={isAtLimit}
                            className={`flex-1 flex items-center justify-center gap-0.5 py-1.5 px-1 text-xs font-bold transition-all min-w-0 ${
                              isAtLimit
                                ? 'bg-slate-900 text-slate-500 opacity-60 cursor-not-allowed'
                                : initialTargetCategory === 'main'
                                  ? 'bg-violet-600/30 hover:bg-violet-500 hover:text-white text-violet-200 cursor-pointer active:scale-95'
                                  : 'bg-slate-800 hover:bg-violet-600 hover:text-white text-slate-200 cursor-pointer active:scale-95'
                            }`}
                            title={
                              isAtLimit
                                ? `Format limit reached (${deckCopies}/${deckLimit})`
                                : `Add 1 ${cardFoilSetting ? foilLabel : 'regular'} copy to Mainboard (Currently: ${mainCopies})`
                            }
                          >
                            <Layers className="w-3 h-3 shrink-0" />
                            <span className="text-[10px] font-mono font-semibold opacity-90 shrink-0 tabular-nums">
                              ({mainCopies})
                            </span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onQuickAddToDeck(card, 'main', cardFoilSetting)}
                          disabled={isAtLimit}
                          className={`flex-1 flex items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-xs font-bold transition-all ${
                            isAtLimit
                              ? 'bg-slate-900 border border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                              : initialTargetCategory === 'main'
                                ? 'bg-violet-600/30 border border-violet-500/60 hover:bg-violet-500 hover:text-white text-violet-200 cursor-pointer shadow-sm active:scale-95'
                                : 'bg-slate-800 hover:bg-violet-600 hover:text-white text-slate-200 border border-slate-700/60 cursor-pointer shadow-sm active:scale-95'
                          }`}
                          title={
                            isAtLimit
                              ? `Format limit reached (${deckCopies}/${deckLimit})`
                              : `Add 1 ${cardFoilSetting ? foilLabel : 'regular'} copy to Mainboard${mainCopies > 0 ? ` (Currently: ${mainCopies})` : ''}`
                          }
                        >
                          <Layers className="w-3.5 h-3.5 shrink-0" />
                          {mainCopies > 0 && (
                            <span className="text-[10px] font-mono font-semibold opacity-85 shrink-0 tabular-nums">
                              ({mainCopies})
                            </span>
                          )}
                        </button>
                      )}

                      {/* Sideboard Add / Decrement */}
                      {sideCopies > 0 && onQuickRemoveFromDeck ? (
                        <div className="flex-1 flex items-stretch rounded-lg overflow-hidden border border-sky-500/40 shadow-sm min-w-0">
                          <button
                            type="button"
                            onClick={() => onQuickRemoveFromDeck(card, 'sideboard')}
                            className="px-1.5 py-1.5 bg-slate-800/95 hover:bg-rose-600 text-slate-300 hover:text-white border-r border-slate-700/80 transition-colors cursor-pointer active:scale-95 flex items-center justify-center shrink-0"
                            title={`Remove 1 copy from Sideboard (Currently: ${sideCopies})`}
                            aria-label={`Remove 1 ${card.name} from Sideboard`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onQuickAddToDeck(card, 'sideboard', cardFoilSetting)}
                            disabled={isAtLimit}
                            className={`flex-1 flex items-center justify-center gap-0.5 py-1.5 px-1 text-xs font-bold transition-all min-w-0 ${
                              isAtLimit
                                ? 'bg-slate-900 text-slate-500 opacity-60 cursor-not-allowed'
                                : initialTargetCategory === 'sideboard'
                                  ? 'bg-sky-600/30 hover:bg-sky-500 hover:text-white text-sky-200 cursor-pointer active:scale-95'
                                  : 'bg-slate-800 hover:bg-sky-600 hover:text-white text-slate-200 cursor-pointer active:scale-95'
                            }`}
                            title={
                              isAtLimit
                                ? `Format limit reached (${deckCopies}/${deckLimit})`
                                : `Add 1 ${cardFoilSetting ? foilLabel : 'regular'} copy to Sideboard (Currently: ${sideCopies})`
                            }
                          >
                            <Shield className="w-3 h-3 shrink-0" />
                            <span className="text-[10px] font-mono font-semibold opacity-90 shrink-0 tabular-nums">
                              ({sideCopies})
                            </span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onQuickAddToDeck(card, 'sideboard', cardFoilSetting)}
                          disabled={isAtLimit}
                          className={`flex-1 flex items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-xs font-bold transition-all ${
                            isAtLimit
                              ? 'bg-slate-900 border border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                              : initialTargetCategory === 'sideboard'
                                ? 'bg-sky-600/30 border border-sky-500/60 hover:bg-sky-500 hover:text-white text-sky-200 cursor-pointer shadow-sm active:scale-95'
                                : 'bg-slate-800 hover:bg-sky-600 hover:text-white text-slate-200 border border-slate-700/60 cursor-pointer shadow-sm active:scale-95'
                          }`}
                          title={
                            isAtLimit
                              ? `Format limit reached (${deckCopies}/${deckLimit})`
                              : `Add 1 ${cardFoilSetting ? foilLabel : 'regular'} copy to Sideboard${sideCopies > 0 ? ` (Currently: ${sideCopies})` : ''}`
                          }
                        >
                          <Shield className="w-3.5 h-3.5 shrink-0" />
                          {sideCopies > 0 && (
                            <span className="text-[10px] font-mono font-semibold opacity-85 shrink-0 tabular-nums">
                              ({sideCopies})
                            </span>
                          )}
                        </button>
                      )}

                      {/* Maybeboard Add / Decrement */}
                      {maybeCopies > 0 && onQuickRemoveFromDeck ? (
                        <div className="flex-1 flex items-stretch rounded-lg overflow-hidden border border-violet-500/40 shadow-sm min-w-0">
                          <button
                            type="button"
                            onClick={() => onQuickRemoveFromDeck(card, 'maybeboard')}
                            className="px-1.5 py-1.5 bg-slate-800/95 hover:bg-rose-600 text-slate-300 hover:text-white border-r border-slate-700/80 transition-colors cursor-pointer active:scale-95 flex items-center justify-center shrink-0"
                            title={`Remove 1 copy from Maybeboard (Currently: ${maybeCopies})`}
                            aria-label={`Remove 1 ${card.name} from Maybeboard`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onQuickAddToDeck(card, 'maybeboard', cardFoilSetting)}
                            disabled={isAtLimit}
                            className={`flex-1 flex items-center justify-center gap-0.5 py-1.5 px-1 text-xs font-bold transition-all min-w-0 ${
                              isAtLimit
                                ? 'bg-slate-900 text-slate-500 opacity-60 cursor-not-allowed'
                                : initialTargetCategory === 'maybeboard'
                                  ? 'bg-violet-600/30 hover:bg-violet-500 hover:text-white text-violet-200 cursor-pointer active:scale-95'
                                  : 'bg-slate-800 hover:bg-violet-600 hover:text-white text-slate-200 cursor-pointer active:scale-95'
                            }`}
                            title={
                              isAtLimit
                                ? `Format limit reached (${deckCopies}/${deckLimit})`
                                : `Add 1 ${cardFoilSetting ? foilLabel : 'regular'} copy to Maybeboard (Currently: ${maybeCopies})`
                            }
                          >
                            <HelpCircle className="w-3 h-3 shrink-0" />
                            <span className="text-[10px] font-mono font-semibold opacity-90 shrink-0 tabular-nums">
                              ({maybeCopies})
                            </span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onQuickAddToDeck(card, 'maybeboard', cardFoilSetting)}
                          disabled={isAtLimit}
                          className={`flex-1 flex items-center justify-center gap-1 py-1.5 px-1 rounded-lg text-xs font-bold transition-all ${
                            isAtLimit
                              ? 'bg-slate-900 border border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                              : initialTargetCategory === 'maybeboard'
                                ? 'bg-violet-600/30 border border-violet-500/60 hover:bg-violet-500 hover:text-white text-violet-200 cursor-pointer shadow-sm active:scale-95'
                                : 'bg-slate-800 hover:bg-violet-600 hover:text-white text-slate-200 border border-slate-700/60 cursor-pointer shadow-sm active:scale-95'
                          }`}
                          title={
                            isAtLimit
                              ? `Format limit reached (${deckCopies}/${deckLimit})`
                              : `Add 1 ${cardFoilSetting ? foilLabel : 'regular'} copy to Maybeboard${maybeCopies > 0 ? ` (Currently: ${maybeCopies})` : ''}`
                          }
                        >
                          <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                          {maybeCopies > 0 && (
                            <span className="text-[10px] font-mono font-semibold opacity-85 shrink-0 tabular-nums">
                              ({maybeCopies})
                            </span>
                          )}
                        </button>
                      )}

                      {isCandidatePartner && (
                        <button
                          type="button"
                          onClick={() => onSelectPartner(card)}
                          className="flex-none px-2 py-1.5 rounded-lg text-xs font-bold transition-all bg-gradient-to-r from-fuchsia-600 to-amber-600 hover:from-fuchsia-500 hover:to-amber-500 text-white cursor-pointer shadow-sm active:scale-95"
                          title={`Assign ${card.name} as Partner Commander`}
                        >
                          +P
                        </button>
                      )}
                    </div>

                    {canAlsoAssignAsCommander && (
                      <button
                        type="button"
                        onClick={() => onSelectPrimaryCommander(card)}
                        className="w-full flex items-center justify-center gap-1.5 py-1 px-2 rounded-lg bg-fuchsia-500/15 hover:bg-fuchsia-500 hover:text-slate-950 text-fuchsia-300 border border-fuchsia-500/30 text-[11px] font-bold transition-all cursor-pointer shadow-xs"
                        title="Assign this card as Commander (replaces current commander)"
                      >
                        <Crown className="w-3 h-3 text-fuchsia-400" />
                        <span>Assign as Commander</span>
                      </button>
                    )}
                  </div>
                );
              })()
            ) : (
              <div className="text-[11px] text-slate-500 text-center py-1">No deck selected</div>
            )
          ) : (
            onQuickAddBinder &&
            (() => {
              const canFoil = cardCanBeFoil(card);
              const canNonfoil = cardCanBeNonfoil(card);
              const isEtched = Boolean(
                card.finishes?.includes('etched') ||
                  card.frame_effects?.includes('etched') ||
                  card.promo_types?.includes('etched')
              );
              const foilLabel = isEtched && !card.foil && !card.finishes?.includes('foil') ? 'Etched' : 'Foil';

              return (
                <div className="flex flex-col gap-1.5">
                  <div className="flex gap-1.5">
                    {(canNonfoil || binderNormal > 0) &&
                      (binderNormal > 0 && onQuickRemoveBinder ? (
                        <div className="flex-1 flex items-stretch rounded-lg overflow-hidden border border-emerald-500/35 shadow-sm min-w-0">
                          <button
                            type="button"
                            onClick={() => onQuickRemoveBinder(card, false)}
                            className="px-2 py-1.5 bg-slate-800/95 hover:bg-rose-600 text-slate-300 hover:text-white border-r border-slate-700/80 transition-colors cursor-pointer active:scale-95 flex items-center justify-center shrink-0"
                            title={`Remove 1 non-foil copy from ${activeBinderName} (Currently: ${binderNormal})`}
                            aria-label={`Remove 1 non-foil ${card.name} from binder`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => canNonfoil && onQuickAddBinder(card, false)}
                            disabled={!canNonfoil}
                            className="flex-1 flex items-center justify-center gap-1 py-1.5 px-1.5 text-[11px] font-bold transition-all cursor-pointer active:scale-95 bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-200 disabled:opacity-60 disabled:cursor-not-allowed min-w-0"
                            title={`Add 1 non-foil copy to ${activeBinderName} (Currently: ${binderNormal})`}
                          >
                            <Bookmark className="w-3 h-3 text-emerald-400 shrink-0 hidden sm:inline" />
                            <span className="truncate">Add</span>
                            <span className="text-[10px] font-mono font-semibold opacity-90 shrink-0 tabular-nums">
                              ({binderNormal})
                            </span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onQuickAddBinder(card, false)}
                          className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer shadow-sm active:scale-95 bg-slate-800 hover:bg-emerald-600 hover:text-white text-slate-200"
                          title={`Add 1 non-foil copy to ${activeBinderName}`}
                        >
                          <Bookmark className="w-3 h-3 text-emerald-400 group-hover:text-emerald-100" />
                          <span>Add</span>
                        </button>
                      ))}
                    {(canFoil || binderFoil > 0) &&
                      (binderFoil > 0 && onQuickRemoveBinder ? (
                        <div className="flex-1 flex items-stretch rounded-lg overflow-hidden border border-fuchsia-500/35 shadow-sm min-w-0">
                          <button
                            type="button"
                            onClick={() => onQuickRemoveBinder(card, true)}
                            className="px-2 py-1.5 bg-slate-800/95 hover:bg-rose-600 text-slate-300 hover:text-white border-r border-slate-700/80 transition-colors cursor-pointer active:scale-95 flex items-center justify-center shrink-0"
                            title={`Remove 1 ${foilLabel.toLowerCase()} copy from ${activeBinderName} (Currently: ${binderFoil})`}
                            aria-label={`Remove 1 ${foilLabel.toLowerCase()} ${card.name} from binder`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => canFoil && onQuickAddBinder(card, true)}
                            disabled={!canFoil}
                            className="flex-1 flex items-center justify-center gap-1 py-1.5 px-1.5 text-[11px] font-bold transition-all cursor-pointer active:scale-95 bg-slate-800 hover:bg-fuchsia-600 hover:text-white text-slate-200 disabled:opacity-60 disabled:cursor-not-allowed min-w-0"
                            title={`Add 1 ${foilLabel.toLowerCase()} copy to ${activeBinderName} (Currently: ${binderFoil})`}
                          >
                            <Sparkles className="w-3 h-3 text-fuchsia-400 shrink-0 hidden sm:inline" />
                            <span className="truncate">{foilLabel}</span>
                            <span className="text-[10px] font-mono font-semibold opacity-90 shrink-0 tabular-nums">
                              ({binderFoil})
                            </span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onQuickAddBinder(card, true)}
                          className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer shadow-sm active:scale-95 bg-slate-800 hover:bg-fuchsia-600 hover:text-white text-slate-200"
                          title={`Add 1 ${foilLabel.toLowerCase()} copy to ${activeBinderName}`}
                        >
                          <Sparkles className="w-3 h-3 text-fuchsia-400 group-hover:text-fuchsia-100" />
                          <span>{foilLabel}</span>
                        </button>
                      ))}
                  </div>
                  {(card.collector_number || (card as any).collectorNumber) && (
                    <div className="text-[10px] font-mono text-center text-slate-400 bg-slate-950/60 py-0.5 px-1.5 rounded border border-slate-800/80 flex items-center justify-center gap-1">
                      <span className="text-slate-500 uppercase tracking-wider text-[9px]">Card #</span>
                      <span className="font-bold text-slate-200">
                        #{card.collector_number || (card as any).collectorNumber}
                      </span>
                    </div>
                  )}
                </div>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
};

export const SearchCardTile = React.memo(SearchCardTileInner, (prev, next) => {
  return (
    prev.card === next.card &&
    prev.searchContext === next.searchContext &&
    prev.isDeckContext === next.isDeckContext &&
    prev.isBinderContext === next.isBinderContext &&
    prev.hasActiveDeck === next.hasActiveDeck &&
    prev.activeBinderName === next.activeBinderName &&
    prev.isCommanderDeck === next.isCommanderDeck &&
    prev.hasCommander === next.hasCommander &&
    prev.commanderName === next.commanderName &&
    prev.primaryCommanderCard === next.primaryCommanderCard &&
    prev.commanderCount === next.commanderCount &&
    prev.initialTargetCategory === next.initialTargetCategory &&
    prev.deckCopies === next.deckCopies &&
    prev.deckLimit === next.deckLimit &&
    prev.mainCopies === next.mainCopies &&
    prev.sideCopies === next.sideCopies &&
    prev.maybeCopies === next.maybeCopies &&
    prev.binderNormal === next.binderNormal &&
    prev.binderFoil === next.binderFoil &&
    prev.deckFoilOverride === next.deckFoilOverride &&
    prev.commanderColorIdentity.length === next.commanderColorIdentity.length &&
    prev.commanderColorIdentity.every((c, i) => c === next.commanderColorIdentity[i])
  );
});
