import { describe, expect, it } from 'vitest';
import {
  clearOutputPreview,
  clearPhotoDraft,
  createInMemoryOutputPreviewStore,
  createInMemoryPhotoDraftStore,
  isValidOutputPreviewRecord,
  isValidPhotoDraftRecord,
  loadOutputPreview,
  loadPhotoDraft,
  saveFilePhotoDraft,
  saveOutputPreview,
  savePresetPhotoDraft,
} from '../studioPhotoDraftDb';
import {
  TAB_DISCARD_HIDDEN_THRESHOLD_MS,
  clearTabHiddenTimestamp,
  computePreviewDimensions,
  detectTabDiscardRestore,
  getTabHiddenStorageKey,
  markTabHiddenTimestamp,
} from '../useStudioPreviewCache';
import { createSnapshotHistoryReducer } from '../useSnapshotHistory';
import {
  INITIAL_DOT_MATRIX_SNAPSHOT,
  validateDotMatrixDraft,
} from '../../../rgb-dot-matrix/dotMatrixRecipes';
import { validateQuantizationDraft } from '../../../quantization/state/quantizationDraft';

describe('studioPhotoDraftDb', () => {
  it('validates preset and file photo draft records', () => {
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });

    expect(
      isValidPhotoDraftRecord({
        studioKey: 'rgb-dot-matrix',
        kind: 'preset',
        presetId: 'wave',
        updatedAt: Date.now(),
      })
    ).toBe(true);

    expect(
      isValidPhotoDraftRecord({
        studioKey: 'quantization',
        kind: 'file',
        blob,
        fileName: 'harbor.png',
        updatedAt: Date.now(),
      })
    ).toBe(true);

    // Rejects invalid / empty records
    expect(isValidPhotoDraftRecord(null)).toBe(false);
    expect(
      isValidPhotoDraftRecord({
        studioKey: '',
        kind: 'preset',
        presetId: 'wave',
        updatedAt: Date.now(),
      })
    ).toBe(false);
    expect(
      isValidPhotoDraftRecord({
        studioKey: 'quantization',
        kind: 'file',
        blob: new Blob([]),
        fileName: 'empty.png',
        updatedAt: Date.now(),
      })
    ).toBe(false);
    expect(
      isValidPhotoDraftRecord({
        studioKey: 'quantization',
        kind: 'unknown',
        updatedAt: Date.now(),
      })
    ).toBe(false);
  });

  it('persists, overwrites, isolates per studio, and clears photo drafts', async () => {
    const store = createInMemoryPhotoDraftStore();
    expect(await store.load('rgb-dot-matrix')).toBeNull();

    await store.savePreset('rgb-dot-matrix', 'forest');
    const presetRec = await store.load('rgb-dot-matrix');
    expect(presetRec?.kind).toBe('preset');
    if (presetRec?.kind === 'preset') {
      expect(presetRec.presetId).toBe('forest');
    }

    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const fileBlob = new Blob([bytes], { type: 'image/jpeg' });
    await store.saveFile('rgb-dot-matrix', fileBlob, 'linocut-study.jpg');
    await store.savePreset('quantization', 'wave');

    const dotRec = await store.load('rgb-dot-matrix');
    expect(dotRec?.kind).toBe('file');
    if (dotRec?.kind === 'file') {
      expect(dotRec.fileName).toBe('linocut-study.jpg');
      expect(dotRec.blob.size).toBe(5);
    }

    const quantRec = await store.load('quantization');
    expect(quantRec?.kind).toBe('preset');
    if (quantRec?.kind === 'preset') {
      expect(quantRec.presetId).toBe('wave');
    }

    await store.clear('rgb-dot-matrix');
    expect(await store.load('rgb-dot-matrix')).toBeNull();
    expect(await store.load('quantization')).not.toBeNull();
  });

  it('degrades gracefully in SSR/Node environments without IndexedDB', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    await expect(savePresetPhotoDraft('rgb-dot-matrix', 'wave')).resolves.toBeUndefined();
    await expect(saveFilePhotoDraft('rgb-dot-matrix', blob, 'photo.png')).resolves.toBeUndefined();
    await expect(loadPhotoDraft('rgb-dot-matrix')).resolves.toBeNull();
    await expect(clearPhotoDraft('rgb-dot-matrix')).resolves.toBeUndefined();
    await expect(saveOutputPreview('rgb-dot-matrix', blob, 800, 600)).resolves.toBeUndefined();
    await expect(loadOutputPreview('rgb-dot-matrix')).resolves.toBeNull();
    await expect(clearOutputPreview('rgb-dot-matrix')).resolves.toBeUndefined();
  });

  it('validates, isolates, overwrites, and clears output preview records', async () => {
    const blob = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'image/webp' });

    expect(
      isValidOutputPreviewRecord({
        studioKey: 'pastel-chalk',
        blob,
        width: 1200,
        height: 900,
        updatedAt: Date.now(),
      })
    ).toBe(true);

    expect(isValidOutputPreviewRecord(null)).toBe(false);
    expect(
      isValidOutputPreviewRecord({
        studioKey: 'pastel-chalk',
        blob: new Blob([]),
        width: 800,
        height: 600,
        updatedAt: Date.now(),
      })
    ).toBe(false);
    expect(
      isValidOutputPreviewRecord({
        studioKey: 'pastel-chalk',
        blob,
        width: 0,
        height: 600,
        updatedAt: Date.now(),
      })
    ).toBe(false);

    const store = createInMemoryOutputPreviewStore();
    expect(await store.load('pastel-chalk')).toBeNull();

    await store.save('pastel-chalk', blob, 1600, 1200);
    await store.save('quantization', blob, 800, 600);

    const pastelRec = await store.load('pastel-chalk');
    expect(pastelRec?.width).toBe(1600);
    expect(pastelRec?.height).toBe(1200);
    expect(pastelRec?.blob.size).toBe(4);

    await store.clear('pastel-chalk');
    expect(await store.load('pastel-chalk')).toBeNull();
    expect(await store.load('quantization')).not.toBeNull();
  });
});

