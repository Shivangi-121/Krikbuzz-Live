import { create } from 'zustand';
import { AUTH_STORAGE_KEY, extractApiError, onUnauthorizedResponse } from '../services/api';
import { loginUser, signupUser, type AuthUser } from '../services/authService';

interface StoredSession {
  token: string;
  user: AuthUser;
}

function loadInitialSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      parsed.user &&
      typeof parsed.user.id === 'string' &&
      typeof parsed.user.email === 'string'
    ) {
      return { token: parsed.token, user: parsed.user };
    }
    return null;
  } catch {
    return null;
  }
}

function persistSession(session: StoredSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (session) {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

interface AuthState {
  token: string | null;
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  modalOpen: boolean;
  modalMode: 'login' | 'signup';
  openAuthModal: (mode?: 'login' | 'signup') => void;
  closeAuthModal: () => void;
  clearError: () => void;
  login: (email: string, password: string) => Promise<boolean>;
  signup: (name: string, email: string, password: string) => Promise<boolean>;
  logout: () => void;
}

const initial = loadInitialSession();

/**
 * Auth state store backed by the existing bearer-JWT API.
 * Note: Token is persisted in localStorage because the backend uses Authorization: Bearer
 * headers rather than HttpOnly cookies.
 */
export const useAuthStore = create<AuthState>((set) => ({
  token: initial?.token ?? null,
  user: initial?.user ?? null,
  loading: false,
  error: null,
  modalOpen: false,
  modalMode: 'login',

  openAuthModal: (mode = 'login') => set({ modalOpen: true, modalMode: mode, error: null }),
  closeAuthModal: () => set({ modalOpen: false, error: null }),
  clearError: () => set({ error: null }),

  login: async (email, password) => {
    set({ loading: true, error: null });
    try {
      const data = await loginUser({ email, password });
      persistSession({ token: data.token, user: data.user });
      set({ token: data.token, user: data.user, loading: false, modalOpen: false, error: null });
      return true;
    } catch (err) {
      const { message } = extractApiError(err, 'Login failed. Please check your credentials.');
      set({ loading: false, error: message });
      return false;
    }
  },

  signup: async (name, email, password) => {
    set({ loading: true, error: null });
    try {
      const data = await signupUser({ name, email, password });
      persistSession({ token: data.token, user: data.user });
      set({ token: data.token, user: data.user, loading: false, modalOpen: false, error: null });
      return true;
    } catch (err) {
      const { message } = extractApiError(err, 'Signup failed. Please try again.');
      set({ loading: false, error: message });
      return false;
    }
  },

  logout: () => {
    persistSession(null);
    set({ token: null, user: null, error: null });
  },
}));

// Clear stale/invalid JWT sessions automatically on authenticated HTTP 401 responses.
// Preserves the current page & selected match and prompts the user to sign in again.
onUnauthorizedResponse((reason) => {
  const { token, user } = useAuthStore.getState();
  if (!token && !user) return;
  persistSession(null);
  useAuthStore.setState({
    token: null,
    user: null,
    loading: false,
    error: reason,
    modalOpen: true,
    modalMode: 'login',
  });
});
