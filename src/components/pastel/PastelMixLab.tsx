import { type FC, memo, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  NEOCOLOR_II_30_SET,
  NEOCOLOR_II_BY_CODE,
  describeOpacity,
  type CalibratedStickSwatch,
  type PastelMedium,
  type PastelMixRecipeSummary,
} from '../../lib/pastelTypesAndComposite';
import {
  simulatePastelMix,
  solvePastelRecipes,
  type PastelRecipeCandidate,
} from '../../lib/pastelMixing';

export interface ActiveMixBrushSelection {
  primaryCode: string;
  secondaryCode: string;
  /** Proportion of secondary stick in (0..1). */
  secondaryRatio: number;
  previewHex: string;
}

export interface PastelMixLabProps {
  /** Currently enabled Neocolor II stick codes (filtered by disabledStickCodes). */
  enabledCodes: ReadonlyArray<string>;
  medium: PastelMedium;
  paperHex: string;
  calibratedPalette?: Record<string, CalibratedStickSwatch>;
  /** Target hex synced from canvas eyedropper or color input. */
  targetHex: string;
  onTargetHexChange: (hex: string) => void;
  /** Optional discovered 2-stick mixes from the active artwork render. */
  artworkMixRecipes?: ReadonlyArray<PastelMixRecipeSummary>;
  /** External request to inspect a specific 2-stick recipe inside the mixer tab. */
  inspectMixRequest?: {
    nonce: number;
    primaryCode: string;
    secondaryCode: string;
    secondaryRatio: number;
  } | null;
  onLoadMixBrush: (mix: ActiveMixBrushSelection) => void;
  onPickSingleStick: (code: string) => void;
  onEnableStickCode: (code: string) => void;
  onActivateEyedropper: () => void;
}

interface MixerSlot {
  code: string;
  weight: number;
}

const SELECT_CLS =
  'w-full rounded-md border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text px-2 py-1 text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-blue-500';

