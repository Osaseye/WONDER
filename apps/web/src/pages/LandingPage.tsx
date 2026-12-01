import React from 'react';
import { toast } from 'sonner';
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
  const handleExplore = () => {
    toast.info('Welcome to WONDER', {
      description: 'Voice, Visual, Create, and WONDER AI are live inside the workspace.',
    });
    const el = document.getElementById('pillars');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleWatchDemo = () => {
    const el = document.getElementById('wonder-ai');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
      toast('Interactive Studio Walkthrough', {
        description: 'Explore WONDER AI and live Voice, Visual, and Create workspaces below.',
      });
    }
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
