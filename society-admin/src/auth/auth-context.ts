import { createContext, useContext } from 'react';

export type Session = { name: string; email: string; role: string; initials: string };

export type SignInResult = { ok: true } | { ok: false; error: string };

export type Auth = {
  user: Session | null;
  /** connected: still finding out whether the browser has a session (the cookie); nothing redirects until we know */
  restoring: boolean;
  /** why the last session ended (signed out for inactivity, elsewhere…), for the sign-in page */
  notice: string | null;
  signIn: (email: string, password: string, remember: boolean) => Promise<SignInResult>;
  signOut: (why?: string) => void;
};

/** Demo-only account — there is no backend; the real build uses Trinize OTP login. */
export const DEMO_ACCOUNT = { email: 'sanjana.rao@prestigelakeside.in', password: 'Lakeside@2026' };

export const AuthCtx = createContext<Auth | null>(null);

export function useAuth() {
  const a = useContext(AuthCtx);
  if (!a) throw new Error('useAuth must be used inside <AuthProvider>');
  return a;
}
