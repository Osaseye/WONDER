import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeSlash, ArrowRight } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { getSupabaseClient } from '@/lib/supabase';

function isSafeInternalPath(path: unknown): path is string {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//');
}

function resolveNextPath(search: string, state: unknown): string {
  const params = new URLSearchParams(search);
  const nextParam = params.get('next');
  if (isSafeInternalPath(nextParam)) {
    return nextParam;
  }

  if (state && typeof state === 'object' && 'from' in state) {
    const from = (state as { from?: unknown }).from;
    if (isSafeInternalPath(from)) {
      return from;
    }
    if (from && typeof from === 'object' && 'pathname' in from) {
      const loc = from as { pathname?: unknown; search?: unknown; hash?: unknown };
      if (typeof loc.pathname === 'string') {
        const combined = `${loc.pathname}${typeof loc.search === 'string' ? loc.search : ''}${typeof loc.hash === 'string' ? loc.hash : ''}`;
        if (isSafeInternalPath(combined)) {
          return combined;
        }
      }
    }
  }

  return '/studio';
}

export const SignInPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const nextPath = resolveNextPath(location.search, location.state);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setError(null);
    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Authentication service is unavailable. Please try again later.');
      return;
    }

    setSubmitting(true);
    try {
      const { error: authErr } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });
      if (authErr) {
        setError(authErr.message);
        return;
      }
      toast.success('Signed in to WONDER', {
        description: `Welcome back, ${trimmedEmail}.`,
      });
      navigate(nextPath, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Authentication service is unavailable. Please try again later.');
      return;
    }

    try {
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}${nextPath}` },
      });
      if (oauthErr) {
        setError(oauthErr.message);
        toast.error('Google Sign-In unavailable', { description: oauthErr.message });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google Sign-In unavailable.';
      setError(message);
      toast.error('Google Sign-In unavailable', { description: message });
    }
  };

  return (
    <AuthLayout
      title="Welcome back."
      subtitle="Sign in to open your WONDER studio workspace."
      seed={71}
      footer={
        <>
          New to WONDER?{' '}
          <Link to="/signup" className="font-semibold text-ink hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <div className="space-y-4">
        <button
          type="button"
          onClick={handleGoogleSignIn}
          className="w-full py-2.5 px-4 rounded-full bg-white hover:bg-canvas-recessed border border-line-strong text-sm font-medium text-ink transition-colors tactile-press flex items-center justify-center gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#0A0A0B"
              d="M21.8 12.23c0-.72-.06-1.41-.18-2.08H12v3.94h5.5a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.5Z"
            />
            <path
              fill="#0A0A0B"
              fillOpacity="0.72"
              d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.98-3.46.98-2.66 0-4.91-1.8-5.72-4.21H2.87v2.64A10.22 10.22 0 0 0 12 22Z"
            />
            <path
              fill="#0A0A0B"
              fillOpacity="0.52"
              d="M6.28 13.74a6.14 6.14 0 0 1 0-3.48V7.62H2.87a10.22 10.22 0 0 0 0 8.76l3.41-2.64Z"
            />
            <path
              fill="#0A0A0B"
              fillOpacity="0.85"
              d="M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 2.99 14.75 2 12 2A10.22 10.22 0 0 0 2.87 7.62l3.41 2.64C7.09 7.85 9.34 6.05 12 6.05Z"
            />
          </svg>
          <span>Continue with Google</span>
        </button>

        <div className="flex items-center gap-3 text-xs text-ink-muted">
          <span className="flex-1 h-[1px] bg-line" />
          <span className="font-mono uppercase tracking-[0.12em]">or</span>
          <span className="flex-1 h-[1px] bg-line" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div className="space-y-1.5">
            <label htmlFor="signin-email" className="block text-xs font-medium text-ink">
              Email address
            </label>
            <input
              id="signin-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@studio.com"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-line-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink transition-colors"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="signin-password" className="block text-xs font-medium text-ink">
                Password
              </label>
              <Link
                to="/forgot-password"
                className="text-xs font-medium text-ink-secondary hover:text-ink transition-colors"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <input
                id="signin-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-white border border-line-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-ink-muted hover:text-ink transition-colors"
              >
                {showPassword ? (
                  <EyeSlash weight="bold" className="w-4 h-4" />
                ) : (
                  <Eye weight="bold" className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="group w-full py-3 px-5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-60 text-white text-sm font-semibold transition-colors tactile-press flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
          >
            <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
            {!submitting && (
              <ArrowRight
                weight="bold"
                className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
              />
            )}
          </button>
        </form>
      </div>
    </AuthLayout>
  );
};
