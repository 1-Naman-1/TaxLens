import { AlertCircle, Lock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import { DisclaimerFooter } from '../components/DisclaimerFooter';
import { useAuth } from '../context/AuthContext';

export function LoginPage() {
  const { signIn, sessionError } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname ?? '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      await signIn(email.trim(), password);
      navigate(fromPath === '/login' ? '/' : fromPath, { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Unable to sign in right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = error ?? sessionError;

  return (
    <div className="flex min-h-screen flex-col bg-[#FAFAFA] text-[#09090B]">
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm">
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6">
            <div className="mb-6 border-b border-[#E4E4E7] pb-4">
              <div className="flex items-center justify-between">
                <h1 className="text-lg font-semibold tracking-tight text-[#09090B]">
                  TaxLens India
                </h1>
                <span className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-0.5 font-mono text-[11px] text-[#52525B]">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Private
                </span>
              </div>
              <p className="mt-1 text-[13px] text-[#52525B]">
                Right Law. Right Year. Verified Source.
              </p>
            </div>

            {displayError && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#991B1B]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{displayError}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-[#09090B]"
                >
                  Authorised Email
                </label>
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ca.researcher@example.com"
                  className="mt-1.5 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-2 text-sm text-[#09090B] placeholder:text-[#71717A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-[#09090B]"
                >
                  Password
                </label>
                <input
                  id="login-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="mt-1.5 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-2 text-sm text-[#09090B] placeholder:text-[#71717A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center rounded-md bg-[#18181B] px-3 py-2 text-sm font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
              >
                {submitting ? 'Signing in...' : 'Sign in'}
              </button>
            </form>

            <p className="mt-4 text-[11px] leading-relaxed text-[#71717A]">
              Single-user private workspace for Indian income-tax research. Public registration is
              disabled.
            </p>
          </div>
        </div>
      </main>

      <DisclaimerFooter />
    </div>
  );
}
