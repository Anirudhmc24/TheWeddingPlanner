import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, Navigate } from 'react-router';
import { LoginPage } from '@/features/auth/LoginPage';
import { RequireHqSession } from '@/features/auth/RequireHqSession';
import { InviteBootstrap } from '@/features/invite/InviteBootstrap';
import { DefaultProjectRedirect } from '@/features/projects/DefaultProjectRedirect';
import { HqProjectProvider } from '@/features/projects/HqProjectContext';
import { HqLayout } from './layouts/HqLayout';
import { HqRoot } from './layouts/HqRoot';
import { InviteLayout } from './layouts/InviteLayout';
import { InviteRoot } from './layouts/InviteRoot';
import { TvLayout } from './layouts/TvLayout';
import { HQ_SECTIONS, INVITE_SECTIONS, type HqSection, type InviteSection } from './paths';
import { RouteShell } from './RouteShell';

const SettingsPage = lazy(() => import('@/features/projects/SettingsPage'));
const HqGiftsPage = lazy(() => import('@/features/gifts/GiftsPage'));
const VendorDirectoryPage = lazy(() => import('@/features/vendors/VendorDirectoryPage'));
const VendorDetailPage = lazy(() => import('@/features/vendors/VendorDetailPage'));
const ProjectVendorsPage = lazy(() => import('@/features/vendors/ProjectVendorsPage'));
const QuotesPage = lazy(() => import('@/features/quotes/QuotesPage'));
const QuoteEditorPage = lazy(() => import('@/features/quotes/QuoteEditorPage'));
const QuoteComparePage = lazy(() => import('@/features/quotes/QuoteComparePage'));
const OverviewPage = lazy(() => import('@/features/overview/OverviewPage'));
const PaymentsPage = lazy(() => import('@/features/payments/PaymentsPage'));
const BudgetPage = lazy(() => import('@/features/budget/BudgetPage'));
const TasksPage = lazy(() => import('@/features/tasks/TasksPage'));
const DecisionsPage = lazy(() => import('@/features/decisions/DecisionsPage'));
const IntakePage = lazy(() => import('@/features/intake/IntakePage'));
const JoinPage = lazy(() => import('@/features/invite/JoinPage'));
const OpenInvitePage = lazy(() => import('@/features/invite/OpenInvitePage'));

const AnnouncementsPage = lazy(() => import('@/features/announcements/AnnouncementsPage'));
const GamesPage = lazy(() => import('@/features/games/GamesPage'));
const WallPage = lazy(() => import('@/features/wall/WallPage'));
const PhotosPage = lazy(() => import('@/features/photos/PhotosPage'));
const MemoriesPage = lazy(() => import('@/features/memories/MemoriesPage'));
const PrivacyPage = lazy(() => import('@/features/privacy/PrivacyPage'));
const EventsPage = lazy(() => import('@/features/hq-events/EventsPage'));
const GuestsPage = lazy(() => import('@/features/hq-guests/GuestsPage'));
const RsvpBoardPage = lazy(() => import('@/features/hq-guests/RsvpBoardPage'));

/** Guest sections that are built. The rest render a shell until their phase lands. */
const INVITE_PAGES: Partial<Record<InviteSection, ComponentType>> = {
  home: lazy(() => import('@/features/invite/HomePage')),
  games: lazy(() => import('@/features/invite/GamesPage')),
  camera: lazy(() => import('@/features/camera/CameraPage')),
  vault: lazy(() => import('@/features/vault/VaultPage')),
  schedule: lazy(() => import('@/features/invite/SchedulePage')),
  rsvp: lazy(() => import('@/features/invite/RsvpPage')),
  travel: lazy(() => import('@/features/invite/TravelPage')),
  menu: lazy(() => import('@/features/invite/MenuPage')),
  gifts: lazy(() => import('@/features/invite/GiftsPage')),
  wishes: lazy(() => import('@/features/invite/WishesPage')),
};

function inviteElement(section: InviteSection): ReactNode {
  const Section = INVITE_PAGES[section];
  return Section ? <Page><Section /></Page> : <RouteShell title={section} phase={INVITE_PHASE[section]} />;
}

function Page({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p className="text-muted">Loading…</p>}>{children}</Suspense>;
}

