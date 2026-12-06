import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X, Coins, Check, ArrowUpRight, WarningCircle } from '@phosphor-icons/react';
import { StudioModalSheet } from '@/components/common/StudioOverlay';
import {
  WONDER_PLANS,
  WONDER_TOPUP_PACKS,
  type PlanTier,
  type TokenTransaction,
} from '@/data/billingConfig';

interface TokensModalProps {
  open: boolean;
  onClose: () => void;
  balance: number;
  balanceLoading?: boolean;
  tier: PlanTier;
  transactions: TokenTransaction[];
  shortfall?: { required: number; actionLabel: string } | null;
  onBuyPack: (packId: string) => Promise<void>;
  onUpgradePlan: (planId: PlanTier) => Promise<void>;
}

export const TokensModal: React.FC<TokensModalProps> = ({
  open,
  onClose,
  balance,
  balanceLoading = false,
  tier,
  transactions,
  shortfall,
  onBuyPack,
  onUpgradePlan,
}) => {
  const reduce = useReducedMotion();
  const [tab, setTab] = useState<'topup' | 'plans' | 'history'>('topup');
  const [busyId, setBusyId] = useState<string | null>(null);

  const handlePackClick = async (packId: string) => {
    setBusyId(packId);
    try {
      await onBuyPack(packId);
    } finally {
      setBusyId(null);
    }
  };

  const handlePlanClick = async (planId: PlanTier) => {
    setBusyId(planId);
    try {
      await onUpgradePlan(planId);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <StudioModalSheet
      open={open}
      onClose={onClose}
      ariaLabel="Tokens and plans"
      maxWidthClass="sm:max-w-lg"
    >
      <div className="space-y-5 flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 shrink-0">
          <div>
            <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted mb-1">
              <Coins weight="bold" className="w-3.5 h-3.5 text-ink" />
              <span>{tier} plan</span>
            </div>
            <h3 className="text-xl font-bold tracking-[-0.02em] text-ink tabular-nums flex items-center gap-2">
              {balanceLoading ? (
                <span
                  className="inline-block h-5 w-20 rounded-full bg-line-strong/70 animate-pulse"
                  aria-label="Loading token balance"
                />
              ) : (
                <span>{balance.toLocaleString()}</span>
              )}
              <span>tokens available</span>
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas-recessed"
          >
            <X weight="bold" className="w-4 h-4" />
          </button>
        </div>

        {/* Insufficient Tokens Prompt */}
        {shortfall && (
          <div className="shrink-0 p-3.5 rounded-2xl border border-ink bg-canvas-recessed flex items-start gap-2.5">
            <WarningCircle weight="fill" className="w-4 h-4 text-ink shrink-0 mt-0.5" />
            <div className="text-xs text-ink leading-relaxed">
              <span className="font-semibold">Not enough tokens for {shortfall.actionLabel}.</span>{' '}
              This action needs <span className="font-mono font-semibold">{shortfall.required} tokens</span>, and you currently have{' '}
              <span className="font-mono font-semibold">{balance}</span>. Grab a quick Top-Up Pack or upgrade below.
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="inline-flex items-center gap-1 p-1 rounded-full bg-canvas-recessed self-start max-w-full overflow-x-auto no-scrollbar shrink-0">
          {(
            [
              { id: 'topup', label: 'Top-Up Packs' },
              { id: 'plans', label: 'Monthly Plans' },
              { id: 'history', label: `Usage (${transactions.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-2.5 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-colors ${
                tab === item.id
                  ? 'bg-white text-ink shadow-xs'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar pr-0.5">
          <AnimatePresence mode="wait" initial={false}>
          {tab === 'topup' && (
            <motion.div
              key="topup"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
            >
              {WONDER_TOPUP_PACKS.map((pack) => (
                <div
                  key={pack.id}
                  className="p-4 rounded-2xl border border-line hover:border-ink flex flex-col justify-between gap-3 transition-colors"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-sm font-bold text-ink">{pack.name}</span>
                      <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                        {pack.priceLabel}
                      </span>
                    </div>
                    <div className="text-lg font-bold text-ink tabular-nums">
                      +{pack.tokens.toLocaleString()}{' '}
                      <span className="font-mono text-[11px] font-medium text-ink-muted">
                        tokens
                      </span>
                    </div>
                    <p className="text-[11px] text-ink-secondary mt-1">{pack.tagline}</p>
                  </div>

                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => handlePackClick(pack.id)}
                    className="w-full py-2 px-3 rounded-full bg-ink hover:bg-accent-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors tactile-press"
                  >
                    <span>{busyId === pack.id ? 'Processing...' : `Buy · ${pack.priceLabel}`}</span>
                    {busyId !== pack.id && <ArrowUpRight weight="bold" className="w-3.5 h-3.5" />}
                  </button>
                </div>
              ))}
            </motion.div>
          )}

          {tab === 'plans' && (
            <motion.div
              key="plans"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-2.5"
            >
              {WONDER_PLANS.map((plan) => {
                const isCurrent = plan.id === tier;
                return (
                  <div
                    key={plan.id}
                    className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      plan.highlighted ? 'border-ink' : 'border-line'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-ink">{plan.name}</span>
                        <span className="font-mono text-xs font-semibold text-ink">
                          {plan.priceLabel}{plan.period}
                        </span>
                        {plan.badge && (
                          <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-canvas-recessed text-ink">
                            {plan.badge}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-ink-secondary">
                        {plan.monthlyTokens.toLocaleString()} tokens · {plan.storageLabel} · {plan.maxResolution}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isCurrent || busyId !== null}
                      onClick={() => handlePlanClick(plan.id)}
                      className={`px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-colors shrink-0 ${
                        isCurrent
                          ? 'bg-canvas-recessed text-ink-muted border border-line'
                          : 'bg-ink hover:bg-accent-hover text-white tactile-press'
                      }`}
                    >
                      {isCurrent ? (
                        <span className="inline-flex items-center gap-1">
                          <Check weight="bold" className="w-3.5 h-3.5" />
                          Current
                        </span>
                      ) : busyId === plan.id ? (
                        'Upgrading...'
                      ) : (
                        `Upgrade · ${plan.priceLabel}`
                      )}
                    </button>
                  </div>
                );
              })}
            </motion.div>
          )}

          {tab === 'history' && (
            <motion.div
              key="history"
              initial={reduce ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 1 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-2"
            >
              {transactions.length === 0 ? (
                <div className="py-8 text-center text-xs text-ink-secondary">
                  No token activity yet. Uploads and timeline edits are always free (0 tokens).
                </div>
              ) : (
                transactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="p-3 rounded-2xl border border-line flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink truncate">
                        {tx.reason}
                      </div>
                      <div className="font-mono text-[10px] text-ink-muted">
                        {tx.type.replace('_', ' ')} · {tx.createdAt}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                        tx.amount >= 0 ? 'text-ink' : 'text-ink-secondary'
                      }`}
                    >
                      {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                    </span>
                  </div>
                ))
              )}
            </motion.div>
          )}
          </AnimatePresence>
        </div>

        <div className="pt-2 border-t border-line flex items-center justify-between text-[11px] font-mono text-ink-muted shrink-0">
          <span>Uploads &amp; timeline edits: 0 tokens</span>
          <span>Paystack NGN ready</span>
        </div>
      </div>
    </StudioModalSheet>
  );
};