describe('computePreviewDimensions', () => {
  it('keeps dimensions unchanged when within maxDim and scales proportionally when larger', () => {
    expect(computePreviewDimensions(800, 600, 1200)).toEqual({ width: 800, height: 600 });
    expect(computePreviewDimensions(2400, 1600, 1200)).toEqual({ width: 1200, height: 800 });
    expect(computePreviewDimensions(1500, 3000, 1200)).toEqual({ width: 600, height: 1200 });
    expect(computePreviewDimensions(0, 500, 1200)).toEqual({ width: 0, height: 0 });
    expect(computePreviewDimensions(-10, 500, 1200)).toEqual({ width: 0, height: 0 });
  });
});

describe('detectTabDiscardRestore', () => {
  const createMemoryStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
      map,
    };
  };

  it('detects native Chromium document.wasDiscarded reloads immediately', () => {
    const storage = createMemoryStorage();
    expect(
      detectTabDiscardRestore('pastel-chalk', {
        wasDiscarded: true,
        storage,
        now: 100_000,
      })
    ).toBe(true);
  });

  it('detects background tab eviction via hidden timestamp when elapsed >= threshold and consumes the marker', () => {
    const storage = createMemoryStorage();
    const hiddenAt = 50_000;
    markTabHiddenTimestamp('quantization', storage, hiddenAt);
    expect(storage.map.has(getTabHiddenStorageKey('quantization'))).toBe(true);

    expect(
      detectTabDiscardRestore('quantization', {
        wasDiscarded: false,
        storage,
        now: hiddenAt + TAB_DISCARD_HIDDEN_THRESHOLD_MS,
      })
    ).toBe(true);

    // Marker is consumed so a subsequent manual reload runs normally
    expect(storage.map.has(getTabHiddenStorageKey('quantization'))).toBe(false);
    expect(
      detectTabDiscardRestore('quantization', {
        wasDiscarded: false,
        storage,
        now: hiddenAt + TAB_DISCARD_HIDDEN_THRESHOLD_MS + 500,
      })
    ).toBe(false);
  });

  it('does not trigger on rapid manual reloads or after a live tab returns to visible', () => {
    const storage = createMemoryStorage();
    const hiddenAt = 50_000;
    markTabHiddenTimestamp('rgb-dot-matrix', storage, hiddenAt);

    // Manual Cmd+R reload (< threshold)
    expect(
      detectTabDiscardRestore('rgb-dot-matrix', {
        wasDiscarded: false,
        storage,
        now: hiddenAt + 150,
      })
    ).toBe(false);

    // Returning to a live tab clears the marker
    markTabHiddenTimestamp('rgb-dot-matrix', storage, hiddenAt);
    clearTabHiddenTimestamp('rgb-dot-matrix', storage);
    expect(
      detectTabDiscardRestore('rgb-dot-matrix', {
        wasDiscarded: false,
        storage,
        now: hiddenAt + 60_000,
      })
    ).toBe(false);
  });

  it('degrades gracefully when storage is unavailable or throws', () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(
      detectTabDiscardRestore('engraving-hatching', {
        wasDiscarded: false,
        storage: null,
        now: 100_000,
      })
    ).toBe(false);
    expect(
      detectTabDiscardRestore('engraving-hatching', {
        wasDiscarded: false,
        storage: throwingStorage,
        now: 100_000,
      })
    ).toBe(false);
    expect(
      detectTabDiscardRestore('engraving-hatching', {
        wasDiscarded: true,
        storage: throwingStorage,
        now: 100_000,
      })
    ).toBe(true);
  });
});

