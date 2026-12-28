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

interface KeyboardLockNavigator extends Navigator {
  keyboard?: {
    lock?: (keyCodes?: string[]) => Promise<void>;
    unlock?: () => void;
  };
}

let workspaceFullscreen = false;
let autoFullscreenInit = false;
let userExitedFullscreen = false;
let firstGestureListenersAttached = false;
const fullscreenListeners = new Set<() => void>();
let nativeFsListenerAttached = false;

function notifyFullscreenChange(): void {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('sa-workspace-fullscreen', workspaceFullscreen);
  }
  fullscreenListeners.forEach((cb) => cb());
}

export function isAppFullscreen(): boolean {
  if (typeof document === 'undefined') return workspaceFullscreen;
  return Boolean(document.fullscreenElement);
}

/**
 * Locks the Escape key via the Keyboard Lock API while in fullscreen (supported in Chrome/Edge)
 * so pressing Esc inside menus or screens navigates back instead of cancelling fullscreen.
 */
export async function lockEscapeInFullscreen(): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (!document.fullscreenElement) return false;
  const kb = (navigator as KeyboardLockNavigator).keyboard;
  if (typeof kb?.lock !== 'function') return false;
  try {
    await kb.lock(['Escape']);
    return true;
  } catch {
    return false;
  }
}

export function unlockEscapeLock(): void {
  if (typeof navigator === 'undefined') return;
  const kb = (navigator as KeyboardLockNavigator).keyboard;
  try {
    kb?.unlock?.();
  } catch {
    // ignore
  }
}

function attachNativeFullscreenListener(): void {
  if (typeof document === 'undefined' || nativeFsListenerAttached) return;
  nativeFsListenerAttached = true;
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) {
      void lockEscapeInFullscreen();
    } else {
      unlockEscapeLock();
    }
    notifyFullscreenChange();
  });
}

export function subscribeAppFullscreen(cb: () => void): () => void {
  fullscreenListeners.add(cb);
  attachNativeFullscreenListener();
  return () => {
    fullscreenListeners.delete(cb);
  };
}

export async function enterAppFullscreen(): Promise<void> {
  userExitedFullscreen = false;
  workspaceFullscreen = true;
  if (typeof document !== 'undefined' && typeof document.documentElement.requestFullscreen === 'function') {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      await lockEscapeInFullscreen();
      notifyFullscreenChange();
      return;
    } catch {
      // Native fullscreen may be blocked by browser/iframe policy; keep edge-to-edge workspace fullscreen active.
    }
  }
  notifyFullscreenChange();
}

export async function exitAppFullscreen(): Promise<void> {
  userExitedFullscreen = true;
  unlockEscapeLock();
  if (typeof document !== 'undefined' && document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
  }
  notifyFullscreenChange();
}

/**
 * Automatically starts the app in edge-to-edge workspace fullscreen (like TallyPrime)
 * and enters native browser fullscreen on load (if allowed) or on the very first user gesture.
 */
export function initAutoFullscreen(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || autoFullscreenInit) return;
  autoFullscreenInit = true;
  workspaceFullscreen = true;
  attachNativeFullscreenListener();
  notifyFullscreenChange();

  // Attempt native fullscreen immediately (works in kiosk/standalone/permissive contexts).
  if (
    document.fullscreenEnabled &&
    typeof document.documentElement.requestFullscreen === 'function' &&
    !document.fullscreenElement
  ) {
    document.documentElement
      .requestFullscreen()
      .then(() => lockEscapeInFullscreen())
      .catch(() => {
        // Expected in standard browsers until a user click/keypress.
      });
  }

  if (firstGestureListenersAttached || !document.fullscreenEnabled) return;
  firstGestureListenersAttached = true;

  const cleanup = () => {
    window.removeEventListener('click', onFirstGesture, true);
    window.removeEventListener('touchend', onFirstGesture, true);
    window.removeEventListener('keydown', onFirstGesture, true);
  };

  let gestureAttempts = 0;

  const onFirstGesture = (e: Event) => {
    if (userExitedFullscreen || document.fullscreenElement || !document.fullscreenEnabled) {
      cleanup();
      return;
    }
    const target = e.target as HTMLElement | null;
    // Skip if user clicked the fullscreen toggle button or an external link.
    if (target?.closest?.('[data-fullscreen-toggle="true"], a[target="_blank"]')) {
      cleanup();
      return;
    }
    if (e instanceof KeyboardEvent && (e.key === 'Escape' || e.key === 'F11')) {
      return;
    }
    if (typeof document.documentElement.requestFullscreen !== 'function') {
      cleanup();
      return;
    }
    gestureAttempts += 1;
    document.documentElement
      .requestFullscreen()
      .then(() => {
        cleanup();
        return lockEscapeInFullscreen();
      })
      .catch(() => {
        // Stop retrying if the browser/iframe blocks fullscreen after a couple of real clicks.
        if (gestureAttempts >= 2) {
          cleanup();
        }
      });
  };

  window.addEventListener('click', onFirstGesture, { capture: true });
  window.addEventListener('touchend', onFirstGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onFirstGesture, { capture: true });
}

