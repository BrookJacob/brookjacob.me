import type { FC, ReactNode } from 'react';

export interface ToggleButtonProps {
  pressed: boolean;
  onClick: () => void;
  title?: string;
  variant?: 'default' | 'danger';
  children: ReactNode;
}

export const ToggleButton: FC<ToggleButtonProps> = ({
  pressed,
  onClick,
  title,
  variant = 'default',
  children,
}) => {
  const activeClasses =
    variant === 'danger'
      ? 'bg-red-600 text-white border-red-600 ring-2 ring-red-400/70'
      : 'bg-blue-600 text-white border-blue-600 shadow-2xs';

  const inactiveClasses =
    'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/20 dark:hover:bg-carbon-border/20';

  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      title={title}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all cursor-pointer shrink-0 active:scale-95 ${
        pressed ? activeClasses : inactiveClasses
      }`}
    >
      {children}
    </button>
  );
};
