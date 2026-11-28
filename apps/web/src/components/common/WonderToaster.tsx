import React from 'react';
import { Toaster } from 'sonner';

export const WonderToaster: React.FC = () => {
  return (
    <Toaster
      position="bottom-right"
      theme="light"
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            'w-[340px] flex items-start gap-3 px-4 py-3.5 rounded-2xl bg-white/95 backdrop-blur-xl border border-black/[0.08] shadow-pill font-display text-ink',
          title: 'text-[13.5px] font-semibold tracking-[-0.015em] text-ink leading-snug',
          description: 'text-xs text-ink-secondary leading-relaxed mt-0.5',
          icon: 'mt-0.5 text-ink shrink-0',
          actionButton:
            'px-3 py-1.5 rounded-full bg-ink text-white text-xs font-semibold hover:bg-accent-hover transition-colors',
          cancelButton:
            'px-3 py-1.5 rounded-full bg-canvas-recessed text-ink text-xs font-medium hover:bg-line transition-colors',
        },
      }}
    />
  );
};
