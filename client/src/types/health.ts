export type BackendConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface HealthCheckResponse {
  status: string;
}
