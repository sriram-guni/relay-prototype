import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEMO_USER, SELLERS } from '../data/seed';
import { useStore } from './store';
import type { FirebaseAuth, FirebaseSettings } from './firebase';

// Accounts use Firebase Authentication. They are on only in builds that carry a Firebase
// config (npm run build:firebase reads .env.firebase; tests use .env.emulator). The
// GitHub Pages build, `npm run dev` and `npm run preview` have none: accounts are off
// and the app keeps its demo profile, exactly as before.
//
// A new account must open the link Firebase emails before it can reserve or publish.

export interface User {
  id: string;
  name: string;
  email: string;
  initials: string;
  /** True once the person opened the link in the verification email. */
  verified: boolean;
}

export type AuthMode = 'signin' | 'register' | 'verify';

/** Why a sign-in or registration attempt failed. */
export interface AuthError {
  message: string;
  fields: Partial<Record<'name' | 'email' | 'password', string>>;
}

interface Prompt {
  /** New for every opening, so the form starts empty each time. */
  id: number;
  mode: AuthMode;
  /** Why we are asking, e.g. "Sign in to reserve this item." */
  reason?: string;
  /** What to do once signed in and verified. */
  then?: () => void;
  /** A problem to show on the email step, e.g. an expired link. */
  notice?: string;
}

interface Auth {
  /** True when this build has accounts. */
  enabled: boolean;
  user: User | null;
  register: (name: string, email: string, password: string) => Promise<User | AuthError>;
  signIn: (email: string, password: string) => Promise<User | AuthError>;
  signOut: () => Promise<void>;
  resendLink: () => Promise<AuthError | null>;
  /** Checks whether the verification link has been opened; returns the latest user. */
  refresh: () => Promise<User | null>;
  /** Runs `then` now if signed in and verified (or if accounts are off); otherwise asks first. */
  requireAuth: (then: () => void, reason: string) => void;
  openAuth: (mode: AuthMode) => void;
  prompt: Prompt | null;
  setMode: (mode: AuthMode) => void;
  closeAuth: () => void;
  /** Called by the sign-in sheet once done: closes it and continues what the person was doing. */
  finishAuth: () => void;
}

const Ctx = createContext<Auth | null>(null);
let promptCount = 0;

function readSettings(): FirebaseSettings | null {
  const env = import.meta.env;
  if (!env.VITE_FIREBASE_API_KEY || !env.VITE_FIREBASE_PROJECT_ID) return null;
  return {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
    emulatorUrl: env.VITE_FIREBASE_AUTH_EMULATOR || undefined,
  };
}

/** The listings this person publishes show their own name instead of the demo profile's. */
function showAsSeller(user: User | null) {
  const me = SELLERS.find((s) => s.id === 'me');
  if (!me) return;
  me.name = user?.name ?? DEMO_USER.name;
  me.initials = user?.initials ?? DEMO_USER.initials;
}

const OFFLINE: AuthError = { message: 'Sign-in is still loading. Check your internet connection and try again.', fields: {} };

export function AuthProvider({ children }: { children: ReactNode }) {
  const settings = useMemo(readSettings, []);
  const [fb, setFb] = useState<FirebaseAuth | null>(null);
  const [user, setUserState] = useState<User | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const { showToast } = useStore();

  const setUser = useCallback((u: User | null) => {
    showAsSeller(u);
    setUserState(u);
  }, []);

  // Firebase keeps people signed in across reloads; it tells us who is signed in on load.
  useEffect(() => {
    if (!settings) return;
    let live = true;
    import('./firebase').then(({ connect }) => live && setFb(connect(settings, (u) => live && setUser(u))));
    return () => {
      live = false;
    };
  }, [settings, setUser]);

  // The link in the verification email opens Relay with ?mode=verifyEmail&oobCode=…
  const handledLink = useRef(false);
  useEffect(() => {
    if (!fb || handledLink.current) return;
    const url = new URL(window.location.href);
    const code = url.searchParams.get('oobCode');
    if (url.searchParams.get('mode') !== 'verifyEmail' || !code) return;
    handledLink.current = true;
    // Tidy the address bar so a reload does not try the same link again.
    for (const k of ['mode', 'oobCode', 'apiKey', 'lang', 'continueUrl', 'tenantId']) url.searchParams.delete(k);
    window.history.replaceState(null, '', url);
    fb.applyVerifyLink(code).then(({ verified, user: u }) => {
      if (u) setUser(u);
      if (verified && u) {
        showToast('Email verified. You’re all set.', 'success');
      } else if (verified) {
        setPrompt({ id: ++promptCount, mode: 'signin', reason: 'Your email is verified. Sign in to continue.' });
      } else {
        const expired = 'That link has expired or was already used.';
        if (u) setPrompt({ id: ++promptCount, mode: 'verify', notice: `${expired} Tap Resend email for a new one.` });
        else setPrompt({ id: ++promptCount, mode: 'signin', reason: `${expired} Sign in, then tap Resend email for a new one.` });
      }
    });
  }, [fb, setUser, showToast]);

  const accept = useCallback(
    (r: User | AuthError | undefined): User | AuthError => {
      if (r && 'id' in r) setUser(r);
      return r ?? OFFLINE;
    },
    [setUser],
  );
  // Only re-render the app when something about the person actually changed.
  const userRef = useRef(user);
  userRef.current = user;
  const update = useCallback((u: User) => JSON.stringify(u) !== JSON.stringify(userRef.current) && setUser(u), [setUser]);

  const auth = useMemo<Auth>(
    () => ({
      enabled: !!settings,
      user,
      register: async (name, email, password) => accept(await fb?.register(name, email, password)),
      signIn: async (email, password) => accept(await fb?.signIn(email, password)),
      signOut: async () => {
        await fb?.signOut();
        setUser(null);
      },
      resendLink: async () => (fb ? fb.resendLink() : OFFLINE),
      refresh: async () => {
        const u = (await fb?.refresh()) ?? null;
        if (u) update(u);
        return u;
      },
      requireAuth: (then, reason) => {
        if (!settings || user?.verified) then();
        else setPrompt({ id: ++promptCount, mode: user ? 'verify' : 'signin', reason, then });
      },
      openAuth: (mode) => setPrompt({ id: ++promptCount, mode }),
      prompt,
      setMode: (mode) => setPrompt((p) => (p ? { ...p, mode } : p)),
      closeAuth: () => setPrompt(null),
      finishAuth: () => {
        const then = promptRef.current?.then;
        setPrompt(null);
        // Let the sign-in sheet close before the next step opens its own sheet.
        if (then) window.setTimeout(then, 60);
      },
    }),
    [settings, fb, user, prompt, accept, setUser, update],
  );

  return <Ctx.Provider value={auth}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const a = useContext(Ctx);
  if (!a) throw new Error('useAuth must be used inside AuthProvider');
  return a;
}
