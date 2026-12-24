export type UserStatus = 'active' | 'disabled';

export interface AuthUser {
  id: string;
  email: string;
  status: UserStatus;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  db: {
    state: string;
    connected: boolean;
  };
  timestamp: string;
}
