import React, { useState } from 'react';
import { Plus, Minus } from '@phosphor-icons/react';

const FAQS = [
  {
    question: 'What is available in WONDER right now?',
    answer:
      'Voice Studio is currently live in soft launch, supporting studio text-to-speech, consent-verified voice cloning, voice conversion, and automatic AudioSeal watermarking.',
  },
  {
    question: 'When do Visual Studio and Create Studio launch?',
    answer:
      'Visual Studio (Phase 3) and Create Studio (Phase 4) are rolling out sequentially. Creator and Studio plans receive priority early access as each engine enters preview.',
  },
  {
    question: 'Can I pay in Naira with local cards or bank transfer?',
    answer:
      'Yes. All plans are billed cleanly in Nigerian Naira (₦) with support for local cards and direct bank transfers so you never worry about FX fluctuations.',
  },
  {
    question: 'Can I use WONDER outputs in commercial productions?',
    answer:
      'Yes. Outputs generated on Creator and Studio plans include full commercial usage rights, provided any cloned voices are backed by verified speaker consent.',
  },
];

export const FaqSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section
      id="faq"
      className="w-full py-28 lg:py-36 bg-white border-t border-line font-display scroll-mt-20"
    >
      <div className="max-w-3xl mx-auto px-6 sm:px-8">
        <div className="mb-12">
          <h2 className="text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-ink leading-tight mb-3">
            Frequently asked questions
          </h2>
          <p className="text-base text-ink-secondary">
            Direct answers on availability, Naira billing, watermarking, and upcoming phases.
          </p>
        </div>

        <div className="divide-y divide-line border-y border-line">
          {FAQS.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div key={item.question} className="py-6">
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center justify-between gap-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-ink rounded-md"
                >
                  <span className="text-base sm:text-lg font-semibold text-ink">
                    {item.question}
                  </span>
                  <span className="w-7 h-7 flex items-center justify-center text-ink shrink-0">
                    {isOpen ? (
                      <Minus weight="bold" className="w-4 h-4" />
                    ) : (
                      <Plus weight="bold" className="w-4 h-4" />
                    )}
                  </span>
                </button>

                {isOpen && (
                  <p className="mt-3 pr-10 text-sm sm:text-base text-ink-secondary leading-relaxed">
                    {item.answer}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
