import { daysBetween } from '@/lib/dates';

export type TaskStatus = 'todo' | 'in_progress' | 'blocked' | 'done';
export const TASK_STATUSES: readonly TaskStatus[] = ['todo', 'in_progress', 'blocked', 'done'];
export type DueFilter = 'all' | 'overdue' | 'week' | 'no-date';

export interface TaskLike {
  id: string;
  status: TaskStatus;
  due_on: string | null;
  assignees: Array<{ userId: string | null; name: string | null }>;
}

export interface TaskFilter {
  status: TaskStatus | 'all';
  /** 'all', 'me', 'unassigned', or a free-text assignee name. */
  assignee: string;
  due: DueFilter;
}

export const DEFAULT_FILTER: TaskFilter = { status: 'all', assignee: 'all', due: 'all' };

export function isOverdue(task: Pick<TaskLike, 'status' | 'due_on'>, today: string): boolean {
  if (task.status === 'done' || !task.due_on) return false;
  const days = daysBetween(today, task.due_on);
  return days !== null && days < 0;
}

function matchesAssignee(task: TaskLike, assignee: string, userId: string): boolean {
  if (assignee === 'all') return true;
  if (assignee === 'unassigned') return task.assignees.length === 0;
  if (assignee === 'me') return task.assignees.some((a) => a.userId === userId);
  const wanted = assignee.trim().toLowerCase();
  return task.assignees.some((a) => a.name?.trim().toLowerCase() === wanted);
}

function matchesDue(task: TaskLike, due: DueFilter, today: string): boolean {
  switch (due) {
    case 'all':
      return true;
    case 'no-date':
      return task.due_on === null;
    case 'overdue':
      return isOverdue(task, today);
    case 'week': {
      if (task.status === 'done' || !task.due_on) return false;
      const days = daysBetween(today, task.due_on);
      return days !== null && days >= 0 && days <= 7;
    }
  }
}

export function filterTasks<T extends TaskLike>(tasks: readonly T[], filter: TaskFilter, today: string, userId: string): T[] {
  return tasks.filter(
    (t) =>
      (filter.status === 'all' || t.status === filter.status) &&
      matchesAssignee(t, filter.assignee, userId) &&
      matchesDue(t, filter.due, today),
  );
}

/** Distinct free-text assignee names, for the filter dropdown. */
export function assigneeNames(tasks: readonly TaskLike[]): string[] {
  const names = new Set<string>();
  for (const t of tasks) for (const a of t.assignees) if (a.name?.trim()) names.add(a.name.trim());
  return [...names].sort((a, b) => a.localeCompare(b));
}
