/**
 * WONDER Brand Identity Tokens
 * Section 02 - Brand and Design System
 */

export const WONDER_COLORS = {
  midnight: '#0B0D14',      // Primary app background, navigation, card base
  deepViolet: '#1A1230',    // Elevated surfaces, panels, modals
  electricViolet: '#6A4CFF',// Primary buttons, active states, focus rings
  magentaPink: '#FF4EC7',   // Gradient accent, highlights, key calls to action
  warmPeach: '#FFB36A',     // Sparing warm highlight, tagline start, badges
  cyan: '#54E1FF',          // Information states, sparkle accents
} as const;

export const WONDER_GRADIENT = {
  signature: 'linear-gradient(135deg, #FFB36A 0%, #FF4EC7 35%, #6A4CFF 70%, #54E1FF 100%)',
  css: 'from-[#FFB36A] via-[#FF4EC7] via-[#6A4CFF] to-[#54E1FF]',
} as const;

export const WONDER_PILLARS = {
  voice: {
    name: 'Voice',
    color: '#6A4CFF', // Violet
    tagline: 'Sound different.',
  },
  visual: {
    name: 'Visual',
    color: '#FF4EC7', // Pink
    tagline: 'Look different.',
  },
  create: {
    name: 'Create',
    color: '#FFB36A', // Warm Peach
    tagline: 'Express freely.',
  },
} as const;

