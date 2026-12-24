import { describe, expect, it } from 'vitest';
import { nextSteps, type StepFacts } from './next-steps';

const quiet: StepFacts = {
  paymentsOverdue: 0, paymentsDueSoon: 0, tasksOverdue: 0, intakeWaiting: 0, accessRequests: 0, photosWaiting: 0,
  events: 2, guests: 10, budgetCategories: 3,
};

describe('nextSteps', () => {
  it('says nothing when there is nothing to do', () => {
    expect(nextSteps(quiet, true)).toEqual([]);
  });

  it('claims nothing about what has not loaded', () => {
    const unknown = Object.fromEntries(Object.keys(quiet).map((key) => [key, null])) as unknown as StepFacts;
    expect(nextSteps(unknown, true)).toEqual([]);
  });

  it('puts overdue work first and counts in plain words', () => {
    const steps = nextSteps({ ...quiet, photosWaiting: 3, tasksOverdue: 1, paymentsOverdue: 2 }, true);
    expect(steps.map((s) => s.title)).toEqual(['2 payments are overdue', '1 task is late', '3 photos waiting for approval']);
  });

  it('puts people waiting to join first', () => {
    const steps = nextSteps({ ...quiet, accessRequests: 2, paymentsOverdue: 1 }, true);
    expect(steps.map((s) => s.title)).toEqual(['2 people are asking to join the team', '1 payment is overdue']);
  });

  it('asks only someone who can edit to set things up', () => {
    const empty = { ...quiet, events: 0, guests: 0, budgetCategories: 0 };
    expect(nextSteps(empty, true).map((s) => s.section)).toEqual(['events', 'guests', 'budget']);
    expect(nextSteps(empty, false)).toEqual([]);
  });
});
