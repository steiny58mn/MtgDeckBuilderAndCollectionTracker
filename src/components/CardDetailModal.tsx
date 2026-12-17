import { useEscapeKey } from '../hooks/useEscapeKey';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import React, { useState, useEffect } from 'react';
import { 
  X, 
  RefreshCw, 
  Plus, 
  Bookmark, 
  ExternalLink, 
  Check, 
  Sparkles, 
  Layers, 
  Loader2,
  Crown,
  Trash2
} from 'lucide-react';
import { ScryfallCard, Deck, DeckCard, CollectionCard, CardCondition, DeckCategory, Binder } from '../types/mtg';
import { getCardImageUrl, getCardBackImageUrl, getCardById, fetchCardPrints, handleCardImageError, getCardFromLocalCache, localCardCache, cardByIdCache } from '../services/api';
import { DeckService } from '../services/deckService';
import { ManaCostBadge } from './ManaCostBadge';
import { CardFlipOverlayButton } from './CardFlipOverlayButton';
import { getCardNames } from '../utils/cardNameUtils';
import { getBinderPrintingCounts } from '../utils/cardUtils';
import { canHaveAnyNumberOfCopies, getDeckCommander, isCardLegalInCommander, getCardEffectiveColors, cardCanBeFoil, cardCanBeNonfoil, canAssignCardAsPartner, canSwapCardAsCommander } from '../utils/deckUtils';

interface CardDetailModalProps {
  card: ScryfallCard | null;
  isOpen: boolean;
  onClose: () => void;
  searchContext?: 'deck' | 'binder';
  activeDeck?: Deck | null;
  binders?: Binder[];
  activeBinder?: Binder | null;
  onSelectBinder?: (binder: Binder) => void;
  onAddCardToDeck?: (card: ScryfallCard, category: DeckCategory, quantity: number, isFoil: boolean) => void;
  onAddCardToCollection?: (card: ScryfallCard, quantity: number, isFoil: boolean, condition: CardCondition, acquiredPrice?: number) => void;
  onUpdateCardPrinting?: (targetCard: ScryfallCard, newPrinting: ScryfallCard) => void;
  onToggleCardFoil?: (cardId: string, options?: { countToConvert?: number; targetFoil?: boolean }) => Promise<void> | void;
  onDeleteCollectionCard?: (cardId: string) => Promise<void> | void;
}

