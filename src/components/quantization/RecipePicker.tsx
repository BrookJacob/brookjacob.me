import { useState, useRef, useEffect, useId, type FC } from 'react';
import { STARTING_RECIPES, type StartingRecipe } from '../../lib/recipes';

export interface RecipePickerProps {
  onApplyRecipe: (recipe: StartingRecipe) => void;
  hasEditsOrOverrides: boolean;
}

export const RecipePicker: FC<RecipePickerProps> = ({
  onApplyRecipe,
  hasEditsOrOverrides,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 ${
          open
            ? 'bg-blue-600 text-white border-blue-600'
            : 'bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/20 dark:hover:bg-carbon-border/20'
        }`}
      >
        <span>Recipes</span>
        <span className="text-[10px] opacity-80" aria-hidden="true">
          ▾
        </span>
      </button>

      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Starting Printmaking Recipes"
          className="absolute right-0 sm:left-0 sm:right-auto mt-1.5 w-80 max-w-[90vw] rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-3 z-50 space-y-2.5 text-xs"
        >
          <div>
            <h3 className="font-semibold text-paper-text dark:text-carbon-text">
              Starting Recipes
            </h3>
            <p className="text-[11px] text-paper-muted dark:text-carbon-muted mt-0.5 leading-snug">
              Applies curated printmaking settings without changing your image.
              {hasEditsOrOverrides && (
                <span className="block mt-1 text-amber-800 dark:text-amber-300 font-medium">
                  Note: existing brush edits and recolors will be remapped to the new palette.
                </span>
              )}
            </p>
          </div>

          <div className="space-y-1.5 max-h-80 overflow-y-auto pr-0.5">
            {STARTING_RECIPES.map((recipe) => (
              <button
                key={recipe.id}
                type="button"
                onClick={() => {
                  onApplyRecipe(recipe);
                  setOpen(false);
                }}
                className="w-full text-left p-2.5 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/10 dark:bg-carbon-border/10 hover:border-blue-500 hover:bg-blue-500/5 transition-colors motion-reduce:transition-none cursor-pointer space-y-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-paper-text dark:text-carbon-text">
                    {recipe.name}
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-paper-border/30 dark:bg-carbon-border/30 text-paper-muted dark:text-carbon-muted">
                    {recipe.settings.paletteSize} inks
                  </span>
                </div>
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug">
                  <strong>When:</strong> {recipe.whenToUse}
                </p>
                <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug">
                  <strong>Result:</strong> {recipe.expectedResult}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
