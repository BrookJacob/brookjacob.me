/**
 * Interactive 2–3 Pigment Mixing Well & Custom Tube Builder
 *
 * Lives in the Watercolor Studio Palette tab:
 *   1. Mixing Well: combine 2 or 3 active pigments with exact ratios, inspect
 *      Kubelka–Munk Wet vs. Dry shift & classic Crash Course callouts, and load
 *      directly into the interactive Wash Brush.
 *   2. Custom Tube Builder: add any artist watercolor tube/pan by Pigment Index
 *      code (e.g. PB28 Cobalt Blue, PG50 Cobalt Teal) with custom transparency,
 *      staining, and granulation traits.
 */
import { useMemo, useState, type FC } from 'react';
import { hexToRgb, rgbToHex, rgbToLab } from '../../lib/colorMath';
import type {
  PigmentStainingClass,
  PigmentTemperature,
  PigmentTransparency,
  WatercolorPigmentDef,
} from '../../lib/watercolorCatalog';
import { simulateWetPigmentMix } from '../../lib/watercolorMixing';
import {
  PAINT_CONSISTENCY_SPECS,
  type PaintConsistency,
} from '../../lib/watercolorTypesAndComposite';
import { STUDIO_SELECT_CLS } from '../studios/shared';

export interface ActiveWellMixSelection {
  primaryId: string;
  secondaryId?: string;
  secondaryRatio: number;
  tertiaryId?: string;
  tertiaryRatio: number;
  consistency: PaintConsistency;
  previewHex: string;
}

export interface WatercolorMixingWellProps {
  pigments: ReadonlyArray<WatercolorPigmentDef>;
  paperHex: string;
  dryingShift: number;
  onLoadMixToBrush: (mix: ActiveWellMixSelection) => void;
  onAddCustomPigment: (pigment: WatercolorPigmentDef) => void;
  onRemoveCustomPigment: (id: string) => void;
  customPigments: ReadonlyArray<WatercolorPigmentDef>;
}

function classifyStaining(val: number): PigmentStainingClass {
  if (val >= 0.8) return 'heavy-staining';
  if (val >= 0.55) return 'staining';
  if (val >= 0.25) return 'low-staining';
  return 'non-staining';
}

