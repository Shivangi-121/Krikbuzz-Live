import { create } from 'zustand';
import { fetchBackendHealth } from '../services/healthService';
import type { BackendConnectionStatus } from '../types/health';

interface ConnectionState {
  status: BackendConnectionStatus;
  lastCheckedAt: string | null;
  errorMessage: string | null;
  checkHealth: () => Promise<void>;
}

export const useConnectionStore = create<ConnectionState>((set) => ({
  status: 'connecting',
  lastCheckedAt: null,
  errorMessage: null,

  checkHealth: async () => {
    set({ status: 'connecting', errorMessage: null });
    try {
      const data = await fetchBackendHealth();
      if (data.status === 'ok') {
        set({
          status: 'connected',
          lastCheckedAt: new Date().toLocaleTimeString(),
          errorMessage: null,
        });
      } else {
        set({
          status: 'disconnected',
          lastCheckedAt: new Date().toLocaleTimeString(),
          errorMessage: 'Unexpected health response',
        });
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to reach backend server';
      set({
        status: 'disconnected',
        lastCheckedAt: new Date().toLocaleTimeString(),
        errorMessage: message,
      });
    }
  },
}));
