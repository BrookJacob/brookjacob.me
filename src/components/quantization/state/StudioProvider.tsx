import { createContext, type FC, type ReactNode } from 'react';
import {
  useStudioController,
  type StudioController,
  type UseStudioControllerParams,
} from './useStudioController';

export const StudioContext = createContext<StudioController | null>(null);

export interface StudioProviderProps extends UseStudioControllerParams {
  children: ReactNode;
}

export const StudioProvider: FC<StudioProviderProps> = ({ initialImageSrc, children }) => {
  const controller = useStudioController({ initialImageSrc });
  return <StudioContext.Provider value={controller}>{children}</StudioContext.Provider>;
};
