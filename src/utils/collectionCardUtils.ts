import { CollectionCard, ScryfallCard } from '../types/mtg';
import {
  getKnownMedianPrice,
  toHighResImageUrl,
  getCardFromLocalCache,
  getCardBackImageUrl,
  cardByIdCache,
  localCardCache,
} from '../services/api';
import { getCardEffectiveColors } from './deckUtils';

export function getCardMarketPrice(card: CollectionCard): { price: number; isMedian: boolean } {
  if (card.currentPriceUsd && card.currentPriceUsd > 0) {
    return {
      price: card.currentPriceUsd,
      isMedian: Boolean(card.isPriceEstimated || card.medianPriceUsd),
    };
  }
  if (card.medianPriceUsd && card.medianPriceUsd > 0) {
    return { price: card.medianPriceUsd, isMedian: true };
  }
  const known = getKnownMedianPrice(card.name);
  if (known && known > 0) {
    return { price: known, isMedian: true };
  }
  return { price: 0, isMedian: false };
}

export function getCardDisplayImageUrl(card: CollectionCard): string {
  return toHighResImageUrl(card.imageUrl, card.scryfallId);
}

export function getCardLargeImageUrl(card: CollectionCard): string {
  return toHighResImageUrl(card.imageUrl, card.scryfallId);
}

export function cardToScryfallCard(card: CollectionCard): ScryfallCard {
  const effectiveColors = getCardEffectiveColors(card as any);
  const cardId = card.scryfallId || card.id;
  const cached =
    (cardId ? cardByIdCache.get(cardId.toLowerCase()) || localCardCache.get(cardId.toLowerCase()) : null) ||
    getCardFromLocalCache(card.name);

  const finishes = card.finishes || cached?.finishes;
  const foil = card.foil !== undefined ? card.foil : cached?.foil;
  const nonfoil = card.nonfoil !== undefined ? card.nonfoil : cached?.nonfoil;
  const frame_effects = card.frame_effects || cached?.frame_effects;
  const promo_types = card.promo_types || cached?.promo_types;

  const rawImg = card.imageUrl || getCardDisplayImageUrl(card);
  const largeImg = getCardLargeImageUrl(card) || rawImg;
  const backImageUrl = card.backImageUrl || getCardBackImageUrl(card as any);

  return {
    id: card.scryfallId,
    name: card.name,
    printed_name: card.printed_name || card.printedName,
    flavor_name: card.flavor_name || card.flavorName,
    set: card.set,
    collector_number: card.collectorNumber || (card as any).collector_number,
    collectorNumber: card.collectorNumber || (card as any).collector_number,
    cmc: card.cmc ?? cached?.cmc,
    mana_cost: card.mana_cost || (card as any).manaCost || cached?.mana_cost,
    type_line: card.type_line || (card as any).typeLine || cached?.type_line,
    oracle_text: card.oracle_text || (card as any).oracleText || cached?.oracle_text,
    rarity: card.rarity,
    colors: effectiveColors,
    color_identity:
      Array.isArray(card.color_identity) && card.color_identity.length > 0
        ? card.color_identity
        : effectiveColors,
    legalities: cached?.legalities || {},
    prices: cached?.prices || { usd: card.currentPriceUsd?.toString() },
    layout: (card as any).layout || cached?.layout,
    card_faces: cached?.card_faces,
    image_uris: {
      small: rawImg,
      normal: rawImg,
      large: largeImg,
      art_crop: rawImg,
    },
    imageUrl: rawImg,
    backImageUrl,
    scryfallId: card.scryfallId,
    set_name: card.setName || (card as any).set_name,
    setName: card.setName || (card as any).set_name,
    isFoil: card.isFoil,
    foil,
    nonfoil,
    finishes,
    frame_effects,
    promo_types,
    collectionCardId: card.id,
    quantity: card.quantity,
    binderId: card.binderId,
  } as any;
}
