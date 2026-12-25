import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { fetchCurrentUser, loginWithPassword, logoutSession } from '../api/auth';
import { ApiClientError } from '../api/client';
import type { AuthUser } from '../types/auth';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isSlowWakeUp: boolean;
  sessionError: string | null;
  signIn: (email: string, password: string) => Promise<AuthUser>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSlowWakeUp, setIsSlowWakeUp] = useState<boolean>(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const refreshSession = useCallback(async () => {
    setIsLoading(true);
    setIsSlowWakeUp(false);
    setSessionError(null);
    const wakeTimer = window.setTimeout(() => {
      setIsSlowWakeUp(true);
    }, 3000);
    try {
      const response = await fetchCurrentUser();
      setUser(response.user);
      setIsSlowWakeUp(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        setUser(null);
        setIsSlowWakeUp(false);
      } else {
        setUser(null);
        setSessionError(
          err instanceof Error
            ? err.message
            : 'Unable to reach the private API server. It may still be waking up on a free tier.'
        );
      }
    } finally {
      window.clearTimeout(wakeTimer);
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const signIn = useCallback(async (email: string, password: string) => {
    const response = await loginWithPassword(email, password);
    setUser(response.user);
    setSessionError(null);
    return response.user;
  }, []);

  const signOut = useCallback(async () => {
    try {
      await logoutSession();
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isSlowWakeUp,
      sessionError,
      signIn,
      signOut,
      refreshSession,
    }),
    [user, isLoading, isSlowWakeUp, sessionError, signIn, signOut, refreshSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
