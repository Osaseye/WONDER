import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeSlash, ArrowRight, Check } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { getSupabaseClient } from '@/lib/supabase';

export const ResetPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkingSession, setCheckingSession] = useState(() => Boolean(getSupabaseClient()));
  const [hasRecoverySession, setHasRecoverySession] = useState(false);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setHasRecoverySession(Boolean(data.session));
      setCheckingSession(false);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') {
        setHasRecoverySession(Boolean(session));
        setCheckingSession(false);
      }
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const hasLength = password.length >= 8;
  const matches = confirm.length > 0 && password === confirm;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasLength) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    const supabase = getSupabaseClient();
    if (!supabase || !hasRecoverySession) {
      setError('Your recovery session expired. Please request a new reset link.');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password });
      if (updateErr) {
        setError(updateErr.message);
        return;
      }
      await supabase.auth.signOut();
      toast.success('Password updated', {
        description: 'Sign in now with your new password.',
      });
      navigate('/signin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!checkingSession && !hasRecoverySession) {
    return (
      <AuthLayout
        title="Recovery link expired."
        subtitle="Open the recovery link from your email or request a new 6-digit verification code."
        seed={127}
        footer={
          <>
            Back to{' '}
            <Link to="/signin" className="font-semibold text-ink hover:underline">
              Sign in
            </Link>
          </>
        }
      >
        <Link
          to="/forgot-password"
          className="w-full py-3 px-5 rounded-full bg-ink hover:bg-accent-hover text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2"
        >
          <span>Request a new reset link</span>
          <ArrowRight weight="bold" className="w-4 h-4" />
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Set new password."
      subtitle="Choose a strong password for your WONDER account."
      seed={127}
      footer={
        <>
          Back to{' '}
          <Link to="/signin" className="font-semibold text-ink hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="reset-password" className="block text-xs font-medium text-ink">
            New password
          </label>
          <div className="relative">
            <input
              id="reset-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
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

        <div className="space-y-1.5">
          <label htmlFor="reset-confirm" className="block text-xs font-medium text-ink">
            Confirm new password
          </label>
          <input
            id="reset-confirm"
            type={showPassword ? 'text' : 'password'}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="Re-enter your password"
            className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-line-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink transition-colors"
          />

          <div className="flex items-center gap-4 pt-0.5 text-[11px]">
            <span
              className={`inline-flex items-center gap-1 ${
                hasLength ? 'text-ink font-medium' : 'text-ink-muted'
              }`}
            >
              <Check weight="bold" className="w-3 h-3" />
              8+ characters
            </span>
            <span
              className={`inline-flex items-center gap-1 ${
                matches ? 'text-ink font-medium' : 'text-ink-muted'
              }`}
            >
              <Check weight="bold" className="w-3 h-3" />
              Passwords match
            </span>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs font-medium text-red-600">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || checkingSession}
          className="group w-full py-3 px-5 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-60 text-white text-sm font-semibold transition-colors tactile-press flex items-center justify-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
        >
          <span>{submitting ? 'Updating...' : 'Update Password'}</span>
          {!submitting && (
            <ArrowRight
              weight="bold"
              className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
            />
          )}
        </button>
      </form>
    </AuthLayout>
  );
};
