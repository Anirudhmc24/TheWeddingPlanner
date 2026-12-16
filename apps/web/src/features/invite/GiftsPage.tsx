import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { Link } from 'react-router';
import { paths } from '@/app/paths';
import { buildUpiUri, isValidVpa, upiCopyText } from '@/lib/upi';
import { useAsync } from '@/lib/useAsync';
import { useInvite } from './InviteContext';
import { fetchUpiCard } from './queries';
import { Card, PageTitle, Status } from './ui/kit';
import { guestButton, guestButtonQuiet } from './ui/styles';

export function GiftsPage() {
  const { token, project, brand } = useInvite();
  const { data, error, loading, reload } = useAsync(() => fetchUpiCard(project.id), [project.id]);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');

  if (!data) return <Status error={error} loading={loading} onRetry={reload} />;
  const vpa = data.upiId && isValidVpa(data.upiId) ? data.upiId : null;
  const payeeName = data.payeeName?.trim() || brand.coupleNames || project.name;
  const uri = vpa ? buildUpiUri({ vpa, payeeName, note: 'With our blessings' }) : null;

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
      <PageTitle title="Send your blessings">
        Your presence is the gift. If you’d also like to send something, you can do it here.
      </PageTitle>
      {vpa && uri ? (
        <Card>
          <div className="text-center">
            {/* Dark modules on a light ground, from the theme's own fg and panel tokens, so it scans. */}
            <QRCodeSVG
              value={uri}
              size={208}
              marginSize={4}
              level="M"
              fgColor="var(--wh-fg)"
              bgColor="var(--wh-panel)"
              title="UPI QR code"
              className="mx-auto h-auto max-w-full rounded-card border border-line"
            />
            <p className="mt-4 font-display text-xl leading-snug [overflow-wrap:anywhere]">{payeeName}</p>
            <p className="mt-1 text-muted [overflow-wrap:anywhere]">{vpa}</p>
            <div className="mt-5 flex flex-col gap-3">
              <a href={uri} className={guestButton}>
                Open UPI app
              </a>
              <button type="button" className={guestButtonQuiet} onClick={() => void copyId(vpa)}>
                Copy UPI ID
              </button>
            </div>
            <p aria-live="polite" className={`mt-2 text-sm ${copy === 'failed' ? 'text-danger' : 'text-ok'}`}>
              {copy === 'copied' ? 'UPI ID copied.' : copy === 'failed' ? 'Couldn’t copy. Press and hold the UPI ID above instead.' : ''}
            </p>
            <p className="mt-3 text-sm text-muted text-pretty">
              On an iPhone, copy the UPI ID and paste it into your UPI app. Some apps limit a QR code scanned from a saved
              screenshot to ₹2,000.
            </p>
          </div>
        </Card>
      ) : (
        <p className="text-center text-muted">There’s nothing to set up today. Just come and celebrate with us.</p>
      )}
      <div className="text-center">
        <Link to={paths.invite(token, 'wishes')} className={guestButtonQuiet}>
          Leave a wish instead
        </Link>
      </div>
    </div>
  );
}

export default GiftsPage;
