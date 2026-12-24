/** What the Overview tells the signed-in person to do, most urgent first. */

export type StepSection = 'settings' | 'payments' | 'tasks' | 'intake' | 'photos' | 'events' | 'guests' | 'budget';

/** `null` means not loaded (or not visible to this role), so nothing is claimed about it. */
export interface StepFacts {
  paymentsOverdue: number | null;
  paymentsDueSoon: number | null;
  tasksOverdue: number | null;
  intakeWaiting: number | null;
  accessRequests: number | null;
  photosWaiting: number | null;
  events: number | null;
  guests: number | null;
  budgetCategories: number | null;
}

export interface NextStep {
  section: StepSection;
  title: string;
  detail: string;
  action: string;
  tone: 'danger' | 'warn' | 'plain';
}

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;

export function nextSteps(facts: StepFacts, canEdit: boolean): NextStep[] {
  const steps: NextStep[] = [];
  const add = (count: number | null, step: (n: number) => NextStep) => {
    if (count) steps.push(step(count));
  };

  add(facts.accessRequests, (n) => ({
    section: 'settings', tone: 'warn', action: 'Review requests',
    title: many(n, 'person is asking to join the team', 'people are asking to join the team'),
    detail: 'Choose what each can see, or decline.',
  }));
  add(facts.paymentsOverdue, (n) => ({
    section: 'payments', tone: 'danger', action: 'Open payments',
    title: many(n, 'payment is overdue', 'payments are overdue'),
    detail: 'Pay the vendor, then record it here.',
  }));
  add(facts.tasksOverdue, (n) => ({
    section: 'tasks', tone: 'danger', action: 'Open tasks',
    title: many(n, 'task is late', 'tasks are late'),
    detail: n === 1 ? 'Finish it or move its due date.' : 'Finish them or move their due dates.',
  }));
  add(facts.intakeWaiting, (n) => ({
    section: 'intake', tone: 'warn', action: 'Review messages',
    title: many(n, 'vendor message to check', 'vendor messages to check'),
    detail: 'Nothing is saved until you approve it.',
  }));
  add(facts.photosWaiting, (n) => ({
    section: 'photos', tone: 'warn', action: 'Review photos',
    title: many(n, 'photo waiting for approval', 'photos waiting for approval'),
    detail: 'Guests only see the ones you publish.',
  }));
  add(facts.paymentsDueSoon, (n) => ({
    section: 'payments', tone: 'warn', action: 'Open payments',
    title: many(n, 'payment due in the next 2 weeks', 'payments due in the next 2 weeks'),
    detail: 'Plan the money now.',
  }));

  // Setting up: only for someone who can do it.
  if (canEdit && facts.events === 0) {
    steps.push({ section: 'events', tone: 'plain', action: 'Add celebrations', title: 'Add your celebrations', detail: 'Guests reply to each one, so these come first.' });
  }
  if (canEdit && facts.guests === 0) {
    steps.push({ section: 'guests', tone: 'plain', action: 'Add guests', title: 'Add your guests', detail: 'Each family gets its own invitation link.' });
  }
  if (canEdit && facts.budgetCategories === 0) {
    steps.push({ section: 'budget', tone: 'plain', action: 'Set budget', title: 'Set your budget', detail: 'So you can see what is left as you book.' });
  }
  return steps;
}
