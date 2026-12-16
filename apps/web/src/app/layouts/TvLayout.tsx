import { lazy, Suspense } from 'react';

const TvBootstrap = lazy(() => import('@/features/tv/TvBootstrap').then((m) => ({ default: m.TvBootstrap })));

/** Ambient projector wall: dark, oversized, no interactive controls. */
export function TvLayout() {
  return (
    <div data-theme="tv" className="flex h-dvh flex-col overflow-hidden bg-bg px-12 py-8 font-sans text-fg">
      <Suspense fallback={null}>
        <TvBootstrap />
      </Suspense>
    </div>
  );
}
