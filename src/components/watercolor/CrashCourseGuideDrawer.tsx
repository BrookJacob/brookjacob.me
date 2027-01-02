/**
 * Watercolor Crash Course Field Reference Drawer
 *
 * Interactive quick-reference built directly from `docs/Watercolor Crash Course.md`:
 *   - Water Control: Kitchen Consistency (Tea -> Butter) + Paper Wetness Danger Zone
 *   - 5 Underpainting Types with 1-click "Apply to Canvas"
 *   - Common Problems Troubleshooter (Section 12)
 *   - Practice Project: Pear in Sunlight (Section 11) with 1-click study launcher
 *   - 2-Week Starter Plan progress tracker saved in localStorage (Section 13)
 */
import { useEffect, useState, type FC } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import {
  PAINT_CONSISTENCY_SPECS,
  PAPER_WETNESS_SPECS,
  UNDERPAINTING_OPTIONS,
  type WatercolorUnderpaintingType,
} from '../../lib/watercolorTypesAndComposite';
import { IconClose, STUDIO_TAB_TRIGGER_CLS } from '../studios/shared';

const PLAN_STORAGE_KEY = 'brookjacob-watercolor-starter-plan-v1';
const NC2_EXERCISES_STORAGE_KEY = 'brookjacob-watercolor-nc2-exercises-v1';

const NEOCOLOR_FIVE_WAYS = [
  {
    title: '1. Draw, then wet',
    detail: 'Apply color dry and brush over it with water. Some stroke texture usually survives, especially where you pressed hard.',
  },
  {
    title: '2. Draw into wet paper',
    detail: 'Lines turn soft, rich, and dense. They are harder to move afterwards.',
  },
  {
    title: '3. Lift from the stick',
    detail: 'Stroke a wet brush directly on the crayon and paint with it like pan watercolor.',
  },
  {
    title: '4. Make a palette',
    detail: 'Scribble heavy patches on scrap watercolor paper or a palette, then pick up and mix with a brush.',
  },
  {
    title: '5. Draw over a dry wash',
    detail: 'Adds crisp, broken wax texture on top of soft color.',
  },
] as const;

const NEOCOLOR_DIFFERENCES = [
  { label: 'Pressure sets strength', detail: 'Light pressure dissolves into a pale tint. Heavy pressure gives strong color and more leftover line.' },
  { label: 'Water amount sets surviving line', detail: 'A damp brush keeps the drawing. A wet, scrubbed brush dissolves much more of it.' },
  { label: 'Underpaintings move', detail: 'Neocolor II stays rewettable—brush a second layer gently and once, or draw it dry over the first and wet only where needed.' },
  { label: 'Lighter over darker works dry', detail: 'Lighter colors can partly cover darker ones when applied dry. Wetting them then mixes the two.' },
  { label: 'Wax resist needs water-resistant wax', detail: 'Use a water-resistant crayon such as Neocolor I or a white candle.' },
] as const;

const NEOCOLOR_EXERCISES = [
  { id: 'nc1', task: 'Make a swatch card: each color at light, medium, and heavy pressure, with half of each patch wetted.' },
  { id: 'nc2', task: 'Wet identical patches with a damp brush, a loaded brush, and a scrubbing motion. Compare what survives.' },
  { id: 'nc3', task: 'Repeat the Pear in Sunlight project, drawing each layer lightly with Neocolor II before wetting it.' },
] as const;

const TWO_WEEK_PLAN = [
  { id: 'd1', days: 'Days 1–2', task: 'Flat and graded washes (tilt board ~15°, pick up the bottom bead)' },
  { id: 'd3', days: 'Days 3–4', task: 'Same brushstroke on glossy, satin, damp, and dry paper, with notes' },
  { id: 'd5', days: 'Days 5–6', task: 'Mixing charts (cross every pigment in your starter 8 against every other)' },
  { id: 'd7', days: 'Days 7–8', task: 'Glazing grids (test which pigments stain & stay put vs. lift)' },
  { id: 'd9', days: 'Days 9–10', task: 'Monochrome value studies of simple objects (Ultramarine + Burnt Sienna)' },
  { id: 'd11', days: 'Days 11–12', task: 'All five underpainting types on the same small postcard subject' },
  { id: 'd13', days: 'Days 13–14', task: 'Two complete small postcard paintings (stop early!)' },
] as const;

