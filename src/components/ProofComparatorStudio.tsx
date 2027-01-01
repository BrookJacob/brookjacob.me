/**
 * ProofComparatorStudio Component
 *
 * Reduction linocut pass-by-pass proof comparator:
 *   - Import Quantization Studio `linocut-project-v1` ZIP bundle (or manual PNG+palette)
 *     or load the built-in 4-pass sample project immediately.
 *   - Simulate "paper + passes 1..N" via 16-band Kubelka-Munk or `overprint.ts`
 *     with ink-gain/spread and deterministic brayer density variation.
 *   - Align proof scans (auto fiducial/paper-sheet bounds or manual 4-corner pick),
 *     apply bare-paper margin lighting correction, check optional margin ink swatch.
 *   - Render CIEDE2000 ΔE heatmap fade overlay, summary/region stats, color vs coverage
 *     vs registration drift chart (mm @ DPI), and multi-scan edition variation spread.
 *   - Non-destructively re-plan remaining passes from the real measured state, and
 *     optionally feed verified pass results back into the Ink Library.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FC,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import * as Toast from '@radix-ui/react-toast';
import { useInkLibrary, type InkLibraryHandle } from '../hooks/useInkLibrary';
import { downsampleRgba, drawRgbaToCanvas, loadScanFile } from '../lib/imageLoader';
import { generateInkId } from '../lib/inkLibrary';
import { DEFAULT_PAPER_HEX, type OverprintMode } from '../lib/overprint';
import { parsePaletteText } from '../lib/paletteIO';
import { buildPdfDocument, rgbaToRgbBytes } from '../lib/pdfExport';
import { decodeProjectZipBundle } from '../lib/projectExport';
import {
  generateSyntheticProofScan,
  refineInkKSFromProof,
  type ComparatorPassConfig,
  type DiscrepancySummary,
  type PassDriftRecord,
  type PressureRollupDiagnostic,
  type ReplanPassSuggestion,
  type SimulationEngine,
} from '../lib/proofComparator';
import { consumeStudioHandoff } from '../lib/studioHandoff';
import {
  applyLightingCorrectionToRgba,
  computeHomography,
  detectCardFiducials,
  detectPaperSheetBounds,
  estimateSharpnessLaplacian,
  fitLightingCorrectionModel,
  warpRgbaHomography,
  type Point2D,
} from '../lib/scanAlignment';
import { rgbToHex } from '../lib/colorMath';
import type { ProofWorkerRequest, ProofWorkerResponse } from '../workers/proofComparator.worker';
import {
  BoundedNumberInput,
  GooglePhotosExportButton,
  GooglePhotosImportButton,
  IconExport,
  IconUpload,
  IconWarn,
  SliderField,
  StudioConfirmDialog,
  StudioToastHost,
  type StudioNotice,
} from './studios/shared';

interface LoadedProject {
  name: string;
  width: number;
  height: number;
  paperHex: string;
  overprintMode: OverprintMode;
  inkOpacity: number;
  labels: Uint8Array;
  referenceRgba?: Uint8ClampedArray;
  passes: ComparatorPassConfig[];
}

interface RawProofScan {
  id: string;
  fileName: string;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  /** Pre-white-correction aligned scan buffer matching project dimensions. */
  baseAlignedRgba: Uint8ClampedArray;
}

/** Apply live bare-paper margin white-point correction to an aligned scan buffer. */
function applyMarginWhiteCorrection(
  baseAligned: Uint8ClampedArray,
  width: number,
  height: number,
  paperHex: string,
  strength: number
): Uint8ClampedArray {
  if (strength <= 0.01 || width < 4 || height < 4) return baseAligned;
  const samplePt = (x: number, y: number): [number, number, number] => {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y));
    const i = (cy * width + cx) * 4;
    return [baseAligned[i], baseAligned[i + 1], baseAligned[i + 2]];
  };
  const candidates: Array<{ u: number; v: number; rgb: [number, number, number]; luma: number }> = [
    { u: 0.02, v: 0.02, rgb: samplePt(2, 2), luma: 0 },
    { u: 0.98, v: 0.02, rgb: samplePt(width - 3, 2), luma: 0 },
    { u: 0.02, v: 0.98, rgb: samplePt(2, height - 3), luma: 0 },
    { u: 0.98, v: 0.98, rgb: samplePt(width - 3, height - 3), luma: 0 },
    { u: 0.5, v: 0.02, rgb: samplePt(width >> 1, 2), luma: 0 },
    { u: 0.5, v: 0.98, rgb: samplePt(width >> 1, height - 3), luma: 0 },
  ];
  for (const c of candidates) {
    c.luma = 0.2126 * c.rgb[0] + 0.7152 * c.rgb[1] + 0.0722 * c.rgb[2];
  }
  let paperRefs = candidates.filter((c) => c.luma > 165);
  if (paperRefs.length === 0) {
    // Fall back to brightest border sample(s) when artwork extends to margins
    const sorted = [...candidates].sort((a, b) => b.luma - a.luma);
    paperRefs = sorted.slice(0, 2);
  }
  const model = fitLightingCorrectionModel(
    paperRefs.map((r) => ({ u: r.u, v: r.v, rgb: r.rgb })),
    paperHex
  );
  return applyLightingCorrectionToRgba(baseAligned, width, height, model, strength, 0);
}

/** Built-in deterministic 4-pass landscape sample so users can test Tool 2 with zero uploads. */
function buildSampleProject(): LoadedProject {
  const width = 240;
  const height = 160;
  const labels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const hill = 96 + Math.sin(x * 0.04) * 14 + Math.cos(x * 0.017) * 8;
      const ridge = 122 + Math.sin(x * 0.03 + 1.4) * 10;
      const sunDist = Math.hypot(x - 168, y - 54);
      if (sunDist < 22) labels[y * width + x] = 0; // warm yellow sun (pass 1)
      else if (y < hill - 24) labels[y * width + x] = 1; // sky band (pass 2)
      else if (y < ridge) labels[y * width + x] = 2; // mid-ground ridge (pass 3)
      else labels[y * width + x] = 3; // dark foreground key block (pass 4)
    }
  }
  return {
    name: 'Sample Harbor Horizon (4-Pass)',
    width,
    height,
    paperHex: DEFAULT_PAPER_HEX,
    overprintMode: 'multiply',
    inkOpacity: 88,
    labels,
    passes: [
      { pass: 1, label: 'Hansa Yellow', nominalHex: '#f0c419' },
      { pass: 2, label: 'Warm Coral', nominalHex: '#c85a32' },
      { pass: 3, label: 'Deep Teal', nominalHex: '#1f6478' },
      { pass: 4, label: 'Carbon Key', nominalHex: '#202224' },
    ],
  };
}

export interface ProofComparatorStudioProps {
  /** When embedded inside Ink & Proof Lab, skips the outer card frame and uses parent toasts. */
  embedded?: boolean;
  /** Optional shared Ink Library handle from parent studio (avoids opening a duplicate IDB connection). */
  library?: InkLibraryHandle;
  incomingProjectZip?: { bytes: Uint8Array; name: string } | null;
  onProjectZipLoaded?: (zip: { bytes: Uint8Array; name: string }) => void;
  onLibraryMutated?: () => void;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
}

