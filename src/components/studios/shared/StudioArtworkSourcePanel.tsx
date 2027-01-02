/**
 * Shared Artwork Source Panel for StudioShell Inspectors
 *
 * Unifies sample preset selector, local upload button, Google Photos import,
 * Crop & Edit dialog launcher, transform reset, and optional extra action slots
 * (such as Project `.zip` import in Block Transfer Studio).
 */
import { useId, type FC, type ReactNode } from 'react';
import { GooglePhotosImportButton } from './GooglePhotosImportButton';
import { IconCrop, IconUpload } from './StudioIcons';
import { STUDIO_SELECT_CLS } from './studioClasses';

export interface StudioArtworkSourcePanelProps {
  selectedPreset: string;
  customOptionLabel?: string;
  hasInitialImage?: boolean;
  onPresetChange: (preset: string) => void;
  onUploadClick: () => void;
  onSelectFile: (file: File) => void;
  onImportError?: (message: string) => void;
  showCropButton?: boolean;
  imageTransformsSummary: string | null;
  onOpenImageEditor: () => void;
  onResetImageTransforms: () => void;
  /** Optional extra button rendered next to Crop & Edit (e.g. Project ZIP upload). */
  extraAction?: ReactNode;
  /** Optional footer slot (e.g. active bundle pass pills). */
  footer?: ReactNode;
}

export const StudioArtworkSourcePanel: FC<StudioArtworkSourcePanelProps> = ({
  selectedPreset,
  customOptionLabel,
  hasInitialImage = false,
  onPresetChange,
  onUploadClick,
  onSelectFile,
  onImportError,
  showCropButton = true,
  imageTransformsSummary,
  onOpenImageEditor,
  onResetImageTransforms,
  extraAction,
  footer,
}) => {
  const selectId = useId();
  const isCustomOrBundle = Boolean(customOptionLabel) || selectedPreset === 'custom';

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <label htmlFor={selectId} className="sr-only">
          Sample Preset
        </label>
        <select
          id={selectId}
          value={isCustomOrBundle ? '' : selectedPreset}
          onChange={(e) => {
            if (e.target.value) onPresetChange(e.target.value);
          }}
          className={STUDIO_SELECT_CLS}
        >
          {isCustomOrBundle && (
            <option value="">{customOptionLabel ?? 'Custom Uploaded Image'}</option>
          )}
          <option value="sunset">Mountain Sunset</option>
          <option value="wave">Ocean Wave</option>
          <option value="forest">Foggy Pine Forest</option>
          <option value="pear">Pear in Sunlight (Study)</option>
          {hasInitialImage && <option value="initial">Studio Artwork</option>}
        </select>
        <button
          type="button"
          onClick={onUploadClick}
          className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border hover:bg-paper-border/25 text-xs font-semibold whitespace-nowrap cursor-pointer shrink-0"
        >
          <IconUpload className="w-3.5 h-3.5" />
          Upload
        </button>
      </div>

      <GooglePhotosImportButton
        maxDim={4096}
        onSelectFile={onSelectFile}
        onError={onImportError}
      />

      {(extraAction || showCropButton) && (
        <div className="flex items-center gap-1.5">
          {extraAction}
          {showCropButton && (
            <button
              type="button"
              onClick={onOpenImageEditor}
              className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg hover:bg-paper-border/25 text-xs font-semibold cursor-pointer"
            >
              <IconCrop className="w-3.5 h-3.5" />
              <span>{imageTransformsSummary ? 'Edit Crop & Tone' : 'Crop & Edit Image'}</span>
            </button>
          )}
          {showCropButton && imageTransformsSummary && (
            <button
              type="button"
              onClick={onResetImageTransforms}
              aria-label="Reset image crop and tone edits"
              className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold text-paper-muted hover:text-paper-text hover:bg-paper-border/25 cursor-pointer shrink-0"
            >
              Reset
            </button>
          )}
        </div>
      )}

      {showCropButton && imageTransformsSummary && (
        <p className="text-[11px] font-mono text-paper-accent dark:text-carbon-accent m-0">
          Active: {imageTransformsSummary}
        </p>
      )}

      {footer}
    </div>
  );
};
