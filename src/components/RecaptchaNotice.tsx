/**
 * @file src/components/RecaptchaNotice.tsx
 * @description Standard Google reCAPTCHA Privacy Policy & Terms of Service disclosure
 * rendered near interactive flows protected by Firebase App Check / reCAPTCHA Enterprise.
 */

import React from 'react';

export interface RecaptchaNoticeProps {
  className?: string;
}

export const RecaptchaNotice: React.FC<RecaptchaNoticeProps> = ({ className = '' }) => {
  return (
    <p
      className={`text-[11px] leading-relaxed text-paper-muted dark:text-carbon-muted ${className}`.trim()}
    >
      This site is protected by reCAPTCHA and the Google{' '}
      <a
        href="https://policies.google.com/privacy"
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-paper-accent dark:hover:text-carbon-accent transition-colors"
      >
        Privacy Policy
      </a>{' '}
      and{' '}
      <a
        href="https://policies.google.com/terms"
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-paper-accent dark:hover:text-carbon-accent transition-colors"
      >
        Terms of Service
      </a>{' '}
      apply.
    </p>
  );
};

export default RecaptchaNotice;
