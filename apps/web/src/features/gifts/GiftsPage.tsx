import { useState } from 'react';
import { useLiveData } from '@/features/games/useLiveData';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { ErrorLine, Loading } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet } from '@/app/ui/styles';
import { ExperiencesTab } from './ExperiencesTab';
import { canSeePledges } from './lib/reconcile';
import { PledgesTab } from './PledgesTab';
import { fetchExperiences, fetchGiftRetention, fetchPledges, fetchProgress, fetchWishes, subscribeToGifts } from './queries';
import { ThanksTab } from './ThanksTab';
import { WishesTab } from './WishesTab';

type TabId = 'experiences' | 'pledges' | 'thanks' | 'wishes';

const POLL_MS = 30_000;

export function GiftsPage() {
  const { projectId, project, role } = useHqProject();
  const seesPledges = canSeePledges(role);
  const [tab, setTab] = useState<TabId>('experiences');

  // Editors also get Realtime as a refetch signal on `hq-gifts-{project}`; viewers poll (they are never told about pledges).
  const live = useLiveData(
    async () => {
      const [progress, experiences, pledges, wishes, retention] = await Promise.all([
        fetchProgress(projectId),
        fetchExperiences(projectId, seesPledges),
        fetchPledges(projectId, seesPledges),
        fetchWishes(projectId),
        seesPledges ? fetchGiftRetention(projectId) : Promise.resolve(null),
      ]);
      return { progress, experiences, pledges, wishes, retention };
    },
    seesPledges ? (onChange) => subscribeToGifts(projectId, onChange) : null,
    POLL_MS,
    [projectId, seesPledges],
  );

  const tabs: ReadonlyArray<{ id: TabId; label: string }> = seesPledges
    ? [
        { id: 'experiences', label: 'Experiences' },
        { id: 'pledges', label: 'Gifts' },
        { id: 'thanks', label: 'Thank-yous' },
        { id: 'wishes', label: 'Wishes' },
      ]
    : [
        { id: 'experiences', label: 'Experiences' },
        { id: 'wishes', label: 'Wishes' },
      ];
  const shown = tabs.some((t) => t.id === tab) ? tab : 'experiences';
  const data = live.data;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="font-semibold">Gifts &amp; wishes</h1>
        <div role="tablist" aria-label="Gifts sections" className="flex gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={shown === t.id}
              className={shown === t.id ? hqButtonPrimary : hqButtonQuiet}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {!seesPledges ? (
        <p className="text-muted">You can see how each experience is coming along, and the wishes on the wall. Names and amounts are kept to the family and the planning team.</p>
      ) : null}
      <ErrorLine message={live.error} />
      {!data ? (
        live.error ? null : <Loading what="gifts" />
      ) : shown === 'experiences' ? (
        <ExperiencesTab projectId={projectId} progress={data.progress} experiences={data.experiences} editable={seesPledges} onChanged={live.refresh} />
      ) : shown === 'pledges' ? (
        <PledgesTab
          projectId={projectId}
          rows={data.pledges}
          experiences={data.experiences}
          retention={data.retention}
          timeZone={project.timezone}
          role={role}
          onChanged={live.refresh}
        />
      ) : shown === 'thanks' ? (
        <ThanksTab rows={data.pledges} project={project} onChanged={live.refresh} />
      ) : (
        <WishesTab wishes={data.wishes} timeZone={project.timezone} />
      )}
    </div>
  );
}

export default GiftsPage;
