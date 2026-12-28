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

const FS_USER_EXITED_KEY = 'sa_fs_user_exited';

const NON_ACTIVATING_KEYS = new Set([
  'Escape',
  'F11',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'Tab',
  'Dead',
]);

let workspaceFullscreen = true;
let autoFullscreenInit = false;
let userExitedFullscreen = false;
let stickyListenersAttached = false;
let stickyAttempts = 0;
let reenterInFlight = false;
let escapeLockActive = false;
let escapeLockAttempts = 0;
let escapeLockPermanentFail = false;
let escapeLockTimer: number | null = null;
let escapeLockRetryListenersAttached = false;
const fullscreenListeners = new Set<() => void>();
let nativeFsListenerAttached = false;
let visibilityFocusListenersAttached = false;

function readUserExitedFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(FS_USER_EXITED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeUserExitedFlag(exited: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (exited) {
      window.sessionStorage.setItem(FS_USER_EXITED_KEY, '1');
    } else {
      window.sessionStorage.removeItem(FS_USER_EXITED_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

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

function clearEscapeLockTimer(): void {
  if (escapeLockTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(escapeLockTimer);
    escapeLockTimer = null;
  }
}

function disarmEscapeLockRetryListeners(): void {
  if (typeof window === 'undefined' || !escapeLockRetryListenersAttached) return;
  escapeLockRetryListenersAttached = false;
  window.removeEventListener('click', onEscapeLockRetryGesture, true);
  window.removeEventListener('keydown', onEscapeLockRetryGesture, true);
}

function onEscapeLockRetryGesture(): void {
  if (
    typeof document === 'undefined' ||
    !document.fullscreenElement ||
    escapeLockActive ||
    escapeLockPermanentFail ||
    escapeLockAttempts >= 3
  ) {
    disarmEscapeLockRetryListeners();
    return;
  }
  void lockEscapeInFullscreen();
}

function armEscapeLockRetryListeners(): void {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !document.fullscreenElement ||
    escapeLockActive ||
    escapeLockPermanentFail ||
    escapeLockRetryListenersAttached
  ) {
    return;
  }
  escapeLockRetryListenersAttached = true;
  window.addEventListener('click', onEscapeLockRetryGesture, { capture: true });
  window.addEventListener('keydown', onEscapeLockRetryGesture, { capture: true });
}

function scheduleEscapeLockRetry(): void {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !document.fullscreenElement ||
    escapeLockActive ||
    escapeLockPermanentFail ||
    escapeLockAttempts >= 3
  ) {
    return;
  }
  clearEscapeLockTimer();
  escapeLockTimer = window.setTimeout(() => {
    escapeLockTimer = null;
    if (document.fullscreenElement && !escapeLockActive && !escapeLockPermanentFail) {
      void lockEscapeInFullscreen();
    }
  }, 150);
  armEscapeLockRetryListeners();
}

/**
 * Locks the Escape key via the Keyboard Lock API while in fullscreen (supported in Chrome/Edge top-level tabs/PWAs)
 * so pressing Esc inside menus or screens navigates back instead of cancelling fullscreen.
 */
export async function lockEscapeInFullscreen(): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (!document.fullscreenElement) return false;
  if (escapeLockPermanentFail) return false;
  const kb = (navigator as KeyboardLockNavigator).keyboard;
  if (typeof kb?.lock !== 'function') {
    escapeLockPermanentFail = true;
    return false;
  }
  if (escapeLockActive) return true;
  escapeLockAttempts += 1;
  try {
    await kb.lock(['Escape']);
    escapeLockActive = true;
    escapeLockAttempts = 0;
    clearEscapeLockTimer();
    disarmEscapeLockRetryListeners();
    return true;
  } catch (err) {
    escapeLockActive = false;
    const errName = err instanceof DOMException ? err.name : '';
    if (errName === 'NotSupportedError' || errName === 'SecurityError') {
      // Unsupported browser or restricted nested iframe; stop retrying until next fullscreen session.
      escapeLockPermanentFail = true;
      clearEscapeLockTimer();
      disarmEscapeLockRetryListeners();
      return false;
    }
    if (escapeLockAttempts < 3) {
      scheduleEscapeLockRetry();
    } else {
      disarmEscapeLockRetryListeners();
    }
    return false;
  }
}

export function unlockEscapeLock(): void {
  clearEscapeLockTimer();
  disarmEscapeLockRetryListeners();
  escapeLockActive = false;
  escapeLockAttempts = 0;
  escapeLockPermanentFail = false;
  if (typeof navigator === 'undefined') return;
  const kb = (navigator as KeyboardLockNavigator).keyboard;
  try {
    kb?.unlock?.();
  } catch {
    // ignore
  }
}

function disarmStickyFullscreenListeners(): void {
  if (typeof window === 'undefined' || !stickyListenersAttached) return;
  stickyListenersAttached = false;
  window.removeEventListener('click', onStickyGesture, true);
  window.removeEventListener('touchend', onStickyGesture, true);
  window.removeEventListener('keydown', onStickyGesture, true);
}

function requestNativeFullscreenQuietly(): Promise<boolean> {
  if (
    typeof document === 'undefined' ||
    !document.fullscreenEnabled ||
    typeof document.documentElement.requestFullscreen !== 'function'
  ) {
    return Promise.resolve(false);
  }
  if (document.fullscreenElement) {
    disarmStickyFullscreenListeners();
    stickyAttempts = 0;
    void lockEscapeInFullscreen();
    return Promise.resolve(true);
  }
  if (reenterInFlight) {
    return Promise.resolve(false);
  }
  reenterInFlight = true;
  return document.documentElement
    .requestFullscreen()
    .then(async () => {
      disarmStickyFullscreenListeners();
      stickyAttempts = 0;
      await lockEscapeInFullscreen();
      notifyFullscreenChange();
      return true;
    })
    .catch(() => false)
    .finally(() => {
      reenterInFlight = false;
    });
}

function onStickyGesture(e: Event): void {
  if (userExitedFullscreen || typeof document === 'undefined' || !document.fullscreenEnabled) {
    disarmStickyFullscreenListeners();
    return;
  }
  if (document.fullscreenElement) {
    disarmStickyFullscreenListeners();
    stickyAttempts = 0;
    void lockEscapeInFullscreen();
    return;
  }
  const target = e.target as HTMLElement | null;
  // Let the explicit Full Screen / Exit Full button and external links handle themselves.
  if (target?.closest?.('[data-fullscreen-toggle="true"], a[target="_blank"]')) {
    return;
  }
  if (e instanceof KeyboardEvent && NON_ACTIVATING_KEYS.has(e.key)) {
    return;
  }
  if (typeof document.documentElement.requestFullscreen !== 'function') {
    disarmStickyFullscreenListeners();
    return;
  }
  if (stickyAttempts >= 2) {
    disarmStickyFullscreenListeners();
    return;
  }
  stickyAttempts += 1;
  void requestNativeFullscreenQuietly().then((entered) => {
    if (!entered && stickyAttempts >= 2) {
      disarmStickyFullscreenListeners();
    }
  });
}

function armStickyFullscreenListeners(resetAttempts = false): void {
  if (resetAttempts) {
    stickyAttempts = 0;
  }
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    userExitedFullscreen ||
    document.fullscreenElement ||
    !document.fullscreenEnabled ||
    stickyListenersAttached
  ) {
    return;
  }
  stickyListenersAttached = true;
  window.addEventListener('click', onStickyGesture, { capture: true });
  window.addEventListener('touchend', onStickyGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onStickyGesture, { capture: true });
}

