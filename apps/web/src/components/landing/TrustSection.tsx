import React from 'react';
import { PrismScatterLayer } from '@/components/landing/PrismScatterLayer';

const SAFEGUARDS = [
  {
    index: '01',
    title: 'Account-scoped storage',
    detail:
      'Reference recordings, drafts, and studio masters are stored per account in private cloud storage with owner-checked access.',
  },
  {
    index: '02',
    title: 'Creator consent attestation',
    detail:
      'Voice cloning requires explicit speaker authorization before processing so likenesses stay under the creator’s control.',
  },
  {
    index: '03',
    title: 'Transparent token accounting',
    detail:
      'Every generation displays its exact token cost upfront and automatically refunds tokens if a cloud render fails.',
  },
  {
    index: '04',
    title: 'Provenance roadmap',
    detail:
      'Audio provenance metadata and verifiable watermarking are built into our release roadmap as Voice Studio scales.',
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
