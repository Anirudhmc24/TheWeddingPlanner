import { useState } from 'react';
import { useInvite } from '@/features/invite/InviteContext';
import { Card, PageTitle, Status } from '@/features/invite/ui/kit';
import { guestButton } from '@/features/invite/ui/styles';
import { readPublicEnv } from '@/lib/env';
import { useAction, useAsync } from '@/lib/useAsync';
import { ConsentCard, type ConsentSubmit } from './ConsentCard';
import { consentMessage } from './lib/errors';
import { formatDay } from './lib/format';
import { noticeFor } from './lib/notice';
import { vaultStep } from './lib/status';
import { deleteMyFaceData, fetchVaultStatus, grantConsent } from './queries';
import { SelfieStep } from './SelfieStep';
import { VaultGallery } from './VaultGallery';

function codeOf(error: unknown): { code?: string | undefined; message?: string | undefined } {
  return typeof error === 'object' && error !== null ? (error as { code?: string; message?: string }) : {};
}

export function VaultPage() {
  const { claim, project } = useInvite();
  const status = useAsync(fetchVaultStatus, [claim.guestId]);
  const withdraw = useAction();
  const [consentPending, setConsentPending] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function agree(value: ConsentSubmit) {
    const current = status.data?.currentPolicyVersion;
    if (!current) return;
    setConsentPending(true);
    setConsentError(null);
    try {
      await grantConsent({ projectId: project.id, guestId: claim.guestId, policyVersion: current, ...value });
      status.reload();
    } catch (error) {
      setConsentError(consentMessage(codeOf(error)));   // the code is turned into a sentence; it is never shown
    } finally {
      setConsentPending(false);
    }
  }

  async function deleteFaceData() {
    setDeleteError(null);
    const done = await withdraw.run(() => deleteMyFaceData().then(() => true));
    if (done) status.reload();
    else setDeleteError('That didn’t go through. Check your connection and try again.');
  }

  const data = status.data;
  const step = data ? vaultStep(data, readPublicEnv().vaultOpen) : null;
  const notice = data ? noticeFor(data.currentPolicyVersion) : null;

  return (
    <div className="space-y-6">
      <PageTitle title="Your photos">Find the pictures the photographer took of you.</PageTitle>
      {!data ? <Status error={status.error} loading={status.loading} onRetry={status.reload} /> : null}

      {step === 'walk_in' ? (
        <Card>
          <p className="text-center text-pretty">The photo finder is for invited guests. Games, the camera and wishes are all yours to enjoy.</p>
        </Card>
      ) : null}

      {step === 'soon' ? (
        <Card>
          <p className="text-center text-pretty">Your photos will appear here after the celebrations begin. There’s nothing you need to do yet.</p>
        </Card>
      ) : null}

      {/* A yes already given can always be taken back, even while the photo finder is not open. */}
      {step === 'soon' && data?.consented ? (
        <div className="text-center">
          <button type="button" className="min-h-11 px-3 text-sm text-muted underline" disabled={withdraw.pending} onClick={() => void deleteFaceData()}>
            Changed your mind? Take back my yes
          </button>
          {deleteError ? (
            <p role="alert" className="text-sm text-danger">
              {deleteError}
            </p>
          ) : null}
        </div>
      ) : null}

      {step === 'closed' ? (
        <Card>
          <p className="text-center text-pretty">
            The photo finder has closed for these celebrations. If you’d like pictures from the day, just ask the couple or their event team.
          </p>
        </Card>
      ) : null}

      {step === 'notice_updated' ? (
        <Card>
          <p className="text-center text-pretty">We’ve just updated our note about this. Please refresh the page to read it.</p>
          <div className="mt-4 text-center">
            <button type="button" className={guestButton} onClick={() => window.location.reload()}>
              Refresh
            </button>
          </div>
        </Card>
      ) : null}

      {step === 'consent' && data && notice ? (
        <ConsentCard
          notice={notice}
          isMinor={data.isMinor}
          pending={consentPending}
          error={consentError}
          onAgree={(value) => void agree(value)}
        />
      ) : null}

      {step === 'selfie' ? (
        <div className="space-y-4">
          <SelfieStep onEnrolled={status.reload} />
          <p className="text-center">
            <button type="button" className="min-h-11 px-3 text-sm text-muted underline" disabled={withdraw.pending} onClick={() => void deleteFaceData()}>
              Changed your mind? Take back my yes
            </button>
          </p>
          {deleteError ? (
            <p role="alert" className="text-center text-sm text-danger">
              {deleteError}
            </p>
          ) : null}
        </div>
      ) : null}

      {step === 'gallery' && data ? (
        <VaultGallery
          keptUntil={formatDay(data.consentExpiresAt, project.timezone)}
          onDelete={() => void deleteFaceData()}
          deleting={withdraw.pending}
          deleteError={deleteError}
        />
      ) : null}
    </div>
  );
}

export default VaultPage;
