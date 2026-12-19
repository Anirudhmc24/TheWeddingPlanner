import { useSyncExternalStore } from 'react';
import { updateStore } from './update-store';

/**
 * Toast for "new version" / "ready offline". Themed by whichever layout root it
 * sits in; the caller supplies position classes so it clears that layout's chrome.
 */
export function UpdatePrompt({ className, offlineNote = true }: { className: string; offlineNote?: boolean }) {
  const { needRefresh, offlineReady } = useSyncExternalStore(updateStore.subscribe, updateStore.getSnapshot);
  // "Ready offline" needs no action, so a surface with no room for it can leave it out.
  if (!needRefresh && !(offlineReady && offlineNote)) return null;

  return (
    <div
      role="status"
      className={`fixed z-50 flex items-center gap-3 rounded-card border border-line bg-panel px-3 py-2 text-fg shadow-lg ${className}`}
    >
      <span>{needRefresh ? 'A new version is ready.' : 'Ready to work offline.'}</span>
      {needRefresh ? (
        <button
          type="button"
          className="rounded-card bg-accent px-3 py-1 font-medium text-accent-fg"
          onClick={() => void updateStore.applyUpdate()}
        >
          Reload
        </button>
      ) : null}
      <button type="button" className="text-muted underline" onClick={() => updateStore.dismiss()}>
        {needRefresh ? 'Later' : 'OK'}
      </button>
    </div>
  );
}