export const ProofComparatorStudio: FC<ProofComparatorStudioProps> = ({
  embedded = false,
  library: externalLibrary,
  incomingProjectZip,
  onProjectZipLoaded,
  onLibraryMutated,
  onNotify,
}) => {
  const localLib = useInkLibrary(!externalLibrary);
  const lib = externalLibrary ?? localLib;
  const [project, setProject] = useState<LoadedProject | null>(null);
  const [passBindings, setPassBindings] = useState<Record<number, string>>({}); // pass -> inkId or recipe:<id>
  const [activePass, setActivePass] = useState<number>(2);
  const [engine, setEngine] = useState<SimulationEngine>('spectral-km');
  const [inkGainPx, setInkGainPx] = useState<number>(0);
  const [densityVariation, setDensityVariation] = useState<number>(0.04);
  const [scanDpi, setScanDpi] = useState<number>(150);
  const [heatmapScale, setHeatmapScale] = useState<number>(15);
  const [whiteCorrStrength, setWhiteCorrStrength] = useState<number>(0.8);

  // Fade slider state
  const [scanMix, setScanMix] = useState<number>(50); // 0 = simulation, 100 = scan
  const [heatmapOpacity, setHeatmapOpacity] = useState<number>(0); // 0..100
  const [showSpread, setShowSpread] = useState<boolean>(false);
  const [showPressureMap, setShowPressureMap] = useState<boolean>(false);
  const [refineKSOnFeedback, setRefineKSOnFeedback] = useState<boolean>(true);

  // Scans & manual corner override
  const [scans, setScans] = useState<RawProofScan[]>([]);
  const [selectedScanIdx, setSelectedScanIdx] = useState<number>(0);
  const [manualCornersMode, setManualCornersMode] = useState<boolean>(false);
  const [manualCorners, setManualCorners] = useState<Point2D[]>([]);
  const [marginSampleMode, setMarginSampleMode] = useState<boolean>(false);
  const [marginSwatchRgb, setMarginSwatchRgb] = useState<[number, number, number] | null>(null);

  // Synthetic defect controls
  const [synShiftPx, setSynShiftPx] = useState<number>(3);
  const [synWarmShift, setSynWarmShift] = useState<number>(18);
  const [synDropoutPct, setSynDropoutPct] = useState<number>(6);

  // Worker outputs
  const [simRgba, setSimRgba] = useState<Uint8ClampedArray | null>(null);
  const [passResultRgb, setPassResultRgb] = useState<Array<[number, number, number]>>([]);
  const [heatmapRgba, setHeatmapRgba] = useState<Uint8ClampedArray | null>(null);
  const [pressureDiagnostic, setPressureDiagnostic] = useState<PressureRollupDiagnostic | null>(null);
  const [spreadRgba, setSpreadRgba] = useState<Uint8ClampedArray | null>(null);
  const [spreadStats, setSpreadStats] = useState<{ mean: number; p95: number } | null>(null);
  const [summary, setSummary] = useState<DiscrepancySummary | null>(null);
  const [driftHistory, setDriftHistory] = useState<PassDriftRecord[]>([]);
  const [replanResult, setReplanResult] = useState<{
    suggestions: ReplanPassSuggestion[];
    origMean: number;
    suggMean: number;
  } | null>(null);
  const [feedbackConfirmOpen, setFeedbackConfirmOpen] = useState<boolean>(false);

  const [isWorking, setIsWorking] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notices, setNotices] = useState<StudioNotice[]>([]);
  const nextNoticeIdRef = useRef(1);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(1);
  const latestMainReqIdRef = useRef(0);
  const latestHeatmapReqIdRef = useRef(0);
  const latestSpreadReqIdRef = useRef(0);
  const activePassRef = useRef(activePass);
  activePassRef.current = activePass;
  const heatmapScaleRef = useRef(heatmapScale);
  heatmapScaleRef.current = heatmapScale;
  const showPressureMapRef = useRef(showPressureMap);
  showPressureMapRef.current = showPressureMap;
  const hasCachedCompareRef = useRef(false);
  const simCanvasRef = useRef<HTMLCanvasElement>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement>(null);
  const heatCanvasRef = useRef<HTMLCanvasElement>(null);
  const rawCornerCanvasRef = useRef<HTMLCanvasElement>(null);
  const projectFileRef = useRef<HTMLInputElement>(null);
  const scanFileRef = useRef<HTMLInputElement>(null);

  const notify = useCallback(
    (message: string, variant: 'info' | 'error' = 'info') => {
      if (onNotify) {
        onNotify(message, variant);
        return;
      }
      const id = nextNoticeIdRef.current++;
      setNotices((prev) => [...prev.slice(-3), { id, message, variant }]);
    },
    [onNotify]
  );

  const dismissNotice = useCallback((id: number) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  // Initialize Proof Comparator Web Worker
  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    const worker = new Worker(new URL('../workers/proofComparator.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<ProofWorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'simulated') {
        if (msg.requestId !== latestMainReqIdRef.current) return;
        setIsWorking(false);
        hasCachedCompareRef.current = false;
        setSimRgba(msg.simRgba);
        setPassResultRgb(msg.passResultRgb);
        setPressureDiagnostic(null);
        return;
      }
      if (msg.type === 'compared') {
        if (msg.requestId !== latestMainReqIdRef.current) return;
        setIsWorking(false);
        hasCachedCompareRef.current = true;
        const currentPass = activePassRef.current;
        setSimRgba(msg.simRgba);
        setHeatmapRgba(msg.heatmapRgba);
        setSummary(msg.summary);
        if (msg.pressureDiagnostic) {
          setPressureDiagnostic(msg.pressureDiagnostic);
        } else if (!showPressureMapRef.current) {
          setPressureDiagnostic(null);
        }
        setDriftHistory((prev) => {
          const rest = prev.filter((d) => d.pass !== currentPass);
          return [
            ...rest,
            {
              pass: currentPass,
              dxMm: msg.summary.registration.dxMm,
              dyMm: msg.summary.registration.dyMm,
              rotDeg: msg.summary.registration.rotDeg,
              meanDeltaE: msg.summary.meanDeltaE,
              p95DeltaE: msg.summary.p95DeltaE,
            },
          ].sort((a, b) => a.pass - b.pass);
        });
        return;
      }
      if (msg.type === 'heatmapRecolored') {
        if (msg.requestId !== latestHeatmapReqIdRef.current) return;
        setHeatmapRgba(msg.heatmapRgba);
        if (msg.pressureDiagnostic) {
          setPressureDiagnostic(msg.pressureDiagnostic);
        }
        return;
      }
      if (msg.type === 'spreadComputed') {
        if (msg.requestId !== latestSpreadReqIdRef.current) return;
        setSpreadRgba(msg.spreadRgba);
        setSpreadStats({ mean: msg.meanSpreadDeltaE, p95: msg.p95SpreadDeltaE });
        return;
      }
      if (msg.type === 'replanned') {
        setIsWorking(false);
        setReplanResult({
          suggestions: msg.suggestions,
          origMean: msg.originalFinalMeanDeltaE,
          suggMean: msg.suggestedFinalMeanDeltaE,
        });
        notify(`Generated adjusted recipe suggestions for ${msg.suggestions.length} remaining pass(es).`);
        return;
      }
      if (msg.type === 'error') {
        setIsWorking(false);
        setErrorMsg(msg.message);
      }
    };
    worker.onerror = () => {
      setIsWorking(false);
      setErrorMsg('Proof comparator worker encountered an error.');
    };
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, [notify]);

  // Resolve active passes with any Ink Library / Saved Recipe bindings
  const boundPasses = useMemo<ComparatorPassConfig[]>(() => {
    if (!project) return [];
    return project.passes.map((p) => {
      const bind = passBindings[p.pass];
      if (!bind) return p;
      if (bind.startsWith('recipe:')) {
        const rec = lib.recipes.find((r) => r.id === bind.slice(7));
        if (rec) return { ...p, recipe: rec.ingredients };
      }
      const ink = lib.inksById.get(bind);
      if (ink) return { ...p, inkRecord: ink };
      return p;
    });
  }, [project, passBindings, lib.inksById, lib.recipes]);

  // Live margin white-point correction applied to all aligned scans whenever whiteCorrStrength changes
  const correctedScans = useMemo(() => {
    if (!project) return [];
    return scans.map((s) => ({
      ...s,
      alignedRgba: applyMarginWhiteCorrection(
        s.baseAlignedRgba,
        project.width,
        project.height,
        project.paperHex,
        whiteCorrStrength
      ),
    }));
  }, [scans, project, whiteCorrStrength]);

  const activeScan = correctedScans[selectedScanIdx] ?? null;

  // Dispatch simulate or compare whenever inputs change (heatmapScale & showPressureMap use fast cached worker recolor!)
  useEffect(() => {
    const worker = workerRef.current;
    if (!worker || !project) return;

    const simOptions = {
      width: project.width,
      height: project.height,
      labels: project.labels,
      paperHex: project.paperHex,
      passes: boundPasses,
      upToPass: activePass,
      engine,
      overprintMode: project.overprintMode,
      inkOpacity: project.inkOpacity,
      inkGainPx,
      densityVariation,
      libraryInks: lib.inks,
    };

    const reqId = reqIdRef.current++;
    latestMainReqIdRef.current = reqId;
    setIsWorking(true);

    if (activeScan) {
      const scanCopy = new Uint8ClampedArray(activeScan.alignedRgba);
      const expectedHex =
        passResultRgb[activePass - 1]
          ? rgbToHex(...passResultRgb[activePass - 1])
          : boundPasses[activePass - 1]?.nominalHex ?? '#444444';
      const req: ProofWorkerRequest = {
        type: 'compare',
        requestId: reqId,
        simOptions,
        scanRgba: scanCopy,
        scanDpi,
        heatmapScale: heatmapScaleRef.current,
        includePressureMap: showPressureMapRef.current,
        marginSwatch: marginSwatchRgb
          ? { expectedHex, measuredRgb: marginSwatchRgb }
          : undefined,
      };
      worker.postMessage(req, [scanCopy.buffer]);
    } else {
      worker.postMessage({
        type: 'simulate',
        requestId: reqId,
        simOptions,
      } satisfies ProofWorkerRequest);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, boundPasses, activePass, engine, inkGainPx, densityVariation, activeScan, scanDpi, marginSwatchRgb, lib.inks]);

  // Fast worker-side heatmap & pressure-map recolor when only heatmapScale or showPressureMap changes
  useEffect(() => {
    const worker = workerRef.current;
    if (!worker || !hasCachedCompareRef.current || !activeScan) return;
    const reqId = reqIdRef.current++;
    latestHeatmapReqIdRef.current = reqId;
    worker.postMessage({
      type: 'recolorHeatmap',
      requestId: reqId,
      heatmapScale,
      includePressureMap: showPressureMap,
    } satisfies ProofWorkerRequest);
  }, [heatmapScale, showPressureMap, activeScan]);

  // Multi-scan edition spread calculation
  useEffect(() => {
    const worker = workerRef.current;
    if (!worker || !project || correctedScans.length < 2) {
      setSpreadRgba(null);
      setSpreadStats(null);
      return;
    }
    const copies = correctedScans.map((s) => new Uint8ClampedArray(s.alignedRgba));
    const reqId = reqIdRef.current++;
    latestSpreadReqIdRef.current = reqId;
    const req: ProofWorkerRequest = {
      type: 'spread',
      requestId: reqId,
      alignedScans: copies,
      width: project.width,
      height: project.height,
      heatmapScale,
    };
    worker.postMessage(req, copies.map((c) => c.buffer));
  }, [correctedScans, project, heatmapScale]);

  // Paint stage canvases
  useEffect(() => {
    if (!project || manualCornersMode) return;
    if (simRgba) drawRgbaToCanvas(simCanvasRef.current, simRgba, project.width, project.height);
    if (activeScan) drawRgbaToCanvas(scanCanvasRef.current, activeScan.alignedRgba, project.width, project.height);
    const heat =
      showPressureMap && pressureDiagnostic
        ? pressureDiagnostic.pressureMapRgba
        : showSpread && spreadRgba
        ? spreadRgba
        : heatmapRgba;
    if (heat) drawRgbaToCanvas(heatCanvasRef.current, heat, project.width, project.height);
  }, [
    project,
    manualCornersMode,
    simRgba,
    activeScan,
    heatmapRgba,
    heatmapOpacity,
    spreadRgba,
    showSpread,
    showPressureMap,
    pressureDiagnostic,
  ]);

  // Paint manual corner picker canvas when active
  useEffect(() => {
    if (!manualCornersMode || !activeScan || !rawCornerCanvasRef.current) return;
    drawRgbaToCanvas(rawCornerCanvasRef.current, activeScan.rgba, activeScan.width, activeScan.height);
    const ctx = rawCornerCanvasRef.current.getContext('2d');
    if (!ctx) return;
    const labels = ['TL', 'TR', 'BR', 'BL'];
    manualCorners.forEach((p, idx) => {
      ctx.fillStyle = '#c85a32';
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(5, activeScan.width / 80), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${Math.max(10, Math.round(activeScan.width / 55))}px monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[idx] ?? '', p.x, p.y);
    });
  }, [manualCornersMode, activeScan, manualCorners]);

  const loadSample = () => {
    const sample = buildSampleProject();
    setProject(sample);
    setPassBindings({
      1: 'starter-hansa-yellow',
      2: 'starter-cad-red-hue',
      3: 'starter-phthalo-blue',
      4: 'starter-carbon-black',
    });
    setActivePass(2);
    setScans([]);
    setSelectedScanIdx(0);
    setSummary(null);
    setDriftHistory([]);
    setReplanResult(null);
    setErrorMsg(null);
    notify('Loaded 4-pass sample project. Click "Generate Synthetic Proof" to compare pass 2 immediately.');
  };

  const loadProjectZipBytes = useCallback(
    async (bytes: Uint8Array) => {
      const { manifest, width: w, height: h, labels, referenceRgba } = await decodeProjectZipBundle(
        bytes,
        { maxDimension: 480, requireLabels: true }
      );
      setProject({
        name: manifest.name,
        width: w,
        height: h,
        paperHex: manifest.paperHex || DEFAULT_PAPER_HEX,
        overprintMode: manifest.overprintMode,
        inkOpacity: manifest.inkOpacity,
        labels: labels!,
        referenceRgba,
        passes: manifest.passes.map((p) => ({
          pass: p.pass,
          label: `Pass ${p.pass}`,
          nominalHex: p.targetHex,
          inkHex: p.inkHex,
        })),
      });
      setPassBindings({});
      setActivePass(Math.min(2, manifest.passes.length));
      setScans([]);
      setSummary(null);
      setDriftHistory([]);
      setReplanResult(null);
      notify(`Loaded "${manifest.name}" (${manifest.passes.length} passes, ${w}×${h}px working buffer).`);
    },
    [notify]
  );

  // Load shared project ZIP passed from Ink & Proof Lab parent
  useEffect(() => {
    if (!incomingProjectZip) return;
    void loadProjectZipBytes(incomingProjectZip.bytes).catch((err) => {
      notify(err instanceof Error ? err.message : 'Failed to load shared project ZIP.', 'error');
    });
  }, [incomingProjectZip, loadProjectZipBytes, notify]);

  // Auto-load incoming cross-studio handoff when opened standalone with ?handoff=1
  useEffect(() => {
    if (embedded || typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('handoff') !== '1') return;
    let cancelled = false;
    void (async () => {
      const payload = await consumeStudioHandoff('proof-comparator');
      if (!payload || cancelled) return;
      if (payload.kind === 'linocut-project-zip') {
        try {
          await loadProjectZipBytes(payload.bytes);
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Failed to load handed-off project.', 'error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [embedded, loadProjectZipBytes, notify]);

  const handleProjectUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      if (file.name.toLowerCase().endsWith('.zip')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await loadProjectZipBytes(bytes);
        onProjectZipLoaded?.({ bytes, name: file.name });
      } else {
        const text = await file.text();
        const hexes = parsePaletteText(text);
        if (hexes.length === 0) throw new Error('Upload a Quantization Studio .zip bundle or valid palette .json/.gpl file.');
        const base = buildSampleProject();
        setProject({
          ...base,
          name: `${file.name} (palette preview)`,
          passes: hexes.slice(0, 8).map((hex, i) => ({ pass: i + 1, label: hex.toUpperCase(), nominalHex: hex })),
        });
        notify(`Loaded ${hexes.length} pass colors from palette file (using sample geometry until a .zip bundle is loaded).`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load project file.');
    }
  };

  const alignScanToProject = (
    rawRgba: Uint8ClampedArray,
    rawW: number,
    rawH: number,
    proj: LoadedProject,
    overrideCorners?: Point2D[]
  ): Uint8ClampedArray => {
    let corners: Point2D[] | null = overrideCorners && overrideCorners.length === 4 ? overrideCorners : null;
    if (!corners) {
      const fid = detectCardFiducials(rawRgba, rawW, rawH);
      if (fid.found && fid.corners) corners = fid.corners;
      else corners = detectPaperSheetBounds(rawRgba, rawW, rawH);
    }

    let aligned: Uint8ClampedArray;
    if (corners && corners.length === 4) {
      const dst: Point2D[] = [
        { x: 0, y: 0 },
        { x: proj.width - 1, y: 0 },
        { x: proj.width - 1, y: proj.height - 1 },
        { x: 0, y: proj.height - 1 },
      ];
      const H = computeHomography(dst, corners);
      aligned = H
        ? warpRgbaHomography(rawRgba, rawW, rawH, proj.width, proj.height, H)
        : downsampleRgba(rawRgba, rawW, rawH, Math.max(proj.width, proj.height)).rgba;
    } else {
      // Scale-fit fallback
      const canvas = document.createElement('canvas');
      canvas.width = proj.width;
      canvas.height = proj.height;
      const srcCanvas = document.createElement('canvas');
      drawRgbaToCanvas(srcCanvas, rawRgba, rawW, rawH);
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.drawImage(srcCanvas, 0, 0, proj.width, proj.height);
      aligned = new Uint8ClampedArray(ctx?.getImageData(0, 0, proj.width, proj.height).data ?? new Uint8ClampedArray(proj.width * proj.height * 4));
    }

    return aligned;
  };

  const ingestProofScanFile = async (file: File) => {
    if (!project) return;
    setErrorMsg(null);
    try {
      const decoded = await loadScanFile(file, 1400);
      const sharp = estimateSharpnessLaplacian(decoded.previewRgba, decoded.previewWidth, decoded.previewHeight);
      if (sharp.isBlurry) notify(`Warning: ${sharp.note}`, 'error');
      if (decoded.iccInfo.hasEmbeddedProfile && !decoded.iccInfo.isLikelySrgb) {
        notify(decoded.iccInfo.note ?? 'Non-sRGB ICC profile detected.', 'info');
      }
      const baseAlignedRgba = alignScanToProject(decoded.previewRgba, decoded.previewWidth, decoded.previewHeight, project);
      const entry: RawProofScan = {
        id: generateInkId('scan'),
        fileName: decoded.fileName,
        rgba: decoded.previewRgba,
        width: decoded.previewWidth,
        height: decoded.previewHeight,
        baseAlignedRgba,
      };
      decoded.dispose();
      setScans((prev) => {
        const next = [...prev, entry];
        setSelectedScanIdx(next.length - 1);
        return next;
      });
      setHeatmapOpacity(55);
      notify(`Aligned proof scan "${entry.fileName}". Drag fade sliders to inspect ΔE heatmap.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to decode proof scan.');
    }
  };

  const handleScanUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await ingestProofScanFile(file);
  };

  const handleGenerateSyntheticProof = () => {
    if (!project || !simRgba) return;
    const pRgb = [
      parseInt(project.paperHex.slice(1, 3), 16) || 250,
      parseInt(project.paperHex.slice(3, 5), 16) || 248,
      parseInt(project.paperHex.slice(5, 7), 16) || 245,
    ] as [number, number, number];
    const syn = generateSyntheticProofScan(simRgba, project.width, project.height, {
      shiftXpx: synShiftPx,
      shiftYpx: Math.round(synShiftPx * 0.4),
      colorShiftRgb: [synWarmShift, -Math.round(synWarmShift * 0.45), -Math.round(synWarmShift * 0.65)],
      dropoutRate: synDropoutPct / 100,
      paperRgb: pRgb,
    });
    const entry: RawProofScan = {
      id: generateInkId('syn'),
      fileName: `synthetic-pass-${activePass}-${scans.length + 1}.png`,
      rgba: syn,
      width: project.width,
      height: project.height,
      baseAlignedRgba: syn,
    };
    setScans((prev) => [...prev, entry]);
    setSelectedScanIdx(scans.length);
    setHeatmapOpacity(60);
    setScanMix(50);
    notify(`Added synthetic proof #${scans.length + 1} for Pass ${activePass} (shift ${synShiftPx}px, color shift, ${synDropoutPct}% dropout).`);
  };

  const handleManualCornerClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!manualCornersMode || !activeScan || !project) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * activeScan.width;
    const y = ((e.clientY - rect.top) / rect.height) * activeScan.height;
    const next = [...manualCorners, { x, y }].slice(0, 4);
    setManualCorners(next);
    if (next.length === 4) {
      const aligned = alignScanToProject(activeScan.rgba, activeScan.width, activeScan.height, project, next);
      setScans((prev) => prev.map((s, idx) => (idx === selectedScanIdx ? { ...s, baseAlignedRgba: aligned } : s)));
      setManualCornersMode(false);
      setManualCorners([]);
      notify('Applied manual 4-corner perspective alignment.');
    }
  };

  const handleStageClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!marginSampleMode || !activeScan || !project) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(project.width - 1, Math.floor(((e.clientX - rect.left) / rect.width) * project.width)));
    const y = Math.max(0, Math.min(project.height - 1, Math.floor(((e.clientY - rect.top) / rect.height) * project.height)));
    const i = (y * project.width + x) * 4;
    setMarginSwatchRgb([activeScan.alignedRgba[i], activeScan.alignedRgba[i + 1], activeScan.alignedRgba[i + 2]]);
    setMarginSampleMode(false);
    notify('Sampled margin ink swatch reference.');
  };

  const handleReplan = () => {
    if (!workerRef.current || !project || !summary) return;
    const region =
      summary.regions.find((r) => r.passIndex === activePass - 1) ?? summary.regions[summary.regions.length - 1];
    const measuredSub = region?.measuredMeanHex ?? project.paperHex;
    setIsWorking(true);
    workerRef.current.postMessage({
      type: 'replan',
      requestId: reqIdRef.current++,
      passes: boundPasses,
      completedPass: activePass,
      measuredPassRegionHex: measuredSub,
      libraryInks: lib.inks,
      maxInks: 3,
      allowExtender: true,
    } satisfies ProofWorkerRequest);
  };

  const handleConfirmFeedbackToLibrary = async () => {
    if (!summary || !project) return;
    const bindId = passBindings[activePass];
    const ink = bindId ? lib.inksById.get(bindId) : undefined;
    if (!ink) {
      notify('Bind this pass to an Ink Library record first to record calibration feedback.', 'error');
      setFeedbackConfirmOpen(false);
      return;
    }
    const region = summary.regions.find((r) => r.passIndex === activePass - 1);
    const measuredHex =
      summary.marginSwatchCheck?.measuredHex ?? region?.measuredMeanHex ?? ink.nominalHex;
    const ksPatch = refineKSOnFeedback
      ? refineInkKSFromProof({ ink, measuredHex, blendFactor: 0.45 })
      : null;

    await lib.saveInk({
      ...ink,
      ...(ksPatch
        ? {
            kSpectrum: ksPatch.kSpectrum,
            sSpectrum: ksPatch.sSpectrum,
            opacityEstimate: ksPatch.opacityEstimate,
          }
        : {}),
      calibrationHistory: [
        ...ink.calibrationHistory,
        {
          id: generateInkId('fb'),
          date: new Date().toISOString(),
          source: 'proof-feedback',
          patchCount: region?.pixelCount ?? 1,
          meanDeltaE: region?.meanDeltaE ?? summary.meanDeltaE,
          maxDeltaE: region?.p95DeltaE ?? summary.p95DeltaE,
          fitModel: ksPatch ? 'proof-ks-refinement' : 'proof-observation',
          notes: `Pass ${activePass} of "${project.name}": measured ${measuredHex}${
            ksPatch ? ' (K/S refined)' : ''
          }`,
        },
      ],
    });
    setFeedbackConfirmOpen(false);
    onLibraryMutated?.();
    notify(
      ksPatch
        ? `Refined 16-band K/S spectra & logged Pass ${activePass} feedback for "${ink.name}".`
        : `Logged Pass ${activePass} proof feedback to "${ink.name}" calibration history.`
    );
  };

  const buildReportCanvas = (): HTMLCanvasElement | null => {
    if (!project || !simRgba) return null;
    const cols = heatmapRgba && activeScan ? 3 : 2;
    const panelW = 360;
    const panelH = Math.round((project.height / project.width) * panelW);
    const pad = 20;
    const headerH = 90;
    const c = document.createElement('canvas');
    c.width = pad * (cols + 1) + panelW * cols;
    c.height = headerH + panelH + 60;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#faf8f5';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#1c1b1a';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.fillText(`Proof Report: ${project.name} — Pass ${activePass}`, pad, 34);
    ctx.font = '13px monospace';
    ctx.fillText(
      summary
        ? `Mean ΔE ${summary.meanDeltaE.toFixed(2)} | P95 ΔE ${summary.p95DeltaE.toFixed(2)} | Drift (${summary.registration.dxMm}, ${summary.registration.dyMm}) mm ${summary.registration.rotDeg}° | Missing ${summary.missingInkPct}%`
        : 'Simulation only (no scan uploaded)',
      pad,
      62
    );

    const drawBuf = (buf: Uint8ClampedArray, colIdx: number, label: string) => {
      const tmp = document.createElement('canvas');
      drawRgbaToCanvas(tmp, buf, project.width, project.height);
      const x = pad + colIdx * (panelW + pad);
      ctx.drawImage(tmp, x, headerH, panelW, panelH);
      ctx.strokeStyle = '#d1cdc2';
      ctx.strokeRect(x, headerH, panelW, panelH);
      ctx.fillStyle = '#1c1b1a';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(label, x, headerH + panelH + 22);
    };

    drawBuf(simRgba, 0, `Simulated (Passes 1–${activePass})`);
    if (activeScan) drawBuf(activeScan.alignedRgba, 1, `Aligned Proof (${activeScan.fileName})`);
    if (heatmapRgba && activeScan) drawBuf(heatmapRgba, 2, `ΔE2000 Heatmap (0–${heatmapScale})`);
    return c;
  };

  const buildReportPngPayload = async () => {
    const canvas = buildReportCanvas();
    if (!canvas || !project) return null;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return null;
    return {
      blob,
      fileName: `proof-report-pass-${activePass}.png`,
      description: `Reduction Proof Comparator · ${project.name} · Pass ${activePass} comparison report`,
    };
  };

  const handleExportReport = async (format: 'png' | 'pdf') => {
    const canvas = buildReportCanvas();
    if (!canvas || !project) return;
    if (format === 'png') {
      const payload = await buildReportPngPayload();
      if (payload) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(payload.blob);
        link.download = payload.fileName;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 4000);
        notify('Exported comparison report (.png).');
      }
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pdfBytes = buildPdfDocument([
      {
        widthMm: 279.4,
        heightMm: 215.9,
        images: [
          {
            name: 'Im0',
            width: canvas.width,
            height: canvas.height,
            rgbBytes: rgbaToRgbBytes(imgData.data),
          },
        ],
        commands: [
          {
            type: 'image',
            imageName: 'Im0',
            xMm: 12,
            yMm: 16,
            wMm: 255,
            hMm: (canvas.height / canvas.width) * 255,
          },
          {
            type: 'text',
            xMm: 12,
            yMm: 205,
            text: 'Generated locally by Reduction Proof Comparator (sRGB / D65 / CIEDE2000).',
            fontSizePt: 7,
            color: '#6b6965',
          },
        ],
      },
    ]);
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy], { type: 'application/pdf' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `proof-report-pass-${activePass}.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    notify('Exported comparison report (.pdf).');
  };

  const bodyContent = (
    <div className={embedded ? 'space-y-5' : 'p-4 sm:p-5 space-y-5'}>
          {/* Project Setup Bar */}
          <div className="flex flex-wrap items-center gap-2.5 p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15">
            <button
              type="button"
              onClick={() => projectFileRef.current?.click()}
              className="min-h-[36px] inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-paper-accent dark:bg-carbon-accent text-white dark:text-carbon-bg text-xs font-semibold hover:opacity-90 cursor-pointer"
            >
              <IconUpload className="w-3.5 h-3.5" />
              Import Project (.zip / Palette)
            </button>
            <input ref={projectFileRef} type="file" accept=".zip,.json,.gpl,.txt" onChange={(e) => void handleProjectUpload(e)} className="hidden" />

            <button
              type="button"
              onClick={loadSample}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-500/15 cursor-pointer"
            >
              Load Sample 4-Pass Project
            </button>

            {project && (
              <>
                <button
                  type="button"
                  onClick={() => scanFileRef.current?.click()}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg text-xs font-semibold hover:bg-paper-border/20 cursor-pointer"
                >
                  <IconUpload className="w-3.5 h-3.5" />
                  Add Proof Scan (Pass {activePass})
                </button>
                <input ref={scanFileRef} type="file" accept="image/*" onChange={(e) => void handleScanUpload(e)} className="hidden" />
                <GooglePhotosImportButton
                  variant="compact"
                  label={`Import Proof (Pass ${activePass})`}
                  className="min-h-[36px] px-3 py-1.5 font-semibold"
                  onSelectFile={ingestProofScanFile}
                  onError={(msg) => setErrorMsg(msg)}
                />
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!simRgba}
                    onClick={() => void handleExportReport('png')}
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-paper-border text-xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <IconExport className="w-3 h-3" /> Report PNG
                  </button>
                  <button
                    type="button"
                    disabled={!simRgba}
                    onClick={() => void handleExportReport('pdf')}
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 rounded-lg border border-paper-border text-xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <IconExport className="w-3 h-3" /> Report PDF
                  </button>
                  <GooglePhotosExportButton
                    variant="compact"
                    label="Save Report"
                    disabled={!simRgba}
                    getExportPayload={buildReportPngPayload}
                    onSuccess={(res) => notify(`Saved ${res.fileName} to Google Photos (${res.albumTitle}).`)}
                    onError={(msg) => notify(msg, 'error')}
                  />
                </div>
              </>
            )}
          </div>

          {errorMsg && (
            <div role="alert" className="p-3 rounded-xl border border-red-500/40 bg-red-500/10 flex items-start gap-2 text-xs text-red-700 dark:text-red-300">
              <IconWarn className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {!project ? (
            <div className="p-12 text-center rounded-xl border border-dashed border-paper-border dark:border-carbon-border space-y-2">
              <p className="font-serif text-lg font-bold m-0">No reduction project loaded</p>
              <p className="text-xs text-paper-muted dark:text-carbon-muted max-w-lg mx-auto m-0">
                Export a <code>linocut-project-v1</code> ZIP from Quantization Studio (Export → Project (.zip)) and import it above — or click <strong>Load Sample 4-Pass Project</strong> to test the full proof comparator immediately.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Left Sidebar: Pass, Simulation, Alignment & Synthetic Controls */}
              <div className="xl:col-span-4 space-y-4">
                <section className="p-4 rounded-xl border border-paper-border dark:border-carbon-border space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-serif text-base font-bold m-0 truncate">{project.name}</h3>
                    {isWorking && <span className="text-[10px] font-mono text-paper-accent">Updating…</span>}
                  </div>

                  <SliderField
                    label={`Active Pass N (1–${project.passes.length})`}
                    value={activePass}
                    min={1}
                    max={Math.max(1, project.passes.length)}
                    disabled={project.passes.length <= 1}
                    onChange={(v) => {
                      setActivePass(v);
                      setReplanResult(null);
                    }}
                    valueDisplay={`Pass 1–${activePass}`}
                  />

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <label className="space-y-1">
                      <span className="font-semibold block">Simulation Engine</span>
                      <select
                        value={engine}
                        onChange={(e) => setEngine(e.target.value as SimulationEngine)}
                        className="w-full px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg text-xs"
                      >
                        <option value="spectral-km">Spectral K-M (16-band)</option>
                        <option value="quantization-overprint">Quantization overprint.ts</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="font-semibold block">Scan DPI (mm scale)</span>
                      <BoundedNumberInput
                        min={50}
                        max={1200}
                        integer
                        value={scanDpi}
                        onChange={setScanDpi}
                        className="w-full px-2 py-1.5 rounded-lg border border-paper-border dark:border-carbon-border bg-paper-bg text-xs font-mono"
                      />
                    </label>
                  </div>

                  <SliderField label="Ink Gain / Spread (px)" value={inkGainPx} min={-2} max={4} onChange={setInkGainPx} valueDisplay={`${inkGainPx > 0 ? '+' : ''}${inkGainPx} px`} />
                  <SliderField label="Density Variation" value={Math.round(densityVariation * 100)} min={0} max={25} onChange={(v) => setDensityVariation(v / 100)} valueDisplay={`${Math.round(densityVariation * 100)}%`} />
                  <SliderField
                    label="Margin White Correction"
                    value={Math.round(whiteCorrStrength * 100)}
                    min={0}
                    max={100}
                    disabled={!activeScan}
                    onChange={(v) => setWhiteCorrStrength(v / 100)}
                    valueDisplay={`${Math.round(whiteCorrStrength * 100)}%`}
                    hint={!activeScan ? 'Load or generate a proof scan to adjust.' : undefined}
                  />

                  {/* Pass -> Ink Library binding */}
                  <div className="space-y-1.5 pt-2 border-t border-paper-border/60 dark:border-carbon-border/60">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-paper-muted dark:text-carbon-muted block">
                      Pass Ink Bindings
                    </span>
                    {project.passes.map((p) => (
                      <div key={p.pass} className="flex items-center gap-2 text-xs">
                        <span className="w-4 h-4 rounded-xs border border-black/20 shrink-0" style={{ backgroundColor: p.nominalHex }} />
                        <span className="font-mono w-10 shrink-0">P{p.pass}</span>
                        <select
                          aria-label={`Ink for pass ${p.pass}`}
                          value={passBindings[p.pass] ?? ''}
                          onChange={(e) => setPassBindings((prev) => ({ ...prev, [p.pass]: e.target.value }))}
                          className="flex-1 min-w-0 px-2 py-1 rounded border border-paper-border dark:border-carbon-border bg-paper-bg text-[11px]"
                        >
                          <option value="">Nominal ({p.nominalHex.toUpperCase()})</option>
                          {lib.pigmentInks.map((i) => (
                            <option key={i.id} value={i.id}>{i.name}</option>
                          ))}
                          {lib.recipes.map((r) => (
                            <option key={r.id} value={`recipe:${r.id}`}>Recipe: {r.name}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Tip: Margin swatch + Synthetic proof generator */}
                <section className="p-3.5 rounded-xl border border-amber-500/35 bg-amber-500/5 text-[11px] space-y-2">
                  <p className="m-0 text-paper-text dark:text-carbon-text">
                    <strong>Shop tip:</strong> Print a small ink swatch strip in your paper margin on every pass. Sample it below to separate ink-mixing drift from press-pressure variation.
                  </p>
                  {activeScan && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setMarginSampleMode((v) => !v)}
                        className="px-2.5 py-1 rounded border border-paper-border bg-paper-bg font-semibold cursor-pointer"
                      >
                        {marginSampleMode ? 'Click margin swatch on scan…' : 'Sample Margin Swatch'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setManualCornersMode((v) => !v);
                          setManualCorners([]);
                        }}
                        className="px-2.5 py-1 rounded border border-paper-border bg-paper-bg font-semibold cursor-pointer"
                      >
                        {manualCornersMode ? `Pick corner ${manualCorners.length + 1}/4` : 'Manual 4-Corner Align'}
                      </button>
                    </div>
                  )}
                </section>

                <section className="p-4 rounded-xl border border-blue-500/35 bg-blue-500/5 space-y-2.5">
                  <div>
                    <h3 className="font-serif text-sm font-bold m-0">Synthetic Proof (No Printing Needed)</h3>
                    <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
                      Applied when you click Generate Synthetic Proof below.
                    </p>
                  </div>
                  <SliderField label="Registration Shift (px)" value={synShiftPx} min={-6} max={6} onChange={setSynShiftPx} valueDisplay={`${synShiftPx} px`} />
                  <SliderField label="Ink Warmth Shift" value={synWarmShift} min={-30} max={30} onChange={setSynWarmShift} valueDisplay={`${synWarmShift > 0 ? '+' : ''}${synWarmShift}`} />
                  <SliderField label="Missing-Ink Dropout" value={synDropoutPct} min={0} max={25} onChange={setSynDropoutPct} valueDisplay={`${synDropoutPct}%`} />
                  <button
                    type="button"
                    disabled={!simRgba}
                    onClick={handleGenerateSyntheticProof}
                    className="w-full min-h-[34px] rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
                  >
                    Generate Synthetic Proof #{scans.length + 1}
                  </button>
                </section>
              </div>

              {/* Right Main Stage: Overlay, Stats, Drift Chart, Re-planning */}
              <div className="xl:col-span-8 space-y-4">
                {/* Fade sliders */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15">
                  <SliderField label="Sim ↔ Scan Fade" value={scanMix} min={0} max={100} disabled={!activeScan} onChange={setScanMix} valueDisplay={`${scanMix}% scan`} />
                  <SliderField label="ΔE Heatmap Overlay" value={heatmapOpacity} min={0} max={100} disabled={!heatmapRgba && !spreadRgba} onChange={setHeatmapOpacity} valueDisplay={`${heatmapOpacity}%`} />
                  <SliderField label="Heatmap Ceiling (ΔE)" value={heatmapScale} min={5} max={30} disabled={!activeScan} onChange={setHeatmapScale} valueDisplay={`ΔE ${heatmapScale}`} />
                </div>

                {/* Layered Comparison Stage */}
                {manualCornersMode && activeScan ? (
                  <div className="p-3 rounded-xl border border-blue-500/40 bg-black/5 space-y-2">
                    <p className="text-xs font-mono m-0">Click 4 corners clockwise: TL → TR → BR → BL ({manualCorners.length}/4)</p>
                    <canvas ref={rawCornerCanvasRef} onClick={handleManualCornerClick} className="w-full h-auto cursor-crosshair rounded border border-paper-border" />
                  </div>
                ) : (
                  <div
                    onClick={handleStageClick}
                    className={`relative rounded-xl border border-paper-border dark:border-carbon-border bg-black/5 overflow-hidden flex items-center justify-center min-h-[260px] ${
                      marginSampleMode ? 'cursor-crosshair' : ''
                    }`}
                  >
                    <div className="relative w-full max-w-[720px]">
                      <canvas ref={simCanvasRef} className="w-full h-auto block" />
                      {activeScan && (
                        <canvas
                          ref={scanCanvasRef}
                          style={{ opacity: scanMix / 100 }}
                          className="absolute inset-0 w-full h-full pointer-events-none"
                        />
                      )}
                      {(heatmapRgba || spreadRgba) && (
                        <canvas
                          ref={heatCanvasRef}
                          style={{ opacity: heatmapOpacity / 100 }}
                          className="absolute inset-0 w-full h-full pointer-events-none"
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Multi-scan selector */}
                {scans.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-[11px] text-paper-muted dark:text-carbon-muted">Loaded proofs:</span>
                    {scans.map((s, idx) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedScanIdx(idx)}
                        className={`px-2 py-1 rounded border font-mono text-[11px] cursor-pointer ${
                          idx === selectedScanIdx ? 'border-paper-accent bg-paper-accent/10 font-semibold' : 'border-paper-border'
                        }`}
                      >
                        #{idx + 1} {s.fileName.slice(0, 18)}
                      </button>
                    ))}
                    {scans.length >= 2 && spreadStats && (
                      <label className="ml-auto inline-flex items-center gap-1.5 font-mono text-[11px] cursor-pointer">
                        <input type="checkbox" checked={showSpread} onChange={(e) => setShowSpread(e.target.checked)} />
                        <span>Edition Spread (mean Δ{spreadStats.mean.toFixed(1)}, p95 Δ{spreadStats.p95.toFixed(1)})</span>
                      </label>
                    )}
                  </div>
                )}

                {/* Summary Stats & Discrepancy Separation */}
                {summary && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="p-3 rounded-xl border border-paper-border dark:border-carbon-border">
                        <div className="text-[10px] font-mono uppercase text-paper-muted">Mean / P95 ΔE</div>
                        <div className="font-mono text-lg font-bold mt-0.5">
                          {summary.meanDeltaE.toFixed(1)} <span className="text-xs font-normal">/ {summary.p95DeltaE.toFixed(1)}</span>
                        </div>
                      </div>
                      <div className="p-3 rounded-xl border border-paper-border dark:border-carbon-border">
                        <div className="text-[10px] font-mono uppercase text-paper-muted">Color Offset (ΔL/a/b)</div>
                        <div className="font-mono text-xs font-bold mt-1.5">
                          {summary.colorOffsetSummary.deltaL.toFixed(1)} / {summary.colorOffsetSummary.deltaA.toFixed(1)} / {summary.colorOffsetSummary.deltaB.toFixed(1)}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl border border-paper-border dark:border-carbon-border">
                        <div className="text-[10px] font-mono uppercase text-paper-muted">Coverage Defects</div>
                        <div className="font-mono text-xs font-bold mt-1.5">
                          Missing {summary.missingInkPct}% · Stray {summary.strayInkPct}%
                        </div>
                      </div>
                      <div className="p-3 rounded-xl border border-paper-border dark:border-carbon-border">
                        <div className="text-[10px] font-mono uppercase text-paper-muted">Registration Drift</div>
                        <div className="font-mono text-xs font-bold mt-1.5">
                          {summary.registration.dxMm}mm, {summary.registration.dyMm}mm · {summary.registration.rotDeg}°
                        </div>
                      </div>
                    </div>

                    {summary.marginSwatchCheck && (
                      <div className="p-3 rounded-xl border border-blue-500/35 bg-blue-500/5 flex items-center gap-3 text-xs">
                        <div className="flex h-7 w-12 rounded overflow-hidden border border-black/15 shrink-0">
                          <div className="w-1/2" style={{ backgroundColor: summary.marginSwatchCheck.expectedHex }} />
                          <div className="w-1/2" style={{ backgroundColor: summary.marginSwatchCheck.measuredHex }} />
                        </div>
                        <span>
                          <strong>Margin swatch ΔE {summary.marginSwatchCheck.deltaE.toFixed(2)}:</strong> {summary.marginSwatchCheck.note}
                        </span>
                      </div>
                    )}

                    {/* Registration Drift Chart across passes */}
                    {driftHistory.length > 0 && (
                      <div className="p-3 rounded-xl border border-paper-border dark:border-carbon-border space-y-1.5">
                        <div className="flex justify-between text-[11px] font-mono text-paper-muted">
                          <span>Registration Drift Across Passes (mm at {scanDpi} DPI)</span>
                          <span>X (coral) · Y (blue)</span>
                        </div>
                        <svg viewBox="0 0 360 72" className="w-full h-18 bg-paper-border/10 rounded-lg" aria-label="Registration drift chart across passes">
                          <line x1="20" y1="36" x2="345" y2="36" stroke="#888" strokeDasharray="3 3" strokeWidth="1" />
                          {driftHistory.map((d, i) => {
                            const x = driftHistory.length === 1 ? 180 : 40 + (i / (driftHistory.length - 1)) * 280;
                            const scale = 12;
                            const yX = Math.max(8, Math.min(64, 36 - d.dxMm * scale));
                            const yY = Math.max(8, Math.min(64, 36 - d.dyMm * scale));
                            return (
                              <g key={d.pass}>
                                <circle cx={x} cy={yX} r="4" fill="#c85a32" />
                                <circle cx={x} cy={yY} r="4" fill="#2563eb" />
                                <text x={x} y="68" textAnchor="middle" fontSize="9" fill="currentColor" fontFamily="monospace">P{d.pass}</text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    )}

                    {/* Region breakdown */}
                    <div className="overflow-x-auto rounded-xl border border-paper-border dark:border-carbon-border">
                      <table className="w-full text-xs font-mono border-collapse">
                        <thead>
                          <tr className="border-b border-paper-border dark:border-carbon-border bg-paper-border/10 text-left text-[10px] uppercase text-paper-muted">
                            <th className="p-2">Region</th>
                            <th className="p-2">Exp → Meas</th>
                            <th className="p-2 text-right">Mean ΔE</th>
                            <th className="p-2 text-right">P95 ΔE</th>
                            <th className="p-2 text-right">Defects</th>
                          </tr>
                        </thead>
                        <tbody>
                          {summary.regions.map((r) => (
                            <tr key={r.passIndex} className="border-b border-paper-border/40">
                              <td className="p-2 font-sans font-medium">{r.label}</td>
                              <td className="p-2">
                                <span className="inline-flex items-center gap-1">
                                  <span className="w-3.5 h-3.5 rounded-xs border border-black/20" style={{ backgroundColor: r.expectedHex }} />
                                  →
                                  <span className="w-3.5 h-3.5 rounded-xs border border-black/20" style={{ backgroundColor: r.measuredMeanHex }} />
                                </span>
                              </td>
                              <td className="p-2 text-right">{r.meanDeltaE.toFixed(2)}</td>
                              <td className="p-2 text-right">{r.p95DeltaE.toFixed(2)}</td>
                              <td className="p-2 text-right">{r.coverageDefectPct}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Low-Frequency Pressure / Roll-Up Diagnostic Card */}
                    {pressureDiagnostic && (
                      <div className="p-3.5 rounded-xl border border-paper-border dark:border-carbon-border bg-paper-border/5 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-paper-muted">
                            Press Pressure / Roll-Up Diagnostic
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setShowPressureMap((v) => {
                                const next = !v;
                                if (next) {
                                  setShowSpread(false);
                                  if (heatmapOpacity < 40) setHeatmapOpacity(70);
                                }
                                return next;
                              });
                            }}
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                              showPressureMap
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'border-paper-border dark:border-carbon-border hover:bg-paper-border/20'
                            }`}
                          >
                            {showPressureMap ? 'Showing Pressure Map Overlay' : 'Show Pressure Map Overlay'}
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-3 font-mono text-[11px]">
                          <span>
                            Bed/Brayer Tilt RMS: <strong>{pressureDiagnostic.lowFreqRmsL} L*</strong>
                          </span>
                          <span>
                            Paper Chatter RMS: <strong>{pressureDiagnostic.highFreqChatterRmsL} L*</strong>
                          </span>
                          <span>
                            Lightest: <strong>{pressureDiagnostic.weakestZone.label}</strong> (
                            {pressureDiagnostic.weakestZone.deltaL >= 0 ? '+' : ''}
                            {pressureDiagnostic.weakestZone.deltaL} L*)
                          </span>
                        </div>
                        <p className="text-[11px] text-paper-muted dark:text-carbon-muted m-0">
                          {pressureDiagnostic.recommendation}
                        </p>
                      </div>
                    )}

                    {/* Re-planning & Feedback buttons */}
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        disabled={activePass >= project.passes.length}
                        onClick={handleReplan}
                        className="min-h-[38px] px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                      >
                        Mark Pass {activePass} Printed &amp; Re-Plan Remaining
                      </button>
                      <button
                        type="button"
                        onClick={() => setFeedbackConfirmOpen(true)}
                        className="min-h-[38px] px-4 py-2 rounded-lg border border-paper-border dark:border-carbon-border text-xs font-semibold hover:bg-paper-border/20 cursor-pointer"
                      >
                        Update Ink K/S from Proof…
                      </button>
                    </div>

                    <StudioConfirmDialog
                      open={feedbackConfirmOpen}
                      onOpenChange={setFeedbackConfirmOpen}
                      title={`Update Ink Library from Pass ${activePass}?`}
                      description={`Update the bound Ink Library record with Pass ${activePass} proof measurements (mean ΔE ${summary.meanDeltaE.toFixed(2)})?`}
                      confirmLabel="Confirm & Update"
                      cancelLabel="Cancel"
                      onConfirm={handleConfirmFeedbackToLibrary}
                    >
                      <label className="flex items-start gap-2 p-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 cursor-pointer text-xs">
                        <input
                          type="checkbox"
                          checked={refineKSOnFeedback}
                          onChange={(e) => setRefineKSOnFeedback(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>Refine 16-band Kubelka-Munk K/S spectra (damped 45% update)</span>
                      </label>
                    </StudioConfirmDialog>

                    {/* Before / After Re-planning suggestions */}
                    {replanResult && (
                      <section className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/5 space-y-3">
                        <div className="flex flex-wrap justify-between items-center gap-2">
                          <h3 className="font-serif text-base font-bold m-0">
                            Suggested Re-Plan (Non-Destructive Preview)
                          </h3>
                          <span className="font-mono text-xs">
                            Avg ΔE {replanResult.origMean.toFixed(1)} → <strong>{replanResult.suggMean.toFixed(1)}</strong>
                          </span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {replanResult.suggestions.map((s) => (
                            <div key={s.pass} className="p-3 rounded-lg border border-paper-border bg-paper-bg dark:bg-carbon-bg text-xs space-y-1.5">
                              <div className="flex justify-between font-mono">
                                <strong>Pass {s.pass}</strong>
                                <span>
                                  ΔE {s.originalDeltaE.toFixed(1)} → <strong className={s.improvementDeltaE > 0 ? 'text-emerald-600' : ''}>{s.suggestedDeltaE.toFixed(1)}</strong>
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-[10px] font-mono">
                                <span className="w-5 h-5 rounded border border-black/20" style={{ backgroundColor: s.originalRecipeHex }} title="Original result" />
                                <span>→</span>
                                <span className="w-5 h-5 rounded border border-black/20" style={{ backgroundColor: s.suggestedResultHex }} title="Suggested result" />
                                <span>Target {s.targetHex.toUpperCase()}</span>
                                <span className="w-4 h-4 rounded border border-black/20" style={{ backgroundColor: s.targetHex }} />
                              </div>
                              <p className="text-[11px] m-0">
                                {s.suggestedRecipe
                                  ? s.suggestedRecipe.ingredients.map((i) => `${i.inkName} ${(i.ratio * 100).toFixed(0)}%`).join(' + ')
                                  : 'Keep original mix'}
                              </p>
                              {s.considerRecarving && (
                                <p className="text-[10px] font-mono text-amber-700 dark:text-amber-300 m-0">
                                  Note: residual ΔE &gt; 10 — if block is still modifiable, consider adjusting carved coverage here.
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
    </div>
  );

  if (embedded) return bodyContent;

  return (
    <Toast.Provider swipeDirection="right" duration={5000}>
      <div className="rounded-2xl border border-paper-border dark:border-carbon-border bg-paper-bg dark:bg-carbon-bg shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-paper-border dark:border-carbon-border bg-paper-border/10 dark:bg-carbon-border/15 text-[11px] font-mono text-paper-muted dark:text-carbon-muted">
          <span>Local-only · Compare Pass N proof against Passes 1–N (not final reference)</span>
          <span>sRGB → CIELAB (D65 2°) · ΔE CIEDE2000</span>
        </div>
        {bodyContent}
        <StudioToastHost notices={notices} onDismiss={dismissNotice} />
      </div>
    </Toast.Provider>
  );
};
