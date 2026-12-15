import React from 'react';
import { RefreshCw } from 'lucide-react';

interface CardFlipOverlayButtonProps {
  isFlipped: boolean;
  onToggle: () => void;
  cardName?: string;
  positionClassName?: string;
  size?: 'sm' | 'md';
}

/**
 * Tactile flip button overlay for double-faced Magic cards.
 * Positioned along the right edge by default so it never collides with
 * top/bottom corner badges (quantity, synergy, price, or collector number).
 */
export const CardFlipOverlayButton: React.FC<CardFlipOverlayButtonProps> = ({
  isFlipped,
  onToggle,
  cardName,
  positionClassName = 'right-1.5 top-1/2 -translate-y-1/2',
  size = 'md',
}) => {
  const label = isFlipped
    ? `Flip ${cardName || 'card'} to front face`
    : `Flip ${cardName || 'card'} to back face`;

  const sizeClass = size === 'sm' ? 'w-6 h-6' : 'w-8 h-8';
  const iconSizeClass = size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      onMouseDown={(e) => {
        // Prevent card dual-click peek or drag handlers from intercepting the flip click
        e.stopPropagation();
      }}
      title={label}
      aria-label={label}
      aria-pressed={isFlipped}
      className={`pointer-events-auto absolute ${positionClassName} z-20 ${sizeClass} rounded-full flex items-center justify-center border shadow-lg backdrop-blur-xs cursor-pointer transition-transform transition-colors duration-200 active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-400 ${
        isFlipped
          ? 'bg-fuchsia-600/90 hover:bg-fuchsia-500 text-white border-fuchsia-300/70'
          : 'bg-slate-950/85 hover:bg-slate-800 text-slate-100 border-slate-600/80 hover:border-fuchsia-400/80'
      }`}
    >
      <RefreshCw
        className={`${iconSizeClass} transition-transform duration-200 ${
          isFlipped ? 'rotate-180' : 'rotate-0'
        }`}
      />
    </button>
  );
};
