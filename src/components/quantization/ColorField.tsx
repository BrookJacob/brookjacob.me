import { useId, useState, useEffect, type FC, type ReactNode } from 'react';

export interface ColorFieldProps {
  label?: string;
  helpSlot?: ReactNode;
  hint?: string;
  value: string;
  onCommit: (hex: string) => void;
  actionLabel?: string;
  activeLabel?: string;
  disableWhenUnchanged?: boolean;
  pickerAriaLabel?: string;
}

export const ColorField: FC<ColorFieldProps> = ({
  label,
  helpSlot,
  hint,
  value,
  onCommit,
  actionLabel = 'Set Color',
  activeLabel = 'Active',
  disableWhenUnchanged = true,
  pickerAriaLabel,
}) => {
  const inputId = useId();
  const [stagedHex, setStagedHex] = useState<string>(value);

  useEffect(() => {
    setStagedHex(value);
  }, [value]);

  const isUnchanged = stagedHex.toLowerCase() === value.toLowerCase();
  const isDisabled = disableWhenUnchanged && isUnchanged;

  const commit = () => {
    if (!isDisabled) {
      onCommit(stagedHex);
    }
  };

  return (
    <div className="min-w-0 flex flex-col gap-1.5">
      {label && (
        <span className="inline-flex items-center gap-1">
          <label
            htmlFor={inputId}
            className="text-xs font-medium text-paper-text dark:text-carbon-text"
          >
            {label}
          </label>
          {helpSlot}
        </span>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg min-w-0">
          <input
            id={inputId}
            type="color"
            aria-label={pickerAriaLabel ?? label ?? 'Choose color'}
            value={stagedHex}
            onChange={(e) => setStagedHex(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commit();
              }
            }}
            className="w-5 h-5 rounded cursor-pointer border-none bg-transparent p-0 block shrink-0"
          />
          <span className="font-mono text-[11px] uppercase font-semibold text-paper-muted dark:text-carbon-muted">
            {stagedHex}
          </span>
        </div>

        <button
          type="button"
          onClick={commit}
          disabled={isDisabled}
          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all shrink-0 ${
            !isDisabled
              ? 'bg-paper-accent dark:bg-carbon-accent text-white hover:opacity-90 active:scale-95 shadow-2xs cursor-pointer'
              : 'bg-paper-border/30 dark:bg-carbon-border/30 text-paper-muted dark:text-carbon-muted opacity-50 cursor-not-allowed'
          }`}
        >
          {isDisabled ? activeLabel : actionLabel}
        </button>
      </div>

      {hint && (
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug">
          {hint}
        </p>
      )}
    </div>
  );
};
