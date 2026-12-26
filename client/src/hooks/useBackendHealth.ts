import { useEffect } from 'react';
import { useConnectionStore } from '../store/useConnectionStore';

/**
 * Triggers the backend health check once when the application mounts.
 */
export function useBackendHealth(): void {
  const checkHealth = useConnectionStore((state) => state.checkHealth);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);
}
