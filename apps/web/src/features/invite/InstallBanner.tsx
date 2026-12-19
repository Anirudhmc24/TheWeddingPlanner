import { installStore } from '@/app/pwa/install-store';
import type { InstallBannerKind } from './lib/install';
import { Card } from './ui/kit';
import { guestButton, guestButtonQuiet } from './ui/styles';
import { useInstallBanner } from './useInstallBanner';

const COPY: Record<Exclude<InstallBannerKind, 'hidden'>, string> = {
  prompt: 'Add your invitation to your home screen, so it is one tap away during the celebrations.',
  'android-in-app': 'To keep your invitation on your home screen, tap ⋮, choose “Open in Chrome”, then “Install app”.',
  ios: 'For one-tap access and live updates, tap Share, then “Add to Home Screen”.',
  'ios-in-app': 'For one-tap access and live updates, choose “Open in Safari”, tap Share, then “Add to Home Screen”.',
};

export function InstallBanner() {
  const { kind } = useInstallBanner();
  if (kind === 'hidden') return null;
  return (
    <aside aria-label="Install your invitation" className="mx-auto max-w-xl px-5 pb-2">
      <Card>
        <p className="text-center text-pretty">{COPY[kind]}</p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {kind === 'prompt' ? (
            <button type="button" className={guestButton} onClick={() => void installStore.prompt()}>
              Install app
            </button>
          ) : null}
          <button type="button" className={guestButtonQuiet} onClick={() => installStore.dismiss()}>
            Not now
          </button>
        </div>
      </Card>
    </aside>
  );
}
