import { createContext, useContext } from 'react';
import type { BrandConfig } from '@/lib/brand';
import type { GuestProject, InviteClaim } from './queries';

export interface InviteValue {
  token: string;
  claim: InviteClaim;
  project: GuestProject;
  brand: BrandConfig;
  /** Joined with the venue code: Games, Camera and Wishes only. */
  walkIn: boolean;
}

export const InviteContext = createContext<InviteValue | null>(null);

export function useInvite(): InviteValue {
  const value = useContext(InviteContext);
  if (!value) throw new Error('useInvite must be used under <InviteBootstrap>');
  return value;
}
