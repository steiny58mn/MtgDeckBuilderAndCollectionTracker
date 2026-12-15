import React, { useEffect, useState } from 'react';
import { SetIconService } from '../services/setIconService';

interface SetIconProps {
  setCode?: string | null;
  setName?: string | null;
  rarity?: string | null;
  className?: string;
  title?: string;
}

/**
 * Renders the official Magic: The Gathering set expansion symbol SVG from Scryfall,
 * tinted cleanly for dark surfaces with subtle MTG rarity color cues.
 */
export const SetIcon: React.FC<SetIconProps> = ({
  setCode,
  setName,
  rarity,
  className = 'w-4 h-4',
  title,
}) => {
  const [, setCatalogVersion] = useState(0);
  const [fallbackUsed, setFallbackUsed] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFallbackUsed(false);
    setFailed(false);
  }, [setCode, setName]);

  useEffect(() => {
    if (SetIconService.isCatalogLoaded()) {
      void SetIconService.ensureLoaded();
      return;
    }
    let mounted = true;
    const unsub = SetIconService.subscribe(() => {
      if (mounted) {
        setFailed(false);
        setFallbackUsed(false);
        setCatalogVersion((v) => v + 1);
      }
    });
    void SetIconService.ensureLoaded();
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const primaryUrl = SetIconService.getSetIconUrl(setCode, setName);
  const fallbackUrl = SetIconService.getFallbackSetIconUrl(setCode);
  const resolvedUrl = fallbackUsed ? fallbackUrl : primaryUrl;

  if (!resolvedUrl || failed) {
    return null;
  }

  const normalizedRarity = (rarity || '').trim().toLowerCase();
  // Scryfall set SVGs are solid black silhouettes; invert & tint by MTG rarity for dark backgrounds
  let rarityFilterClass = 'brightness-0 invert opacity-80';
  if (normalizedRarity === 'mythic') {
    rarityFilterClass = 'brightness-0 invert sepia saturate-[6.5] hue-rotate-[338deg] brightness-95';
  } else if (normalizedRarity === 'rare') {
    rarityFilterClass = 'brightness-0 invert sepia saturate-[3.8] hue-rotate-[8deg] brightness-95';
  } else if (normalizedRarity === 'uncommon') {
    rarityFilterClass = 'brightness-0 invert opacity-95 drop-shadow-[0_0_2px_rgba(186,230,253,0.45)]';
  } else if (normalizedRarity === 'special' || normalizedRarity === 'bonus') {
    rarityFilterClass = 'brightness-0 invert sepia saturate-[4] hue-rotate-[240deg] brightness-95';
  }

  const tooltip =
    title ||
    [setName || SetIconService.getSetName(setCode), setCode ? `(${setCode.toUpperCase()})` : '']
      .filter(Boolean)
      .join(' ');

  return (
    <img
      src={resolvedUrl}
      alt={setCode ? `${setCode.toUpperCase()} set icon` : 'Set icon'}
      title={tooltip || undefined}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (!fallbackUsed && fallbackUrl && fallbackUrl !== primaryUrl) {
          setFallbackUsed(true);
        } else {
          setFailed(true);
        }
      }}
      className={`inline-block object-contain shrink-0 select-none ${rarityFilterClass} ${className}`}
    />
  );
};