export const CardDetailModal: React.FC<CardDetailModalProps> = ({
  card,
  isOpen,
  onClose,
  searchContext,
  activeDeck,
  binders = [],
  activeBinder,
  onSelectBinder,
  onAddCardToDeck,
  onAddCardToCollection,
  onUpdateCardPrinting,
  onToggleCardFoil,
  onDeleteCollectionCard,
}) => {
  const [displayCard, setDisplayCard] = useState<ScryfallCard | null>(card);
  const [inspectedFoil, setInspectedFoil] = useState<boolean>(Boolean((card as any)?.isFoil));
  const [isLoadingFull, setIsLoadingFull] = useState(false);
  const [showBackFace, setShowBackFace] = useState(false);
  const [deckCategory, setDeckCategory] = useState<DeckCategory>('main');
  const [deckQuantity, setDeckQuantity] = useState(1);
  const [deckIsFoil, setDeckIsFoil] = useState(false);
  const [deckAddedToast, setDeckAddedToast] = useState(false);
  const [deckAddedCategory, setDeckAddedCategory] = useState<DeckCategory>('main');

  // Collection add state
  const [colQuantity, setColQuantity] = useState(1);
  const [colIsFoil, setColIsFoil] = useState(false);
  const [colCondition, setColCondition] = useState<CardCondition>('NM');
  const [colPrice, setColPrice] = useState<string>('');
  const [colAddedToast, setColAddedToast] = useState(false);
  const [colAddedMessage, setColAddedMessage] = useState<string | null>(null);
  const [collectionCards, setCollectionCards] = useState<CollectionCard[]>(() => DeckService.getLocalCollection());
  const [localBinderId, setLocalBinderId] = useState<string>(() => activeBinder?.id || (binders && binders[0]?.id) || "binder-main");

  useEffect(() => {
    if (displayCard) {
      const canFoil = cardCanBeFoil(displayCard);
      const canNonfoil = cardCanBeNonfoil(displayCard);
      if (!canNonfoil && canFoil) {
        setColIsFoil(true);
        setDeckIsFoil(true);
      } else if (!canFoil) {
        setColIsFoil(false);
        setDeckIsFoil(false);
      }
    }
  }, [displayCard?.id, displayCard?.set, displayCard?.collector_number]);

  useEffect(() => {
    return DeckService.subscribeCollection((cards) => setCollectionCards(cards));
  }, []);

  useEffect(() => {
    if (activeBinder?.id) {
      setLocalBinderId(activeBinder.id);
    }
  }, [activeBinder?.id]);

  const currentEffectiveBinderId = localBinderId || activeBinder?.id || (binders && binders[0]?.id) || "binder-main";

  const binderCounts = React.useMemo(() => {
    const counts = getBinderPrintingCounts(collectionCards, currentEffectiveBinderId, displayCard);
    return { total: counts.total, regular: counts.nonFoil, foil: counts.foil };
  }, [displayCard, collectionCards, currentEffectiveBinderId]);
  const [showPrintings, setShowPrintings] = useState(false);
  const [printingsList, setPrintingsList] = useState<ScryfallCard[]>([]);
  const [isLoadingPrintings, setIsLoadingPrintings] = useState(false);
  const [printingToast, setPrintingToast] = useState<string | null>(null);

  const handleLoadPrintings = async () => {
    if (!displayCard) return;
    if (showPrintings) {
      setShowPrintings(false);
      return;
    }
    setShowPrintings(true);
    if (printingsList.length > 0) return;

    try {
      setIsLoadingPrintings(true);
      const names = getCardNames(displayCard);
      const cleanName = String(names.oracleName || displayCard.name || '').split(' // ')[0].trim();
      const prints = await fetchCardPrints(cleanName);
      if (Array.isArray(prints) && prints.length > 0) {
        setPrintingsList(prints);
      }
    } catch (err) {
      console.error('Error fetching printings:', err);
    } finally {
      setIsLoadingPrintings(false);
    }
  };

  const handleSelectPrinting = (newPrinting: ScryfallCard) => {
    const preserveDeckCardId = (displayCard as any)?.deckCardId || (card as any)?.deckCardId;
    const preserveCollectionCardId = (displayCard as any)?.collectionCardId || (card as any)?.collectionCardId;
    const preserveBinderId = (displayCard as any)?.binderId || (card as any)?.binderId;
    const updatedWithIds: ScryfallCard = {
      ...newPrinting,
      deckCardId: preserveDeckCardId,
      collectionCardId: preserveCollectionCardId,
      binderId: preserveBinderId,
    } as any;
    setDisplayCard(updatedWithIds);
    setShowBackFace(false);
    if (onUpdateCardPrinting) {
      onUpdateCardPrinting(
        {
          ...(displayCard || card || {}),
          collectionCardId: preserveCollectionCardId,
          binderId: preserveBinderId,
          deckCardId: preserveDeckCardId,
        } as ScryfallCard,
        newPrinting
      );
    }
    const label = `${(newPrinting.set || '').toUpperCase()} #${newPrinting.collector_number || ''}`;
    setPrintingToast(`Selected version: ${newPrinting.set_name || label}`);
    setTimeout(() => setPrintingToast(null), 3000);
  };

  // Whenever `card` changes or modal opens, initialize displayCard and fetch complete card record if needed
  useEffect(() => {
    if (!card) {
      setDisplayCard(null);
      setPrintingsList([]);
      setShowPrintings(false);
      setPrintingToast(null);
      return;
    }
    setDisplayCard(card);
    setInspectedFoil(Boolean((card as any)?.isFoil));
    setShowBackFace(false);
    setPrintingsList([]);
    setShowPrintings(false);
    setPrintingToast(null);

    const scryId = (card as any).scryfallId || (card as any).scryfall_id;
    const cleanName = (typeof card.name === 'string' ? card.name : '').trim();
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const query = (scryId && uuidRegex.test(scryId))
      ? scryId
      : (card.id && uuidRegex.test(card.id) && !(card as any).binderId && !(card as any).collectionCardId)
        ? card.id
        : cleanName;

    const lacksDetails = !card.type_line ||
      (!card.colors || card.colors.length === 0 && !card.mana_cost) ||
      !card.oracle_text ||
      !card.image_uris?.large;

    if (query && lacksDetails) {
      setIsLoadingFull(true);

      const applyFullData = (fullData: ScryfallCard) => {
        setDisplayCard((prev) => (prev ? {
          ...fullData,
          ...prev,
          oracle_text: prev.oracle_text || fullData.oracle_text || fullData.card_faces?.[0]?.oracle_text,
          oracleText: (prev as any).oracleText || fullData.oracle_text || fullData.card_faces?.[0]?.oracle_text,
          type_line: prev.type_line || fullData.type_line || fullData.card_faces?.[0]?.type_line,
          typeLine: (prev as any).typeLine || fullData.type_line || fullData.card_faces?.[0]?.type_line,
          mana_cost: prev.mana_cost || fullData.mana_cost || fullData.card_faces?.[0]?.mana_cost,
          manaCost: (prev as any).manaCost || fullData.mana_cost || fullData.card_faces?.[0]?.mana_cost,
          colors: (prev.colors && prev.colors.length > 0) ? prev.colors : fullData.colors,
          color_identity: (prev.color_identity && prev.color_identity.length > 0) ? prev.color_identity : fullData.color_identity,
          card_faces: prev.card_faces || fullData.card_faces,
          legalities: prev.legalities && Object.keys(prev.legalities).length > 0 ? prev.legalities : fullData.legalities,
          collectionCardId: (prev as any).collectionCardId || (card as any).collectionCardId,
          binderId: (prev as any).binderId || (card as any).binderId,
          isFoil: (prev as any).isFoil !== undefined ? (prev as any).isFoil : (card as any)?.isFoil,
          deckCardId: (prev as any).deckCardId || (card as any).deckCardId,
        } : fullData));

        const exact = cleanName.toLowerCase().trim();
        const front = exact.split(' // ')[0].trim();
        if (!localCardCache.has(exact)) localCardCache.set(exact, fullData);
        if (!localCardCache.has(front)) localCardCache.set(front, fullData);

        const typeLine = fullData.type_line || fullData.card_faces?.[0]?.type_line || '';
        const manaCost = fullData.mana_cost || fullData.card_faces?.[0]?.mana_cost || '';
        const colors = (Array.isArray(fullData.colors) && fullData.colors.length > 0)
          ? fullData.colors
          : (Array.isArray(fullData.card_faces?.[0]?.colors) && fullData.card_faces[0].colors.length > 0)
            ? fullData.card_faces[0].colors
            : getCardEffectiveColors(fullData);

        // Update card in activeDeck if matching (ONLY missing fields, NEVER overwrite scryfallId, set, or imageUrl!)
        if (activeDeck && Array.isArray(activeDeck.cards)) {
          const deckCardId = (card as any).deckCardId || card.id;
          const matchingIndex = activeDeck.cards.findIndex((c) => c.id === deckCardId || String(c?.name || '').toLowerCase().trim() === exact);
          if (matchingIndex >= 0) {
            const oldC = activeDeck.cards[matchingIndex];
            const updatedC: DeckCard = {
              ...oldC,
              scryfallId: oldC.scryfallId || fullData.id,
              type_line: oldC.type_line || typeLine,
              typeLine: oldC.typeLine || typeLine,
              mana_cost: oldC.mana_cost || manaCost,
              manaCost: oldC.manaCost || manaCost,
              oracle_text: oldC.oracle_text || fullData.oracle_text || fullData.card_faces?.[0]?.oracle_text,
              colors: (oldC.colors && oldC.colors.length > 0) ? oldC.colors : colors,
              color_identity: (oldC.color_identity && oldC.color_identity.length > 0) ? oldC.color_identity : fullData.color_identity,
              colorIdentity: (oldC.colorIdentity && oldC.colorIdentity.length > 0) ? oldC.colorIdentity : fullData.color_identity,
              cmc: oldC.cmc ?? fullData.cmc,
              rarity: oldC.rarity || fullData.rarity,
              imageUrl: oldC.imageUrl || fullData.image_uris?.normal,
            };
            const updatedCards = [...activeDeck.cards];
            updatedCards[matchingIndex] = updatedC;
            DeckService.updateDeckMetadataInMemory({ ...activeDeck, cards: updatedCards });
          }
        }

        // Update card in collection / binder if matching (ONLY missing fields, NEVER overwrite scryfallId, set, or imageUrl!)
        const collectionCardId = (card as any).collectionCardId || card.id;
        const allCollection = DeckService.getLocalCollection();
        const matchingCol = allCollection.find((c) => c.id === collectionCardId || c.name.toLowerCase().trim() === exact);
        if (matchingCol) {
          const updatedCol: CollectionCard = {
            ...matchingCol,
            scryfallId: matchingCol.scryfallId || fullData.id,
            type_line: matchingCol.type_line || typeLine,
            typeLine: matchingCol.typeLine || typeLine,
            mana_cost: matchingCol.mana_cost || manaCost,
            manaCost: matchingCol.manaCost || manaCost,
            oracle_text: matchingCol.oracle_text || fullData.oracle_text || fullData.card_faces?.[0]?.oracle_text || matchingCol.oracleText,
            oracleText: matchingCol.oracleText || fullData.oracle_text || fullData.card_faces?.[0]?.oracle_text || matchingCol.oracle_text,
            colors: (matchingCol.colors && matchingCol.colors.length > 0) ? matchingCol.colors : colors,
            color_identity: (matchingCol.color_identity && matchingCol.color_identity.length > 0) ? matchingCol.color_identity : fullData.color_identity,
            colorIdentity: (matchingCol.colorIdentity && matchingCol.colorIdentity.length > 0) ? matchingCol.colorIdentity : fullData.color_identity,
            cmc: matchingCol.cmc ?? fullData.cmc,
            rarity: matchingCol.rarity || fullData.rarity,
            imageUrl: matchingCol.imageUrl || fullData.image_uris?.normal,
          };
          // Only save if missing metadata was actually populated
          if (!matchingCol.type_line || !matchingCol.oracle_text || !matchingCol.scryfallId) {
            DeckService.saveCollectionCard(updatedCol).catch(() => {});
          }
        }
      };

      const cached = (scryId && uuidRegex.test(scryId)
        ? (cardByIdCache.get(scryId.toLowerCase()) || localCardCache.get(scryId.toLowerCase()))
        : null) || getCardFromLocalCache(cleanName);
      if (cached && cached.type_line && (cached.colors?.length || cached.mana_cost)) {
        applyFullData(cached);
        setIsLoadingFull(false);
      } else {
        getCardById(query, cleanName)
          .then((fullData) => {
            if (fullData) {
              applyFullData(fullData);
            }
          })
          .finally(() => setIsLoadingFull(false));
      }
    }
  }, [card?.id, (card as any)?.scryfallId, isOpen]);

  useBodyScrollLock(isOpen && !!displayCard);
  useEscapeKey(isOpen && !!displayCard, onClose);

  if (!isOpen || !displayCard) return null;

  const frontImageUrl = getCardImageUrl(displayCard, 'large') || getCardImageUrl(displayCard, 'normal');
  const backImageUrl = getCardBackImageUrl(displayCard);
  const currentImageUrl = showBackFace && backImageUrl ? backImageUrl : frontImageUrl;

  const activeFace = (showBackFace && displayCard.card_faces && displayCard.card_faces[1]) 
    ? displayCard.card_faces[1] 
    : (displayCard.card_faces && displayCard.card_faces.length > 0 ? displayCard.card_faces[0] : displayCard);

  const priceUsd = displayCard.prices?.usd ? parseFloat(displayCard.prices.usd) : null;
  const priceFoil = displayCard.prices?.usd_foil ? parseFloat(displayCard.prices.usd_foil) : null;
  const priceEur = displayCard.prices?.eur ? parseFloat(displayCard.prices.eur) : null;

  const isCommanderFormat = (activeDeck?.format || '').toLowerCase() === 'commander';
  const commanderInfo = isCommanderFormat ? getDeckCommander(activeDeck) : null;
  const cmdrColors = commanderInfo?.colorIdentity?.length
    ? commanderInfo.colorIdentity
    : (activeDeck?.commanderColorIdentity || []);
  const hasCommander = Boolean(commanderInfo?.hasCommander || cmdrColors.length > 0 || activeDeck?.commanderName);

  // Check legality if activeDeck is commander format and card is NOT being assigned to commander slot
  const commanderLegality = (isCommanderFormat && hasCommander && deckCategory !== 'commander' && displayCard)
    ? isCardLegalInCommander(displayCard, cmdrColors)
    : { isLegal: true };

  const handleDeckAdd = (targetCategory: DeckCategory) => {
    if (isCommanderFormat && hasCommander && targetCategory !== 'commander' && displayCard) {
      const legality = isCardLegalInCommander(displayCard, cmdrColors);
      if (!legality.isLegal) return;
    }
    if (onAddCardToDeck && displayCard) {
      onAddCardToDeck(displayCard, targetCategory, deckQuantity, deckIsFoil);
      setDeckAddedCategory(targetCategory);
      setDeckAddedToast(true);
      setTimeout(() => setDeckAddedToast(false), 2000);
    }
  };

  const handleCollectionAdd = () => {
    if (onAddCardToCollection && displayCard) {
      const parsedPrice = colPrice ? parseFloat(colPrice) : (colIsFoil ? (priceFoil ?? priceUsd ?? 0) : (priceUsd ?? 0));
      onAddCardToCollection(displayCard, colQuantity, colIsFoil, colCondition, parsedPrice);
      setColAddedToast(true);
      const targetBinderObj = binders.find((b) => b.id === currentEffectiveBinderId) || activeBinder;
      const targetName = targetBinderObj?.name || "Binder";
      const updatedTotal = binderCounts.total + colQuantity;
      setColAddedMessage(`Added ${colQuantity}x "${displayCard.name}" (${colIsFoil ? "Foil" : "Regular"}) to ${targetName}! (Now ${updatedTotal} in binder)`);
      setTimeout(() => {
        setColAddedToast(false);
        setColAddedMessage(null);
      }, 3500);
    }
  };

  const majorFormats = ['commander', 'standard', 'modern', 'pioneer', 'legacy', 'vintage', 'pauper'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-xs overflow-y-auto">
      <div 
        className="relative w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden text-slate-100 my-auto flex flex-col md:flex-row max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Controls: Close */}
        <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
            title="Close details"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Left Column: Card Image & Flip */}
        <div className="md:w-5/12 bg-slate-950 p-6 flex flex-col items-center justify-center border-b md:border-b-0 md:border-r border-slate-800">
          <div className="relative group max-w-[280px] sm:max-w-[320px] rounded-2xl overflow-hidden shadow-2xl border border-slate-800/80 bg-slate-900">
            <img
              src={currentImageUrl}
              alt={displayCard.name}
              className="w-full h-auto rounded-2xl object-cover transition-transform duration-300 group-hover:scale-[1.02]"
              referrerPolicy="no-referrer"
              onError={(e) => handleCardImageError(e, displayCard)}
            />
            {deckIsFoil && (
              <div className="absolute inset-0 bg-gradient-to-tr from-fuchsia-400/10 via-purple-400/20 to-cyan-400/15 pointer-events-none mix-blend-color-dodge" />
            )}
            {isLoadingFull && (
              <div className="absolute top-2 right-2 p-1.5 rounded-full bg-slate-950/80 text-fuchsia-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              </div>
            )}
            {backImageUrl && (
              <CardFlipOverlayButton
                isFlipped={showBackFace}
                onToggle={() => setShowBackFace((prev) => !prev)}
                cardName={displayCard.name}
              />
            )}
          </div>

          {backImageUrl && (
            <button
              onClick={() => setShowBackFace(!showBackFace)}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors shadow-sm"
            >
              <RefreshCw className="w-3.5 h-3.5 text-fuchsia-400" />
              <span>{showBackFace ? 'Show Front Face' : 'Flip / Transform Card'}</span>
            </button>
          )}

          {/* Printings & Art Picker Toggle */}
          <button
            type="button"
            onClick={handleLoadPrintings}
            className={`w-full max-w-[320px] mt-3 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
              showPrintings
                ? 'bg-violet-950/80 border-violet-500/70 text-violet-200'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-violet-400" />
            <span>{showPrintings ? 'Hide Printings (Show Details)' : 'View All Printings & Art'}</span>
            {isLoadingPrintings && <Loader2 className="w-3 h-3 animate-spin text-violet-400 ml-1" />}
          </button>

          {/* Pricing Badges */}
          <div className="grid grid-cols-3 gap-2 w-full max-w-[320px] mt-2">
            <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-center">
              <span className="block text-[10px] uppercase font-semibold text-slate-400">Regular</span>
              <span className="text-sm font-bold text-emerald-400">
                {priceUsd !== null ? `${(Number(priceUsd) || 0).toFixed(2)}` : '—'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-900 border border-fuchsia-900/40 text-center">
              <span className="block text-[10px] uppercase font-semibold text-fuchsia-400/80 flex items-center justify-center gap-0.5">
                <Sparkles className="w-2.5 h-2.5" /> Foil
              </span>
              <span className="text-sm font-bold text-fuchsia-300">
                {priceFoil !== null ? `${(Number(priceFoil) || 0).toFixed(2)}` : '—'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-center">
              <span className="block text-[10px] uppercase font-semibold text-slate-400">Europe</span>
              <span className="text-sm font-bold text-sky-400">
                {priceEur !== null ? `€${(Number(priceEur) || 0).toFixed(2)}` : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Details, Rules & Add Handlers */}
        <div className="md:w-7/12 p-6 overflow-y-auto flex flex-col justify-between">
          <div className="space-y-4">
            {/* Header info */}
            <div>
              <div className="flex items-start justify-between gap-2">
                {(() => {
                  const names = getCardNames(displayCard);
                  return (
                    <div className="flex flex-col min-w-0">
                      <h2 className="text-2xl font-bold tracking-tight text-white">
                        {names.actualName || displayCard.name}
                      </h2>
                      {names.hasAlternateName && names.subtitle && (
                        <span
                          className="text-xs text-slate-400 italic mt-0.5"
                          title={names.isFlavorVariant ? `Flavor title: ${names.unofficialName}` : `Official Oracle MTG rules name: ${names.oracleName}`}
                        >
                          {names.subtitle}
                        </span>
                      )}
                    </div>
                  );
                })()}
                <ManaCostBadge manaCost={activeFace?.mana_cost || displayCard.mana_cost} size="lg" />
              </div>
              <p className="text-sm font-medium text-slate-400 mt-1">
                {activeFace?.type_line || displayCard.type_line}
              </p>
              <div className="flex items-center gap-2 mt-2 text-xs text-slate-400">
                <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 uppercase font-mono font-bold">
                  {(() => { const setCode = (displayCard.set || '').toUpperCase(); const collNum = displayCard.collector_number || (displayCard as any).collectorNumber || ''; return setCode ? (collNum ? `${setCode} · #${collNum}` : setCode) : (collNum ? `#${collNum}` : ''); })()}
                </span>
                <span className="capitalize font-semibold text-fuchsia-400/90">
                  {displayCard.rarity}
                </span>
                {displayCard.set_name && (
                  <>
                    <span>·</span>
                    <span className="truncate max-w-[200px]">{displayCard.set_name}</span>
                  </>
                )}
              </div>
            </div>

            {/* View Switcher Tabs (Card Rules vs All Printings & Art) */}
            <div className="flex items-center justify-between pt-1 pb-2 border-b border-slate-800">
              <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800/80">
                <button
                  type="button"
                  onClick={() => setShowPrintings(false)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    !showPrintings
                      ? 'bg-slate-800 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Card Details & Rules
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!showPrintings) handleLoadPrintings();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    showPrintings
                      ? 'bg-violet-900/70 text-violet-200 border border-violet-500/50 shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 text-violet-400" />
                  <span>All Printings & Art</span>
                  {printingsList.length > 0 && (
                    <span className="font-mono text-[10px] px-1.5 py-0.2 bg-violet-950 rounded-full text-violet-300 border border-violet-800/60">
                      {printingsList.length}
                    </span>
                  )}
                </button>
              </div>

              {printingToast && (
                <div className="text-[11px] text-emerald-400 flex items-center gap-1 font-bold animate-fadeIn">
                  <Check className="w-3.5 h-3.5" />
                  <span>{printingToast}</span>
                </div>
              )}
            </div>

            {showPrintings ? (
              /* Printings & Art Gallery */
              <div className="space-y-3">
                <div className="p-2.5 rounded-xl bg-violet-950/30 border border-violet-800/40 text-xs text-violet-300 flex items-center justify-between gap-2 flex-wrap">
                  <span>
                    Select any printing or artwork below to update this card in your binder or deck.
                  </span>
                  {Boolean((displayCard as any)?.collectionCardId || (card as any)?.collectionCardId) && onDeleteCollectionCard && (
                    <button
                      type="button"
                      onClick={async () => {
                        const targetId = (displayCard as any)?.collectionCardId || (card as any)?.collectionCardId;
                        await onDeleteCollectionCard(targetId);
                        onClose();
                      }}
                      className="text-[11px] text-rose-400 hover:text-rose-300 font-bold flex items-center gap-1 cursor-pointer ml-auto"
                      title="Delete card from binder"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Delete card</span>
                    </button>
                  )}
                  {isLoadingPrintings && (
                    <Loader2 className="w-4 h-4 animate-spin text-violet-400 shrink-0" />
                  )}
                </div>

                {isLoadingPrintings && printingsList.length === 0 ? (
                  <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-violet-400" />
                    <span className="text-xs">Fetching all available printings and alternate arts...</span>
                  </div>
                ) : printingsList.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    No alternate printings found for this card.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
                    {printingsList.map((p) => {
                      const pId = p.id || (p as any).scryfallId;
                      const curId = displayCard.id || (displayCard as any).scryfallId;
                      const isCurrent = pId === curId;
                      const pImg = getCardImageUrl(p, 'small') || getCardImageUrl(p, 'normal');
                      const pPriceUsd = p.prices?.usd ? parseFloat(p.prices.usd) : null;
                      const pPriceFoil = p.prices?.usd_foil ? parseFloat(p.prices.usd_foil) : null;

                      return (
                        <div
                          key={p.id}
                          onClick={() => handleSelectPrinting(p)}
                          className={`p-2 rounded-xl border flex items-center gap-2.5 transition-all cursor-pointer ${
                            isCurrent
                              ? 'bg-violet-950/50 border-violet-500/80 ring-1 ring-violet-500/40 shadow-md shadow-violet-950/40'
                              : 'bg-slate-950/60 border-slate-800 hover:border-slate-700 hover:bg-slate-800/40'
                          }`}
                        >
                          <img
                            src={pImg}
                            alt={p.name}
                            className="w-12 h-16 object-cover rounded-lg border border-slate-800 shrink-0"
                            loading="lazy"
                            onError={(e) => handleCardImageError(e, p)}
                          />
                          <div className="flex-1 min-w-0">
                            {(() => {
                              const pNames = getCardNames(p);
                              const printingAltTitle = pNames.hasAlternateName ? (pNames.unofficialName || pNames.actualName) : '';
                              return (
                                <div className="space-y-0.5">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-bold text-xs text-white truncate" title={printingAltTitle ? `${printingAltTitle} (${p.set_name || p.set.toUpperCase()})` : (p.set_name || p.set.toUpperCase())}>
                                      {printingAltTitle || (p.set_name || p.set.toUpperCase())}
                                    </span>
                                    <span className="text-[10px] font-mono font-bold text-slate-400 uppercase shrink-0">
                                      #{p.collector_number}
                                    </span>
                                  </div>
                                  {printingAltTitle && (
                                    <div className="text-[10px] text-slate-400 truncate">
                                      {p.set_name || p.set.toUpperCase()}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                            <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400">
                              <span className="capitalize">{p.rarity}</span>
                              {pPriceUsd !== null && (
                                <span className="text-emerald-400 font-mono font-bold">${pPriceUsd.toFixed(2)}</span>
                              )}
                              {pPriceFoil !== null && (
                                <span className="text-fuchsia-400 font-mono flex items-center gap-0.5">
                                  <Sparkles className="w-2.5 h-2.5" /> ${pPriceFoil.toFixed(2)}
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex items-center justify-end">
                              {isCurrent ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400 bg-emerald-950/70 border border-emerald-500/40 px-2 py-0.5 rounded">
                                  <Check className="w-3 h-3" />
                                  <span>Current Art</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectPrinting(p);
                                  }}
                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-violet-300 hover:text-white bg-violet-900/60 hover:bg-violet-600 px-2.5 py-1 rounded-lg border border-violet-500/40 transition-colors cursor-pointer"
                                >
                                  <span>{searchContext === 'binder' ? 'Use This Edition' : 'Use This Art'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <>
                {/* Oracle Text */}
                <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800/80 text-sm leading-relaxed text-slate-300 whitespace-pre-line font-serif">
                  {activeFace?.oracle_text || displayCard.oracle_text || 'No rules text.'}
                  {activeFace?.power && activeFace?.toughness && (
                    <div className="mt-3 text-right font-sans font-bold text-slate-100 text-base">
                      {activeFace.power} / {activeFace.toughness}
                    </div>
                  )}
                  {activeFace?.loyalty && (
                    <div className="mt-3 text-right font-sans font-bold text-fuchsia-400 text-base">
                      Loyalty: {activeFace.loyalty}
                    </div>
                  )}
                </div>

                {/* Format Legalities */}
                <div>
                  <span className="text-xs uppercase tracking-wider font-semibold text-slate-400 block mb-2">
                    Format Legalities
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {majorFormats.map((fmt) => {
                      const status = displayCard.legalities?.[fmt];
                      const isLegal = status === 'legal';
                      const isRestricted = status === 'restricted';
                      const isBanned = status === 'banned';

                      let badgeColor = 'bg-slate-800 text-slate-500 border-slate-700';
                      if (isLegal) badgeColor = 'bg-emerald-950/60 text-emerald-300 border-emerald-800/50';
                      if (isRestricted) badgeColor = 'bg-fuchsia-950/60 text-fuchsia-300 border-fuchsia-800/50';
                      if (isBanned) badgeColor = 'bg-rose-950/60 text-rose-400 border-rose-800/50 line-through';

                      return (
                        <span
                          key={fmt}
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-md border capitalize ${badgeColor}`}
                        >
                          {fmt}: {status ? status.replace('_', ' ') : 'not legal'}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Action Sections */}
          <div className="mt-6 pt-5 border-t border-slate-800 space-y-4">
            {/* Add to Deck - Only shown when in deck context or not restricted to binder */}
            {searchContext !== 'binder' && (
              activeDeck ? (() => {
                const displayCardNameLower = typeof displayCard?.name === 'string' ? displayCard.name.toLowerCase() : '';
                const deckCopies = displayCard && displayCardNameLower
                  ? (Array.isArray(activeDeck.cards) ? activeDeck.cards : [])
                      .filter((c) => c && typeof c.name === 'string' && c.name.toLowerCase() === displayCardNameLower)
                      .reduce((sum, c) => sum + (c.quantity || 1), 0)
                  : 0;

                const isUnlimited = canHaveAnyNumberOfCopies(displayCard);
                const deckLimit = isUnlimited ? Infinity : (isCommanderFormat ? 1 : 4);
                const isAtDeckLimit = deckCopies >= deckLimit;

                return (
                  <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                        <Plus className="w-3.5 h-3.5 text-fuchsia-400" />
                        Add to Deck: <strong className="text-white truncate max-w-[140px] sm:max-w-none">{activeDeck.name}</strong>
                      </span>
                      {deckCopies > 0 && (
                        <span className="text-[11px] font-mono text-fuchsia-400 font-bold bg-fuchsia-950/80 px-2 py-0.5 rounded-md border border-fuchsia-800/60">
                          {deckCopies} in deck {isCommanderFormat && !isUnlimited ? '(Limit 1)' : ''}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Quantity Selector */}
                      <div className="flex items-center bg-slate-800 border border-slate-700 rounded-lg px-2 py-1">
                        <span className="text-xs text-slate-400 mr-1.5 font-medium">Qty:</span>
                        <input
                          type="number"
                          min={1}
                          max={isUnlimited ? 99 : (isCommanderFormat ? 1 : Math.max(1, 4 - deckCopies))}
                          value={deckQuantity}
                          onChange={(e) => setDeckQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                          className="w-8 bg-transparent text-xs text-white font-bold focus:outline-none text-center"
                        />
                      </div>

                      {/* Foil Toggle */}
                      {(() => {
                        const canFoil = cardCanBeFoil(displayCard);
                        const canNonfoil = cardCanBeNonfoil(displayCard);
                        const isEtched = Boolean(
                          displayCard?.finishes?.includes('etched') ||
                          displayCard?.frame_effects?.includes('etched') ||
                          displayCard?.promo_types?.includes('etched')
                        );
                        const foilLabel = isEtched && !displayCard?.foil && !displayCard?.finishes?.includes('foil') ? 'Etched' : 'Foil';

                        return (
                          <button
                            type="button"
                            disabled={!canFoil || (!canNonfoil && deckIsFoil)}
                            onClick={() => {
                              if (canFoil && canNonfoil) {
                                setDeckIsFoil(!deckIsFoil);
                              }
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${
                              !canFoil
                                ? 'bg-slate-900 border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                                : deckIsFoil
                                  ? 'bg-fuchsia-950 border-fuchsia-500/80 text-fuchsia-300' + (!canNonfoil ? ' cursor-default' : ' cursor-pointer')
                                  : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer'
                            }`}
                            title={
                              !canFoil
                                ? 'This version is not available in foil'
                                : !canNonfoil
                                  ? `This version is only available in ${foilLabel.toLowerCase()}`
                                  : 'Toggle Foil finish'
                            }
                          >
                            <Sparkles className={`w-3 h-3 ${deckIsFoil ? 'text-fuchsia-400' : 'text-slate-500'}`} />
                            <span>{foilLabel}</span>
                          </button>
                        );
                      })()}

                      {/* Add Buttons */}
                      <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                        <button
                          type="button"
                          onClick={() => handleDeckAdd('main')}
                          disabled={!commanderLegality.isLegal || isAtDeckLimit}
                          className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                            !commanderLegality.isLegal || isAtDeckLimit
                              ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700/60'
                              : 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white cursor-pointer shadow-md shadow-indigo-500/20 active:scale-95'
                          }`}
                          title={isAtDeckLimit ? `At limit (${deckCopies}/${deckLimit})` : 'Add to Mainboard'}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Main</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeckAdd('sideboard')}
                          disabled={!commanderLegality.isLegal || isAtDeckLimit}
                          className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                            !commanderLegality.isLegal || isAtDeckLimit
                              ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700/60'
                              : 'bg-slate-800 hover:bg-fuchsia-600 hover:text-white text-slate-200 border border-slate-700 cursor-pointer shadow-sm active:scale-95'
                          }`}
                          title={isAtDeckLimit ? `At limit (${deckCopies}/${deckLimit})` : 'Add to Sideboard'}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Side</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeckAdd('maybeboard')}
                          disabled={!commanderLegality.isLegal}
                          className={`flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                            !commanderLegality.isLegal
                              ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700/60'
                              : 'bg-slate-800 hover:bg-fuchsia-600 hover:text-white text-slate-200 border border-slate-700 cursor-pointer shadow-sm active:scale-95'
                          }`}
                          title="Add to Maybeboard"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Maybe</span>
                        </button>

                        {isCommanderFormat && (() => {
                          const currentCmdrs = commanderInfo?.commanderCards || [];
                          const canPartnerModal = canAssignCardAsPartner(displayCard, currentCmdrs).canAssign;
                          const swapModal = canSwapCardAsCommander(displayCard, currentCmdrs);
                          if (canPartnerModal) {
                            return (
                              <button
                                type="button"
                                onClick={() => handleDeckAdd('commander')}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all bg-gradient-to-r from-fuchsia-600 to-amber-600 hover:from-fuchsia-500 hover:to-amber-500 text-white border border-fuchsia-400/40 cursor-pointer shadow-sm active:scale-95"
                                title={`Assign ${displayCard.name} as Partner Commander`}
                              >
                                <Crown className="w-3.5 h-3.5 text-amber-300" />
                                <span>Assign as Partner</span>
                              </button>
                            );
                          }
                          if (swapModal.canSwap) {
                            return (
                              <button
                                type="button"
                                onClick={() => handleDeckAdd('commander')}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all bg-fuchsia-500/20 hover:bg-fuchsia-500 hover:text-slate-950 text-fuchsia-300 border border-fuchsia-500/40 cursor-pointer shadow-sm active:scale-95"
                                title="Assign as Commander"
                              >
                                <Crown className="w-3.5 h-3.5 text-fuchsia-400" />
                                <span>Assign as Commander</span>
                              </button>
                            );
                          }
                          return null;
                        })()}
                      </div>
                    </div>

                    {deckAddedToast && (
                      <div className="mt-2 text-xs text-emerald-400 flex items-center gap-1 font-semibold animate-fadeIn">
                        <Check className="w-3.5 h-3.5" />
                        <span>Added {deckQuantity}x to {deckAddedCategory === 'main' ? 'Mainboard' : deckAddedCategory === 'sideboard' ? 'Sideboard' : deckAddedCategory === 'maybeboard' ? 'Maybeboard' : 'Commander Slot'}!</span>
                      </div>
                    )}
                    {!commanderLegality.isLegal && (
                      <div className="mt-2.5 px-2.5 py-1.5 rounded-lg bg-red-950/40 border border-red-800/60 text-[11px] text-red-300 flex items-start gap-1.5">
                        <span className="font-bold">⚠️ Illegal for Commander:</span>
                        <span>{commanderLegality.reason}</span>
                      </div>
                    )}
                  </div>
                );
              })() : (
                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 text-xs text-slate-400 flex items-center justify-between">
                  <span>Create or open a deck to add this card directly to it.</span>
                </div>
              )
            )}

            {/* If inspecting an existing card from a collection binder */}
            {Boolean((displayCard as any)?.collectionCardId || (card as any)?.collectionCardId) && (() => {
              const activeCollectionId = ((displayCard as any)?.collectionCardId || (card as any)?.collectionCardId) as string;
              return (
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-300">
                        Finish in Binder:
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-bold border flex items-center gap-1 ${
                          inspectedFoil
                            ? 'bg-fuchsia-950/80 text-fuchsia-300 border-amber-600/70 shadow-xs'
                            : 'bg-slate-800 text-slate-300 border-slate-700'
                        }`}
                      >
                        {inspectedFoil ? <Sparkles className="w-3 h-3 text-amber-300" /> : <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />}
                        {inspectedFoil ? 'Foil' : 'Non-foil'}
                      </span>
                    </div>
                    {onToggleCardFoil && (
                      <button
                        type="button"
                        onClick={async () => {
                          await onToggleCardFoil(activeCollectionId);
                          setInspectedFoil(!inspectedFoil);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer border flex items-center gap-1.5 active:scale-95 ${
                          inspectedFoil
                            ? 'bg-slate-800 hover:bg-slate-750 text-slate-200 border-slate-700'
                            : 'bg-fuchsia-950 hover:bg-fuchsia-900 text-fuchsia-300 hover:text-white border-amber-600/60 shadow-sm'
                        }`}
                      >
                        {inspectedFoil ? (
                          <span>Change to Non-foil</span>
                        ) : (
                          <>
                            <Sparkles className="w-3 h-3 text-amber-300" />
                            <span>Change to Foil ✨</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {/* Delete option if scan or card was incorrect */}
                  {onDeleteCollectionCard && (
                    <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">
                        Scan was incorrect or unwanted?
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteCollectionCard(activeCollectionId);
                          onClose();
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-bold text-rose-300 hover:text-white bg-rose-950/80 hover:bg-rose-900 border border-rose-800/60 transition-colors cursor-pointer flex items-center gap-1"
                        title="Delete card from collection binder"
                      >
                        <Trash2 className="w-3 h-3 text-rose-400" />
                        <span>Delete from Binder</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Add to Collection Binder - Only shown when in binder context or not restricted to deck */}
            {searchContext !== 'deck' && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                      <Bookmark className="w-3.5 h-3.5 text-emerald-400" />
                      Add to Binder:
                    </span>
                    {binders && binders.filter(Boolean).length > 0 ? (
                      <select
                        value={currentEffectiveBinderId}
                        onChange={(e) => {
                          setLocalBinderId(e.target.value);
                          const found = binders.find((b) => b && b.id === e.target.value);
                          if (found && onSelectBinder) onSelectBinder(found);
                        }}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs text-emerald-300 font-bold focus:outline-none focus:border-emerald-500 cursor-pointer"
                      >
                        {binders.filter(Boolean).map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>

                  {/* Quantity In Binder Badge (this specific printing) */}
                  <div
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border transition-colors shadow-xs flex-wrap ${
                      binderCounts.total > 0
                        ? "bg-emerald-950/80 border-emerald-500/50 text-emerald-300"
                        : "bg-slate-900 border-slate-800 text-slate-400"
                    }`}
                    title={`Currently ${binderCounts.total} copies of this printing in this binder (${binderCounts.regular} non-foil, ${binderCounts.foil} foil)`}
                  >
                    <Bookmark className={`w-3 h-3 ${binderCounts.total > 0 ? "text-emerald-400" : "text-slate-500"}`} />
                    <span>In Binder: <strong className="font-mono text-emerald-200">{binderCounts.total}</strong></span>
                    <span className="text-[10px] font-mono font-semibold text-slate-300">
                      (<span className={binderCounts.regular > 0 ? "text-emerald-300" : "text-slate-500"}>{binderCounts.regular} Non-Foil</span>
                      {" · "}
                      <span className={binderCounts.foil > 0 ? "text-fuchsia-300" : "text-slate-500"}>{binderCounts.foil} Foil</span>)
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(() => {
                    const canFoil = cardCanBeFoil(displayCard);
                    const canNonfoil = cardCanBeNonfoil(displayCard);
                    const isEtched = Boolean(
                      displayCard?.finishes?.includes('etched') ||
                      displayCard?.frame_effects?.includes('etched') ||
                      displayCard?.promo_types?.includes('etched')
                    );
                    const foilLabel = isEtched && !displayCard?.foil && !displayCard?.finishes?.includes('foil') ? 'Etched' : 'Foil';

                    return (
                      <button
                        type="button"
                        disabled={!canFoil || (!canNonfoil && colIsFoil)}
                        onClick={() => {
                          if (canFoil && canNonfoil) {
                            setColIsFoil(!colIsFoil);
                          }
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${
                          !canFoil
                            ? 'bg-slate-900 border-slate-800 text-slate-500 opacity-60 cursor-not-allowed'
                            : colIsFoil
                              ? 'bg-fuchsia-950 border-fuchsia-500/80 text-fuchsia-300' + (!canNonfoil ? ' cursor-default' : ' cursor-pointer')
                              : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200 cursor-pointer'
                        }`}
                        title={
                          !canFoil
                            ? 'This version is not available in foil'
                            : !canNonfoil
                              ? `This version is only available in ${foilLabel.toLowerCase()}`
                              : 'Toggle Foil finish'
                        }
                      >
                        <Sparkles className={`w-3 h-3 ${colIsFoil ? 'text-fuchsia-400' : 'text-slate-500'}`} />
                        <span>{foilLabel}</span>
                      </button>
                    );
                  })()}

                  <div className="flex items-center bg-slate-800 border border-slate-700 rounded-lg px-2 py-1">
                    <span className="text-xs text-slate-400 mr-1">Qty:</span>
                    <input
                      type="number"
                      min={1}
                      value={colQuantity}
                      onChange={(e) => setColQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                      className="w-10 bg-transparent text-xs text-white font-bold focus:outline-none text-center"
                    />
                  </div>

                  <div className="flex items-center bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 flex-1 min-w-[110px]">
                    <span className="text-xs text-slate-400 mr-1">$ Paid:</span>
                    <input
                      type="number"
                      step="0.01"
                      placeholder={priceUsd ? (Number(priceUsd) || 0).toFixed(2) : '0.00'}
                      value={colPrice}
                      onChange={(e) => setColPrice(e.target.value)}
                      className="w-full bg-transparent text-xs text-white focus:outline-none"
                    />
                  </div>

                  <button
                    onClick={handleCollectionAdd}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
                  >
                    {colAddedToast ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{colAddedToast ? 'Saved!' : 'Add to Binder'}</span>
                  </button>
                </div>

                {colAddedMessage && (
                  <div className="mt-2.5 text-xs text-emerald-300 bg-emerald-950/80 border border-emerald-500/50 rounded-lg px-2.5 py-1.5 flex items-center gap-2 font-semibold animate-in fade-in duration-150 shadow-sm">
                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{colAddedMessage}</span>
                  </div>
                )}

                {(displayCard.collector_number || (displayCard as any).collectorNumber) && (
                  <div className="mt-2 pt-1.5 border-t border-slate-800/80 flex items-center justify-between text-[11px] font-mono text-slate-400">
                    <span className="text-slate-500 truncate mr-2">{(displayCard.set || '').toUpperCase()}{displayCard.set_name ? ` · ${displayCard.set_name}` : ''}</span>
                    <span className="font-bold text-slate-200 bg-slate-900 px-2 py-0.5 rounded border border-slate-800 shrink-0">
                      Card #{displayCard.collector_number || (displayCard as any).collectorNumber}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* External Links */}
            <div className="flex items-center justify-between text-xs text-slate-400 pt-2">
              <div className="flex items-center gap-3">
                {displayCard.scryfall_uri && (
                  <a
                    href={displayCard.scryfall_uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-fuchsia-400 transition-colors"
                  >
                    <span>Card Page</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {displayCard.purchase_uris?.tcgplayer && (
                  <a
                    href={displayCard.purchase_uris.tcgplayer}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-fuchsia-400 transition-colors"
                  >
                    <span>TCGPlayer</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {displayCard.purchase_uris?.cardmarket && (
                  <a
                    href={displayCard.purchase_uris.cardmarket}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-fuchsia-400 transition-colors"
                  >
                    <span>Cardmarket</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              <span className="text-[11px] text-slate-500">
                {displayCard.artist ? `Illus. ${displayCard.artist}` : ''}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
