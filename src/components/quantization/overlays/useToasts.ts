/**
 * useToasts
 *
 * Lightweight hook deriving structured toast items from studio state so
 * ToastHost can render them uniformly through Radix Toast without layout shift.
 */
import { useMemo } from 'react';
import { useStudio } from '../state/useStudio';

export type ToastVariant = 'error' | 'info' | 'notice';

export interface StudioToast {
  id: string;
  title: string;
  description: string;
  variant: ToastVariant;
  /** Duration in ms. Error toasts use max 32-bit timeout so they stay until dismissed. */
  duration: number;
  type: 'foreground' | 'background';
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
}

const PERSISTENT_MS = 2_147_483_647;

export const useToasts = (): StudioToast[] => {
  const { history, ui, image } = useStudio();

  return useMemo(() => {
    const items: StudioToast[] = [];

    if (image.loadError) {
      items.push({
        id: `error-${image.loadError}`,
        title: 'Error',
        description: image.loadError,
        variant: 'error',
        duration: PERSISTENT_MS,
        type: 'foreground',
        onDismiss: () => image.setLoadError(null),
      });
    }

    if (ui.appliedRecipeBanner) {
      const recipeName = ui.appliedRecipeBanner;
      items.push({
        id: `recipe-${recipeName}`,
        title: 'Recipe applied',
        description: `${recipeName}. Your image was kept; edits and recolors were remapped.`,
        variant: 'info',
        duration: 7000,
        type: 'foreground',
        actionLabel: 'Undo',
        onAction: () => {
          history.undo();
          ui.setAppliedRecipeBanner(null);
        },
        onDismiss: () => ui.setAppliedRecipeBanner(null),
      });
    }

    if (ui.remapToast) {
      items.push({
        id: `notice-${ui.remapToast}`,
        title: 'Studio update',
        description: ui.remapToast,
        variant: 'notice',
        duration: 5000,
        type: 'background',
        onDismiss: () => ui.setRemapToast(null),
      });
    }

    return items;
  }, [history, image, ui]);
};
