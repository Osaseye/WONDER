import React from 'react';

interface BrandLogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'prism' | 'mono';
  hideWordmarkOnMobile?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  className = '',
  size = 'md',
  variant = 'prism',
  hideWordmarkOnMobile = false,
}) => {
  const markSizes = {
    sm: 'w-6 h-5',
    md: 'w-7 h-6',
    lg: 'w-8 h-7',
  };

  const textSizes = {
    sm: 'text-[13px]',
    md: 'text-[14.5px]',
    lg: 'text-[17px]',
  };

  const idSuffix = React.useId().replace(/:/g, '');
  const leftGradId = `wonder-left-${idSuffix}`;
  const rightGradId = `wonder-right-${idSuffix}`;
  const starGradId = `wonder-star-${idSuffix}`;

  return (
    <span
      translate="no"
      className={`notranslate inline-flex items-center gap-2.5 select-none ${className}`}
    >
      {/* Authentic WONDER split-wing W + 4-point star mark */}
      <svg
        viewBox="0 0 36 30"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={`${markSizes[size]} shrink-0`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={leftGradId} x1="3" y1="9" x2="17" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF9E6D" />
            <stop offset="52%" stopColor="#FF52C3" />
            <stop offset="100%" stopColor="#9B5CFF" />
          </linearGradient>
          <linearGradient id={rightGradId} x1="19" y1="28" x2="33" y2="9" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6A5CFF" />
            <stop offset="58%" stopColor="#72A8FF" />
            <stop offset="100%" stopColor="#63E6FF" />
          </linearGradient>
          <linearGradient id={starGradId} x1="14" y1="1" x2="22" y2="11" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF6BC9" />
            <stop offset="100%" stopColor="#FFB076" />
          </linearGradient>
        </defs>

        {/* 4-point prism star */}
        <path
          d="M18 1.2C18.35 4.4 19.6 5.65 22.8 6C19.6 6.35 18.35 7.6 18 10.8C17.65 7.6 16.4 6.35 13.2 6C16.4 5.65 17.65 4.4 18 1.2Z"
          fill={variant === 'prism' ? `url(#${starGradId})` : '#0A0A0B'}
        />

        {/* Left angled wing */}
        <path
          d="M3.2 10.8H10.6L16.5 22.4L13.1 28.4L3.2 10.8Z"
          fill={variant === 'prism' ? `url(#${leftGradId})` : '#0A0A0B'}
        />

        {/* Right angled wing */}
        <path
          d="M32.8 10.8H25.4L19.5 22.4L22.9 28.4L32.8 10.8Z"
          fill={variant === 'prism' ? `url(#${rightGradId})` : '#0A0A0B'}
        />
      </svg>

      {/* Sharp geometric wordmark with signature stemless E */}
      <span
        translate="no"
        aria-label="WONDER"
        className={`notranslate ${textSizes[size]} font-display ${
          hideWordmarkOnMobile ? 'hidden sm:inline-flex' : 'inline-flex'
        } items-center font-bold tracking-[0.2em] text-ink uppercase leading-none`}
      >
        <span aria-hidden="true">WOND</span>
        <svg
          viewBox="0 0 11 11"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="h-[0.76em] w-auto mr-[0.2em] shrink-0"
          aria-hidden="true"
        >
          <rect x="0.5" y="0.6" width="9.5" height="1.75" fill="currentColor" />
          <rect x="0.5" y="4.65" width="7.8" height="1.75" fill="currentColor" />
          <rect x="0.5" y="8.7" width="9.5" height="1.75" fill="currentColor" />
        </svg>
        <span aria-hidden="true" className="tracking-normal">R</span>
      </span>
    </span>
  );
};
