export interface ClientToImageParams {
  clientX: number;
  clientY: number;
  /** BoundingClientRect of the untransformed viewport/stage container */
  stageRect: { left: number; top: number; width: number; height: number };
  /** Displayed CSS width/height of the canvas at zoom = 1 (centered in stageRect) */
  baseWidth: number;
  baseHeight: number;
  /** Backing-store image dimensions (in image pixels) */
  imageWidth: number;
  imageHeight: number;
  /** Viewport zoom (1..8) */
  zoom: number;
  /** Viewport pan offset in CSS pixels from center */
  panX: number;
  panY: number;
  /** Whether the canvas is horizontally mirrored for block transfer */
  isMirrored: boolean;
  /** Optional devicePixelRatio scale if imageWidth/Height are DPR-scaled (default 1) */
  devicePixelRatio?: number;
}

export interface ImageCoord {
  /** Integer pixel x (clamped to [0, imageWidth - 1]) */
  x: number;
  /** Integer pixel y (clamped to [0, imageHeight - 1]) */
  y: number;
  /** Unclamped floating-point image x */
  rawX: number;
  /** Unclamped floating-point image y */
  rawY: number;
  /** True if pointer falls inside [0, imageWidth) x [0, imageHeight) */
  inBounds: boolean;
}

/**
 * Unified coordinate mapper from viewport clientX/clientY to image pixel coordinates.
 * Handles zoom, pan, horizontal mirror, CSS scaling, and devicePixelRatio.
 */
export const clientToImageCoords = ({
  clientX,
  clientY,
  stageRect,
  baseWidth,
  baseHeight,
  imageWidth,
  imageHeight,
  zoom,
  panX,
  panY,
  isMirrored,
  devicePixelRatio = 1,
}: ClientToImageParams): ImageCoord => {
  if (
    stageRect.width <= 0 ||
    stageRect.height <= 0 ||
    baseWidth <= 0 ||
    baseHeight <= 0 ||
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    zoom <= 0
  ) {
    return { x: 0, y: 0, rawX: 0, rawY: 0, inBounds: false };
  }

  const centerX = stageRect.left + stageRect.width / 2;
  const centerY = stageRect.top + stageRect.height / 2;

  // Undo pan and zoom relative to stage center, then shift into [0, baseWidth] x [0, baseHeight]
  const localX = (clientX - centerX - panX) / zoom + baseWidth / 2;
  const localY = (clientY - centerY - panY) / zoom + baseHeight / 2;

  const logicalImageW = imageWidth / devicePixelRatio;
  const logicalImageH = imageHeight / devicePixelRatio;

  const unmirroredX = (localX / baseWidth) * logicalImageW * devicePixelRatio;
  const rawY = (localY / baseHeight) * logicalImageH * devicePixelRatio;
  const rawX = isMirrored ? imageWidth - unmirroredX : unmirroredX;

  const inBounds =
    rawX >= 0 && rawX < imageWidth && rawY >= 0 && rawY < imageHeight;

  const x = Math.max(0, Math.min(imageWidth - 1, Math.floor(rawX)));
  const y = Math.max(0, Math.min(imageHeight - 1, Math.floor(rawY)));

  return { x, y, rawX, rawY, inBounds };
};

export const clampPan = (
  panX: number,
  panY: number,
  zoom: number,
  stageWidth: number,
  stageHeight: number
): { panX: number; panY: number } => {
  if (zoom <= 1) return { panX: 0, panY: 0 };
  const maxX = (stageWidth * (zoom - 1)) / 2;
  const maxY = (stageHeight * (zoom - 1)) / 2;
  return {
    panX: Math.max(-maxX, Math.min(maxX, panX)),
    panY: Math.max(-maxY, Math.min(maxY, panY)),
  };
};
