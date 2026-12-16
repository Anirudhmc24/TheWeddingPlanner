import { useState } from 'react';
import { hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { MESSAGE_LANGUAGES, whatsappLink, type MessageLanguage } from '@/lib/whatsapp';

export function LanguageSelect({ value, onChange }: { value: MessageLanguage; onChange: (value: MessageLanguage) => void }) {
  return (
    <select
      className={`${hqInput} w-auto!`}
      aria-label="Message language"
      value={value}
      onChange={(e) => onChange(MESSAGE_LANGUAGES.find((l) => l.id === e.target.value)?.id ?? 'en')}
    >
      {MESSAGE_LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
    </select>
  );
}

/** Copy the message, or open WhatsApp with it prefilled. Without a phone, WhatsApp asks who to send it to. */
export function MessageActions({ phone, message, label = 'message' }: { phone: string | null; message: string; label?: string }) {
  const [status, setStatus] = useState<string | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setStatus('Copied.');
    } catch {
      setStatus('Couldn’t copy.');
    }
  }

  return (
    <span className="flex shrink-0 items-center gap-2">
      <button type="button" className={hqButtonQuiet} onClick={() => void copy()}>Copy {label}</button>
      <a className={hqButtonQuiet} target="_blank" rel="noopener noreferrer" href={whatsappLink(phone, message)}>WhatsApp</a>
      <span aria-live="polite" className="text-muted">{status}</span>
    </span>
  );
}
