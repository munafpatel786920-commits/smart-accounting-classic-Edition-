import React from 'react';

export const APP_LOGO_SRC = '/assets/aistudio/Gemini_Generated_Image_yik2auyik2auyik2_24a02baf.png';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

export function BrandMark({ size = 28, className = '' }: BrandMarkProps) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[3px] bg-white px-1.5 py-0.5 border border-black/10 shadow-xs shrink-0 overflow-hidden ${className}`}
      style={{ height: size }}
    >
      <img
        src={APP_LOGO_SRC}
        alt="Global Software logo"
        className="h-full w-auto object-contain block"
      />
    </span>
  );
}

interface SplashScreenProps {
  subtitle?: string;
}

export function SplashScreen({ subtitle = 'Loading Smart Accounting (Classic Edition)...' }: SplashScreenProps) {
  return (
    <div className="h-screen w-screen flex items-center justify-center bg-[var(--sa-bg)] text-[var(--sa-text)] p-6">
      <div className="w-full max-w-md sa-card p-6 text-center space-y-4">
        <div className="flex justify-center">
          <BrandMark size={56} />
        </div>
        <div className="space-y-1">
          <div className="font-display text-xl font-bold tracking-wide text-[var(--sa-navy)] dark:text-white">
            Smart Accounting (Classic Edition)
          </div>
          <div className="text-sm font-medium text-[var(--sa-accent-text)]">
            Global Software
          </div>
        </div>
        <div className="w-full h-1.5 bg-[var(--sa-surface-alt)] border border-[var(--sa-border)] overflow-hidden">
          <div className="h-full w-1/2 bg-[var(--sa-navy)]" />
        </div>
        <div className="text-sm font-medium text-[var(--sa-text-secondary)]">
          {subtitle}
        </div>
      </div>
    </div>
  );
}
