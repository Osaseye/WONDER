import React from 'react';
import { reportClientError } from '@/lib/observability';

interface State {
  hasError: boolean;
  message: string;
}

export class StudioErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  public state: State = { hasError: false, message: '' };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error',
    };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    reportClientError('StudioErrorBoundary', error, {
      componentStack: info.componentStack,
    });
  }

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-white text-[#0A0A0B] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-3xl border border-[#E4E4E7] p-6 text-center space-y-4">
          <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#71717A]">
            WONDER Studio Recovery
          </div>
          <h1 className="text-xl font-bold tracking-[-0.02em]">
            Something paused unexpectedly
          </h1>
          <p className="text-xs text-[#52525B] leading-relaxed">
            Your saved drafts and media are safe. Reload the studio to continue right where you left off.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-full bg-[#0A0A0B] text-white text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            Reload Studio
          </button>
        </div>
      </div>
    );
  }
}
