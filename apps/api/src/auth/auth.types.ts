import type { UserRole } from '@prisma/client';

export interface AuthPrincipal {
  sub: string;
  libraryOwnerId?: string;
  email: string;
  username: string;
  role: UserRole;
  authVersion: number;
  kind: 'browser';
  canViewPrivate: boolean;
  privacyVisibleUntil: string | null;
}

export function libraryOwnerIdOf(principal: Pick<AuthPrincipal, 'sub' | 'libraryOwnerId'>): string {
  return principal.libraryOwnerId || principal.sub;
}

export interface BrowserSession {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    username: string;
    role: UserRole;
  };
}
