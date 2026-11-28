import React from 'react';
import { toast } from 'sonner';
import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import { HeroSection } from '@/components/landing/HeroSection';
import { PillarsSection } from '@/components/landing/PillarsSection';
import { CreatorShowcaseSection } from '@/components/landing/CreatorShowcaseSection';
import { TrustSection } from '@/components/landing/TrustSection';
import { PricingSection } from '@/components/landing/PricingSection';
import { FaqSection } from '@/components/landing/FaqSection';

export const LandingPage: React.FC = () => {
  const handleExplore = () => {
    toast.info('Welcome to WONDER! Studio preview launching...', {
      description: 'Voice Studio soft launch in progress.',
    });
    const el = document.getElementById('pillars');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleWatchDemo = () => {
    toast('Demo Player', {
      description: 'Opening the 60-second WONDER product tour.',
    });
  };

  return (
    <div className="min-h-[100dvh] bg-white text-ink flex flex-col">
      <Navbar />

      <main className="flex-1">
        <HeroSection
          onExploreClick={handleExplore}
          onWatchDemoClick={handleWatchDemo}
        />
        <PillarsSection />
        <CreatorShowcaseSection />
        <TrustSection />
        <PricingSection />
        <FaqSection />
      </main>

      <Footer />
    </div>
  );
};
