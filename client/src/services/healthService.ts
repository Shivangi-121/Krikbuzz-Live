import { apiClient } from './api';
import type { HealthCheckResponse } from '../types/health';

/**
 * Verifies backend availability via GET /api/health.
 */
export async function fetchBackendHealth(): Promise<HealthCheckResponse> {
  const response = await apiClient.get<HealthCheckResponse>('/api/health');
  return response.data;
}
