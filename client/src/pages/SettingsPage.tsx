import { Activity, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { fetchHealthStatus } from '../api/auth';
import { useAuth } from '../context/AuthContext';
import type { HealthResponse } from '../types/auth';

export function SettingsPage() {
  const { user } = useAuth();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const checkHealth = useCallback(async () => {
    setCheckingHealth(true);
    setHealthError(null);
    try {
      const result = await fetchHealthStatus();
      setHealth(result);
    } catch (err) {
      setHealth(null);
      setHealthError(err instanceof Error ? err.message : 'Health check failed.');
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="border-b border-[#E4E4E7] pb-4">
        <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">Settings</h1>
        <p className="mt-1 text-[13px] text-[#52525B]">
          Authorised account metadata, backend health, and deferred usage/data controls.
        </p>
      </header>

      <div className="mt-6 space-y-6">
        {/* Account Details */}
        <section
          aria-labelledby="account-settings-heading"
          className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
        >
          <div className="flex items-center gap-2 border-b border-[#E4E4E7] pb-3">
            <User className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
            <h2 id="account-settings-heading" className="text-sm font-semibold text-[#09090B]">
              Authorised Account
            </h2>
          </div>

          <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
            <div>
              <dt className="font-medium text-[#71717A]">Email</dt>
              <dd className="mt-1 font-mono text-[13px] text-[#09090B]">{user?.email ?? '—'}</dd>
            </div>
            <div>
              <dt className="font-medium text-[#71717A]">Account Status</dt>
              <dd className="mt-1 font-mono text-[13px] text-[#09090B]">{user?.status ?? '—'}</dd>
            </div>
            <div>
              <dt className="font-medium text-[#71717A]">Last Login</dt>
              <dd className="mt-1 font-mono text-[13px] text-[#09090B]">
                {user?.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'First session'}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-[#71717A]">Access Mode</dt>
              <dd className="mt-1 text-[13px] text-[#09090B]">
                Single-user private workspace (public signup disabled)
              </dd>
            </div>
          </dl>
        </section>

        {/* Backend & Database Health */}
        <section
          aria-labelledby="system-health-heading"
          className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
        >
          <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
              <h2 id="system-health-heading" className="text-sm font-semibold text-[#09090B]">
                API &amp; Database Status
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void checkHealth()}
              disabled={checkingHealth}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            >
              <RefreshCw
                className={`h-3 w-3 ${checkingHealth ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>

          {healthError ? (
            <p className="mt-3 text-xs text-[#991B1B]">{healthError}</p>
          ) : health ? (
            <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
              <div>
                <dt className="font-medium text-[#71717A]">API Status</dt>
                <dd className="mt-1 font-mono text-[13px] text-[#09090B]">{health.status}</dd>
              </div>
              <div>
                <dt className="font-medium text-[#71717A]">MongoDB State</dt>
                <dd className="mt-1 font-mono text-[13px] text-[#09090B]">
                  {health.db.state} ({health.db.connected ? 'connected' : 'disconnected'})
                </dd>
              </div>
              <div>
                <dt className="font-medium text-[#71717A]">Checked At</dt>
                <dd className="mt-1 font-mono text-[13px] text-[#09090B]">
                  {new Date(health.timestamp).toLocaleTimeString()}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-3 text-xs text-[#71717A]">Checking backend health...</p>
          )}
        </section>

        {/* Privacy & Deferred Controls */}
        <section
          aria-labelledby="privacy-controls-heading"
          className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
        >
          <div className="flex items-center gap-2 border-b border-[#E4E4E7] pb-3">
            <ShieldCheck className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
            <h2 id="privacy-controls-heading" className="text-sm font-semibold text-[#09090B]">
              Usage, AI Providers &amp; Data Controls
            </h2>
          </div>
          <p className="mt-3 text-[13px] leading-relaxed text-[#52525B]">
            No AI provider calls, vector search queries, or object storage uploads are active in
            Phase 1. Token usage tracking (FR-15), Gemini / Qdrant / R2 status indicators, and
            research history deletion controls will be enabled here in Phases 4–8.
          </p>
        </section>
      </div>
    </div>
  );
}
