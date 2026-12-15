import { NavLink, Outlet, useParams } from 'react-router';
import { INVITE_SECTIONS, isPlausibleInviteToken, paths } from '../paths';

/** Warm editorial concierge. Anonymous sign-in + claim_invite arrive in Phase 5. */
export function InviteLayout() {
  const { token = '' } = useParams();
  const valid = isPlausibleInviteToken(token);
  return (
    <div data-theme="invite" className="min-h-full bg-bg font-sans text-fg">
      <header className="px-5 pt-8 pb-4 text-center">
        <p className="text-sm tracking-widest text-muted uppercase">You are invited</p>
        <h1 className="font-display text-3xl">Our Celebration</h1>
      </header>
      <main className="mx-auto max-w-xl px-5 pb-28">
        {valid ? <Outlet /> : <p className="text-center text-danger">This invitation link looks incomplete.</p>}
      </main>
      {valid && (
        <nav className="fixed inset-x-0 bottom-0 border-t border-line bg-panel/95 backdrop-blur">
          <ul className="mx-auto flex max-w-xl justify-between overflow-x-auto px-2 py-2 text-sm">
            {INVITE_SECTIONS.map((section) => (
              <li key={section}>
                <NavLink
                  end
                  to={paths.invite(token, section)}
                  className={({ isActive }) =>
                    `block rounded-full px-3 py-1 capitalize ${isActive ? 'bg-accent text-accent-fg' : ''}`
                  }
                >
                  {section}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
