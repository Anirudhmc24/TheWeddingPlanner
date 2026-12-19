import { useState, type FormEvent } from 'react';
import { Badge, ErrorLine, Field, KpiStrip, Loading, PageHeader } from '@/app/ui/layout';
import { hqButtonPrimary, hqButtonQuiet, hqInput } from '@/app/ui/styles';
import { useHqProject } from '@/features/projects/HqProjectContext';
import { listProjectMembers } from '@/features/projects/queries';
import { formatShortDate, todayIn } from '@/lib/dates';
import { useAction, useAsync } from '@/lib/useAsync';
import {
  assigneeNames,
  DEFAULT_FILTER,
  filterTasks,
  isOverdue,
  TASK_STATUSES,
  type DueFilter,
  type TaskFilter,
  type TaskStatus,
} from './lib/filters';
import {
  addAssignee,
  createTask,
  deleteTask,
  listTasks,
  removeAssignee,
  setTaskStatus,
  updateTask,
  type TaskWithAssignees,
} from './queries';

const STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', in_progress: 'In progress', blocked: 'Blocked', done: 'Done' };
const PRIORITY_LABEL: Record<number, string> = { 1: 'Urgent', 2: 'Normal', 3: 'Low', 4: 'Someday' };

export function TasksPage() {
  const { projectId, orgId, project, role, userId } = useHqProject();
  const editable = role.canEdit;
  const today = todayIn(project.timezone);
  const tasks = useAsync(() => listTasks(projectId), [projectId]);
  const members = useAsync(() => listProjectMembers(orgId, projectId), [orgId, projectId]);
  const [filter, setFilter] = useState<TaskFilter>(DEFAULT_FILTER);

  const all = tasks.data ?? [];
  const visible = filterTasks(all, filter, today, userId);
  const names = assigneeNames(all);
  const people = [
    ...(members.data?.orgMembers ?? []).map((m) => ({ userId: m.user_id, label: `${m.role} ${m.user_id.slice(0, 6)}` })),
    ...(members.data?.projectMembers ?? []).map((m) => ({ userId: m.user_id, label: `${m.role.replace('_', ' ')} ${m.user_id.slice(0, 6)}` })),
  ];
  const overdue = all.filter((t) => isOverdue(t, today)).length;

  return (
    <div className="space-y-3">
      <PageHeader title="Tasks" description="Who is doing what, and by when." />
      {tasks.data ? (
        <KpiStrip
          items={[
            { label: 'Open', value: all.filter((x) => x.status !== 'done').length },
            { label: 'Overdue', value: overdue, tone: overdue > 0 ? 'danger' : undefined },
            { label: 'Blocked', value: all.filter((x) => x.status === 'blocked').length },
            { label: 'Done', value: all.filter((x) => x.status === 'done').length, tone: 'ok' },
          ]}
        />
      ) : null}

      {editable ? <NewTask projectId={projectId} userId={userId} onCreated={tasks.reload} /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <select className={`${hqInput} w-auto!`} value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value as TaskFilter['status'] })} aria-label="Status filter">
          <option value="all">Any status</option>
          {TASK_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select className={`${hqInput} w-auto!`} value={filter.assignee} onChange={(e) => setFilter({ ...filter, assignee: e.target.value })} aria-label="Assignee filter">
          <option value="all">Anyone</option>
          <option value="me">Me</option>
          <option value="unassigned">Unassigned</option>
          {names.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <select className={`${hqInput} w-auto!`} value={filter.due} onChange={(e) => setFilter({ ...filter, due: e.target.value as DueFilter })} aria-label="Due filter">
          <option value="all">Any date</option>
          <option value="overdue">Overdue</option>
          <option value="week">Due this week</option>
          <option value="no-date">No date</option>
        </select>
        <button type="button" className={hqButtonQuiet} onClick={() => setFilter(DEFAULT_FILTER)}>Clear</button>
      </div>

      <ErrorLine message={tasks.error} />
      {tasks.loading && !tasks.data ? <Loading what="tasks" /> : null}

      <div className="grid gap-3 md:grid-cols-4">
        {TASK_STATUSES.map((status) => {
          const column = visible.filter((t) => t.status === status);
          return (
            <section key={status} className="rounded-card border border-line bg-panel">
              <h2 className="border-b border-line px-3 py-1.5 font-semibold">
                {STATUS_LABEL[status]} <span className="text-muted">{column.length}</span>
              </h2>
              <ul className="divide-y divide-line">
                {column.map((task) => (
                  <TaskCard key={task.id} task={task} today={today} userId={userId} people={people} editable={editable} projectId={projectId} onChange={tasks.reload} />
                ))}
                {column.length === 0 ? <li className="p-2 text-muted">Nothing here</li> : null}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function NewTask({ projectId, userId, onCreated }: { projectId: string; userId: string; onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [priority, setPriority] = useState('2');
  const { run, pending, error } = useAction();

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    const created = await run(() =>
      createTask({ project_id: projectId, title: title.trim(), due_on: dueOn || null, priority: Number(priority), created_by: userId }),
    );
    if (created) {
      setTitle('');
      setDueOn('');
      onCreated();
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-wrap items-end gap-2 rounded-card border border-line bg-panel p-3">
      <Field label="New task"><input className={`${hqInput} w-72`} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Confirm the band's sound check" /></Field>
      <Field label="Due"><input type="date" className={hqInput} value={dueOn} onChange={(e) => setDueOn(e.target.value)} /></Field>
      <Field label="Priority">
        <select className={hqInput} value={priority} onChange={(e) => setPriority(e.target.value)}>
          {[1, 2, 3, 4].map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
        </select>
      </Field>
      <button type="submit" className={hqButtonPrimary} disabled={pending || !title.trim()}>Add task</button>
      <ErrorLine message={error} />
    </form>
  );
}

function TaskCard({
  task,
  today,
  userId,
  people,
  editable,
  projectId,
  onChange,
}: {
  task: TaskWithAssignees;
  today: string;
  userId: string;
  people: Array<{ userId: string; label: string }>;
  editable: boolean;
  projectId: string;
  onChange: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { run, error } = useAction();
  const late = isOverdue(task, today);

  return (
    <li className="space-y-1 p-2">
      <button type="button" className="text-left font-medium hover:underline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {task.title}
      </button>
      <div className="flex flex-wrap items-center gap-1 text-muted">
        {task.due_on ? <Badge tone={late ? 'danger' : 'muted'}>{late ? 'Overdue · ' : ''}{formatShortDate(task.due_on)}</Badge> : null}
        {task.priority === 1 ? <Badge tone="warn">Urgent</Badge> : null}
        {task.task_assignees.map((a) => (
          <Badge key={a.id} tone="accent">
            {a.assignee_name ?? (a.user_id === userId ? 'Me' : (a.user_id ?? '').slice(0, 6))}
          </Badge>
        ))}
      </div>
      {editable ? (
        <select
          className={hqInput}
          value={task.status}
          aria-label={`Status of ${task.title}`}
          onChange={(e) => void run(async () => { await setTaskStatus(task.id, e.target.value as TaskStatus); onChange(); })}
        >
          {TASK_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      ) : null}
      {open ? <TaskEditor task={task} userId={userId} people={people} editable={editable} projectId={projectId} onChange={onChange} /> : null}
      <ErrorLine message={error} />
    </li>
  );
}

function TaskEditor({
  task,
  userId,
  people,
  editable,
  projectId,
  onChange,
}: {
  task: TaskWithAssignees;
  userId: string;
  people: Array<{ userId: string; label: string }>;
  editable: boolean;
  projectId: string;
  onChange: () => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? '');
  const [dueOn, setDueOn] = useState(task.due_on ?? '');
  const [priority, setPriority] = useState(String(task.priority));
  const [assignee, setAssignee] = useState('');
  const [freeName, setFreeName] = useState('');
  const { run, pending, error } = useAction();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    const done = await run(() =>
      updateTask(task.id, { title: title.trim(), description: description.trim() || null, due_on: dueOn || null, priority: Number(priority) }).then(() => true),
    );
    if (done) onChange();
  }

  async function assign() {
    const name = freeName.trim();
    const done = await run(async () => {
      if (name) await addAssignee(projectId, task.id, { name });
      else if (assignee) await addAssignee(projectId, task.id, { userId: assignee });
      else return false;
      return true;
    });
    if (done) {
      setFreeName('');
      setAssignee('');
      onChange();
    }
  }

  return (
    <div className="space-y-2 rounded-card border border-line bg-bg p-2">
      <form onSubmit={(e) => void save(e)} className="space-y-2">
        <Field label="Title"><input className={hqInput} value={title} disabled={!editable} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Details"><textarea className={hqInput} rows={2} value={description} disabled={!editable} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Due"><input type="date" className={hqInput} value={dueOn} disabled={!editable} onChange={(e) => setDueOn(e.target.value)} /></Field>
          <Field label="Priority">
            <select className={hqInput} value={priority} disabled={!editable} onChange={(e) => setPriority(e.target.value)}>
              {[1, 2, 3, 4].map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </Field>
        </div>
        {editable ? (
          <div className="flex items-center gap-2">
            <button type="submit" className={hqButtonPrimary} disabled={pending || !title.trim()}>Save</button>
            <button
              type="button"
              className="text-danger hover:underline"
              onClick={() => void run(async () => { if (!window.confirm(`Delete "${task.title}"?`)) return; await deleteTask(task.id); onChange(); })}
            >
              Delete task
            </button>
          </div>
        ) : null}
      </form>

      <div>
        <span className="text-muted">Assignees</span>
        <ul className="space-y-0.5">
          {task.task_assignees.map((a) => (
            <li key={a.id} className="flex justify-between">
              <span>{a.assignee_name ?? (a.user_id === userId ? 'Me' : `Member ${(a.user_id ?? '').slice(0, 6)}`)}</span>
              {editable ? <button type="button" className="text-danger hover:underline" onClick={() => void run(async () => { await removeAssignee(a.id); onChange(); })}>Remove</button> : null}
            </li>
          ))}
          {task.task_assignees.length === 0 ? <li className="text-muted">Unassigned</li> : null}
        </ul>
        {editable ? (
          <div className="mt-1 grid grid-cols-2 gap-1">
            <select className={hqInput} value={assignee} onChange={(e) => { setAssignee(e.target.value); setFreeName(''); }} aria-label="Assign a team member">
              <option value="">Team member…</option>
              <option value={userId}>Me</option>
              {people.filter((p) => p.userId !== userId).map((p) => <option key={p.userId} value={p.userId}>{p.label}</option>)}
            </select>
            <input className={hqInput} placeholder="or a name (no account)" value={freeName} onChange={(e) => { setFreeName(e.target.value); setAssignee(''); }} />
            <button type="button" className={`${hqButtonQuiet} col-span-2`} disabled={!assignee && !freeName.trim()} onClick={() => void assign()}>Add assignee</button>
          </div>
        ) : null}
      </div>
      <ErrorLine message={error} />
    </div>
  );
}

export default TasksPage;
