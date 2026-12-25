import {
  Activity,
  AlertTriangle,
  BarChart3,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { deleteAllResearchHistory } from '../api/research';
import {
  changeAccountPassword,
  fetchProviderStatus,
  fetchUsageMetrics,
} from '../api/settings';
import { useAuth } from '../context/AuthContext';
import type { ProviderStatusResponse, UsageMetricsResponse } from '../types/settings';

type SettingsTab = 'account' | 'usage' | 'providers' | 'privacy';

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof User }> = [
  { id: 'account', label: 'Account', icon: User },
  { id: 'usage', label: 'Usage & Quotas', icon: BarChart3 },
  { id: 'providers', label: 'Provider & Corpus Health', icon: Activity },
  { id: 'privacy', label: 'Privacy & Data Controls', icon: ShieldCheck },
];

function StatusPill({
  ok,
  okLabel,
  badLabel,
}: {
  ok: boolean;
  okLabel: string;
  badLabel: string;
}) {
  return (
    <span
      className={[
        'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px]',
        ok
          ? 'border-[#18181B]/25 bg-[#F4F4F5] text-[#09090B]'
          : 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]',
      ].join(' ')}
    >
      {ok ? okLabel : badLabel}
    </span>
  );
}

export function SettingsPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<SettingsTab>('account');

  // Change Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwSubmitting, setPwSubmitting] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  // Usage state
  const [usage, setUsage] = useState<UsageMetricsResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [selectedWindow, setSelectedWindow] = useState<'last24h' | 'last7d' | 'last30d'>('last30d');

  // Provider Health state
  const [providerStatus, setProviderStatus] = useState<ProviderStatusResponse | null>(null);
  const [providerLoading, setProviderLoading] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);

  // Delete all research state
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteMessage, setBulkDeleteMessage] = useState<string | null>(null);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);

  const loadUsage = useCallback(async () => {
    setUsageLoading(true);
    setUsageError(null);
    try {
      const res = await fetchUsageMetrics();
      setUsage(res);
    } catch (err) {
      setUsageError(err instanceof Error ? err.message : 'Unable to fetch usage metrics.');
    } finally {
      setUsageLoading(false);
    }
  }, []);

  const loadProviders = useCallback(async () => {
    setProviderLoading(true);
    setProviderError(null);
    try {
      const res = await fetchProviderStatus();
      setProviderStatus(res);
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : 'Unable to fetch provider status.');
    } finally {
      setProviderLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsage();
    void loadProviders();
  }, [loadUsage, loadProviders]);

  const handleChangePassword = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);

    if (newPassword.length < 10) {
      setPwError('New password must be at least 10 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPwError('New passwords do not match.');
      return;
    }

    setPwSubmitting(true);
    try {
      const res = await changeAccountPassword({ currentPassword, newPassword });
      setPwSuccess(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      // Clear local auth context and return to login after brief notice
      setTimeout(() => {
        void signOut().then(() => navigate('/login', { replace: true }));
      }, 1500);
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setPwSubmitting(false);
    }
  };

  const handleBulkDelete = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBulkDeleteError(null);
    setBulkDeleteMessage(null);

    if (deleteConfirmText.trim() !== 'DELETE_ALL_RESEARCH') {
      setBulkDeleteError('Type DELETE_ALL_RESEARCH exactly to confirm bulk deletion.');
      return;
    }

    setBulkDeleting(true);
    try {
      const res = await deleteAllResearchHistory();
      setBulkDeleteMessage(
        `Deleted ${res.deletedSessions} session(s), ${res.deletedMessages} message(s), and ${res.deletedResults} saved result(s).`
      );
      setDeleteConfirmText('');
    } catch (err) {
      setBulkDeleteError(
        err instanceof Error ? err.message : 'Failed to delete research history.'
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const activeBucket = usage?.windows[selectedWindow];

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="border-b border-[#E4E4E7] pb-4">
        <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">Settings</h1>
        <p className="mt-1 text-[13px] text-[#52525B]">
          Authorised account security, AI usage &amp; quotas, live provider health, and privacy controls.
        </p>
      </header>

      {/* Tab Navigation */}
      <nav
        aria-label="Settings sections"
        className="mt-5 flex flex-wrap gap-1 border-b border-[#E4E4E7] pb-2"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={[
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900',
                active
                  ? 'bg-[#18181B] text-[#FFFFFF]'
                  : 'text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B]',
              ].join(' ')}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mt-6 space-y-6">
        {/* ACCOUNT TAB */}
        {activeTab === 'account' && (
          <>
            <section
              aria-labelledby="account-details-heading"
              className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
            >
              <h2 id="account-details-heading" className="border-b border-[#E4E4E7] pb-3 text-sm font-semibold text-[#09090B]">
                Authorised Account
              </h2>
              <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
                <div>
                  <dt className="font-medium text-[#71717A]">Email</dt>
                  <dd className="mt-1 font-mono text-[13px] text-[#09090B]">{user?.email ?? '—'}</dd>
                </div>
                <div>
                  <dt className="font-medium text-[#71717A]">Status</dt>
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
                    Private single-user workspace (public registration disabled)
                  </dd>
                </div>
              </dl>
            </section>

            <section
              aria-labelledby="change-password-heading"
              className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
            >
              <div className="flex items-center gap-2 border-b border-[#E4E4E7] pb-3">
                <KeyRound className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
                <h2 id="change-password-heading" className="text-sm font-semibold text-[#09090B]">
                  Change Password
                </h2>
              </div>

              <form onSubmit={(e) => void handleChangePassword(e)} className="mt-4 max-w-md space-y-3">
                <div>
                  <label htmlFor="current-password" className="block text-xs font-medium text-[#09090B]">
                    Current Password
                  </label>
                  <input
                    id="current-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-2 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  />
                </div>
                <div>
                  <label htmlFor="new-password" className="block text-xs font-medium text-[#09090B]">
                    New Password (minimum 10 characters)
                  </label>
                  <input
                    id="new-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={10}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-2 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  />
                </div>
                <div>
                  <label htmlFor="confirm-new-password" className="block text-xs font-medium text-[#09090B]">
                    Confirm New Password
                  </label>
                  <input
                    id="confirm-new-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-2 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  />
                </div>

                {pwError && (
                  <p role="alert" className="rounded border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                    {pwError}
                  </p>
                )}
                {pwSuccess && (
                  <p role="status" className="rounded border border-[#18181B]/25 bg-[#F4F4F5] px-3 py-2 text-xs text-[#09090B]">
                    {pwSuccess}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={pwSubmitting}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3.5 py-2 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60"
                >
                  {pwSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>Update Password</span>
                </button>
              </form>
            </section>
          </>
        )}

        {/* USAGE & QUOTAS TAB */}
        {activeTab === 'usage' && (
          <section className="space-y-4">
            <div className="rounded-lg border border-[#EAB308]/35 bg-[#FEFCE8] p-4 text-xs text-[#854D0E]">
              <p className="font-semibold">Free-Tier Usage Notice</p>
              <p className="mt-1 leading-relaxed">
                External AI and hosting providers enforce rate limits, daily quotas, and changing
                terms. TaxLens India does not promise unlimited free usage. Token counts reflect
                provider-reported metadata where available; costs remain unspecified unless verified
                pricing is configured.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1" role="group" aria-label="Usage window">
                {(
                  [
                    ['last24h', 'Last 24h'],
                    ['last7d', 'Last 7d'],
                    ['last30d', 'Last 30d'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedWindow(key)}
                    className={[
                      'rounded-md border px-2.5 py-1 text-xs font-medium',
                      selectedWindow === key
                        ? 'border-[#18181B] bg-[#18181B] text-[#FFFFFF]'
                        : 'border-[#E4E4E7] bg-[#FFFFFF] text-[#52525B] hover:bg-[#F4F4F5]',
                    ].join(' ')}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void loadUsage()}
                disabled={usageLoading}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
              >
                <RefreshCw className={`h-3 w-3 ${usageLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>

            {usageError ? (
              <p className="rounded border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                {usageError}
              </p>
            ) : activeBucket && usage ? (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
                    <p className="text-[11px] font-medium text-[#71717A]">Total Requests</p>
                    <p className="mt-1 font-mono text-lg font-semibold text-[#09090B]">
                      {activeBucket.totalRequests}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
                    <p className="text-[11px] font-medium text-[#71717A]">Input / Output Tokens</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-[#09090B]">
                      {activeBucket.totalInputTokens.toLocaleString()} /{' '}
                      {activeBucket.totalOutputTokens.toLocaleString()}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
                    <p className="text-[11px] font-medium text-[#71717A]">Quota / Rate Errors</p>
                    <p className="mt-1 font-mono text-lg font-semibold text-[#991B1B]">
                      {activeBucket.rateLimitedOrQuotaCount}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
                    <p className="text-[11px] font-medium text-[#71717A]">Retrieval Cache Hits</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-[#09090B]">
                      {usage.cache.hits} hit / {usage.cache.misses} miss
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-[#71717A]">
                      {usage.cache.size}/{usage.cache.maxEntries} entries
                    </p>
                  </div>
                </div>

                {/* Operation Breakdown */}
                <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
                  <h3 className="border-b border-[#E4E4E7] pb-2 text-xs font-semibold uppercase tracking-wider text-[#52525B]">
                    Breakdown by Operation Type
                  </h3>
                  {Object.keys(activeBucket.byOperationType).length === 0 ? (
                    <p className="mt-3 text-xs text-[#71717A]">
                      No AI or embedding operations recorded in this window.
                    </p>
                  ) : (
                    <table className="mt-3 min-w-full divide-y divide-[#E4E4E7] text-xs">
                      <thead className="text-left text-[11px] text-[#71717A]">
                        <tr>
                          <th className="py-2 pr-4">Operation</th>
                          <th className="py-2 px-3 text-right">Requests</th>
                          <th className="py-2 px-3 text-right">Input Tokens</th>
                          <th className="py-2 pl-3 text-right">Output Tokens</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E4E7] font-mono">
                        {Object.entries(activeBucket.byOperationType).map(([op, stats]) => (
                          <tr key={op}>
                            <td className="py-2 pr-4 text-[#09090B]">{op}</td>
                            <td className="py-2 px-3 text-right">{stats.requests}</td>
                            <td className="py-2 px-3 text-right">{stats.inputTokens.toLocaleString()}</td>
                            <td className="py-2 pl-3 text-right">{stats.outputTokens.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Recent 20 Usage Records */}
                <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
                  <h3 className="border-b border-[#E4E4E7] pb-2 text-xs font-semibold uppercase tracking-wider text-[#52525B]">
                    Recent Activity Log (Latest 20)
                  </h3>
                  {usage.recentLogs.length === 0 ? (
                    <p className="mt-3 text-xs text-[#71717A]">No usage records logged yet.</p>
                  ) : (
                    <div className="mt-3 overflow-x-auto">
                      <table className="min-w-full divide-y divide-[#E4E4E7] text-xs">
                        <thead className="text-left text-[11px] text-[#71717A]">
                          <tr>
                            <th className="py-2 pr-3">Time</th>
                            <th className="py-2 px-2">Operation</th>
                            <th className="py-2 px-2">Model</th>
                            <th className="py-2 px-2">Status</th>
                            <th className="py-2 px-2 text-right">Tokens</th>
                            <th className="py-2 pl-2 text-right">Latency</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E4E7] font-mono text-[11px]">
                          {usage.recentLogs.map((row) => (
                            <tr key={row.id}>
                              <td className="py-2 pr-3 whitespace-nowrap text-[#71717A]">
                                {new Date(row.createdAt).toLocaleString()}
                              </td>
                              <td className="py-2 px-2 text-[#09090B]">{row.operationType}</td>
                              <td className="py-2 px-2 text-[#52525B]">{row.model}</td>
                              <td className="py-2 px-2">
                                <span
                                  className={[
                                    'rounded border px-1 py-0.5 text-[10px]',
                                    row.requestStatus === 'SUCCESS'
                                      ? 'border-[#E4E4E7] bg-[#F4F4F5] text-[#09090B]'
                                      : 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]',
                                  ].join(' ')}
                                >
                                  {row.requestStatus}
                                </span>
                              </td>
                              <td className="py-2 px-2 text-right text-[#09090B]">
                                {row.totalTokens !== null ? row.totalTokens.toLocaleString() : '—'}
                              </td>
                              <td className="py-2 pl-2 text-right text-[#71717A]">
                                {row.durationMs}ms
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <p className="text-xs text-[#71717A]">Loading usage metrics...</p>
            )}
          </section>
        )}

        {/* PROVIDERS & CORPUS HEALTH TAB */}
        {activeTab === 'providers' && (
          <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
            <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-[#09090B]">
                  Live Provider &amp; Corpus Health
                </h2>
                <p className="mt-0.5 text-xs text-[#71717A]">
                  Non-destructive configuration and connectivity checks. Secrets and API keys are never exposed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadProviders()}
                disabled={providerLoading}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
              >
                <RefreshCw className={`h-3 w-3 ${providerLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>Refresh</span>
              </button>
            </div>

            {providerError ? (
              <p className="mt-4 rounded border border-[#FCA5A5] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                {providerError}
              </p>
            ) : providerStatus ? (
              <div className="mt-4 divide-y divide-[#E4E4E7] text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <p className="font-semibold text-[#09090B]">MongoDB Atlas</p>
                    <p className="font-mono text-[11px] text-[#71717A]">
                      state={providerStatus.mongodb.state}
                      {providerStatus.mongodb.latencyMs !== null
                        ? ` · latency=${providerStatus.mongodb.latencyMs}ms`
                        : ''}
                    </p>
                  </div>
                  <StatusPill ok={providerStatus.mongodb.connected} okLabel="CONNECTED" badLabel="DISCONNECTED" />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <p className="font-semibold text-[#09090B]">
                      Vector Store ({providerStatus.vectorStore.provider})
                    </p>
                    <p className="font-mono text-[11px] text-[#71717A]">
                      collection={providerStatus.vectorStore.collection}
                      {providerStatus.vectorStore.pointCount !== null
                        ? ` · points=${providerStatus.vectorStore.pointCount}`
                        : ''}{' '}
                      · {providerStatus.vectorStore.message}
                    </p>
                  </div>
                  <StatusPill ok={providerStatus.vectorStore.connected} okLabel="REACHABLE" badLabel="UNREACHABLE" />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <p className="font-semibold text-[#09090B]">
                      Document Storage ({providerStatus.storage.provider})
                    </p>
                    <p className="text-[11px] text-[#71717A]">
                      Stores raw original official PDF/HTML uploads immutably by SHA-256 hash.
                    </p>
                  </div>
                  <StatusPill ok={providerStatus.storage.configured} okLabel="CONFIGURED" badLabel="MISSING CONFIG" />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <p className="font-semibold text-[#09090B]">
                      LLM Provider ({providerStatus.llm.provider})
                    </p>
                    <p className="font-mono text-[11px] text-[#71717A]">
                      model={providerStatus.llm.model}
                      {providerStatus.llm.lastErrorAt
                        ? ` · last error=${providerStatus.llm.lastErrorCode ?? providerStatus.llm.lastErrorStatus} (${new Date(providerStatus.llm.lastErrorAt).toLocaleString()})`
                        : ' · no recent errors'}
                    </p>
                  </div>
                  <StatusPill ok={providerStatus.llm.configured} okLabel="CONFIGURED" badLabel="MISSING KEY" />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <p className="font-semibold text-[#09090B]">
                      Embedding Provider ({providerStatus.embeddings.provider})
                    </p>
                    <p className="font-mono text-[11px] text-[#71717A]">
                      model={providerStatus.embeddings.model} · dims={providerStatus.embeddings.dimensions}
                    </p>
                  </div>
                  <StatusPill ok={providerStatus.embeddings.configured} okLabel="CONFIGURED" badLabel="MISSING KEY" />
                </div>

                <div className="pt-4">
                  <p className="text-xs font-semibold text-[#09090B]">Indexed Corpus Summary</p>
                  <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div className="rounded border border-[#E4E4E7] bg-[#FAFAFA] p-2.5">
                      <dt className="text-[10px] text-[#71717A]">Documents</dt>
                      <dd className="mt-0.5 font-mono text-sm font-semibold">{providerStatus.corpus.totalDocuments}</dd>
                    </div>
                    <div className="rounded border border-[#E4E4E7] bg-[#FAFAFA] p-2.5">
                      <dt className="text-[10px] text-[#71717A]">Provisions</dt>
                      <dd className="mt-0.5 font-mono text-sm font-semibold">{providerStatus.corpus.totalProvisions}</dd>
                    </div>
                    <div className="rounded border border-[#E4E4E7] bg-[#FAFAFA] p-2.5">
                      <dt className="text-[10px] text-[#71717A]">Versions</dt>
                      <dd className="mt-0.5 font-mono text-sm font-semibold">{providerStatus.corpus.totalProvisionVersions}</dd>
                    </div>
                    <div className="rounded border border-[#E4E4E7] bg-[#FAFAFA] p-2.5">
                      <dt className="text-[10px] text-[#71717A]">Indexed Chunks</dt>
                      <dd className="mt-0.5 font-mono text-sm font-semibold">
                        {providerStatus.corpus.indexedChunks}/{providerStatus.corpus.totalChunks}
                      </dd>
                    </div>
                    <div className="rounded border border-[#E4E4E7] bg-[#FAFAFA] p-2.5">
                      <dt className="text-[10px] text-[#71717A]">Last Verified</dt>
                      <dd className="mt-0.5 font-mono text-[11px] font-semibold">
                        {providerStatus.corpus.lastVerifiedAt
                          ? new Date(providerStatus.corpus.lastVerifiedAt).toLocaleDateString()
                          : 'None yet'}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            ) : (
              <p className="mt-4 text-xs text-[#71717A]">Probing provider health...</p>
            )}
          </section>
        )}

        {/* PRIVACY & DATA CONTROLS TAB */}
        {activeTab === 'privacy' && (
          <div className="space-y-6">
            <section
              aria-labelledby="third-party-privacy-heading"
              className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
            >
              <div className="flex items-center gap-2 border-b border-[#E4E4E7] pb-3">
                <ShieldCheck className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
                <h2 id="third-party-privacy-heading" className="text-sm font-semibold text-[#09090B]">
                  Third-Party AI Provider Privacy Notice
                </h2>
              </div>
              <div className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#52525B]">
                <p>
                  When live AI mode is enabled, submitted tax research queries, clarification
                  answers, and retrieved excerpt context are sent over HTTPS to{' '}
                  <span className="font-semibold text-[#09090B]">Google Gemini API</span> for query
                  understanding, embeddings, answer synthesis, and claim verification. Vectors are
                  indexed in <span className="font-semibold text-[#09090B]">Qdrant</span>, and
                  application records are stored in{' '}
                  <span className="font-semibold text-[#09090B]">MongoDB Atlas</span>.
                </p>
                <p>
                  Do not assume that third-party free-tier API providers never retain or inspect
                  submitted prompts — verify the current terms and data-retention settings of every
                  active provider before processing confidential matters.
                </p>
                <p className="rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-3 py-2 text-[#854D0E]">
                  <strong>Data minimisation reminder:</strong> Avoid entering identifiable client
                  data (PAN, Aadhaar, GSTIN, full client names, addresses, or bank details) unless
                  strictly necessary. Anonymise fact patterns wherever possible.
                </p>
              </div>
            </section>

            <section
              aria-labelledby="danger-zone-heading"
              className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2]/60 p-5"
            >
              <div className="flex items-center gap-2 border-b border-[#FCA5A5] pb-3">
                <AlertTriangle className="h-4 w-4 text-[#991B1B]" aria-hidden="true" />
                <h2 id="danger-zone-heading" className="text-sm font-semibold text-[#991B1B]">
                  Danger Zone — Delete All Research History
                </h2>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[#7F1D1D]">
                Permanently removes every saved ResearchSession, ResearchMessage, and ResearchResult
                for your account. Official corpus documents and provisions are preserved.
              </p>

              <form onSubmit={(e) => void handleBulkDelete(e)} className="mt-4 max-w-md space-y-3">
                <div>
                  <label htmlFor="delete-confirm-input" className="block text-xs font-medium text-[#991B1B]">
                    Type <code className="rounded bg-[#FFFFFF] px-1 py-0.5 font-mono text-[11px]">DELETE_ALL_RESEARCH</code> to confirm
                  </label>
                  <input
                    id="delete-confirm-input"
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="DELETE_ALL_RESEARCH"
                    className="mt-1.5 block w-full rounded-md border border-[#FCA5A5] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]"
                  />
                </div>

                {bulkDeleteError && (
                  <p role="alert" className="text-xs text-[#991B1B]">{bulkDeleteError}</p>
                )}
                {bulkDeleteMessage && (
                  <p role="status" className="rounded border border-[#18181B]/25 bg-[#FFFFFF] px-3 py-2 text-xs text-[#09090B]">
                    {bulkDeleteMessage}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={bulkDeleting || deleteConfirmText.trim() !== 'DELETE_ALL_RESEARCH'}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#991B1B] px-3.5 py-2 text-xs font-medium text-[#FFFFFF] hover:bg-[#7F1D1D] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {bulkDeleting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Delete All Research History</span>
                </button>
              </form>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