function attachVisibilityFocusListeners(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || visibilityFocusListenersAttached) {
    return;
  }
  visibilityFocusListenersAttached = true;
  const syncOnReturn = () => {
    if (document.hidden) return;
    if (document.fullscreenElement) {
      escapeLockActive = false;
      escapeLockAttempts = 0;
      void lockEscapeInFullscreen();
    } else if (!userExitedFullscreen) {
      armStickyFullscreenListeners(true);
    }
  };
  const onBlur = () => {
    escapeLockActive = false;
  };
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', syncOnReturn);
  document.addEventListener('visibilitychange', syncOnReturn);
}

function attachNativeFullscreenListener(): void {
  if (typeof document === 'undefined' || nativeFsListenerAttached) return;
  nativeFsListenerAttached = true;
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) {
      disarmStickyFullscreenListeners();
      stickyAttempts = 0;
      void lockEscapeInFullscreen();
    } else {
      unlockEscapeLock();
      // Keep edge-to-edge workspace layout active and re-arm sticky recovery
      // unless the user explicitly clicked Exit Full.
      workspaceFullscreen = true;
      if (!userExitedFullscreen) {
        armStickyFullscreenListeners(true);
        const navWithActivation = navigator as Navigator & {
          userActivation?: { isActive?: boolean };
        };
        if (navWithActivation.userActivation?.isActive) {
          void requestNativeFullscreenQuietly();
        }
      }
    }
    notifyFullscreenChange();
  });
  attachVisibilityFocusListeners();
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
  writeUserExitedFlag(false);
  workspaceFullscreen = true;
  attachNativeFullscreenListener();
  if (typeof document !== 'undefined' && typeof document.documentElement.requestFullscreen === 'function') {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      disarmStickyFullscreenListeners();
      stickyAttempts = 0;
      await lockEscapeInFullscreen();
      notifyFullscreenChange();
      return;
    } catch {
      // Native fullscreen may be blocked temporarily; keep sticky listener armed for the next gesture.
      armStickyFullscreenListeners(true);
    }
  }
  notifyFullscreenChange();
}

