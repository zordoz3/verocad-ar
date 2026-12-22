import React, { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  applySilhouetteOutlineToModel,
  applyVisualConfigToModel,
  disposeObject3D,
  extractCadEdgeSamplesLocal,
  extractCadSurfaceSamplesLocal,
} from '../cad/cadMaterials';
import { solveFreehandCameraPlaneAlignment } from '../cad/rigidAlign3Pt';
import { solvePnP6DoF } from '../cad/solvePnP6DoF';
import { CameraEdgeField, ScreenSample2D } from '../vision/edgeSnap';
import { findBestGeometricFit } from '../vision/geometryAutoFit';
import { LiveTrackDelta, NormalizedRoi } from '../vision/hybridLiveTracker';
import { SegmentedSilhouetteMask } from '../vision/objectDetector';
import { A4_HALF_LONG_MM, A4_HALF_SHORT_MM } from '../vision/a4Sheet6dof';
import {
  A4FitMode,
  A4FreeOffset,
  Align3PtResult,
  Align3PtStep,
  DimensionsMm,
  FineAdjustOffset,
  ScreenPoint2D,
  SectionCutConfig,
  Vec3Mm,
  VisualConfig,
} from '../types/cad';

export type ViewPreset = 'iso' | 'front' | 'top' | 'side';
export type ViewportDragMode = 'rotate' | 'move' | 'scale';
export type CompareVisualOverride = 'normal' | 'outline' | 'hidden';

export interface Step1ReferenceSnapshot {
  imageUrl: string;
  pinsNorm: { x: number; y: number }[];
  viewQuat: THREE.Quaternion;
}

export interface CadViewportHandle {
  resetAlignment: () => void;
  setViewPreset: (preset: ViewPreset) => void;
  applyTwoPointScale: (pixelDistance: number, knownMm: number) => void;
  setScaleValue: (nextScale: number) => void;
  nudgeRotation: (dxRad: number, dyRad: number, dzRad?: number) => void;
  nudgePosition: (dxNorm: number, dyNorm: number) => void;
  alignToViewportRect: (
    centerXNorm: number,
    centerYNorm: number,
    widthNorm: number,
    heightNorm: number
  ) => void;
  /** Updates markerGroup 6DoF pose directly from ArUco tracking in exact millimeters */
  setArucoMarkerPose: (positionMm: THREE.Vector3, quaternion: THREE.Quaternion, immediate?: boolean) => void;
  /** Updates a4AnchorGroup 6DoF pose directly from A4 sheet homography in exact mm (Lerp/Slerp 0.25) */
  setA4AnchorPose: (positionMm: THREE.Vector3, quaternion: THREE.Quaternion, immediate?: boolean) => void;
  /** Raycasts screen (clientX, clientY) against plane Z = zRefMm in markerGroup local space */
  raycastMarkerPlaneAtZ: (clientX: number, clientY: number, zRefMm: number) => Vec3Mm | null;
  /** Saves current markerGroup pose before entering Step 1 STL inspection, or restores it for Step 2 */
  enterStep1InspectionPose: () => void;
  restoreMarkerPoseAfterStep1: () => void;
  /** Captures a crisp PiP thumbnail + normalized pin coords from the current Step 1 3D view */
  captureStep1Snapshot: (pins: Vec3Mm[]) => Step1ReferenceSnapshot | null;
  /** Solves and applies freehand (no-ArUco) 3-point alignment directly to markerGroup */
  solveAndApplyFreehand3Pt: (
    stlPins: [Vec3Mm, Vec3Mm, Vec3Mm],
    screenPts: [ScreenPoint2D, ScreenPoint2D, ScreenPoint2D],
    step1Quat: THREE.Quaternion
  ) => Align3PtResult | null;
  /** Solves and applies exact 4-point 6DoF SolvePnP 3D perspective pose directly to markerGroup */
  solveAndApplyPnP4Pt: (
    stlPins: Vec3Mm[],
    screenPts: ScreenPoint2D[],
    step1Quat: THREE.Quaternion
  ) => Align3PtResult | null;
  /** Flips STL 90° around X so SolidWorks Y-up exports lay flat on Z = 0 workbench */
  rotateStlBase90: () => DimensionsMm | null;
  /** Projects sampled 3D CAD feature-edge midpoints into screen pixel coordinates for live edge-snap */
  getProjectedCadEdgeSamples: () => ScreenSample2D[];
  /** Applies a smooth screen-space XY shift, roll angle, and fine scale from Edge-Snap */
  applyScreenEdgeSnapDelta: (
    dxPx: number,
    dyPx: number,
    dAngleRad: number,
    scaleFactor: number
  ) => void;
  /** Evaluates canonical 3D CAD orientations + 6DoF clean silhouette IoU/Chamfer against confirmed physical part */
  autoFitGeometryToBox: (
    centerXNorm: number,
    centerYNorm: number,
    widthNorm: number,
    heightNorm: number,
    edgeField: CameraEdgeField | null,
    silhouetteMask?: SegmentedSilhouetteMask
  ) => { score: number; label: string } | null;
  /** Applies real-time hybrid IMU gyroscope + visual optical flow delta to keep 3D locked during camera motion */
  applyLiveTrackDelta: (delta: LiveTrackDelta) => void;
  /** Returns normalized [0..1] viewport bounding box of the currently projected 3D CAD part */
  getProjectedCadBoundsNorm: () => NormalizedRoi | null;
}

export interface CadViewportProps {
  modelGroup: THREE.Group | null;
  dimensionsMm: DimensionsMm;
  visual: VisualConfig;
  sectionCut: SectionCutConfig;
  locked: boolean;
  dragMode: ViewportDragMode;
  twoPointActive: boolean;
  alignStep: Align3PtStep;
  step2GhostVisible: boolean;
  silhouetteActive: boolean;
  silhouetteMatched: boolean;
  compareVisualOverride: CompareVisualOverride;
  stlPins: Vec3Mm[];
  rigidAlignment: Align3PtResult | null;
  fineAdjust: FineAdjustOffset;
  arucoEnabled: boolean;
  arucoDetected: boolean;
  arucoSizeMm: number;
  a4Enabled: boolean;
  a4Locked: boolean;
  a4FitMode: A4FitMode;
  a4Fixed: boolean;
  a4FreeOffset: A4FreeOffset;
  onChangeA4FreeOffset?: (next: A4FreeOffset) => void;
  onScaleChange: (scale: number) => void;
  onStlPointPicked: (pointMm: Vec3Mm) => void;
  onStlMissTap?: () => void;
  onInteractingChange?: (interacting: boolean) => void;
}

export const VIEWPORT_FOV_DEG = 60;

// Pre-allocated math helpers outside render loop (zero GC)
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);
const _qDeltaX = new THREE.Quaternion();
const _qDeltaY = new THREE.Quaternion();
const _qDeltaZ = new THREE.Quaternion();
const _planeNormalLocal = new THREE.Vector3();
const _planePointLocal = new THREE.Vector3();
const _planeNormalWorld = new THREE.Vector3();
const _planePointWorld = new THREE.Vector3();
const _normalMat = new THREE.Matrix3();
const _cornerVec = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _mathPlane = new THREE.Plane();
const _hitWorld = new THREE.Vector3();
const _pinProj = new THREE.Vector3();

function getPresetQuaternion(preset: ViewPreset): THREE.Quaternion {
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  switch (preset) {
    case 'front':
      euler.set(-Math.PI / 2, 0, 0);
      break;
    case 'top':
      euler.set(0, 0, 0);
      break;
    case 'side':
      euler.set(-Math.PI / 2, Math.PI / 2, 0);
      break;
    case 'iso':
    default:
      euler.set(-0.72, 0.42, 0.25);
      break;
  }
  return new THREE.Quaternion().setFromEuler(euler);
}

function defaultDepthForDims(dims: DimensionsMm): number {
  const maxDim = Math.max(dims.x, dims.y, dims.z, 0.5);
  return maxDim * 2.05;
}

