/**
 * Keyboard navigation utilities for Smart Classic Workspace.
 */

export function matchesCharKey(e: KeyboardEvent, char: string): boolean {
  const lower = char.toLowerCase();
  const code =
    char >= '0' && char <= '9'
      ? `Digit${char}`
      : `Key${char.toUpperCase()}`;
  return e.key.toLowerCase() === lower || e.code === code;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Advances focus to the next enabled input/select/textarea/combobox inside `container`
 * when pressing Enter for rapid keyboard-first data entry.
 */
export function moveFocusNextOnEnter(
  e: KeyboardEvent,
  container: HTMLElement | null
): boolean {
  if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  const target = e.target;
  if (!(target instanceof HTMLElement) || !container) return false;
  const tag = target.tagName;

  // Allow dedicated comboboxes & buttons to handle Enter themselves unless marked as focus-field
  if ((tag === 'BUTTON' || tag === 'A') && target.dataset.enterNav !== 'true') return false;
  if (target.closest('.sa-autocomplete-open')) return false;
  if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA' && target.dataset.enterNav !== 'true') return false;

  const selectors = [
    'input:not([type="hidden"]):not(:disabled):not([readonly])',
    'select:not(:disabled)',
    'textarea:not(:disabled):not([readonly])',
    'button[data-enter-nav="true"]:not(:disabled)',
  ].join(', ');

  const all = Array.from(container.querySelectorAll<HTMLElement>(selectors)).filter(
    (el) => el.offsetParent !== null && !el.closest('.no-enter-nav')
  );

  const idx = all.indexOf(target);
  if (idx === -1) return false;

  const next = all[idx + 1];
  if (!next) return false;

  e.preventDefault();
  e.stopPropagation();
  next.focus();
  if (next instanceof HTMLInputElement && next.type !== 'checkbox' && next.type !== 'radio' && next.type !== 'date') {
    next.select();
  }
  return true;
}

/**
 * Advances focus directly from `fromEl` to the next visible enabled field inside `container`.
 */
export function focusNextFieldFrom(
  fromEl: HTMLElement | null,
  container: HTMLElement | null
): boolean {
  if (!fromEl || !container) return false;
  const selectors = [
    'input:not([type="hidden"]):not(:disabled):not([readonly])',
    'select:not(:disabled)',
    'textarea:not(:disabled):not([readonly])',
    'button[data-enter-nav="true"]:not(:disabled)',
  ].join(', ');

  const all = Array.from(container.querySelectorAll<HTMLElement>(selectors)).filter(
    (el) => el.offsetParent !== null && !el.closest('.no-enter-nav')
  );

  const idx = all.indexOf(fromEl);
  if (idx === -1) return false;

  const next = all[idx + 1];
  if (!next) return false;

  next.focus();
  if (next instanceof HTMLInputElement && next.type !== 'checkbox' && next.type !== 'radio' && next.type !== 'date') {
    next.select();
  }
  return true;
}

export function focusSearchField(): boolean {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>('[data-sa-search="true"], [data-ca-search="true"]'));
  const el = candidates.find((c) => c.offsetParent !== null);
  if (el) {
    el.focus();
    if (el instanceof HTMLInputElement) el.select();
    return true;
  }
  return false;
}
