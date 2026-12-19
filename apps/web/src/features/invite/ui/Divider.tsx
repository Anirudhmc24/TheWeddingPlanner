/** A kolam between two gold threads: looped petals around a ring of dots (pulli). */
export function Divider() {
  return (
    <div aria-hidden="true" className="flex items-center gap-3 text-accent">
      <span className="h-px flex-1 bg-gold" />
      <svg viewBox="0 0 96 32" className="h-8 w-24" fill="none" stroke="currentColor" strokeWidth="1.3">
        <path d="M48 3C40 10 40 22 48 29C56 22 56 10 48 3ZM35 16C42 8 54 8 61 16C54 24 42 24 35 16ZM35 16C28 8 18 8 14 16C18 24 28 24 35 16ZM61 16C68 8 78 8 82 16C78 24 68 24 61 16Z" />
        <g fill="currentColor" stroke="none">
          <circle cx="48" cy="16" r="2.4" />
          <circle cx="37" cy="6" r="1.5" />
          <circle cx="59" cy="6" r="1.5" />
          <circle cx="37" cy="26" r="1.5" />
          <circle cx="59" cy="26" r="1.5" />
          <circle cx="24" cy="16" r="1.5" />
          <circle cx="72" cy="16" r="1.5" />
          <circle cx="7" cy="16" r="1.5" />
          <circle cx="89" cy="16" r="1.5" />
        </g>
      </svg>
      <span className="h-px flex-1 bg-gold" />
    </div>
  );
}
