/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { 
  Deck, 
  CollectionCard, 
  ScryfallCard, 
  DeckCategory, 
  CardCondition, 
  DeckCard,
  Binder,
  MTGFormat
} from './types/mtg';
import { DeckService, SyncStatus } from './services/deckService';
import { AuthService, UserDto } from './services/authService';
import { Navbar } from './components/Navbar';
import { DeckList } from './components/DeckList';
import { BinderList } from './components/BinderList';
import type { AuthMode } from './components/AuthModal';
import { getCardImageUrl, getCardBackImageUrl, cardByIdCache } from './services/api';
import { GamechangerService } from './services/gamechangerService';
import { scrollToTop } from './utils/scrollUtils';
import { canHaveAnyNumberOfCopies, getDeckCommander, isCardGamechanger, getCardGamechangerCategory, isCardLegalInCommander, sortWUBRG, cardCanBeFoil, cardCanBeNonfoil, canAssignCardAsPartner, canSwapCardAsCommander, getResolvedCardColorIdentity } from './utils/deckUtils';
import { getTcgplayerMarketPrice } from './utils/priceUtils';
import { isSameCardVersionAndFinish, isSameCardPrinting, combineCollectionCards } from './utils/cardUtils';
import { getCardNames } from './utils/cardNameUtils';

function isChunkLoadError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('loading chunk') ||
    msg.includes('mime type')
  );
}

function reloadOnceForStaleChunk(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const key = 'mtg_chunk_reload_at';
    const lastReload = Number(sessionStorage.getItem(key) || '0');
    if (Date.now() - lastReload > 15000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  retries = 2,
  delayMs = 400
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await factory();
      } catch (err) {
        lastError = err;
        // Missing/replaced chunk from a newer deploy will never succeed on the old URL; reload immediately
        if (isChunkLoadError(err) && reloadOnceForStaleChunk()) {
          return new Promise<never>(() => {});
        }
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
        }
      }
    }
    throw lastError;
  });
}

const DeckBuilder = lazyWithRetry(() => import('./components/DeckBuilder').then((m) => ({ default: m.DeckBuilder })));
const CollectionManager = lazyWithRetry(() => import('./components/CollectionManager').then((m) => ({ default: m.CollectionManager })));
const CardSearchView = lazyWithRetry(() => import('./components/CardSearchView').then((m) => ({ default: m.CardSearchView })));
const CardDetailModal = lazyWithRetry(() => import('./components/CardDetailModal').then((m) => ({ default: m.CardDetailModal })));
const CardScannerModal = lazyWithRetry(() => import('./components/CardScannerModal').then((m) => ({ default: m.CardScannerModal })));
const AuthModal = lazyWithRetry(() => import('./components/AuthModal').then((m) => ({ default: m.AuthModal })));
const LoginPage = lazyWithRetry(() => import('./components/LoginPage').then((m) => ({ default: m.LoginPage })));

const ViewLoadingFallback: React.FC<{ label?: string }> = ({ label = 'Loading view…' }) => (
  <div className="flex flex-col items-center justify-center py-24 text-slate-400">
    <div className="w-8 h-8 rounded-full border-2 border-slate-700 border-t-fuchsia-400 animate-spin mb-3" />
    <span className="text-xs font-medium tracking-wide">{label}</span>
  </div>
);

