import axios from 'axios';

const baseURL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const AUTH_STORAGE_KEY = 'krikbuzz_auth_session';

type UnauthorizedListener = (reason: string) => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorizedResponse(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

/**
 * Reads stored JWT bearer token cleanly without importing the Zustand store (avoids cycles).
 */
function readStoredToken(): string | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown };
    return typeof parsed.token === 'string' && parsed.token.length > 0
      ? parsed.token
      : null;
  } catch {
    return null;
  }
}

/**
 * Shared Axios instance configured from VITE_API_URL.
 * Automatically attaches Bearer token when authenticated (never placed in URLs).
 */
export const apiClient = axios.create({
  baseURL,
  timeout: 10_000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = readStoredToken();
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const requestUrl = String(error.config?.url ?? '');
      const hadAuthHeader = Boolean(error.config?.headers?.Authorization);
      // Only invalidate stored sessions on authenticated endpoints (never on failed /login or /signup).
      if (hadAuthHeader && !requestUrl.includes('/api/auth/')) {
        const reason = 'Your session expired or is no longer valid. Please sign in again.';
        for (const listener of unauthorizedListeners) {
          listener(reason);
        }
      }
    }
    return Promise.reject(error);
  }
);

/**
 * Extracts a clean, user-friendly error message from Axios / network errors.
 */
export function extractApiError(error: unknown, fallback = 'Request failed. Please try again.'): {
  status: number | null;
  message: string;
} {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status ?? null;
    const data = error.response?.data as { message?: string } | undefined;
    if (data?.message) {
      return { status, message: data.message };
    }
    if (error.code === 'ECONNABORTED') {
      return { status, message: 'Request timed out. Please try again.' };
    }
    if (!error.response) {
      return { status: null, message: 'Cannot reach the server. Check your connection.' };
    }
    return { status, message: error.message || fallback };
  }
  if (error instanceof Error && error.message) {
    return { status: null, message: error.message };
  }
  return { status: null, message: fallback };
}

export { AUTH_STORAGE_KEY };
