// Firebase Authentication for Relay. Loaded only when the build has a Firebase config
// (npm run build:firebase), so the GitHub Pages build never downloads it.
import { initializeApp } from 'firebase/app';
import {
  applyActionCode,
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import type { AuthError, User } from './auth';

export interface FirebaseSettings {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  /** Set in .env.emulator so tests run against the local Auth emulator, never a real project. */
  emulatorUrl?: string;
}

function initialsOf(name: string) {
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

function toUser(u: FirebaseUser, name?: string): User {
  const shown = name ?? u.displayName ?? u.email?.split('@')[0] ?? 'You';
  return { id: u.uid, name: shown, email: u.email ?? '', initials: initialsOf(shown), verified: u.emailVerified };
}

/** Firebase error codes → the same plain messages the sign-in sheet shows for its own checks. */
function explain(e: unknown): AuthError {
  const code = (e as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/email-already-in-use':
      return { message: 'An account with this email already exists. Sign in instead.', fields: { email: 'Already registered.' } };
    case 'auth/invalid-email':
      return { message: 'Enter a valid email address.', fields: { email: 'Enter a valid email address.' } };
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      return { message: 'Choose a stronger password.', fields: { password: 'Choose a stronger password.' } };
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return { message: 'Email or password is incorrect.', fields: {} };
    case 'auth/too-many-requests':
      return { message: 'Too many tries. Wait a few minutes and try again.', fields: {} };
    case 'auth/network-request-failed':
      return { message: 'Can’t reach the sign-in service. Check your internet connection.', fields: {} };
    case 'auth/user-disabled':
      return { message: 'This account has been turned off.', fields: {} };
    case 'auth/operation-not-allowed':
    case 'auth/configuration-not-found':
      return { message: 'Email sign-in isn’t turned on in this Firebase project yet.', fields: {} };
    default:
      console.warn('Sign-in error', e);
      return { message: 'Something went wrong. Try again.', fields: {} };
  }
}

export function connect(settings: FirebaseSettings, onUser: (u: User | null) => void) {
  const app = initializeApp({ apiKey: settings.apiKey, authDomain: settings.authDomain, projectId: settings.projectId, appId: settings.appId });
  const auth = getAuth(app);
  if (settings.emulatorUrl) connectAuthEmulator(auth, settings.emulatorUrl, { disableWarnings: true });
  onAuthStateChanged(auth, (u) => onUser(u ? toUser(u) : null));

  /** Send the "verify your email" link; the link's Continue button brings people back here. */
  async function sendLink(u: FirebaseUser) {
    try {
      await sendEmailVerification(u, { url: window.location.origin + window.location.pathname });
    } catch (e) {
      // A site not on the project's authorized domains can still send the link, without the Continue button.
      if ((e as { code?: string })?.code === 'auth/unauthorized-continue-uri') await sendEmailVerification(u);
      else throw e;
    }
  }

  return {
    async register(name: string, email: string, password: string): Promise<User | AuthError> {
      try {
        const { user } = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(user, { displayName: name });
        await sendLink(user);
        return toUser(user, name);
      } catch (e) {
        return explain(e);
      }
    },
    async signIn(email: string, password: string): Promise<User | AuthError> {
      try {
        const { user } = await signInWithEmailAndPassword(auth, email, password);
        return toUser(user);
      } catch (e) {
        return explain(e);
      }
    },
    async signOut() {
      await signOut(auth);
    },
    async resendLink(): Promise<AuthError | null> {
      if (!auth.currentUser) return { message: 'Sign in again to get a new link.', fields: {} };
      try {
        await sendLink(auth.currentUser);
        return null;
      } catch (e) {
        return explain(e);
      }
    },
    /**
     * Finishes verification when the email link opens Relay itself. That needs
     * Authentication → Templates → Customize action URL set to this site; without it,
     * the link opens Firebase's own page and the "Check your email" step notices.
     */
    async applyVerifyLink(code: string): Promise<{ verified: boolean; user: User | null }> {
      await auth.authStateReady();
      let applied = true;
      try {
        await applyActionCode(auth, code);
      } catch {
        applied = false; // expired, or already used
      }
      const u = auth.currentUser;
      if (u) {
        try {
          await reload(u);
          if (u.emailVerified) await u.getIdToken(true);
        } catch {
          // Offline for a moment: keep what we know.
        }
      }
      return { verified: applied || !!u?.emailVerified, user: u ? toUser(u) : null };
    },
    /** Asks Firebase whether the link has been clicked yet. */
    async refresh(): Promise<User | null> {
      const u = auth.currentUser;
      if (!u) return null;
      try {
        await reload(u);
        if (u.emailVerified) await u.getIdToken(true);
      } catch {
        // Offline for a moment: keep what we know.
      }
      return toUser(u);
    },
  };
}

export type FirebaseAuth = ReturnType<typeof connect>;
