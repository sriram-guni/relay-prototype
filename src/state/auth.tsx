import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEMO_USER, SELLERS } from '../data/seed';

// Accounts come from the Relay server (server/index.mjs), which marks the pages it
// serves with <meta name="relay-api">. On GitHub Pages, `npm run dev` and
// `npm run preview` there is no tag: accounts are off and the app keeps its demo
// profile, exactly as before.

export interface User {
  id: string;
  name: string;
  email: string;
  initials: string;
}

export type AuthMode = 'signin' | 'register';

/** The answer to a sign-in or registration attempt: null when it worked. */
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
  /** What to do once signed in. */
  then?: () => void;
}

interface Auth {
  /** True when a Relay server is behind this page. */
  enabled: boolean;
  user: User | null;
  register: (name: string, email: string, password: string) => Promise<AuthError | null>;
  signIn: (email: string, password: string) => Promise<AuthError | null>;
  signOut: () => Promise<void>;
  /** Runs `then` now if signed in (or if accounts are off); otherwise asks the person to sign in first. */
  requireAuth: (then: () => void, reason: string) => void;
  openAuth: (mode: AuthMode) => void;
  prompt: Prompt | null;
  setMode: (mode: AuthMode) => void;
  closeAuth: () => void;
  /** Called by the sign-in sheet after success: closes it and continues what the person was doing. */
  finishAuth: () => void;
}

const Ctx = createContext<Auth | null>(null);
let promptCount = 0;

const apiBase = () => document.querySelector<HTMLMetaElement>('meta[name="relay-api"]')?.content || null;

/** The listings this person publishes show their own name instead of the demo profile's. */
function showAsSeller(user: User | null) {
  const me = SELLERS.find((s) => s.id === 'me');
  if (!me) return;
  me.name = user?.name ?? DEMO_USER.name;
  me.initials = user?.initials ?? DEMO_USER.initials;
}

async function call(base: string, path: string, body?: object): Promise<{ user?: User | null; error?: string; errors?: AuthError['fields'] }> {
  try {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
    });
    return await res.json();
  } catch {
    return { error: 'Can’t reach the Relay server. Check the Wi-Fi and try again.' };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const base = useMemo(apiBase, []);
  const [user, setUserState] = useState<User | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const promptRef = useRef(prompt);
  promptRef.current = prompt;

  const setUser = useCallback((u: User | null) => {
    showAsSeller(u);
    setUserState(u);
  }, []);

  // Stay signed in across reloads: the session cookie is checked on load.
  useEffect(() => {
    if (!base) return;
    call(base, 'me').then((r) => r.user !== undefined && setUser(r.user));
  }, [base, setUser]);

  const attempt = useCallback(
    async (path: string, body: object): Promise<AuthError | null> => {
      const r = await call(base!, path, body);
      if (r.user) {
        setUser(r.user);
        return null;
      }
      return { message: r.error ?? 'Something went wrong. Try again.', fields: r.errors ?? {} };
    },
    [base, setUser],
  );

  const auth = useMemo<Auth>(
    () => ({
      enabled: !!base,
      user,
      register: (name, email, password) => attempt('register', { name, email, password }),
      signIn: (email, password) => attempt('login', { email, password }),
      signOut: async () => {
        await call(base!, 'logout', {});
        setUser(null);
      },
      requireAuth: (then, reason) => (!base || user ? then() : setPrompt({ id: ++promptCount, mode: 'signin', reason, then })),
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
    [base, user, prompt, attempt, setUser],
  );

  return <Ctx.Provider value={auth}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const a = useContext(Ctx);
  if (!a) throw new Error('useAuth must be used inside AuthProvider');
  return a;
}
