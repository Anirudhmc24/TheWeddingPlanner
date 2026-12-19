/**
 * Holds Chromium's `beforeinstallprompt` for the guest install banner. The event can fire before the
 * invitation has finished loading, so main.tsx starts listening before React renders. Guest routes
 * only: on /hq the browser keeps its own install UI.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

export interface InstallState {
  canPrompt: boolean;
  installed: boolean;
  dismissed: boolean;
  /** Dismissed during this visit: nothing else should ask for attention in its place. */
  dismissedNow: boolean;
}

const KEY = 'wh-install-dismissed';

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

let deferred: BeforeInstallPromptEvent | null = null;
let state: InstallState = { canPrompt: false, installed: false, dismissed: false, dismissedNow: false };
const listeners = new Set<() => void>();

function set(next: Partial<InstallState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const installStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): InstallState {
    return state;
  },
  start(pathname: string): void {
    if (!/^\/(invite|join)\//.test(pathname)) return;
    set({ dismissed: readDismissed() });
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferred = event as BeforeInstallPromptEvent;
      set({ canPrompt: true });
    });
    window.addEventListener('appinstalled', () => {
      deferred = null;
      set({ canPrompt: false, installed: true });
    });
  },
  /** The event can be used once, whatever the guest answers. */
  async prompt(): Promise<void> {
    const event = deferred;
    deferred = null;
    set({ canPrompt: false });
    await event?.prompt();
  },
  dismiss(): void {
    set({ dismissed: true, dismissedNow: true });
    try {
      window.localStorage.setItem(KEY, '1');
    } catch {
      // Private mode: the banner comes back next visit.
    }
  },
};
