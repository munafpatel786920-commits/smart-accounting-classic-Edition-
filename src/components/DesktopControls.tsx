import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Plus, Search } from 'lucide-react';
import type { ScreenId } from '../types/accounting';
import { matchesCharKey } from '../utils/keyboard';

export interface AutocompleteOption {
  value: string;
  label: string;
  sublabel?: string;
  rightText?: string;
  rightTextTone?: 'positive' | 'negative' | 'warning' | 'muted';
  keywords?: string;
}

interface AutocompleteSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: AutocompleteOption[];
  placeholder?: string;
  emptyLabel?: string;
  className?: string;
  buttonClassName?: string;
  compact?: boolean;
  disabled?: boolean;
  createLabel?: string;
  onCreateNew?: () => void;
  headerLeft?: string;
  headerRight?: string;
  showSelectedRight?: boolean;
  dataAttrs?: Record<string, string | number | boolean | undefined>;
  onKeyDownAfterSelect?: () => void;
  browseLabel?: string;
  onBrowseAll?: () => void;
}

function toneClass(tone?: AutocompleteOption['rightTextTone'], active?: boolean): string {
  if (active) {
    if (tone === 'negative') return 'text-red-200';
    if (tone === 'warning') return 'text-amber-200';
    return 'text-[#5eead4]';
  }
  switch (tone) {
    case 'positive':
      return 'text-[var(--sa-success)]';
    case 'negative':
      return 'text-[var(--sa-danger)]';
    case 'warning':
      return 'text-amber-700 dark:text-amber-400';
    case 'muted':
    default:
      return 'text-[var(--sa-muted)]';
  }
}

/**
 * Keyboard + mouse searchable dropdown combobox for high-speed desktop data entry.
 * Renders its popup list via a portal so it is never clipped inside scrollable tables.
 * Supports typing to filter, ArrowUp/ArrowDown, Enter to select, Escape to close, Tab to move on.
 */
