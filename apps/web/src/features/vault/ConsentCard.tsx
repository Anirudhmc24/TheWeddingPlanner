import { useState, type FormEvent } from 'react';
import { guestButton, guestInput } from '@/features/invite/ui/styles';
import { Card } from '@/features/invite/ui/kit';
import { guardianProblem } from './lib/status';
import type { Notice } from './lib/notice';

export interface ConsentSubmit {
  guardianName: string | null;
  guardianRelation: string | null;
}

/**
 * The yes. The tick-box starts empty and nothing else on the page can tick it; a minor's guardian adds their own
 * details. Words come from the versioned notice, and the database checks the version again.
 */
export function ConsentCard({
  notice,
  isMinor,
  pending,
  error,
  onAgree,
}: {
  notice: Notice;
  isMinor: boolean;
  pending: boolean;
  error: string | null;
  onAgree: (value: ConsentSubmit) => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('');
  const [tried, setTried] = useState(false);
  const problem = guardianProblem(isMinor, name, relation);

  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!agreed || problem) return;
    onAgree(isMinor ? { guardianName: name.trim(), guardianRelation: relation.trim() } : { guardianName: null, guardianRelation: null });
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <Card>
        <h3 className="font-display text-xl text-balance">{notice.title}</h3>
        <dl className="mt-4 space-y-4">
          {notice.points.map((point) => (
            <div key={point.heading}>
              <dt className="font-medium">{point.heading}</dt>
              <dd className="mt-1 text-muted text-pretty">{point.body}</dd>
            </div>
          ))}
        </dl>
      </Card>
      {isMinor ? (
        <Card>
          <p className="text-pretty">Because this guest is under 18, a parent or guardian needs to say yes for them.</p>
          <label className="mt-4 block">
            <span className="mb-2 block text-sm text-muted">Parent or guardian’s name</span>
            <input className={guestInput} value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="mt-3 block">
            <span className="mb-2 block text-sm text-muted">How you’re related (for example, mother)</span>
            <input className={guestInput} value={relation} maxLength={40} autoComplete="off" onChange={(e) => setRelation(e.target.value)} />
          </label>
          {tried && problem ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              {problem}
            </p>
          ) : null}
        </Card>
      ) : null}
      <label className="flex min-h-11 items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 size-6 shrink-0 accent-accent"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
        <span className="text-pretty">{isMinor ? notice.guardianAgreement : notice.agreement}</span>
      </label>
      <div className="text-center">
        <button type="submit" className={guestButton} disabled={pending || !agreed}>
          {pending ? 'One moment…' : 'Continue'}
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-center text-sm text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}
