# Quantization Studio Enhancement Decisions

## Step 0 Baseline Findings
- The repository had already been modularized into `src/hooks/useQuantizationWorker.ts`, `src/lib/*`, and `src/components/quantization/*`.
- `imageVersion`, visible `<canvas>` output, on-demand PNG `toBlob` export, and `currentStep` clamping were already in place; we preserved these and built the 3-tier `Ink` model, `CanvasViewport`, dirty-rectangle rendering, and new editing/analysis/teaching features on top of them.
- No linter (ESLint) or test runner existed in `package.json`. Per project rules, **Vitest** was added as a `devDependency` only (`npm test`), along with a `typecheck` script (`tsc --noEmit`).
- Golden SHA-256 hashes of the raw label map, smoothed label map, and full/intermediate RGBA outputs were captured on a deterministic 120×80 sunset scene (`src/lib/__tests__/golden.test.ts`) prior to any production code edits and verified unchanged after all phases.

## Phase 0: Pipeline Split & Canvas Foundation
- **Stable Ink IDs & Display Color Projection**: Introduced `Ink` (`{ id, targetColor, overrideColor?, passIndex, lightness, isPinned? }`) in `src/lib/color.ts`. When `overrideColor` is unset and `GlobalColorAdjustments` are neutral, `getInkDisplayColor()` short-circuits to return the exact `targetColor` reference, guaranteeing bit-for-bit identical output with no edits/recolors.
- **Perceptual Remapping (`remapByNearestColor`)**: Uses CIEDE2000 distance on `targetColor` with a default threshold of `maxDeltaE = 25`. Unmatched overrides or painted pixels are dropped/reverted and surfaced via a dismissible `role="status"` toast banner.
- **Coordinate Mapping (`clientToImageCoords`)**: Computes image coordinates purely from the untransformed stage rect, base CSS canvas dimensions, `zoom`, `panX/panY`, `isMirrored`, and optional `devicePixelRatio` in `src/lib/viewport.ts`, making it unit-testable and shared across both eyedropper and paint tools.
- **Dirty-Rectangle Rendering**: Added `renderDirtyRectToCanvas` in `src/hooks/useQuantizationWorker.ts` supporting both 1× and 2× edge-smoothed previews, composing `editLayer` on top of smoothed labels so smoothing never overwrites manual edits.

## Phase 1: Recolor Without Re-Clustering
- **Global Adjustments in Lab/LCH**: Hue shift (-180..180°), saturation (0–200% chroma scale), lightness (-30..+30 L*), and warmth (-30..+30 Lab b* shift) run strictly in the fast tier. Overridden inks are intentionally skipped by global adjustments and visually marked with a blue indicator dot.
- **Pass Order Preservation**: Recoloring never auto-reorders passes so carving plans stay stable mid-session; users can explicitly re-sort by displayed L* via the **Sort passes by lightness** button.

## Phase 2: Paint-to-Reassign Brush & History
- **Sparse `editLayer` Encoding**: `Uint8Array` (0 = automatic label, `inkIndex + 1` = manual reassignment), allocated lazily on first paint.
- **Unified Undo/Redo Priority**: `EditHistory` (`src/lib/history.ts`) stores sparse pixel diffs (`Uint32Array` indices + old/new `Uint8Array` values) capped at ~20 MB. Pressing `Ctrl/Cmd+Z` undoes pixel edits while present on the edit stack, then falls through to `useStudioHistory` for studio settings snapshots.
- **Edge-Aware Stretch Mode**: Included as an optional checkbox on the Brush tool; compares source pixel Lab distance against the stroke-start pixel (tolerance ΔE ≤ 18).
- **Keyboard-Accessible Alternatives**: Added per-swatch **Replace with** controls in `InkPaletteTab` and **Merge P_B → P_A** actions in `ContrastPanel`, both recorded as undoable diffs in `EditHistory`.

## Phase 3: Adjacent-Region Contrast Check
- **Thresholds (`CONTRAST_CONFIG`)**: Single config object in `src/lib/labels.ts` (`severeDeltaE: 6`, `weakDeltaE: 12`, `lowValueDeltaL: 8`, `minBoundaryShare: 0.005`).
- **Debounced Recomputation**: Runs in a 60ms debounced effect keyed on committed `revision` and display colors (never mid-stroke).
- **Standalone Review Tab**: `ContrastPanel` is placed alongside `InsightsPanel` inside a dedicated **Review** tab so either panel can be relocated later without coupling.

## Phase 4: Teaching Layer
- **Radix Primitive `HelpTip`**: Built on the already-installed `@radix-ui/react-hover-card` (`HoverCard.Root`, `HoverCard.Trigger`, `HoverCard.Portal`, `HoverCard.Content`, `HoverCard.Arrow`) with zero new runtime dependencies. Portaling to `document.body` at `z-[100]` with Floating UI collision padding ensures tooltips always appear on the top layer above sticky canvases, side panels, and `overflow-clip` containers. Supports hover, keyboard focus, click/tap toggle, `Esc` dismiss, `aria-describedby`, `aria-expanded`, and `prefers-reduced-motion`.
- **Minimum Palette Size = 2**: Lowered `paletteSize` minimum from `3` to `2` in `studioSettings.ts` and the palette slider so the **Two-ink and paper (K=2)** starting recipe works natively.
- **Deterministic Insights**: `computeInsights()` in `src/lib/insights.ts` is pure and deterministic, surfacing isolated specks (<25px) with a live magenta speck overlay, unused/low-coverage inks (<1%), darkest-pass carving implications, mother-color behavior, weak boundaries, and a "Last change" pixel-movement note.
