import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AQUATINT_PARAMS,
  buildEtchingScheduleNotes,
  buildStopOutStageGray,
  generateAquatintMezzotint,
  renderIntaglioPreviewRgba,
  type IntaglioProcess,
  type IntaglioViewMode,
} from '../aquatintMezzotint';

function makeRadialGradientImage(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dist = Math.hypot(x - width * 0.5, y - height * 0.5);
      const v = Math.max(0, Math.min(255, Math.round((dist / (width * 0.6)) * 255)));
      const i = (y * width + x) * 4;
      rgba[i] = v;
      rgba[i + 1] = v;
      rgba[i + 2] = v;
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe('aquatintMezzotint engine', () => {
  const processes: IntaglioProcess[] = ['aquatint', 'mezzotint', 'hybrid'];
  const viewModes: IntaglioViewMode[] = [
    'composite',
    'bite-stages',
    'stopout-mask',
    'depth-map',
    'film-1bit',
  ];

  it.each(processes)('generates plate buffers and renders all views for "%s"', (process) => {
    const w = 96;
    const h = 72;
    const rgba = makeRadialGradientImage(w, h);
    const res = generateAquatintMezzotint(rgba, w, h, {
      ...DEFAULT_AQUATINT_PARAMS,
      process,
      biteSteps: 5,
      plateWidthIn: 8,
    });

    expect(res.width).toBe(w);
    expect(res.height).toBe(h);
    expect(res.inkRetention.length).toBe(w * h);
    expect(res.stageMap.length).toBe(w * h);
    expect(res.binaryFilmMask.length).toBe(w * h);
    expect(res.preflight.inkCoveragePct).toBeGreaterThan(5);
    expect(res.preflight.physicalWidthMm).toBeCloseTo(203.2, 1);

    for (const viewMode of viewModes) {
      const preview = renderIntaglioPreviewRgba(res, {
        viewMode,
        activeStage: 2,
        inkHex: '#151413',
        paperHex: '#f6f1e7',
        plateTone: 0.08,
        wipeStreakStrength: 0.4,
        wipeAngleDeg: 20,
        paperTooth: 0.3,
        showPlatemark: true,
      });
      expect(preview.length).toBe(w * h * 4);
    }

    const notes = buildEtchingScheduleNotes('study', { ...DEFAULT_AQUATINT_PARAMS, process }, res, false);
    expect(notes).toContain('AQUATINT & MEZZOTINT PRESSROOM SHEET');
  });

  it('produces monotonically nested stop-out masks and increasing cumulative bath times', () => {
    const w = 80;
    const h = 60;
    const rgba = makeRadialGradientImage(w, h);
    const res = generateAquatintMezzotint(rgba, w, h, {
      ...DEFAULT_AQUATINT_PARAMS,
      process: 'aquatint',
      biteSteps: 5,
      mordant: 'ferric-copper',
    });

    expect(res.schedule.length).toBe(6); // Stage 0..5
    for (let s = 1; s < res.schedule.length; s++) {
      expect(res.schedule[s].bathMinutes).toBeGreaterThan(0);
      expect(res.schedule[s].cumulativeMinutes).toBeGreaterThan(
        res.schedule[s - 1].cumulativeMinutes
      );
      expect(res.schedule[s].exposedPct).toBeLessThanOrEqual(res.schedule[s - 1].exposedPct);
    }

    // Every pixel exposed in Stage 3 must also have been exposed in Stage 2 and Stage 1
    const s1 = buildStopOutStageGray(res, 1, false);
    const s2 = buildStopOutStageGray(res, 2, false);
    const s3 = buildStopOutStageGray(res, 3, false);
    for (let p = 0; p < w * h; p++) {
      if (s3[p] === 0) {
        expect(s2[p]).toBe(0);
        expect(s1[p]).toBe(0);
      }
    }
  });

  it('flags foul-bite risk when rosin coverage is too sparse', () => {
    const w = 64;
    const h = 64;
    const rgba = makeRadialGradientImage(w, h);
    const res = generateAquatintMezzotint(rgba, w, h, {
      ...DEFAULT_AQUATINT_PARAMS,
      process: 'aquatint',
      rosinCoverage: 0.35,
    });

    expect(res.preflight.status).toBe('risk');
    expect(res.preflight.warnings.length).toBeGreaterThan(0);
  });

  it('is deterministic for the same seed and handles empty input safely', () => {
    const w = 48;
    const h = 48;
    const rgba = makeRadialGradientImage(w, h);
    const params = { ...DEFAULT_AQUATINT_PARAMS, process: 'mezzotint' as const, seed: 77 };

    const a = generateAquatintMezzotint(rgba, w, h, params);
    const b = generateAquatintMezzotint(rgba, w, h, params);
    expect(a.inkRetention[500]).toBe(b.inkRetention[500]);

    const empty = generateAquatintMezzotint(new Uint8ClampedArray(0), 0, 0, params);
    expect(empty.width).toBe(0);
    expect(empty.inkRetention.length).toBe(0);
  });

  it('visibly responds to cotton rag tooth, wipe streak texture, and wipe angle sliders', () => {
    const w = 72;
    const h = 54;
    const rgba = makeRadialGradientImage(w, h);
    const res = generateAquatintMezzotint(rgba, w, h, DEFAULT_AQUATINT_PARAMS);
    const meanRgbDiff = (a: Uint8ClampedArray, b: Uint8ClampedArray): number => {
      let sum = 0;
      const pixels = a.length / 4;
      for (let i = 0; i < a.length; i += 4) {
        sum += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
      }
      return sum / pixels;
    };

    const baseOpts = {
      viewMode: 'composite' as const,
      activeStage: 1,
      inkHex: '#151413',
      paperHex: '#f6f1e7',
      plateTone: 0,
      wipeStreakStrength: 0,
      wipeAngleDeg: 0,
      paperTooth: 0,
      showPlatemark: true,
    };

    const noTooth = renderIntaglioPreviewRgba(res, baseOpts);
    const maxTooth = renderIntaglioPreviewRgba(res, { ...baseOpts, paperTooth: 1.0 });
    expect(meanRgbDiff(noTooth, maxTooth)).toBeGreaterThan(4);

    // Wipe streaks remain visible even when plateTone is 0
    const maxWipe0 = renderIntaglioPreviewRgba(res, { ...baseOpts, wipeStreakStrength: 1.0, wipeAngleDeg: 0 });
    const maxWipe90 = renderIntaglioPreviewRgba(res, { ...baseOpts, wipeStreakStrength: 1.0, wipeAngleDeg: 90 });
    expect(meanRgbDiff(noTooth, maxWipe0)).toBeGreaterThan(2.5);
    expect(meanRgbDiff(maxWipe0, maxWipe90)).toBeGreaterThan(2.5);
  });
});
