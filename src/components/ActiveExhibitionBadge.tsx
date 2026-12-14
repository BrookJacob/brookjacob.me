/**
 * ActiveExhibitionBadge Component
 *
 * Quiet, client-evaluated exhibition indicator for non-bio surfaces:
 * - "portal-card": swaps the Printmaking Studio card's top-right label on brookjacob.studio
 *   to an "On View" pill when an exhibition is active (non-interactive span so it stays valid
 *   inside the card's outer anchor tag).
 * - "prints-eyebrow": renders an inline link next to the "Original Editions" eyebrow on /prints
 *   pointing to /bio#shows when an exhibition is active.
 */

import React, { useState, useEffect } from 'react';
import type { ExhibitionShow } from '../lib/types';
import { getActiveShows } from '../lib/shows';
import { DOMAINS } from '../lib/urls';

export interface ActiveExhibitionBadgeProps {
  variant: 'portal-card' | 'prints-eyebrow';
}

export const ActiveExhibitionBadge: React.FC<ActiveExhibitionBadgeProps> = ({ variant }) => {
  const [activeShow, setActiveShow] = useState<ExhibitionShow | null>(null);

  useEffect(() => {
    setActiveShow(getActiveShows()[0] ?? null);
  }, []);

  if (variant === 'portal-card') {
    if (!activeShow) {
      return (
        <span className="text-xs font-serif italic text-paper-muted dark:text-carbon-muted">
          Selected Editions
        </span>
      );
    }

    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-medium text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
        <span>On View &middot; {activeShow.venue}</span>
      </span>
    );
  }

  // prints-eyebrow variant
  if (!activeShow) {
    return null;
  }

  return (
    <span className="inline-flex items-center gap-2 text-xs font-mono">
      <span className="text-paper-muted/50 dark:text-carbon-muted/50 select-none" aria-hidden="true">
        &middot;
      </span>
      <a
        href={`${DOMAINS.bio}#shows`}
        className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 hover:underline transition-colors"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
        <span>On view at {activeShow.venue} &rarr;</span>
      </a>
    </span>
  );
};

export default ActiveExhibitionBadge;
