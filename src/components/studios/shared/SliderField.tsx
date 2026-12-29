import { useId, useState, type FC, type ReactNode } from 'react';
import * as Slider from '@radix-ui/react-slider';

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
  disabled = false,
}) => {
  const labelId = useId();
  const numberId = useId();
  const [draft, setDraft] = useState<string | null>(null);

  const commitDraft = (raw: string) => {
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(max, Math.max(min, parsed));
      if (clamped !== value) onChange(clamped);
    }
    setDraft(null);
  };

  return (
    <div className={`min-w-0 flex flex-col gap-1.5 ${disabled ? 'opacity-50' : ''}`}>
      <div className="flex justify-between items-center font-medium gap-2 text-xs">
        <span className="inline-flex items-center gap-1 min-w-0">
          <label
            id={labelId}
            htmlFor={showNumberInput ? numberId : undefined}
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
              id={numberId}
              type="number"
              min={min}
              max={max}
              step={step}
              value={draft ?? value}
              disabled={disabled}
              onFocus={() => setDraft(String(value))}
              onChange={(e) => {
                const raw = e.target.value;
                setDraft(raw);
                const parsed = parseFloat(raw);
                if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
                  onChange(parsed);
                }
              }}
              onBlur={(e) => commitDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitDraft(e.currentTarget.value);
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  setDraft(null);
                  e.currentTarget.blur();
                }
              }}
              aria-label={label}
              className={`${max >= 1000 ? 'w-16' : 'w-14'} px-1.5 py-0.5 text-xs text-center font-mono font-semibold rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text focus:outline-none focus-visible:ring-2 focus-visible:ring-paper-accent dark:focus-visible:ring-carbon-accent`}
            />
            {numberSuffix && (
              <span className="text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
                {numberSuffix}
              </span>
            )}
          </div>
        ) : (
          <span className="font-mono text-[11px] font-semibold text-paper-text dark:text-carbon-text shrink-0">
            {valueDisplay ?? value}
          </span>
        )}
      </div>

      <Slider.Root
        value={[value]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={([next]) => {
          if (typeof next === 'number') onChange(next);
        }}
        className={`relative flex items-center select-none touch-none w-full h-5 ${
          disabled ? 'cursor-not-allowed' : 'cursor-pointer'
        }`}
      >
        <Slider.Track className="relative grow h-1.5 rounded-full bg-paper-border dark:bg-carbon-border overflow-hidden">
          <Slider.Range className="absolute h-full rounded-full bg-paper-accent dark:bg-carbon-accent" />
        </Slider.Track>
        <Slider.Thumb
          aria-labelledby={labelId}
          className="block w-4 h-4 rounded-full bg-paper-bg dark:bg-carbon-bg border-2 border-paper-accent dark:border-carbon-accent shadow-xs transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent pointer-coarse:w-5 pointer-coarse:h-5"
        />
      </Slider.Root>

      {hint && (
        <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
          {hint}
        </p>
      )}
    </div>
  );
};

export interface BoundedNumberInputProps {
  id?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  onChange: (value: number) => void;
}

/**
 * Numeric input that buffers intermediate keystrokes while focused (preventing
 * multi-digit values like "120" from snapping to `min` on the first digit)
 * and clamps cleanly to `[min, max]` on blur or Enter.
 */
export const BoundedNumberInput: FC<BoundedNumberInputProps> = ({
  id,
  value,
  min,
  max,
  step = 1,
  integer = false,
  disabled = false,
  ariaLabel,
  className,
  onChange,
}) => {
  const [draft, setDraft] = useState<string | null>(null);

  const commit = (raw: string) => {
    const parsed = integer ? parseInt(raw, 10) : parseFloat(raw);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(max, Math.max(min, integer ? Math.round(parsed) : parsed));
      if (clamped !== value) onChange(clamped);
    }
    setDraft(null);
  };

  return (
    <input
      id={id}
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft ?? value}
      disabled={disabled}
      aria-label={ariaLabel}
      onFocus={() => setDraft(String(value))}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const parsed = integer ? parseInt(raw, 10) : parseFloat(raw);
        if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onChange(integer ? Math.round(parsed) : parsed);
        }
      }}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commit(e.currentTarget.value);
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
};
