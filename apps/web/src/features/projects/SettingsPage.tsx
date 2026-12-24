import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { hqButtonPrimary, hqInput } from '@/app/ui/styles';
import { BRAND_LIMITS, parseBrandConfig, type BrandConfig } from '@/lib/brand';
import { AccessRequests } from '@/features/team/AccessRequests';
import { TeamMembers } from '@/features/team/TeamMembers';
import { useHqProject } from './HqProjectContext';
import { toSettingsPatch, validateSettings, type SettingsForm } from './lib/settings';
import { listProjectMembers, updateProjectSettings, type ProjectMembers } from './queries';
import { WallSettings } from './WallSettings';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-panel">
      <h2 className="border-b border-line px-3 py-1.5 font-semibold">{title}</h2>
      <div className="p-3">{children}</div>
    </section>
  );
}

function Field({ label, error, children }: { label: string; error?: string | undefined; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-muted">{label}</span>
      {children}
      {error ? <span className="block text-danger">{error}</span> : null}
    </label>
  );
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-line py-1 last:border-b-0">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}

function formFromProject(project: ReturnType<typeof useHqProject>['project']): SettingsForm {
  return {
    startsOn: project.starts_on ?? '',
    endsOn: project.ends_on ?? '',
    upiId: project.upi_id ?? '',
    upiPayeeName: project.upi_payee_name ?? '',
    brand: parseBrandConfig(project.brand_config),
  };
}

const BRAND_FIELDS: Array<{ key: keyof BrandConfig; label: string; placeholder: string }> = [
  { key: 'coupleNames', label: 'Couple names', placeholder: 'Chandana & Aniruddh' },
  { key: 'monogram', label: 'Monogram', placeholder: 'C&A' },
  { key: 'tagline', label: 'Tagline', placeholder: 'Join us in celebrating' },
  { key: 'hashtag', label: 'Hashtag', placeholder: '#ChandanaWedsAniruddh' },
];

export function SettingsPage() {
  const { project, orgId, role, userId, replaceProject } = useHqProject();
  const editable = role.kind === 'internal';
  const [form, setForm] = useState<SettingsForm>(() => formFromProject(project));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [members, setMembers] = useState<ProjectMembers | null>(null);
  const [membersError, setMembersError] = useState<string | null>(null);
  const errors = validateSettings(form);
  const hasErrors = Object.keys(errors).length > 0;

  // Reset the form only when switching to a different project. Keying on the row
  // itself would also fire after our own save and wipe the "Saved." confirmation.
  useEffect(() => {
    setForm(formFromProject(project));
    setSaved(false);
  }, [project.id]);

  useEffect(() => {
    let active = true;
    setMembers(null);
    setMembersError(null);
    listProjectMembers(orgId, project.id)
      .then((result) => {
        if (active) setMembers(result);
      })
      .catch((error: unknown) => {
        if (active) setMembersError(error instanceof Error ? error.message : 'Request failed');
      });
    return () => {
      active = false;
    };
  }, [orgId, project.id]);

  function update<K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }

  async function onSave(event: FormEvent) {
    event.preventDefault();
    if (hasErrors || !editable) return;
    setSaving(true);
    setSaveError(null);
    try {
      replaceProject(await updateProjectSettings(project.id, toSettingsPatch(form)));
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-3">
      <header>
        <h1 className="font-display text-base font-semibold">Settings</h1>
        <p className="text-muted">
          {editable ? 'Project details used across HQ and the guest portal.' : 'Read-only for your role.'}
        </p>
      </header>

      <Section title="Project">
        <dl>
          <ReadOnly label="Name" value={project.name} />
          <ReadOnly label="Slug" value={project.slug} />
          <ReadOnly label="Timezone" value={project.timezone} />
          <ReadOnly label="Currency" value={project.currency} />
          <ReadOnly label="Status" value={project.status} />
        </dl>
      </Section>

      <form onSubmit={(e) => void onSave(e)} className="space-y-3">
        <Section title="Dates and gifts">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Starts on" error={errors.dates}>
              <input
                type="date"
                className={hqInput}
                value={form.startsOn}
                disabled={!editable}
                onChange={(e) => update('startsOn', e.target.value)}
              />
            </Field>
            <Field label="Ends on">
              <input
                type="date"
                className={hqInput}
                value={form.endsOn}
                disabled={!editable}
                onChange={(e) => update('endsOn', e.target.value)}
              />
            </Field>
            <Field label="UPI ID" error={errors.upiId}>
              <input
                className={hqInput}
                value={form.upiId}
                disabled={!editable}
                placeholder="name@bank"
                autoComplete="off"
                onChange={(e) => update('upiId', e.target.value)}
              />
            </Field>
            <Field label="UPI payee name" error={errors.upiPayeeName}>
              <input
                className={hqInput}
                value={form.upiPayeeName}
                disabled={!editable}
                autoComplete="off"
                onChange={(e) => update('upiPayeeName', e.target.value)}
              />
            </Field>
          </div>
        </Section>

        <Section title="Guest portal branding">
          <p className="mb-3 text-muted">
            Words only — shown on every guest’s invitation page. Colors and fonts are fixed by the design system. Guests
            can read these fields, so keep them public-friendly.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {BRAND_FIELDS.map(({ key, label, placeholder }) => (
              <Field key={key} label={label}>
                <input
                  className={hqInput}
                  value={form.brand[key] ?? ''}
                  maxLength={BRAND_LIMITS[key]}
                  disabled={!editable}
                  placeholder={placeholder}
                  onChange={(e) => update('brand', { ...form.brand, [key]: e.target.value })}
                />
              </Field>
            ))}
          </div>
        </Section>

        {editable ? (
          <div className="flex items-center gap-3">
            <button type="submit" className={hqButtonPrimary} disabled={saving || hasErrors}>
              {saving ? 'Saving…' : 'Save settings'}
            </button>
            {saved ? <span className="text-ok">Saved.</span> : null}
            {saveError ? (
              <span role="alert" className="text-danger">
                {saveError}
              </span>
            ) : null}
          </div>
        ) : null}
      </form>

      <WallSettings />

      {role.role === 'owner' ? <AccessRequests orgId={orgId} /> : null}

      {role.role === 'owner' ? (
        <TeamMembers />
      ) : (
        <Section title="Members">
          {membersError ? (
            <p role="alert" className="text-danger">
              {membersError}
            </p>
          ) : !members ? (
            <p className="text-muted">Loading…</p>
          ) : (
            <table className="w-full">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-1 pr-3 font-normal">Member</th>
                  <th className="py-1 pr-3 font-normal">Scope</th>
                  <th className="py-1 font-normal">Role</th>
                </tr>
              </thead>
              <tbody>
                {members.orgMembers.map((m) => (
                  <tr key={`org-${m.user_id}`} className="border-t border-line">
                    <td className="py-1 pr-3">
                      <code>{m.user_id.slice(0, 8)}</code>
                      {m.user_id === userId ? <span className="ml-2 text-accent">You</span> : null}
                    </td>
                    <td className="py-1 pr-3 text-muted">Organization</td>
                    <td className="py-1 capitalize">{m.role}</td>
                  </tr>
                ))}
                {members.projectMembers.map((m) => (
                  <tr key={`project-${m.user_id}`} className="border-t border-line">
                    <td className="py-1 pr-3">
                      <code>{m.user_id.slice(0, 8)}</code>
                      {m.user_id === userId ? <span className="ml-2 text-accent">You</span> : null}
                    </td>
                    <td className="py-1 pr-3 text-muted">Project</td>
                    <td className="py-1">{m.role.replace('_', ' ')}</td>
                  </tr>
                ))}
                {members.orgMembers.length === 0 && members.projectMembers.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="py-1 text-muted">
                      No members visible to your role.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          )}
          <p className="mt-2 text-muted">Names appear once members get a visible profile (planned).</p>
        </Section>
      )}
    </div>
  );
}

export default SettingsPage;
