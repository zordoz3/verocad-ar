import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Box, FolderOpen, HelpCircle } from 'lucide-react';
import { buildProceduralPart } from './cad/proceduralParts';
import {
  detectCadFormat,
  parseCadBuffer,
  prepareMetricCadGroup,
  resolveEffectiveCadUnit,
} from './cad/cadLoaders';
import {
  computeReferenceHeightMm,
  solveRigidAlignment2D,
} from './cad/rigidAlign3Pt';
import {
  BUILTIN_PARTS,
  deleteSavedPart,
  getSavedPart,
  listSavedParts,
  loadUserPreferences,
  saveImportedPart,
  saveUserPreferences,
  updatePartUnitInDb,
} from './storage/localLibrary';
import {
  A4FitMode,
  A4FreeOffset,
  Align3PtResult,
  Align3PtStep,
  ArucoTrackingState,
  BackdropMode,
  CadPartMetadata,
  CadUnit,
  DEFAULT_SECTION_CUT,
  DimensionsMm,
  FineAdjustOffset,
  HeightRefMode,
  ScreenPoint2D,
  SectionCutConfig,
  StoredCadPart,
  Vec3Mm,
  VisualConfig,
  ZERO_A4_FREE_OFFSET,
  ZERO_FINE_ADJUST,
} from './types/cad';
import { CameraBackdrop } from './components/CameraBackdrop';
import {
  CadViewport,
  CadViewportHandle,
  CompareVisualOverride,
  Step1ReferenceSnapshot,
  VIEWPORT_FOV_DEG,
  ViewportDragMode,
  ViewPreset,
} from './components/CadViewport';
import { TopBar } from './components/TopBar';
import { BottomControlDock } from './components/BottomControlDock';
import { PartLibraryDrawer } from './components/PartLibraryDrawer';
import { TwoPointScaleOverlay } from './components/TwoPointScaleOverlay';
import { PrecisionLoupe } from './components/PrecisionLoupe';
import { Align3PtHud } from './components/Align3PtHud';
import { SilhouetteHud, SilhouetteSnapSummary } from './components/SilhouetteHud';
import { A4OverlayHandle, A4TrackingHud } from './components/A4TrackingHud';
import { GuidedInspectOverlay, GuidedInspectStep } from './components/GuidedInspectOverlay';
import { ArucoMarkerModal } from './components/ArucoMarkerModal';
import { QuickGuideModal } from './components/QuickGuideModal';
import { DetectedPartRect, detectPhysicalPartInFrame } from './vision/autoAlign';
import { DetectedObjectCandidate, detectObjectsInViewport } from './vision/objectDetector';
import { detectAruco6DoF } from './vision/aruco6dof';
import {
  A4_HALF_LONG_MM,
  A4_HALF_SHORT_MM,
  A4SheetTracker,
} from './vision/a4Sheet6dof';
import {
  extractCameraEdgeField,
  optimizeEdgeSnapTransform,
  scoreCadSilhouetteMatch,
} from './vision/edgeSnap';
import {
  HybridLiveTracker,
  LiveTrackStatus,
  requestImuPermission,
} from './vision/hybridLiveTracker';

