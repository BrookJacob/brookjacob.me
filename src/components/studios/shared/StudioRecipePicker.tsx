/**
 * Standardized Hybrid Recipe Components shared by all interactive studios:
 *   1. `StudioRecipeDropdown` — Compact `Recipes ▾` menu in `StudioHeader` (Pro mode & quick access)
 *   2. `StudioRecipePicker`   — Inline Quick Recipes card grid for Simple mode
 */
import type { FC } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { IconCheck, IconChevronDown } from './StudioIcons';

export interface StudioRecipeItem<T = unknown> {
  id: string;
  label: string;
  description: string;
  badge?: string;
  /** Optional concise guidance for when to reach for this recipe (Quantization-style). */
  whenToUse?: string;
  /** Optional concise expected visual/physical output hint. */
  expectedResult?: string;
  payload: T;
}

export interface StudioRecipeDropdownProps<T> {
  recipes: ReadonlyArray<StudioRecipeItem<T>>;
  activeRecipeId?: string | null;
  onSelect: (recipe: StudioRecipeItem<T>) => void;
  title?: string;
  subtitle?: string;
  warningNote?: string | null;
}

/**
 * Compact header dropdown trigger (`Recipes ▾`) matching Quantization Studio's
 * clean menu chrome while standardizing active-state indicators across all studios.
 */
export function StudioRecipeDropdown<T>({
  recipes,
  activeRecipeId,
  onSelect,
  title = 'Starting Recipes',
  subtitle = 'Applies curated studio settings without replacing your artwork.',
  warningNote,
}: StudioRecipeDropdownProps<T>): ReturnType<FC> {
  const activeRecipe = activeRecipeId ? recipes.find((r) => r.id === activeRecipeId) : null;

  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={activeRecipe ? `Recipes (active: ${activeRecipe.label})` : 'Open starting recipes'}
          title={activeRecipe ? `Recipe: ${activeRecipe.label}` : 'Apply a curated starting recipe'}
          className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold text-paper-text dark:text-carbon-text hover:bg-paper-border/25 dark:hover:bg-carbon-border/25 data-[state=open]:bg-paper-text data-[state=open]:text-paper-bg dark:data-[state=open]:bg-carbon-text dark:data-[state=open]:text-carbon-bg transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-paper-accent dark:focus-visible:outline-carbon-accent"
        >
          {activeRecipe && (
            <span
              aria-hidden="true"
              className="w-1.5 h-1.5 rounded-full bg-paper-accent dark:bg-carbon-accent shrink-0"
            />
          )}
          <span>Recipes</span>
          <IconChevronDown className="w-3 h-3 opacity-75 shrink-0" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          collisionPadding={12}
          className="z-[100] w-80 max-w-[92vw] rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text shadow-xl p-3 space-y-2.5 text-xs"
        >
          <div>
            <h3 className="font-semibold text-paper-text dark:text-carbon-text m-0">
              {title}
            </h3>
            <p className="text-[11px] text-paper-muted dark:text-carbon-muted mt-0.5 mb-0 leading-snug">
              {subtitle}
              {warningNote && (
                <span className="block mt-1 text-amber-800 dark:text-amber-300 font-medium">
                  {warningNote}
                </span>
              )}
            </p>
          </div>

          <div className="space-y-1.5 max-h-[60vh] overflow-y-auto overscroll-contain pr-0.5">
            {recipes.map((recipe) => {
              const isActive = recipe.id === activeRecipeId;
              return (
                <DropdownMenu.Item
                  key={recipe.id}
                  onSelect={() => onSelect(recipe)}
                  className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer focus:outline-none space-y-1 ${
                    isActive
                      ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/10 dark:bg-carbon-accent/15'
                      : 'border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/10 dark:bg-carbon-border/10 hover:border-paper-accent/70 hover:bg-paper-accent/5 focus:border-paper-accent focus:bg-paper-accent/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-paper-text dark:text-carbon-text inline-flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{recipe.label}</span>
                      {isActive && (
                        <IconCheck className="w-3.5 h-3.5 text-paper-accent dark:text-carbon-accent shrink-0" />
                      )}
                    </span>
                    {recipe.badge && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-paper-border/35 dark:bg-carbon-border/35 text-paper-muted dark:text-carbon-muted shrink-0">
                        {recipe.badge}
                      </span>
                    )}
                  </div>
                  {recipe.whenToUse ? (
                    <>
                      <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
                        <strong>When:</strong> {recipe.whenToUse}
                      </p>
                      {recipe.expectedResult && (
                        <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
                          <strong>Result:</strong> {recipe.expectedResult}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-[11px] text-paper-muted dark:text-carbon-muted leading-snug m-0">
                      {recipe.description}
                    </p>
                  )}
                </DropdownMenu.Item>
              );
            })}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export interface StudioRecipePickerProps<T> {
  recipes: ReadonlyArray<StudioRecipeItem<T>>;
  activeRecipeId?: string | null;
  onSelect: (recipe: StudioRecipeItem<T>) => void;
  label?: string;
}

/**
 * Inline Quick Recipes card picker — standardized for Simple mode across all studios.
 */
export function StudioRecipePicker<T>({
  recipes,
  activeRecipeId,
  onSelect,
  label = 'Quick Recipes',
}: StudioRecipePickerProps<T>): ReturnType<FC> {
  return (
    <div className="space-y-1.5">
      <span className="text-[11px] font-semibold text-paper-text dark:text-carbon-text block">
        {label}
      </span>
      <div className="grid grid-cols-1 gap-1.5">
        {recipes.map((recipe) => {
          const isActive = recipe.id === activeRecipeId;
          return (
            <button
              key={recipe.id}
              type="button"
              onClick={() => onSelect(recipe)}
              className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                isActive
                  ? 'border-paper-accent dark:border-carbon-accent bg-paper-accent/10 dark:bg-carbon-accent/15'
                  : 'border-paper-border/80 dark:border-carbon-border/80 bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/20 dark:hover:bg-carbon-border/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-paper-text dark:text-carbon-text inline-flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{recipe.label}</span>
                  {isActive && (
                    <IconCheck className="w-3.5 h-3.5 text-paper-accent dark:text-carbon-accent shrink-0" />
                  )}
                </span>
                {recipe.badge && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-paper-border/35 dark:bg-carbon-border/35 text-paper-muted dark:text-carbon-muted shrink-0">
                    {recipe.badge}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-paper-muted dark:text-carbon-muted block leading-snug mt-0.5">
                {recipe.description}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
