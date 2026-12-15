import React, { useEffect, useState } from 'react';
import { Check, Loader2, CloudOff } from 'lucide-react';
import { DeckService } from '../services/deckService';

/**
 * Quiet inline sync status indicator for batched background binder saves.
 */
export const BinderSyncIndicator: React.FC<{ className?: string }> = ({ className = '' }) => {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  useEffect(() => {
    return DeckService.onBinderSaveStateChange(setState);
  }, []);

  if (state === 'idle') return null;

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-opacity duration-200 ${
        state === 'saving'
          ? 'text-slate-400'
          : state === 'saved'
            ? 'text-emerald-400'
            : 'text-amber-400'
      } ${className}`}
    >
      {state === 'saving' && (
        <>
          <Loader2 className="w-3 h-3 animate-spin" />
          <span>Saving…</span>
        </>
      )}
      {state === 'saved' && (
        <>
          <Check className="w-3 h-3" />
          <span>Saved</span>
        </>
      )}
      {state === 'error' && (
        <>
          <CloudOff className="w-3 h-3" />
          <span>Saved locally</span>
        </>
      )}
    </span>
  );
};