export async function exitAppFullscreen(): Promise<void> {
  userExitedFullscreen = true;
  writeUserExitedFlag(true);
  disarmStickyFullscreenListeners();
  unlockEscapeLock();
  if (typeof document !== 'undefined' && document.fullscreenElement) {
    await document.exitFullscreen().catch(() => {});
  }
  notifyFullscreenChange();
}

/**
 * Ensures fullscreen remains active across login/navigation transitions
 * as long as the user has not explicitly clicked Exit Full.
 * Call synchronously inside user gesture handlers before async calls when possible.
 */
export function ensureAppFullscreenIfPreferred(): void {
  if (typeof document === 'undefined') return;
  if (!autoFullscreenInit) {
    userExitedFullscreen = readUserExitedFlag();
  }
  if (userExitedFullscreen) return;
  workspaceFullscreen = true;
  attachNativeFullscreenListener();
  if (document.fullscreenElement) {
    void lockEscapeInFullscreen();
    return;
  }
  armStickyFullscreenListeners(true);
  void requestNativeFullscreenQuietly();
}

/**
 * Automatically starts the app in edge-to-edge workspace fullscreen (like TallyPrime)
 * and enters native browser fullscreen on load (if allowed) or on the very first user gesture.
 * Stays sticky across login and screens until the user explicitly clicks Exit Full.
 */
export function initAutoFullscreen(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || autoFullscreenInit) return;
  autoFullscreenInit = true;
  userExitedFullscreen = readUserExitedFlag();
  workspaceFullscreen = true;
  attachNativeFullscreenListener();
  notifyFullscreenChange();

  if (userExitedFullscreen) return;

  // Attempt native fullscreen immediately (works in kiosk/standalone/permissive contexts).
  void requestNativeFullscreenQuietly();
  // Keep sticky gesture recovery armed until native fullscreen succeeds,
  // and re-arm automatically if the browser exits fullscreen unexpectedly.
  armStickyFullscreenListeners(true);
}
