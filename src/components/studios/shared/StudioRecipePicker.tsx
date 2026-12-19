/**
 * Generic starter recipe picker shared by boilerplate studios.
 */
import type { FC } from 'react';

export interface StudioRecipeItem<T = unknown> {
  id: string;
  label: string;
  description: string;
  badge?: string;
  payload: T;
}

export interface StudioRecipePickerProps<T> {
  recipes: ReadonlyArray<StudioRecipeItem<T>>;
  activeRecipeId?: string | null;
  onSelect: (recipe: StudioRecipeItem<T>) => void;
  label?: string;
}

export function StudioRecipePicker<T>({
  recipes,
  activeRecipeId,
  onSelect,
  label = 'Starter Recipes',
}: StudioRecipePickerProps<T>): ReturnType<FC> {
  return (
    <div className="space-y-1.5">
      <span className="text-xs font-medium text-paper-text dark:text-carbon-text block">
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
                <span className="text-xs font-semibold text-paper-text dark:text-carbon-text">
                  {recipe.label}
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
