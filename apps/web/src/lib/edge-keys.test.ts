import { describe, expect, it } from 'vitest';
import { fromKeyObject, publishableKey, secretKey } from '../../../../supabase/functions/_shared/keys';

const env = (vars: Record<string, string>) => (name: string) => vars[name];

describe('edge function key lookup', () => {
  it('prefers the dedicated edge_functions secret key over default and legacy', () => {
    const e = env({
      SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_default', edge_functions: 'sb_secret_edge', media_worker: 'sb_secret_worker' }),
      SUPABASE_SERVICE_ROLE_KEY: 'legacy',
    });
    expect(secretKey(e)).toBe('sb_secret_edge');
  });

  it('never picks the media worker key', () => {
    expect(secretKey(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ media_worker: 'sb_secret_worker' }) }))).toBe('');
  });

  it('falls back to default, then to the legacy variable', () => {
    expect(secretKey(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_default' }) }))).toBe('sb_secret_default');
    expect(secretKey(env({ SUPABASE_SERVICE_ROLE_KEY: 'legacy' }))).toBe('legacy');
  });

  it('reads the publishable key, with the legacy anon key as fallback', () => {
    expect(publishableKey(env({ SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_x' }), SUPABASE_ANON_KEY: 'legacy' }))).toBe('sb_publishable_x');
    expect(publishableKey(env({ SUPABASE_ANON_KEY: 'legacy-anon' }))).toBe('legacy-anon');
  });

  it('treats malformed or non-object JSON as absent', () => {
    expect(fromKeyObject('{not json', ['default'])).toBe('');
    expect(fromKeyObject('"text"', ['default'])).toBe('');
    expect(fromKeyObject('null', ['default'])).toBe('');
    expect(fromKeyObject(JSON.stringify({ default: 7 }), ['default'])).toBe('');
    expect(fromKeyObject(undefined, ['default'])).toBe('');
  });

  it('returns an empty string when nothing is configured', () => {
    expect(secretKey(env({}))).toBe('');
    expect(publishableKey(env({}))).toBe('');
  });
});
