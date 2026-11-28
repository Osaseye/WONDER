import React from 'react';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';

const SAFEGUARDS = [
  {
    index: '01',
    title: 'AudioSeal watermarking',
    detail:
      'Every synthesized vocal track carries an imperceptible, verifiable AudioSeal provenance watermark by default.',
  },
  {
    index: '02',
    title: 'Consent-verified cloning',
    detail:
      'Voice cloning requires explicit speaker authorization so likenesses stay strictly under the creator’s control.',
  },
  {
    index: '03',
    title: 'Identity preservation',
    detail:
      'Visual and motion engines enforce strict identity boundaries and misuse prevention across every generated frame.',
  },
  {
    index: '04',
    title: 'Private project storage',
    detail:
      'Reference recordings, stems, and studio masters remain isolated to your workspace and are never shared.',
  },
];

export const TrustSection: React.FC = () => {
  return (
    <section
      id="safety"
      className="relative overflow-hidden w-full py-28 lg:py-36 bg-white border-t border-line font-display scroll-mt-20"
    >
      <PrismScatterLayer count={14} seed={31} />

      <div className="relative z-10 max-w-6xl mx-auto px-6 sm:px-8 lg:px-10 grid grid-cols-1 lg:grid-cols-12 gap-14 lg:gap-16 items-start">
        <div className="lg:col-span-5 space-y-5">
          <div className="text-xs font-mono uppercase tracking-[0.16em] text-ink-muted">
            Responsible AI &amp; Trust
          </div>
          <h2 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-[-0.03em] text-ink leading-[1.06]">
            Provenance built into the audio layer.
          </h2>
          <p className="text-base text-ink-secondary leading-relaxed max-w-[42ch]">
            Creative AI only works when audiences and collaborators can trust what they hear and see. WONDER embeds watermarking and consent checks directly into the inference stack.
          </p>
        </div>

        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-x-12 gap-y-12">
          {SAFEGUARDS.map((item) => (
            <div key={item.title} className="pt-5 border-t border-line space-y-2.5">
              <span className="font-mono text-xs text-ink-muted">{item.index}</span>
              <h3 className="text-xl font-bold tracking-[-0.02em] text-ink">
                {item.title}
              </h3>
              <p className="text-sm text-ink-secondary leading-relaxed">{item.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
