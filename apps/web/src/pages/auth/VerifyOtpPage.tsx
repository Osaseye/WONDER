import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { getSupabaseClient } from '@/lib/supabase';

interface OtpLocationState {
  email?: string;
  flow?: 'signup' | 'reset';
}

const OTP_LENGTH = 6;

export const VerifyOtpPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as OtpLocationState | null) ?? {};
  const email = state.email?.trim() ?? '';
  const flow = state.flow ?? 'signup';

  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resendTimer, setResendTimer] = useState(30);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (resendTimer <= 0) return;
    const id = window.setInterval(() => {
      setResendTimer((t) => Math.max(0, t - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendTimer]);

  const handleChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      return;
    }

    // Handle multi-digit paste
    if (cleaned.length > 1) {
      const next = [...digits];
      for (let i = 0; i < OTP_LENGTH - index && i < cleaned.length; i++) {
        next[index + i] = cleaned[i];
      }
      setDigits(next);
      const focusIdx = Math.min(OTP_LENGTH - 1, index + cleaned.length);
      inputRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    setDigits(next);
    if (index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = digits.join('');
    if (code.length < OTP_LENGTH) {
      setError('Enter all 6 digits from your verification email.');
      return;
    }

    if (!email) {
      setError('Missing email address. Restart verification from the previous step.');
      return;
    }

    setError(null);
    setSubmitting(true);
    const supabase = getSupabaseClient();
    if (!supabase) {
      setSubmitting(false);
      setError('Authentication service is unavailable. Please try again later.');
      return;
    }

    try {
      const { error: otpErr } = await supabase.auth.verifyOtp({
        email,
        token: code,
        type: flow === 'reset' ? 'recovery' : 'signup',
      });
      if (otpErr) {
        setError(otpErr.message);
        return;
      }
      if (flow === 'reset') {
        toast.success('Code verified', {
          description: 'Choose a new password for your account.',
        });
        navigate('/reset-password', { state: { email, verified: true } });
      } else {
        toast.success('Account verified', {
          description: 'Let’s configure your WONDER studio workspace.',
        });
        navigate('/onboarding');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!email) {
      setError('Missing email address. Restart from the previous page.');
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Authentication service is unavailable.');
      return;
    }
    setResendTimer(30);
    setError(null);
    try {
      if (flow === 'reset') {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (resetErr) {
          setError(resetErr.message);
          return;
        }
      } else {
        const { error: resendErr } = await supabase.auth.resend({
          type: 'signup',
          email,
        });
        if (resendErr) {
          setError(resendErr.message);
          return;
        }
      }
      toast.info('New code sent', {
        description: `A fresh 6-digit code was sent to ${email}.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend code.');
    }
  };

  if (!email) {
    return (
      <AuthLayout
        title="Restart verification."
        subtitle="We lost your email context after refreshing or opening this link directly."
        seed={109}
        footer={
          <>
            Back to{' '}
            <Link to="/signin" className="font-semibold text-ink hover:underline">
              Sign in
            </Link>
          </>
        }
      >
        <div className="space-y-3">
          <Link
            to={flow === 'reset' ? '/forgot-password' : '/signup'}
            className="w-full py-3 px-5 rounded-full bg-ink hover:bg-accent-hover text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2"
          >
            <span>{flow === 'reset' ? 'Request a new reset code' : 'Return to sign up'}</span>
            <ArrowRight weight="bold" className="w-4 h-4" />
          </Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Enter verification code."
      subtitle={`We sent a 6-digit code to ${email}.`}
      seed={109}
      footer={
        <>
          Wrong email?{' '}
          <Link
            to={flow === 'reset' ? '/forgot-password' : '/signup'}
            className="font-semibold text-ink hover:underline"
          >
            Go back
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <label className="block text-xs font-medium text-ink">
            6-digit code
          </label>
          <div className="grid grid-cols-6 gap-2">
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(el) => {
                  inputRefs.current[index] = el;
                }}
                type="text"
                inputMode="numeric"
                autoComplete={index === 0 ? 'one-time-code' : 'off'}
                maxLength={6}
                value={digit}
                onChange={(e) => handleChange(index, e.target.value)}
                onKeyDown={(e) => handleKeyDown(index, e)}
                aria-label={`Digit ${index + 1}`}
                className="w-full py-2.5 text-center font-mono text-base font-semibold text-ink bg-white border border-line-strong rounded-xl focus:outline-none focus:border-ink focus:ring-1 focus:ring-ink transition-colors"
              />
            ))}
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
          <span>{submitting ? 'Verifying...' : 'Verify Code'}</span>
          {!submitting && (
            <ArrowRight
              weight="bold"
              className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5"
            />
          )}
        </button>

        <div className="text-center text-xs text-ink-secondary">
          {resendTimer > 0 ? (
            <span className="font-mono">Resend code in {resendTimer}s</span>
          ) : (
            <button
              type="button"
              onClick={handleResend}
              className="font-semibold text-ink hover:underline"
            >
              Resend verification code
            </button>
          )}
        </div>
      </form>
    </AuthLayout>
  );
};
