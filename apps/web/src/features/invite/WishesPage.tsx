import { useState, type FormEvent } from 'react';
import { useAction, useAsync } from '@/lib/useAsync';
import { useInvite } from './InviteContext';
import { fetchMyWishes, insertWish, type GuestWish } from './queries';
import { Card, PageTitle, Status } from './ui/kit';
import { guestButton, guestInput } from './ui/styles';

const WISH_MAX = 500;

function wishLabel(wish: GuestWish): string {
  if (!wish.show_on_wall) return 'Just for the couple';
  if (wish.wall_status === 'approved') return 'On the live wall';
  if (wish.wall_status === 'hidden') return 'Kept for the couple';
  return 'Waiting for the family to add it to the wall';
}

export function WishesPage() {
  const { claim, project } = useInvite();
  const wishes = useAsync(() => fetchMyWishes(claim.guestId), [claim.guestId]);
  const [body, setBody] = useState('');
  const [showOnWall, setShowOnWall] = useState(false);
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const text = body.trim();
    if (!text) return;
    const sent = await run(() =>
      insertWish({ projectId: project.id, guestId: claim.guestId, body: text, showOnWall }).then(() => true),
    );
    if (sent) {
      setBody('');
      setShowOnWall(false);
      wishes.reload();
    }
  }

  return (
    <div className="space-y-6">
      <PageTitle title="Leave a wish" />
      <form onSubmit={(e) => void onSubmit(e)} className="space-y-3">
        <label className="block">
          <span className="mb-2 block text-sm text-muted">Your words for the couple</span>
          <textarea className={guestInput} rows={5} value={body} maxLength={WISH_MAX} onChange={(e) => setBody(e.target.value)} />
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-6 shrink-0 accent-accent" checked={showOnWall} onChange={(e) => setShowOnWall(e.target.checked)} />
          Show it on the live wall at the celebrations
        </label>
        <button type="submit" className={guestButton} disabled={pending || !body.trim()}>
          {pending ? 'Sending…' : 'Send wish'}
        </button>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            That didn’t send. Check your connection and try again.
          </p>
        ) : null}
      </form>
      {wishes.data ? (
        wishes.data.map((wish) => (
          <Card key={wish.id}>
            <p className="whitespace-pre-line [overflow-wrap:anywhere]">{wish.body}</p>
            <p className="mt-2 text-sm text-muted">{wishLabel(wish)}</p>
          </Card>
        ))
      ) : (
        <Status error={wishes.error} loading={wishes.loading} onRetry={wishes.reload} />
      )}
    </div>
  );
}

export default WishesPage;
