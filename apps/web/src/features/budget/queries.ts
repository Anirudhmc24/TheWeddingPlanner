import { getSupabase } from '@/lib/supabase';
import type { Database, TablesInsert, TablesUpdate } from '@/types/database';
import type { BudgetCategoryInput, BudgetLineInput } from './lib/rollup';

type Tables = Database['public']['Tables'];
export type BudgetCategoryRow = Tables['budget_categories']['Row'];

export interface BudgetData {
  categories: BudgetCategoryInput[];
  lines: BudgetLineInput[];
  /** quotation_id per line, so the UI can show which quote a line follows. */
  quoteByLine: Record<string, string | null>;
}

/** Categories + the v_budget_lines rollup (planned / committed / paid), client prices only. */
export async function loadBudget(projectId: string): Promise<BudgetData> {
  const supabase = getSupabase('hq');
  const [categories, lines, links] = await Promise.all([
    supabase.from('budget_categories').select('*').eq('project_id', projectId).order('sort').order('name'),
    supabase.from('v_budget_lines').select('*').eq('project_id', projectId),
    supabase.from('budget_lines').select('id, quotation_id').eq('project_id', projectId),
  ]);
  if (categories.error) throw categories.error;
  if (lines.error) throw lines.error;
  if (links.error) throw links.error;
  return {
    categories: categories.data.map((c) => ({ id: c.id, name: c.name, plannedAmount: c.planned_amount, sort: c.sort })),
    lines: lines.data.flatMap((l) =>
      l.budget_line_id && l.category_id && l.label !== null
        ? [
            {
              lineId: l.budget_line_id,
              categoryId: l.category_id,
              label: l.label,
              plannedAmount: l.planned_amount ?? 0,
              committedAmount: l.committed_amount ?? 0,
              paidAmount: l.paid_amount ?? 0,
            },
          ]
        : [],
    ),
    quoteByLine: Object.fromEntries(links.data.map((l) => [l.id, l.quotation_id])),
  };
}

export async function addCategory(input: TablesInsert<'budget_categories'>): Promise<void> {
  const { error } = await getSupabase('hq').from('budget_categories').insert(input);
  if (error) throw error;
}

export async function updateCategory(id: string, patch: TablesUpdate<'budget_categories'>): Promise<void> {
  const { error } = await getSupabase('hq').from('budget_categories').update(patch).eq('id', id);
  if (error) throw error;
}

export async function deleteCategory(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('budget_categories').delete().eq('id', id);
  if (error) throw error;
}

export async function addLine(input: TablesInsert<'budget_lines'>): Promise<void> {
  const { error } = await getSupabase('hq').from('budget_lines').insert(input);
  if (error) throw error;
}

export async function updateLine(id: string, patch: TablesUpdate<'budget_lines'>): Promise<void> {
  const { error } = await getSupabase('hq').from('budget_lines').update(patch).eq('id', id);
  if (error) throw error;
}

export async function deleteLine(id: string): Promise<void> {
  const { error } = await getSupabase('hq').from('budget_lines').delete().eq('id', id);
  if (error) throw error;
}
