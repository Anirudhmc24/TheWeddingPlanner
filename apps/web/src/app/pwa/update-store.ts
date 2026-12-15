/**
 * Tiny external store bridging virtual:pwa-register callbacks (module scope) to
 * React. `registerType: 'prompt'` means a new service worker waits until the user
 * agrees; UpdatePrompt reads this store and calls applyUpdate().
 */
export interface UpdateState {
  needRefresh: boolean;
  offlineReady: boolean;
}

type Updater = (reloadPage?: boolean) => Promise<void>;

let state: UpdateState = { needRefresh: false, offlineReady: false };
let updater: Updater | null = null;
const listeners = new Set<() => void>();

function set(next: UpdateState): void {
  state = next;
  for (const listener of listeners) listener();
}

export const updateStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): UpdateState {
    return state;
  },
  bindUpdater(fn: Updater): void {
    updater = fn;
  },
  markNeedRefresh(): void {
    set({ ...state, needRefresh: true });
  },
  markOfflineReady(): void {
    set({ ...state, offlineReady: true });
  },
  dismiss(): void {
    set({ needRefresh: false, offlineReady: false });
  },
  /** Activates the waiting service worker and reloads the page. */
  async applyUpdate(): Promise<void> {
    await updater?.(true);
  },
};
