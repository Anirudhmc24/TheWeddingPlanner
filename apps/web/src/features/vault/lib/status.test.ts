import { describe, expect, it } from 'vitest';
import { readPublicEnv } from '@/lib/env';
import { vaultStep, type VaultStatus } from './status';

const base: VaultStatus = {
  consented: false,
  consentPolicyVersion: null,
  currentPolicyVersion: null,
  enrolled: false,
  consentExpiresAt: null,
  windowOpen: true,
  isMinor: false,
  walkIn: false,
};

describe('vaultStep while the vault is not open', () => {
  it('asks for no consent and no selfie', () => {
    expect(vaultStep(base, false)).toBe('soon');
    expect(vaultStep({ ...base, consented: true }, false)).toBe('soon');
  });

  it('still tells a walk-in the vault is for invited guests', () => {
    expect(vaultStep({ ...base, walkIn: true }, false)).toBe('walk_in');
  });

  it('opens only when the flag is exactly "true"', () => {
    const env = { VITE_SUPABASE_URL: 'u', VITE_SUPABASE_ANON_KEY: 'k' };
    expect(readPublicEnv(env).vaultOpen).toBe(false);
    expect(readPublicEnv({ ...env, VITE_VAULT_OPEN: '1' }).vaultOpen).toBe(false);
    expect(readPublicEnv({ ...env, VITE_VAULT_OPEN: 'true' }).vaultOpen).toBe(true);
  });
});
