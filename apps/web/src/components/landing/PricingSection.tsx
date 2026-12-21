import React from 'react';
import { Link } from 'react-router-dom';
import { Check, Coins } from '@phosphor-icons/react';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';
import { WONDER_PLANS, WONDER_TOPUP_PACKS } from '@/data/billingConfig';

export const PricingSection: React.FC = () => {
  return (
    <section
      id="pricing"
      className="relative overflow-hidden w-full py-28 lg:py-36 bg-white border-t border-line font-display scroll-mt-20"
    >
      <PrismScatterLayer count={14} seed={47} />

      <div className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 lg:px-10">
        <div className="max-w-2xl mb-16 lg:mb-20">
          <h2 className="text-3xl sm:text-4xl lg:text-[3rem] font-bold tracking-[-0.035em] text-ink leading-[1.06] mb-4">
            Simple pricing in Naira.
          </h2>
          <p className="text-base sm:text-lg text-ink-secondary leading-relaxed">
            Uploads and timeline editing are always free. Pay only for GPU renders with monthly token plans or Pay-As-You-Go Naira top-ups via Paystack.
          </p>
        </div>

        {/* 3 Monthly Subscription Tiers */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-12 lg:gap-14">
          {WONDER_PLANS.map((plan) => (
            <div
              key={plan.id}
              className={`pt-8 flex flex-col justify-between gap-10 border-t ${
                plan.highlighted ? 'border-t-2 border-ink' : 'border-line'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-5">
                  <h3 className="text-xl font-bold tracking-[-0.02em] text-ink">
                    {plan.name}
                  </h3>
                  {plan.badge && (
                    <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink">
                      {plan.badge}
                    </span>
                  )}
                </div>

                <div className="flex items-baseline gap-1.5 mb-2">
                  <span className="text-4xl lg:text-[2.75rem] font-bold tracking-[-0.03em] text-ink tabular-nums">
                    {plan.priceLabel}
                  </span>
                  <span className="text-sm text-ink-muted">{plan.period}</span>
                </div>

                <div className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-ink mb-4">
                  <Coins weight="bold" className="w-3.5 h-3.5" />
                  <span>
                    {plan.monthlyTokens.toLocaleString()} tokens
                    {plan.id === 'starter' ? ' welcome grant' : ' / month'}
                  </span>
                </div>

                <p className="text-sm text-ink-secondary leading-relaxed mb-8">
                  {plan.summary}
                </p>

                <ul className="space-y-3.5 pt-6 border-t border-line">
                  {plan.features.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2.5 text-sm text-ink"
                    >
                      <Check
                        weight="bold"
                        className="w-4 h-4 text-ink shrink-0 mt-0.5"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                to={`/signup?plan=${plan.id}`}
                className={`w-full inline-flex items-center justify-center py-3 px-5 rounded-full text-sm font-semibold transition-colors tactile-press whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 ${
                  plan.highlighted
                    ? 'bg-ink hover:bg-accent-hover text-white'
                    : 'bg-white hover:bg-canvas-recessed text-ink border border-line-strong'
                }`}
              >
                {plan.id === 'starter' ? 'Start Free' : `Choose ${plan.name}`}
              </Link>
            </div>
          ))}
        </div>

        {/* Pay-As-You-Go Naira Top-Up Packs Strip */}
        <div className="mt-20 pt-12 border-t border-line">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-muted mb-2">
                Pay-As-You-Go Top-Ups · Never Expire
              </div>
              <h3 className="text-2xl font-bold tracking-[-0.025em] text-ink">
                Need extra tokens mid-project?
              </h3>
            </div>
            <p className="text-xs sm:text-sm text-ink-secondary max-w-md">
              Top up anytime inside Studio via Paystack. Voice TTS starts at 2 tokens, Visual Face Transfer at 20 tokens, and 1080p Export at 5 tokens.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {WONDER_TOPUP_PACKS.map((pack) => (
              <Link
                key={pack.id}
                to={`/signup?pack=${pack.id}`}
                className="p-5 rounded-2xl border border-line hover:border-ink bg-white flex flex-col justify-between gap-4 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-sm font-bold text-ink">{pack.name}</span>
                    <span className="font-mono text-xs font-semibold text-ink tabular-nums">
                      {pack.priceLabel}
                    </span>
                  </div>
                  <div className="text-2xl font-bold tracking-[-0.03em] text-ink tabular-nums mb-1">
                    {pack.tokens.toLocaleString()} <span className="text-xs font-mono font-medium text-ink-muted">tokens</span>
                  </div>
                  <p className="text-xs text-ink-secondary">{pack.tagline}</p>
                </div>
                <span className="font-mono text-[11px] font-semibold text-ink">
                  Top up via Paystack →
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
