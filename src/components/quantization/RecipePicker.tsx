import type { FC } from 'react';
import { STARTING_RECIPES, type StartingRecipe } from '../../lib/recipes';
import {
  StudioRecipeDropdown,
  type StudioRecipeItem,
} from '../studios/shared/StudioRecipePicker';

export const QUANTIZATION_RECIPE_ITEMS: ReadonlyArray<StudioRecipeItem<StartingRecipe>> =
  STARTING_RECIPES.map((recipe) => ({
    id: recipe.id,
    label: recipe.name,
    description: recipe.expectedResult,
    whenToUse: recipe.whenToUse,
    expectedResult: recipe.expectedResult,
    badge: `${recipe.settings.paletteSize} inks`,
    payload: recipe,
  }));

export interface RecipePickerProps {
  onApplyRecipe: (recipe: StartingRecipe) => void;
  hasEditsOrOverrides: boolean;
}

export const RecipePicker: FC<RecipePickerProps> = ({
  onApplyRecipe,
  hasEditsOrOverrides,
}) => (
  <StudioRecipeDropdown
    recipes={QUANTIZATION_RECIPE_ITEMS}
    onSelect={(item) => onApplyRecipe(item.payload)}
    title="Starting Recipes"
    subtitle="Applies curated printmaking settings without changing your image."
    warningNote={
      hasEditsOrOverrides
        ? 'Note: existing brush edits and recolors will be remapped to the new palette.'
        : null
    }
  />
);
