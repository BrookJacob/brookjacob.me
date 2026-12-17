import { useId, type FC, type ReactNode } from 'react';

export interface SliderFieldProps {
  label: string;
  helpSlot?: ReactNode;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  valueDisplay?: string;
  hint?: string;
  showNumberInput?: boolean;
  numberSuffix?: string;
  accentClass?: string;
  disabled?: boolean;
}

export const SliderField: FC<SliderFieldProps> = ({
  label,
  helpSlot,
  value,
  min,
  max,
  step = 1,
  onChange,
  valueDisplay,
  hint,
  showNumberInput = false,
  numberSuffix,
  accentClass = 'accent-blue-600',
  disabled = false,
}) => {
  const sliderId = useId();

  return (
    <div className={`min-w-0 flex flex-col gap-1.5 ${disabled ? 'opacity-50' : ''}`}>
      <div className="flex justify-between items-center font-medium gap-2 text-xs">
        <span className="inline-flex items-center gap-1 min-w-0">
          <label
            htmlFor={sliderId}
            className="text-paper-text dark:text-carbon-text truncate"
            title={label}
          >
            {label}
          </label>
          {helpSlot}
        </span>

        {showNumberInput ? (
          <div className="flex items-center gap-1 shrink-0">
            <input
              type="number"
              min={min}
              max={max}
              step={step}
              value={value}
              disabled={disabled}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                if (!Number.isNaN(parsed)) {
                  onChange(Math.min(max, Math.max(min, parsed)));
                }
              }}
              aria-label={label}
              className={`${max >= 1000 ? 'w-16' : 'w-12'} px-1 py-0.5 text-xs text-center font-mono font-bold rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-blue-600 dark:text-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-500`}
            />
            {numberSuffix && (
              <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                {numberSuffix}
              </span>
            )}
          </div>
        ) : (
          <span className="font-mono font-bold text-paper-text dark:text-carbon-text shrink-0">
            {valueDisplay ?? value}
          </span>
        )}
      </div>

      <input
        id={sliderId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        className={`w-full min-w-0 ${accentClass} ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
      />

      {hint && (
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug">
          {hint}
        </p>
      )}
    </div>
  );
};
