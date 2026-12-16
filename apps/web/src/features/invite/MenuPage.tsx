import { useAsync } from '@/lib/useAsync';
import { useInvite } from './InviteContext';
import { fetchMenus, fetchSchedule } from './queries';
import { PageTitle, Status } from './ui/kit';

export function MenuPage() {
  const { project } = useInvite();
  const { data, error, loading, reload } = useAsync(
    () => Promise.all([fetchSchedule(project.id), fetchMenus(project.id)]),
    [project.id],
  );

  if (!data) return <Status error={error} loading={loading} onRetry={reload} />;
  const [events, menus] = data;

  return (
    <div>
      <PageTitle title="The menu">{menus.length === 0 ? 'The kitchen is still deciding. Come back closer to the day.' : null}</PageTitle>
      <div className="space-y-10">
        {events.flatMap((event) =>
          menus
            .filter((menu) => menu.event_id === event.id)
            .map((menu) => (
              <section key={menu.id} className="text-center [overflow-wrap:anywhere]">
                <p className="text-muted">{event.name}</p>
                <h3 className="font-display text-2xl leading-snug">{menu.title}</h3>
                {menu.notes ? <p className="mt-2 text-muted">{menu.notes}</p> : null}
                <ul className="mt-4 space-y-3">
                  {[...menu.menu_items]
                    .sort((a, b) => a.sort - b.sort)
                    .map((item) => (
                      <li key={item.id}>
                        <p>{item.name}</p>
                        {item.description ? <p className="text-sm text-muted">{item.description}</p> : null}
                      </li>
                    ))}
                </ul>
              </section>
            )),
        )}
      </div>
    </div>
  );
}

export default MenuPage;
