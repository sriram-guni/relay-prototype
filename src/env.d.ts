/// <reference types="vite/client" />

/** Firebase web config. Public by design; read from .env.firebase (or .env.emulator in tests). */
interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_APP_ID: string;
  /** Only in .env.emulator: the local Firebase Auth emulator. */
  readonly VITE_FIREBASE_AUTH_EMULATOR?: string;
}
