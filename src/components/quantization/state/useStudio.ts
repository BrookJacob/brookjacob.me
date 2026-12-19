import { useContext } from 'react';
import { StudioContext } from './StudioProvider';
import type { StudioController } from './useStudioController';

export function useStudio(): StudioController {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used within a <StudioProvider>.');
  }
  return ctx;
}

export const useStudioRefs = () => useStudio().refs;
export const useStudioSnapshot = () => useStudio().snapshot;
export const useStudioHistoryState = () => useStudio().history;
export const useStudioPasses = () => useStudio().passes;
export const useStudioView = () => useStudio().view;
export const useStudioUI = () => useStudio().ui;
export const useStudioImage = () => useStudio().image;
export const useStudioWorker = () => useStudio().worker;
export const useStudioPaint = () => useStudio().paint;
export const useStudioAnalysisState = () => useStudio().analysis;
export const useStudioIOState = () => useStudio().io;