export default function App() {
  const initialPrefs = useMemo(() => loadUserPreferences(), []);

  const [savedParts, setSavedParts] = useState<CadPartMetadata[]>([]);
  const [activePart, setActivePart] = useState<CadPartMetadata | null>(null);
  const [visual, setVisual] = useState<VisualConfig>(initialPrefs.visual);
  const [sectionCut, setSectionCut] = useState<SectionCutConfig>(DEFAULT_SECTION_CUT);
  const [dragMode, setDragMode] = useState<ViewportDragMode>('move');
  const [isViewportInteracting, setIsViewportInteracting] = useState(false);
  const [detectedRect, setDetectedRect] = useState<DetectedPartRect | null>(null);
  const [locked, setLocked] = useState(false);
  const [scale, setScale] = useState(1.0);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [arucoModalOpen, setArucoModalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [stlMissTapHint, setStlMissTapHint] = useState(false);
  const [importUnit, setImportUnit] = useState<CadUnit>('mm');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Camera & Photo Backdrop state
  const [backdropMode, setBackdropMode] = useState<BackdropMode>('camera');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraRetryKey, setCameraRetryKey] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [frozenFrameUrl, setFrozenFrameUrl] = useState<string | null>(null);
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);
  const [twoPointActive, setTwoPointActive] = useState(false);

  // ArUco 6DoF state (Stage 1 foundation)
  const [aruco, setAruco] = useState<ArucoTrackingState>({
    enabled: false,
    detected: false,
    markerSizeMm: 80,
    markerId: null,
  });

  // 3-Point Rigid Alignment state (Stage 2)
  const [alignStep, setAlignStep] = useState<Align3PtStep>('idle');
  const [stlPins, setStlPins] = useState<Vec3Mm[]>([]);
  const [realScreenPoints, setRealScreenPoints] = useState<ScreenPoint2D[]>([]);
  const [step1Snapshot, setStep1Snapshot] = useState<Step1ReferenceSnapshot | null>(null);
  const [step2GhostVisible, setStep2GhostVisible] = useState(false);
  const [heightRefMode, setHeightRefMode] = useState<HeightRefMode>('auto');
  const [rigidAlignment, setRigidAlignment] = useState<Align3PtResult | null>(null);
  const [fineAdjust, setFineAdjust] = useState<FineAdjustOffset>(ZERO_FINE_ADJUST);
  const autoFrozeForStep2Ref = useRef(false);

  // Easy Check Silhouette + Edge-Snap state
  const [silhouetteActive, setSilhouetteActive] = useState(false);
  const [silhouetteLiveScore, setSilhouetteLiveScore] = useState(0);
  const [silhouetteSnapSummary, setSilhouetteSnapSummary] =
    useState<SilhouetteSnapSummary | null>(null);
  const [compareVisualOverride, setCompareVisualOverride] =
    useState<CompareVisualOverride>('normal');

  // Blank A4 Sheet 6DoF Real-Time Tracking state (1:1 mm)
  const [a4Enabled, setA4Enabled] = useState(false);
  const [a4Locked, setA4Locked] = useState(false);
  const [a4FitMode, setA4FitMode] = useState<A4FitMode>('corner');
  const [a4Fixed, setA4Fixed] = useState(false);
  const [a4FreeOffset, setA4FreeOffset] = useState<A4FreeOffset>(ZERO_A4_FREE_OFFSET);

  // Intuitive 3-Step Guided Inspection Wizard state (Detect -> Auto-Fit -> Live Lock Inspect)
  const [guidedStep, setGuidedStep] = useState<GuidedInspectStep>('idle');
  const [detectedObjects, setDetectedObjects] = useState<DetectedObjectCandidate[]>([]);
  const [selectedObject, setSelectedObject] = useState<DetectedObjectCandidate | null>(null);
  const [autoFitInfo, setAutoFitInfo] = useState<{ label: string; score: number } | null>(null);
  const [liveTrackStatus, setLiveTrackStatus] = useState<LiveTrackStatus>('locked');
  const [liveTrackPoints, setLiveTrackPoints] = useState(0);
  const [liveTrackImu, setLiveTrackImu] = useState(false);

  // Active Three.js metric CAD model (1 unit = 1 mm, base on Z = 0)
  const [modelGroup, setModelGroup] = useState<THREE.Group | null>(null);
  const [dimensionsMm, setDimensionsMm] = useState<DimensionsMm>({ x: 220, y: 220, z: 48 });

  const viewportRef = useRef<CadViewportHandle | null>(null);
  const a4OverlayRef = useRef<A4OverlayHandle | null>(null);
  const a4TrackerRef = useRef<A4SheetTracker | null>(null);
  if (!a4TrackerRef.current) {
    a4TrackerRef.current = new A4SheetTracker();
  }
  const hybridTrackerRef = useRef<HybridLiveTracker | null>(null);
  if (!hybridTrackerRef.current) {
    hybridTrackerRef.current = new HybridLiveTracker();
  }
  const imuGrantedRef = useRef(false);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const imageElRef = useRef<HTMLImageElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const detectTimerRef = useRef<number | null>(null);
  const missTapTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const reset3PtState = useCallback(() => {
    setAlignStep('idle');
    setStlPins([]);
    setRealScreenPoints([]);
    setStep1Snapshot(null);
    setStep2GhostVisible(false);
    setRigidAlignment(null);
    setFineAdjust(ZERO_FINE_ADJUST);
    setStlMissTapHint(false);
    setSilhouetteActive(false);
    setSilhouetteLiveScore(0);
    setSilhouetteSnapSummary(null);
    setCompareVisualOverride('normal');
    setA4Enabled(false);
    setA4Locked(false);
    setA4Fixed(false);
    setA4FreeOffset(ZERO_A4_FREE_OFFSET);
    setGuidedStep('idle');
    setDetectedObjects([]);
    setSelectedObject(null);
    setAutoFitInfo(null);
    hybridTrackerRef.current?.stop();
    a4TrackerRef.current?.reset();
    a4OverlayRef.current?.drawCorners(null);
    autoFrozeForStep2Ref.current = false;
  }, []);

  const clearActivePart = useCallback(() => {
    setActivePart(null);
    setModelGroup(null);
    setSectionCut(DEFAULT_SECTION_CUT);
    setTwoPointActive(false);
    setLocked(false);
    reset3PtState();
  }, [reset3PtState]);

  // Helper returning active visual source & CSS fit mode for loupe, auto-align, and ArUco
  const getVisualSource = useCallback((): {
    element: HTMLVideoElement | HTMLImageElement | null;
    fitMode: 'cover' | 'contain';
  } => {
    if (backdropMode === 'photo' && imageElRef.current) {
      return { element: imageElRef.current, fitMode: 'contain' };
    }
    if (backdropMode === 'camera' && frozenFrameUrl && imageElRef.current) {
      return { element: imageElRef.current, fitMode: 'cover' };
    }
    if (
      backdropMode === 'camera' &&
      videoElRef.current &&
      videoElRef.current.readyState >= 2 &&
      videoElRef.current.videoWidth > 0
    ) {
      return { element: videoElRef.current, fitMode: 'cover' };
    }
    return { element: null, fitMode: 'cover' };
  }, [backdropMode, frozenFrameUrl]);

  // Freeze current camera frame (preserving ArUco markerGroup pose)
  const freezeCurrentVideoFrame = useCallback((): boolean => {
    const video = videoElRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) {
      return false;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    setFrozenFrameUrl(canvas.toDataURL('image/jpeg', 0.92));
    return true;
  }, []);

  // Load any part (procedural or saved IndexedDB buffer) in exact 1:1 millimeter space (base at Z = 0)
  const activatePartRecord = useCallback(
    async (meta: CadPartMetadata, overrideBuffer?: ArrayBuffer) => {
      try {
        if (meta.format === 'procedural' && meta.proceduralId) {
          const built = buildProceduralPart(meta.proceduralId);
          const metric = prepareMetricCadGroup(built.group, 'mm', true);
          const updatedMeta: CadPartMetadata = {
            ...meta,
            dimensionsMm: metric.dimensionsMm,
            triangleCount: built.triangleCount,
          };
          setActivePart(updatedMeta);
          setModelGroup(metric.metricGroup);
          setDimensionsMm(metric.dimensionsMm);
          reset3PtState();
          return;
        }

        let buffer = overrideBuffer;
        if (!buffer) {
          const stored = await getSavedPart(meta.id);
          buffer = stored?.buffer;
        }
        if (!buffer) {
          throw new Error('Arquivo 3D não encontrado na memória local.');
        }

        const fmt = meta.format as Exclude<CadPartMetadata['format'], 'procedural'>;
        const parsed = await parseCadBuffer(buffer, fmt, meta.unit);
        const { unit: effectiveUnit, autoConvertedFromMeters } = resolveEffectiveCadUnit(
          fmt,
          meta.unit,
          parsed.rawSize
        );
        const metric = prepareMetricCadGroup(parsed.group, effectiveUnit, false);

        if (autoConvertedFromMeters) {
          await updatePartUnitInDb(meta.id, effectiveUnit, metric.dimensionsMm);
          setSavedParts(await listSavedParts());
        }

        const updatedMeta: CadPartMetadata = {
          ...meta,
          unit: effectiveUnit,
          dimensionsMm: metric.dimensionsMm,
          triangleCount: parsed.triangleCount,
        };
        setDimensionsMm(metric.dimensionsMm);
        setActivePart(updatedMeta);
        setModelGroup(metric.metricGroup);
        reset3PtState();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao carregar modelo 3D.';
        setImportError(msg);
        showToast(msg);
      }
    },
    [reset3PtState, showToast]
  );

  // Initial load: hydrate saved local IndexedDB parts (never auto-load built-in flange)
  useEffect(() => {
    let mounted = true;
    async function init() {
      const storedList = await listSavedParts();
      if (!mounted) return;
      setSavedParts(storedList);

      if (initialPrefs.activePartId) {
        const importedMatch = storedList.find((p) => p.id === initialPrefs.activePartId);
        if (importedMatch) {
          await activatePartRecord(importedMatch);
        }
      }
    }
    void init();
    return () => {
      mounted = false;
    };
  }, [activatePartRecord, initialPrefs.activePartId]);

  // Persist visual settings and active user-imported part ID
  useEffect(() => {
    const persistId = activePart && activePart.format !== 'procedural' ? activePart.id : null;
    saveUserPreferences({
      activePartId: persistId,
      visual,
    });
  }, [activePart, visual]);

  // Live ArUco 6DoF tracking loop (runs when ArUco is enabled, A4 is off, camera/photo is live)
  useEffect(() => {
    if (!aruco.enabled || a4Enabled || alignStep === 'step1-stl') return;
    if (backdropMode === 'camera' && frozenFrameUrl) return;
    if (backdropMode === 'bench') return;

    let cancelled = false;
    let missCount = 0;

    const runDetect = (immediate = false) => {
      if (cancelled) return;
      const { element, fitMode } = getVisualSource();
      if (!element) return;

      const pose = detectAruco6DoF(
        element,
        window.innerWidth,
        window.innerHeight,
        fitMode,
        aruco.markerSizeMm,
        VIEWPORT_FOV_DEG
      );

      if (pose && pose.detected) {
        missCount = 0;
        viewportRef.current?.setArucoMarkerPose(pose.positionMm, pose.quaternion, immediate);
        setAruco((prev) =>
          prev.detected && prev.markerId === pose.markerId
            ? prev
            : { ...prev, detected: true, markerId: pose.markerId }
        );
      } else {
        missCount++;
        if (missCount > 6) {
          setAruco((prev) => (prev.detected ? { ...prev, detected: false } : prev));
        }
      }
    };

    if (backdropMode === 'photo') {
      const timer = window.setTimeout(() => runDetect(true), 120);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    const intervalId = window.setInterval(() => runDetect(false), 110);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    aruco.enabled,
    aruco.markerSizeMm,
    a4Enabled,
    alignStep,
    backdropMode,
    frozenFrameUrl,
    uploadedPhotoUrl,
    getVisualSource,
  ]);

  // Real-time Blank A4 Sheet 6DoF tracking loop (requestAnimationFrame at 30+ fps on iOS Safari)
  useEffect(() => {
    if (!a4Enabled) {
      a4OverlayRef.current?.drawCorners(null);
      return;
    }
    if (backdropMode === 'bench') {
      setA4Locked(false);
      a4OverlayRef.current?.drawCorners(null);
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let wasLocked = false;
    const tracker = a4TrackerRef.current!;

    const tick = (now: number) => {
      if (cancelled) return;
      const { element, fitMode } = getVisualSource();

      if (element) {
        const res = tracker.processFrame(
          element,
          window.innerWidth,
          window.innerHeight,
          fitMode,
          VIEWPORT_FOV_DEG,
          now
        );

        a4OverlayRef.current?.drawCorners(res.cornersViewportPx);

        if (res.locked && res.positionMm && res.quaternion) {
          viewportRef.current?.setA4AnchorPose(res.positionMm, res.quaternion, !wasLocked);
          if (!wasLocked) {
            wasLocked = true;
            setA4Locked(true);
          }
        } else if (wasLocked) {
          wasLocked = false;
          setA4Locked(false);
        }
      } else {
        a4OverlayRef.current?.drawCorners(null);
        if (wasLocked) {
          wasLocked = false;
          setA4Locked(false);
        }
      }

      if (backdropMode === 'camera' && !frozenFrameUrl) {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (backdropMode === 'photo') {
      const timer = window.setTimeout(() => tick(performance.now()), 120);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [a4Enabled, backdropMode, frozenFrameUrl, uploadedPhotoUrl, getVisualSource]);

  // Live Easy Check Silhouette edge-overlap meter (turns outline emerald green as edges align)
  useEffect(() => {
    if (!silhouetteActive || !activePart || alignStep !== 'idle' || a4Enabled) {
      setSilhouetteLiveScore(0);
      return;
    }

    const evaluate = () => {
      const { element, fitMode } = getVisualSource();
      if (!element) {
        setSilhouetteLiveScore(0);
        return;
      }
      const samples = viewportRef.current?.getProjectedCadEdgeSamples() ?? [];
      if (samples.length < 10) return;
      const field = extractCameraEdgeField(
        element,
        window.innerWidth,
        window.innerHeight,
        fitMode
      );
      if (!field) return;
      setSilhouetteLiveScore(scoreCadSilhouetteMatch(field, samples));
    };

    evaluate();
    const timer = window.setInterval(evaluate, 220);
    return () => window.clearInterval(timer);
  }, [silhouetteActive, activePart, alignStep, a4Enabled, getVisualSource]);

  // Live Multi-Object Detection loop during Guided Inspection Step 1 (pauses once user taps an object)
  useEffect(() => {
    if (guidedStep !== 'step1-select') {
      setDetectedObjects([]);
      return;
    }
    if (selectedObject) return;
    if (backdropMode === 'bench') {
      setDetectedObjects([]);
      return;
    }

    const scan = () => {
      const { element, fitMode } = getVisualSource();
      if (!element) {
        setDetectedObjects([]);
        return;
      }
      const found = detectObjectsInViewport(
        element,
        window.innerWidth,
        window.innerHeight,
        fitMode
      );
      setDetectedObjects(found);
    };

    scan();
    if (backdropMode === 'photo' || frozenFrameUrl) return;

    const timer = window.setInterval(scan, 260);
    return () => window.clearInterval(timer);
  }, [guidedStep, selectedObject, backdropMode, frozenFrameUrl, uploadedPhotoUrl, getVisualSource]);

  // Live Hybrid Tracking Loop (iPhone IMU Gyroscope + Visual Optical Flow + Periodic Edge-Lock)
  // Keeps the virtual 3D part locked onto the physical part while moving the camera in Step 3
  useEffect(() => {
    const tracker = hybridTrackerRef.current;
    if (!tracker) return;

    if (guidedStep !== 'step3-inspect' || backdropMode !== 'camera' || Boolean(frozenFrameUrl)) {
      tracker.stop();
      return;
    }

    tracker.start(imuGrantedRef.current);

    let cancelled = false;
    let rafId = 0;
    let lastFrameTs = 0;
    let lastHudUpdateTs = 0;
    let lastEdgeLockTs = performance.now();

    const tick = (now: number) => {
      if (cancelled) return;

      // Run visual + IMU fusion at ~30 fps for smooth, low-heat tracking on iPhone Safari
      if (now - lastFrameTs >= 32) {
        lastFrameTs = now;
        const { element, fitMode } = getVisualSource();

        if (element) {
          const roi = viewportRef.current?.getProjectedCadBoundsNorm() ?? {
            minX: 0.2,
            minY: 0.2,
            maxX: 0.8,
            maxY: 0.8,
          };

          const delta = tracker.step(
            element,
            window.innerWidth,
            window.innerHeight,
            fitMode,
            roi,
            VIEWPORT_FOV_DEG
          );

          viewportRef.current?.applyLiveTrackDelta(delta);

          // Gentle periodic Edge-Lock drift killer while camera motion is steady
          if (
            delta.status === 'locked' &&
            now - lastEdgeLockTs >= 550 &&
            Math.abs(delta.dxPx) < 6 &&
            Math.abs(delta.dyPx) < 6
          ) {
            lastEdgeLockTs = now;
            const samples = viewportRef.current?.getProjectedCadEdgeSamples() ?? [];
            if (samples.length >= 12) {
              const field = extractCameraEdgeField(
                element,
                window.innerWidth,
                window.innerHeight,
                fitMode
              );
              if (field) {
                const snap = optimizeEdgeSnapTransform(field, samples, true);
                if (snap.improved && snap.scoreAfter - snap.scoreBefore >= 4) {
                  // Damped 30% pull so edges stay locked without sudden jumps
                  viewportRef.current?.applyScreenEdgeSnapDelta(
                    snap.dxPx * 0.3,
                    snap.dyPx * 0.3,
                    snap.dAngleRad * 0.3,
                    1 + (snap.scaleFactor - 1) * 0.3
                  );
                }
              }
            }
          }

          // Throttle React HUD badge updates to ~4 Hz
          if (now - lastHudUpdateTs >= 250) {
            lastHudUpdateTs = now;
            setLiveTrackStatus(delta.status);
            setLiveTrackPoints(delta.trackedPoints);
            setLiveTrackImu(delta.imuActive);
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      tracker.stop();
    };
  }, [guidedStep, backdropMode, frozenFrameUrl, getVisualSource]);

  // Keyboard shortcuts: H hides/shows dock, L toggles lock
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((prev) => !prev);
      } else if (e.key === 'l' || e.key === 'L') {
        setLocked((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Cleanup uploaded photo object URL & timers on unmount
  useEffect(() => {
    return () => {
      if (uploadedPhotoUrl) URL.revokeObjectURL(uploadedPhotoUrl);
      if (detectTimerRef.current) window.clearTimeout(detectTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (missTapTimerRef.current) window.clearTimeout(missTapTimerRef.current);
    };
  }, [uploadedPhotoUrl]);

  const handleImportFile = useCallback(
    async (file: File, unit: CadUnit) => {
      setImportError(null);
      const format = detectCadFormat(file.name);
      if (!format || format === 'procedural') {
        setImportError(
          'Formato não suportado. Exporte do SolidWorks em .STL, .OBJ ou .GLB/.GLTF.'
        );
        return;
      }

      setImporting(true);
      try {
        const buffer = await (typeof file.arrayBuffer === 'function'
          ? file.arrayBuffer()
          : new Promise<ArrayBuffer>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(reader.result as ArrayBuffer);
              reader.onerror = () => reject(new Error('Falha ao ler o arquivo no dispositivo.'));
              reader.readAsArrayBuffer(file);
            }));

        const parsed = await parseCadBuffer(buffer, format, unit);
        const { unit: effectiveUnit, autoConvertedFromMeters } = resolveEffectiveCadUnit(
          format,
          unit,
          parsed.rawSize
        );
        const metric = prepareMetricCadGroup(parsed.group, effectiveUnit, false);
        const cleanName = file.name.replace(/\.[^.]+$/, '');
        const record: StoredCadPart = {
          id: `cad-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: cleanName,
          subtitle: `Exportado (${format.toUpperCase()}) · ${parsed.triangleCount.toLocaleString('pt-BR')} triângulos`,
          format,
          unit: effectiveUnit,
          dimensionsMm: metric.dimensionsMm,
          triangleCount: parsed.triangleCount,
          createdAt: Date.now(),
          fileSizeBytes: file.size,
          buffer,
        };

        let savedToLibrary = true;
        try {
          await saveImportedPart(record);
          const updatedList = await listSavedParts();
          setSavedParts(updatedList);
        } catch {
          savedToLibrary = false;
        }

        const { buffer: _b, ...meta } = record;
        setDimensionsMm(metric.dimensionsMm);
        setActivePart(meta);
        setModelGroup(metric.metricGroup);
        setSectionCut(DEFAULT_SECTION_CUT);
        setLocked(false);
        reset3PtState();
        setLibraryOpen(false);
        // Immediately launch Guided Step 1 when camera or photo is active so the user is guided right away
        if (backdropMode === 'camera' || (backdropMode === 'photo' && uploadedPhotoUrl)) {
          setGuidedStep('step1-select');
        }
        showToast(
          autoConvertedFromMeters
            ? `GLB em metros convertido (${metric.dimensionsMm.x} × ${metric.dimensionsMm.y} × ${metric.dimensionsMm.z} mm)`
            : savedToLibrary
              ? `Peça "${cleanName}" carregada`
              : `Peça "${cleanName}" carregada (somente nesta sessão)`
        );
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Não foi possível ler o arquivo 3D. Verifique se o arquivo está íntegro.';
        setImportError(msg);
      } finally {
        setImporting(false);
      }
    },
    [reset3PtState, showToast, backdropMode, uploadedPhotoUrl]
  );

  const handleDeletePart = useCallback(
    async (id: string) => {
      await deleteSavedPart(id);
      const updated = await listSavedParts();
      setSavedParts(updated);
      if (activePart?.id === id) {
        clearActivePart();
      }
      showToast('Peça removida da memória local');
    },
    [activePart?.id, clearActivePart, showToast]
  );

  const handleChangeActivePartUnit = useCallback(
    async (newUnit: CadUnit) => {
      if (!activePart || activePart.format === 'procedural') return;
      const stored = await getSavedPart(activePart.id);
      if (!stored?.buffer) return;

      const parsed = await parseCadBuffer(
        stored.buffer,
        activePart.format as Exclude<CadPartMetadata['format'], 'procedural'>,
        newUnit
      );
      const metric = prepareMetricCadGroup(parsed.group, newUnit, false);
      await updatePartUnitInDb(activePart.id, newUnit, metric.dimensionsMm);

      const updatedMeta: CadPartMetadata = {
        ...activePart,
        unit: newUnit,
        dimensionsMm: metric.dimensionsMm,
      };
      setActivePart(updatedMeta);
      setModelGroup(metric.metricGroup);
      setDimensionsMm(metric.dimensionsMm);
      reset3PtState();
      setSavedParts(await listSavedParts());
      showToast(`Unidade ajustada para ${newUnit}`);
    },
    [activePart, reset3PtState, showToast]
  );

  const handleToggleExample = useCallback(() => {
    if (activePart?.format === 'procedural') {
      clearActivePart();
      showToast('Peça exemplo ocultada');
      return;
    }
    setImportError(null);
    setSectionCut(DEFAULT_SECTION_CUT);
    setLocked(false);
    void activatePartRecord(BUILTIN_PARTS[0]);
    viewportRef.current?.resetAlignment();
    showToast(`Exemplo "${BUILTIN_PARTS[0].name}" ativado`);
  }, [activePart?.format, activatePartRecord, clearActivePart, showToast]);

  // --- Stage 2: 3-Point Rigid Alignment Wizard Handlers ---
  const handleStartAlign3Pt = useCallback(() => {
    if (!activePart) return;
    if (alignStep !== 'idle') {
      viewportRef.current?.restoreMarkerPoseAfterStep1();
      setAlignStep('idle');
      setStlPins([]);
      setRealScreenPoints([]);
      setStep1Snapshot(null);
      setStep2GhostVisible(false);
      return;
    }
    setTwoPointActive(false);
    setSilhouetteActive(false);
    setSilhouetteSnapSummary(null);
    setCompareVisualOverride('normal');
    setLocked(false);
    setRigidAlignment(null);
    setFineAdjust(ZERO_FINE_ADJUST);
    setStlPins([]);
    setRealScreenPoints([]);
    setStep1Snapshot(null);
    setStep2GhostVisible(false);
    setStlMissTapHint(false);
    setHeightRefMode('auto');
    autoFrozeForStep2Ref.current = false;
    viewportRef.current?.enterStep1InspectionPose();
    setAlignStep('step1-stl');
  }, [activePart, alignStep]);

  const handleStlMissTap = useCallback(() => {
    setStlMissTapHint(true);
    if (missTapTimerRef.current) window.clearTimeout(missTapTimerRef.current);
    missTapTimerRef.current = window.setTimeout(() => setStlMissTapHint(false), 2600);
  }, []);

  const handleStlPointPicked = useCallback(
    (pointMm: Vec3Mm) => {
      if (alignStep !== 'step1-stl') return;
      setStlMissTapHint(false);
      setStlPins((prev) => {
        if (prev.length >= 4) return prev;
        return [...prev, pointMm];
      });
    },
    [alignStep]
  );

  const handleProceedToStep2 = useCallback(() => {
    if (alignStep !== 'step1-stl' || stlPins.length !== 4) return;
    const snap = viewportRef.current?.captureStep1Snapshot(stlPins) ?? null;
    setStep1Snapshot(snap);
    if (aruco.detected) {
      viewportRef.current?.restoreMarkerPoseAfterStep1();
    }
    setStep2GhostVisible(false);
    setRealScreenPoints([]);
    setAlignStep('step2-real');
  }, [alignStep, stlPins, aruco.detected]);

  const handleConfirmRealPoint = useCallback(
    (clientX: number, clientY: number) => {
      if (alignStep !== 'step2-real' || stlPins.length !== 4) return;

      const zRefMm = computeReferenceHeightMm(stlPins, dimensionsMm.z, heightRefMode);

      if (aruco.detected) {
        const hitCheck = viewportRef.current?.raycastMarkerPlaneAtZ(clientX, clientY, zRefMm);
        if (!hitCheck) {
          showToast('Ponto fora do plano do marcador. Mire sobre a peça física.');
          return;
        }
      }

      setRealScreenPoints((prev) => {
        if (prev.length >= 4) return prev;
        const nextScreen = [...prev, { x: clientX, y: clientY }];

        if (nextScreen.length === 4) {
          let solved: Align3PtResult | null = null;

          if (aruco.detected) {
            const p1 = viewportRef.current?.raycastMarkerPlaneAtZ(
              nextScreen[0].x,
              nextScreen[0].y,
              zRefMm
            );
            const p2 = viewportRef.current?.raycastMarkerPlaneAtZ(
              nextScreen[1].x,
              nextScreen[1].y,
              zRefMm
            );
            const p3 = viewportRef.current?.raycastMarkerPlaneAtZ(
              nextScreen[2].x,
              nextScreen[2].y,
              zRefMm
            );
            if (!p1 || !p2 || !p3) {
              showToast('Não foi possível projetar os pontos no plano. Tente novamente.');
              return prev;
            }
            solved = solveRigidAlignment2D(
              [stlPins[0], stlPins[1], stlPins[2]],
              [p1, p2, p3],
              zRefMm
            );
          } else {
            // Exact 4-Point 6DoF SolvePnP 3D Perspective Alignment (Pitch/Yaw/Roll + X/Y/Z depth)
            const step1Quat = step1Snapshot?.viewQuat ?? new THREE.Quaternion();
            solved =
              viewportRef.current?.solveAndApplyPnP4Pt(stlPins, nextScreen, step1Quat) ?? null;

            if (!solved) {
              showToast('Escolha 4 pontos mais espaçados na peça e tente novamente.');
              return prev;
            }
          }

          setRigidAlignment(solved);
          setFineAdjust(ZERO_FINE_ADJUST);
          setAlignStep('idle');
          setStep2GhostVisible(false);
          setLocked(true);

          if (autoFrozeForStep2Ref.current) {
            setFrozenFrameUrl(null);
            autoFrozeForStep2Ref.current = false;
          }

          showToast(
            solved.rmsMm <= 2.0
              ? `Perspectiva 3D cravada (~${solved.rmsMm.toFixed(1)} mm) · Travada`
              : `Encaixada em 3D (~${solved.rmsMm.toFixed(1)} mm) · Travada`
          );
        }

        return nextScreen;
      });
    },
    [alignStep, stlPins, dimensionsMm.z, heightRefMode, aruco.detected, step1Snapshot, showToast]
  );

  const handleUndoAlignPoint = useCallback(() => {
    if (alignStep === 'step1-stl') {
      setStlPins((prev) => prev.slice(0, -1));
    } else if (alignStep === 'step2-real') {
      setRealScreenPoints((prev) => prev.slice(0, -1));
    }
  }, [alignStep]);

  const handleBackToStep1 = useCallback(() => {
    setRealScreenPoints([]);
    setStep2GhostVisible(false);
    if (autoFrozeForStep2Ref.current) {
      setFrozenFrameUrl(null);
      autoFrozeForStep2Ref.current = false;
    }
    viewportRef.current?.enterStep1InspectionPose();
    setAlignStep('step1-stl');
  }, []);

  const handleCancelWizard = useCallback(() => {
    if (alignStep === 'step1-stl') {
      viewportRef.current?.restoreMarkerPoseAfterStep1();
    }
    if (autoFrozeForStep2Ref.current) {
      setFrozenFrameUrl(null);
      autoFrozeForStep2Ref.current = false;
    }
    setAlignStep('idle');
    setStlPins([]);
    setRealScreenPoints([]);
    setStep1Snapshot(null);
    setStep2GhostVisible(false);
  }, [alignStep]);

  const handleRotateStlBase90 = useCallback(() => {
    const updatedDims = viewportRef.current?.rotateStlBase90();
    if (updatedDims) {
      setDimensionsMm(updatedDims);
      setStlPins([]);
      setActivePart((prev) => (prev ? { ...prev, dimensionsMm: updatedDims } : prev));
      showToast('Base da peça girada 90° sobre Z = 0');
    }
  }, [showToast]);

  const handleStepFineAdjust = useCallback((delta: Partial<FineAdjustOffset>) => {
    setFineAdjust((prev) => ({
      dxMm: Number((prev.dxMm + (delta.dxMm ?? 0)).toFixed(2)),
      dyMm: Number((prev.dyMm + (delta.dyMm ?? 0)).toFixed(2)),
      dzMm: Number((prev.dzMm + (delta.dzMm ?? 0)).toFixed(2)),
      dRotDeg: Number((prev.dRotDeg + (delta.dRotDeg ?? 0)).toFixed(2)),
    }));
  }, []);

  // --- Easy Check Silhouette + Edge-Snap Handlers ---
  const handleStartSilhouette = useCallback(() => {
    if (!activePart) return;
    if (alignStep !== 'idle') {
      viewportRef.current?.restoreMarkerPoseAfterStep1();
    }
    setAlignStep('idle');
    setStlPins([]);
    setRealScreenPoints([]);
    setRigidAlignment(null);
    setTwoPointActive(false);
    setSilhouetteSnapSummary(null);
    setCompareVisualOverride('normal');
    setLocked(false);
    if (backdropMode === 'camera') {
      setFrozenFrameUrl(null);
    }
    setSilhouetteLiveScore(0);
    setSilhouetteActive(true);
  }, [activePart, alignStep, backdropMode]);

  const handleSnapSilhouetteEdges = useCallback(() => {
    if (!activePart) return;
    const { element, fitMode } = getVisualSource();
    const samples = viewportRef.current?.getProjectedCadEdgeSamples() ?? [];

    // Freeze live camera right before snapping so the inspector can examine holes with zero hand shake
    if (backdropMode === 'camera' && !frozenFrameUrl) {
      freezeCurrentVideoFrame();
    }

    let snapScore = silhouetteLiveScore;
    let improved = false;

    if (element && samples.length >= 10) {
      const field = extractCameraEdgeField(
        element,
        window.innerWidth,
        window.innerHeight,
        fitMode
      );
      if (field) {
        const solved = optimizeEdgeSnapTransform(field, samples, !aruco.enabled);
        snapScore = solved.scoreAfter;
        improved = solved.improved;
        if (solved.improved) {
          viewportRef.current?.applyScreenEdgeSnapDelta(
            solved.dxPx,
            solved.dyPx,
            solved.dAngleRad,
            solved.scaleFactor
          );
        }
      }
    }

    setSilhouetteActive(false);
    setLocked(true);
    setCompareVisualOverride('normal');
    setSilhouetteSnapSummary({ score: snapScore, improved });

    showToast(
      improved && snapScore >= 42
        ? `Contorno encaixado nas bordas (${snapScore}%) · Travado`
        : 'Posição travada · Use Comparar ou Fino para conferir'
    );
  }, [
    activePart,
    getVisualSource,
    backdropMode,
    frozenFrameUrl,
    freezeCurrentVideoFrame,
    silhouetteLiveScore,
    aruco.enabled,
    showToast,
  ]);

  const handleCycleCompareMode = useCallback(() => {
    setCompareVisualOverride((prev) =>
      prev === 'normal' ? 'outline' : prev === 'outline' ? 'hidden' : 'normal'
    );
  }, []);

  // --- Blank A4 Sheet 6DoF Tracking Handlers ---
  const handleStartA4Tracking = useCallback(() => {
    if (!activePart) return;
    if (alignStep !== 'idle') {
      viewportRef.current?.restoreMarkerPoseAfterStep1();
    }
    setAlignStep('idle');
    setStlPins([]);
    setRealScreenPoints([]);
    setRigidAlignment(null);
    setTwoPointActive(false);
    setSilhouetteActive(false);
    setSilhouetteSnapSummary(null);
    setCompareVisualOverride('normal');
    setLocked(false);
    setAruco((prev) => (prev.enabled ? { ...prev, enabled: false, detected: false } : prev));
    if (backdropMode === 'bench') {
      setBackdropMode('camera');
    }
    setFrozenFrameUrl(null);
    a4TrackerRef.current?.reset();
    setA4Locked(false);
    setA4Fixed(false);
    setA4Enabled(true);
  }, [activePart, alignStep, backdropMode]);

  const handleExitA4Tracking = useCallback(() => {
    setA4Enabled(false);
    setA4Locked(false);
    setA4Fixed(false);
    a4TrackerRef.current?.reset();
    a4OverlayRef.current?.drawCorners(null);
  }, []);

  const handleChangeA4FitMode = useCallback(
    (mode: A4FitMode) => {
      if (mode === 'free' && a4FitMode !== 'free') {
        // Seed free offset from the previous auto-fit position so the STL never jumps when entering Livre
        if (a4FitMode === 'corner') {
          setA4FreeOffset({
            xMm: Number((-A4_HALF_LONG_MM + dimensionsMm.x * 0.5).toFixed(1)),
            yMm: Number((A4_HALF_SHORT_MM - dimensionsMm.y * 0.5).toFixed(1)),
            rotZRad: 0,
          });
        } else {
          setA4FreeOffset(ZERO_A4_FREE_OFFSET);
        }
      }
      setA4FitMode(mode);
    },
    [a4FitMode, dimensionsMm.x, dimensionsMm.y]
  );

  const handleToggleA4Fixed = useCallback(() => {
    setA4Fixed((prev) => {
      const next = !prev;
      showToast(
        next ? 'Peça fixada em 1:1 na Folha A4 · Mova o celular livremente' : 'Posição destravada para ajuste'
      );
      return next;
    });
  }, [showToast]);

  const handleRotateA4180 = useCallback(() => {
    const flipped = a4TrackerRef.current?.rotate180();
    if (flipped && flipped.positionMm && flipped.quaternion) {
      viewportRef.current?.setA4AnchorPose(flipped.positionMm, flipped.quaternion, true);
      a4OverlayRef.current?.drawCorners(flipped.cornersViewportPx);
    }
    showToast('Referência da folha A4 girada 180°');
  }, [showToast]);

  const handleNudgeA4FreeRotZ = useCallback((deltaDeg: number) => {
    setA4FreeOffset((prev) => ({
      ...prev,
      rotZRad: prev.rotZRad + THREE.MathUtils.degToRad(deltaDeg),
    }));
  }, []);

  // --- Intuitive 3-Step Guided Inspection Wizard Handlers ---
  const handleStartGuidedInspect = useCallback(() => {
    if (!activePart) return;
    if (alignStep !== 'idle') {
      viewportRef.current?.restoreMarkerPoseAfterStep1();
    }
    setAlignStep('idle');
    setStlPins([]);
    setRealScreenPoints([]);
    setRigidAlignment(null);
    setTwoPointActive(false);
    setSilhouetteActive(false);
    setSilhouetteSnapSummary(null);
    setA4Enabled(false);
    setA4Locked(false);
    setA4Fixed(false);
    a4OverlayRef.current?.drawCorners(null);
    setLocked(false);
    setCompareVisualOverride('normal');
    if (backdropMode === 'bench') {
      setBackdropMode('camera');
    }
    setFrozenFrameUrl(null);
    setSelectedObject(null);
    setGuidedStep('step1-select');
  }, [activePart, alignStep, backdropMode]);

  const handleConfirmGuidedObject = useCallback(
    (obj: DetectedObjectCandidate) => {
      // Keep camera LIVE so the user can align and move around the real physical part
      setSelectedObject(obj);
      setCompareVisualOverride('normal');
      setLocked(false);
      setDragMode('move');
      setGuidedStep('step2-overlay');

      // Run Multi-View Geometry Auto-Fit (matches best 3D face, orientation, scale & physical edges)
      const { element, fitMode } = getVisualSource();
      const edgeField = element
        ? extractCameraEdgeField(element, window.innerWidth, window.innerHeight, fitMode)
        : null;

      const fit = viewportRef.current?.autoFitGeometryToBox(
        obj.centerX,
        obj.centerY,
        obj.width,
        obj.height,
        edgeField,
        obj.silhouetteMask
      );

      if (fit) {
        setAutoFitInfo(fit);
        showToast(`Auto-encaixe: ${fit.label} (${fit.score}%) — ajuste fino ou toque em Fixar Ao Vivo`);
      } else {
        setAutoFitInfo(null);
        viewportRef.current?.alignToViewportRect(obj.centerX, obj.centerY, obj.width, obj.height);
        showToast('Modelo 3D posicionado — escolha o lado ou toque em Fixar Ao Vivo');
      }
    },
    [getVisualSource, showToast]
  );

  const handleGuidedAutoEdgeSnap = useCallback(() => {
    if (!activePart) return;
    const { element, fitMode } = getVisualSource();
    const samples = viewportRef.current?.getProjectedCadEdgeSamples() ?? [];
    if (!element || samples.length < 10) {
      showToast('Ajuste a posição com o dedo para aproximar as bordas');
      return;
    }
    const field = extractCameraEdgeField(
      element,
      window.innerWidth,
      window.innerHeight,
      fitMode
    );
    if (!field) return;
    const solved = optimizeEdgeSnapTransform(field, samples, true);
    if (solved.improved) {
      viewportRef.current?.applyScreenEdgeSnapDelta(
        solved.dxPx,
        solved.dyPx,
        solved.dAngleRad,
        solved.scaleFactor
      );
      showToast(`Bordas ajustadas automaticamente (${solved.scoreAfter}%)`);
    } else {
      showToast('Já está bem alinhado — use Mover/Girar se quiser ajustar mais');
    }
  }, [activePart, getVisualSource, showToast]);

  const handleConfirmGuidedOverlay = useCallback(async () => {
    // Request iOS Safari Gyroscope/IMU permission directly inside this user tap gesture
    const granted = await requestImuPermission();
    imuGrantedRef.current = granted;

    setLocked(true);
    setCompareVisualOverride('normal');
    setLiveTrackStatus('locked');
    setLiveTrackPoints(0);
    setLiveTrackImu(granted);
    setGuidedStep('step3-inspect');
    showToast(
      granted
        ? 'Peça fixada ao vivo (Giroscópio + Câmera) — mova o iPhone para inspecionar'
        : 'Peça fixada ao vivo pela câmera — mova devagar para inspecionar'
    );
  }, [showToast]);

  const handleRelockLiveTrack = useCallback(() => {
    handleGuidedAutoEdgeSnap();
    if (hybridTrackerRef.current?.isActive()) {
      hybridTrackerRef.current.start(imuGrantedRef.current);
    }
  }, [handleGuidedAutoEdgeSnap]);

  const handleExitGuidedInspect = useCallback(() => {
    hybridTrackerRef.current?.stop();
    setGuidedStep('idle');
    setSelectedObject(null);
    setDetectedObjects([]);
    setAutoFitInfo(null);
    setCompareVisualOverride('normal');
    setLocked(false);
  }, []);

  const handleAutoAlign = useCallback(() => {
    if (!activePart) return;
    const { element, fitMode } = getVisualSource();
    if (!element) {
      showToast('Ative a câmera ou carregue uma foto para encaixe automático');
      return;
    }

    const result = detectPhysicalPartInFrame(
      element,
      window.innerWidth,
      window.innerHeight,
      fitMode
    );

    if (!result || !result.found) {
      showToast('Peça física pouco nítida. Aproxime a câmera ou ajuste manualmente.');
      return;
    }

    setDetectedRect(result);
    if (detectTimerRef.current) window.clearTimeout(detectTimerRef.current);
    detectTimerRef.current = window.setTimeout(() => setDetectedRect(null), 1800);

    viewportRef.current?.alignToViewportRect(
      result.centerX,
      result.centerY,
      result.width,
      result.height
    );
    showToast('3D encaixado sobre a peça detectada — faça o ajuste fino se precisar');
  }, [activePart, getVisualSource, showToast]);

  const handleToggleFreeze = useCallback(() => {
    if (frozenFrameUrl) {
      setFrozenFrameUrl(null);
      autoFrozeForStep2Ref.current = false;
      showToast('Câmera ao vivo retomada');
      return;
    }
    const ok = freezeCurrentVideoFrame();
    if (!ok) {
      showToast('Aguardando imagem da câmera para congelar');
      return;
    }
    autoFrozeForStep2Ref.current = false;
    showToast('Quadro congelado para mirar');
  }, [frozenFrameUrl, freezeCurrentVideoFrame, showToast]);

  const handlePickPhoto = useCallback(() => {
    photoInputRef.current?.click();
  }, []);

  const handlePhotoSelected = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (uploadedPhotoUrl) URL.revokeObjectURL(uploadedPhotoUrl);
      const nextUrl = URL.createObjectURL(file);
      setUploadedPhotoUrl(nextUrl);
      setBackdropMode('photo');
      setFrozenFrameUrl(null);
      e.target.value = '';
      showToast('Foto da peça carregada para sobreposição');
    },
    [uploadedPhotoUrl, showToast]
  );

  const handleSelectPart = useCallback(
    (part: CadPartMetadata) => {
      setImportError(null);
      setSectionCut(DEFAULT_SECTION_CUT);
      void activatePartRecord(part);
      viewportRef.current?.resetAlignment();
      showToast(`Peça "${part.name}" selecionada`);
    },
    [activatePartRecord, showToast]
  );

  const handleChangeBackdrop = useCallback((mode: BackdropMode) => {
    setBackdropMode(mode);
    setFrozenFrameUrl(null);
  }, []);

  const handleApplyTwoPointScale = useCallback(
    (pixelDistance: number, knownMm: number) => {
      viewportRef.current?.applyTwoPointScale(pixelDistance, knownMm);
      setTwoPointActive(false);
      showToast(`Escala 1:1 aplicada (${knownMm} mm)`);
    },
    [showToast]
  );

  const maxPartMm = Math.max(dimensionsMm.x, dimensionsMm.y, dimensionsMm.z, 10);
  const autoZMm = useMemo(
    () => computeReferenceHeightMm(stlPins, dimensionsMm.z, 'auto'),
    [stlPins, dimensionsMm.z]
  );
  const isExampleActive = activePart?.format === 'procedural';

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0B0E14] text-slate-100">
      {/* Hidden input for uploading or capturing a photo of the fabricated part */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handlePhotoSelected}
      />

      {/* Layer 1: Camera Feed / Frozen Frame / Uploaded Photo / Studio Metrology Bench */}
      <CameraBackdrop
        key={cameraRetryKey}
        mode={backdropMode}
        facingMode={facingMode}
        frozenFrameUrl={frozenFrameUrl}
        uploadedPhotoUrl={uploadedPhotoUrl}
        cameraError={cameraError}
        onCameraError={setCameraError}
        onVideoRefReady={(el) => {
          videoElRef.current = el;
        }}
        onImageRefReady={(el) => {
          imageElRef.current = el;
        }}
        onPickPhoto={handlePickPhoto}
        onSwitchToBench={() => setBackdropMode('bench')}
        onRetryCamera={() => {
          setCameraError(null);
          setCameraRetryKey((k) => k + 1);
        }}
      />

      {/* Step 1 Clean Dark CAD Studio Veil (isolates 3D model cleanly from shaky camera background) */}
      {alignStep === 'step1-stl' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[5] bg-[#0B0E14]/92 pointer-events-none"
        />
      )}

      {/* Layer 2: Transparent Metric Three.js 3D CAD Overlay (1 unit = 1 mm inside markerGroup) */}
      <CadViewport
        ref={viewportRef}
        modelGroup={modelGroup}
        dimensionsMm={dimensionsMm}
        visual={visual}
        sectionCut={sectionCut}
        locked={locked}
        dragMode={dragMode}
        twoPointActive={twoPointActive}
        alignStep={alignStep}
        step2GhostVisible={step2GhostVisible}
        silhouetteActive={silhouetteActive}
        silhouetteMatched={silhouetteLiveScore >= 46}
        compareVisualOverride={guidedStep === 'step1-select' ? 'hidden' : compareVisualOverride}
        stlPins={stlPins}
        rigidAlignment={rigidAlignment}
        fineAdjust={fineAdjust}
        arucoEnabled={aruco.enabled}
        arucoDetected={aruco.detected}
        arucoSizeMm={aruco.markerSizeMm}
        a4Enabled={a4Enabled}
        a4Locked={a4Locked}
        a4FitMode={a4FitMode}
        a4Fixed={a4Fixed}
        a4FreeOffset={a4FreeOffset}
        onChangeA4FreeOffset={setA4FreeOffset}
        onScaleChange={setScale}
        onStlPointPicked={handleStlPointPicked}
        onStlMissTap={handleStlMissTap}
        onInteractingChange={setIsViewportInteracting}
      />

      {/* Step 2 Precision 3x Magnifier Loupe Overlay */}
      <PrecisionLoupe
        active={alignStep === 'step2-real'}
        activePointNumber={Math.min(4, realScreenPoints.length + 1)}
        confirmedScreenPoints={realScreenPoints}
        getVisualSource={getVisualSource}
        onConfirmPoint={handleConfirmRealPoint}
      />

      {/* Brief auto-align detection box highlight */}
      {detectedRect && (
        <div
          className="pointer-events-none fixed z-20 border-2 border-cyan-400 rounded-xl transition-opacity duration-300"
          style={{
            left: `${detectedRect.minX * 100}%`,
            top: `${detectedRect.minY * 100}%`,
            width: `${detectedRect.width * 100}%`,
            height: `${detectedRect.height * 100}%`,
          }}
        >
          <span className="absolute -top-6 left-0 bg-[#0B0E14]/90 border border-cyan-500/50 text-cyan-300 text-[11px] font-medium px-2 py-0.5 rounded-md whitespace-nowrap">
            Peça detectada
          </span>
        </div>
      )}

      {/* Clean center prompt when no 3D part is loaded yet */}
      {!activePart && !(backdropMode === 'photo' && !uploadedPhotoUrl) && (
        <div className="fixed inset-0 z-20 flex items-center justify-center pointer-events-none px-4">
          <div className="pointer-events-auto bg-[#111622]/92 border border-[#242C3D] rounded-2xl px-5 py-4 max-w-sm w-full text-center shadow-2xl">
            <h1 className="text-sm font-semibold text-slate-100">Nenhuma peça 3D carregada</h1>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              Importe seu arquivo do SolidWorks (.STL, .OBJ ou .GLB) para sobrepor na câmera ou ative o exemplo.
            </p>
            <div className="mt-3.5 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setImportError(null);
                  setLibraryOpen(true);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Importar 3D</span>
              </button>
              <button
                type="button"
                onClick={handleToggleExample}
                className="min-h-[42px] px-4 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Box className="w-3.5 h-3.5" />
                <span>Ativar Exemplo</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="mt-3 inline-flex items-center gap-1.5 text-xs text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Como funciona? (Ver guia rápido)</span>
            </button>
          </div>
        </div>
      )}

      {/* Subtle center alignment reticle */}
      {activePart &&
        alignStep === 'idle' &&
        !silhouetteActive &&
        !a4Enabled &&
        guidedStep === 'idle' && (
        <div className="pointer-events-none fixed inset-0 z-15 flex items-center justify-center">
          <div className="w-6 h-6 relative opacity-30">
            <span className="absolute left-1/2 top-0 bottom-0 w-px bg-cyan-300 -translate-x-1/2" />
            <span className="absolute top-1/2 left-0 right-0 h-px bg-cyan-300 -translate-y-1/2" />
          </div>
        </div>
      )}

      {/* Layer 3: Compact Top Bar */}
      <TopBar
        activePart={activePart}
        backdropMode={backdropMode}
        onChangeBackdrop={handleChangeBackdrop}
        onOpenLibrary={() => {
          setImportError(null);
          setLibraryOpen(true);
        }}
        onOpenGuide={() => setGuideOpen(true)}
      />

      {/* Easy Check Silhouette Mode HUD + Post-Snap Optical Comparator Strip */}
      <SilhouetteHud
        active={silhouetteActive && alignStep === 'idle'}
        isInteracting={isViewportInteracting}
        liveScore={silhouetteLiveScore}
        matched={silhouetteLiveScore >= 46}
        isFrozen={Boolean(frozenFrameUrl)}
        canFreezeCamera={backdropMode === 'camera'}
        onSelectViewPreset={(preset: ViewPreset) => {
          viewportRef.current?.setViewPreset(preset);
        }}
        onRoll90={() =>
          viewportRef.current?.nudgeRotation(0, 0, THREE.MathUtils.degToRad(-90))
        }
        onSnapNow={handleSnapSilhouetteEdges}
        onToggleFreeze={handleToggleFreeze}
        onExit={() => {
          setSilhouetteActive(false);
          setSilhouetteLiveScore(0);
        }}
        snapSummary={alignStep === 'idle' && !rigidAlignment ? silhouetteSnapSummary : null}
        compareMode={compareVisualOverride}
        onCycleCompareMode={handleCycleCompareMode}
        onNudgePosition={(dx, dy) => viewportRef.current?.nudgePosition(dx, dy)}
        onNudgeRoll={(deg) =>
          viewportRef.current?.nudgeRotation(0, 0, THREE.MathUtils.degToRad(deg))
        }
        onNudgeScale={(factor) => viewportRef.current?.setScaleValue(scale * factor)}
        onRestartSilhouette={handleStartSilhouette}
        onClearSnapSummary={() => {
          setSilhouetteSnapSummary(null);
          setCompareVisualOverride('normal');
        }}
      />

      {/* Stage 2 Guided 3-Point Wizard HUD + PiP Reference + Post-Alignment RMS Badge & Retractable Fine Adjust */}
      <Align3PtHud
        step={alignStep}
        stlCount={stlPins.length}
        realCount={realScreenPoints.length}
        missTapHint={stlMissTapHint}
        step1Snapshot={step1Snapshot}
        step2GhostVisible={step2GhostVisible}
        onToggleStep2Ghost={() => setStep2GhostVisible((v) => !v)}
        onProceedToStep2={handleProceedToStep2}
        autoZMm={autoZMm}
        partHeightMm={dimensionsMm.z}
        heightRefMode={heightRefMode}
        onChangeHeightRefMode={setHeightRefMode}
        isFrozen={Boolean(frozenFrameUrl)}
        canFreezeCamera={backdropMode === 'camera'}
        onToggleFreeze={handleToggleFreeze}
        arucoDetected={aruco.detected}
        onUndoPoint={handleUndoAlignPoint}
        onBackToStep1={handleBackToStep1}
        onRotateBase90={handleRotateStlBase90}
        onCancelWizard={handleCancelWizard}
        result={rigidAlignment}
        fineAdjust={fineAdjust}
        onStepFineAdjust={handleStepFineAdjust}
        onResetFineAdjust={() => setFineAdjust(ZERO_FINE_ADJUST)}
        onRedo3Points={handleStartAlign3Pt}
        onClearAlignmentResult={() => setRigidAlignment(null)}
      />

      {/* Optional 2-Point 1:1 Scale Calibration Overlay */}
      <TwoPointScaleOverlay
        active={twoPointActive}
        defaultKnownMm={maxPartMm}
        onApply={handleApplyTwoPointScale}
        onCancel={() => setTwoPointActive(false)}
      />

      {/* Blank A4 Sheet 6DoF Tracking HUD + 2D Green Corner Outline Overlay */}
      <A4TrackingHud
        ref={a4OverlayRef}
        active={a4Enabled && alignStep === 'idle'}
        locked={a4Locked}
        fitMode={a4FitMode}
        fixed={a4Fixed}
        isInteracting={isViewportInteracting}
        hasPart={Boolean(activePart)}
        onChangeFitMode={handleChangeA4FitMode}
        onToggleFixed={handleToggleA4Fixed}
        onRotate180={handleRotateA4180}
        onNudgeFreeRotZ={handleNudgeA4FreeRotZ}
        onResetFreeOffset={() => setA4FreeOffset(ZERO_A4_FREE_OFFSET)}
        onExit={handleExitA4Tracking}
      />

      {/* Intuitive 3-Step Guided Inspection Wizard Overlay */}
      <GuidedInspectOverlay
        step={guidedStep}
        candidates={detectedObjects}
        selectedObject={selectedObject}
        onSelectObject={setSelectedObject}
        onConfirmObject={handleConfirmGuidedObject}
        onConfirmOverlay={handleConfirmGuidedOverlay}
        getVisualSource={getVisualSource}
        onBackToStep1={() => {
          setLocked(false);
          setSelectedObject(null);
          if (backdropMode === 'camera') setFrozenFrameUrl(null);
          setGuidedStep('step1-select');
        }}
        onBackToStep2={() => {
          setLocked(false);
          setCompareVisualOverride('normal');
          setGuidedStep('step2-overlay');
        }}
        onExit={handleExitGuidedInspect}
        canFreezeCamera={backdropMode === 'camera'}
        isFrozen={Boolean(frozenFrameUrl)}
        onToggleFreeze={handleToggleFreeze}
        isInteracting={isViewportInteracting}
        dragMode={dragMode}
        onChangeDragMode={setDragMode}
        onSelectViewPreset={(preset: ViewPreset) => {
          viewportRef.current?.setViewPreset(preset);
        }}
        onRoll90={() =>
          viewportRef.current?.nudgeRotation(0, 0, THREE.MathUtils.degToRad(-90))
        }
        onAutoEdgeSnap={handleGuidedAutoEdgeSnap}
        onStartPnP4Pt={() => {
          setGuidedStep('idle');
          handleStartAlign3Pt();
        }}
        autoFitInfo={autoFitInfo}
        liveTrackStatus={liveTrackStatus}
        liveTrackPoints={liveTrackPoints}
        liveTrackImu={liveTrackImu}
        onRelockLiveTrack={handleRelockLiveTrack}
        compareMode={compareVisualOverride}
        onChangeCompareMode={setCompareVisualOverride}
        visual={visual}
        onChangeOpacity={(opacity) => setVisual((prev) => ({ ...prev, opacity }))}
        sectionCut={sectionCut}
        onToggleSectionCut={() =>
          setSectionCut((prev) => ({ ...prev, enabled: !prev.enabled }))
        }
        onNudgePosition={(dx, dy) => viewportRef.current?.nudgePosition(dx, dy)}
        onNudgeRoll={(deg) =>
          viewportRef.current?.nudgeRotation(0, 0, THREE.MathUtils.degToRad(deg))
        }
        onNudgeScale={(factor) => viewportRef.current?.setScaleValue(scale * factor)}
      />

      {/* Quiet Toast Notification */}
      {toast &&
        alignStep === 'idle' &&
        !rigidAlignment &&
        !silhouetteActive &&
        !silhouetteSnapSummary &&
        !a4Enabled &&
        guidedStep === 'idle' && (
          <div className="fixed top-14 left-1/2 -translate-x-1/2 z-40 pointer-events-none">
            <div className="bg-[#111622] border border-[#2B354B] text-slate-100 text-xs font-medium px-3.5 py-2 rounded-xl shadow-xl whitespace-nowrap">
              {toast}
            </div>
          </div>
        )}

      {/* Layer 4: Ultra-Compact Non-Blocking Bottom Bar */}
      {alignStep === 'idle' && !silhouetteActive && !a4Enabled && guidedStep === 'idle' && (
        <BottomControlDock
          collapsed={dockCollapsed}
          onToggleCollapse={() => setDockCollapsed((c) => !c)}
          isInteracting={isViewportInteracting}
          activePart={activePart}
          isExampleActive={isExampleActive}
          onToggleExample={handleToggleExample}
          visual={visual}
          onChangeVisual={(patch) => {
            setCompareVisualOverride('normal');
            setVisual((prev) => ({ ...prev, ...patch }));
          }}
          sectionCut={sectionCut}
          onChangeSectionCut={(patch) => setSectionCut((prev) => ({ ...prev, ...patch }))}
          dragMode={dragMode}
          onChangeDragMode={(m) => {
            setDragMode(m);
            showToast(
              m === 'move'
                ? 'Arraste 1 dedo para mover a peça'
                : m === 'scale'
                  ? 'Arraste para cima/baixo para ajustar tamanho'
                  : 'Arraste 1 dedo para girar o 3D'
            );
          }}
          onAutoAlign={handleAutoAlign}
          onNudgePosition={(dx, dy) => viewportRef.current?.nudgePosition(dx, dy)}
          onNudgeRoll={(deg) =>
            viewportRef.current?.nudgeRotation(0, 0, THREE.MathUtils.degToRad(deg))
          }
          alignStep={alignStep}
          onStartGuidedInspect={handleStartGuidedInspect}
          onStartAlign3Pt={handleStartAlign3Pt}
          onStartSilhouette={handleStartSilhouette}
          onStartA4Tracking={handleStartA4Tracking}
          arucoEnabled={aruco.enabled}
          arucoDetected={aruco.detected}
          onOpenArucoModal={() => setArucoModalOpen(true)}
          locked={locked}
          onToggleLock={() => {
            setLocked((prev) => {
              const next = !prev;
              showToast(next ? 'Posição travada' : 'Posição destravada');
              return next;
            });
          }}
          scale={scale}
          onScaleSliderChange={(val) => viewportRef.current?.setScaleValue(val)}
          backdropMode={backdropMode}
          isFrozen={Boolean(frozenFrameUrl)}
          onToggleFreeze={handleToggleFreeze}
          onSwitchCameraFacing={() => {
            setFrozenFrameUrl(null);
            setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'));
          }}
          onPickPhoto={handlePickPhoto}
          onResetAlignment={() => {
            setLocked(false);
            reset3PtState();
            viewportRef.current?.resetAlignment();
            showToast('Posição centralizada');
          }}
          onSelectViewPreset={(preset: ViewPreset) => {
            viewportRef.current?.setViewPreset(preset);
          }}
          twoPointActive={twoPointActive}
          onToggleTwoPoint={() => setTwoPointActive((v) => !v)}
        />
      )}

      {/* Quick Help Guide Modal */}
      <QuickGuideModal
        open={guideOpen}
        hasPart={Boolean(activePart)}
        onClose={() => setGuideOpen(false)}
        onOpenLibrary={() => {
          setImportError(null);
          setLibraryOpen(true);
        }}
        onOpenAruco={() => setArucoModalOpen(true)}
        onStartGuidedInspect={handleStartGuidedInspect}
        onStartA4Tracking={handleStartA4Tracking}
        onStartSilhouette={handleStartSilhouette}
        onStartAlign3Pt={handleStartAlign3Pt}
      />

      {/* ArUco 6DoF Target & Printable Sheet Modal */}
      <ArucoMarkerModal
        open={arucoModalOpen}
        onClose={() => setArucoModalOpen(false)}
        enabled={aruco.enabled}
        detected={aruco.detected}
        markerSizeMm={aruco.markerSizeMm}
        onToggleEnabled={() => {
          setAruco((prev) => {
            const nextEnabled = !prev.enabled;
            showToast(
              nextEnabled ? 'Leitura ArUco 1:1 ativada' : 'Leitura ArUco desativada'
            );
            return { ...prev, enabled: nextEnabled, detected: false };
          });
        }}
        onChangeSizeMm={(sz) => setAruco((prev) => ({ ...prev, markerSizeMm: sz }))}
      />

      {/* Local SolidWorks 3D Part Library & Upload Drawer */}
      <PartLibraryDrawer
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        activePartId={activePart?.id ?? ''}
        builtinParts={BUILTIN_PARTS}
        savedParts={savedParts}
        importUnit={importUnit}
        onChangeImportUnit={setImportUnit}
        onSelectPart={handleSelectPart}
        onImportFile={handleImportFile}
        onDeletePart={handleDeletePart}
        onChangeActivePartUnit={handleChangeActivePartUnit}
        activePart={activePart}
        importing={importing}
        errorMessage={importError}
      />
    </div>
  );
}
