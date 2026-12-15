import { describe, expect, it } from 'vitest';
import { assigneeNames, DEFAULT_FILTER, filterTasks, isOverdue, type TaskLike } from './filters';

const today = '2027-01-10';
const t = (id: string, over: Partial<TaskLike> = {}): TaskLike => ({ id, status: 'todo', due_on: null, assignees: [], ...over });

const tasks: TaskLike[] = [
  t('late', { due_on: '2027-01-05', assignees: [{ userId: 'u1', name: null }] }),
  t('soon', { due_on: '2027-01-14', assignees: [{ userId: null, name: 'Amma' }] }),
  t('later', { due_on: '2027-02-01' }),
  t('done-late', { status: 'done', due_on: '2027-01-01' }),
  t('blocked', { status: 'blocked' }),
];
const ids = (list: TaskLike[]) => list.map((x) => x.id);

describe('isOverdue', () => {
  it('ignores done tasks and tasks without a date', () => {
    expect(isOverdue({ status: 'done', due_on: '2020-01-01' }, today)).toBe(false);
    expect(isOverdue({ status: 'todo', due_on: null }, today)).toBe(false);
    expect(isOverdue({ status: 'todo', due_on: today }, today)).toBe(false);
    expect(isOverdue({ status: 'in_progress', due_on: '2027-01-09' }, today)).toBe(true);
  });
});

describe('filterTasks', () => {
  it('returns everything by default', () => {
    expect(filterTasks(tasks, DEFAULT_FILTER, today, 'u1')).toHaveLength(5);
  });
  it('filters by status', () => {
    expect(ids(filterTasks(tasks, { ...DEFAULT_FILTER, status: 'blocked' }, today, 'u1'))).toEqual(['blocked']);
  });
  it('filters by assignee: me, name, unassigned', () => {
    expect(ids(filterTasks(tasks, { ...DEFAULT_FILTER, assignee: 'me' }, today, 'u1'))).toEqual(['late']);
    expect(ids(filterTasks(tasks, { ...DEFAULT_FILTER, assignee: 'amma' }, today, 'u1'))).toEqual(['soon']);
    expect(ids(filterTasks(tasks, { ...DEFAULT_FILTER, assignee: 'unassigned' }, today, 'u1'))).toEqual(['later', 'done-late', 'blocked']);
  });
  it('filters by due bucket', () => {
    expect(ids(filterTasks(tasks, { ...DEFAULT_FILTER, due: 'overdue' }, today, 'u1'))).toEqual(['late']);
    expect(ids(filterTasks(tasks, { ...DEFAULT_FILTER, due: 'week' }, today, 'u1'))).toEqual(['soon']);
    expect(ids(filterTasks(tasks, { ...DEFAULT_FILTER, due: 'no-date' }, today, 'u1'))).toEqual(['blocked']);
  });
});

describe('assigneeNames', () => {
  it('lists distinct names', () => {
    expect(assigneeNames([...tasks, t('x', { assignees: [{ userId: null, name: ' Amma ' }, { userId: null, name: 'Bhavya' }] })])).toEqual(['Amma', 'Bhavya']);
  });
});
