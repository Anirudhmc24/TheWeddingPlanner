import { describe, expect, it } from 'vitest';
import { classifyClaimError, InvalidInviteError } from './claim';

describe('classifyClaimError', () => {
  it('treats SQLSTATE 22023 and empty results as an invalid invite', () => {
    expect(classifyClaimError({ code: '22023', message: 'invalid invite' })).toBe('invalid');
    expect(classifyClaimError(new InvalidInviteError())).toBe('invalid');
  });

  it('treats everything else as retryable', () => {
    expect(classifyClaimError({ code: '28000', message: 'sign in first' })).toBe('retry');
    expect(classifyClaimError({ code: '500' })).toBe('retry');
    expect(classifyClaimError(new TypeError('Failed to fetch'))).toBe('retry');
    expect(classifyClaimError(null)).toBe('retry');
    expect(classifyClaimError('boom')).toBe('retry');
  });
});
