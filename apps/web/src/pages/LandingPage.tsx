import React from 'react';
import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import { HeroSection } from '@/components/landing/HeroSection';
import { PillarsSection } from '@/components/landing/PillarsSection';
import { WonderAiSection } from '@/components/landing/WonderAiSection';
import { CreatorShowcaseSection } from '@/components/landing/CreatorShowcaseSection';
import { TrustSection } from '@/components/landing/TrustSection';
import { PricingSection } from '@/components/landing/PricingSection';
import { FaqSection } from '@/components/landing/FaqSection';

export const LandingPage: React.FC = () => {
  const handleExploreWorkspace = () => {
    const el = document.getElementById('pillars');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <div className="min-h-[100dvh] bg-white text-ink flex flex-col">
      <Navbar />

      <main className="flex-1">
        <HeroSection onExploreWorkspaceClick={handleExploreWorkspace} />
        <PillarsSection />
        <WonderAiSection />
        <CreatorShowcaseSection />
        <TrustSection />
        <PricingSection />
        <FaqSection />
      </main>

      <Footer />
    </div>
  );
};
