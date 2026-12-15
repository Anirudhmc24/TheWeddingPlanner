import { parsePaise, sumPaise, type Paise } from '@/lib/money';

export interface BudgetCategoryInput {
  id: string;
  name: string;
  plannedAmount: string | number;
  sort: number;
}
export interface BudgetLineInput {
  lineId: string;
  categoryId: string;
  label: string;
  plannedAmount: string | number;
  committedAmount: string | number;
  paidAmount: string | number;
}

export interface CategoryRollup {
  id: string;
  name: string;
  /** The category's own target as entered (0 when unset). */
  target: Paise;
  /** The target when set, otherwise the sum of its lines. */
  planned: Paise;
  lines: Paise;
  committed: Paise;
  paid: Paise;
  /** planned − committed; negative means over budget. */
  remaining: Paise;
  overBudget: boolean;
  lineItems: BudgetLineInput[];
}

export interface BudgetRollup {
  categories: CategoryRollup[];
  planned: Paise;
  committed: Paise;
  paid: Paise;
  remaining: Paise;
}

export function rollupBudget(categories: readonly BudgetCategoryInput[], lines: readonly BudgetLineInput[]): BudgetRollup {
  const rolled = [...categories]
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
    .map<CategoryRollup>((category) => {
      const lineItems = lines.filter((l) => l.categoryId === category.id);
      const linesPlanned = sumPaise(lineItems.map((l) => parsePaise(l.plannedAmount)));
      const target = parsePaise(category.plannedAmount);
      const planned = target > 0n ? target : linesPlanned;
      const committed = sumPaise(lineItems.map((l) => parsePaise(l.committedAmount)));
      const paid = sumPaise(lineItems.map((l) => parsePaise(l.paidAmount)));
      return {
        id: category.id,
        name: category.name,
        target,
        planned,
        lines: linesPlanned,
        committed,
        paid,
        remaining: planned - committed,
        overBudget: committed > planned,
        lineItems,
      };
    });
  const planned = sumPaise(rolled.map((c) => c.planned));
  const committed = sumPaise(rolled.map((c) => c.committed));
  return {
    categories: rolled,
    planned,
    committed,
    paid: sumPaise(rolled.map((c) => c.paid)),
    remaining: planned - committed,
  };
}
