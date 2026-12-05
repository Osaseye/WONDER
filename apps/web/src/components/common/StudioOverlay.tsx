import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

const STUDIO_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

interface StudioModalSheetProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  maxWidthClass?: string;
  zIndexClass?: string;
  children: React.ReactNode;
}

/**
 * Responsive animated bottom drawer (mobile <640px) & centered modal dialog (sm+).
 * Respects prefers-reduced-motion and Escape key dismissal.
 */
export const StudioModalSheet: React.FC<StudioModalSheetProps> = ({
  open,
  onClose,
  ariaLabel,
  maxWidthClass = 'sm:max-w-md',
  zIndexClass = 'z-50',
  children,
}) => {
  const reduce = useReducedMotion();
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const panelInitial = reduce
    ? { opacity: 0 }
    : isMobile
      ? { opacity: 0.9, y: '100%' }
      : { opacity: 0, y: 16, scale: 0.97 };

  const panelAnimate = reduce
    ? { opacity: 1 }
    : isMobile
      ? { opacity: 1, y: 0 }
      : { opacity: 1, y: 0, scale: 1 };

  const panelExit = reduce
    ? { opacity: 0 }
    : isMobile
      ? { opacity: 0.85, y: '100%' }
      : { opacity: 0, y: 12, scale: 0.975 };

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          className={`fixed inset-0 ${zIndexClass} flex items-end sm:items-center justify-center p-0 sm:p-6 font-display`}
        >
          <motion.button
            type="button"
            aria-label={`Close ${ariaLabel}`}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0.1 : 0.2, ease: STUDIO_EASE }}
            className="absolute inset-0 bg-black/25 backdrop-blur-[2px]"
          />

          <motion.div
            initial={panelInitial}
            animate={panelAnimate}
            exit={panelExit}
            transition={{ duration: reduce ? 0.12 : 0.26, ease: STUDIO_EASE }}
            className={`relative z-10 w-full ${maxWidthClass} bg-white border-t sm:border border-black/[0.08] rounded-t-3xl sm:rounded-3xl shadow-studio-lg p-4 sm:p-6 max-h-[90dvh] flex flex-col overflow-hidden`}
          >
            {/* Subtle mobile bottom-drawer grabber pill */}
            <div className="sm:hidden flex justify-center -mt-2 mb-3 shrink-0" aria-hidden="true">
              <span className="w-9 h-1 rounded-full bg-line-strong" />
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

interface StudioSlideDrawerProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  children: React.ReactNode;
}

/**
 * Right-side slide-over drawer with smooth backdrop fade & panel slide.
 */
export const StudioSlideDrawer: React.FC<StudioSlideDrawerProps> = ({
  open,
  onClose,
  ariaLabel,
  children,
}) => {
  const reduce = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          className="fixed inset-0 z-50 flex justify-end font-display"
        >
          <motion.button
            type="button"
            aria-label={`Close ${ariaLabel}`}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0.1 : 0.22, ease: STUDIO_EASE }}
            className="flex-1 bg-black/20 backdrop-blur-[2px]"
          />

          <motion.aside
            initial={reduce ? { opacity: 0 } : { x: '100%' }}
            animate={reduce ? { opacity: 1 } : { x: 0 }}
            exit={reduce ? { opacity: 0 } : { x: '100%' }}
            transition={{ duration: reduce ? 0.12 : 0.28, ease: STUDIO_EASE }}
            className="w-full max-w-[460px] h-full bg-white border-l border-line shadow-studio-lg flex flex-col justify-between"
          >
            {children}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};
