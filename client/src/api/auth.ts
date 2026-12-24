import { apiRequest } from './client';
import type { AuthUser, HealthResponse } from '../types/auth';

export interface AuthUserResponse {
  user: AuthUser;
}

export interface LogoutResponse {
  message: string;
}

export function loginWithPassword(email: string, password: string): Promise<AuthUserResponse> {
  return apiRequest<AuthUserResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function logoutSession(): Promise<LogoutResponse> {
  return apiRequest<LogoutResponse>('/api/auth/logout', {
    method: 'POST',
  });
}

export function fetchCurrentUser(): Promise<AuthUserResponse> {
  return apiRequest<AuthUserResponse>('/api/auth/me', {
    method: 'GET',
  });
}

export function fetchHealthStatus(): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/api/health', {
    method: 'GET',
  });
}