export default function App() {
  const initialParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialDeckId = initialParams?.get('deck');
  const initialBinderId = initialParams?.get('binder');
  const initialTabParam = initialParams?.get('tab') as 'decks' | 'collection' | 'search' | 'login' | null;

  const [activeTab, setActiveTab] = useState<'decks' | 'collection' | 'search' | 'login'>(() => {
    if (initialBinderId) return 'collection';
    if (initialDeckId) return 'decks';
    if (initialTabParam && ['decks', 'collection', 'search', 'login'].includes(initialTabParam)) {
      return initialTabParam;
    }
    return 'decks';
  });
  const [hasVisitedSearch, setHasVisitedSearch] = useState<boolean>(() => activeTab === 'search');
  useEffect(() => {
    if (activeTab === 'search' && !hasVisitedSearch) {
      setHasVisitedSearch(true);
    }
  }, [activeTab, hasVisitedSearch]);
  const [searchContext, setSearchContext] = useState<'deck' | 'binder'>('deck');
  const [searchTargetCategory, setSearchTargetCategory] = useState<DeckCategory>('main');
  const [searchPartnerMode, setSearchPartnerMode] = useState<boolean>(false);
  const [decks, setDecks] = useState<Deck[]>(() => DeckService.getLocalDecks());
  const [collectionCards, setCollectionCards] = useState<CollectionCard[]>(() => DeckService.getLocalCollection());
  const [binders, setBinders] = useState<Binder[]>(() => DeckService.getLocalBinders());
  const [activeBinder, setActiveBinder] = useState<Binder | null>(() => {
    if (initialBinderId) {
      return DeckService.getLocalBinders().find((b) => b.id === initialBinderId) || null;
    }
    return null;
  });
  const [activeDeck, setActiveDeck] = useState<Deck | null>(() => {
    if (initialDeckId) {
      return DeckService.getLocalDecks().find((d) => d.id === initialDeckId) || null;
    }
    return null;
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('syncing');
  const [isLoadingBinders, setIsLoadingBinders] = useState<boolean>(() => DeckService.isBindersLoading());

  // Authentication State
  const [user, setUser] = useState<UserDto | null>(() => AuthService.getCurrentUser());
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthMode>('login');
  const [authModalReason, setAuthModalReason] = useState<string | undefined>(undefined);
  const [pendingAction, setPendingAction] = useState<(() => Promise<void>) | null>(null);

  // Browser navigation & history tracking refs
  const prevActiveDeckIdRef = useRef<string | null>(null);
  const prevActiveBinderIdRef = useRef<string | null>(null);
  const isPopStateNavigationRef = useRef<boolean>(false);
  
  // Modals & Notifications
  const [inspectedCard, setInspectedCard] = useState<ScryfallCard | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [globalToast, setGlobalToast] = useState<{
    message: string;
    type: 'success' | 'info';
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);

  const showToast = (
    message: string,
    type: 'success' | 'info' = 'success',
    actionLabel?: string,
    onAction?: () => void
  ) => {
    // User request: "Remove the success popup from the bottom of the screen"
    if (type === 'success' && !actionLabel) {
      return;
    }
    setGlobalToast({ message, type, actionLabel, onAction });
    setTimeout(() => {
      setGlobalToast((curr) => (curr?.message === message ? null : curr));
    }, 4500);
  };

  // Wire auth changes and validate session in background
  useEffect(() => {
    const unsubAuth = AuthService.onAuthStateChanged((u) => {
      setUser(u);
    });
    AuthService.validateSession();
    return unsubAuth;
  }, []);

  // Subscribe to reactive database & local library state
  useEffect(() => {
    // Check initial URL parameters for deep-linking in new tabs
    const params = new URLSearchParams(window.location.search);
    const initialDeckId = params.get('deck');
    const initialBinderId = params.get('binder');
    const initialTab = params.get('tab') as 'decks' | 'collection' | 'search' | 'login' | null;

    if (initialTab && ['decks', 'collection', 'search', 'login'].includes(initialTab)) {
      setActiveTab(initialTab);
    }

    let initialDeckHandled = !initialDeckId;
    const unsubDecks = DeckService.subscribeDecks((updatedDecks) => {
      console.log(`[App] 📥 Received updated decks (${updatedDecks.length} deck(s)):`, updatedDecks.map(d => ({
        id: d.id,
        name: d.name,
        format: d.format,
        cardCount: d.cards?.length || 0,
      })));
      setDecks(updatedDecks);
      setActiveDeck(prev => {
        if (prev) {
          return updatedDecks.find(d => d.id === prev.id) || null;
        }
        if (!initialDeckHandled && initialDeckId) {
          initialDeckHandled = true;
          const match = updatedDecks.find(d => d.id === initialDeckId);
          if (match) {
            setActiveTab('decks');
            return match;
          }
        }
        return null;
      });
    });

    const unsubCol = DeckService.subscribeCollection((updatedCol) => {
      console.log(`[App] 📥 Received updated collection (${updatedCol.length} card(s))`);
      setCollectionCards(updatedCol);
    });

    let initialBinderHandled = !initialBinderId;
    const unsubBinders = DeckService.subscribeBinders((updatedBinders) => {
      console.log(`[App] 📥 Received updated binders (${updatedBinders.length} binder(s)):`, updatedBinders.map(b => ({
        id: b.id,
        name: b.name,
        cardCount: b.cards?.length || 0,
      })));
      setBinders(updatedBinders);
      setActiveBinder(prev => {
        if (prev) {
          return updatedBinders.find(b => b.id === prev.id) || null;
        }
        if (!initialBinderHandled && initialBinderId) {
          const match = updatedBinders.find(b => b.id === initialBinderId);
          if (match) {
            initialBinderHandled = true;
            setActiveTab('collection');
            return match;
          }
          if (!DeckService.isBindersLoading()) {
            initialBinderHandled = true;
          }
        }
        return null;
      });
    });

    const unsubBindersLoading = DeckService.onBindersLoadingChange((loading) => {
      setIsLoadingBinders(loading);
    });

    const unsubSync = DeckService.onSyncStatusChange((status) => {
      console.log(`[App] 🔄 Sync status changed to: "${status}"`);
      setSyncStatus(status);
    });

    return () => {
      unsubDecks();
      unsubCol();
      unsubBinders();
      unsubBindersLoading();
      unsubSync();
    };
  }, []);

  // Seed the grid as base history entry if user opened directly to a deck or binder deep-link
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const initialDeckId = params.get('deck');
      const initialBinderId = params.get('binder');

      if (initialDeckId || initialBinderId) {
        const gridUrl = new URL(window.location.href);
        gridUrl.searchParams.delete('deck');
        gridUrl.searchParams.delete('binder');
        if (initialBinderId) {
          gridUrl.searchParams.set('tab', 'collection');
        } else {
          gridUrl.searchParams.delete('tab');
        }

        // Replace the root entry with the grid so pressing Back returns to grid rather than leaving site
        window.history.replaceState(
          { deckId: null, binderId: null, tab: initialBinderId ? 'collection' : 'decks' },
          '',
          gridUrl.toString()
        );
        // Push the active deck/binder on top
        window.history.pushState(
          { deckId: initialDeckId, binderId: initialBinderId, tab: initialBinderId ? 'collection' : 'decks' },
          '',
          window.location.href
        );
        prevActiveDeckIdRef.current = initialDeckId;
        prevActiveBinderIdRef.current = initialBinderId;
      }
    } catch (e) {
      console.warn('Initial history seeding failed:', e);
    }
  }, []);

  // Synchronize URL search params to reflect active deck, binder, and tab for new tabs/sharing & browser history
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const visibleDeckId = activeTab === 'decks' && activeDeck ? activeDeck.id : null;
      const visibleBinderId = activeTab === 'collection' && activeBinder ? activeBinder.id : null;

      if (visibleDeckId) {
        url.searchParams.set('deck', visibleDeckId);
        url.searchParams.delete('binder');
        url.searchParams.delete('tab');
      } else if (visibleBinderId) {
        url.searchParams.set('binder', visibleBinderId);
        url.searchParams.delete('deck');
        url.searchParams.delete('tab');
      } else {
        url.searchParams.delete('deck');
        url.searchParams.delete('binder');
        if (activeTab !== 'decks') {
          url.searchParams.set('tab', activeTab);
        } else {
          url.searchParams.delete('tab');
        }
      }

      if (isPopStateNavigationRef.current) {
        // Triggered by browser forward/back button navigation - history state already popped/pushed
        isPopStateNavigationRef.current = false;
        prevActiveDeckIdRef.current = visibleDeckId;
        prevActiveBinderIdRef.current = visibleBinderId;
        return;
      }

      const didEnterDeck = Boolean(visibleDeckId && visibleDeckId !== prevActiveDeckIdRef.current);
      const didEnterBinder = Boolean(visibleBinderId && !prevActiveBinderIdRef.current);

      if (didEnterDeck || didEnterBinder) {
        // Navigating into a deck or binder from grid -> push new history entry so Back button returns to grid!
        window.history.pushState(
          { deckId: visibleDeckId, binderId: visibleBinderId, tab: activeTab },
          '',
          url.toString()
        );
      } else {
        window.history.replaceState(
          { deckId: visibleDeckId, binderId: visibleBinderId, tab: activeTab },
          '',
          url.toString()
        );
      }

      prevActiveDeckIdRef.current = visibleDeckId;
      prevActiveBinderIdRef.current = visibleBinderId;
    } catch (err) {
      console.error('URL sync error:', err);
    }
  }, [activeDeck?.id, activeBinder?.id, activeTab]);

  // Handle browser back/forward navigation
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      isPopStateNavigationRef.current = true;
      const params = new URLSearchParams(window.location.search);
      const deckId = params.get('deck') || event.state?.deckId || null;
      const binderId = params.get('binder') || event.state?.binderId || null;
      const tab = (params.get('tab') || event.state?.tab) as 'decks' | 'collection' | 'search' | 'login' | null;

      const wasInBinder = Boolean(prevActiveBinderIdRef.current);
      prevActiveDeckIdRef.current = deckId;
      prevActiveBinderIdRef.current = binderId;

      if (binderId) {
        const foundBinder = DeckService.getLocalBinders().find(b => b.id === binderId);
        if (foundBinder) {
          setActiveBinder(foundBinder);
          setActiveTab('collection');
          return;
        }
      }
      if (deckId && tab !== 'collection') {
        const foundDeck = DeckService.getLocalDecks().find(d => d.id === deckId);
        if (foundDeck) {
          setActiveDeck(foundDeck);
          setActiveBinder(null);
          setActiveTab('decks');
          return;
        }
      }
      // No deck or binder in URL -> return to main page for the target tab!
      setActiveBinder(null);
      if (tab === 'collection' || (!tab && wasInBinder)) {
        // Navigating back from a binder -> return to Binders list without discarding background open deck
        setActiveTab('collection');
      } else if (tab && ['decks', 'search', 'login'].includes(tab)) {
        if (tab === 'decks') {
          setActiveDeck(null);
        }
        setActiveTab(tab);
      } else {
        setActiveDeck(null);
        setActiveTab('decks');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  /**
   * Helper to gate actions that require saving to user account
   */
  const requireAuth = (reason: string, action: () => Promise<void> | void): boolean => {
    if (AuthService.isLoggedIn()) return true;
    setAuthModalReason(reason);
    setAuthModalMode('login');
    setPendingAction(() => async () => {
      await action();
    });
    setAuthModalOpen(true);
    return false;
  };

  // Always scroll back to the top of the screen when entering a deck
  useEffect(() => {
    if (activeDeck) {
      scrollToTop();
    }
  }, [activeDeck?.id]);

  // Always scroll back to the top of the screen when entering a binder
  useEffect(() => {
    if (activeBinder) {
      scrollToTop();
    }
  }, [activeBinder?.id]);

  /**
   * Post-login / register handler: completes any pending action and syncs library
   */
  const handleAuthSuccess = async (loggedInUser: UserDto) => {
    setUser(loggedInUser);
    showToast(`Welcome back, ${loggedInUser.username}!`, 'success');
    if (activeTab === 'login') {
      setActiveTab('decks');
    }
    if (pendingAction) {
      const action = pendingAction;
      setPendingAction(null);
      try {
        await action();
      } catch (err: any) {
        console.error('[App] Failed to execute pending action after login:', err);
        showToast(err?.message || 'Could not save pending changes.', 'info');
      }
    }
  };

  const handleLogout = () => {
    AuthService.logout();
    setActiveDeck(null);
    setActiveBinder(null);
    showToast('Signed out of your account.', 'info');
  };

  // Deck operations
  const handleCreateDeck = async (newDeckData: Partial<Deck>) => {
    const newDeck: Deck = {
      id: `deck-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      name: newDeckData.name || 'New Custom Deck',
      description: newDeckData.description || '',
      format: newDeckData.format || 'commander',
      cards: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    // Store in-memory only as a working draft with unsaved status until user clicks Save
    DeckService.updateDeckInMemory(newDeck);
    setActiveDeck(newDeck);
    setActiveTab('decks');
    showToast(`Created draft "${newDeck.name}" - click Save when ready!`, 'info');
  };

  const handleUpdateDeck = (updatedDeck: Deck, markUnsaved = true) => {
    if (markUnsaved) {
      DeckService.updateDeckInMemory(updatedDeck);
    } else {
      DeckService.updateDeckMetadataInMemory(updatedDeck);
    }
    setActiveDeck(updatedDeck);
  };

  const handleSaveDeck = async (deckToSave: Deck) => {
    if (!requireAuth(`Please sign in or create an account to save "${deckToSave.name}"!`, () => handleSaveDeck(deckToSave))) {
      return;
    }

    await DeckService.saveDeck(deckToSave);
    const outcome = DeckService.getLastSaveOutcome(deckToSave.id);
    DeckService.setLastSavedDeck(deckToSave);
    setActiveDeck(deckToSave);
    if (outcome === 'no_changes') {
      showToast(`No changes to save for "${deckToSave.name}".`, 'info');
    } else if (outcome === 'saved_no_snapshot') {
      showToast(`Saved "${deckToSave.name}" (no card list changes).`, 'success');
    } else {
      showToast(`Saved "${deckToSave.name}"!`, 'success');
    }
  };

  const handleImportAsNewDeck = async (newDeck: Deck, shouldSaveCurrentDeck: boolean) => {
    if (!AuthService.isLoggedIn()) {
      // Allow importing and viewing in-memory without login
      DeckService.updateDeckInMemory(newDeck);
      setActiveDeck(newDeck);
      setActiveTab('decks');
      showToast(
        `Imported draft "${newDeck.name}" (${newDeck.cards.reduce((s, c) => s + c.quantity, 0)} cards) - sign in to save to cloud!`,
        'info',
        'Sign In to Save',
        () => {
          setAuthModalReason(`Sign in or create an account to save "${newDeck.name}"!`);
          setAuthModalMode('login');
          setPendingAction(() => async () => {
            await DeckService.saveDeck(newDeck);
            setActiveDeck(newDeck);
            showToast(`Saved "${newDeck.name}"!`, 'success');
          });
          setAuthModalOpen(true);
        }
      );
      return;
    }

    if (shouldSaveCurrentDeck && activeDeck) {
      await DeckService.saveDeck({ ...activeDeck, updatedAt: Date.now() });
    }
    await DeckService.saveDeck(newDeck);
    setActiveDeck(newDeck);
    setActiveTab('decks');
    showToast(`Imported deck "${newDeck.name}" (${newDeck.cards.reduce((s, c) => s + c.quantity, 0)} cards)!`, 'success');
  };

  const handleImportOverwriteDeck = async (overwrittenDeck: Deck, originalDeck?: Deck) => {
    if (!requireAuth(`Please sign in or create an account to save "${overwrittenDeck.name}"!`, () => handleImportOverwriteDeck(overwrittenDeck, originalDeck))) {
      return;
    }

    // 1. Only pre-save existing deck if it has unsaved local edits
    if (originalDeck && DeckService.hasDeckAnyChanges(originalDeck)) {
      await DeckService.saveDeck({ ...originalDeck, updatedAt: Date.now() });
    }

    // 2. Save newly imported overwritten deck, updating active deck and triggering a single history snapshot if cards changed
    await DeckService.saveDeck(overwrittenDeck);
    setActiveDeck(overwrittenDeck);
    setActiveTab('decks');
    const outcome = DeckService.getLastSaveOutcome(overwrittenDeck.id);
    showToast(
      outcome === 'no_changes'
        ? `Deck "${overwrittenDeck.name}" already matches the imported list — no duplicate snapshot created.`
        : `Deck "${overwrittenDeck.name}" updated! Previous version saved to history.`,
      outcome === 'no_changes' ? 'info' : 'success'
    );
  };

  const handleBatchImportCompleted = async (count: number) => {
    setActiveDeck(null);
    setActiveTab('decks');
    showToast(`Imported ${count} decks successfully!`, 'success');
  };

  const handleCreateNewDeckFromExisting = async (currentDeckToSave: Deck) => {
    if (!requireAuth(`Please sign in or create an account to save your decks!`, () => handleCreateNewDeckFromExisting(currentDeckToSave))) {
      return;
    }

    // 1. Save the existing deck with its latest modifications
    await DeckService.saveDeck({ ...currentDeckToSave, updatedAt: Date.now() });

    // 2. Determine format label for sensible new deck naming
    const formatLabel = currentDeckToSave.format === 'commander'
      ? 'Commander'
      : currentDeckToSave.format.charAt(0).toUpperCase() + currentDeckToSave.format.slice(1);

    // 3. Create the new deck matching current format preference
    const newDeck: Deck = {
      id: `deck-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      name: `New ${formatLabel} Deck`,
      description: '',
      format: currentDeckToSave.format || 'commander',
      cards: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    // 4. Save and activate the new deck
    await DeckService.saveDeck(newDeck);
    setActiveDeck(newDeck);
    setActiveTab('decks');

    // 5. Toast with 1-click return button if user wants to switch back
    showToast(
      `Saved "${currentDeckToSave.name}" and created "${newDeck.name}"`,
      'success',
      `Back to ${currentDeckToSave.name} →`,
      () => setActiveDeck(currentDeckToSave)
    );
  };

  const handleDeleteDeck = async (deckId: string) => {
    await DeckService.deleteDeck(deckId);
    if (activeDeck?.id === deckId) {
      setActiveDeck(null);
    }
    showToast('Deck deleted');
  };

  const handleToggleArchiveDeck = async (sourceDeck: Deck, nextArchived: boolean) => {
    const updatedDeck: Deck = {
      ...sourceDeck,
      isArchived: nextArchived,
      archivedAt: nextArchived ? Date.now() : undefined,
      updatedAt: Date.now(),
    };

    if (!AuthService.isLoggedIn()) {
      DeckService.updateDeckInMemory(updatedDeck);
      if (activeDeck?.id === sourceDeck.id) {
        setActiveDeck(updatedDeck);
      }
      showToast(
        nextArchived
          ? `Archived "${sourceDeck.name}" — excluded from in-use card counts.`
          : `Unarchived "${sourceDeck.name}".`,
        'info',
        'Undo',
        () => {
          void handleToggleArchiveDeck(updatedDeck, !nextArchived);
        }
      );
      return;
    }

    const saved = await DeckService.setDeckArchived(sourceDeck.id, nextArchived);
    const effective = saved || updatedDeck;
    if (activeDeck?.id === sourceDeck.id) {
      setActiveDeck(effective);
    }

    showToast(
      nextArchived
        ? `Archived "${sourceDeck.name}" — cards no longer count as in use.`
        : `Restored "${sourceDeck.name}" to active decks.`,
      'success',
      'Undo',
      () => {
        void handleToggleArchiveDeck(effective, !nextArchived);
      }
    );
  };

  const handleUpdateDeckTags = async (sourceDeck: Deck, nextTags: string[]) => {
    const cleanTags = Array.from(
      new Set(
        nextTags
          .map((t) => String(t || '').trim())
          .filter(Boolean)
      )
    );
    const updatedDeck: Deck = {
      ...sourceDeck,
      tags: cleanTags,
      updatedAt: Date.now(),
    };

    if (!AuthService.isLoggedIn()) {
      DeckService.updateDeckInMemory(updatedDeck);
      if (activeDeck?.id === sourceDeck.id) {
        setActiveDeck(updatedDeck);
      }
      return;
    }

    await DeckService.saveDeck(updatedDeck, { skipSnapshot: true });
    DeckService.setLastSavedDeck(updatedDeck);
    if (activeDeck?.id === sourceDeck.id) {
      setActiveDeck(updatedDeck);
    }
  };

  const handleDuplicateDeck = async (sourceDeck: Deck) => {
    const duplicated: Deck = {
      ...sourceDeck,
      id: `deck-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      name: `${sourceDeck.name} (Copy)`,
      isArchived: false,
      archivedAt: undefined,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      cards: sourceDeck.cards.map((c) => ({
        ...c,
        id: `card-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      })),
    };

    if (!AuthService.isLoggedIn()) {
      DeckService.updateDeckInMemory(duplicated);
      setActiveDeck(duplicated);
      setActiveTab('decks');
      showToast(`Duplicated "${sourceDeck.name}" as draft - sign in to save!`, 'info');
      return;
    }

    await DeckService.saveDeck(duplicated);
    showToast(`Duplicated "${sourceDeck.name}"`);
  };

  // Add card to active deck
  const handleAddCardToDeck = async (
    card: ScryfallCard,
    category: DeckCategory = 'main',
    quantity: number = 1,
    isFoil: boolean = false,
    silent: boolean = false
  ) => {
    if (!activeDeck) {
      showToast('Please create or select a deck first!', 'info');
      setActiveTab('decks');
      return;
    }

    // Get latest state to prevent race conditions
    const latestActiveDeck = DeckService.getLocalDecks().find(d => d.id === activeDeck.id) || activeDeck;

    // Check format legality & ban list (warn user but allow adding for casual/Rule-0 play)
    if (card.legalities && card.legalities[latestActiveDeck.format] === 'banned') {
      showToast(
        `Added "${card.name}" (Note: Banned in ${latestActiveDeck.format} format).`,
        'info'
      );
    }

    // Check Commander rules
    if (latestActiveDeck.format === 'commander') {
      const commanderInfo = getDeckCommander(latestActiveDeck);
      const cmdrColors = commanderInfo.colorIdentity.length > 0
        ? commanderInfo.colorIdentity
        : (latestActiveDeck.commanderColorIdentity && latestActiveDeck.commanderColorIdentity.length > 0
          ? sortWUBRG(latestActiveDeck.commanderColorIdentity)
          : []);
      const hasCmdr = Boolean(commanderInfo.hasCommander || cmdrColors.length > 0 || latestActiveDeck.commanderName);

      // If adding as regular card (not designating commander), check color identity against existing commander
      if (category !== 'commander' && hasCmdr && cmdrColors.length > 0) {
        const legality = isCardLegalInCommander(card, cmdrColors, { allowBanned: true });
        if (!legality.isLegal) {
          showToast(
            `Illegal Card: "${card.name}" color identity does not fit Commander ${commanderInfo.commanderName || latestActiveDeck.commanderName || 'commander'} (${cmdrColors.join('') || 'C'})`,
            'info'
          );
          return;
        }
      }

      // Check singleton rule for commander decks across ALL boards (Main, Side, Maybe, Commander)
      const isUnlimited = canHaveAnyNumberOfCopies(card);
      if (!isUnlimited) {
        const cleanName = String(getCardNames(card).oracleName || card.name || '').split(' // ')[0].trim().toLowerCase();
        const alreadyInDeck = latestActiveDeck.cards.some(
          (c) => String(getCardNames(c).oracleName || c?.name || '').split(' // ')[0].trim().toLowerCase() === cleanName
        );
        if (alreadyInDeck) {
          showToast(`"${getCardNames(card).actualName || card.name}" is already in your Commander deck (1 copy limit across Main, Side, and Maybeboard).`, 'info');
          return;
        }
        if (quantity > 1) {
          showToast(`In Commander format, "${card.name}" is limited to 1 copy. Adding 1 copy instead.`, 'info');
          quantity = 1;
        }
      }
    }

    const currentCards = [...latestActiveDeck.cards];

    // If adding directly as commander, validate partner / swap eligibility and demote replaced commander(s)
    if (category === 'commander') {
      const existingCmdrs = currentCards.filter((c) => c.category === 'commander');
      const partnerCheck = canAssignCardAsPartner(card, existingCmdrs);
      if (!partnerCheck.canAssign) {
        const swapCheck = canSwapCardAsCommander(card, existingCmdrs);
        if (!swapCheck.canSwap) {
          showToast(swapCheck.reason || 'Card cannot be assigned as Commander.', 'info');
          return;
        }
        if (swapCheck.swapMode === 'replace_partner_0' && existingCmdrs[0]) {
          for (let i = 0; i < currentCards.length; i++) {
            if (currentCards[i].id === existingCmdrs[0].id) {
              currentCards[i] = { ...currentCards[i], category: 'main' };
            }
          }
        } else if (swapCheck.swapMode === 'replace_partner_1' && existingCmdrs[1]) {
          for (let i = 0; i < currentCards.length; i++) {
            if (currentCards[i].id === existingCmdrs[1].id) {
              currentCards[i] = { ...currentCards[i], category: 'main' };
            }
          }
        } else if (swapCheck.swapMode === 'replace_all') {
          for (let i = 0; i < currentCards.length; i++) {
            if (currentCards[i].category === 'commander') {
              currentCards[i] = { ...currentCards[i], category: 'main' };
            }
          }
        }
      }
      quantity = 1;
    }

    const existingCardIndex = currentCards.findIndex(
      (c) => c.scryfallId === card.id && c.category === category && c.isFoil === isFoil
    );

    const priceUsd = getTcgplayerMarketPrice(card, isFoil);

    if (existingCardIndex >= 0) {
      currentCards[existingCardIndex] = {
        ...currentCards[existingCardIndex],
        quantity: currentCards[existingCardIndex].quantity + quantity
      };
    } else {
      const newCard: DeckCard = {
        id: `card-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
        scryfallId: card.id,
        name: card.name,
        printed_name: card.printed_name,
        printedName: card.printed_name,
        flavor_name: card.flavor_name,
        flavorName: card.flavor_name,
        set: card.set,
        set_name: card.set_name,
        collector_number: card.collector_number,
        category: category,
        quantity: quantity,
        isFoil: isFoil,
        mana_cost: card.mana_cost,
        cmc: card.cmc,
        type_line: card.type_line,
        oracle_text: card.oracle_text || (card as any).oracleText,
        keywords: card.keywords,
        colors: card.colors,
        color_identity: card.color_identity,
        rarity: card.rarity,
        imageUrl: getCardImageUrl(card, 'normal'),
        priceUsd: priceUsd,
        isGamechanger: isCardGamechanger(card),
        game_changer: isCardGamechanger(card),
        is_game_changer: isCardGamechanger(card),
        isGameChanger: isCardGamechanger(card),
        IsGameChanger: isCardGamechanger(card),
        game_changer_category: getCardGamechangerCategory(card),
        gameChangerCategory: getCardGamechangerCategory(card),
      };
      currentCards.push(newCard);
    }

    // Auto-update commander metadata if designating a commander
    let updatedCommanderName = latestActiveDeck.commanderName;
    let updatedCommanderArt = latestActiveDeck.commanderArtUrl;
    let updatedCommanderId = latestActiveDeck.commanderId;
    let updatedCommanderColors = latestActiveDeck.commanderColorIdentity;

    if (category === 'commander') {
      const commanders = currentCards.filter((c) => c.category === 'commander');
      updatedCommanderName = commanders.map((c) => c.name).join(' // ');
      updatedCommanderArt = commanders[0]?.imageUrl;
      updatedCommanderId = commanders[0]?.scryfallId;
      updatedCommanderColors = sortWUBRG(
        Array.from(new Set(commanders.flatMap((c) => getResolvedCardColorIdentity(c))))
      );
    }

    const updatedDeck: Deck = {
      ...latestActiveDeck,
      cards: currentCards,
      commanderName: updatedCommanderName,
      commanderArtUrl: updatedCommanderArt,
      commanderId: updatedCommanderId,
      commanderColorIdentity: updatedCommanderColors,
      updatedAt: Date.now(),
    };

    DeckService.updateDeckInMemory(updatedDeck);
    setActiveDeck(updatedDeck);
    if (!silent) {
      showToast(
        `Added ${quantity}x "${card.name}" to ${latestActiveDeck.name}`,
        'success',
        'Return to Deck →',
        () => setActiveTab('decks')
      );
    }
  };

  const handleQuickRemoveFromDeck = (card: ScryfallCard, category: DeckCategory) => {
    if (!activeDeck) return;
    const latestActiveDeck = DeckService.getLocalDecks().find((d) => d.id === activeDeck.id) || activeDeck;
    const currentCards = [...latestActiveDeck.cards];
    const cleanName = String(card?.name || '').split(' // ')[0].trim().toLowerCase();

    // Prefer exact printing match in that category first, then fall back to matching card name
    let targetIdx = currentCards.findIndex(
      (c) => c.category === category && c.scryfallId && card.id && c.scryfallId.toLowerCase() === card.id.toLowerCase()
    );
    if (targetIdx < 0) {
      targetIdx = currentCards.findIndex(
        (c) => c.category === category && String(c?.name || '').split(' // ')[0].trim().toLowerCase() === cleanName
      );
    }
    if (targetIdx < 0) return;

    if ((currentCards[targetIdx].quantity || 1) <= 1) {
      currentCards.splice(targetIdx, 1);
    } else {
      currentCards[targetIdx] = {
        ...currentCards[targetIdx],
        quantity: currentCards[targetIdx].quantity - 1,
      };
    }

    const updatedDeck: Deck = {
      ...latestActiveDeck,
      cards: currentCards,
      updatedAt: Date.now(),
    };

    DeckService.updateDeckInMemory(updatedDeck);
    setActiveDeck(updatedDeck);
  };

  // Add card from collection to active deck
  const handleAddCollectionItemToDeck = async (item: CollectionCard) => {
    if (!activeDeck) {
      showToast('Please select a deck first from the Decks tab!', 'info');
      setActiveTab('decks');
      return;
    }

    const latestActiveDeck = DeckService.getLocalDecks().find(d => d.id === activeDeck.id) || activeDeck;

    // Commander singleton and color identity check
    if (latestActiveDeck.format === 'commander') {
      const commanderInfo = getDeckCommander(latestActiveDeck);
      const cmdrColors = commanderInfo.colorIdentity.length > 0
        ? commanderInfo.colorIdentity
        : (latestActiveDeck.commanderColorIdentity && latestActiveDeck.commanderColorIdentity.length > 0
          ? sortWUBRG(latestActiveDeck.commanderColorIdentity)
          : []);
      const hasCmdr = Boolean(commanderInfo.hasCommander || cmdrColors.length > 0 || latestActiveDeck.commanderName);

      if (hasCmdr && cmdrColors.length > 0) {
        const legality = isCardLegalInCommander(item, cmdrColors, { allowBanned: true });
        if (!legality.isLegal) {
          showToast(
            `Illegal Card: "${item.name}" color identity does not fit Commander ${commanderInfo.commanderName || latestActiveDeck.commanderName || 'commander'} (${cmdrColors.join('') || 'C'})`,
            'info'
          );
          return;
        }
      }

      const isUnlimited = canHaveAnyNumberOfCopies(item);
      if (!isUnlimited) {
        const cleanName = String(item?.name || '').split(' // ')[0].trim().toLowerCase();
        const alreadyInDeck = latestActiveDeck.cards.some(
          (c) => c.category !== 'maybeboard' && String(c?.name || '').split(' // ')[0].trim().toLowerCase() === cleanName
        );
        if (alreadyInDeck) {
          showToast(`"${item.name}" is already in your Commander deck (1 copy limit).`, 'info');
          return;
        }
      }
    }

    const currentCards = [...latestActiveDeck.cards];
    const existingIdx = currentCards.findIndex(
      (c) => c.scryfallId === item.scryfallId && c.category === 'main'
    );

    if (existingIdx >= 0) {
      currentCards[existingIdx] = {
        ...currentCards[existingIdx],
        quantity: currentCards[existingIdx].quantity + 1
      };
    } else {
      const newCard: DeckCard = {
        id: `c-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
        scryfallId: item.scryfallId,
        name: item.name,
        set: item.set,
        set_name: item.setName,
        collector_number: item.collectorNumber,
        category: 'main',
        quantity: 1,
        isFoil: item.isFoil,
        mana_cost: item.mana_cost,
        cmc: item.cmc,
        type_line: item.type_line,
        colors: item.colors,
        color_identity: item.color_identity,
        rarity: item.rarity,
        imageUrl: item.imageUrl,
        priceUsd: item.currentPriceUsd,
        isGamechanger: isCardGamechanger(item),
        game_changer: isCardGamechanger(item),
        is_game_changer: isCardGamechanger(item),
        game_changer_category: getCardGamechangerCategory(item),
        gameChangerCategory: getCardGamechangerCategory(item),
      };
      currentCards.push(newCard);
    }

    const updatedDeck: Deck = {
      ...latestActiveDeck,
      cards: currentCards,
      updatedAt: Date.now(),
    };

    DeckService.updateDeckInMemory(updatedDeck);
    setActiveDeck(updatedDeck);
    showToast(
      `Added "${item.name}" from binder into ${latestActiveDeck.name}`,
      'success',
      'Return to Deck →',
      () => setActiveTab('decks')
    );
  };

  // Add card to collection binder
  const handleAddCardToCollection = async (
    card: ScryfallCard,
    quantity: number = 1,
    isFoil: boolean = false,
    condition: CardCondition = 'NM',
    acquiredPrice?: number,
    targetBinderIdParam?: string,
    silent: boolean = false
  ) => {
    if (!requireAuth('Please sign in or create an account to save cards to your collection binder!', () => handleAddCardToCollection(card, quantity, isFoil, condition, acquiredPrice, targetBinderIdParam, silent))) {
      return;
    }

    const latestBinders = DeckService.getLocalBinders();
    const resolvedBinderId = targetBinderIdParam || activeBinder?.id;
    let targetBinder = resolvedBinderId
      ? (latestBinders.find((b) => b.id === resolvedBinderId) || binders.find((b) => b.id === resolvedBinderId) || activeBinder)
      : activeBinder;

    // Auto-create a binder with a generic name if none exists
    if (!targetBinder) {
      if (latestBinders.length > 0) {
        targetBinder = latestBinders[0];
      } else if (binders.length > 0) {
        targetBinder = binders[0];
      } else {
        targetBinder = await DeckService.createBinder('Main Binder', 'Default collection binder');
        setActiveBinder(targetBinder);
      }
    }

    const targetBinderId = targetBinder.id;
    const targetBinderCards = targetBinder.cards || [];
    const targetFoil = Boolean(isFoil);

    // Fast exact printing + finish lookup first, falling back to version/name match only if needed
    let existing = targetBinderCards.find(
      (c) => Boolean(c.isFoil) === targetFoil && isSameCardPrinting(c, card)
    );
    if (!existing) {
      const cardWithFoil = { ...card, isFoil: targetFoil };
      existing = targetBinderCards.find(
        (c) => Boolean(c.isFoil) === targetFoil && isSameCardVersionAndFinish(c, cardWithFoil)
      );
    }

    const priceUsd = getTcgplayerMarketPrice(card, targetFoil);
    const saveOptions = silent ? { debounceMs: 400 } : undefined;

    if (existing) {
      const updated: CollectionCard = {
        ...existing,
        quantity: (existing.quantity || 1) + quantity,
        currentPriceUsd: priceUsd ?? existing.currentPriceUsd,
      };
      await DeckService.saveCollectionCard(updated, saveOptions);
    } else {
      const newColCard: CollectionCard = {
        id: `col-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
        scryfallId: card.id,
        binderId: targetBinderId,
        name: card.name,
        printed_name: card.printed_name,
        printedName: card.printed_name,
        flavor_name: card.flavor_name,
        flavorName: card.flavor_name,
        set: card.set,
        setName: card.set_name,
        collectorNumber: card.collector_number,
        quantity,
        isFoil: targetFoil,
        condition,
        cmc: card.cmc,
        mana_cost: card.mana_cost,
        type_line: card.type_line,
        colors: card.colors,
        color_identity: card.color_identity,
        rarity: card.rarity,
        imageUrl: getCardImageUrl(card, 'normal'),
        acquiredPrice: acquiredPrice !== undefined ? acquiredPrice : priceUsd,
        currentPriceUsd: priceUsd,
        finishes: card.finishes,
        frame_effects: card.frame_effects,
        promo_types: card.promo_types,
        foil: card.foil,
        nonfoil: card.nonfoil,
        isGamechanger: isCardGamechanger(card),
        game_changer: isCardGamechanger(card),
        is_game_changer: isCardGamechanger(card),
        game_changer_category: getCardGamechangerCategory(card),
        gameChangerCategory: getCardGamechangerCategory(card),
        addedAt: Date.now(),
      };
      await DeckService.saveCollectionCard(newColCard, saveOptions);
    }

    if (!silent) {
      const targetBinderLabel = targetBinder?.name || "Binder";
      const totalInBinder = (existing ? existing.quantity + quantity : quantity);
      showToast(
        `Added ${quantity}x "${card.name}" (${targetFoil ? "Foil" : "Regular"}) to ${targetBinderLabel}! (Total in binder: ${totalInBinder})`,
        "success"
      );
    }
  };

  const handleUpdateCardInBinder = async (
    oldCard: ScryfallCard,
    oldFoil: boolean,
    newCard: ScryfallCard,
    newFoil: boolean,
    quantity: number,
    targetBinderIdParam?: string
  ) => {
    const latestBinders = DeckService.getLocalBinders();
    const targetBinderId = targetBinderIdParam || activeBinder?.id || 'binder-main';
    const targetBinder = latestBinders.find((b) => b.id === targetBinderId) || binders.find((b) => b.id === targetBinderId) || latestBinders[0] || binders[0];
    if (!targetBinder) return;

    let binderCards = [...(targetBinder.cards || [])];

    // 1. Decrement or remove old card
    const oldIdx = binderCards.findIndex(
      (c) => isSameCardVersionAndFinish(c, { ...oldCard, isFoil: oldFoil })
    );
    if (oldIdx >= 0) {
      if ((binderCards[oldIdx].quantity || 1) <= quantity) {
        binderCards.splice(oldIdx, 1);
      } else {
        binderCards[oldIdx] = {
          ...binderCards[oldIdx],
          quantity: binderCards[oldIdx].quantity - quantity,
        };
      }
    }

    // 2. Add or increment new card
    const newPriceUsd = getTcgplayerMarketPrice(newCard, newFoil);

    const newIdx = binderCards.findIndex(
      (c) => isSameCardVersionAndFinish(c, { ...newCard, isFoil: newFoil })
    );
    if (newIdx >= 0) {
      binderCards[newIdx] = {
        ...binderCards[newIdx],
        quantity: (binderCards[newIdx].quantity || 1) + quantity,
      };
    } else {
      const newColCard: CollectionCard = {
        id: `col-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
        scryfallId: newCard.id,
        binderId: targetBinderId,
        name: newCard.name,
        printed_name: newCard.printed_name,
        printedName: newCard.printed_name,
        flavor_name: newCard.flavor_name,
        flavorName: newCard.flavor_name,
        set: newCard.set,
        setName: newCard.set_name,
        collectorNumber: newCard.collector_number,
        quantity,
        isFoil: newFoil,
        condition: 'NM',
        cmc: newCard.cmc,
        mana_cost: newCard.mana_cost,
        type_line: newCard.type_line,
        colors: newCard.colors,
        color_identity: newCard.color_identity,
        rarity: newCard.rarity,
        imageUrl: getCardImageUrl(newCard, 'normal'),
        acquiredPrice: newPriceUsd,
        currentPriceUsd: newPriceUsd,
        addedAt: Date.now(),
      };
      binderCards.unshift(newColCard);
    }

    const consolidatedCards = combineCollectionCards(binderCards);

    const updatedBinder: Binder = {
      ...targetBinder,
      cards: consolidatedCards,
      cardCount: consolidatedCards.reduce((acc, c) => acc + (c.quantity || 1), 0),
      updatedAt: Date.now(),
    };

    await DeckService.saveBinder(updatedBinder);
    setCollectionCards(DeckService.getLocalCollection());
    showToast(`Updated to ${newCard.set.toUpperCase()} #${newCard.collector_number} (${newFoil ? 'Foil' : 'Regular'})`);
  };

  const handleDeleteCardFromBinder = async (
    card: ScryfallCard,
    isFoil: boolean,
    quantity: number,
    targetBinderIdParam?: string,
    silent: boolean = false
  ) => {
    if (!requireAuth('Please sign in or create an account to update cards in your collection binder!', () => handleDeleteCardFromBinder(card, isFoil, quantity, targetBinderIdParam, silent))) {
      return;
    }

    const latestBinders = DeckService.getLocalBinders();
    const targetBinderId = targetBinderIdParam || activeBinder?.id || latestBinders[0]?.id || 'binder-main';
    const targetBinder = latestBinders.find((b) => b.id === targetBinderId) || binders.find((b) => b.id === targetBinderId) || latestBinders[0] || binders[0];
    if (!targetBinder) return;

    const binderCards = [...(targetBinder.cards || [])];
    const targetFoil = Boolean(isFoil);
    let oldIdx = binderCards.findIndex(
      (c) => Boolean(c.isFoil) === targetFoil && isSameCardPrinting(c, card)
    );
    if (oldIdx < 0) {
      const cardWithFoil = { ...card, isFoil: targetFoil };
      oldIdx = binderCards.findIndex(
        (c) => Boolean(c.isFoil) === targetFoil && isSameCardVersionAndFinish(c, cardWithFoil)
      );
    }
    if (oldIdx < 0) return;

    if ((binderCards[oldIdx].quantity || 1) <= quantity) {
      binderCards.splice(oldIdx, 1);
    } else {
      binderCards[oldIdx] = {
        ...binderCards[oldIdx],
        quantity: binderCards[oldIdx].quantity - quantity,
      };
    }

    const updatedBinder: Binder = {
      ...targetBinder,
      cards: binderCards,
      cardCount: binderCards.reduce((acc, c) => acc + (c.quantity || 1), 0),
      updatedAt: Date.now(),
    };

    await DeckService.saveBinder(updatedBinder, silent ? { debounceMs: 400 } : undefined);
    if (!silent) {
      showToast(`Removed "${card.name}" from binder`);
    }
  };

  const handleCreateBinder = async (name: string, description?: string) => {
    if (!requireAuth(`Please sign in or create an account to save binder "${name}"!`, () => handleCreateBinder(name, description))) {
      return;
    }

    const newBinder = await DeckService.createBinder(name, description);
    setActiveBinder(newBinder);
    showToast(`Created binder "${name}"`);
  };

  const handleRenameBinder = async (binderId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    if (!requireAuth(`Please sign in or create an account to rename this binder!`, () => handleRenameBinder(binderId, trimmed))) {
      return;
    }

    const existing = DeckService.getLocalBinders().find((b) => b.id === binderId) || (activeBinder?.id === binderId ? activeBinder : undefined);
    if (!existing || existing.name === trimmed) return;

    const updatedBinder: Binder = {
      ...existing,
      name: trimmed,
      updatedAt: Date.now(),
    };
    await DeckService.saveBinder(updatedBinder);
    setActiveBinder((current) => (current?.id === binderId ? updatedBinder : current));
    showToast(`Renamed binder to "${trimmed}"`);
  };

  const handleDeleteBinder = async (binderId: string) => {
    await DeckService.deleteBinder(binderId);
    setActiveBinder((current) => (current?.id === binderId ? null : current));
    setActiveTab('collection');
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('binder') === binderId) {
        url.searchParams.delete('binder');
        window.history.replaceState({ deckId: null, binderId: null, tab: 'collection' }, '', url.toString());
      }
    } catch {}
    showToast('Binder deleted');
  };

  const handleUpdateCollectionCard = async (card: CollectionCard) => {
    if (!requireAuth('Please sign in or create an account to update cards in your collection!', () => handleUpdateCollectionCard(card))) {
      return;
    }
    await DeckService.saveCollectionCard(card, { debounceMs: 400 });
  };

  const handleToggleCardFoil = async (
    cardId: string,
    options?: { countToConvert?: number; targetFoil?: boolean }
  ) => {
    if (!requireAuth('Please sign in or create an account to update cards in your collection!', () => handleToggleCardFoil(cardId, options))) {
      return;
    }
    try {
      const result = await DeckService.toggleCollectionCardFoil(cardId, options);
      showToast(
        result.merged
          ? `Merged ${result.countConverted}x into existing ${result.newFoil ? 'Foil' : 'Regular'} stack`
          : `Changed ${result.countConverted}x to ${result.newFoil ? 'Foil ✨' : 'Regular'}`
      );
    } catch (err: any) {
      console.error('[App] Failed to toggle card foil:', err);
      showToast('Could not update card finish');
    }
  };

  const handleDeleteCollectionCard = async (cardId: string) => {
    const removed = await DeckService.deleteCollectionCard(cardId, { debounceMs: 400 });
    if (removed) {
      showToast(
        `Removed ${removed.card.quantity > 1 ? `${removed.card.quantity}x ` : ''}"${removed.card.name}" from binder`,
        'info',
        'Undo',
        () => {
          void DeckService.saveCollectionCard(removed.card, { debounceMs: 400 });
        }
      );
    } else {
      showToast('Removed from binder');
    }
  };

  // Top-level tab change handler:
  // Update the printing / artwork of a card in the active deck
  const handleUpdateCardPrinting = async (targetCard: ScryfallCard, newPrinting: ScryfallCard) => {
    const targetScryfallId = targetCard.id || (targetCard as any).scryfallId;
    const targetDeckCardId = (targetCard as any).deckCardId;
    const targetCollectionCardId = (targetCard as any).collectionCardId;
    const targetBinderId = (targetCard as any).binderId || activeBinder?.id;
    const targetName = (targetCard.name || '').trim().toLowerCase();

    const newImageUrl = getCardImageUrl(newPrinting, 'large') || getCardImageUrl(newPrinting, 'normal');
    const newBackImageUrl = getCardBackImageUrl(newPrinting);

    let updatedAnyDeck = false;
    let updatedAnyBinder = false;

    // 1. Check if card should be updated in active deck
    const isExplicitDeckCard = Boolean(targetDeckCardId);
    const isBinderCard = searchContext === 'binder' || (Boolean(targetCollectionCardId) && !targetDeckCardId);
    const shouldUpdateDeck = (isExplicitDeckCard || (!isBinderCard && (searchContext === 'deck' || activeTab === 'decks'))) && Boolean(activeDeck);
    if (shouldUpdateDeck && activeDeck) {
      const updatedCards = (activeDeck.cards || []).map((c) => {
        const isMatch = targetDeckCardId
          ? c.id === targetDeckCardId
          : (c.scryfallId && targetScryfallId && c.scryfallId === targetScryfallId) ||
            (c.name.trim().toLowerCase() === targetName);

        if (!isMatch) return c;
        updatedAnyDeck = true;
        return {
          ...c,
          scryfallId: newPrinting.id,
          name: newPrinting.name,
          printed_name: newPrinting.printed_name,
          printedName: newPrinting.printed_name,
          flavor_name: newPrinting.flavor_name,
          flavorName: newPrinting.flavor_name,
          set: newPrinting.set,
          set_name: newPrinting.set_name,
          setName: newPrinting.set_name,
          collector_number: newPrinting.collector_number,
          collectorNumber: newPrinting.collector_number,
          finishes: newPrinting.finishes,
          frame_effects: newPrinting.frame_effects,
          promo_types: newPrinting.promo_types,
          foil: newPrinting.foil,
          nonfoil: newPrinting.nonfoil,
          rarity: newPrinting.rarity || c.rarity,
          imageUrl: newImageUrl || c.imageUrl,
          backImageUrl: newBackImageUrl || c.backImageUrl,
          priceUsd: getTcgplayerMarketPrice(newPrinting, false) || c.priceUsd,
          priceUsdFoil: getTcgplayerMarketPrice(newPrinting, true) || c.priceUsdFoil,
        };
      });

      if (updatedAnyDeck) {
        let newCommanderArt = activeDeck.commanderArtUrl;
        let newCommanderId = activeDeck.commanderId;
        let newCoverCard = activeDeck.coverCardUrl;

        const cmdrCard = updatedCards.find((c) => c.category === 'commander');
        if (cmdrCard && (cmdrCard.id === targetDeckCardId || cmdrCard.name.trim().toLowerCase() === targetName)) {
          newCommanderArt = newImageUrl;
          newCommanderId = newPrinting.id;
          newCoverCard = newImageUrl;
        }

        const updatedDeck: Deck = {
          ...activeDeck,
          cards: updatedCards,
          commanderArtUrl: newCommanderArt,
          commanderId: newCommanderId,
          coverCardUrl: newCoverCard,
          updatedAt: Date.now(),
        };
        handleUpdateDeck(updatedDeck, true);
      }
    }

    // 2. Check if card should be updated in a collection binder
    const shouldUpdateBinder = Boolean(targetCollectionCardId) || isBinderCard || activeTab === 'collection' || (!shouldUpdateDeck && Boolean(activeBinder));
    if (shouldUpdateBinder) {
      const allBinders = DeckService.getLocalBinders();
      let targetBinder: Binder | undefined = undefined;

      if (targetCollectionCardId) {
        targetBinder = allBinders.find((b) => b.cards?.some((c) => c.id === targetCollectionCardId));
      }
      if (!targetBinder && targetBinderId) {
        targetBinder = allBinders.find((b) => b.id === targetBinderId);
      }
      if (!targetBinder && activeBinder) {
        targetBinder = allBinders.find((b) => b.id === activeBinder.id) || activeBinder;
      }
      if (!targetBinder && allBinders.length > 0) {
        targetBinder = allBinders.find((b) =>
          b.cards?.some(
            (c) =>
              (c.scryfallId && targetScryfallId && c.scryfallId === targetScryfallId) ||
              c.name.trim().toLowerCase() === targetName
          )
        ) || allBinders[0];
      }

      if (targetBinder && Array.isArray(targetBinder.cards)) {
        const cardIndex = targetBinder.cards.findIndex((c) => {
          if (targetCollectionCardId) return c.id === targetCollectionCardId;
          if (c.scryfallId && targetScryfallId && c.scryfallId === targetScryfallId) return true;
          return c.name.trim().toLowerCase() === targetName;
        });

        if (cardIndex >= 0) {
          const oldCard = targetBinder.cards[cardIndex];
          const newPriceUsd = getTcgplayerMarketPrice(newPrinting, oldCard.isFoil);

          // Check if target binder already has another card matching newPrinting with the same foil and condition
          const existingSamePrintIdx = targetBinder.cards.findIndex(
            (c, idx) =>
              idx !== cardIndex &&
              c.scryfallId === newPrinting.id &&
              c.isFoil === oldCard.isFoil &&
              c.condition === oldCard.condition
          );

          let updatedCards = [...targetBinder.cards];

          if (existingSamePrintIdx >= 0) {
            // Merge into existing stack
            updatedCards[existingSamePrintIdx] = {
              ...updatedCards[existingSamePrintIdx],
              quantity: updatedCards[existingSamePrintIdx].quantity + oldCard.quantity,
            };
            // Remove the old entry
            updatedCards.splice(cardIndex, 1);
          } else {
            // Update the card entry with the new edition info
            updatedCards[cardIndex] = {
              ...oldCard,
              scryfallId: newPrinting.id,
              name: newPrinting.name,
              printed_name: newPrinting.printed_name,
              printedName: newPrinting.printed_name,
              flavor_name: newPrinting.flavor_name,
              flavorName: newPrinting.flavor_name,
              set: newPrinting.set,
              setName: newPrinting.set_name || newPrinting.set.toUpperCase(),
              set_name: newPrinting.set_name || newPrinting.set.toUpperCase(),
              collectorNumber: newPrinting.collector_number,
              collector_number: newPrinting.collector_number,
              rarity: newPrinting.rarity || oldCard.rarity,
              imageUrl: newImageUrl || oldCard.imageUrl,
              currentPriceUsd: newPriceUsd || oldCard.currentPriceUsd,
              type_line: newPrinting.type_line || oldCard.type_line,
              typeLine: newPrinting.type_line || oldCard.typeLine,
              mana_cost: newPrinting.mana_cost || oldCard.mana_cost,
              manaCost: newPrinting.mana_cost || oldCard.manaCost,
              cmc: newPrinting.cmc ?? oldCard.cmc,
              finishes: newPrinting.finishes,
              frame_effects: newPrinting.frame_effects,
              promo_types: newPrinting.promo_types,
              foil: newPrinting.foil,
              nonfoil: newPrinting.nonfoil,
              colors: (newPrinting.colors && newPrinting.colors.length > 0) ? newPrinting.colors : oldCard.colors,
              color_identity: (newPrinting.color_identity && newPrinting.color_identity.length > 0) ? newPrinting.color_identity : oldCard.color_identity,
            };
          }

          const updatedBinder: Binder = {
            ...targetBinder,
            cards: updatedCards,
            cardCount: updatedCards.reduce((acc, c) => acc + c.quantity, 0),
            updatedAt: Date.now(),
          };

          await DeckService.saveBinder(updatedBinder);
          if (activeBinder && activeBinder.id === updatedBinder.id) {
            setActiveBinder(updatedBinder);
          }
          setCollectionCards(DeckService.getLocalCollection());
          updatedAnyBinder = true;
        }
      }
    }

    if (updatedAnyDeck || updatedAnyBinder) {
      const destination = (updatedAnyDeck && updatedAnyBinder)
        ? 'deck and binder'
        : updatedAnyDeck
          ? 'deck'
          : 'binder';
      showToast(
        `Updated printing in ${destination} for "${targetCard.name}" to ${(newPrinting.set || '').toUpperCase()} #${newPrinting.collector_number}`,
        'success'
      );

      setInspectedCard({
        ...newPrinting,
        deckCardId: targetDeckCardId,
        collectionCardId: targetCollectionCardId,
        binderId: targetBinderId,
        imageUrl: newImageUrl || (targetCard as any).imageUrl,
      } as any);

      if (newPrinting.id) {
        cardByIdCache.set(newPrinting.id.toLowerCase(), newPrinting);
      }
    }
  };

  // Top-level tab change handler:
  const handleTabChange = async (tab: 'decks' | 'collection' | 'search' | 'login') => {
    if (tab === 'decks') {
      setActiveDeck(null);
      setActiveTab('decks');
    } else if (tab === 'collection') {
      if (activeBinder && AuthService.isLoggedIn()) {
        await DeckService.flushPendingBinderSaves();
      }
      if (AuthService.isLoggedIn() && !DeckService.hasLoadedBindersFromDb() && !DeckService.isBindersLoading()) {
        DeckService.syncWithRemote();
      } else if (AuthService.isLoggedIn()) {
        void DeckService.refreshBindersQuietly();
      }
      setActiveBinder(null);
      setActiveTab('collection');
    } else {
      setActiveTab(tab);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-900/20 via-slate-950 to-slate-950 text-slate-100 font-sans flex flex-col selection:bg-fuchsia-500 selection:text-slate-950 overflow-x-hidden max-w-full w-full">
      {/* Navigation */}
      <Navbar
        binders={binders}
        isLoadingBinders={isLoadingBinders}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        decks={decks}
        collection={collectionCards}
        activeDeck={activeDeck}
        onSelectActiveDeck={(deck) => {
          scrollToTop();
          setActiveDeck(deck);
          setActiveTab('decks');
        }}
        user={user}
        onOpenAuth={(mode) => {
          setAuthModalMode(mode || 'login');
          setAuthModalReason(undefined);
          setAuthModalOpen(true);
        }}
        onLogout={handleLogout}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-[2560px] w-full mx-auto px-2 sm:px-3 lg:px-4 2xl:px-6 py-4 sm:py-6 overflow-x-hidden">
        {/* Dedicated Login Tab */}
        {activeTab === 'login' && (
          <Suspense fallback={<ViewLoadingFallback label="Loading sign in…" />}>
            <LoginPage
              onLoginSuccess={handleAuthSuccess}
              onNavigateHome={() => setActiveTab('decks')}
              reason={authModalReason}
            />
          </Suspense>
        )}

        {/* Decks Tab */}
        <div className={activeTab === 'decks' ? 'block' : 'hidden'}>
          {activeDeck ? (
            <Suspense fallback={<ViewLoadingFallback label="Loading deck builder…" />}>
              <DeckBuilder
                isActive={activeTab === 'decks'}
                deck={activeDeck}
                onBack={() => {
                  if (window.history.length > 1 && (window.history.state?.deckId || new URLSearchParams(window.location.search).has('deck'))) {
                    window.history.back();
                  } else {
                    setActiveDeck(null);
                  }
                }}
                onUpdateDeck={handleUpdateDeck}
                onSaveDeck={handleSaveDeck}
                onDeleteDeck={handleDeleteDeck}
                onOpenSearch={(category) => {
                  setSearchContext('deck');
                  if (category === 'partner') {
                    setSearchTargetCategory('commander');
                    setSearchPartnerMode(true);
                  } else {
                    if (category) setSearchTargetCategory(category);
                    setSearchPartnerMode(false);
                  }
                  setActiveTab('search');
                }}
                onSelectCard={(c, ctx) => {
                  setSearchContext(ctx || 'deck');
                  setInspectedCard(c);
                }}
                onCreateNewDeck={handleCreateNewDeckFromExisting}
                onImportAsNewDeck={handleImportAsNewDeck}
                onBatchImportCompleted={handleBatchImportCompleted}
                onToggleArchiveDeck={handleToggleArchiveDeck}
                onShowToast={showToast}
              />
            </Suspense>
          ) : (
            <DeckList
              isActive={activeTab === 'decks'}
              decks={decks}
              onSelectDeck={(d) => {
                scrollToTop();
                setActiveDeck(d);
              }}
              onCreateDeck={handleCreateDeck}
              onDuplicateDeck={handleDuplicateDeck}
              onDeleteDeck={handleDeleteDeck}
              onToggleArchiveDeck={handleToggleArchiveDeck}
              onUpdateDeckTags={handleUpdateDeckTags}
              onSaveDeck={handleSaveDeck}
              onImportDeck={handleImportAsNewDeck}
              onImportOverwriteDeck={handleImportOverwriteDeck}
              onBatchImportCompleted={handleBatchImportCompleted}
            />
          )}
        </div>

        {/* Collection Tab */}
        {activeTab === 'collection' && (
          activeBinder ? (
            <Suspense fallback={<ViewLoadingFallback label="Loading binder…" />}>
              <CollectionManager
                collection={collectionCards}
                binders={binders}
                activeBinder={activeBinder}
                onBackToBinders={() => {
                  scrollToTop();
                  setActiveBinder(null);
                  setActiveTab('collection');
                }}
                onSelectBinder={(b) => {
                  scrollToTop();
                  setActiveBinder(b);
                }}
                onCreateBinder={handleCreateBinder}
                onRenameBinder={handleRenameBinder}
                onDeleteBinder={handleDeleteBinder}
                activeDeck={activeDeck}
                onUpdateCollectionCard={handleUpdateCollectionCard}
                onToggleCardFoil={handleToggleCardFoil}
                onDeleteCollectionCard={handleDeleteCollectionCard}
                onAddCardToDeck={handleAddCollectionItemToDeck}
                onOpenSearch={() => {
                  setSearchContext('binder');
                  setActiveTab('search');
                }}
                onSelectCard={(c) => setInspectedCard(c)}
                onOpenScanner={() => setIsScannerOpen(true)}
                onAddCardToBinder={async (card, isFoil, quantity = 1) => {
                  await handleAddCardToCollection(card, quantity, isFoil, 'NM', undefined, activeBinder?.id, true);
                }}
                onRemoveCardFromBinder={async (card, isFoil, quantity = 1) => {
                  await handleDeleteCardFromBinder(card, isFoil, quantity, activeBinder?.id, true);
                }}
              />
            </Suspense>
          ) : (
            <BinderList 
              binders={binders}
              isLoading={isLoadingBinders}
              onSelectBinder={(b) => {
                scrollToTop();
                setActiveBinder(b);
              }}
              onCreateBinder={handleCreateBinder}
              onRenameBinder={handleRenameBinder}
              onDeleteBinder={handleDeleteBinder}
            />
          )
        )}

        {/* Card Search Database Tab */}
        {hasVisitedSearch && (
          <div className={activeTab === 'search' ? 'block' : 'hidden'}>
            <Suspense fallback={<ViewLoadingFallback label="Loading card search…" />}>
              <CardSearchView
                isActive={activeTab === 'search'}
                initialTargetCategory={searchTargetCategory}
                initialPartnerMode={searchPartnerMode}
                onResetPartnerSearchRequest={() => setSearchPartnerMode(false)}
                searchContext={searchContext}
                onSetSearchContext={(ctx) => setSearchContext(ctx)}
                activeDeck={activeDeck}
                onUpdateDeck={handleUpdateDeck}
                activeBinder={activeBinder}
                binders={binders}
                onSelectBinder={(b) => setActiveBinder(b)}
                onCreateBinder={handleCreateBinder}
                onSelectCard={(c) => setInspectedCard(c)}
                onQuickAddToDeck={(card, category, isFoil) => {
                  const effectiveFoil = isFoil !== undefined
                    ? isFoil
                    : (!cardCanBeNonfoil(card) && cardCanBeFoil(card));
                  handleAddCardToDeck(card, category, 1, effectiveFoil, true);
                }}
                onQuickRemoveFromDeck={(card, category) => handleQuickRemoveFromDeck(card, category)}
                onQuickAddToCollection={(card, isFoil) => handleAddCardToCollection(card, 1, isFoil || false, 'NM', undefined, undefined, true)}
                onQuickRemoveFromCollection={(card, isFoil) => handleDeleteCardFromBinder(card, isFoil || false, 1, undefined, true)}
                onReturnToDeck={() => setActiveTab('decks')}
                onReturnToBinder={() => setActiveTab('collection')}
              />
            </Suspense>
          </div>
        )}
      </main>

      {/* Mobile Card Scanner Modal */}
      {isScannerOpen && (
        <Suspense fallback={null}>
          <CardScannerModal
            isOpen={isScannerOpen}
            onClose={() => setIsScannerOpen(false)}
            isPaused={Boolean(inspectedCard || authModalOpen)}
            binders={binders}
            activeBinder={activeBinder}
            onAddCardToBinder={async (card, qty, isFoil, targetBinderId) => {
              await handleAddCardToCollection(card, qty, isFoil, 'NM', undefined, targetBinderId);
            }}
            onUpdateCardInBinder={handleUpdateCardInBinder}
            onDeleteCardFromBinder={handleDeleteCardFromBinder}
          />
        </Suspense>
      )}

      {/* Card Detail Modal */}
      {inspectedCard && (
        <Suspense fallback={null}>
          <CardDetailModal
            card={inspectedCard}
            isOpen={Boolean(inspectedCard)}
            onClose={() => setInspectedCard(null)}
            searchContext={searchContext}
            activeDeck={activeDeck}
            binders={binders}
            activeBinder={activeBinder}
            onSelectBinder={(b) => setActiveBinder(b)}
            onAddCardToDeck={(card, category, qty, foil) => {
              handleAddCardToDeck(card, category, qty, foil);
            }}
            onAddCardToCollection={(card, qty, foil, cond, price) => {
              handleAddCardToCollection(card, qty, foil, cond, price);
            }}
            onUpdateCardPrinting={(targetCard, newPrinting) => {
              handleUpdateCardPrinting(targetCard, newPrinting);
            }}
            onToggleCardFoil={handleToggleCardFoil}
            onDeleteCollectionCard={handleDeleteCollectionCard}
          />
        </Suspense>
      )}

      {/* Auth Modal (Sign In / Register / Change Password) */}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal
            isOpen={authModalOpen}
            initialMode={authModalMode}
            reason={authModalReason}
            onClose={() => {
              setAuthModalOpen(false);
              setPendingAction(null);
              setAuthModalReason(undefined);
            }}
            onSuccess={handleAuthSuccess}
          />
        </Suspense>
      )}

      {/* Global Interactive Notification Toast */}
      {globalToast && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md animate-in fade-in slide-in-from-bottom-5 duration-200">
          <div
            className={`flex items-center gap-3 px-4 py-3 rounded-xl shadow-2xl border backdrop-blur-md ${
              globalToast.type === 'info'
                ? 'bg-slate-900/95 border-fuchsia-500/50 text-slate-100'
                : 'bg-slate-900/95 border-emerald-500/50 text-slate-100'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                globalToast.type === 'info' ? 'bg-fuchsia-400' : 'bg-emerald-400'
              }`}
            />
            <p className="text-xs font-medium leading-relaxed">{globalToast.message}</p>
            {globalToast.actionLabel && globalToast.onAction && (
              <button
                onClick={() => {
                  globalToast.onAction?.();
                  setGlobalToast(null);
                }}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-fuchsia-500 hover:bg-fuchsia-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer shadow-sm"
              >
                {globalToast.actionLabel}
              </button>
            )}
            <button
              onClick={() => setGlobalToast(null)}
              className="text-slate-400 hover:text-white text-xs ml-1 shrink-0 p-1"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
