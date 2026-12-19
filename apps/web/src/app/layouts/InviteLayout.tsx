import { Link, Navigate, Outlet, useLocation } from 'react-router';
import { InstallBanner } from '@/features/invite/InstallBanner';
import { AnnouncementSlot, LiveAnnouncementsProvider } from '@/features/invite/LiveAnnouncements';
import { useInvite } from '@/features/invite/InviteContext';
import { sectionAllowed } from '@/features/invite/lib/join';
import { sectionFromPathname, tabForSection, tabsFor } from '@/features/invite/lib/tabs';
import { TabIcon } from '@/features/invite/TabIcons';
import { Thoranam } from '@/features/invite/ui/Decor';
import { formatDateRange } from '@/lib/dates';
import { paths } from '../paths';

/**
 * Warm editorial concierge shell. Theme root and the desktop column are InviteRoot; the claimed guest
 * and project come from InviteBootstrap. All color, type and radius come from tokens.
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
      <AnnouncementSlot />
      {/* Home places its own, below the opening card, so a late banner never pushes the hero down. */}
      {section === 'home' ? null : <InstallBanner />}

      {/* Home opens with the hero card, which carries the names; other pages keep a short masthead. */}
      {section === 'home' ? null : (
        <header className="px-5 pb-2 text-center">
          <div className="-mx-5 mb-2">
            <Thoranam />
          </div>
          <h1 className="font-display text-xl leading-tight text-balance [overflow-wrap:anywhere]">{names}</h1>
          {dates ? <p className="text-xs font-semibold tracking-[0.2em] text-muted uppercase">{dates}</p> : null}
          {/* Pages opened from a Home shortcut have no tab of their own, so they offer the way back. */}
          {tabs.some((tab) => tab.section === section) ? null : (
            <p className="mt-1 text-left">
              <Link to={paths.invite(token)} className="inline-flex min-h-11 items-center gap-1 font-medium text-accent">
                <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 5l-7 7 7 7" />
                </svg>
                Back to home
              </Link>
            </p>
          )}
        </header>
      )}

      <main className="px-5 pt-4 pb-32">
        <Outlet />
      </main>

      <nav
        aria-label="Invitation"
        className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-lg border-t-2 border-gold bg-panel/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
      >
        <ul className={`grid ${walkIn ? 'grid-cols-3' : 'grid-cols-5'}`}>
          {tabs.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <li key={tab.id}>
                <Link
                  to={paths.invite(token, tab.section)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-16 flex-col items-center justify-center gap-1 px-1 py-2 text-center text-xs leading-tight focus-visible:-outline-offset-2 ${
                    active ? 'font-semibold text-fg' : 'text-muted'
                  }`}
                >
                  <span className={`rounded-full px-4 py-0.5 ${active ? 'bg-accent/20' : ''}`}>
                    <TabIcon id={tab.id} />
                  </span>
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