export function AutocompleteSelect({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  emptyLabel = 'No matching entries',
  className = '',
  buttonClassName = '',
  compact = false,
  disabled = false,
  createLabel,
  onCreateNew,
  headerLeft,
  headerRight,
  showSelectedRight = true,
  dataAttrs = {},
  onKeyDownAfterSelect,
  browseLabel,
  onBrowseAll,
}: AutocompleteSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [menuPos, setMenuPos] = useState<{
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    listMaxHeight: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
        (o.keywords && o.keywords.toLowerCase().includes(q))
    );
  }, [options, query]);

  useEffect(() => {
    if (highlightIdx >= filtered.length) {
      setHighlightIdx(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, highlightIdx]);

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const minW = Math.min(Math.max(rect.width, headerRight ? 340 : 280), vw - 16);
    let left = rect.left;
    if (left + minW > vw - 8) {
      left = Math.max(8, vw - minW - 8);
    }
    const spaceBelow = vh - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const chromeHeight = 42 + (headerLeft || headerRight ? 26 : 0) + (onCreateNew ? 34 : 0);
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    const avail = openUp ? spaceAbove : spaceBelow;
    const listMaxHeight = Math.max(110, Math.min(260, avail - chromeHeight));

    setMenuPos(
      openUp
        ? { left, width: minW, bottom: vh - rect.top + 2, listMaxHeight }
        : { left, width: minW, top: rect.bottom + 2, listMaxHeight }
    );
  }, [headerLeft, headerRight, onCreateNew]);

  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
    const onResize = () => updateMenuPosition();
    const onForceClose = () => setOpen(false);
    const onScroll = (ev: Event) => {
      if (menuRef.current && ev.target instanceof Node && menuRef.current.contains(ev.target)) {
        return;
      }
      updateMenuPosition();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('sa-close-autocompletes', onForceClose);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('sa-close-autocompletes', onForceClose);
    };
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-ac-idx="${highlightIdx}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  }, [highlightIdx, open, filtered.length]);

  const openMenu = (initialChar = '') => {
    if (disabled) return;
    setOpen(true);
    setQuery(initialChar);
    const currentIdx = initialChar
      ? 0
      : Math.max(0, options.findIndex((o) => o.value === value));
    setHighlightIdx(currentIdx);
    window.setTimeout(() => {
      searchRef.current?.focus();
    }, 10);
  };

  const commitPick = (val: string) => {
    onChange(val);
    setOpen(false);
    setQuery('');
    window.setTimeout(() => {
      if (onKeyDownAfterSelect) {
        onKeyDownAfterSelect();
      } else {
        triggerRef.current?.focus();
      }
    }, 0);
  };

  const extraAttrs: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(dataAttrs)) {
    if (v !== undefined) extraAttrs[k] = v;
  }

  return (
    <div
      ref={rootRef}
      className={`relative ${open ? 'sa-autocomplete-open' : ''} ${className}`}
    >
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-enter-nav={open ? 'false' : 'true'}
        {...extraAttrs}
        onClick={() => (open ? setOpen(false) : openMenu(''))}
        onKeyDown={(e) => {
          if (disabled) return;
          if (onCreateNew && e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e.nativeEvent, 'c')) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            onCreateNew();
            return;
          }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            openMenu('');
          } else if (e.key === 'Enter') {
            if (!value) {
              e.preventDefault();
              e.stopPropagation();
              openMenu('');
            }
          } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            openMenu(e.key);
          }
        }}
        className={`sa-ac-trigger w-full flex items-center justify-between gap-2 text-left bg-[var(--sa-surface)] border border-[var(--sa-border)] rounded-[1px] text-[var(--sa-text)] hover:border-[var(--sa-border-strong)] focus:border-[var(--sa-select-border)] focus:bg-[var(--sa-select-bg)]/40 disabled:opacity-50 ${
          compact ? 'min-h-[28px] px-2 py-0.5 text-[13.5px]' : 'min-h-[30px] px-2 py-0.5 text-[14px]'
        } ${buttonClassName}`}
      >
        <span className={`truncate ${selected ? 'font-medium text-[var(--sa-text)]' : 'text-[var(--sa-muted)]'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {showSelectedRight && selected?.rightText && (
            <span
              className={`font-mono text-[12px] font-semibold tabular-nums ${toneClass(
                selected.rightTextTone,
                false
              )}`}
            >
              {selected.rightText}
            </span>
          )}
          <ChevronDown className="w-3.5 h-3.5 text-[var(--sa-muted)]" />
        </span>
      </button>

      {open &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              top: menuPos.top !== undefined ? `${menuPos.top}px` : undefined,
              bottom: menuPos.bottom !== undefined ? `${menuPos.bottom}px` : undefined,
              zIndex: 200,
            }}
            className="sa-autocomplete-open bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[2px] shadow-lg overflow-hidden"
            onKeyDown={(e) => {
              if (onCreateNew && e.altKey && !e.ctrlKey && !e.metaKey && matchesCharKey(e.nativeEvent, 'c')) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
                onCreateNew();
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
                triggerRef.current?.focus();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                setHighlightIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                setHighlightIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                const target = filtered[highlightIdx];
                if (target) {
                  commitPick(target.value);
                } else if (onCreateNew) {
                  setOpen(false);
                  onCreateNew();
                }
              } else if (e.key === 'Tab') {
                setOpen(false);
              }
            }}
          >
            <div className="p-1.5 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)] flex items-center gap-1.5">
              <Search className="w-3.5 h-3.5 text-[var(--sa-muted)] shrink-0" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setHighlightIdx(0);
                }}
                placeholder="Type to filter..."
                className="w-full bg-transparent text-[13.5px] font-semibold text-[var(--sa-text)] caret-[var(--sa-accent)] outline-none"
              />
            </div>

            {(headerLeft || headerRight) && (
              <div className="px-2.5 py-1 border-b border-[var(--sa-border)] bg-[var(--sa-surface-alt)]/70 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-[var(--sa-muted)]">
                <span>{headerLeft || 'Name'}</span>
                <span>{headerRight || ''}</span>
              </div>
            )}

            <div
              ref={listRef}
              style={{ maxHeight: `${menuPos.listMaxHeight}px` }}
              className="overflow-y-auto divide-y divide-[var(--sa-border)]/40"
            >
              {filtered.length === 0 ? (
                <div className="px-3 py-2.5 text-[13px] text-[var(--sa-muted)]">{emptyLabel}</div>
              ) : (
                filtered.map((opt, idx) => {
                  const active = idx === highlightIdx;
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={`${opt.value}_${idx}`}
                      data-ac-idx={idx}
                      type="button"
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => commitPick(opt.value)}
                      className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-3 text-[13.5px] cursor-pointer transition-colors duration-75 ${
                        active
                          ? 'bg-[#152c4e] dark:bg-[#0f766e] text-white font-semibold'
                          : isSelected
                          ? 'bg-[#dbeafe] dark:bg-[#1d3557] text-[#0f294d] dark:text-white font-semibold border-l-[3px] border-l-[#152c4e] dark:border-l-[#2dd4bf]'
                          : 'hover:bg-[var(--sa-surface-hover)] text-[var(--sa-text)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className={`truncate ${active || isSelected ? 'font-semibold' : 'font-medium'}`}>
                          {opt.label}
                        </div>
                        {opt.sublabel && (
                          <div
                            className={`truncate text-[11.5px] ${
                              active ? 'text-slate-200 dark:text-teal-100' : 'text-[var(--sa-muted)]'
                            }`}
                          >
                            {opt.sublabel}
                          </div>
                        )}
                      </div>
                      {opt.rightText && (
                        <span
                          className={`font-mono text-[12px] font-semibold tabular-nums shrink-0 ${toneClass(
                            opt.rightTextTone,
                            active
                          )}`}
                        >
                          {opt.rightText}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {(onCreateNew || onBrowseAll) && (
              <div className="flex items-stretch border-t border-[var(--sa-border)] bg-[var(--sa-surface-alt)] divide-x divide-[var(--sa-border)]">
                {onCreateNew && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onCreateNew();
                    }}
                    className="flex-1 px-2.5 py-1.5 text-left hover:bg-[var(--sa-select-bg)] text-[12.5px] font-semibold text-[var(--sa-navy)] dark:text-[var(--sa-accent-text)] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{createLabel || 'Create New'}</span>
                  </button>
                )}
                {onBrowseAll && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onBrowseAll();
                    }}
                    className="px-2.5 py-1.5 text-left hover:bg-[var(--sa-select-bg)] text-[12.5px] font-semibold text-[var(--sa-accent-text)] flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Search className="w-3.5 h-3.5 shrink-0" />
                    <span>{browseLabel || 'Browse All'}</span>
                  </button>
                )}
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

interface DesktopContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function DesktopContextMenu({ x, y, items, onClose }: DesktopContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [activeIdx, setActiveIdx] = useState(() => items.findIndex((i) => !i.disabled));

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => {
          let next = i + 1;
          while (next < items.length && items[next].disabled) next++;
          return next < items.length ? next : i;
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => {
          let prev = i - 1;
          while (prev >= 0 && items[prev].disabled) prev--;
          return prev >= 0 ? prev : i;
        });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const picked = items[activeIdx];
        if (picked && !picked.disabled) {
          picked.onSelect();
          onClose();
        }
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [items, activeIdx, onClose]);

  const left = typeof window !== 'undefined' ? Math.min(x, window.innerWidth - 230) : x;
  const top = typeof window !== 'undefined' ? Math.min(y, window.innerHeight - items.length * 34 - 24) : y;

  return (
    <div
      ref={menuRef}
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      className="fixed z-50 w-56 bg-[var(--sa-surface)] border border-[var(--sa-border-strong)] rounded-[3px] shadow-md py-1 no-print"
      role="menu"
    >
      {items.map((item, idx) => (
        <React.Fragment key={item.id}>
          {item.dividerBefore && <div className="my-1 border-t border-[var(--sa-border)]" />}
          <button
            type="button"
            disabled={item.disabled}
            onMouseEnter={() => setActiveIdx(idx)}
            onClick={() => {
              if (item.disabled) return;
              item.onSelect();
              onClose();
            }}
            className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-[13.5px] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              activeIdx === idx
                ? `bg-[#152c4e] dark:bg-[#0f766e] ${item.danger ? 'text-red-200' : 'text-white'}`
                : `hover:bg-[var(--sa-surface-hover)] ${item.danger ? 'text-[var(--sa-danger)]' : 'text-[var(--sa-text)]'}`
            }`}
          >
            <span className="truncate font-medium">{item.label}</span>
            {item.shortcut && (
              <span
                className={`font-mono text-[11px] shrink-0 ${
                  activeIdx === idx ? 'text-[#5eead4]' : 'text-[var(--sa-muted)]'
                }`}
              >
                {item.shortcut}
              </span>
            )}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

interface SortableThProps {
  label: string;
  sortKey: string;
  activeSortKey: string;
  sortDir: 'asc' | 'desc';
  onSort: (key: string) => void;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

export function SortableTh({
  label,
  sortKey,
  activeSortKey,
  sortDir,
  onSort,
  align = 'left',
  className = '',
}: SortableThProps) {
  const isActive = activeSortKey === sortKey;
  return (
    <th
      onClick={() => onSort(sortKey)}
      className={`px-3 py-2 font-bold select-none cursor-pointer hover:bg-white/10 transition-colors ${
        align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'
      } ${className}`}
      title={`Sort by ${label}`}
    >
      <span
        className={`inline-flex items-center gap-1 ${
          align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'
        }`}
      >
        <span>{label}</span>
        {isActive ? (
          sortDir === 'asc' ? (
            <ArrowUp className="w-3.5 h-3.5 text-[#5eead4] shrink-0" />
          ) : (
            <ArrowDown className="w-3.5 h-3.5 text-[#5eead4] shrink-0" />
          )
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" />
        )}
      </span>
    </th>
  );
}

export interface RecentReportEntry {
  screen: ScreenId;
  title: string;
  openedAt: string;
}

const RECENT_REPORTS_KEY = 'sa_recent_reports_v1';

export function trackRecentReport(screen: ScreenId, title: string): void {
  try {
    const existing = loadRecentReports().filter((r) => r.screen !== screen);
    const updated: RecentReportEntry[] = [
      { screen, title, openedAt: new Date().toISOString() },
      ...existing,
    ].slice(0, 8);
    localStorage.setItem(RECENT_REPORTS_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage failures
  }
}

export function loadRecentReports(): RecentReportEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RecentReportEntry[]) : [];
  } catch {
    return [];
  }
}