export const WatercolorMixingWell: FC<WatercolorMixingWellProps> = ({
  pigments,
  paperHex,
  dryingShift,
  onLoadMixToBrush,
  onAddCustomPigment,
  onRemoveCustomPigment,
  customPigments,
}) => {
  const [p1Id, setP1Id] = useState<string>(() => pigments[4]?.id ?? pigments[0]?.id ?? 'ultramarine');
  const [p2Id, setP2Id] = useState<string>(() => pigments[6]?.id ?? pigments[1]?.id ?? 'burnt-sienna');
  const [p3Id, setP3Id] = useState<string>('');
  const [w1, setW1] = useState<number>(60);
  const [w2, setW2] = useState<number>(40);
  const [w3, setW3] = useState<number>(0);
  const [consistency, setConsistency] = useState<PaintConsistency>('milk');

  // Custom Tube Builder form state
  const [showBuilder, setShowBuilder] = useState(false);
  const [customCode, setCustomCode] = useState('PB28');
  const [customName, setCustomName] = useState('Cobalt Blue');
  const [customMasstone, setCustomMasstone] = useState('#1F58B8');
  const [customUndertone, setCustomUndertone] = useState('#6FA2E8');
  const [customTemp, setCustomTemp] = useState<PigmentTemperature>('cool');
  const [customTrans, setCustomTrans] = useState<PigmentTransparency>('semi-transparent');
  const [customStain, setCustomStain] = useState<number>(0.3);
  const [customGran, setCustomGran] = useState<number>(0.78);

  const safeP1 = pigments.find((p) => p.id === p1Id) ?? pigments[0];
  const safeP2 = pigments.find((p) => p.id === p2Id);
  const safeP3 = p3Id ? pigments.find((p) => p.id === p3Id) : undefined;

  const mixSim = useMemo(() => {
    const ingredients: Array<{ pigment: WatercolorPigmentDef; weight: number }> = [];
    if (safeP1 && w1 > 0) ingredients.push({ pigment: safeP1, weight: w1 });
    if (safeP2 && w2 > 0 && safeP2.id !== safeP1?.id) ingredients.push({ pigment: safeP2, weight: w2 });
    if (safeP3 && w3 > 0 && safeP3.id !== safeP1?.id && safeP3.id !== safeP2?.id) {
      ingredients.push({ pigment: safeP3, weight: w3 });
    }
    return simulateWetPigmentMix(ingredients, paperHex, consistency);
  }, [safeP1, safeP2, safeP3, w1, w2, w3, paperHex, consistency]);

  const dryHex = useMemo(() => {
    const { r: pr, g: pg, b: pb } = hexToRgb(paperHex);
    const [wr, wg, wb] = mixSim.rgb;
    const lift = Math.max(0.05, Math.min(0.3, dryingShift));
    return rgbToHex(
      Math.round(wr * (1 - lift) + pr * lift),
      Math.round(wg * (1 - lift) + pg * lift),
      Math.round(wb * (1 - lift) + pb * lift)
    );
  }, [mixSim.rgb, paperHex, dryingShift]);

  const handleLoadBrush = () => {
    if (!safeP1) return;
    const effW1 = Math.max(1, w1);
    const effW2 = safeP2 && safeP2.id !== safeP1.id ? Math.max(0, w2) : 0;
    const effW3 = safeP3 && safeP3.id !== safeP1.id && safeP3.id !== safeP2?.id ? Math.max(0, w3) : 0;
    const sum12 = effW1 + effW2;
    const sumAll = sum12 + effW3;
    onLoadMixToBrush({
      primaryId: safeP1.id,
      secondaryId: effW2 > 0 ? safeP2?.id : undefined,
      secondaryRatio: effW2 > 0 ? effW2 / sum12 : 0,
      tertiaryId: effW3 > 0 ? safeP3?.id : undefined,
      tertiaryRatio: effW3 > 0 ? effW3 / sumAll : 0,
      consistency,
      previewHex: dryHex,
    });
  };

  const handleCreateCustomTube = () => {
    const trimmedName = customName.trim();
    const trimmedCode = customCode.trim().toUpperCase() || 'CUSTOM';
    if (!trimmedName) return;
    const { r, g, b } = hexToRgb(customMasstone);
    const { r: ur, g: ug, b: ub } = hexToRgb(customUndertone);
    const opacityFactor =
      customTrans === 'transparent'
        ? 0.2
        : customTrans === 'semi-transparent'
          ? 0.36
          : customTrans === 'semi-opaque'
            ? 0.58
            : 0.78;
    const id = `custom-${trimmedCode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`;
    onAddCustomPigment({
      id,
      pigmentCode: trimmedCode,
      name: trimmedName,
      role: 'Custom Tube',
      temperature: customTemp,
      transparency: customTrans,
      opacityFactor,
      staining: customStain,
      stainingClass: classifyStaining(customStain),
      granulation: customGran,
      tintStrength: 1.2,
      lightfastness: 3,
      masstoneHex: customMasstone.toUpperCase(),
      undertoneHex: customUndertone.toUpperCase(),
      r,
      g,
      b,
      undertoneRgb: [ur, ug, ub] as const,
      lab: rgbToLab(r, g, b),
      inStarter8: false,
      source: 'artist-tube',
      notes: `Custom studio tube (${trimmedCode}).`,
    });
    setShowBuilder(false);
  };

  return (
    <div className="space-y-3 pt-2 border-t border-paper-border/70 dark:border-carbon-border/70">
      {/* ── INTERACTIVE MIXING WELL ── */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold">Interactive Mixing Well</span>
          <select
            aria-label="Mixing well consistency"
            value={consistency}
            onChange={(e) => setConsistency(e.target.value as PaintConsistency)}
            className="px-1.5 py-0.5 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-[10px] font-semibold"
          >
            {PAINT_CONSISTENCY_SPECS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>

        {/* Wet vs. Dry live swatch pair */}
        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-lg overflow-hidden border border-paper-border dark:border-carbon-border">
            <div className="h-9" style={{ backgroundColor: mixSim.hex }} />
            <div className="px-2 py-1 text-[10px] font-mono flex justify-between bg-paper-bg dark:bg-carbon-bg">
              <span className="text-paper-muted">Wet</span>
              <span>{mixSim.hex}</span>
            </div>
          </div>
          <div className="rounded-lg overflow-hidden border border-paper-border dark:border-carbon-border">
            <div className="h-9" style={{ backgroundColor: dryHex }} />
            <div className="px-2 py-1 text-[10px] font-mono flex justify-between bg-paper-bg dark:bg-carbon-bg">
              <span className="text-paper-muted">Dry</span>
              <span>{dryHex}</span>
            </div>
          </div>
        </div>

        {/* Pigment slots 1..3 */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Mixing well pigment 1"
              value={safeP1?.id ?? ''}
              onChange={(e) => setP1Id(e.target.value)}
              className={`${STUDIO_SELECT_CLS} flex-1 text-[11px]`}
            >
              {pigments.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.pigmentCode} {p.name}
                </option>
              ))}
            </select>
            <input
              type="range"
              aria-label="Pigment 1 share"
              min={5}
              max={100}
              value={w1}
              onChange={(e) => setW1(Number(e.target.value))}
              className="w-16"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="Mixing well pigment 2"
              value={p2Id}
              onChange={(e) => setP2Id(e.target.value)}
              className={`${STUDIO_SELECT_CLS} flex-1 text-[11px]`}
            >
              <option value="">None (pure single pigment)</option>
              {pigments.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.pigmentCode} {p.name}
                </option>
              ))}
            </select>
            <input
              type="range"
              aria-label="Pigment 2 share"
              min={0}
              max={100}
              value={w2}
              onChange={(e) => setW2(Number(e.target.value))}
              className="w-16"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="Mixing well pigment 3 (optional muting)"
              value={p3Id}
              onChange={(e) => {
                setP3Id(e.target.value);
                if (e.target.value && w3 === 0) setW3(15);
              }}
              className={`${STUDIO_SELECT_CLS} flex-1 text-[11px]`}
            >
              <option value="">+ 3rd pigment (optional muting)</option>
              {pigments.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.pigmentCode} {p.name}
                </option>
              ))}
            </select>
            {p3Id && (
              <input
                type="range"
                aria-label="Pigment 3 share"
                min={0}
                max={60}
                value={w3}
                onChange={(e) => setW3(Number(e.target.value))}
                className="w-16"
              />
            )}
          </div>
        </div>

        <p className="text-[10px] text-paper-muted dark:text-carbon-muted m-0 leading-snug">
          {mixSim.callout ? (
            <>
              <strong className="text-blue-600 dark:text-blue-400">{mixSim.callout.label}:</strong>{' '}
              {mixSim.callout.note}
            </>
          ) : (
            mixSim.note
          )}
        </p>

        <button
          type="button"
          onClick={handleLoadBrush}
          className="w-full min-h-[32px] px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold text-[11px] hover:opacity-90 cursor-pointer"
        >
          Paint with Well Mix
        </button>
      </div>

      {/* ── CUSTOM TUBE BUILDER ── */}
      <div className="pt-2 border-t border-paper-border/70 dark:border-carbon-border/70 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold">
            Custom Tubes ({customPigments.length})
          </span>
          <button
            type="button"
            onClick={() => setShowBuilder((s) => !s)}
            className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            {showBuilder ? 'Cancel' : '+ Add Tube'}
          </button>
        </div>

        {customPigments.length > 0 && (
          <div className="space-y-1">
            {customPigments.map((cp) => (
              <div
                key={cp.id}
                className="flex items-center justify-between gap-2 px-2 py-1 rounded-md border border-paper-border/70 dark:border-carbon-border/70 text-[11px]"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-3.5 h-3.5 rounded border border-black/15 shrink-0"
                    style={{ backgroundColor: cp.masstoneHex }}
                  />
                  <span className="font-mono text-[10px]">{cp.pigmentCode}</span>
                  <span className="truncate">{cp.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveCustomPigment(cp.id)}
                  className="text-[10px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer shrink-0"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        {showBuilder && (
          <div className="p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 space-y-2 text-[11px]">
            <div className="grid grid-cols-3 gap-1.5">
              <input
                type="text"
                aria-label="Pigment Index code"
                value={customCode}
                onChange={(e) => setCustomCode(e.target.value)}
                placeholder="PB28"
                className="px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg font-mono"
              />
              <input
                type="text"
                aria-label="Tube color name"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Cobalt Blue"
                className="col-span-2 px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-between gap-1">
                <span>Masstone</span>
                <input
                  type="color"
                  value={customMasstone}
                  onChange={(e) => setCustomMasstone(e.target.value)}
                  className="w-7 h-6 rounded border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between gap-1">
                <span>Tea Wash</span>
                <input
                  type="color"
                  value={customUndertone}
                  onChange={(e) => setCustomUndertone(e.target.value)}
                  className="w-7 h-6 rounded border-0 cursor-pointer"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <select
                aria-label="Custom pigment temperature"
                value={customTemp}
                onChange={(e) => setCustomTemp(e.target.value as PigmentTemperature)}
                className={STUDIO_SELECT_CLS}
              >
                <option value="warm">Warm</option>
                <option value="cool">Cool</option>
                <option value="earth">Earth</option>
                <option value="neutral">Neutral</option>
              </select>
              <select
                aria-label="Custom pigment transparency"
                value={customTrans}
                onChange={(e) => setCustomTrans(e.target.value as PigmentTransparency)}
                className={STUDIO_SELECT_CLS}
              >
                <option value="transparent">Transparent</option>
                <option value="semi-transparent">Semi-Transp.</option>
                <option value="semi-opaque">Semi-Opaque</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[10px]">
              <label className="space-y-0.5">
                <div className="flex justify-between">
                  <span>Staining</span>
                  <span className="font-mono">{Math.round(customStain * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(customStain * 100)}
                  onChange={(e) => setCustomStain(Number(e.target.value) / 100)}
                  className="w-full"
                />
              </label>
              <label className="space-y-0.5">
                <div className="flex justify-between">
                  <span>Granulation</span>
                  <span className="font-mono">{Math.round(customGran * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(customGran * 100)}
                  onChange={(e) => setCustomGran(Number(e.target.value) / 100)}
                  className="w-full"
                />
              </label>
            </div>

            <button
              type="button"
              onClick={handleCreateCustomTube}
              className="w-full py-1.5 rounded-lg bg-paper-text text-paper-bg dark:bg-carbon-text dark:text-carbon-bg font-semibold cursor-pointer"
            >
              Add Tube to Palette
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
