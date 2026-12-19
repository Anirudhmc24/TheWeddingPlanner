import { useSyncExternalStore } from 'react';
import { installStore } from '@/app/pwa/install-store';
import { isIosDevice } from '@/app/pwa/manifest';
import { installBannerKind, runningStandalone, type InstallBannerKind } from './lib/install';

export const PUSH_CARD_DISMISSED_KEY = 'wh-push-card-dismissed';

function pushCardDismissed(): boolean {
  try {
    return localStorage.getItem(PUSH_CARD_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function useInstallBanner(): { kind: InstallBannerKind; dismissedNow: boolean } {
  const state = useSyncExternalStore(installStore.subscribe, installStore.getSnapshot);
  const { userAgent, platform, maxTouchPoints } = navigator;
  const kind = installBannerKind({
    userAgent,
    isIos: isIosDevice(userAgent, platform, maxTouchPoints),
    isStandalone: runningStandalone(),
    hasPrompt: state.canPrompt,
    installed: state.installed,
    dismissed: state.dismissed,
    pushCardDismissed: pushCardDismissed(),
  });
  return { kind, dismissedNow: state.dismissedNow };
}
