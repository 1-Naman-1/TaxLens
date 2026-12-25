import { apiRequest } from './client';
import type { ProviderStatusResponse, UsageMetricsResponse } from '../types/settings';

export function changeAccountPassword(payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ message: string }> {
  return apiRequest<{ message: string }>('/api/settings/change-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchUsageMetrics(): Promise<UsageMetricsResponse> {
  return apiRequest<UsageMetricsResponse>('/api/settings/usage', {
    method: 'GET',
  });
}

export function fetchProviderStatus(): Promise<ProviderStatusResponse> {
  return apiRequest<ProviderStatusResponse>('/api/settings/provider-status', {
    method: 'GET',
  });
}
