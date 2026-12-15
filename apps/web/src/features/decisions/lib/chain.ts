export interface DecisionLike {
  id: string;
  decided_on: string;
  created_at: string;
  supersedes_id: string | null;
}

export type AnnotatedDecision<T extends DecisionLike> = T & {
  /** Id of the newer decision that replaced this one, if any. */
  supersededBy: string | null;
  /** True when nothing has replaced this decision yet. */
  current: boolean;
};

/** Newest first; marks every decision that a later one supersedes. */
export function annotateDecisions<T extends DecisionLike>(decisions: readonly T[]): Array<AnnotatedDecision<T>> {
  const replacedBy = new Map<string, string>();
  for (const d of decisions) {
    if (d.supersedes_id) replacedBy.set(d.supersedes_id, d.id);
  }
  return [...decisions]
    .sort((a, b) => b.decided_on.localeCompare(a.decided_on) || b.created_at.localeCompare(a.created_at))
    .map((d) => {
      const supersededBy = replacedBy.get(d.id) ?? null;
      return { ...d, supersededBy, current: supersededBy === null };
    });
}

/** The chain a decision belongs to, oldest → newest, following supersedes_id both ways. */
export function chainOf<T extends DecisionLike>(decisions: readonly T[], id: string): T[] {
  const byId = new Map(decisions.map((d) => [d.id, d]));
  const next = new Map<string, T>();
  for (const d of decisions) if (d.supersedes_id) next.set(d.supersedes_id, d);

  let head = byId.get(id);
  const seen = new Set<string>();
  while (head?.supersedes_id && byId.has(head.supersedes_id) && !seen.has(head.id)) {
    seen.add(head.id);
    head = byId.get(head.supersedes_id);
  }
  const chain: T[] = [];
  const guard = new Set<string>();
  for (let cur = head; cur && !guard.has(cur.id); cur = next.get(cur.id)) {
    guard.add(cur.id);
    chain.push(cur);
  }
  return chain;
}