const COMMON_PROBLEMS = [
  { problem: 'Muddy color', cause: 'Too many pigments or overworking', fix: 'Limit mixes to 2–3 pigments; let layers dry bone-dry' },
  { problem: 'Unwanted blooms', cause: 'Water added to a damp wash', fix: 'Wait until fully dry, or use a thicker Milk/Cream mix' },
  { problem: 'Streaky washes', cause: 'Too little paint or paper drying too fast', fix: 'Mix extra paint, use a bigger brush, tilt ~15°' },
  { problem: 'Flat, lifeless image', cause: 'Values too similar', fix: 'Check 3-Value Thumbnail; push darks and protect bare whites' },
  { problem: 'Everything looks hard-edged', cause: 'Only painting wet-on-dry', fix: 'Soften receding edges with a clean damp brush' },
  { problem: 'Buckling', cause: 'Thin paper (< 300 gsm)', fix: 'Use 300 gsm (140 lb) 100% cotton or tape/stretch the sheet' },
] as const;

const PEAR_STEPS = [
  'Draw the pear and its cast shadow lightly. Reserve a crisp paper highlight on the upper-left shoulder.',
  'Wash the whole pear in pale yellow (Tea), softening cleanly around the reserved highlight. Let dry.',
  'Glaze a pale transparent violet on the shadow side and connected cast shadow (Shadows-First underpainting). Let dry.',
  'Glaze a luminous yellow-green over the pear, crossing seamlessly from light into shadow.',
  'While still satin-wet, charge warm Pyrrole Scarlet or Burnt Sienna into the sunlit cheek.',
  'Deepen the core shadow with Milk/Cream paint, leaving a slightly lighter strip at the far edge for reflected light.',
  'Paint the woody stem in thick Cream/Butter dark, then tap a few tiny spatters for pear-skin texture.',
] as const;

export interface CrashCourseGuideDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeUnderpainting: WatercolorUnderpaintingType;
  onApplyUnderpainting: (type: WatercolorUnderpaintingType) => void;
  onLoadPearStudy: () => void;
}

