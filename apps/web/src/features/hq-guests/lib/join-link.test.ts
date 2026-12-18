import { describe, expect, it } from 'vitest';
import { joinUrl, parseCap, walkInSummary } from './join-link';

describe('join link', () => {
  it('builds the venue URL on this origin', () => {
    expect(joinUrl('https://wedding.example', 'abc_DEF-123')).toBe('https://wedding.example/join/abc_DEF-123');
  });

  it('accepts a cap from 0 to 500 and nothing else', () => {
    expect(parseCap('50')).toBe(50);
    expect(parseCap(' 0 ')).toBe(0);
    expect(parseCap('500')).toBe(500);
    for (const bad of ['501', '-1', '', '5.5', 'abc', '1000', '1e2']) expect(parseCap(bad)).toBeNull();
  });

  it('summarises how many have joined', () => {
    expect(walkInSummary(3, 50, true)).toBe('3 joined of 50.');
    expect(walkInSummary(50, 50, true)).toContain('full');
    expect(walkInSummary(3, 50, false)).toBe('Joining is off. 3 joined.');
  });
});
