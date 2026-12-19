import { useState, type FormEvent } from 'react';
import { Badge, ErrorLine, Field, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { formatInr, isMoneyInput, parsePaise } from '@/lib/money';
import { useAction } from '@/lib/useAsync';
import { barPercent, isGeneralRow, type GiftProgressRow } from './lib/progress';
import { createExperience, updateExperience, type Experience, type ExperienceInput } from './queries';

const EMPTY: ExperienceInput = { title: '', description: '', target: '', sort: 0, active: true };

function toInput(e: Experience): ExperienceInput {
  return { title: e.title, description: e.description ?? '', target: e.target_amount === null ? '' : String(e.target_amount), sort: e.sort, active: e.is_active };
}

interface Props {
  projectId: string;
  progress: readonly GiftProgressRow[];
  experiences: readonly Experience[];
  /** Agency staff, client_admin and family. A viewer sees percentages only. */
  editable: boolean;
  onChanged: () => void;
}

export function ExperiencesTab({ projectId, progress, experiences, editable, onChanged }: Props) {
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const percentById = new Map(progress.filter((r) => !isGeneralRow(r)).map((r) => [r.id, r]));
  const general = progress.find(isGeneralRow);
  const current = editing && editing !== 'new' ? experiences.find((e) => e.id === editing) : undefined;

  if (!editable) {
    return (
      <Section title="How the experiences are coming along">
        <table className="w-full tabular-nums">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-2 py-1 font-normal">Experience</th>
              <th className="px-2 py-1 font-normal">Progress</th>
              <th className="px-2 py-1 text-right font-normal">Blessings</th>
            </tr>
          </thead>
          <tbody>
            {progress.map((r) => (
              <tr key={r.id ?? 'general'} className="border-t border-line">
                <td className="px-2 py-1">{isGeneralRow(r) ? 'Blessings for the couple' : r.title}</td>
                <td className="px-2 py-1">{isGeneralRow(r) ? '—' : r.is_full ? 'Fully blessed' : typeof r.percent === 'number' ? `${barPercent(r)}%` : 'No target'}</td>
                <td className="px-2 py-1 text-right">{r.pledge_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    );
  }

  return (
    <div className="space-y-3">
      <Section
        title={`Experiences (${experiences.length})`}
        actions={
          <button type="button" className={hqButtonQuiet} onClick={() => setEditing('new')}>
            Add experience
          </button>
        }
      >
        {experiences.length === 0 ? (
          <p className="text-muted">No experiences yet. Guests can still send a blessing to the couple.</p>
        ) : (
          <table className="w-full tabular-nums">
            <thead>
              <tr className="text-left text-muted">
                <th className="px-2 py-1 font-normal">Experience</th>
                <th className="px-2 py-1 text-right font-normal">Target</th>
                <th className="px-2 py-1 text-right font-normal">Counted</th>
                <th className="px-2 py-1 text-right font-normal">%</th>
                <th className="px-2 py-1 text-right font-normal">Blessings</th>
                <th className="px-2 py-1 font-normal">Shown to guests</th>
                <th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {experiences.map((e) => {
                const p = percentById.get(e.id);
                return (
                  <tr key={e.id} className="border-t border-line">
                    <td className="px-2 py-1">{e.title}</td>
                    <td className="px-2 py-1 text-right">{e.target_amount === null ? '—' : formatInr(parsePaise(e.target_amount))}</td>
                    <td className="px-2 py-1 text-right">{formatInr(parsePaise(e.pledged_amount))}</td>
                    <td className="px-2 py-1 text-right">{p && typeof p.percent === 'number' ? `${barPercent(p)}%` : '—'}</td>
                    <td className="px-2 py-1 text-right">{p?.pledge_count ?? 0}</td>
                    <td className="px-2 py-1">{e.is_active ? <Badge tone="ok">Open</Badge> : <Badge>Closed</Badge>}</td>
                    <td className="px-2 py-1 text-right">
                      <button type="button" className={hqButtonQuiet} onClick={() => setEditing(e.id)}>
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="mt-2 text-muted">
          “Counted” is gifts still to check plus gifts received; unmatched and cancelled ones drop out.
          {general ? ` ${general.pledge_count} blessing${general.pledge_count === 1 ? '' : 's'} for the couple have no experience.` : ''} Guests see a percentage, never rupees.
        </p>
      </Section>
      {editing === 'new' || current ? (
        <ExperienceForm
          key={editing}
          projectId={projectId}
          id={current ? current.id : null}
          initial={current ? toInput(current) : EMPTY}
          onDone={() => {
            setEditing(null);
            onChanged();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

function ExperienceForm({ projectId, id, initial, onDone, onCancel }: { projectId: string; id: string | null; initial: ExperienceInput; onDone: () => void; onCancel: () => void }) {
  const [form, setForm] = useState(initial);
  const { run, pending, error } = useAction();
  const targetOk = form.target.trim() === '' || isMoneyInput(form.target);
  const valid = form.title.trim().length > 0 && targetOk;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const saved = await run(async () => {
      if (id) await updateExperience(id, form);
      else await createExperience(projectId, form);
      return true;
    });
    if (saved) onDone();
  }

  return (
    <Section title={id ? 'Edit experience' : 'New experience'}>
      <form onSubmit={(e) => void submit(e)} className="grid grid-cols-2 gap-3">
        <Field label="Title">
          <input className={hqInput} value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Target in rupees (optional)" error={targetOk ? undefined : 'Use digits with up to two decimals.'}>
          <input className={hqInput} inputMode="decimal" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} />
        </Field>
        <Field label="Description (optional)">
          <input className={hqInput} value={form.description} maxLength={500} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Order">
          <input className={hqInput} type="number" value={form.sort} onChange={(e) => setForm({ ...form, sort: Number(e.target.value) || 0 })} />
        </Field>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
          Open to guests
        </label>
        <div className="col-span-2 flex items-center gap-2">
          <button type="submit" className={hqButtonPrimary} disabled={pending || !valid}>
            {pending ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className={hqButtonQuiet} onClick={onCancel}>
            Cancel
          </button>
          <ErrorLine message={error} />
        </div>
      </form>
    </Section>
  );
}
