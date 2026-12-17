import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ConfirmModal } from './ConfirmModal';
import { Bookmark, Search, FolderPlus, Trash2, X, ExternalLink, Upload, Pencil, Check, Loader2 } from 'lucide-react';
import { Binder } from '../types/mtg';
import { BinderImportModal } from './BinderImportModal';
import { ScrollToTopButton } from './ScrollToTopButton';
import { scrollToTop } from '../utils/scrollUtils';

interface BinderListProps {
  binders: Binder[];
  isLoading?: boolean;
  onSelectBinder: (binder: Binder) => void;
  onCreateBinder: (name: string, description?: string) => void;
  onRenameBinder?: (binderId: string, newName: string) => Promise<void> | void;
  onDeleteBinder: (binderId: string) => void;
}

export const BinderList: React.FC<BinderListProps> = ({
  binders,
  isLoading = false,
  onSelectBinder,
  onCreateBinder,
  onRenameBinder,
  onDeleteBinder,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [renamingBinderId, setRenamingBinderId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  useBodyScrollLock(showCreateModal || showImportModal);
  const [newBinderName, setNewBinderName] = useState('');
  const [newBinderDesc, setNewBinderDesc] = useState('');
  const [confirmState, setConfirmState] = useState<{isOpen: boolean, title: string, message: string, onConfirm: () => void}>({isOpen: false, title: '', message: '', onConfirm: () => {}});

  const safeBinders = useMemo(() => (Array.isArray(binders) ? binders.filter(Boolean) : []), [binders]);

  const filteredBinders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return safeBinders
      .filter((b) => !q || (typeof b.name === 'string' ? b.name : '').toLowerCase().includes(q))
      .sort((a, b) => (typeof a.name === 'string' ? a.name : '').localeCompare(typeof b.name === 'string' ? b.name : '', undefined, { sensitivity: 'base', numeric: true }));
  }, [safeBinders, searchQuery]);

  useEffect(() => {
    if (isLoading) return;
    console.log(`[BinderList] 📁 State check: ${safeBinders.length} total binder(s), ${filteredBinders.length} matching filter.`, {
      totalBinders: safeBinders.length,
      filteredBinders: filteredBinders.length,
      searchQuery,
      binderSummaries: safeBinders.map(b => ({ id: b.id, name: b.name, cardCount: b.cards?.length || 0 })),
    });
    if (safeBinders.length === 0) {
      console.warn('[BinderList] ⚠️ Showing "No binders found": binders prop array is empty.');
    } else if (filteredBinders.length === 0) {
      console.warn(`[BinderList] ⚠️ Showing "No binders found": all ${safeBinders.length} binder(s) were filtered out by search query "${searchQuery}".`);
    }
  }, [safeBinders, filteredBinders.length, searchQuery, isLoading]);

  const startRenaming = (binder: Binder, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setRenamingBinderId(binder.id);
    setRenameValue(binder.name);
    setTimeout(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }, 0);
  };

  const cancelRenaming = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setRenamingBinderId(null);
    setRenameValue('');
  };

  const commitRenaming = async (binder: Binder, e?: React.FormEvent | React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    const trimmed = renameValue.trim();
    setRenamingBinderId(null);
    if (!trimmed || trimmed === binder.name || !onRenameBinder) return;
    await onRenameBinder(binder.id, trimmed);
  };

  return (
    <div className="space-y-6">
      {/* Search and Action Bar */}
      <div className="flex flex-col sm:flex-row gap-4 justify-between items-center bg-slate-900/90 border border-slate-800 p-4 rounded-2xl shadow-xl backdrop-blur-sm">
        <div className="relative w-full sm:max-w-md">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search className="h-4 w-4 text-slate-500" />
          </div>
          <input
            type="text"
            placeholder="Search binders..."
            className="block w-full pl-9 pr-3 py-2 border border-slate-800 rounded-xl bg-slate-950 text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 focus:border-emerald-500 transition-all text-sm"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => setShowImportModal(true)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-750 border border-slate-700 hover:border-emerald-500/50 text-slate-200 hover:text-white rounded-xl text-sm font-bold shadow-md transition-all cursor-pointer"
            title="Import collection from CSV or text file"
          >
            <Upload className="w-4 h-4 text-emerald-400" />
            Import CSV
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-sm font-bold shadow-lg shadow-emerald-500/20 hover:shadow-emerald-500/40 transition-all cursor-pointer"
          >
            <FolderPlus className="w-4 h-4" />
            New Binder
          </button>
        </div>
      </div>

      {isLoading && binders.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 bg-slate-900/50 border border-slate-800 rounded-2xl">
          <Loader2 className="w-8 h-8 text-emerald-400 animate-spin mb-3" />
          <h3 className="text-base font-bold text-slate-300">Loading binders...</h3>
          <p className="text-xs text-slate-500 mt-1">Fetching your binders from the database.</p>
        </div>
      ) : filteredBinders.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {filteredBinders.map((binder) => {
            const isRenaming = renamingBinderId === binder.id;
            return (
              <div
                key={binder.id}
                onClick={(e) => {
                  if (isRenaming) return;
                  if (e.ctrlKey || e.metaKey) {
                    window.open(`?binder=${encodeURIComponent(binder.id)}`, '_blank');
                    return;
                  }
                  onSelectBinder(binder);
                }}
                onAuxClick={(e) => {
                  if (isRenaming) return;
                  if (e.button === 1) {
                    e.preventDefault();
                    window.open(`?binder=${encodeURIComponent(binder.id)}`, '_blank');
                  }
                }}
                className="group p-5 bg-slate-900 border border-slate-800 hover:border-emerald-500/60 rounded-2xl shadow-xl transition-all duration-200 hover:-translate-y-1 cursor-pointer flex flex-col justify-between relative"
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 shadow-inner">
                    <Bookmark className="w-6 h-6 text-emerald-500" />
                  </div>
                  <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity">
                    {onRenameBinder && !isRenaming && (
                      <button
                        type="button"
                        onClick={(e) => startRenaming(binder, e)}
                        className="p-1.5 rounded-md bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-emerald-400 transition-colors cursor-pointer"
                        title="Rename Binder"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                    <a
                      href={`?binder=${encodeURIComponent(binder.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="p-1.5 rounded-md bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-sky-300 transition-colors inline-flex items-center justify-center cursor-pointer"
                      title="Open binder in new tab"
                    >
                      <ExternalLink className="w-4 h-4" />
                    </a>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmState({
                          isOpen: true,
                          title: 'Delete Binder',
                          message: `Are you sure you want to delete the binder "${binder.name}"? Cards within the binder will remain in your collection.`,
                          onConfirm: () => onDeleteBinder(binder.id)
                        });
                      }}
                      className="p-1.5 rounded-md bg-slate-800 text-slate-400 hover:bg-rose-900/40 hover:text-rose-400 transition-colors"
                      title="Delete Binder"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div>
                  {isRenaming ? (
                    <form
                      onSubmit={(e) => commitRenaming(binder, e)}
                      onClick={(e) => e.stopPropagation()}
                      className="space-y-2"
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          ref={renameInputRef}
                          type="text"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              setRenamingBinderId(null);
                              setRenameValue('');
                            }
                          }}
                          className="w-full px-2.5 py-1.5 bg-slate-950 border border-emerald-500/70 rounded-lg text-sm font-bold text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                          placeholder="Binder name..."
                          aria-label="Rename binder"
                        />
                        <button
                          type="submit"
                          disabled={!renameValue.trim()}
                          className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer shrink-0"
                          title="Save name (Enter)"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={cancelRenaming}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer shrink-0"
                          title="Cancel (Esc)"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-xs text-slate-500 line-clamp-2 min-h-[32px]">{binder.description || 'No description'}</p>
                    </form>
                  ) : (
                    <a
                      href={`?binder=${encodeURIComponent(binder.id)}`}
                      onClick={(e) => {
                        if (!e.ctrlKey && !e.metaKey && e.button === 0) {
                          e.preventDefault();
                          e.stopPropagation();
                          scrollToTop();
                          onSelectBinder(binder);
                        }
                      }}
                      className="block text-left"
                    >
                      <h3 className="text-lg font-bold text-slate-100 group-hover:text-emerald-400 transition-colors line-clamp-1">{binder.name}</h3>
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2 min-h-[32px]">{binder.description || 'No description'}</p>
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center p-12 bg-slate-900/50 border border-slate-800 border-dashed rounded-2xl">
          <Bookmark className="w-12 h-12 text-slate-700 mb-4" />
          <h3 className="text-lg font-bold text-slate-400">No binders found</h3>
          <p className="text-sm text-slate-500 mt-1 text-center max-w-sm">
            {searchQuery ? "Try adjusting your search terms." : "Create your first binder to organize your collection!"}
          </p>
        </div>
      )}

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between p-4 border-b border-slate-800 bg-slate-950/50">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <FolderPlus className="w-5 h-5 text-emerald-400" />
                Create New Binder
              </h3>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-white transition-colors p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newBinderName.trim()) return;
                onCreateBinder(newBinderName.trim(), newBinderDesc.trim());
                setNewBinderName('');
                setNewBinderDesc('');
                setShowCreateModal(false);
              }}
              className="p-5 space-y-4"
            >
              <div>
                <label className="block text-xs font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Binder Name</label>
                <input
                  type="text"
                  required
                  value={newBinderName}
                  onChange={(e) => setNewBinderName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all text-sm"
                  placeholder="e.g., Rare Trades"
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Description (Optional)</label>
                <textarea
                  value={newBinderDesc}
                  onChange={(e) => setNewBinderDesc(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all text-sm min-h-[80px] resize-none"
                  placeholder="What goes in this binder?"
                />
              </div>
              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="flex-1 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-sm font-bold transition-all"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newBinderName.trim()}
                  className="flex-1 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:hover:bg-emerald-600 text-white rounded-xl text-sm font-bold shadow-lg shadow-emerald-500/20 transition-all"
                >
                  Create Binder
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={confirmState.isOpen}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={() => {
          confirmState.onConfirm();
          setConfirmState(prev => ({ ...prev, isOpen: false }));
        }}
        onCancel={() => setConfirmState(prev => ({ ...prev, isOpen: false }))}
      />

      <BinderImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        existingBinders={binders}
        onImportComplete={(importedBinder) => {
          onSelectBinder(importedBinder);
        }}
      />

      {/* Floating Go to Top Button */}
      <ScrollToTopButton />
    </div>
  );
};
