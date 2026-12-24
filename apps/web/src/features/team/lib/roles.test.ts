import { describe, expect, it } from 'vitest';
import { ACCESS_ROLE_CHOICES, canRemove, roleChoice, roleWords } from './roles';

describe('access role choices', () => {
  it('never offers owner', () => {
    expect(ACCESS_ROLE_CHOICES.map((c) => c.role as string)).not.toContain('owner');
  });

  it('pairs agency roles with org scope and client roles with project scope', () => {
    for (const c of ACCESS_ROLE_CHOICES) {
      expect(c.scope).toBe(c.role === 'planner' || c.role === 'staff' ? 'org' : 'project');
      expect(c.value).toBe(`${c.scope}:${c.role}`);
    }
  });

  it('says which roles never see vendor costs', () => {
    for (const c of ACCESS_ROLE_CHOICES.filter((choice) => choice.scope === 'project')) expect(c.detail).toContain('Never sees vendor costs');
  });

  it('finds a choice by its value and rejects anything else', () => {
    expect(roleChoice('org:staff')?.label).toBe('Staff');
    expect(roleChoice('org:owner')).toBeNull();
    expect(roleChoice('')).toBeNull();
  });
});

describe('team member helpers', () => {
  it('names roles in plain words', () => {
    expect(roleWords('client_admin')).toBe('Couple or client admin');
    expect(roleWords('something_new')).toBe('something_new');
  });

  it('never offers to remove an owner or yourself', () => {
    expect(canRemove({ role: 'owner', isYou: false })).toBe(false);
    expect(canRemove({ role: 'staff', isYou: true })).toBe(false);
    expect(canRemove({ role: 'staff', isYou: false })).toBe(true);
  });
});
