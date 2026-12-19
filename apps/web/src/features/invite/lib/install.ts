export type InstallBannerKind = 'hidden' | 'prompt' | 'ios' | 'ios-in-app' | 'android-in-app';

export interface InstallEnvironment {
  userAgent: string;
  isIos: boolean;
  isStandalone: boolean;
  /** Chromium handed us a `beforeinstallprompt` event. */
  hasPrompt: boolean;
  installed: boolean;
  dismissed: boolean;
  /** The guest already said "Not now" to the notifications card, which used to carry the iPhone install tip. */
  pushCardDismissed: boolean;
}

/** Running from a home-screen icon. Older iOS reports it only through `navigator.standalone`. */
export function isStandaloneDisplay(displayModeStandalone: boolean, navigatorStandalone: boolean | undefined): boolean {
  return displayModeStandalone || navigatorStandalone === true;
}

export function runningStandalone(): boolean {
  return isStandaloneDisplay(
    window.matchMedia('(display-mode: standalone)').matches,
    (navigator as Navigator & { standalone?: boolean }).standalone,
  );
}

const IN_APP = /Instagram|FBAN|FBAV|WhatsApp|Line\//i;

export function installBannerKind(env: InstallEnvironment): InstallBannerKind {
  if (env.isStandalone || env.installed || env.dismissed) return 'hidden';
  if (env.isIos) {
    if (env.pushCardDismissed) return 'hidden';
    // Embedded web views leave "Safari/" out of the user agent.
    return IN_APP.test(env.userAgent) || !/Safari\//.test(env.userAgent) ? 'ios-in-app' : 'ios';
  }
  if (env.hasPrompt) return 'prompt';
  const isAndroid = /Android/.test(env.userAgent);
  return isAndroid && (/; wv\)/.test(env.userAgent) || IN_APP.test(env.userAgent)) ? 'android-in-app' : 'hidden';
}
