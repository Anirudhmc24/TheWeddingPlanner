import { createBrowserRouter, Navigate } from 'react-router';
import { HqLayout } from './layouts/HqLayout';
import { InviteLayout } from './layouts/InviteLayout';
import { TvLayout } from './layouts/TvLayout';
import { HQ_SECTIONS, INVITE_SECTIONS, type HqSection, type InviteSection } from './paths';
import { RouteShell } from './RouteShell';

/** Which PLAN.md phase replaces each shell. Swap a shell for a lazy() page when its phase lands. */
const HQ_PHASE: Record<HqSection, string> = {
  overview: 'Phase 1',
  vendors: 'Phase 2',
  quotes: 'Phase 2',
  intake: 'Phase 3',
  payments: 'Phase 4',
  budget: 'Phase 4',
  tasks: 'Phase 4',
  decisions: 'Phase 4',
  guests: 'Phase 5',
  rsvp: 'Phase 5',
  events: 'Phase 5',
  announcements: 'Phase 5',
  games: 'Phase 6',
  photos: 'Phase 9',
  gifts: 'Phase 11',
  settings: 'Phase 1',
};

const INVITE_PHASE: Record<InviteSection, string> = {
  home: 'Phase 5',
  schedule: 'Phase 5',
  rsvp: 'Phase 5',
  menu: 'Phase 5',
  games: 'Phase 6',
  camera: 'Phase 7',
  vault: 'Phase 10',
  gifts: 'Phase 11',
  wishes: 'Phase 11',
};

export const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/hq" replace /> },
  {
    path: '/hq',
    element: <HqLayout />,
    children: [
      {
        index: true,
        element: <RouteShell title="Loading your wedding" phase="Phase 1" note="Resolves get_default_project() and redirects." />,
      },
      { path: 'vendors', element: <RouteShell title="Vendor directory (org-wide)" phase="Phase 2" /> },
      { path: 'intake', element: <RouteShell title="WhatsApp intake" phase="Phase 3" /> },
      {
        path: 'p/:projectId',
        children: [
          { index: true, element: <Navigate to="overview" replace /> },
          ...HQ_SECTIONS.map((section) => ({
            path: section,
            element: <RouteShell title={section} phase={HQ_PHASE[section]} />,
          })),
          { path: 'quotes/compare', element: <RouteShell title="Compare quotes" phase="Phase 2" /> },
        ],
      },
    ],
  },
  // GET fallback when the service worker is not yet installed (it handles the POST).
  { path: '/share-target', element: <Navigate to="/hq/intake?shared=1" replace /> },
  {
    path: '/invite/:token',
    element: <InviteLayout />,
    children: INVITE_SECTIONS.map((section) =>
      section === 'home'
        ? { index: true, element: <RouteShell title="Welcome" phase={INVITE_PHASE.home} /> }
        : { path: section, element: <RouteShell title={section} phase={INVITE_PHASE[section]} /> },
    ),
  },
  { path: '/e/:projectSlug/tv', element: <TvLayout /> },
  { path: '*', element: <RouteShell title="Not found" phase="—" /> },
]);
