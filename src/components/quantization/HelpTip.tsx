import { useState, useId, type FC } from 'react';
import * as HoverCard from '@radix-ui/react-hover-card';
import { HELP_TEXT, type HelpTopicId } from '../../lib/helpText';

export interface HelpTipProps {
  topic: HelpTopicId;
  className?: string;
}

/**
 * Accessible contextual help tooltip/toggletip built on Radix UI (`@radix-ui/react-hover-card`).
 * - Portals to `document.body` at `z-[100]` so it always appears on the top layer above sticky
 *   canvases, side panels, and `overflow-clip` containers.
 * - Opens on hover, keyboard focus, or click/tap; dismisses on `Esc` or outside interaction.
 * - Linked with `aria-describedby` and `aria-expanded`; respects `prefers-reduced-motion`.
 */
export const HelpTip: FC<HelpTipProps> = ({ topic, className = '' }) => {
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const entry = HELP_TEXT[topic];

  if (!entry) return null;

  return (
    <HoverCard.Root
      open={open}
      onOpenChange={setOpen}
      openDelay={180}
      closeDelay={120}
    >
      <HoverCard.Trigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          aria-label={`Help: ${entry.label}`}
          aria-expanded={open}
          aria-describedby={open ? tipId : undefined}
          className={`w-4 h-4 rounded-full border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-bold leading-none text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:border-blue-500 inline-flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 transition-colors motion-reduce:transition-none shrink-0 ${className}`}
        >
          ?
        </button>
      </HoverCard.Trigger>

      <HoverCard.Portal>
        <HoverCard.Content
          id={tipId}
          role="tooltip"
          side="top"
          align="center"
          sideOffset={6}
          collisionPadding={12}
          onEscapeKeyDown={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
          className="z-[100] w-64 max-w-[85vw] p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-xl text-[11px] font-normal leading-snug text-left transition-opacity motion-reduce:transition-none"
        >
          <span className="block font-semibold text-paper-text dark:text-carbon-text mb-0.5">
            {entry.label}
          </span>
          <span className="block text-paper-muted dark:text-carbon-muted">
            {entry.body}
          </span>
          <HoverCard.Arrow className="fill-paper-border dark:fill-carbon-border" />
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
};
