/** A hairline with a small flower between two leaves. Takes its colour from the theme. */
export function Divider() {
  return (
    <div aria-hidden="true" className="flex items-center gap-3 text-accent">
      <span className="h-px flex-1 bg-line" />
      <svg viewBox="0 0 64 16" className="h-4 w-16" fill="none" stroke="currentColor" strokeWidth="1">
        <path d="M32 2l3 6-3 6-3-6zM26 8l6-3 6 3-6 3zM22 8C18 3 12 3 8 8c4 5 10 5 14 0ZM42 8c4-5 10-5 14 0-4 5-10 5-14 0ZM8 8h14M42 8h14" />
      </svg>
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}