describe('validateDotMatrixDraft', () => {
  it('migrates legacy v1 snapshot drafts with sensible defaults for UI state', () => {
    const restored = validateDotMatrixDraft(INITIAL_DOT_MATRIX_SNAPSHOT);
    expect(restored).not.toBeNull();
    expect(restored?.maxDimension).toBe(800);
    expect(restored?.studioMode).toBe('pro');
    expect(restored?.viewMode).toBe('composite');
    expect(restored?.compareMode).toBe('output');
  });

  it('preserves and clamps maxDimension, studioMode, viewMode, and compareMode', () => {
    const restored = validateDotMatrixDraft({
      ...INITIAL_DOT_MATRIX_SNAPSHOT,
      imageTransforms: {
        crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.7 },
        rotate90: 90,
        straightenDeg: -3.5,
        flipX: true,
        flipY: false,
        brightness: 12,
        contrast: 8,
        saturation: -10,
      },
      maxDimension: 1450,
      studioMode: 'simple',
      viewMode: 'k',
      compareMode: 'split',
    });
    expect(restored).not.toBeNull();
    expect(restored?.imageTransforms.rotate90).toBe(90);
    expect(restored?.imageTransforms.straightenDeg).toBe(-3.5);
    expect(restored?.imageTransforms.brightness).toBe(12);
    expect(restored?.maxDimension).toBe(1450);
    expect(restored?.studioMode).toBe('simple');
    expect(restored?.viewMode).toBe('k');
    expect(restored?.compareMode).toBe('split');

    // Plates view cannot be split-compared; out-of-range maxDimension clamps to [200, 4068]
    const clamped = validateDotMatrixDraft({
      ...INITIAL_DOT_MATRIX_SNAPSHOT,
      maxDimension: 99999,
      studioMode: 'invalid',
      viewMode: 'plates',
      compareMode: 'split',
    });
    expect(clamped?.maxDimension).toBe(4068);
    expect(clamped?.studioMode).toBe('pro');
    expect(clamped?.viewMode).toBe('plates');
    expect(clamped?.compareMode).toBe('output');
  });
});

