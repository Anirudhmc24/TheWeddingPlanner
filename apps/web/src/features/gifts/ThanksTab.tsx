import { useMemo, useState } from 'react';
import { Badge, ErrorLine, Section } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet } from '@/app/ui/styles';
import type { ProjectRow } from '@/features/projects/queries';
import { parseBrandConfig } from '@/lib/brand';
import { useAction } from '@/lib/useAsync';
import { MESSAGE_LANGUAGES, thankYouMessage, whatsappLink, type MessageLanguage } from '@/lib/whatsapp';
import { groupGivers, type Giver } from './lib/thanks';
import type { PledgeRow } from './lib/reconcile';
import { markThanked } from './queries';

export function ThanksTab({ rows, project, onChanged }: { rows: readonly PledgeRow[]; project: ProjectRow; onChanged: () => void }) {
  const [language, setLanguage] = useState<MessageLanguage>('en');
  const [copied, setCopied] = useState<string | null>(null);
  const { run, pending, error } = useAction();
  const givers = useMemo(() => groupGivers(rows), [rows]);
  const hosts = parseBrandConfig(project.brand_config).coupleNames ?? project.name;
  const waiting = givers.filter((g) => !g.thanked).length;

  const messageFor = (g: Giver) => thankYouMessage({ language, giverName: g.name, hosts });

  async function copy(g: Giver) {
    try {
      await navigator.clipboard.writeText(messageFor(g));
      setCopied(g.key);
    } catch {
      setCopied(null);
    }
  }

  return (
    <Section
      title={`Thank-yous (${waiting} waiting)`}
      actions={
        <div role="group" aria-label="Language" className="flex gap-1">
          {MESSAGE_LANGUAGES.map((l) => (
            <button key={l.id} type="button" aria-pressed={language === l.id} className={language === l.id ? hqButtonPrimary : hqButtonQuiet} onClick={() => setLanguage(l.id)}>
              {l.label}
            </button>
          ))}
        </div>
      }
    >
      {givers.length === 0 ? (
        <p className="text-muted">Once gifts are marked Received, the people to thank appear here.</p>
      ) : (
        <table className="w-full tabular-nums">
          <thead>
            <tr className="text-left text-muted">
              <th className="px-2 py-1 font-normal">Giver</th>
              <th className="px-2 py-1 text-right font-normal">Gifts</th>
              <th className="px-2 py-1 font-normal">Thanked</th>
              <th className="px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {givers.map((g) => (
              <tr key={g.key} className="border-t border-line">
                <td className="px-2 py-1">{g.name}</td>
                <td className="px-2 py-1 text-right">{g.count}</td>
                <td className="px-2 py-1">{g.thanked ? <Badge tone="ok">Done</Badge> : <Badge tone="warn">Not yet</Badge>}</td>
                <td className="px-2 py-1">
                  <div className="flex justify-end gap-1">
                    <button type="button" className={hqButtonQuiet} onClick={() => void copy(g)}>
                      {copied === g.key ? 'Copied' : 'Copy message'}
                    </button>
                    {g.phone ? (
                      <a className={hqButtonQuiet} href={whatsappLink(g.phone, messageFor(g))} target="_blank" rel="noreferrer">
                        WhatsApp
                      </a>
                    ) : null}
                    <button
                      type="button"
                      className={hqButtonQuiet}
                      disabled={pending}
                      onClick={() =>
                        void run(async () => {
                          await markThanked(g.pledgeIds, !g.thanked);
                          onChanged();
                        })
                      }
                    >
                      {g.thanked ? 'Undo' : 'Mark thanked'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-2 text-muted">The message never mentions an amount. Anonymised gifts have no name left, so they don’t appear here.</p>
      <ErrorLine message={error} />
    </Section>
  );
}
