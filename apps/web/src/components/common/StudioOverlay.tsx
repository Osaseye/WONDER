import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

const STUDIO_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function useDialogFocusTrap(
  open: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
  onClose: () => void
) {
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement as HTMLElement | null;

    const focusTimer = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      const focusables = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container) return;
      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !container.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !container.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      if (openerRef.current && document.contains(openerRef.current)) {
        openerRef.current.focus();
      }
    };
  }, [open, containerRef, onClose]);
}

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
 * Respects prefers-reduced-motion, Escape key dismissal, focus trapping, and focus return.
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
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useDialogFocusTrap(open, panelRef, onClose);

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

  const content = (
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
            tabIndex={-1}
            aria-label={`Close ${ariaLabel}`}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0.1 : 0.2, ease: STUDIO_EASE }}
            className="absolute inset-0 bg-black/25 backdrop-blur-[2px]"
          />

          <motion.div
            ref={panelRef}
            tabIndex={-1}
            initial={panelInitial}
            animate={panelAnimate}
            exit={panelExit}
            transition={{ duration: reduce ? 0.12 : 0.26, ease: STUDIO_EASE }}
            className={`relative z-10 w-full ${maxWidthClass} bg-white border-t sm:border border-black/[0.08] rounded-t-3xl sm:rounded-3xl shadow-studio-lg p-4 sm:p-6 max-h-[90dvh] flex flex-col overflow-hidden focus:outline-none`}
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

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};

interface StudioSlideDrawerProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  children: React.ReactNode;
}

/**
 * Right-side slide-over drawer with smooth backdrop fade, panel slide, focus trap, and focus return.
 */
export const StudioSlideDrawer: React.FC<StudioSlideDrawerProps> = ({
  open,
  onClose,
  ariaLabel,
  children,
}) => {
  const reduce = useReducedMotion();
  const drawerRef = useRef<HTMLElement | null>(null);

  useDialogFocusTrap(open, drawerRef, onClose);

  const content = (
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
            tabIndex={-1}
            aria-label={`Close ${ariaLabel}`}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0.1 : 0.22, ease: STUDIO_EASE }}
            className="flex-1 bg-black/20 backdrop-blur-[2px]"
          />

          <motion.aside
            ref={drawerRef}
            tabIndex={-1}
            initial={reduce ? { opacity: 0 } : { x: '100%' }}
            animate={reduce ? { opacity: 1 } : { x: 0 }}
            exit={reduce ? { opacity: 0 } : { x: '100%' }}
            transition={{ duration: reduce ? 0.12 : 0.28, ease: STUDIO_EASE }}
            className="w-full max-w-[460px] h-full bg-white border-l border-line shadow-studio-lg flex flex-col justify-between focus:outline-none"
          >
            {children}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