describe('validateQuantizationDraft', () => {
  it('restores full snapshot, adjustments, overrides, rainbow rolls, and UI state', () => {
    const draft = validateQuantizationDraft({
      snapshot: {
        settings: {
          paletteSize: 8,
          preFilterMode: 'kuwahara',
          preFilterRadius: 5,
          shapeSmoothing: 4,
          minIslandArea: 120,
          protectDarkestInk: true,
          motherMix: 12,
          motherHex: '#334455',
          colorSpace: 'false-lab',
          samplingMethod: 'accent-wu-kmeans',
          overprintMode: 'multiply',
          inkOpacity: 85,
          paperHex: '#f8f5ee',
          maxDimension: 1400,
        },
        pinnedColors: ['#AABBCC', '#aabbcc', 'not-a-hex', '#112233'],
        isCumulativeMode: false,
        isMirrored: true,
        globalAdjustments: {
          hueShift: 25,
          saturation: 130,
          lightness: -8,
          warmth: 10,
        },
        inkOverrides: {
          'ink-1': '#FF00AA',
          'ink-2': 'bad',
        },
        rainbowRolls: [
          {
            id: 'roll-3',
            inkIds: ['ink-1', 'ink-2', 'ink-1'],
            angle: 405,
            colorSpace: 'oklab',
            boundsMode: 'region',
            stopSpacing: 'bands',
            reversed: true,
            blendSoftness: 80,
            bandWeights: { 'ink-1': 0.6, 'ink-2': 0.4, 'unknown-ink': 0.2 },
          },
          {
            id: 'roll-invalid',
            inkIds: ['only-one'],
            angle: 90,
          },
        ],
      },
      studioMode: 'pro',
      imageTransforms: {
        crop: { x: 0.05, y: 0.1, width: 0.8, height: 0.8 },
        rotate90: 180,
        straightenDeg: 4,
        flipX: false,
        flipY: true,
        brightness: 10,
        contrast: -5,
        saturation: 20,
      },
      inspectorTab: 'layers',
      canvasViewMode: 'split',
      splitCompareBase: 'raw',
      keyBlockLineWidth: 4.5,
      currentStep: 4,
      showChangedOverlay: true,
      showEditedOverlay: true,
    });

    expect(draft).not.toBeNull();
    expect(draft?.snapshot.settings.paletteSize).toBe(8);
    expect(draft?.snapshot.settings.maxDimension).toBe(1400);
    expect(draft?.snapshot.settings.colorSpace).toBe('false-lab');
    expect(draft?.snapshot.settings.samplingMethod).toBe('accent-wu-kmeans');
    expect(draft?.snapshot.pinnedColors).toEqual(['#aabbcc', '#112233']);
    expect(draft?.snapshot.isCumulativeMode).toBe(false);
    expect(draft?.snapshot.isMirrored).toBe(true);
    expect(draft?.snapshot.globalAdjustments).toEqual({
      hueShift: 25,
      saturation: 130,
      lightness: -8,
      warmth: 10,
    });
    expect(draft?.snapshot.inkOverrides).toEqual({ 'ink-1': '#ff00aa' });
    expect(draft?.snapshot.rainbowRolls).toHaveLength(1);
    expect(draft?.snapshot.rainbowRolls[0]).toEqual({
      id: 'roll-3',
      inkIds: ['ink-1', 'ink-2'],
      angle: 45,
      colorSpace: 'oklab',
      boundsMode: 'region',
      stopSpacing: 'bands',
      reversed: true,
      blendSoftness: 80,
      bandWeights: { 'ink-1': 0.6, 'ink-2': 0.4 },
    });
    expect(draft?.studioMode).toBe('pro');
    expect(draft?.imageTransforms.rotate90).toBe(180);
    expect(draft?.imageTransforms.flipY).toBe(true);
    expect(draft?.imageTransforms.saturation).toBe(20);
    expect(draft?.inspectorTab).toBe('layers');
    expect(draft?.canvasViewMode).toBe('split');
    expect(draft?.splitCompareBase).toBe('raw');
    expect(draft?.keyBlockLineWidth).toBe(4.5);
    expect(draft?.currentStep).toBe(4);
    expect(draft?.showChangedOverlay).toBe(true);
    expect(draft?.showEditedOverlay).toBe(true);
  });

  it('clamps currentStep to paletteSize and rejects invalid roots', () => {
    expect(validateQuantizationDraft(null)).toBeNull();
    expect(validateQuantizationDraft({})).toBeNull();

    const clamped = validateQuantizationDraft({
      snapshot: { settings: { paletteSize: 4 } },
      canvasViewMode: 'key-block',
      keyBlockLineWidth: 50,
      currentStep: 99,
      studioMode: 'unknown',
    });
    expect(clamped?.canvasViewMode).toBe('key-block');
    expect(clamped?.keyBlockLineWidth).toBe(12);
    expect(clamped?.currentStep).toBe(4);
    expect(clamped?.studioMode).toBe('simple');
  });
});

describe('createSnapshotHistoryReducer REPLACE', () => {
  it('replaces present state without creating undo history entries', () => {
    const reducer = createSnapshotHistoryReducer<{ count: number }>({
      isEqual: (a, b) => a.count === b.count,
    });
    const initial = {
      past: [{ count: 0 }],
      present: { count: 1 },
      future: [{ count: 2 }],
      lastCoalesceKey: 'k',
      lastTimestamp: 1000,
    };
    const next = reducer(initial, { type: 'REPLACE', present: { count: 42 } });
    expect(next.present).toEqual({ count: 42 });
    expect(next.past).toEqual([]);
    expect(next.future).toEqual([]);
  });
});
