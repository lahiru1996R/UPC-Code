import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

// Initialize Firebase App strictly for Authentication (Google Sign-In / Sign-Out)
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Required Google Workspace OAuth Scopes for direct Google Sheets API access
export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
];

const provider = new GoogleAuthProvider();
SCOPES.forEach((scope) => provider.addScope(scope));
provider.setCustomParameters({
  prompt: 'select_account',
});

const TOKEN_STORAGE_KEY = 'upc_flow_google_oauth_token_v1';
const TOKEN_EXPIRY_MS = 52 * 60 * 1000; // 52 minutes (Google OAuth tokens last 60 mins)

let isSigningIn = false;
let cachedAccessToken: string | null = loadStoredAccessToken();
const tokenListeners = new Set<(hasToken: boolean) => void>();

function notifyTokenListeners() {
  const valid = Boolean(cachedAccessToken && loadStoredAccessToken());
  tokenListeners.forEach((fn) => fn(valid));
}

function loadStoredAccessToken(): string | null {
  try {
    const raw = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: string; savedAt?: number };
    if (
      parsed.token &&
      parsed.savedAt &&
      Date.now() - parsed.savedAt < TOKEN_EXPIRY_MS
    ) {
      return parsed.token;
    }
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    return null;
  } catch {
    return null;
  }
}

function saveStoredAccessToken(token: string | null) {
  try {
    if (token) {
      window.localStorage.setItem(
        TOKEN_STORAGE_KEY,
        JSON.stringify({ token, savedAt: Date.now() })
      );
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  notifyTokenListeners();
}

export function clearAccessToken(): void {
  cachedAccessToken = null;
  saveStoredAccessToken(null);
}

export function hasValidAccessToken(): boolean {
  const valid = loadStoredAccessToken();
  cachedAccessToken = valid;
  return Boolean(valid);
}

export function subscribeAccessTokenChange(
  listener: (hasToken: boolean) => void
): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export const initAuth = (
  onAuthSuccess?: (user: User, token: string | null) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    // Wait until googleSignIn() finishes storing the OAuth access token before running auth checks
    if (isSigningIn) {
      return;
    }
    if (user) {
      const token = cachedAccessToken || loadStoredAccessToken();
      cachedAccessToken = token;
      notifyTokenListeners();
      if (onAuthSuccess) {
        onAuthSuccess(user, token);
      }
    } else {
      cachedAccessToken = null;
      saveStoredAccessToken(null);
      if (onAuthFailure) {
        onAuthFailure();
      }
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const token = credential?.accessToken || '';
    cachedAccessToken = token || null;
    saveStoredAccessToken(cachedAccessToken);
    return { user: result.user, accessToken: token };
  } catch (error) {
    console.error('Google Sign-In error:', error);
    throw error;
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => {
  if (cachedAccessToken) {
    const valid = loadStoredAccessToken();
    if (valid) return valid;
  }
  const restored = loadStoredAccessToken();
  cachedAccessToken = restored;
  notifyTokenListeners();
  return restored;
};

export const logout = async (): Promise<void> => {
  await auth.signOut();
  cachedAccessToken = null;
  saveStoredAccessToken(null);
};
