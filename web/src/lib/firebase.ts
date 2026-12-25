import type { SessionSettings } from '@assembly/shared';
import { env, type FirebaseWebConfig } from '../env';

export interface WebUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  isAnonymous: boolean;
}

/**
 * Firebase surface used by the host flow. Everything is loaded lazily (dynamic
 * imports) so the landing page and listeners never download Firebase code.
 *
 * Firestore only ever stores session metadata in `sessions/{code}` — audio and
 * transcripts never touch it (they flow exclusively through the relay).
 */
export interface FirebaseBundle {
  currentUser(): WebUser | null;
  onChange(cb: (user: WebUser | null) => void): () => void;
  signInGoogle(): Promise<WebUser | null>;
  signInGuest(): Promise<WebUser>;
  signOut(): Promise<void>;
  idToken(): Promise<string | null>;
  /** Mirrors a new session document. Never throws; resolves false on failure. */
  saveSession(
    code: string,
    hostUid: string,
    hostName: string | null,
    settings: SessionSettings,
    expiresAtMs: number,
  ): Promise<boolean>;
  updateSessionSettings(code: string, settings: SessionSettings): Promise<boolean>;
  markSessionEnded(code: string): Promise<boolean>;
}

let bundlePromise: Promise<FirebaseBundle | null> | null = null;

/** Loads and initialises Firebase once when the build has a complete config. */
export function loadFirebase(): Promise<FirebaseBundle | null> {
  const config = env.firebase;
  if (!config) return Promise.resolve(null);
  if (!bundlePromise) {
    bundlePromise = initFirebase(config).catch((err: unknown) => {
      console.error('Firebase initialisation failed', err);
      bundlePromise = null;
      return null;
    });
  }
  return bundlePromise;
}

async function initFirebase(config: FirebaseWebConfig): Promise<FirebaseBundle> {
  const [appMod, authMod, fsMod] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
    import('firebase/firestore'),
  ]);

  const app = appMod.initializeApp({
    apiKey: config.apiKey,
    authDomain: config.authDomain,
    projectId: config.projectId,
    appId: config.appId,
  });
  const auth = authMod.getAuth(app);
  try {
    auth.languageCode = 'ar';
  } catch {
    // ignore
  }
  // Finish a redirect-based Google sign-in if the browser returned from one.
  void authMod.getRedirectResult(auth).catch(() => undefined);

  const db = fsMod.getFirestore(app);

  const toUser = (u: {
    uid: string;
    displayName: string | null;
    email: string | null;
    isAnonymous: boolean;
  } | null): WebUser | null =>
    u ? { uid: u.uid, displayName: u.displayName, email: u.email, isAnonymous: u.isAnonymous } : null;

  const bundle: FirebaseBundle = {
    currentUser: () => toUser(auth.currentUser),

    onChange: (cb) => authMod.onAuthStateChanged(auth, (u) => cb(toUser(u))),

    async signInGoogle() {
      const provider = new authMod.GoogleAuthProvider();
      try {
        const cred = await authMod.signInWithPopup(auth, provider);
        return toUser(cred.user);
      } catch (err) {
        const code = (err as { code?: string }).code ?? '';
        // Popups are blocked in many mobile in-app browsers; fall back to redirect.
        if (
          code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment'
        ) {
          await authMod.signInWithRedirect(auth, provider);
          return null;
        }
        throw err;
      }
    },

    async signInGuest() {
      const cred = await authMod.signInAnonymously(auth);
      return toUser(cred.user)!;
    },

    async signOut() {
      await authMod.signOut(auth);
    },

    async idToken() {
      const user = auth.currentUser;
      if (!user) return null;
      try {
        return await user.getIdToken();
      } catch {
        return null;
      }
    },

    async saveSession(code, hostUid, hostName, settings, expiresAtMs) {
      try {
        await fsMod.setDoc(fsMod.doc(db, 'sessions', code), {
          code,
          hostUid,
          hostName,
          status: 'live',
          sourceLang: settings.sourceLang,
          dialect: settings.dialect,
          createdAt: fsMod.serverTimestamp(),
          expiresAt: fsMod.Timestamp.fromMillis(expiresAtMs),
          listenerCount: 0,
        });
        return true;
      } catch (err) {
        console.warn('Firestore session mirror failed (non-fatal)', err);
        return false;
      }
    },

    async updateSessionSettings(code, settings) {
      try {
        await fsMod.updateDoc(fsMod.doc(db, 'sessions', code), {
          sourceLang: settings.sourceLang,
          dialect: settings.dialect,
        });
        return true;
      } catch {
        return false;
      }
    },

    async markSessionEnded(code) {
      try {
        await fsMod.updateDoc(fsMod.doc(db, 'sessions', code), {
          status: 'ended',
          endedAt: fsMod.serverTimestamp(),
        });
        return true;
      } catch {
        return false;
      }
    },
  };
  return bundle;
}

/**
 * Turns Firebase Auth errors into Arabic guidance. Returns null when the user
 * simply cancelled (nothing to show).
 */
export function describeAuthError(err: unknown): string | null {
  const code = (err as { code?: string } | null | undefined)?.code ?? '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return null;
    case 'auth/operation-not-allowed':
      return 'تسجيل الدخول بهذه الطريقة غير مفعّل في مشروع Firebase. فعّل مزوّد Anonymous و/أو Google من Authentication ← Sign-in method.';
    case 'auth/unauthorized-domain':
      return 'هذا النطاق غير مصرّح به في Firebase Authentication. أضفه في Authentication ← Settings ← Authorized domains.';
    case 'auth/network-request-failed':
      return 'تعذّر الاتصال بخدمة Firebase. تحقّق من اتصالك بالإنترنت.';
    case 'auth/too-many-requests':
      return 'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.';
    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid.-please-pass-a-valid-api-key.':
      return 'مفتاح Firebase API غير صحيح. راجع متغيّرات VITE_FIREBASE_*.';
    default:
      return 'تعذّر إكمال تسجيل الدخول. حاول مرة أخرى.';
  }
}