export const CrashCourseGuideDrawer: FC<CrashCourseGuideDrawerProps> = ({
  open,
  onOpenChange,
  activeUnderpainting,
  onApplyUnderpainting,
  onLoadPearStudy,
}) => {
  const [checkedDays, setCheckedDays] = useState<Record<string, boolean>>({});
  const [checkedNcExercises, setCheckedNcExercises] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PLAN_STORAGE_KEY);
      if (raw) setCheckedDays(JSON.parse(raw) as Record<string, boolean>);
      const rawNc = localStorage.getItem(NC2_EXERCISES_STORAGE_KEY);
      if (rawNc) setCheckedNcExercises(JSON.parse(rawNc) as Record<string, boolean>);
    } catch {
      // ignore storage failure
    }
  }, []);

  const toggleDay = (id: string) => {
    setCheckedDays((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(PLAN_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage failure
      }
      return next;
    });
  };

  const toggleNcExercise = (id: string) => {
    setCheckedNcExercises((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(NC2_EXERCISES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage failure
      }
      return next;
    });
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-xs" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[100] w-[min(46rem,calc(100vw-1.5rem))] max-h-[86dvh] -translate-x-1/2 -translate-y-1/2 flex flex-col rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-2xl overflow-hidden focus:outline-none">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-paper-border dark:border-carbon-border shrink-0">
            <div>
              <Dialog.Title className="font-serif text-lg font-bold m-0 leading-tight">
                Watercolor Crash Course — Field Reference
              </Dialog.Title>
              <Dialog.Description className="text-xs text-paper-muted dark:text-carbon-muted mt-0.5 mb-0">
                Water control, the 5 underpainting methods, Pear in Sunlight practice study, and troubleshooting.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close crash course guide"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-paper-muted hover:text-paper-text hover:bg-paper-border/30 cursor-pointer shrink-0"
            >
              <IconClose className="w-4 h-4" />
            </Dialog.Close>
          </div>

          <Tabs.Root defaultValue="water" className="flex flex-col flex-1 min-h-0">
            <Tabs.List className="flex items-center gap-1 px-4 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 overflow-x-auto shrink-0">
              <Tabs.Trigger value="water" className={STUDIO_TAB_TRIGGER_CLS}>Water Control</Tabs.Trigger>
              <Tabs.Trigger value="underpainting" className={STUDIO_TAB_TRIGGER_CLS}>5 Underpaintings</Tabs.Trigger>
              <Tabs.Trigger value="pear" className={STUDIO_TAB_TRIGGER_CLS}>Pear Study</Tabs.Trigger>
              <Tabs.Trigger value="neocolor" className={STUDIO_TAB_TRIGGER_CLS}>Neocolor II</Tabs.Trigger>
              <Tabs.Trigger value="problems" className={STUDIO_TAB_TRIGGER_CLS}>Fixes &amp; 2-Week Plan</Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="water" className="p-5 overflow-y-auto flex-1 min-h-0 space-y-4 text-xs focus:outline-none">
              <div className="p-3 rounded-xl border border-amber-500/35 bg-amber-500/10">
                <div className="font-semibold text-amber-800 dark:text-amber-300">
                  The Golden Rule of Water Control
                </div>
                <p className="m-0 mt-1 text-paper-text dark:text-carbon-text leading-relaxed">
                  When painting into a wet area, your brush should carry a <strong>thicker, drier mix</strong> than what&apos;s already on the paper. Remember also: <strong>watercolor dries lighter than it looks wet</strong>.
                </p>
              </div>

              <div>
                <h3 className="font-serif text-sm font-bold mb-2">Kitchen Consistency (Paint Wetness)</h3>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  {PAINT_CONSISTENCY_SPECS.map((c) => (
                    <div
                      key={c.id}
                      className="p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15"
                    >
                      <div className="font-semibold">{c.label}</div>
                      <div className="text-[10px] font-mono text-paper-muted dark:text-carbon-muted">
                        ~{c.waterPct}% water
                      </div>
                      <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 mt-1 leading-snug">
                        {c.useCase}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="font-serif text-sm font-bold mb-2">Paper Wetness States</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PAPER_WETNESS_SPECS.map((w) => (
                    <div
                      key={w.id}
                      className={`p-2.5 rounded-lg border ${
                        w.id === 'damp'
                          ? 'border-rose-500/40 bg-rose-500/10'
                          : 'border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{w.label}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-paper-bg/80 dark:bg-carbon-bg/80">
                          {w.badge}
                        </span>
                      </div>
                      <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 mt-1 leading-snug">
                        {w.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </Tabs.Content>

            <Tabs.Content value="underpainting" className="p-5 overflow-y-auto flex-1 min-h-0 space-y-2.5 text-xs focus:outline-none">
              <p className="text-paper-muted dark:text-carbon-muted m-0">
                Use <strong>staining pigments</strong> (Phthalos, Quinacridones) when you want an underlayer that stays locked under glazes; let granulating pigments (Ultramarine) dry completely and glaze with a light touch.
              </p>
              {UNDERPAINTING_OPTIONS.filter((u) => u.id !== 'none').map((u) => {
                const isActive = activeUnderpainting === u.id;
                return (
                  <div
                    key={u.id}
                    className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                      isActive
                        ? 'border-blue-500/50 bg-blue-500/10'
                        : 'border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{u.label}</div>
                      <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 mt-0.5">
                        {u.description} <span className="italic">{u.crashCourseTip}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyUnderpainting(u.id);
                        onOpenChange(false);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/25 font-semibold cursor-pointer shrink-0"
                    >
                      {isActive ? 'Active' : 'Apply to Canvas'}
                    </button>
                  </div>
                );
              })}
            </Tabs.Content>

            <Tabs.Content value="pear" className="p-5 overflow-y-auto flex-1 min-h-0 space-y-3 text-xs focus:outline-none">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15">
                <div>
                  <div className="font-serif text-sm font-bold">Practice Project: A Pear in Sunlight</div>
                  <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 mt-0.5">
                    Loads the procedural sunlit pear still-life with Shadows-First underpainting, reserved shoulder highlight, warm cheek charging, and subtle skin spatter.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onLoadPearStudy();
                    onOpenChange(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg font-semibold cursor-pointer shrink-0"
                >
                  Load Pear Study
                </button>
              </div>

              <ol className="space-y-1.5 pl-4 m-0 list-decimal text-paper-text dark:text-carbon-text leading-relaxed">
                {PEAR_STEPS.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              <p className="text-[11px] italic text-paper-muted dark:text-carbon-muted m-0">
                Paint it three times on postcard-sized 300gsm cotton sheets. The third will surprise you.
              </p>
            </Tabs.Content>

            <Tabs.Content value="neocolor" className="p-5 overflow-y-auto flex-1 min-h-0 space-y-4 text-xs focus:outline-none">
              <div className="p-3 rounded-xl border border-indigo-500/35 bg-indigo-500/10">
                <div className="font-serif text-sm font-bold">Watercolor Basics with Neocolor II</div>
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 mt-0.5 leading-relaxed">
                  Neocolor II is a water-soluble wax pastel: treat it as drawing you can partly turn into paint. The color starts dry on paper and stays rewettable.
                </p>
              </div>

              <div>
                <h3 className="font-serif text-sm font-bold mb-2">Five Ways to Use Them</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {NEOCOLOR_FIVE_WAYS.map((way) => (
                    <div
                      key={way.title}
                      className="p-2.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15"
                    >
                      <div className="font-semibold">{way.title}</div>
                      <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0 mt-1 leading-snug">
                        {way.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="font-serif text-sm font-bold mb-2">What Changes from Tube Watercolor</h3>
                <ul className="space-y-1.5 pl-4 m-0 list-disc text-paper-text dark:text-carbon-text leading-relaxed">
                  {NEOCOLOR_DIFFERENCES.map((item) => (
                    <li key={item.label}>
                      <strong>{item.label}:</strong>{' '}
                      <span className="text-paper-muted dark:text-carbon-muted">{item.detail}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h3 className="font-serif text-sm font-bold mb-2">Three Starter Exercises</h3>
                <div className="space-y-1.5">
                  {NEOCOLOR_EXERCISES.map((ex, idx) => (
                    <label
                      key={ex.id}
                      className="flex items-start gap-2.5 p-2 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 hover:bg-paper-border/15 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(checkedNcExercises[ex.id])}
                        onChange={() => toggleNcExercise(ex.id)}
                        className="mt-0.5 accent-paper-accent dark:accent-carbon-accent"
                      />
                      <span>
                        <strong className="font-mono text-[11px] mr-1.5">#{idx + 1}:</strong>
                        <span className={checkedNcExercises[ex.id] ? 'line-through text-paper-muted' : ''}>
                          {ex.task}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </Tabs.Content>

            <Tabs.Content value="problems" className="p-5 overflow-y-auto flex-1 min-h-0 space-y-5 text-xs focus:outline-none">
              <div>
                <h3 className="font-serif text-sm font-bold mb-2">Common Problems &amp; Fixes</h3>
                <div className="overflow-x-auto rounded-lg border border-paper-border dark:border-carbon-border">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-paper-border/20 dark:bg-carbon-border/25">
                        <th className="p-2 font-semibold">Problem</th>
                        <th className="p-2 font-semibold">Likely Cause</th>
                        <th className="p-2 font-semibold">Fix</th>
                      </tr>
                    </thead>
                    <tbody>
                      {COMMON_PROBLEMS.map((row) => (
                        <tr key={row.problem} className="border-t border-paper-border/60 dark:border-carbon-border/60">
                          <td className="p-2 font-semibold">{row.problem}</td>
                          <td className="p-2 text-paper-muted dark:text-carbon-muted">{row.cause}</td>
                          <td className="p-2">{row.fix}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="font-serif text-sm font-bold mb-2">Two-Week Starter Plan (Postcard-Sized)</h3>
                <div className="space-y-1.5">
                  {TWO_WEEK_PLAN.map((item) => (
                    <label
                      key={item.id}
                      className="flex items-start gap-2.5 p-2 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 hover:bg-paper-border/15 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(checkedDays[item.id])}
                        onChange={() => toggleDay(item.id)}
                        className="mt-0.5 accent-paper-accent dark:accent-carbon-accent"
                      />
                      <span>
                        <strong className="font-mono text-[11px] mr-1.5">{item.days}:</strong>
                        <span className={checkedDays[item.id] ? 'line-through text-paper-muted' : ''}>
                          {item.task}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </Tabs.Content>
          </Tabs.Root>

          <div className="px-5 py-3 border-t border-paper-border dark:border-carbon-border flex items-center justify-end shrink-0">
            <Dialog.Close asChild>
              <button
                type="button"
                className="px-3 py-1 rounded-lg border border-paper-border text-xs font-semibold hover:bg-paper-border/25 cursor-pointer"
              >
                Close
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
