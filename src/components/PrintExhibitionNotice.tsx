/**
 * PrintExhibitionNotice Component
 *
 * Displays live exhibition status (Currently on View / Upcoming) or archival
 * provenance ("Exhibited") inside a print's MuseumPlacard on /prints/[slug].
 * Evaluates date status client-side after mount so SSG pages never go stale.
 */

import React, { useState, useEffect, useMemo } from 'react';
import { getShowsForPrint, groupShows, formatDateRange } from '../lib/shows';
import { DOMAINS } from '../lib/urls';

export interface PrintExhibitionNoticeProps {
  slug: string;
}

export const PrintExhibitionNotice: React.FC<PrintExhibitionNoticeProps> = ({ slug }) => {
  const shows = useMemo(() => getShowsForPrint(slug), [slug]);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (shows.length === 0 || !mounted) {
    return null;
  }

  const { current, upcoming, past } = groupShows(shows, new Date());

  return (
    <div className="mb-6 space-y-3">
      {current.map((show) => (
        <div
          key={show.id}
          className="p-3.5 border border-emerald-500/35 dark:border-emerald-400/35 bg-emerald-500/5 dark:bg-emerald-400/5 font-mono text-xs space-y-1"
        >
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-semibold text-emerald-700 dark:text-emerald-400">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
            <span>Currently on View</span>
          </div>
          <p className="font-serif text-sm font-semibold text-paper-text dark:text-carbon-text leading-snug">
            {show.title}
          </p>
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
            {show.venue} &middot; {formatDateRange(show.startDate, show.endDate)}
          </p>
          <div className="pt-1">
            <a
              href={`${DOMAINS.bio}#shows`}
              className="text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
            >
              <span>exhibition details</span>
              <span>&rarr;</span>
            </a>
          </div>
        </div>
      ))}

      {upcoming.map((show) => (
        <div
          key={show.id}
          className="p-3.5 border border-paper-border dark:border-carbon-border bg-paper-border/15 dark:bg-carbon-border/20 font-mono text-xs space-y-1"
        >
          <div className="text-[10px] uppercase tracking-wider font-semibold text-paper-accent dark:text-carbon-accent">
            Upcoming Exhibition
          </div>
          <p className="font-serif text-sm font-semibold text-paper-text dark:text-carbon-text leading-snug">
            {show.title}
          </p>
          <p className="text-[11px] text-paper-muted dark:text-carbon-muted">
            {show.venue} &middot; {formatDateRange(show.startDate, show.endDate)}
          </p>
          <div className="pt-1">
            <a
              href={`${DOMAINS.bio}#shows`}
              className="text-[11px] text-paper-accent dark:text-carbon-accent hover:underline inline-flex items-center gap-1"
            >
              <span>exhibition details</span>
              <span>&rarr;</span>
            </a>
          </div>
        </div>
      ))}

      {past.length > 0 && (
        <div className="pt-1 font-mono text-xs space-y-1.5">
          <h3 className="text-[10px] uppercase tracking-wider font-semibold text-paper-muted dark:text-carbon-muted">
            Exhibited
          </h3>
          <ul className="space-y-1">
            {past.map((show) => (
              <li key={show.id} className="text-paper-muted dark:text-carbon-muted leading-snug">
                <a
                  href={`${DOMAINS.bio}#shows`}
                  className="hover:text-paper-accent dark:hover:text-carbon-accent transition-colors"
                >
                  <span className="font-serif text-paper-text dark:text-carbon-text">{show.title}</span>
                  <span> &middot; {show.venue}, {show.startDate.slice(0, 4)}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default PrintExhibitionNotice;
