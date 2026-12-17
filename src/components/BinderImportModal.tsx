import React, { useState } from 'react';
import { Upload, FileText, Check, AlertCircle, Loader2, X, Bookmark, Sparkles } from 'lucide-react';
import { Binder } from '../types/mtg';
import { DeckService } from '../services/deckService';
import { parseCollectionCsv, convertParsedCardsToCollectionCards } from '../utils/csvCollectionParser';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { fetchBatchCardsCollection, getCardFromLocalCache, cardByIdCache } from '../services/api';
import { getCardEffectiveColors, isCardGamechanger, getCardGamechangerCategory, isInvalidCardType, getCardFrontTypeLine } from '../utils/deckUtils';
import { isConspiracyCardName, getKnownCardType, getCanonicalCardName, stripCardQuotes, normalizeCardQuotes } from '../utils/cardNameUtils';

interface BinderImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingBinders: Binder[];
  onImportComplete: (binder: Binder) => void;
}

export const BinderImportModal: React.FC<BinderImportModalProps> = ({
  isOpen,
  onClose,
  existingBinders,
  onImportComplete,
}) => {
  useBodyScrollLock(isOpen);
  const [csvText, setCsvText] = useState('');
  const [binderMode, setBinderMode] = useState<'new' | 'existing'>('new');
  const [newBinderName, setNewBinderName] = useState('Imported Collection Binder');
  const [selectedBinderId, setSelectedBinderId] = useState<string>(
    (Array.isArray(existingBinders) ? existingBinders[0]?.id : '') || ''
  );
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [previewCount, setPreviewCount] = useState<{ regular: number; foil: number; totalRows: number } | null>(null);

  if (!isOpen) return null;

  const handleTextChange = (text: string) => {
    setCsvText(text);
    if (!text.trim()) {
      setPreviewCount(null);
      return;
    }
    try {
      const parsed = parseCollectionCsv(text);
      let regular = 0;
      let foil = 0;
      parsed.forEach((p) => {
        regular += p.quantityRegular;
        foil += p.quantityFoil;
      });
      setPreviewCount({ regular, foil, totalRows: parsed.length });
    } catch {
      setPreviewCount(null);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        handleTextChange(content);
        if (binderMode === 'new' && file.name) {
          const suggested = file.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
          if (suggested) {
            setNewBinderName(suggested.charAt(0).toUpperCase() + suggested.slice(1));
          }
        }
      }
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (!csvText.trim()) return;

    setIsProcessing(true);
    setStatusMessage('Parsing CSV and calculating card quantities...');

    try {
      const parsed = parseCollectionCsv(csvText);
      if (parsed.length === 0) {
        throw new Error('No valid cards found in the CSV. Please ensure the CSV contains card names and quantities.');
      }

      let targetBinderId = selectedBinderId;
      let targetBinder: Binder | undefined;

      if (binderMode === 'new' || !targetBinderId) {
        setStatusMessage('Creating binder...');
        targetBinder = await DeckService.createBinder(
          newBinderName.trim() || 'Imported Binder',
          `Imported from CSV collection (${parsed.length} entries)`
        );
        targetBinderId = targetBinder.id;
      } else {
        targetBinder = existingBinders.find((b) => b.id === targetBinderId);
      }

      if (!targetBinder) {
        targetBinder = await DeckService.createBinder('Imported Binder');
        targetBinderId = targetBinder.id;
      }

      setStatusMessage(`Adding ${parsed.length} card entries to binder...`);
      const newCollectionCards = convertParsedCardsToCollectionCards(parsed, targetBinderId);

      setStatusMessage(`Resolving printings & metadata (${newCollectionCards.length} cards)...`);
      const cardsToFetch = newCollectionCards.map((c) => ({
        name: c.name,
        set: c.set,
        id: c.scryfallId,
        scryfallId: c.scryfallId,
        collectorNumber: c.collectorNumber,
      }));
      const scryfallMap = await fetchBatchCardsCollection(cardsToFetch, (done, total) => {
        setStatusMessage(`Resolving printings & metadata (${done}/${total} cards)...`);
      });

      const enrichedCollectionCards = newCollectionCards.map((c) => {
        const scryfallId = (c.scryfallId || '').toLowerCase().trim();
        const exact = (c.name || '').toLowerCase().trim();
        const front = exact.split(' // ')[0].trim();
        const setCode = (c.set || '').toLowerCase().trim();
        const collNum = String(c.collectorNumber || '').trim();

        const canonical = getCanonicalCardName(c.name || '');
        const canonicalFront = canonical.split(/\s*\/\/\s*/)[0].trim();
        // STRICT: If scryfallId is present, match ONLY by that ID!
        // If setCode is present, match ONLY by set/collector_number!
        // Only if neither is provided, fall back to generic card name matching.
        const matched = (scryfallId ? (scryfallMap.get(scryfallId) || cardByIdCache.get(scryfallId)) : null)
          || (setCode && collNum ? scryfallMap.get(`${setCode}|${collNum}`) : null)
          || (setCode && exact ? scryfallMap.get(`${exact}|${setCode}`) : null)
          || (!scryfallId && !setCode ? (
              scryfallMap.get(exact)
              || scryfallMap.get(front)
              || scryfallMap.get(canonical.toLowerCase())
              || scryfallMap.get(canonicalFront.toLowerCase())
              || getCardFromLocalCache(c.name)
              || getCardFromLocalCache(canonical)
             ) : null);

        if (matched) {
          const rawType = matched.type_line || matched.card_faces?.[0]?.type_line || c.type_line || '';
          const isConspiracy = isConspiracyCardName(c.name);
          const knownType = getKnownCardType(c.name);
          const isTypeValid = rawType && !isInvalidCardType(rawType);
          const typeLine = isConspiracy ? 'Conspiracy' : (isTypeValid ? rawType : (knownType || getCardFrontTypeLine({ name: c.name }) || rawType));
          const manaCost = matched.mana_cost || matched.card_faces?.[0]?.mana_cost || c.mana_cost || '';
          const colors = getCardEffectiveColors(matched);
          const colorIdentity = (Array.isArray(matched.color_identity) && matched.color_identity.length > 0)
            ? matched.color_identity
            : (c.color_identity || []);
          const isGc = isCardGamechanger(matched);

          const normalPrice = matched.prices?.usd ? parseFloat(matched.prices.usd) : 0;
          const foilPrice = matched.prices?.usd_foil ? parseFloat(matched.prices.usd_foil) : normalPrice;
          const price = c.isFoil ? (foilPrice || normalPrice) : (normalPrice || foilPrice);

          // STRICT: NEVER overwrite any edition/version attributes imported or specified on the card!
          const isExactPrintingMatch = Boolean(
            (scryfallId && matched.id && matched.id.toLowerCase() === scryfallId) ||
            (setCode && collNum && matched.set && matched.collector_number &&
             matched.set.toLowerCase() === setCode && String(matched.collector_number).toLowerCase() === collNum)
          );

          // If exact printing match was found (via Scryfall ID or set+number), authoritative edition metadata takes precedence!
          const set = isExactPrintingMatch ? (matched.set || c.set || '').toLowerCase() : (c.set || (matched.set || '').toLowerCase());
          const setName = isExactPrintingMatch ? (matched.set_name || c.setName || matched.set || '') : (c.setName || matched.set_name || matched.set || '');
          const collectorNumber = isExactPrintingMatch ? (matched.collector_number || c.collectorNumber || '') : (c.collectorNumber || matched.collector_number || '');
          const finalScryfallId = isExactPrintingMatch ? (matched.id || c.scryfallId || '') : (c.scryfallId || matched.id || '');

          let imageUrl = c.imageUrl;
          if (isExactPrintingMatch && (matched.image_uris?.normal || matched.image_uris?.large || matched.card_faces?.[0]?.image_uris?.normal)) {
            imageUrl = matched.image_uris?.normal || matched.image_uris?.large || matched.card_faces?.[0]?.image_uris?.normal;
          } else if (!imageUrl && finalScryfallId) {
            imageUrl = `https://api.scryfall.com/cards/${finalScryfallId}?format=image&version=normal`;
          } else if (!imageUrl && (matched.image_uris?.normal || matched.card_faces?.[0]?.image_uris?.normal)) {
            imageUrl = matched.image_uris?.normal || matched.card_faces?.[0]?.image_uris?.normal;
          }

          const resolvedFlavorName = c.flavor_name || matched.flavor_name;
          const resolvedPrintedName = c.printed_name || matched.printed_name;
          const resolvedName =
            matched.flavor_name &&
            c.name &&
            matched.flavor_name.toLowerCase() === c.name.trim().toLowerCase() &&
            matched.name
              ? matched.name
              : c.name;

          return {
            ...c,
            name: resolvedName,
            printed_name: resolvedPrintedName,
            printedName: resolvedPrintedName,
            flavor_name: resolvedFlavorName,
            flavorName: resolvedFlavorName,
            // Edition: 100% preserved
            set: set ? set.toLowerCase() : '',
            setName: setName || c.setName || set,
            set_name: setName || c.setName || set,
            collectorNumber,
            collector_number: collectorNumber,
            scryfallId: finalScryfallId,
            imageUrl: imageUrl || c.imageUrl,
            // Universal rules & gameplay metadata
            type_line: typeLine,
            typeLine,
            mana_cost: manaCost,
            manaCost,
            oracle_text: matched.oracle_text || matched.card_faces?.[0]?.oracle_text || c.oracle_text,
            oracleText: matched.oracle_text || matched.card_faces?.[0]?.oracle_text || c.oracle_text,
            cmc: matched.cmc ?? c.cmc ?? 0,
            colors: colors.length > 0 ? colors : (c.colors || []),
            color_identity: colorIdentity,
            colorIdentity: colorIdentity,
            finishes: matched.finishes || c.finishes,
            frame_effects: matched.frame_effects || c.frame_effects,
            promo_types: matched.promo_types || c.promo_types,
            foil: matched.foil !== undefined ? matched.foil : c.foil,
            nonfoil: matched.nonfoil !== undefined ? matched.nonfoil : c.nonfoil,
            rarity: (matched.rarity as any) || c.rarity || 'common',
            isGamechanger: isGc,
            game_changer: isGc,
            is_game_changer: isGc,
            game_changer_category: getCardGamechangerCategory(matched) ?? getCardGamechangerCategory(c),
            gameChangerCategory: getCardGamechangerCategory(matched) ?? getCardGamechangerCategory(c),
            currentPriceUsd: price > 0 ? price : (c.currentPriceUsd || 0),
            medianPriceUsd: price > 0 ? price : (c.medianPriceUsd || 0),
          };
        }
        const isConspiracy = isConspiracyCardName(c.name);
        const knownType = getKnownCardType(c.name);
        const curType = c.type_line || c.typeLine || '';
        const isTypeValid = curType && !isInvalidCardType(curType);
        if (isConspiracy) {
          return { ...c, type_line: 'Conspiracy', typeLine: 'Conspiracy' };
        } else if (!isTypeValid && (knownType || getCardFrontTypeLine({ name: c.name }))) {
          const resolvedType = knownType || getCardFrontTypeLine({ name: c.name });
          return { ...c, type_line: resolvedType, typeLine: resolvedType };
        }
        return c;
      });

      const existingCards = targetBinder.cards || [];
      const updatedBinder: Binder = {
        ...targetBinder,
        cards: [...existingCards, ...enrichedCollectionCards],
        updatedAt: Date.now(),
      };

      setStatusMessage('Saving binder...');
      await DeckService.saveBinder(updatedBinder);

      onImportComplete(updatedBinder);
      onClose();
    } catch (err: any) {
      console.error('[BinderImportModal] Import error:', err);
      setStatusMessage(`Error: ${err?.message || 'Failed to import collection'}`);
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl max-w-2xl w-full p-6 space-y-5 text-slate-100 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-950/80 border border-emerald-500/30 rounded-xl text-emerald-400">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <span>Import Collection into Binder</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] uppercase font-bold tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  CSV Support
                </span>
              </h3>
              <p className="text-xs text-slate-400">
                Upload or paste your CSV collection with card names, quantities, and Scryfall Card IDs.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isProcessing}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Target Binder Selector */}
        <div className="space-y-3 p-4 rounded-2xl bg-slate-950/60 border border-slate-800">
          <div className="flex items-center gap-4 text-xs font-bold">
            <label className="flex items-center gap-2 cursor-pointer text-slate-200">
              <input
                type="radio"
                name="binderMode"
                checked={binderMode === 'new'}
                onChange={() => setBinderMode('new')}
                className="text-emerald-500 focus:ring-emerald-500"
              />
              <span>Create New Binder</span>
            </label>
            {Array.isArray(existingBinders) && existingBinders.length > 0 && (
              <label className="flex items-center gap-2 cursor-pointer text-slate-200">
                <input
                  type="radio"
                  name="binderMode"
                  checked={binderMode === 'existing'}
                  onChange={() => setBinderMode('existing')}
                  className="text-emerald-500 focus:ring-emerald-500"
                />
                <span>Add to Existing Binder</span>
              </label>
            )}
          </div>

          {binderMode === 'new' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">
                New Binder Name
              </label>
              <input
                type="text"
                value={newBinderName}
                onChange={(e) => setNewBinderName(e.target.value)}
                placeholder="e.g. My Vintage Collection, Foil Binder"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-sm text-slate-200 focus:outline-none focus:border-emerald-500"
              />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">
                Select Existing Binder
              </label>
              <select
                value={selectedBinderId}
                onChange={(e) => setSelectedBinderId(e.target.value)}
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-sm text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                {(Array.isArray(existingBinders) ? existingBinders : []).filter(Boolean).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.cards?.length || 0} cards)
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* File Upload or Textarea */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-emerald-400" />
              <span>CSV File / Content</span>
            </label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await fetch('/sample-collection.csv');
                    if (res.ok) {
                      const txt = await res.text();
                      handleTextChange(txt);
                      setNewBinderName('Vintage Collection & Staples');
                    }
                  } catch (err) {
                    console.error('Failed to load sample CSV:', err);
                  }
                }}
                className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 font-semibold cursor-pointer"
                title="Load sample collection containing Timetwister, Taiga, and foils"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Load Sample CSV</span>
              </button>
              <label className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:text-emerald-300 font-bold cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload .csv File</span>
                <input
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <textarea
            value={csvText}
            onChange={(e) => handleTextChange(e.target.value)}
            rows={7}
            placeholder={`\"Oracle Name\",\"Collector Number\",\"Set Scryfall SetID\",\"Set Code\",\"Set Name\",\"Haves: Paper\",\"Haves: Foil\",\"ID: Scryfall\"\\n\"Red Elemental Blast\",170,\"5307bd88-637c-4a5c-9801-a0d887715302\",\"leb\",\"Limited Edition Beta\",1,0,\"4fafd3f9-f7de-4d6e-8824-6b60866fc50f\"\\n\"Birds of Paradise\",187,\"5307bd88-637c-4a5c-9801-a0d887715302\",\"leb\",\"Limited Edition Beta\",1,0,\"852d7a68-8682-4073-a44b-f10f5613879c\"`}
            className="w-full p-3 font-mono text-xs bg-slate-950 border border-slate-800 rounded-xl text-slate-300 focus:outline-none focus:border-emerald-500 placeholder-slate-600"
          />

          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>
              Supports columns: <strong>Oracle Name</strong>, <strong>Collector Number</strong>, <strong>Set Code</strong>, <strong>Set Name</strong>, <strong>Haves: Paper</strong>, <strong>Haves: Foil</strong>, and <strong>ID: Scryfall</strong>.
            </span>
            <span className="text-emerald-400 font-medium">
              Exact printings & metadata resolved via Scryfall
            </span>
          </div>
        </div>

        {/* Preview Summary */}
        {previewCount && (
          <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2 text-emerald-300 font-semibold">
              <Check className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Found <strong>{previewCount.totalRows}</strong> unique cards: <strong>{previewCount.regular}</strong> Regular, <strong>{previewCount.foil}</strong> Foil (including Etched).
              </span>
            </div>
            <span className="font-mono font-bold text-emerald-400 text-sm">
              Total {previewCount.regular + previewCount.foil} cards
            </span>
          </div>
        )}

        {statusMessage && (
          <div className="text-xs text-amber-300 flex items-center gap-2 bg-amber-950/40 p-2.5 rounded-xl border border-amber-500/30">
            {isProcessing && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
            <span>{statusMessage}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={isProcessing || !csvText.trim() || (previewCount?.totalRows || 0) === 0}
            className="px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white flex items-center gap-2 transition-all shadow-lg shadow-emerald-900/30 cursor-pointer"
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Importing & Resolving...</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>Import Cards</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
