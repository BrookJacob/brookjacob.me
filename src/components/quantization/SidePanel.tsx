import { useEffect, useRef, type FC, type ReactNode } from 'react';

export interface SidePanelProps {
  id: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}

export const SidePanel: FC<SidePanelProps> = ({
  id,
  title,
  subtitle,
  onClose,
  children,
}) => {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [id]);

  return (
    <aside
      id={id}
      aria-label={title}
      className="w-full md:w-80 md:shrink-0 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-sm flex flex-col min-w-0"
    >
      <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-paper-border/60 dark:border-carbon-border/60">
        <div className="min-w-0">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="text-sm font-bold text-paper-text dark:text-carbon-text focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
          >
            {title}
          </h3>
          {subtitle && (
            <p className="text-[11px] text-paper-muted dark:text-carbon-muted mt-0.5">
              {subtitle}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={`Close ${title} panel`}
          className="px-2 py-0.5 rounded-md text-sm font-bold text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/20 dark:hover:bg-carbon-border/20 transition-colors cursor-pointer shrink-0 leading-none"
        >
          &times;
        </button>
      </div>

      <div className="p-4 space-y-5 text-xs md:max-h-[70vh] md:overflow-y-auto min-w-0">
        {children}
      </div>
    </aside>
  );
};
