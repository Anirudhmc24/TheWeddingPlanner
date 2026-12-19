import { QRCodeSVG } from 'qrcode.react';
import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { paths } from '@/app/paths';
import {
  checkPledge, friendlyPledgeError, GUEST_METHODS, pledgeStatusCopy, SHAGUN_CHIPS, type GuestMethod,
} from '@/features/gifts/lib/pledge';
import { barPercent, progressLabel, splitProgress, type GiftProgressRow } from '@/features/gifts/lib/progress';
import { useLiveData } from '@/features/games/useLiveData';
import { formatInr, parsePaise } from '@/lib/money';
import { buildUpiUri, isValidVpa, upiCopyText } from '@/lib/upi';
import { fetchGiftProgress, fetchMyPledges, insertPledge, type MyPledge } from './gift-queries';
import { useInvite } from './InviteContext';
import { fetchMyHousehold, fetchUpiCard } from './queries';
import { Card, PageTitle, Status } from './ui/kit';
import { guestButton, guestButtonQuiet, guestChip, guestInput } from './ui/styles';

const POLL_MS = 60_000;

/** Which card the guest is blessing: an experience, or the couple directly (`id` null). */
interface Target {
  id: string | null;
  title: string;
}

export function GiftsPage() {
  const { token, project, brand, claim } = useInvite();
  const live = useLiveData(
    async () => {
      const [upi, progress, mine, household] = await Promise.all([
        fetchUpiCard(project.id),
        fetchGiftProgress(project.id),
        fetchMyPledges(claim.guestId),
        fetchMyHousehold(),
      ]);
      return { upi, progress, mine, household };
    },
    null,
    POLL_MS,
    [project.id, claim.guestId],
  );
  const [target, setTarget] = useState<Target | null>(null);
  const [sent, setSent] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const sheetRef = useRef<HTMLDivElement>(null);

  const data = live.data;
  if (!data) return <Status error={live.error} loading={!live.error} onRetry={live.refresh} />;

  const vpa = data.upi.upiId && isValidVpa(data.upi.upiId) ? data.upi.upiId : null;
  const payeeName = data.upi.payeeName?.trim() || brand.coupleNames || project.name;
  const { experiences, general } = splitProgress(data.progress);
  const firstName = data.household.find((m) => m.id === claim.guestId)?.full_name.trim().split(/\s+/)[0] ?? '';
  const blessings = data.mine.filter((p) => pledgeStatusCopy(p.status) !== null);

  function open(next: Target) {
    setSent(false);
    setTarget(next);
    window.setTimeout(() => sheetRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(upiCopyText(id));
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  return (
    <div className="space-y-6">
      <PageTitle title="Send your blessings">Your presence is the gift. If you’d also like to send something, you can do it here.</PageTitle>

      {sent ? (
        <p role="status" className="rounded-card border border-line bg-panel p-4 text-center text-ok">
          Thank you. We’ve noted your blessing, and the family will see it soon.
        </p>
      ) : null}

      {experiences.map((row) => (
        <ExperienceCard key={row.id} row={row} onBless={() => open({ id: row.id, title: row.title })} />
      ))}

      <Card>
        <h3 className="font-display text-xl leading-snug">A blessing for the couple</h3>
        <p className="mt-1 text-muted text-pretty">Not tied to anything in particular, just your good wishes.</p>
        {general && general.pledge_count > 0 ? <p className="mt-2 text-sm text-muted">{general.pledge_count === 1 ? '1 blessing so far' : `${general.pledge_count} blessings so far`}</p> : null}
        <button type="button" className={`${guestButton} mt-4 w-full`} onClick={() => open({ id: null, title: 'the couple' })}>
          Send a blessing
        </button>
      </Card>

      {target ? (
        <div ref={sheetRef} className="scroll-mt-4">
          <BlessingSheet
            key={target.id ?? 'couple'}
            target={target}
            vpa={vpa}
            payeeName={payeeName}
            firstName={firstName}
            projectId={project.id}
            guestId={claim.guestId}
            onClose={() => setTarget(null)}
            onSent={() => {
              setTarget(null);
              setSent(true);
              live.refresh();
            }}
          />
        </div>
      ) : null}

      {blessings.length > 0 ? (
        <section aria-label="Your blessings" className="space-y-3">
          <h3 className="text-center font-display text-xl">Your blessings</h3>
          {blessings.map((p) => (
            <MyBlessing key={p.id} pledge={p} title={experiences.find((e) => e.id === p.experience_id)?.title ?? 'the couple'} />
          ))}
        </section>
      ) : null}

      {vpa ? (
        <Card>
          <div className="text-center">
            <h3 className="font-display text-xl leading-snug">Prefer to scan?</h3>
            {/* Dark modules on a light ground, from the theme's own fg and panel tokens, so it scans. */}
            <QRCodeSVG
              value={buildUpiUri({ vpa, payeeName, note: 'With our blessings' })}
              size={208}
              marginSize={4}
              level="M"
              fgColor="var(--wh-fg)"
              bgColor="var(--wh-panel)"
              title="UPI QR code"
              className="mx-auto mt-4 h-auto max-w-full rounded-card border border-line"
            />
            <p className="mt-4 font-display text-xl leading-snug [overflow-wrap:anywhere]">{payeeName}</p>
            <p className="mt-1 text-muted [overflow-wrap:anywhere]">{vpa}</p>
            <button type="button" className={`${guestButtonQuiet} mt-4`} onClick={() => void copyId(vpa)}>
              Copy UPI ID
            </button>
            <p aria-live="polite" className={`mt-2 text-sm ${copy === 'failed' ? 'text-danger' : 'text-ok'}`}>
              {copy === 'copied' ? 'UPI ID copied.' : copy === 'failed' ? 'Couldn’t copy. Press and hold the UPI ID above instead.' : ''}
            </p>
            <p className="mt-3 text-sm text-muted text-pretty">
              On an iPhone, copy the UPI ID and paste it into your UPI app. Some apps limit a QR code scanned from a saved screenshot to ₹2,000.
            </p>
          </div>
        </Card>
      ) : null}

      <div className="text-center">
        <Link to={paths.invite(token, 'wishes')} className={guestButtonQuiet}>
          Leave a wish instead
        </Link>
      </div>
    </div>
  );
}

function ExperienceCard({ row, onBless }: { row: GiftProgressRow; onBless: () => void }) {
  const pct = barPercent(row);
  return (
    <Card>
      <h3 className="font-display text-xl leading-snug [overflow-wrap:anywhere]">{row.title}</h3>
      {row.description ? <p className="mt-1 text-muted text-pretty [overflow-wrap:anywhere]">{row.description}</p> : null}
      {typeof row.percent === 'number' ? (
        <div
          role="progressbar"
          aria-label={`${row.title} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="mt-4 h-2 w-full overflow-hidden rounded-card bg-line"
        >
          <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      <p className="mt-2 text-sm text-muted">{progressLabel(row)}</p>
      <button type="button" className={`${row.is_full ? guestButtonQuiet : guestButton} mt-4 w-full`} onClick={onBless}>
        {row.is_full ? 'Add another blessing' : 'Bless this'}
      </button>
    </Card>
  );
}

function MyBlessing({ pledge, title }: { pledge: MyPledge; title: string }) {
  const copy = pledgeStatusCopy(pledge.status);
  return (
    <Card>
      <p className="font-medium [overflow-wrap:anywhere]">
        {formatInr(parsePaise(pledge.amount))} <span className="font-normal text-muted">for {title}</span>
      </p>
      {copy ? <p className="mt-1 text-sm text-muted text-pretty">{copy}</p> : null}
    </Card>
  );
}

interface SheetProps {
  target: Target;
  vpa: string | null;
  payeeName: string;
  firstName: string;
  projectId: string;
  guestId: string;
  onClose: () => void;
  onSent: () => void;
}

function BlessingSheet({ target, vpa, payeeName, firstName, projectId, guestId, onClose, onSent }: SheetProps) {
  const methods = GUEST_METHODS.filter((m) => m.id !== 'upi' || vpa !== null);
  const [amount, setAmount] = useState('');
  const [name, setName] = useState(firstName);
  const [method, setMethod] = useState<GuestMethod>(methods[0]?.id ?? 'cash');
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const check = checkPledge({ amount, name });
  const methodHint = GUEST_METHODS.find((m) => m.id === method)?.hint;
  const upiHref = vpa && check.ok && method === 'upi' ? buildUpiUri({ vpa, payeeName, amount: check.amount, note: 'With our blessings' }) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (!check.ok || pending) return;
    setPending(true);
    setProblem(null);
    try {
      await insertPledge({ projectId, guestId, experienceId: target.id, amount: check.amount, name: check.name, method });
      onSent();
    } catch (error) {
      setProblem(friendlyPledgeError(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <form onSubmit={(e) => void submit(e)} className="space-y-5">
        <h3 className="text-center font-display text-xl leading-snug [overflow-wrap:anywhere]">A blessing for {target.title}</h3>

        <fieldset>
          <legend className="mb-2 text-sm text-muted">How much would you like to send?</legend>
          <div className="flex flex-wrap gap-2">
            {SHAGUN_CHIPS.map((chip) => (
              <button key={chip} type="button" aria-pressed={amount === chip} className={guestChip(amount === chip)} onClick={() => setAmount(chip)}>
                {formatInr(parsePaise(chip))}
              </button>
            ))}
          </div>
          <label className="mt-3 block">
            <span className="mb-2 block text-sm text-muted">Or another amount (₹)</span>
            <input className={guestInput} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={touched && !check.ok && check.field === 'amount'} />
          </label>
          {touched && !check.ok && check.field === 'amount' ? <p role="alert" className="mt-1 text-sm text-danger">{check.message}</p> : null}
        </fieldset>

        <label className="block">
          <span className="mb-2 block text-sm text-muted">From</span>
          <input className={guestInput} value={name} maxLength={60} autoComplete="given-name" onChange={(e) => setName(e.target.value)} aria-invalid={touched && !check.ok && check.field === 'name'} />
          {touched && !check.ok && check.field === 'name' ? <p role="alert" className="mt-1 text-sm text-danger">{check.message}</p> : null}
        </label>

        <fieldset>
          <legend className="mb-2 text-sm text-muted">How are you sending it?</legend>
          <div className="flex flex-wrap gap-2">
            {methods.map((m) => (
              <button key={m.id} type="button" aria-pressed={method === m.id} className={guestChip(method === m.id)} onClick={() => setMethod(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
          {methodHint ? <p className="mt-2 text-sm text-muted text-pretty">{methodHint}</p> : null}
        </fieldset>

        {method === 'upi' ? (
          upiHref ? (
            <a href={upiHref} className={`${guestButtonQuiet} w-full`}>
              Open UPI app
            </a>
          ) : (
            <button type="button" className={`${guestButtonQuiet} w-full`} disabled>
              Open UPI app (choose an amount first)
            </button>
          )
        ) : null}

        <button type="submit" className={`${guestButton} w-full`} disabled={pending}>
          {pending ? 'Noting it…' : method === 'cash' ? 'I’ll give it in person' : 'I’ve sent my blessing'}
        </button>
        <button type="button" className={`${guestButtonQuiet} w-full`} onClick={onClose}>
          Not now
        </button>
        {problem ? (
          <p role="alert" className="text-center text-sm text-danger text-pretty">
            {problem}
          </p>
        ) : null}
        <p className="text-center text-sm text-muted text-pretty">
          The couple and their planning team see your name and amount so they can thank you. Your name is removed a year after the wedding.
        </p>
      </form>
    </Card>
  );
}

export default GiftsPage;