export const PastelMixLab: FC<PastelMixLabProps> = memo(({
  enabledCodes,
  medium,
  paperHex,
  calibratedPalette,
  targetHex,
  onTargetHexChange,
  inspectMixRequest,
  onLoadMixBrush,
  onPickSingleStick,
  onEnableStickCode,
  onActivateEyedropper,
}) => {
  const [tab, setTab] = useState<'mixer' | 'solver'>('mixer');
  const [usePigmentPhysics, setUsePigmentPhysics] = useState(true);
  const [mixPressure, setMixPressure] = useState(0.85);
  const [solverWetMode, setSolverWetMode] = useState(false);
  const [solverMaxSticks, setSolverMaxSticks] = useState<2 | 3>(2);
  // Keep color-picker drag state local & deferred so 60Hz picker drags never re-render PastelChalkStudio
  const [localTargetHex, setLocalTargetHex] = useState(targetHex);
  const deferredTargetHex = useDeferredValue(localTargetHex);
  const targetSyncTimerRef = useRef<number | null>(null);
  const physicsToggleId = useId();
  const targetColorId = useId();

  useEffect(() => {
    setLocalTargetHex(targetHex);
  }, [targetHex]);

  useEffect(() => {
    return () => {
      if (targetSyncTimerRef.current !== null) {
        window.clearTimeout(targetSyncTimerRef.current);
      }
    };
  }, []);

  const handleLocalTargetChange = (nextHex: string) => {
    setLocalTargetHex(nextHex);
    if (targetSyncTimerRef.current !== null) {
      window.clearTimeout(targetSyncTimerRef.current);
    }
    targetSyncTimerRef.current = window.setTimeout(() => {
      targetSyncTimerRef.current = null;
      onTargetHexChange(nextHex);
    }, 120);
  };

  const enabledDefs = useMemo(() => {
    const set = new Set(enabledCodes);
    const list = NEOCOLOR_II_30_SET.filter((d) => set.has(d.code));
    return list.length > 0 ? list : [...NEOCOLOR_II_30_SET];
  }, [enabledCodes]);

  // Default to Yellow + Ultramarine (or first two enabled sticks) for an immediately vivid subtractive demo
  const [slots, setSlots] = useState<MixerSlot[]>(() => {
    const hasYellow = enabledCodes.includes('010');
    const hasBlue = enabledCodes.includes('140') || enabledCodes.includes('160');
    if (hasYellow && hasBlue) {
      return [
        { code: '010', weight: 65 },
        { code: enabledCodes.includes('140') ? '140' : '160', weight: 35 },
      ];
    }
    const first = enabledCodes[0] ?? '010';
    const second = enabledCodes[1] ?? enabledCodes[0] ?? '140';
    return [
      { code: first, weight: 60 },
      { code: second, weight: 40 },
    ];
  });

  // Keep mixer slots valid when the user filters or disables sticks in the tin
  useEffect(() => {
    const allowed = new Set(enabledDefs.map((d) => d.code));
    setSlots((prev) => {
      let changed = false;
      const used = new Set<string>();
      const next = prev.map((slot) => {
        if (allowed.has(slot.code)) {
          used.add(slot.code);
          return slot;
        }
        changed = true;
        const fallback =
          enabledDefs.find((d) => !used.has(d.code))?.code ?? enabledDefs[0]?.code ?? '010';
        used.add(fallback);
        return { ...slot, code: fallback };
      });
      return changed ? next : prev;
    });
  }, [enabledDefs]);

  // Respond when the user clicks "Inspect" on a discovered artwork 2-stick mix recipe
  useEffect(() => {
    if (!inspectMixRequest) return;
    const r2 = Math.round(Math.max(5, Math.min(95, inspectMixRequest.secondaryRatio * 100)));
    setSlots([
      { code: inspectMixRequest.primaryCode, weight: 100 - r2 },
      { code: inspectMixRequest.secondaryCode, weight: r2 },
    ]);
    setTab('mixer');
  }, [inspectMixRequest]);

  const simulation = useMemo(
    () =>
      simulatePastelMix(slots, {
        paperHex,
        medium,
        pressure: mixPressure,
        calibratedPalette,
        usePigmentPhysics,
      }),
    [slots, paperHex, medium, mixPressure, calibratedPalette, usePigmentPhysics]
  );

  const solveResult = useMemo(() => {
    if (tab !== 'solver') return null;
    return solvePastelRecipes(deferredTargetHex, enabledDefs.map((d) => d.code), {
      paperHex,
      medium,
      wetMode: solverWetMode,
      maxSticks: solverMaxSticks,
      topK: 5,
      calibratedPalette,
      usePigmentPhysics,
    });
  }, [
    tab,
    deferredTargetHex,
    enabledDefs,
    paperHex,
    medium,
    solverWetMode,
    solverMaxSticks,
    calibratedPalette,
    usePigmentPhysics,
  ]);

  const handleLoadCandidateToMixer = (cand: PastelRecipeCandidate) => {
    if (cand.ingredients.length === 1) {
      const code = cand.ingredients[0].code;
      const other = enabledDefs.find((d) => d.code !== code)?.code ?? code;
      setSlots([
        { code, weight: 100 },
        { code: other, weight: 0 },
      ]);
    } else {
      setSlots(
        cand.ingredients.slice(0, 3).map((ing) => ({
          code: ing.code,
          weight: Math.max(1, Math.round(ing.ratio * 100)),
        }))
      );
    }
    setTab('mixer');
  };

  const handleApplyCurrentMixToBrush = () => {
    if (!simulation || simulation.ingredients.length === 0) return;
    if (simulation.ingredients.length === 1) {
      onPickSingleStick(simulation.ingredients[0].code);
      return;
    }
    const [first, second] = simulation.ingredients;
    const pairSum = first.ratio + second.ratio;
    const secRatio = pairSum > 0 ? second.ratio / pairSum : 0.5;
    onLoadMixBrush({
      primaryCode: first.code,
      secondaryCode: second.code,
      secondaryRatio: secRatio,
      previewHex: simulation.dryBlendedHex,
    });
  };

  const totalSlotWeight = slots.reduce((acc, s) => acc + Math.max(0, s.weight), 0) || 1;

  // Pick top 2 sticks for the optical cross-hatch SVG preview
  const hatchStickA = simulation?.ingredients[0];
  const hatchStickB = simulation?.ingredients[1] ?? simulation?.ingredients[0];

  return (
    <div className="space-y-2.5">
      {/* Mode switcher */}
      <div
        role="tablist"
        aria-label="Pastel Mix Lab mode"
        className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-paper-border/25 dark:bg-carbon-border/25 text-[11px]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'mixer'}
          onClick={() => setTab('mixer')}
          className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
            tab === 'mixer'
              ? 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-xs font-semibold'
              : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
          }`}
        >
          Swatch Mixer
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'solver'}
          onClick={() => setTab('solver')}
          className={`px-2 py-1 rounded-md font-medium transition-colors cursor-pointer ${
            tab === 'solver'
              ? 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-xs font-semibold'
              : 'text-paper-muted dark:text-carbon-muted hover:text-paper-text dark:hover:text-carbon-text'
          }`}
        >
          Target Solver
        </button>
      </div>

      {/* Realism toggle: Tint strength & opacity weighting */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <label
          htmlFor={physicsToggleId}
          className="text-paper-muted dark:text-carbon-muted cursor-pointer"
          title="Weights each stick by real pigment tinting strength (e.g. Prussian Blue overpowering Yellow) and opacity/scattering over paper."
        >
          Pigment tint strength &amp; opacity
        </label>
        <input
          id={physicsToggleId}
          type="checkbox"
          checked={usePigmentPhysics}
          onChange={(e) => setUsePigmentPhysics(e.target.checked)}
          className="accent-paper-accent cursor-pointer"
        />
      </div>

      {tab === 'mixer' && (
        <div className="space-y-2.5">
          {/* Stick selector slots (2–3 selected pastels) */}
          <div className="space-y-2">
            {slots.map((slot, idx) => {
              const def = NEOCOLOR_II_BY_CODE.get(slot.code);
              const cal = calibratedPalette?.[slot.code];
              const hex = cal?.dryHex ?? def?.hex ?? '#888888';
              const pct = Math.round((Math.max(0, slot.weight) / totalSlotWeight) * 100);
              return (
                <div
                  key={idx}
                  className="p-2 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 dark:bg-carbon-border/10 space-y-1.5"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-4 h-4 rounded-xs border border-black/25 shrink-0"
                      style={{ backgroundColor: hex }}
                    />
                    <select
                      aria-label={`Pastel stick ${idx + 1}`}
                      value={slot.code}
                      onChange={(e) => {
                        const nextCode = e.target.value;
                        setSlots((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, code: nextCode } : item))
                        );
                      }}
                      className={SELECT_CLS}
                    >
                      {enabledDefs.map((d) => (
                        <option key={d.code} value={d.code}>
                          {d.code} {d.name}
                        </option>
                      ))}
                    </select>
                    {slots.length > 2 && (
                      <button
                        type="button"
                        aria-label={`Remove stick ${idx + 1}`}
                        onClick={() => setSlots((prev) => prev.filter((_, i) => i !== idx))}
                        className="px-1.5 py-0.5 rounded text-[11px] text-paper-muted hover:text-red-500 cursor-pointer"
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      aria-label={`Mix proportion for stick ${idx + 1}`}
                      min={0}
                      max={100}
                      step={1}
                      value={slot.weight}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setSlots((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, weight: val } : item))
                        );
                      }}
                      className="flex-1 h-1.5 accent-paper-accent cursor-pointer"
                    />
                    <span className="font-mono text-[10px] w-8 text-right shrink-0">{pct}%</span>
                  </div>
                  {def && (
                    <div className="flex items-center justify-between text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                      <span>{describeOpacity(def.opacity)}</span>
                      <span>{def.tintStrength.toFixed(2)}× tint</span>
                    </div>
                  )}
                </div>
              );
            })}

            {slots.length < 3 && enabledDefs.length >= 3 && (
              <button
                type="button"
                onClick={() => {
                  const used = new Set(slots.map((s) => s.code));
                  const nextDef =
                    enabledDefs.find((d) => d.code === '001' && !used.has('001')) ??
                    enabledDefs.find((d) => !used.has(d.code)) ??
                    enabledDefs[0];
                  setSlots((prev) => [...prev, { code: nextDef.code, weight: 20 }]);
                }}
                className="w-full py-1 rounded-md border border-dashed border-paper-border dark:border-carbon-border text-[11px] font-mono text-paper-muted hover:text-paper-text dark:hover:text-carbon-text hover:bg-paper-border/15 cursor-pointer"
              >
                + Add 3rd stick (e.g. tint / shade)
              </button>
            )}
          </div>

          {/* Laydown pressure slider */}
          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-paper-muted dark:text-carbon-muted shrink-0">Pressure</span>
            <input
              type="range"
              aria-label="Simulated laydown pressure"
              min={25}
              max={100}
              step={5}
              value={Math.round(mixPressure * 100)}
              onChange={(e) => setMixPressure(Number(e.target.value) / 100)}
              className="flex-1 h-1.5 accent-paper-accent cursor-pointer"
            />
            <span className="font-mono text-[10px] w-8 text-right">
              {Math.round(mixPressure * 100)}%
            </span>
          </div>

          {/* 3-Mode Simulated Swatch Output */}
          {simulation && (
            <div className="space-y-2 pt-0.5">
              <div className="grid grid-cols-3 gap-1.5 text-center">
                {/* 1. Burnished / Smudged Dry K-M */}
                <div className="space-y-1">
                  <div
                    className="h-12 rounded-md border border-black/20 dark:border-white/20 shadow-inner"
                    style={{ backgroundColor: simulation.dryBlendedHex }}
                    title={`Kubelka-Munk dry blended: ${simulation.dryBlendedHex.toUpperCase()}`}
                  />
                  <div className="text-[10px] font-semibold leading-tight">Dry Mix</div>
                  <div className="text-[9px] font-mono text-paper-muted dark:text-carbon-muted">
                    {simulation.dryBlendedHex.toUpperCase()}
                  </div>
                </div>

                {/* 2. Wet Dissolved Glaze */}
                <div className="space-y-1">
                  <div
                    className="h-12 rounded-md border border-black/20 dark:border-white/20 shadow-inner"
                    style={{
                      background: `radial-gradient(circle at 38% 36%, ${simulation.wetGlazeHex} 58%, ${paperHex} 145%)`,
                    }}
                    title={`Wet-brush dissolved glaze over paper: ${simulation.wetGlazeHex.toUpperCase()}`}
                  />
                  <div className="text-[10px] font-semibold leading-tight">Wet Wash</div>
                  <div className="text-[9px] font-mono text-paper-muted dark:text-carbon-muted">
                    {simulation.wetGlazeHex.toUpperCase()}
                  </div>
                </div>

                {/* 3. Optical Broken-Color Cross-Hatch Preview */}
                <div className="space-y-1">
                  <div
                    className="h-12 rounded-md border border-black/20 dark:border-white/20 overflow-hidden relative"
                    style={{ backgroundColor: paperHex }}
                    title={`Layered optical cross-hatch (${simulation.opticalLayerHex.toUpperCase()})`}
                  >
                    <svg
                      viewBox="0 0 80 48"
                      className="w-full h-full block"
                      aria-hidden="true"
                      preserveAspectRatio="none"
                    >
                      <rect
                        x="0"
                        y="0"
                        width="80"
                        height="48"
                        fill={simulation.opticalLayerHex}
                        opacity={0.42}
                      />
                      {hatchStickA &&
                        [6, 16, 26, 36, 46, 56, 66, 76].map((x) => (
                          <line
                            key={`a-${x}`}
                            x1={x - 10}
                            y1={46}
                            x2={x + 12}
                            y2={2}
                            stroke={hatchStickA.hex}
                            strokeWidth={4.2}
                            strokeLinecap="round"
                            opacity={0.85}
                          />
                        ))}
                      {hatchStickB &&
                        [4, 15, 26, 37, 48, 59, 70].map((x) => (
                          <line
                            key={`b-${x}`}
                            x1={x - 8}
                            y1={4}
                            x2={x + 14}
                            y2={44}
                            stroke={hatchStickB.hex}
                            strokeWidth={3.1}
                            strokeLinecap="round"
                            opacity={Math.min(0.88, 0.35 + hatchStickB.ratio * 0.8)}
                          />
                        ))}
                    </svg>
                  </div>
                  <div className="text-[10px] font-semibold leading-tight">Scumble</div>
                  <div className="text-[9px] font-mono text-paper-muted dark:text-carbon-muted">
                    {simulation.opticalLayerHex.toUpperCase()}
                  </div>
                </div>
              </div>

              {/* Subtractive vs. RGB shift + opacity meter */}
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-paper-border/15 dark:bg-carbon-border/15 text-[10px] font-mono">
                <span>Hiding: {Math.round(simulation.opacityEstimate * 100)}%</span>
                {simulation.subtractiveShiftDeltaE >= 4 ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-paper-muted dark:text-carbon-muted">vs RGB:</span>
                    <span
                      className="w-3 h-3 rounded-xs border border-black/25 inline-block"
                      style={{ backgroundColor: simulation.naiveRgbHex }}
                      title={`Naive linear RGB mix: ${simulation.naiveRgbHex.toUpperCase()}`}
                    />
                    <span className="text-emerald-700 dark:text-emerald-400">
                      ΔE {simulation.subtractiveShiftDeltaE.toFixed(0)}
                    </span>
                  </span>
                ) : (
                  <span className="text-paper-muted dark:text-carbon-muted">Low subtractive shift</span>
                )}
              </div>

              {/* Action button: paint with this mix */}
              <button
                type="button"
                onClick={handleApplyCurrentMixToBrush}
                className="w-full py-1.5 px-2.5 rounded-md bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg text-[11px] font-semibold hover:opacity-90 cursor-pointer flex items-center justify-center gap-2"
              >
                <span
                  className="w-3 h-3 rounded-full border border-white/40 shrink-0"
                  style={{ backgroundColor: simulation.dryBlendedHex }}
                />
                <span>Load Mix into Paint Brush (B)</span>
              </button>

              {/* Physical mixing notes & approximation honesty */}
              {simulation.physicalNotes.length > 0 && (
                <div className="p-2 rounded-lg border border-amber-500/35 bg-amber-500/10 text-[10px] leading-snug space-y-1 text-paper-text dark:text-carbon-text">
                  {simulation.physicalNotes.map((note, idx) => (
                    <p key={idx} className="m-0">
                      {note}
                    </p>
                  ))}
                  <p className="m-0 text-paper-muted dark:text-carbon-muted">
                    Simulated via 16-band Kubelka-Munk spectra &amp; estimated tint strength; calibrate scanned swatches for closer paper fidelity.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'solver' && (
        <div className="space-y-2.5">
          {/* Target color picker + canvas eyedropper */}
          <div className="flex items-center gap-1.5">
            <label
              htmlFor={targetColorId}
              className="flex items-center gap-2 flex-1 px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs cursor-pointer"
            >
              <input
                id={targetColorId}
                type="color"
                value={localTargetHex}
                onChange={(e) => handleLocalTargetChange(e.target.value)}
                onBlur={() => {
                  if (targetSyncTimerRef.current !== null) {
                    window.clearTimeout(targetSyncTimerRef.current);
                    targetSyncTimerRef.current = null;
                  }
                  if (localTargetHex !== targetHex) onTargetHexChange(localTargetHex);
                }}
                className="w-6 h-5 cursor-pointer bg-transparent border-0 p-0"
              />
              <span className="font-mono text-[11px] font-semibold">
                {localTargetHex.toUpperCase()}
              </span>
            </label>
            <button
              type="button"
              onClick={onActivateEyedropper}
              title="Click anywhere on the canvas to sample a target color into the solver"
              className="px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-[11px] font-medium hover:bg-paper-border/20 cursor-pointer shrink-0"
            >
              Pick (I)
            </button>
          </div>

          {/* Solver options: Dry/Wet + Max 2/3 sticks */}
          <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
            <div className="grid grid-cols-2 rounded border border-paper-border dark:border-carbon-border overflow-hidden">
              <button
                type="button"
                onClick={() => setSolverWetMode(false)}
                className={`py-1 cursor-pointer ${
                  !solverWetMode
                    ? 'bg-blue-500/15 font-bold text-blue-700 dark:text-blue-300'
                    : 'text-paper-muted dark:text-carbon-muted'
                }`}
              >
                Dry
              </button>
              <button
                type="button"
                onClick={() => setSolverWetMode(true)}
                className={`py-1 cursor-pointer ${
                  solverWetMode
                    ? 'bg-blue-500/15 font-bold text-blue-700 dark:text-blue-300'
                    : 'text-paper-muted dark:text-carbon-muted'
                }`}
              >
                Wet
              </button>
            </div>
            <div className="grid grid-cols-2 rounded border border-paper-border dark:border-carbon-border overflow-hidden">
              <button
                type="button"
                onClick={() => setSolverMaxSticks(2)}
                className={`py-1 cursor-pointer ${
                  solverMaxSticks === 2
                    ? 'bg-blue-500/15 font-bold text-blue-700 dark:text-blue-300'
                    : 'text-paper-muted dark:text-carbon-muted'
                }`}
              >
                Max 2
              </button>
              <button
                type="button"
                onClick={() => setSolverMaxSticks(3)}
                className={`py-1 cursor-pointer ${
                  solverMaxSticks === 3
                    ? 'bg-blue-500/15 font-bold text-blue-700 dark:text-blue-300'
                    : 'text-paper-muted dark:text-carbon-muted'
                }`}
              >
                Max 3
              </button>
            </div>
          </div>

          {solveResult && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                <span>USING {enabledDefs.length} SELECTED STICKS</span>
                <span
                  className={
                    solveResult.gamutStatus === 'exact'
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : solveResult.gamutStatus === 'good'
                        ? 'text-blue-600 dark:text-blue-400 font-semibold'
                        : 'text-amber-600 dark:text-amber-400 font-semibold'
                  }
                >
                  Best ΔE {solveResult.bestDeltaE.toFixed(1)}
                </span>
              </div>

              {/* Gamut-limit missing stick suggestion */}
              {solveResult.suggestedMissingStick && (
                <div className="p-2 rounded-lg border border-amber-500/40 bg-amber-500/10 flex items-center justify-between gap-2 text-[10px]">
                  <div className="min-w-0 leading-snug">
                    <div className="font-semibold">Selected tin gamut limit</div>
                    <div className="text-paper-muted dark:text-carbon-muted">
                      Enabling{' '}
                      <span className="font-mono font-semibold text-paper-text dark:text-carbon-text">
                        {solveResult.suggestedMissingStick.code}{' '}
                        {solveResult.suggestedMissingStick.name}
                      </span>{' '}
                      reaches ΔE {solveResult.suggestedMissingStick.improvedDeltaE.toFixed(1)}.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEnableStickCode(solveResult.suggestedMissingStick!.code)}
                    className="px-2 py-1 rounded bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg font-mono font-semibold shrink-0 cursor-pointer hover:opacity-90"
                  >
                    Enable
                  </button>
                </div>
              )}

              {/* Ranked recipe cards */}
              <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                {solveResult.recipes.map((cand) => {
                  const deCls =
                    cand.deltaE <= 2.5
                      ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/15'
                      : cand.deltaE <= 5.5
                        ? 'text-blue-700 dark:text-blue-300 bg-blue-500/15'
                        : 'text-amber-700 dark:text-amber-300 bg-amber-500/15';
                  return (
                    <div
                      key={cand.rank}
                      className="p-2 rounded-lg border border-paper-border/80 dark:border-carbon-border/80 bg-paper-border/10 dark:bg-carbon-border/10 space-y-1.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        {/* Target | Predicted split swatch */}
                        <div className="flex items-center gap-2 min-w-0">
                          <div
                            className="w-10 h-5 rounded-xs border border-black/25 overflow-hidden flex shrink-0"
                            title={`Target ${targetHex.toUpperCase()} vs Predicted ${cand.predictedHex.toUpperCase()}`}
                          >
                            <span className="w-1/2 h-full" style={{ backgroundColor: targetHex }} />
                            <span
                              className="w-1/2 h-full"
                              style={{ backgroundColor: cand.predictedHex }}
                            />
                          </div>
                          <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold ${deCls}`}>
                            ΔE {cand.deltaE.toFixed(1)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleLoadCandidateToMixer(cand)}
                            className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border text-[10px] font-mono hover:bg-paper-border/20 cursor-pointer"
                          >
                            Mix
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (cand.ingredients.length === 1) {
                                onPickSingleStick(cand.ingredients[0].code);
                              } else {
                                const [a, b] = cand.ingredients;
                                const s = a.ratio + b.ratio;
                                onLoadMixBrush({
                                  primaryCode: a.code,
                                  secondaryCode: b.code,
                                  secondaryRatio: s > 0 ? b.ratio / s : 0.5,
                                  previewHex: cand.predictedHex,
                                });
                              }
                            }}
                            className="px-1.5 py-0.5 rounded bg-paper-text dark:bg-carbon-text text-paper-bg dark:text-carbon-bg text-[10px] font-mono hover:opacity-90 cursor-pointer"
                          >
                            Paint
                          </button>
                        </div>
                      </div>

                      {/* Ingredients list */}
                      <div className="flex flex-wrap gap-1">
                        {cand.ingredients.map((ing) => (
                          <span
                            key={ing.code}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-paper-bg dark:bg-carbon-bg border border-paper-border/70 dark:border-carbon-border/70 text-[10px] font-mono"
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-xs border border-black/20 shrink-0"
                              style={{ backgroundColor: ing.hex }}
                            />
                            <span className="font-semibold">{ing.code}</span>
                            <span className="text-paper-muted dark:text-carbon-muted">
                              {Math.round(ing.ratio * 100)}%
                            </span>
                          </span>
                        ))}
                      </div>

                      <p className="m-0 text-[10px] text-paper-muted dark:text-carbon-muted leading-snug">
                        {cand.techniqueTip}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
