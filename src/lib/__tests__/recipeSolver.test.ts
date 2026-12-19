import { describe, it, expect } from 'vitest';
import { createStarterInkLibrary } from '../inkLibrary';
import {
  computeBatchQuantities,
  solveInkRecipes,
  solveProjectPassRecipes,
} from '../recipeSolver';

describe('recipeSolver', () => {
  const lib = createStarterInkLibrary();
  const byId = new Map(lib.map((i) => [i.id, i]));

  it('finds a close green recipe by mixing yellow + blue over warm rag paper', () => {
    const recipes = solveInkRecipes('#2d7a47', '#faf8f5', lib, {
      maxInks: 3,
      allowExtender: true,
      opacityPreference: 'any',
      topK: 5,
    });

    expect(recipes.length).toBeGreaterThan(0);
    expect(recipes[0].deltaE).toBeLessThan(6);
    const totalRatio = recipes[0].ingredients.reduce((acc, i) => acc + i.ratio, 0);
    expect(totalRatio).toBeCloseTo(1, 1);

    const batch = computeBatchQuantities(recipes[0].ingredients, byId, 20, 'weight');
    const sumGrams = batch.reduce((acc, b) => acc + b.grams, 0);
    expect(sumGrams).toBeCloseTo(20, 1);
    expect(batch.every((b) => b.parts >= 1)).toBe(true);
  });

  it('respects allowedInkIds and maxInks=1 constraint', () => {
    const allowed = ['starter-hansa-yellow', 'starter-cad-red-hue'];
    const recipes = solveInkRecipes('#d97822', '#faf8f5', lib, {
      allowedInkIds: allowed,
      maxInks: 1,
      allowExtender: false,
      opacityPreference: 'any',
      topK: 3,
    });

    expect(recipes.length).toBeGreaterThan(0);
    for (const r of recipes) {
      expect(r.ingredients.length).toBe(1);
      expect(allowed).toContain(r.ingredients[0].inkId);
    }
  });

  it('chains substrates sequentially in per-project mode', () => {
    const passes = [
      { pass: 1, hex: '#f2e09d' },
      { pass: 2, hex: '#c8603a' },
      { pass: 3, hex: '#28364a' },
    ];
    const plan = solveProjectPassRecipes(passes, '#faf8f5', lib, {
      maxInks: 2,
      allowExtender: true,
      opacityPreference: 'any',
      topK: 3,
    });
    expect(plan).toHaveLength(3);
    expect(plan[0].substrateHex).toBe('#faf8f5');
    expect(plan[1].substrateHex).toBe(plan[0].predictedResultHex);
    expect(plan[2].substrateHex).toBe(plan[1].predictedResultHex);
  });
});