/** Page for a project section; sections still waiting on their phase render a shell. */
function sectionElement(section: HqSection): ReactNode {
  switch (section) {
    case 'settings':
      return <Page><SettingsPage /></Page>;
    case 'vendors':
      return <Page><ProjectVendorsPage /></Page>;
    case 'quotes':
      return <Page><QuotesPage /></Page>;
    case 'overview':
      return <Page><OverviewPage /></Page>;
    case 'payments':
      return <Page><PaymentsPage /></Page>;
    case 'budget':
      return <Page><BudgetPage /></Page>;
    case 'tasks':
      return <Page><TasksPage /></Page>;
    case 'intake':
      return <Page><IntakePage /></Page>;
    case 'decisions':
      return <Page><DecisionsPage /></Page>;
    case 'events':
      return <Page><EventsPage /></Page>;
    case 'guests':
      return <Page><GuestsPage /></Page>;
    case 'rsvp':
      return <Page><RsvpBoardPage /></Page>;
    case 'announcements':
      return <Page><AnnouncementsPage /></Page>;
    case 'games':
      return <Page><GamesPage /></Page>;
    case 'wall':
      return <Page><WallPage /></Page>;
    case 'photos':
      return <Page><PhotosPage /></Page>;
    case 'memories':
      return <Page><MemoriesPage /></Page>;
    case 'privacy':
      return <Page><PrivacyPage /></Page>;
    case 'gifts':
      return <Page><HqGiftsPage /></Page>;
    default:
      return <RouteShell title={section} phase={HQ_PHASE[section]} />;
  }
}

/** Which PLAN.md phase replaces each shell. Swap a shell for a lazy() page when its phase lands. */
const HQ_PHASE: Record<HqSection, string> = {
  overview: 'Phase 4',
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
  announcements: 'Phase 5b',
  games: 'Phase 6',
  wall: 'Phase 7',
  memories: 'Phase 9b',
  photos: 'Phase 9',
  privacy: 'Phase 10',
  gifts: 'Phase 11',
  settings: 'Phase 1',
};

const INVITE_PHASE: Record<InviteSection, string> = {
  home: 'Phase 5',
  schedule: 'Phase 5',
  rsvp: 'Phase 5',
  travel: 'Phase 5',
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
    element: <HqRoot />,
    children: [
      { path: 'login', element: <LoginPage /> },
      {
        // Everything below needs a real (non-anonymous) HQ session with a membership.
        element: <RequireHqSession />,
        children: [
          {
            element: <HqProjectProvider />,
            children: [
              {
                element: <HqLayout />,
                children: [
                  { index: true, element: <DefaultProjectRedirect /> },
                  { path: 'vendors', element: <Page><VendorDirectoryPage /></Page> },
                  { path: 'vendors/:vendorId', element: <Page><VendorDetailPage /></Page> },
                  { path: 'intake', element: <Page><IntakePage /></Page> },
                  {
                    path: 'p/:projectId',
                    children: [
                      { index: true, element: <Navigate to="overview" replace /> },
                      ...HQ_SECTIONS.map((section) => ({ path: section, element: sectionElement(section) })),
                      { path: 'quotes/compare', element: <Page><QuoteComparePage /></Page> },
                      { path: 'quotes/:quoteId', element: <Page><QuoteEditorPage /></Page> },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  // GET fallback when the service worker is not yet installed (it handles the POST).
  { path: '/share-target', element: <Navigate to="/hq/intake?shared=1" replace /> },
  // The installed guest app's start page. A static path outranks :token, so 'open' is never claimed.
  {
    path: '/invite/open',
    element: <InviteRoot />,
    children: [{ index: true, element: <Page><OpenInvitePage /></Page> }],
  },
  {
    path: '/invite/:token',
    element: <InviteRoot />,
    children: [
      {
        element: <InviteBootstrap />,
        children: [
          {
            element: <InviteLayout />,
            children: INVITE_SECTIONS.map((section) =>
              section === 'home'
                ? { index: true, element: inviteElement('home') }
                : { path: section, element: inviteElement(section) },
            ),
          },
        ],
      },
    ],
  },
  {
    path: '/join/:code',
    element: <InviteRoot />,
    children: [{ index: true, element: <Page><JoinPage /></Page> }],
  },
  { path: '/e/:projectSlug/tv', element: <TvLayout /> },
  { path: '*', element: <RouteShell title="Not found" phase="—" /> },
]);
