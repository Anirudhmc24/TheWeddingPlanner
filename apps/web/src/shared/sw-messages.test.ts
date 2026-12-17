import { describe, expect, it } from 'vitest';
import { isSkipWaitingMessage } from './sw-messages';

describe('isSkipWaitingMessage', () => {
  it('accepts the message workbox-window sends', () => {
    expect(isSkipWaitingMessage({ type: 'SKIP_WAITING' })).toBe(true);
  });
  it('still accepts the bare string', () => {
    expect(isSkipWaitingMessage('SKIP_WAITING')).toBe(true);
  });
  it.each([undefined, null, 'skip', 42, {}, { type: 'OTHER' }, { type: 'skip_waiting' }, ['SKIP_WAITING']])('ignores %j', (data) => {
    expect(isSkipWaitingMessage(data)).toBe(false);
  });
});
