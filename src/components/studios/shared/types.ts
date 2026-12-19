/**
 * Shared Studio Types
 *
 * Types shared across interactive browser studios (Quantization, RGB Dot Matrix, etc.).
 */

export interface CanvasViewportHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
}
