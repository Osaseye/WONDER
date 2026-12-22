import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { CircleNotch } from '@phosphor-icons/react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { getSupabaseClient } from '@/lib/supabase';

type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated';

interface RequireAuthProps {
  children: ReactNode;
}

export function RequireAuth({ children }: RequireAuthProps) {
  const location = useLocation();
  const [status, setStatus] = useState<AuthStatus>(() =>
    getSupabaseClient() ? 'checking' : 'unauthenticated'
  );

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    let cancelled = false;

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!cancelled) {
          setStatus(data.session?.access_token ? 'authenticated' : 'unauthenticated');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('unauthenticated');
        }
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!cancelled) {
        setStatus(session?.access_token ? 'authenticated' : 'unauthenticated');
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  if (status === 'checking') {
    return (
      <div className="min-h-[100dvh] bg-white text-ink font-display flex flex-col items-center justify-center gap-4 px-6">
        <BrandLogo size="sm" />
        <div className="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.14em] text-ink-secondary">
          <CircleNotch weight="bold" className="w-3.5 h-3.5 animate-spin text-ink" />
          <span>Checking session…</span>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated') {
    const nextPath = `${location.pathname}${location.search}${location.hash}`;
    return (
      <Navigate
        to={`/signin?next=${encodeURIComponent(nextPath)}`}
        state={{ from: location }}
        replace
      />
    );
  }

  return <>{children}</>;
}