export const CadViewport = forwardRef<CadViewportHandle, CadViewportProps>(
  (
    {
      modelGroup,
      dimensionsMm,
      visual,
      sectionCut,
      locked,
      dragMode,
      twoPointActive,
      alignStep,
      step2GhostVisible,
      silhouetteActive,
      silhouetteMatched,
      compareVisualOverride,
      stlPins,
      rigidAlignment,
      fineAdjust,
      arucoEnabled,
      arucoDetected,
      arucoSizeMm,
      a4Enabled,
      a4Locked,
      a4FitMode,
      a4Fixed,
      a4FreeOffset,
      onChangeA4FreeOffset,
      onScaleChange,
      onStlPointPicked,
      onStlMissTap,
      onInteractingChange,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const pinLabelRefs = useRef<(HTMLDivElement | null)[]>([null, null, null, null]);

    // Keep latest props in refs so WebGL lifecycle never tears down on UI state changes
    const lockedRef = useRef(locked);
    const dragModeRef = useRef(dragMode);
    const twoPointRef = useRef(twoPointActive);
    const alignStepRef = useRef(alignStep);
    const step2GhostRef = useRef(step2GhostVisible);
    const silhouetteActiveRef = useRef(silhouetteActive);
    const stlPinsRef = useRef(stlPins);
    const visualRef = useRef(visual);
    const sectionRef = useRef(sectionCut);
    const dimsRef = useRef(dimensionsMm);
    const arucoEnabledRef = useRef(arucoEnabled);
    const arucoDetectedRef = useRef(arucoDetected);
    const a4EnabledRef = useRef(a4Enabled);
    const a4LockedRef = useRef(a4Locked);
    const a4FitModeRef = useRef(a4FitMode);
    const a4FixedRef = useRef(a4Fixed);
    const a4FreeOffsetRef = useRef(a4FreeOffset);
    const onChangeA4FreeOffsetRef = useRef(onChangeA4FreeOffset);
    const onScaleChangeRef = useRef(onScaleChange);
    const onStlPointPickedRef = useRef(onStlPointPicked);
    const onStlMissTapRef = useRef(onStlMissTap);
    const onInteractingChangeRef = useRef(onInteractingChange);

    lockedRef.current = locked;
    dragModeRef.current = dragMode;
    twoPointRef.current = twoPointActive;
    alignStepRef.current = alignStep;
    step2GhostRef.current = step2GhostVisible;
    silhouetteActiveRef.current = silhouetteActive;
    stlPinsRef.current = stlPins;
    visualRef.current = visual;
    sectionRef.current = sectionCut;
    dimsRef.current = dimensionsMm;
    arucoEnabledRef.current = arucoEnabled;
    arucoDetectedRef.current = arucoDetected;
    a4EnabledRef.current = a4Enabled;
    a4LockedRef.current = a4Locked;
    a4FitModeRef.current = a4FitMode;
    a4FixedRef.current = a4Fixed;
    a4FreeOffsetRef.current = a4FreeOffset;
    onChangeA4FreeOffsetRef.current = onChangeA4FreeOffset;
    onScaleChangeRef.current = onScaleChange;
    onStlPointPickedRef.current = onStlPointPicked;
    onStlMissTapRef.current = onStlMissTap;
    onInteractingChangeRef.current = onInteractingChange;

    const engineRef = useRef<{
      renderer: THREE.WebGLRenderer;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      markerGroup: THREE.Group;
      a4AnchorGroup: THREE.Group;
      stlHolder: THREE.Group;
      pinGroup: THREE.Group;
      arucoFrame: THREE.LineSegments;
      arucoAxes: THREE.AxesHelper;
      sectionGuide: THREE.LineSegments;
      clipPlane: THREE.Plane;
      activeModel: THREE.Group | null;
      edgeSamplesLocal: THREE.Vector3[];
      surfaceSamplesLocal: THREE.Vector3[];
      requestRender: () => void;
      targetQuat: THREE.Quaternion;
      currentQuat: THREE.Quaternion;
      targetScale: number;
      currentScale: number;
      targetPos: THREE.Vector3;
      currentPos: THREE.Vector3;
      a4CurrentPos: THREE.Vector3;
      a4CurrentQuat: THREE.Quaternion;
      a4HasPose: boolean;
      savedPreStep1Pose: {
        pos: THREE.Vector3;
        quat: THREE.Quaternion;
        scale: number;
      } | null;
      freehandBasePose: {
        pos: THREE.Vector3;
        quat: THREE.Quaternion;
      } | null;
      animatingTransition: boolean;
      updateClipPlane: () => void;
      updatePinLabels: () => void;
    } | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        resetAlignment() {
          const eng = engineRef.current;
          if (!eng) return;
          eng.freehandBasePose = null;
          const depth = defaultDepthForDims(dimsRef.current);
          eng.targetQuat.copy(getPresetQuaternion('iso'));
          eng.targetScale = 1.0;
          eng.targetPos.set(0, 0, -depth);
          eng.animatingTransition = true;
          onScaleChangeRef.current(1.0);
          eng.requestRender();
        },
        setViewPreset(preset: ViewPreset) {
          const eng = engineRef.current;
          if (!eng) return;
          eng.targetQuat.copy(getPresetQuaternion(preset));
          eng.animatingTransition = true;
          eng.requestRender();
        },
        setScaleValue(nextScale: number) {
          const eng = engineRef.current;
          if (!eng) return;
          const clamped = THREE.MathUtils.clamp(nextScale, 0.15, 5.0);
          eng.targetScale = clamped;
          eng.currentScale = clamped;
          eng.markerGroup.scale.setScalar(clamped);
          eng.updateClipPlane();
          onScaleChangeRef.current(clamped);
          eng.requestRender();
        },
        nudgeRotation(dxRad: number, dyRad: number, dzRad = 0) {
          const eng = engineRef.current;
          if (!eng) return;
          eng.animatingTransition = false;
          if (dyRad !== 0) {
            _qDeltaY.setFromAxisAngle(_axisY, dyRad);
            eng.currentQuat.premultiply(_qDeltaY);
          }
          if (dxRad !== 0) {
            _qDeltaX.setFromAxisAngle(_axisX, dxRad);
            eng.currentQuat.premultiply(_qDeltaX);
          }
          if (dzRad !== 0) {
            _qDeltaZ.setFromAxisAngle(_axisZ, dzRad);
            eng.currentQuat.premultiply(_qDeltaZ);
          }
          eng.targetQuat.copy(eng.currentQuat);
          eng.markerGroup.quaternion.copy(eng.currentQuat);
          eng.updateClipPlane();
          eng.requestRender();
        },
        nudgePosition(dxNorm: number, dyNorm: number) {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container) return;
          const depth = Math.max(80, Math.abs(eng.currentPos.z));
          const aspect = Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1);
          const visibleWorldH = 2 * depth * Math.tan(THREE.MathUtils.degToRad(VIEWPORT_FOV_DEG / 2));
          const visibleWorldW = visibleWorldH * aspect;

          eng.animatingTransition = false;
          eng.currentPos.x += dxNorm * visibleWorldW;
          eng.currentPos.y -= dyNorm * visibleWorldH;
          eng.targetPos.copy(eng.currentPos);
          eng.markerGroup.position.copy(eng.currentPos);
          eng.updateClipPlane();
          eng.requestRender();
        },
        alignToViewportRect(
          centerXNorm: number,
          centerYNorm: number,
          widthNorm: number,
          heightNorm: number
        ) {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container) return;

          const depth = Math.max(80, Math.abs(eng.currentPos.z));
          const aspect = Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1);
          const visibleWorldH = 2 * depth * Math.tan(THREE.MathUtils.degToRad(VIEWPORT_FOV_DEG / 2));
          const visibleWorldW = visibleWorldH * aspect;

          const worldX = (centerXNorm - 0.5) * visibleWorldW;
          const worldY = (0.5 - centerYNorm) * visibleWorldH;

          const d = dimsRef.current;
          const hx = d.x * 0.5;
          const hy = d.y * 0.5;
          const hz = d.z;

          let minSX = Infinity;
          let maxSX = -Infinity;
          let minSY = Infinity;
          let maxSY = -Infinity;

          for (const sx of [-hx, hx]) {
            for (const sy of [-hy, hy]) {
              for (const sz of [0, hz]) {
                _cornerVec.set(sx, sy, sz).applyQuaternion(eng.currentQuat);
                _cornerVec.add(new THREE.Vector3(0, 0, -depth));
                _cornerVec.project(eng.camera);
                const u = (_cornerVec.x + 1) * 0.5;
                const v = (1 - _cornerVec.y) * 0.5;
                if (u < minSX) minSX = u;
                if (u > maxSX) maxSX = u;
                if (v < minSY) minSY = v;
                if (v > maxSY) maxSY = v;
              }
            }
          }

          const projW = Math.max(0.05, maxSX - minSX);
          const projH = Math.max(0.05, maxSY - minSY);
          const nextScale = THREE.MathUtils.clamp(
            Math.min(widthNorm / projW, heightNorm / projH) * 0.95,
            0.15,
            4.5
          );

          eng.targetPos.set(worldX, worldY, -depth);
          eng.targetScale = nextScale;
          eng.animatingTransition = true;
          onScaleChangeRef.current(nextScale);
          eng.requestRender();
        },
        applyTwoPointScale(pixelDistance: number, knownMm: number) {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container || pixelDistance < 4 || knownMm <= 0) return;

          const viewportH = Math.max(container.clientHeight, 1);
          const depth = Math.max(80, Math.abs(eng.currentPos.z));
          const visibleWorldHeight =
            2 * depth * Math.tan(THREE.MathUtils.degToRad(VIEWPORT_FOV_DEG / 2));
          const spanMmAtScaleOne = (pixelDistance / viewportH) * visibleWorldHeight;
          const exactScale = THREE.MathUtils.clamp(spanMmAtScaleOne / knownMm, 0.15, 5.0);

          eng.targetScale = exactScale;
          eng.animatingTransition = true;
          onScaleChangeRef.current(exactScale);
          eng.requestRender();
        },
        setArucoMarkerPose(
          positionMm: THREE.Vector3,
          quaternion: THREE.Quaternion,
          immediate = false
        ) {
          const eng = engineRef.current;
          if (!eng) return;
          eng.freehandBasePose = null;
          // Strict 1:1 mm scale when driven by ArUco 6DoF
          eng.targetPos.copy(positionMm);
          eng.targetQuat.copy(quaternion);
          eng.targetScale = 1.0;

          if (immediate) {
            eng.currentPos.copy(positionMm);
            eng.currentQuat.copy(quaternion);
            eng.currentScale = 1.0;
            eng.markerGroup.position.copy(eng.currentPos);
            eng.markerGroup.quaternion.copy(eng.currentQuat);
            eng.markerGroup.scale.setScalar(1.0);
            eng.animatingTransition = false;
          } else {
            // Smooth exponential tracking for jitter-free 6DoF
            eng.currentPos.lerp(positionMm, 0.35);
            eng.currentQuat.slerp(quaternion, 0.35);
            eng.currentScale = 1.0;
            eng.markerGroup.position.copy(eng.currentPos);
            eng.markerGroup.quaternion.copy(eng.currentQuat);
            eng.markerGroup.scale.setScalar(1.0);
            eng.animatingTransition = false;
          }
          onScaleChangeRef.current(1.0);
          eng.updateClipPlane();
          eng.requestRender();
        },
        setA4AnchorPose(
          positionMm: THREE.Vector3,
          quaternion: THREE.Quaternion,
          immediate = false
        ) {
          const eng = engineRef.current;
          if (!eng) return;

          if (immediate || !eng.a4HasPose) {
            eng.a4CurrentPos.copy(positionMm);
            eng.a4CurrentQuat.copy(quaternion);
            eng.a4HasPose = true;
          } else {
            // Smooth Lerp on position and Slerp on quaternion (factor 0.25)
            eng.a4CurrentPos.lerp(positionMm, 0.25);
            eng.a4CurrentQuat.slerp(quaternion, 0.25);
          }

          eng.a4AnchorGroup.position.copy(eng.a4CurrentPos);
          eng.a4AnchorGroup.quaternion.copy(eng.a4CurrentQuat);
          eng.a4AnchorGroup.scale.set(1, 1, 1);
          eng.updateClipPlane();
          eng.requestRender();
        },
        raycastMarkerPlaneAtZ(clientX: number, clientY: number, zRefMm: number): Vec3Mm | null {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container) return null;

          const rect = container.getBoundingClientRect();
          const ndcX = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
          const ndcY = -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;

          _ndc.set(ndcX, ndcY);
          _raycaster.setFromCamera(_ndc, eng.camera);

          eng.markerGroup.updateMatrixWorld(true);
          _normalMat.getNormalMatrix(eng.markerGroup.matrixWorld);
          _planeNormalLocal.set(0, 0, 1);
          _planeNormalWorld.copy(_planeNormalLocal).applyMatrix3(_normalMat).normalize();

          _planePointLocal.set(0, 0, zRefMm);
          _planePointWorld.copy(_planePointLocal).applyMatrix4(eng.markerGroup.matrixWorld);

          _mathPlane.setFromNormalAndCoplanarPoint(_planeNormalWorld, _planePointWorld);

          const hit = _raycaster.ray.intersectPlane(_mathPlane, _hitWorld);
          if (!hit) return null;

          const localPt = eng.markerGroup.worldToLocal(_hitWorld.clone());
          return {
            x: localPt.x,
            y: localPt.y,
            z: zRefMm,
          };
        },
        enterStep1InspectionPose() {
          const eng = engineRef.current;
          if (!eng) return;
          eng.freehandBasePose = null;
          eng.savedPreStep1Pose = {
            pos: eng.currentPos.clone(),
            quat: eng.currentQuat.clone(),
            scale: eng.currentScale,
          };
          const depth = defaultDepthForDims(dimsRef.current);
          eng.targetPos.set(0, 0, -depth);
          eng.targetQuat.copy(getPresetQuaternion('iso'));
          eng.targetScale = 1.0;
          eng.animatingTransition = true;
          eng.requestRender();
        },
        restoreMarkerPoseAfterStep1() {
          const eng = engineRef.current;
          if (!eng || !eng.savedPreStep1Pose) return;
          eng.targetPos.copy(eng.savedPreStep1Pose.pos);
          eng.targetQuat.copy(eng.savedPreStep1Pose.quat);
          eng.targetScale = eng.savedPreStep1Pose.scale;
          eng.currentPos.copy(eng.savedPreStep1Pose.pos);
          eng.currentQuat.copy(eng.savedPreStep1Pose.quat);
          eng.currentScale = eng.savedPreStep1Pose.scale;
          eng.markerGroup.position.copy(eng.currentPos);
          eng.markerGroup.quaternion.copy(eng.currentQuat);
          eng.markerGroup.scale.setScalar(eng.currentScale);
          eng.animatingTransition = false;
          eng.savedPreStep1Pose = null;
          eng.updateClipPlane();
          eng.requestRender();
        },
        captureStep1Snapshot(pins: Vec3Mm[]): Step1ReferenceSnapshot | null {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container || pins.length === 0) return null;

          // Ensure transforms & WebGL frame are up-to-date right before reading pixels
          eng.markerGroup.updateMatrixWorld(true);
          eng.stlHolder.updateMatrixWorld(true);
          eng.renderer.render(eng.scene, eng.camera);

          const srcCanvas = eng.renderer.domElement;
          const cw = srcCanvas.width;
          const ch = srcCanvas.height;
          if (cw === 0 || ch === 0) return null;

          // Project the 3D model's bounding box corners + pins into source canvas pixel coords
          const d = dimsRef.current;
          const hx = d.x * 0.5;
          const hy = d.y * 0.5;
          const hz = d.z;
          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;

          const expandWithLocal = (x: number, y: number, z: number) => {
            _pinProj.set(x, y, z).applyMatrix4(eng.stlHolder.matrixWorld).project(eng.camera);
            const px = (_pinProj.x * 0.5 + 0.5) * cw;
            const py = (-_pinProj.y * 0.5 + 0.5) * ch;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          };

          for (const sx of [-hx, hx]) {
            for (const sy of [-hy, hy]) {
              for (const sz of [0, hz]) {
                expandWithLocal(sx, sy, sz);
              }
            }
          }

          const pinCanvasCoords = pins.map((pt) => {
            _pinProj.set(pt.x, pt.y, pt.z).applyMatrix4(eng.stlHolder.matrixWorld).project(eng.camera);
            const px = (_pinProj.x * 0.5 + 0.5) * cw;
            const py = (-_pinProj.y * 0.5 + 0.5) * ch;
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
            return { x: px, y: py };
          });

          const span = Math.max(maxX - minX, maxY - minY, 64) * 1.28;
          const cx = (minX + maxX) * 0.5;
          const cy = (minY + maxY) * 0.5;
          const cropX = cx - span * 0.5;
          const cropY = cy - span * 0.5;

          const outSize = 240;
          const out = document.createElement('canvas');
          out.width = outSize;
          out.height = outSize;
          const ctx = out.getContext('2d');
          if (!ctx) return null;

          ctx.fillStyle = '#0B111E';
          ctx.fillRect(0, 0, outSize, outSize);
          ctx.drawImage(srcCanvas, cropX, cropY, span, span, 0, 0, outSize, outSize);

          const pinsNorm = pinCanvasCoords.map((p) => ({
            x: THREE.MathUtils.clamp((p.x - cropX) / span, 0.08, 0.92),
            y: THREE.MathUtils.clamp((p.y - cropY) / span, 0.08, 0.92),
          }));

          return {
            imageUrl: out.toDataURL('image/png'),
            pinsNorm,
            viewQuat: eng.currentQuat.clone(),
          };
        },
        solveAndApplyFreehand3Pt(
          pickedStlPins: [Vec3Mm, Vec3Mm, Vec3Mm],
          screenPts: [ScreenPoint2D, ScreenPoint2D, ScreenPoint2D],
          step1Quat: THREE.Quaternion
        ): Align3PtResult | null {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container) return null;

          const rect = container.getBoundingClientRect();
          const refDepth = 500;
          _mathPlane.set(new THREE.Vector3(0, 0, 1), refDepth); // plane z = -refDepth

          const refHits: Vec3Mm[] = [];
          for (let i = 0; i < 3; i++) {
            const ndcX = ((screenPts[i].x - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
            const ndcY = -((screenPts[i].y - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
            _ndc.set(ndcX, ndcY);
            _raycaster.setFromCamera(_ndc, eng.camera);
            if (!_raycaster.ray.intersectPlane(_mathPlane, _hitWorld)) {
              return null;
            }
            refHits.push({ x: _hitWorld.x, y: _hitWorld.y, z: _hitWorld.z });
          }

          const viewStlPts = pickedStlPins.map((p) => {
            const v = new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(step1Quat);
            return { x: v.x, y: v.y, z: v.z };
          }) as [Vec3Mm, Vec3Mm, Vec3Mm];

          const solved = solveFreehandCameraPlaneAlignment(
            viewStlPts,
            [refHits[0], refHits[1], refHits[2]],
            refDepth
          );
          if (!solved) return null;

          _qDeltaZ.setFromAxisAngle(_axisZ, solved.thetaRad);
          const finalQuat = step1Quat.clone().premultiply(_qDeltaZ);
          const finalPos = new THREE.Vector3(
            solved.worldPosMm.x,
            solved.worldPosMm.y,
            solved.worldPosMm.z
          );

          eng.savedPreStep1Pose = null;
          eng.freehandBasePose = {
            pos: finalPos.clone(),
            quat: finalQuat.clone(),
          };

          eng.currentPos.copy(finalPos);
          eng.targetPos.copy(finalPos);
          eng.currentQuat.copy(finalQuat);
          eng.targetQuat.copy(finalQuat);
          eng.currentScale = 1.0;
          eng.targetScale = 1.0;
          eng.animatingTransition = false;

          eng.markerGroup.position.copy(finalPos);
          eng.markerGroup.quaternion.copy(finalQuat);
          eng.markerGroup.scale.setScalar(1.0);
          eng.stlHolder.position.set(0, 0, 0);
          eng.stlHolder.rotation.set(0, 0, 0);
          eng.stlHolder.scale.set(1, 1, 1);

          onScaleChangeRef.current(1.0);
          eng.updateClipPlane();
          eng.requestRender();

          return {
            thetaRad: 0,
            txMm: 0,
            tyMm: 0,
            zRefMm: 0,
            rmsMm: solved.rmsMm,
            pairErrorsMm: solved.pairErrorsMm,
          };
        },
        solveAndApplyPnP4Pt(
          pickedStlPins: Vec3Mm[],
          screenPts: ScreenPoint2D[],
          step1Quat: THREE.Quaternion
        ): Align3PtResult | null {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container || pickedStlPins.length < 4 || screenPts.length < 4) return null;

          const rect = container.getBoundingClientRect();
          const localScreenPts = screenPts.map((pt) => ({
            x: pt.x - rect.left,
            y: pt.y - rect.top,
          }));

          const pnp = solvePnP6DoF({
            cadPointsMm: pickedStlPins,
            screenPointsPx: localScreenPts,
            viewportW: Math.max(rect.width, 1),
            viewportH: Math.max(rect.height, 1),
            fovDeg: VIEWPORT_FOV_DEG,
            initialViewQuat: step1Quat,
          });
          if (!pnp) return null;

          eng.savedPreStep1Pose = null;
          eng.freehandBasePose = {
            pos: pnp.positionMm.clone(),
            quat: pnp.quaternion.clone(),
          };

          eng.currentPos.copy(pnp.positionMm);
          eng.targetPos.copy(pnp.positionMm);
          eng.currentQuat.copy(pnp.quaternion);
          eng.targetQuat.copy(pnp.quaternion);
          eng.currentScale = 1.0;
          eng.targetScale = 1.0;
          eng.animatingTransition = false;

          eng.markerGroup.position.copy(pnp.positionMm);
          eng.markerGroup.quaternion.copy(pnp.quaternion);
          eng.markerGroup.scale.setScalar(1.0);
          eng.stlHolder.position.set(0, 0, 0);
          eng.stlHolder.rotation.set(0, 0, 0);
          eng.stlHolder.scale.set(1, 1, 1);

          onScaleChangeRef.current(1.0);
          eng.updateClipPlane();
          eng.requestRender();

          // Convert screen reprojection error (px) to approximate real-world millimeters at the solved 3D depth
          const viewportH = Math.max(rect.height, 1);
          const mmPerPx =
            (2 * Math.abs(pnp.positionMm.z) * Math.tan(THREE.MathUtils.degToRad(VIEWPORT_FOV_DEG * 0.5))) /
            viewportH;
          const rmsMm = Number((pnp.reprojectionRmsPx * mmPerPx).toFixed(1));
          const errsMm = pnp.pairErrorsPx.map((px) => Number((px * mmPerPx).toFixed(1)));

          return {
            thetaRad: 0,
            txMm: 0,
            tyMm: 0,
            zRefMm: 0,
            rmsMm,
            pairErrorsMm: [errsMm[0] ?? 0, errsMm[1] ?? 0, errsMm[2] ?? 0],
          };
        },
        rotateStlBase90(): DimensionsMm | null {
          const eng = engineRef.current;
          if (!eng || !eng.activeModel) return null;
          const inner = eng.activeModel.children[0];
          if (!inner) return null;

          inner.rotation.x += Math.PI / 2;
          inner.position.set(0, 0, 0);
          eng.activeModel.updateMatrixWorld(true);

          const box = new THREE.Box3().setFromObject(inner);
          const center = box.getCenter(new THREE.Vector3());
          const size = box.getSize(new THREE.Vector3());
          inner.position.set(-center.x, -center.y, -box.min.z);
          eng.edgeSamplesLocal = extractCadEdgeSamplesLocal(eng.activeModel, 210);
          eng.surfaceSamplesLocal = extractCadSurfaceSamplesLocal(eng.activeModel, 380);

          eng.updateClipPlane();
          eng.requestRender();
          return {
            x: Number(size.x.toFixed(1)),
            y: Number(size.y.toFixed(1)),
            z: Number(size.z.toFixed(1)),
          };
        },
        getProjectedCadEdgeSamples(): ScreenSample2D[] {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container || !eng.activeModel || eng.edgeSamplesLocal.length === 0) {
            return [];
          }
          const rect = container.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return [];

          eng.markerGroup.updateMatrixWorld(true);
          eng.stlHolder.updateMatrixWorld(true);

          const out: ScreenSample2D[] = [];
          const samples = eng.edgeSamplesLocal;
          for (let i = 0; i < samples.length; i++) {
            _pinProj.copy(samples[i]).applyMatrix4(eng.stlHolder.matrixWorld).project(eng.camera);
            if (_pinProj.z > -1 && _pinProj.z < 1) {
              out.push({
                x: rect.left + (_pinProj.x * 0.5 + 0.5) * rect.width,
                y: rect.top + (-_pinProj.y * 0.5 + 0.5) * rect.height,
              });
            }
          }
          return out;
        },
        applyScreenEdgeSnapDelta(
          dxPx: number,
          dyPx: number,
          dAngleRad: number,
          scaleFactor: number
        ) {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container) return;

          const h = Math.max(container.clientHeight, 1);
          const depth = Math.max(1, Math.abs(eng.currentPos.z));
          const wpp = (2 * depth * Math.tan(THREE.MathUtils.degToRad(VIEWPORT_FOV_DEG / 2))) / h;

          // Screen +Y is downward -> clockwise dAngleRad maps to -dAngleRad around Three.js +Z
          _qDeltaZ.setFromAxisAngle(_axisZ, -dAngleRad);
          eng.targetQuat.copy(eng.currentQuat).premultiply(_qDeltaZ);
          eng.targetPos.set(
            eng.currentPos.x + dxPx * wpp,
            eng.currentPos.y - dyPx * wpp,
            eng.currentPos.z
          );
          const nextScale = THREE.MathUtils.clamp(eng.currentScale * scaleFactor, 0.15, 5.0);
          eng.targetScale = nextScale;
          eng.animatingTransition = true;
          onScaleChangeRef.current(nextScale);
          eng.requestRender();
        },
        autoFitGeometryToBox(
          centerXNorm: number,
          centerYNorm: number,
          widthNorm: number,
          heightNorm: number,
          edgeField: CameraEdgeField | null,
          silhouetteMask?: SegmentedSilhouetteMask
        ): { score: number; label: string } | null {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container) return null;

          const depth = Math.max(80, Math.abs(eng.currentPos.z));
          const fit = findBestGeometricFit({
            dims: dimsRef.current,
            edgeSamplesLocal: eng.edgeSamplesLocal,
            surfaceSamplesLocal: eng.surfaceSamplesLocal,
            edgeField,
            silhouetteMask,
            camera: eng.camera,
            viewportW: Math.max(container.clientWidth, 1),
            viewportH: Math.max(container.clientHeight, 1),
            fovDeg: VIEWPORT_FOV_DEG,
            depth,
            boxCenterXNorm: centerXNorm,
            boxCenterYNorm: centerYNorm,
            boxWidthNorm: widthNorm,
            boxHeightNorm: heightNorm,
            currentQuat: eng.currentQuat,
          });

          eng.freehandBasePose = null;
          eng.targetPos.copy(fit.worldPos);
          eng.targetQuat.copy(fit.quaternion);
          eng.targetScale = fit.scale;
          eng.animatingTransition = true;
          onScaleChangeRef.current(fit.scale);
          eng.requestRender();

          return { score: fit.score, label: fit.label };
        },
        applyLiveTrackDelta(delta: LiveTrackDelta) {
          const eng = engineRef.current;
          const container = mountRef.current;
          if (!eng || !container) return;

          let changed = false;

          // 1) Apply iPhone IMU world-lock rotation around camera origin (0,0,0)
          if (delta.imuCamInvDelta) {
            eng.currentPos.applyQuaternion(delta.imuCamInvDelta);
            eng.currentQuat.premultiply(delta.imuCamInvDelta);
            changed = true;
          }

          // 2) Apply visual optical flow residual translation, roll, and scale
          const hasVisualMove =
            Math.abs(delta.dxPx) > 0.05 ||
            Math.abs(delta.dyPx) > 0.05 ||
            Math.abs(delta.dAngleRad) > 0.0005 ||
            Math.abs(delta.dScale - 1) > 0.0005;

          if (hasVisualMove) {
            const h = Math.max(container.clientHeight, 1);
            const depth = Math.max(80, Math.abs(eng.currentPos.z));
            const wpp =
              (2 * depth * Math.tan(THREE.MathUtils.degToRad(VIEWPORT_FOV_DEG / 2))) / h;

            if (Math.abs(delta.dAngleRad) > 0.0005) {
              _qDeltaZ.setFromAxisAngle(_axisZ, -delta.dAngleRad);
              eng.currentQuat.premultiply(_qDeltaZ);
            }
            eng.currentPos.x += delta.dxPx * wpp;
            eng.currentPos.y -= delta.dyPx * wpp;

            if (Math.abs(delta.dScale - 1) > 0.0005) {
              const nextScale = THREE.MathUtils.clamp(eng.currentScale * delta.dScale, 0.15, 5.0);
              eng.currentScale = nextScale;
              eng.targetScale = nextScale;
            }
            changed = true;
          }

          if (changed) {
            // Keep part in front of camera even during extreme rotation
            if (eng.currentPos.z > -40) {
              eng.currentPos.z = -40;
            }
            eng.animatingTransition = false;
            eng.targetPos.copy(eng.currentPos);
            eng.targetQuat.copy(eng.currentQuat);
            eng.markerGroup.position.copy(eng.currentPos);
            eng.markerGroup.quaternion.copy(eng.currentQuat);
            eng.markerGroup.scale.setScalar(eng.currentScale);
            eng.updateClipPlane();
            eng.requestRender();
          }
        },
        getProjectedCadBoundsNorm(): NormalizedRoi | null {
          const eng = engineRef.current;
          if (!eng || !eng.activeModel) return null;

          eng.markerGroup.updateMatrixWorld(true);
          eng.stlHolder.updateMatrixWorld(true);

          const d = dimsRef.current;
          const hx = d.x * 0.5;
          const hy = d.y * 0.5;
          const hz = d.z;

          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;

          for (const sx of [-hx, hx]) {
            for (const sy of [-hy, hy]) {
              for (const sz of [0, hz]) {
                _cornerVec
                  .set(sx, sy, sz)
                  .applyMatrix4(eng.stlHolder.matrixWorld)
                  .project(eng.camera);
                const u = (_cornerVec.x + 1) * 0.5;
                const v = (1 - _cornerVec.y) * 0.5;
                if (u < minX) minX = u;
                if (u > maxX) maxX = u;
                if (v < minY) minY = v;
                if (v > maxY) maxY = v;
              }
            }
          }

          if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
          return {
            minX: THREE.MathUtils.clamp(minX, 0.02, 0.98),
            minY: THREE.MathUtils.clamp(minY, 0.02, 0.98),
            maxX: THREE.MathUtils.clamp(maxX, 0.02, 0.98),
            maxY: THREE.MathUtils.clamp(maxY, 0.02, 0.98),
          };
        },
      }),
      []
    );

    // Mount WebGL renderer once
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = (() => {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      })();

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.localClippingEnabled = true;

      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();

      // Studio environment reflections (RoomEnvironment via PMREMGenerator)
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTex;
      pmremGenerator.dispose();

      // Balanced 3-point warm/cool industrial lighting
      const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
      keyLight.position.set(400, 600, 600);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
      rimLight.position.set(-500, -300, -400);
      scene.add(rimLight);

      // Metric PerspectiveCamera at origin (0,0,0) looking down -Z (1 unit = 1 mm)
      const camera = new THREE.PerspectiveCamera(
        VIEWPORT_FOV_DEG,
        Math.max(container.clientWidth, 1) / Math.max(container.clientHeight, 1),
        0.05,
        50000
      );
      camera.position.set(0, 0, 0);

      // markerGroup: represents manual / ArUco workbench plane (Z = 0 = table, +Z = up, 1 unit = 1 mm)
      const markerGroup = new THREE.Group();
      markerGroup.name = 'markerGroup';
      const initialQuat = getPresetQuaternion('iso');
      const initialDepth = defaultDepthForDims(dimsRef.current);
      markerGroup.position.set(0, 0, -initialDepth);
      markerGroup.quaternion.copy(initialQuat);
      scene.add(markerGroup);

      // a4AnchorGroup: 6DoF metric spatial anchor driven by blank A4 sheet homography (1 unit = 1 mm)
      const a4AnchorGroup = new THREE.Group();
      a4AnchorGroup.name = 'a4AnchorGroup';
      a4AnchorGroup.visible = false;
      scene.add(a4AnchorGroup);

      // stlHolder: holds the metric CAD part (reparented into a4AnchorGroup when A4 tracking is active)
      const stlHolder = new THREE.Group();
      stlHolder.name = 'stlHolder';
      markerGroup.add(stlHolder);

      // 3D cyan pin spheres anchored directly in stlHolder local coordinates (mm)
      const pinGroup = new THREE.Group();
      pinGroup.name = 'stlPinGroup';
      stlHolder.add(pinGroup);

      // Subtle ArUco workbench border & axes (visible when ArUco 6DoF is active)
      const arucoPlane = new THREE.PlaneGeometry(80, 80);
      const arucoEdges = new THREE.EdgesGeometry(arucoPlane);
      arucoPlane.dispose();
      const arucoFrame = new THREE.LineSegments(
        arucoEdges,
        new THREE.LineBasicMaterial({
          color: 0x10b981,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
        })
      );
      arucoFrame.visible = false;
      markerGroup.add(arucoFrame);

      const arucoAxes = new THREE.AxesHelper(45);
      arucoAxes.visible = false;
      markerGroup.add(arucoAxes);

      // Section cut visual amber frame in stlHolder local space (mm)
      const planeBox = new THREE.PlaneGeometry(1, 1);
      const planeEdges = new THREE.EdgesGeometry(planeBox);
      planeBox.dispose();
      const sectionGuide = new THREE.LineSegments(
        planeEdges,
        new THREE.LineBasicMaterial({
          color: 0xf59e0b,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
        })
      );
      sectionGuide.visible = false;
      stlHolder.add(sectionGuide);

      const clipPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);

      let frameId = 0;
      let renderBusy = false;
      let renderDirty = false;
      let lastTime = performance.now();
      let disposed = false;

      const updateClipPlane = () => {
        const sc = sectionRef.current;
        if (!sc.enabled) {
          sectionGuide.visible = false;
          return;
        }
        const d = dimsRef.current;
        const maxD = Math.max(d.x, d.y, d.z, 40) * 1.15;
        sectionGuide.scale.set(maxD, maxD, 1);
        const sign = sc.invert ? 1 : -1;

        if (sc.axis === 'x') {
          _planeNormalLocal.set(sign, 0, 0);
          _planePointLocal.set(sc.position * (d.x * 0.52), 0, d.z * 0.5);
          sectionGuide.rotation.set(0, Math.PI / 2, 0);
          sectionGuide.position.copy(_planePointLocal);
        } else if (sc.axis === 'y') {
          _planeNormalLocal.set(0, sign, 0);
          _planePointLocal.set(0, sc.position * (d.y * 0.52), d.z * 0.5);
          sectionGuide.rotation.set(Math.PI / 2, 0, 0);
          sectionGuide.position.copy(_planePointLocal);
        } else {
          _planeNormalLocal.set(0, 0, sign);
          const zMid = d.z * 0.5;
          _planePointLocal.set(0, 0, zMid + sc.position * (d.z * 0.52));
          sectionGuide.rotation.set(0, 0, 0);
          sectionGuide.position.copy(_planePointLocal);
        }

        sectionGuide.visible = true;
        stlHolder.updateMatrixWorld(true);
        _normalMat.getNormalMatrix(stlHolder.matrixWorld);
        _planeNormalWorld.copy(_planeNormalLocal).applyMatrix3(_normalMat).normalize();
        _planePointWorld.copy(_planePointLocal).applyMatrix4(stlHolder.matrixWorld);
        clipPlane.setFromNormalAndCoplanarPoint(_planeNormalWorld, _planePointWorld);
      };

      const updatePinLabels = () => {
        const pins = stlPinsRef.current;
        const w = container.clientWidth;
        const h = container.clientHeight;
        stlHolder.updateMatrixWorld(true);

        for (let i = 0; i < 3; i++) {
          const el = pinLabelRefs.current[i];
          if (!el) continue;
          const pt = pins[i];
          // Only show 3D projected pin badges during Step 1 (in Step 2 the PiP reference card shows them cleanly!)
          if (!pt || alignStepRef.current !== 'step1-stl') {
            el.style.opacity = '0';
            continue;
          }
          _pinProj.set(pt.x, pt.y, pt.z).applyMatrix4(stlHolder.matrixWorld).project(camera);
          if (_pinProj.z > 1) {
            el.style.opacity = '0';
            continue;
          }
          const sx = (_pinProj.x * 0.5 + 0.5) * w;
          const sy = (-_pinProj.y * 0.5 + 0.5) * h;
          el.style.opacity = '1';
          el.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -130%)`;
        }
      };

      const afterDraw = (cb: () => void) => {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (!gl || typeof gl.fenceSync !== 'function') {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      };

      const engineState = {
        renderer,
        scene,
        camera,
        markerGroup,
        a4AnchorGroup,
        stlHolder,
        pinGroup,
        arucoFrame,
        arucoAxes,
        sectionGuide,
        clipPlane,
        activeModel: null as THREE.Group | null,
        edgeSamplesLocal: [] as THREE.Vector3[],
        surfaceSamplesLocal: [] as THREE.Vector3[],
        requestRender: () => {},
        targetQuat: initialQuat.clone(),
        currentQuat: initialQuat.clone(),
        targetScale: 1.0,
        currentScale: 1.0,
        targetPos: new THREE.Vector3(0, 0, -initialDepth),
        currentPos: new THREE.Vector3(0, 0, -initialDepth),
        a4CurrentPos: new THREE.Vector3(0, 0, -450),
        a4CurrentQuat: new THREE.Quaternion(),
        a4HasPose: false,
        savedPreStep1Pose: null as {
          pos: THREE.Vector3;
          quat: THREE.Quaternion;
          scale: number;
        } | null,
        freehandBasePose: null as {
          pos: THREE.Vector3;
          quat: THREE.Quaternion;
        } | null,
        animatingTransition: false,
        updateClipPlane,
        updatePinLabels,
      };

      const requestRender = () => {
        if (disposed) return;
        if (renderBusy) {
          renderDirty = true;
          return;
        }
        renderBusy = true;
        frameId = requestAnimationFrame(() => {
          if (disposed) return;
          renderDirty = false;
          const now = performance.now();
          const dt = Math.min((now - lastTime) / 1000, 0.08);
          lastTime = now;

          let needsMoreFrames = false;
          if (engineState.animatingTransition) {
            const alpha = isSoftwareGl ? 1 : 1 - Math.exp(-12 * dt);
            engineState.currentQuat.slerp(engineState.targetQuat, alpha);
            engineState.currentScale = THREE.MathUtils.lerp(
              engineState.currentScale,
              engineState.targetScale,
              alpha
            );
            engineState.currentPos.lerp(engineState.targetPos, alpha);

            markerGroup.quaternion.copy(engineState.currentQuat);
            markerGroup.scale.setScalar(engineState.currentScale);
            markerGroup.position.copy(engineState.currentPos);

            const qDiff = 1 - Math.abs(engineState.currentQuat.dot(engineState.targetQuat));
            const sDiff = Math.abs(engineState.currentScale - engineState.targetScale);
            const pDiff = engineState.currentPos.distanceTo(engineState.targetPos);

            if (qDiff < 1e-4 && sDiff < 1e-3 && pDiff < 0.2) {
              engineState.currentQuat.copy(engineState.targetQuat);
              engineState.currentScale = engineState.targetScale;
              engineState.currentPos.copy(engineState.targetPos);
              markerGroup.quaternion.copy(engineState.currentQuat);
              markerGroup.scale.setScalar(engineState.currentScale);
              markerGroup.position.copy(engineState.currentPos);
              engineState.animatingTransition = false;
            } else {
              needsMoreFrames = true;
            }
          }

          updateClipPlane();
          renderer.render(scene, camera);
          updatePinLabels();

          const done = () => {
            renderBusy = false;
            if (renderDirty || needsMoreFrames) {
              requestRender();
            }
          };

          if (isSoftwareGl) {
            afterDraw(done);
          } else {
            done();
          }
        });
      };

      engineState.requestRender = requestRender;
      engineRef.current = engineState;

      // Resize observer
      const handleResize = () => {
        if (!container) return;
        const w = Math.max(container.clientWidth, 1);
        const h = Math.max(container.clientHeight, 1);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
        requestRender();
      };
      handleResize();
      const resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(container);

      const onContextLost = (e: Event) => e.preventDefault();
      const onContextRestored = () => requestRender();
      renderer.domElement.addEventListener('webglcontextlost', onContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

      // Pointer / touch gestures:
      // In Step 1 ('step1-stl'): free orbit/zoom + TAP (< 8px move) raycasts STL to capture S1, S2, S3!
      // In Step 2 ('step2-real'): PrecisionLoupe handles touch input.
      // In Idle mode: drag rotates (or pans in 'move' mode), pinch/scroll scales (when not locked/ArUco).
      const activePointers = new Map<number, { x: number; y: number }>();
      let prevPinchDist = 0;
      let prevPinchAngle = 0;
      let prevMidX = 0;
      let prevMidY = 0;
      let dragButton = 0;
      let a4DragLastLocal: THREE.Vector3 | null = null;
      let tapCandidate: { pointerId: number; startX: number; startY: number; moved: boolean } | null =
        null;

      const worldUnitsPerPixel = () => {
        const h = Math.max(container.clientHeight, 1);
        const depth = Math.max(1, Math.abs(engineState.currentPos.z));
        return (2 * depth * Math.tan(THREE.MathUtils.degToRad(VIEWPORT_FOV_DEG / 2))) / h;
      };

      // Helper to raycast screen point onto A4 anchor plane (Z = 0 in a4AnchorGroup local mm)
      const raycastA4PlaneLocal = (clientX: number, clientY: number): THREE.Vector3 | null => {
        const rect = container.getBoundingClientRect();
        const ndcX = ((clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
        const ndcY = -((clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
        _ndc.set(ndcX, ndcY);
        _raycaster.setFromCamera(_ndc, camera);
        a4AnchorGroup.updateMatrixWorld(true);
        _normalMat.getNormalMatrix(a4AnchorGroup.matrixWorld);
        _planeNormalWorld.set(0, 0, 1).applyMatrix3(_normalMat).normalize();
        _planePointWorld.set(0, 0, 0).applyMatrix4(a4AnchorGroup.matrixWorld);
        _mathPlane.setFromNormalAndCoplanarPoint(_planeNormalWorld, _planePointWorld);
        if (!_raycaster.ray.intersectPlane(_mathPlane, _hitWorld)) return null;
        return a4AnchorGroup.worldToLocal(_hitWorld.clone());
      };

      const onPointerDown = (e: PointerEvent) => {
        const step = alignStepRef.current;
        if (step === 'step2-real' || twoPointRef.current) return;
        if (a4EnabledRef.current) {
          if (a4FixedRef.current || a4FitModeRef.current !== 'free' || !a4LockedRef.current) {
            return;
          }
        } else if (step === 'idle' && lockedRef.current) {
          return;
        }

        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        dragButton = e.button;
        engineState.animatingTransition = false;

        if (step === 'idle') {
          onInteractingChangeRef.current?.(true);
        }

        if (a4EnabledRef.current && activePointers.size === 1) {
          a4DragLastLocal = raycastA4PlaneLocal(e.clientX, e.clientY);
        } else {
          a4DragLastLocal = null;
        }

        if (activePointers.size === 1 && step === 'step1-stl') {
          tapCandidate = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
          };
        } else {
          tapCandidate = null;
        }

        if (activePointers.size === 2) {
          const pts = Array.from(activePointers.values());
          prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          prevPinchAngle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
          prevMidX = (pts[0].x + pts[1].x) * 0.5;
          prevMidY = (pts[0].y + pts[1].y) * 0.5;
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        const step = alignStepRef.current;
        if (step === 'step2-real' || twoPointRef.current) return;
        if (!activePointers.has(e.pointerId)) return;

        // A4 "Livre" mode: 1-finger XY translation on A4 plane (mm), 2-finger Z rotation
        if (a4EnabledRef.current) {
          if (a4FixedRef.current || a4FitModeRef.current !== 'free' || !a4LockedRef.current) {
            return;
          }
          e.preventDefault();
          activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

          if (activePointers.size === 1) {
            const curLocal = raycastA4PlaneLocal(e.clientX, e.clientY);
            if (curLocal && a4DragLastLocal) {
              const dxMm = THREE.MathUtils.clamp(curLocal.x - a4DragLastLocal.x, -80, 80);
              const dyMm = THREE.MathUtils.clamp(curLocal.y - a4DragLastLocal.y, -80, 80);
              const nextOffset: A4FreeOffset = {
                xMm: Number((a4FreeOffsetRef.current.xMm + dxMm).toFixed(2)),
                yMm: Number((a4FreeOffsetRef.current.yMm + dyMm).toFixed(2)),
                rotZRad: a4FreeOffsetRef.current.rotZRad,
              };
              a4FreeOffsetRef.current = nextOffset;
              stlHolder.position.set(nextOffset.xMm, nextOffset.yMm, 0);
              onChangeA4FreeOffsetRef.current?.(nextOffset);
              requestRender();
            }
            a4DragLastLocal = curLocal;
          } else if (activePointers.size === 2) {
            const pts = Array.from(activePointers.values());
            const angle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
            let dAngle = angle - prevPinchAngle;
            if (dAngle > Math.PI) dAngle -= Math.PI * 2;
            if (dAngle < -Math.PI) dAngle += Math.PI * 2;
            prevPinchAngle = angle;

            const nextOffset: A4FreeOffset = {
              xMm: a4FreeOffsetRef.current.xMm,
              yMm: a4FreeOffsetRef.current.yMm,
              rotZRad: a4FreeOffsetRef.current.rotZRad - dAngle,
            };
            a4FreeOffsetRef.current = nextOffset;
            stlHolder.rotation.set(0, 0, nextOffset.rotZRad);
            onChangeA4FreeOffsetRef.current?.(nextOffset);
            requestRender();
          }
          return;
        }

        if (step === 'idle' && lockedRef.current) return;

        e.preventDefault();
        const prev = activePointers.get(e.pointerId)!;
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (tapCandidate && tapCandidate.pointerId === e.pointerId) {
          // Generous 16px touch jitter allowance for iPhone glass taps
          if (Math.hypot(e.clientX - tapCandidate.startX, e.clientY - tapCandidate.startY) > 16) {
            tapCandidate.moved = true;
          }
        }

        if (activePointers.size === 1) {
          const isSilhouette = silhouetteActiveRef.current;
          const isScale =
            step === 'idle' &&
            !isSilhouette &&
            dragModeRef.current === 'scale' &&
            !arucoEnabledRef.current;
          const isPan =
            step === 'idle' &&
            !isSilhouette &&
            !isScale &&
            (dragModeRef.current === 'move' || dragButton === 2 || dragButton === 1 || e.shiftKey);

          if (isScale) {
            const factor = Math.exp(-dy * 0.0055);
            const nextScale = THREE.MathUtils.clamp(engineState.currentScale * factor, 0.15, 5.0);
            engineState.currentScale = nextScale;
            engineState.targetScale = nextScale;
            markerGroup.scale.setScalar(nextScale);
            onScaleChangeRef.current(nextScale);
          } else if (isPan) {
            const wpp = worldUnitsPerPixel();
            engineState.currentPos.x += dx * wpp;
            engineState.currentPos.y -= dy * wpp;
            engineState.targetPos.copy(engineState.currentPos);
            markerGroup.position.copy(engineState.currentPos);
          } else {
            const rotSpeed = 0.0068;
            _qDeltaY.setFromAxisAngle(_axisY, dx * rotSpeed);
            _qDeltaX.setFromAxisAngle(_axisX, dy * rotSpeed);
            engineState.currentQuat.premultiply(_qDeltaY);
            engineState.currentQuat.premultiply(_qDeltaX);
            engineState.targetQuat.copy(engineState.currentQuat);
            markerGroup.quaternion.copy(engineState.currentQuat);
          }
          requestRender();
        } else if (activePointers.size === 2) {
          const pts = Array.from(activePointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const midX = (pts[0].x + pts[1].x) * 0.5;
          const midY = (pts[0].y + pts[1].y) * 0.5;

          if (prevPinchDist > 8 && dist > 8) {
            const ratio = dist / prevPinchDist;
            if (step === 'step1-stl') {
              // Zoom camera depth in Step 1 without changing 1:1 scale
              engineState.currentPos.z = THREE.MathUtils.clamp(
                engineState.currentPos.z / ratio,
                -defaultDepthForDims(dimsRef.current) * 3,
                -Math.max(50, defaultDepthForDims(dimsRef.current) * 0.3)
              );
              engineState.targetPos.copy(engineState.currentPos);
              markerGroup.position.copy(engineState.currentPos);
            } else if (!arucoEnabledRef.current) {
              const nextScale = THREE.MathUtils.clamp(engineState.currentScale * ratio, 0.15, 5.0);
              engineState.currentScale = nextScale;
              engineState.targetScale = nextScale;
              markerGroup.scale.setScalar(nextScale);
              onScaleChangeRef.current(nextScale);
            }
          }

          const wpp = worldUnitsPerPixel();
          engineState.currentPos.x += (midX - prevMidX) * wpp;
          engineState.currentPos.y -= (midY - prevMidY) * wpp;
          engineState.targetPos.copy(engineState.currentPos);
          markerGroup.position.copy(engineState.currentPos);

          prevPinchDist = dist;
          prevMidX = midX;
          prevMidY = midY;
          requestRender();
        }
      };

      const castAtScreenPoint = (
        sx: number,
        sy: number,
        rect: DOMRect,
        meshes: THREE.Mesh[]
      ): THREE.Intersection | null => {
        const ndcX = ((sx - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
        const ndcY = -((sy - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
        _ndc.set(ndcX, ndcY);
        _raycaster.setFromCamera(_ndc, camera);
        const hits = _raycaster.intersectObjects(meshes, false);
        return hits.length > 0 ? hits[0] : null;
      };

      const onPointerUpOrCancel = (e: PointerEvent) => {
        const wasTap =
          tapCandidate &&
          tapCandidate.pointerId === e.pointerId &&
          !tapCandidate.moved &&
          alignStepRef.current === 'step1-stl';

        activePointers.delete(e.pointerId);
        if (activePointers.size === 0) {
          a4DragLastLocal = null;
          onInteractingChangeRef.current?.(false);
        } else if (activePointers.size === 1 && a4EnabledRef.current) {
          const remaining = Array.from(activePointers.values())[0];
          a4DragLastLocal = raycastA4PlaneLocal(remaining.x, remaining.y);
        }
        if (activePointers.size < 2) {
          prevPinchDist = 0;
        }
        if (tapCandidate?.pointerId === e.pointerId) {
          tapCandidate = null;
        }

        if (wasTap && engineState.activeModel) {
          const rect = container.getBoundingClientRect();
          const meshes: THREE.Mesh[] = [];
          engineState.activeModel.traverse((obj) => {
            if (obj instanceof THREE.Mesh) meshes.push(obj);
          });

          stlHolder.updateMatrixWorld(true);

          // 1) Direct hit on STL surface
          const directHit = castAtScreenPoint(e.clientX, e.clientY, rect, meshes);
          if (directHit) {
            const localPt = stlHolder.worldToLocal(directHit.point.clone());
            onStlPointPickedRef.current({ x: localPt.x, y: localPt.y, z: localPt.z });
            return;
          }

          // 2) Smart snap for through-hole centers & thin edges (search 8 directions at 12px & 24px)
          const ringHits: { angle: number; local: THREE.Vector3; distPx: number }[] = [];
          for (const radiusPx of [12, 24]) {
            for (let k = 0; k < 8; k++) {
              const angle = (k * Math.PI) / 4;
              const hit = castAtScreenPoint(
                e.clientX + Math.cos(angle) * radiusPx,
                e.clientY + Math.sin(angle) * radiusPx,
                rect,
                meshes
              );
              if (hit) {
                ringHits.push({
                  angle,
                  local: stlHolder.worldToLocal(hit.point.clone()),
                  distPx: radiusPx,
                });
              }
            }
          }

          if (ringHits.length >= 4) {
            // Tapped inside a hole surrounded by mesh: project center tap onto average local Z plane
            const avgZ = ringHits.reduce((acc, h) => acc + h.local.z, 0) / ringHits.length;
            const ndcX = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
            const ndcY = -((e.clientY - rect.top) / Math.max(rect.height, 1)) * 2 + 1;
            _ndc.set(ndcX, ndcY);
            _raycaster.setFromCamera(_ndc, camera);
            _normalMat.getNormalMatrix(stlHolder.matrixWorld);
            _planeNormalWorld.set(0, 0, 1).applyMatrix3(_normalMat).normalize();
            _planePointWorld.set(0, 0, avgZ).applyMatrix4(stlHolder.matrixWorld);
            _mathPlane.setFromNormalAndCoplanarPoint(_planeNormalWorld, _planePointWorld);
            if (_raycaster.ray.intersectPlane(_mathPlane, _hitWorld)) {
              const localCenter = stlHolder.worldToLocal(_hitWorld.clone());
              onStlPointPickedRef.current({
                x: localCenter.x,
                y: localCenter.y,
                z: avgZ,
              });
              return;
            }
          }

          if (ringHits.length > 0) {
            // Near a thin edge or corner: snap to the closest mesh hit
            ringHits.sort((a, b) => a.distPx - b.distPx);
            const best = ringHits[0].local;
            onStlPointPickedRef.current({ x: best.x, y: best.y, z: best.z });
            return;
          }

          // 3) Missed model completely: notify UI so user gets clear visual guidance
          onStlMissTapRef.current?.();
        }
      };

      const onWheel = (e: WheelEvent) => {
        const step = alignStepRef.current;
        if (step === 'step2-real' || twoPointRef.current || a4EnabledRef.current) return;
        if (step === 'idle' && lockedRef.current) return;
        e.preventDefault();
        engineState.animatingTransition = false;
        const factor = Math.exp(-e.deltaY * 0.0012);

        if (step === 'step1-stl') {
          engineState.currentPos.z = THREE.MathUtils.clamp(
            engineState.currentPos.z / factor,
            -defaultDepthForDims(dimsRef.current) * 3,
            -Math.max(50, defaultDepthForDims(dimsRef.current) * 0.3)
          );
          engineState.targetPos.copy(engineState.currentPos);
          markerGroup.position.copy(engineState.currentPos);
        } else if (!arucoEnabledRef.current) {
          const nextScale = THREE.MathUtils.clamp(engineState.currentScale * factor, 0.15, 5.0);
          engineState.currentScale = nextScale;
          engineState.targetScale = nextScale;
          markerGroup.scale.setScalar(nextScale);
          onScaleChangeRef.current(nextScale);
        }
        requestRender();
      };

      const onContextMenu = (e: MouseEvent) => e.preventDefault();

      const dom = renderer.domElement;
      dom.addEventListener('pointerdown', onPointerDown);
      dom.addEventListener('pointermove', onPointerMove);
      dom.addEventListener('pointerup', onPointerUpOrCancel);
      dom.addEventListener('pointercancel', onPointerUpOrCancel);
      dom.addEventListener('wheel', onWheel, { passive: false });
      dom.addEventListener('contextmenu', onContextMenu);

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }
      requestRender();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        resizeObserver.disconnect();
        dom.removeEventListener('pointerdown', onPointerDown);
        dom.removeEventListener('pointermove', onPointerMove);
        dom.removeEventListener('pointerup', onPointerUpOrCancel);
        dom.removeEventListener('pointercancel', onPointerUpOrCancel);
        dom.removeEventListener('wheel', onWheel);
        dom.removeEventListener('contextmenu', onContextMenu);
        dom.removeEventListener('webglcontextlost', onContextLost);
        dom.removeEventListener('webglcontextrestored', onContextRestored);

        if (engineState.activeModel) {
          stlHolder.remove(engineState.activeModel);
          disposeObject3D(engineState.activeModel);
        }
        disposeObject3D(pinGroup);
        arucoFrame.geometry.dispose();
        (arucoFrame.material as THREE.Material).dispose();
        arucoAxes.dispose();
        sectionGuide.geometry.dispose();
        (sectionGuide.material as THREE.Material).dispose();
        envTex.dispose();
        renderer.dispose();
        if (dom.parentElement === container) {
          container.removeChild(dom);
        }
        engineRef.current = null;
      };
    }, []);

    // Swap active metric CAD model cleanly without recreating renderer
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      if (eng.activeModel) {
        eng.stlHolder.remove(eng.activeModel);
        disposeObject3D(eng.activeModel);
        eng.activeModel = null;
        eng.edgeSamplesLocal = [];
        eng.surfaceSamplesLocal = [];
      }

      if (modelGroup) {
        const planes = sectionRef.current.enabled ? [eng.clipPlane] : [];
        applyVisualConfigToModel(modelGroup, visualRef.current, planes);
        eng.stlHolder.add(modelGroup);
        eng.activeModel = modelGroup;
        eng.edgeSamplesLocal = extractCadEdgeSamplesLocal(modelGroup, 210);
        eng.surfaceSamplesLocal = extractCadSurfaceSamplesLocal(modelGroup, 380);

        // Place virtual workbench at a comfortable viewing distance for the newly loaded part
        if (!arucoDetectedRef.current) {
          const depth = defaultDepthForDims(dimsRef.current);
          eng.currentPos.set(0, 0, -depth);
          eng.targetPos.copy(eng.currentPos);
          eng.currentScale = 1.0;
          eng.targetScale = 1.0;
          eng.currentQuat.copy(getPresetQuaternion('iso'));
          eng.targetQuat.copy(eng.currentQuat);
          eng.animatingTransition = false;
          eng.markerGroup.position.copy(eng.currentPos);
          eng.markerGroup.quaternion.copy(eng.currentQuat);
          eng.markerGroup.scale.setScalar(1.0);
          onScaleChangeRef.current(1.0);
        }
      }

      eng.updateClipPlane();
      eng.requestRender();
    }, [modelGroup]);

    // Reparent stlHolder into a4AnchorGroup (1:1 mm) when A4 mode is active, or markerGroup otherwise,
    // and apply local placement (A4 Canto Zero / Centro / Livre OR 3-point rigid alignment + fine adjust)
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      if (a4Enabled) {
        if (eng.stlHolder.parent !== eng.a4AnchorGroup) {
          eng.a4AnchorGroup.add(eng.stlHolder);
        }
        eng.markerGroup.visible = false;
        eng.a4AnchorGroup.visible = a4Locked;
        if (!a4Locked) {
          eng.a4HasPose = false;
        }

        // Strict 1:1 mm scale, base flush on Z = 0 of a4AnchorGroup
        eng.stlHolder.scale.set(1, 1, 1);
        if (a4FitMode === 'corner') {
          // Align STL bounding box min-X / top-Y corner flush with A4 Canto Zero (-148.5, +105, 0)
          eng.stlHolder.position.set(
            -A4_HALF_LONG_MM + dimensionsMm.x * 0.5,
            A4_HALF_SHORT_MM - dimensionsMm.y * 0.5,
            0
          );
          eng.stlHolder.rotation.set(0, 0, 0);
        } else if (a4FitMode === 'center') {
          // Center STL base directly on A4 sheet center (0, 0, 0)
          eng.stlHolder.position.set(0, 0, 0);
          eng.stlHolder.rotation.set(0, 0, 0);
        } else {
          // Free placement (XY in mm + Z rotation in radians) relative to A4 sheet
          eng.stlHolder.position.set(a4FreeOffset.xMm, a4FreeOffset.yMm, 0);
          eng.stlHolder.rotation.set(0, 0, a4FreeOffset.rotZRad);
        }

        eng.updateClipPlane();
        eng.requestRender();
        return;
      }

      // Standard markerGroup mode (Manual / Silhouette / 3-Point / ArUco)
      if (eng.stlHolder.parent !== eng.markerGroup) {
        eng.markerGroup.add(eng.stlHolder);
      }
      eng.a4AnchorGroup.visible = false;
      eng.a4HasPose = false;
      eng.markerGroup.visible = true;

      if (!rigidAlignment) {
        eng.freehandBasePose = null;
      }

      if (eng.freehandBasePose) {
        // Freehand 3-point mode: apply fine adjust intuitively in screen/camera space
        eng.stlHolder.position.set(0, 0, 0);
        eng.stlHolder.rotation.set(0, 0, 0);
        eng.stlHolder.scale.set(1, 1, 1);

        eng.currentPos.set(
          eng.freehandBasePose.pos.x + fineAdjust.dxMm,
          eng.freehandBasePose.pos.y + fineAdjust.dyMm,
          eng.freehandBasePose.pos.z + fineAdjust.dzMm
        );
        eng.targetPos.copy(eng.currentPos);

        _qDeltaZ.setFromAxisAngle(_axisZ, THREE.MathUtils.degToRad(fineAdjust.dRotDeg));
        eng.currentQuat.copy(eng.freehandBasePose.quat).premultiply(_qDeltaZ);
        eng.targetQuat.copy(eng.currentQuat);

        eng.markerGroup.position.copy(eng.currentPos);
        eng.markerGroup.quaternion.copy(eng.currentQuat);
        eng.markerGroup.scale.setScalar(1.0);
      } else {
        const baseTx = rigidAlignment ? rigidAlignment.txMm : 0;
        const baseTy = rigidAlignment ? rigidAlignment.tyMm : 0;
        const baseTheta = rigidAlignment ? rigidAlignment.thetaRad : 0;

        eng.stlHolder.position.set(
          baseTx + fineAdjust.dxMm,
          baseTy + fineAdjust.dyMm,
          fineAdjust.dzMm
        );
        eng.stlHolder.rotation.set(0, 0, baseTheta + THREE.MathUtils.degToRad(fineAdjust.dRotDeg));
        eng.stlHolder.scale.set(1, 1, 1);
      }

      eng.updateClipPlane();
      eng.requestRender();
    }, [a4Enabled, a4Locked, a4FitMode, a4FreeOffset, dimensionsMm, rigidAlignment, fineAdjust]);

    // Rebuild 3D cyan pin spheres on STL when stlPins or alignStep change (only visible in Step 1)
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      while (eng.pinGroup.children.length > 0) {
        const child = eng.pinGroup.children[0];
        eng.pinGroup.remove(child);
        disposeObject3D(child);
      }

      if (stlPins.length > 0 && alignStep === 'step1-stl') {
        const maxDim = Math.max(dimensionsMm.x, dimensionsMm.y, dimensionsMm.z, 60);
        const radius = Math.max(1.8, maxDim * 0.017);

        stlPins.forEach((pt) => {
          const sphereGeo = new THREE.SphereGeometry(radius, 18, 18);
          const sphereMat = new THREE.MeshBasicMaterial({
            color: 0x06b6d4,
            depthTest: false,
          });
          const sphere = new THREE.Mesh(sphereGeo, sphereMat);
          sphere.position.set(pt.x, pt.y, pt.z);
          sphere.renderOrder = 10;

          const ringGeo = new THREE.RingGeometry(radius * 1.25, radius * 1.75, 24);
          const ringMat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            side: THREE.DoubleSide,
            depthTest: false,
          });
          const ring = new THREE.Mesh(ringGeo, ringMat);
          ring.position.set(pt.x, pt.y, pt.z);
          ring.renderOrder = 11;

          eng.pinGroup.add(sphere);
          eng.pinGroup.add(ring);
        });
      }

      eng.requestRender();
    }, [stlPins, alignStep, dimensionsMm]);

    // Update ArUco marker outline indicator
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      const scaleFactor = arucoSizeMm / 80;
      eng.arucoFrame.scale.set(scaleFactor, scaleFactor, 1);
      eng.arucoFrame.visible = arucoEnabled && arucoDetected && alignStep !== 'step1-stl';
      eng.arucoAxes.visible = arucoEnabled && arucoDetected && alignStep !== 'step1-stl';
      eng.requestRender();
    }, [arucoEnabled, arucoDetected, arucoSizeMm, alignStep]);

    // Update materials, opacity, edges, clipping, Silhouette mode, and Step 1 / Step 2 / Comparator visibility
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      if (alignStep === 'step2-real') {
        eng.stlHolder.visible = step2GhostVisible;
      } else if (alignStep === 'idle' && !silhouetteActive && compareVisualOverride === 'hidden') {
        eng.stlHolder.visible = false;
      } else {
        eng.stlHolder.visible = true;
      }

      if (eng.activeModel) {
        if (silhouetteActive && alignStep === 'idle') {
          applySilhouetteOutlineToModel(
            eng.activeModel,
            silhouetteMatched ? '#10B981' : '#22D3EE'
          );
        } else if (alignStep === 'idle' && compareVisualOverride === 'outline') {
          applySilhouetteOutlineToModel(eng.activeModel, visual.color);
        } else {
          const planes = sectionCut.enabled && alignStep === 'idle' ? [eng.clipPlane] : [];
          let effectiveVisual: VisualConfig = visual;
          if (alignStep === 'step1-stl') {
            effectiveVisual = {
              ...visual,
              mode: visual.mode === 'wireframe' ? 'wireframe' : 'translucent',
              opacity: Math.max(visual.opacity, 0.88),
            };
          } else if (alignStep === 'step2-real' && step2GhostVisible) {
            effectiveVisual = {
              ...visual,
              opacity: 0.14,
            };
          }
          applyVisualConfigToModel(eng.activeModel, effectiveVisual, planes);
        }
      }
      eng.updateClipPlane();
      eng.requestRender();
    }, [
      visual,
      sectionCut.enabled,
      alignStep,
      step2GhostVisible,
      silhouetteActive,
      silhouetteMatched,
      compareVisualOverride,
    ]);

    // Update section cut plane position/axis/direction
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.updateClipPlane();
      eng.requestRender();
    }, [sectionCut.axis, sectionCut.invert, sectionCut.position, dimensionsMm]);

    const cursorClass = a4Enabled
      ? a4Fixed || a4FitMode !== 'free' || !a4Locked
        ? 'pointer-events-none'
        : 'pointer-events-auto cursor-move'
      : alignStep === 'step1-stl'
        ? 'pointer-events-auto cursor-crosshair'
        : alignStep === 'step2-real' || twoPointActive || locked
          ? 'pointer-events-none'
          : dragMode === 'move'
            ? 'pointer-events-auto cursor-move'
            : dragMode === 'scale'
              ? 'pointer-events-auto cursor-ns-resize'
              : 'pointer-events-auto cursor-grab active:cursor-grabbing';

    return (
      <>
        <div ref={mountRef} className={`absolute inset-0 z-10 ${cursorClass}`} />

        {/* Projected numbered cyan pin badges (1, 2, 3, 4) anchored to STL coordinates */}
        <div className="pointer-events-none fixed inset-0 z-15 overflow-hidden">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              ref={(el) => {
                pinLabelRefs.current[idx] = el;
              }}
              style={{ opacity: 0, willChange: 'transform' }}
              className="absolute top-0 left-0 w-6 h-6 rounded-full bg-cyan-400 text-slate-950 border-2 border-white font-mono text-xs font-bold flex items-center justify-center shadow-lg"
            >
              {idx + 1}
            </div>
          ))}
        </div>
      </>
    );
  }
);

CadViewport.displayName = 'CadViewport';
