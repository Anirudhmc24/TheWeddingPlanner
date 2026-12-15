import { getSupabase } from '@/lib/supabase';
import type { Database, TablesInsert, TablesUpdate } from '@/types/database';
import type { TaskLike, TaskStatus } from './lib/filters';

type Tables = Database['public']['Tables'];
export type TaskRow = Tables['tasks']['Row'];

export type TaskWithAssignees = TaskRow &
  TaskLike & { task_assignees: Array<{ id: string; user_id: string | null; assignee_name: string | null }> };

export async function listTasks(projectId: string): Promise<TaskWithAssignees[]> {
  const { data, error } = await getSupabase('hq')
    .from('tasks')
    .select('*, task_assignees(id, user_id, assignee_name)')
    .eq('project_id', projectId)
    .order('due_on', { ascending: true, nullsFirst: false })
    .order('priority');
  if (error) throw error;
  return data.map((t) => ({
    ...t,
    assignees: t.task_assignees.map((a) => ({ userId: a.user_id, name: a.assignee_name })),
  }));
}

export async function createTask(input: TablesInsert<'tasks'>): Promise<TaskRow> {
  const { data, error } = await getSupabase('hq').from('tasks').insert(input).select('*').single();
  if (error) throw error;
  return data;
}

export async function updateTask(id: string, patch: TablesUpdate<'tasks'>): Promise<void> {
  const { error } = await getSupabase('hq').from('tasks').update(patch).eq('id', id);
  if (error) throw error;
}

export async function setTaskStatus(id: string, status: TaskStatus): Promise<void> {
  await updateTask(id, { status, completed_at: status === 'done' ? new Date().toISOString() : null });
}

export async function deleteTask(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('tasks').delete().eq('id', id);
  if (error) throw error;
}

export async function addAssignee(projectId: string, taskId: string, who: { userId: string } | { name: string }): Promise<void> {
  const { error } = await getSupabase('hq')
    .from('task_assignees')
    .insert('userId' in who
      ? { project_id: projectId, task_id: taskId, user_id: who.userId }
      : { project_id: projectId, task_id: taskId, assignee_name: who.name });
  if (error) throw error;
}

export async function removeAssignee(assigneeId: string): Promise<void> {
  const { error } = await getSupabase('hq').from('task_assignees').delete().eq('id', assigneeId);
  if (error) throw error;
}
