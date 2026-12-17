import type { FC } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { STARTING_RECIPES, type StartingRecipe } from '../../lib/recipes';

export interface RecipePickerProps {
  onApplyRecipe: (recipe: StartingRecipe) => void;
  hasEditsOrOverrides: boolean;
}

export const RecipePicker: FC<RecipePickerProps> = ({
  onApplyRecipe,
  hasEditsOrOverrides,
}) => {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-500 bg-paper-bg dark:bg-carbon-bg text-paper-text dark:text-carbon-text border-paper-border dark:border-carbon-border hover:bg-paper-border/20 dark:hover:bg-carbon-border/20 data-[state=open]:bg-blue-600 data-[state=open]:text-white data-[state=open]:border-blue-600"
        >
          <span>Recipes</span>
          <span className="text-[10px] opacity-80" aria-hidden="true">
            ▾
          </span>
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-[100] w-80 max-w-[90vw] rounded-xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-xl p-3 space-y-2.5 text-xs"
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
              <DropdownMenu.Item
                key={recipe.id}
                onSelect={() => onApplyRecipe(recipe)}
                className="w-full text-left p-2.5 rounded-lg border border-paper-border/70 dark:border-carbon-border/70 bg-paper-border/10 dark:bg-carbon-border/10 hover:border-blue-500 hover:bg-blue-500/5 focus:border-blue-500 focus:bg-blue-500/5 focus:outline-none transition-colors motion-reduce:transition-none cursor-pointer space-y-1"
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
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
};
