import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { shortcutTarget } from './hq-nav';

const SEQUENCE_MS = 1000;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/** Vim-style `g` then a letter jumps between HQ sections (g o → Overview). */
export function useGoShortcuts(projectId: string): void {
  const navigate = useNavigate();
  useEffect(() => {
    let armedAt = 0;
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      const now = Date.now();
      if (armedAt && now - armedAt < SEQUENCE_MS) {
        armedAt = 0;
        const target = shortcutTarget(event.key, projectId);
        if (target) {
          event.preventDefault();
          void navigate(target);
        }
        return;
      }
      if (event.key === 'g') armedAt = now;
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [projectId, navigate]);
}
