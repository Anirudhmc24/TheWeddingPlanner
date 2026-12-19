import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { InstallBanner } from '@/features/invite/InstallBanner';
import { AnnouncementSlot, LiveAnnouncementsProvider } from '@/features/invite/LiveAnnouncements';
import { useInvite } from '@/features/invite/InviteContext';
import { sectionAllowed } from '@/features/invite/lib/join';
import { sectionFromPathname, tabForSection, tabsFor } from '@/features/invite/lib/tabs';
import { TabIcon } from '@/features/invite/TabIcons';
import { monogramFor } from '@/lib/brand';
import { formatDateRange } from '@/lib/dates';
import { paths } from '../paths';

/**
 * Warm editorial concierge shell. Theme root is InviteRoot; the claimed guest and
 * project come from InviteBootstrap. All color, type and radius come from tokens.
 */
export function InviteLayout() {
  const { token, project, brand, walkIn } = useInvite();
  const { pathname } = useLocation();
  const section = sectionFromPathname(pathname);
  const tabs = tabsFor(walkIn);
  const activeTab = tabForSection(section, tabs);
  const names = brand.coupleNames ?? project.name;
  const dates = formatDateRange(project.starts_on, project.ends_on);

  // A walk-in's other sections are closed on the server too; send them somewhere that works.
  if (!sectionAllowed(section, walkIn)) return <Navigate to={paths.invite(token, 'games')} replace />;

  return (
    <LiveAnnouncementsProvider projectId={project.id}>
    <div className="min-h-dvh">
      <header className="px-6 pt-10 pb-6 text-center">
        <div
          aria-hidden="true"
          className="mx-auto flex size-20 items-center justify-center rounded-full border-2 border-sindoor"
        >
          <span className="font-display text-xl">{monogramFor(brand, project.name)}</span>
        </div>
        <h1 className="mt-5 font-display text-3xl leading-tight text-balance">{names}</h1>
        {dates ? <p className="mt-2 text-muted">{dates}</p> : null}
        {brand.tagline ? <p className="mt-1 font-display text-muted italic">{brand.tagline}</p> : null}
      </header>

      <AnnouncementSlot />
      <InstallBanner />

      <main className="mx-auto max-w-xl px-5 pt-4 pb-32">
        <Outlet />
      </main>

      <nav
        aria-label="Invitation"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)]"
      >
        <ul className={`mx-auto grid max-w-xl ${walkIn ? 'grid-cols-3' : 'grid-cols-5'}`}>
          {tabs.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <li key={tab.id}>
                <Link
                  to={paths.invite(token, tab.section)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex min-h-16 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-xs leading-tight focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                    active ? 'font-medium text-fg' : 'text-muted'
                  }`}
                >
                  {active ? (
                    <span aria-hidden="true" className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-sindoor" />
                  ) : null}
                  <TabIcon id={tab.id} />
                  <span className="whitespace-nowrap">{tab.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
    </LiveAnnouncementsProvider>
  );
}
