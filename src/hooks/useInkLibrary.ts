/**
 * Reactive React hook wrapping the IndexedDB-backed local Ink Library API.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ImportLibraryResult,
  InkRecord,
  SavedRecipe,
} from '../lib/inkLibrary';
import { getInkLibrary } from '../lib/inkLibraryDb';

export function useInkLibrary() {
  const api = useMemo(() => getInkLibrary(), []);
  const [inks, setInks] = useState<InkRecord[]>([]);
  const [recipes, setRecipes] = useState<SavedRecipe[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [inkList, recipeList] = await Promise.all([api.list(), api.listRecipes()]);
      setInks(inkList);
      setRecipes(recipeList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load local Ink Library.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const saveInk = useCallback(
    async (ink: InkRecord): Promise<InkRecord> => {
      const saved = await api.save(ink);
      await reload();
      return saved;
    },
    [api, reload]
  );

  const deleteInk = useCallback(
    async (id: string): Promise<void> => {
      await api.delete(id);
      await reload();
    },
    [api, reload]
  );

  const saveRecipe = useCallback(
    async (recipe: SavedRecipe): Promise<SavedRecipe> => {
      const saved = await api.saveRecipe(recipe);
      await reload();
      return saved;
    },
    [api, reload]
  );

  const deleteRecipe = useCallback(
    async (id: string): Promise<void> => {
      await api.deleteRecipe(id);
      await reload();
    },
    [api, reload]
  );

  const exportLibraryJson = useCallback(async (): Promise<string> => {
    return api.exportJson();
  }, [api]);

  const importLibraryJson = useCallback(
    async (json: string, mode: 'merge' | 'replace' = 'merge'): Promise<ImportLibraryResult> => {
      const res = await api.importJson(json, mode);
      await reload();
      return res;
    },
    [api, reload]
  );

  const inksById = useMemo(() => new Map(inks.map((i) => [i.id, i])), [inks]);
  const extenderInk = useMemo(() => inks.find((i) => i.isExtender), [inks]);
  const pigmentInks = useMemo(() => inks.filter((i) => !i.isExtender), [inks]);

  return {
    inks,
    pigmentInks,
    extenderInk,
    inksById,
    recipes,
    loading,
    error,
    reload,
    saveInk,
    deleteInk,
    saveRecipe,
    deleteRecipe,
    exportLibraryJson,
    importLibraryJson,
  };
}
