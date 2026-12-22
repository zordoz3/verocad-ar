import * as THREE from 'three';
import { DimensionsMm } from '../types/cad';
import {
  CameraEdgeField,
  optimizeEdgeSnapTransform,
  scoreCadSilhouetteMatch,
  ScreenSample2D,
} from './edgeSnap';
import { SegmentedSilhouetteMask } from './objectDetector';

export interface GeometryAutoFitResult {
  quaternion: THREE.Quaternion;
  worldPos: THREE.Vector3;
  scale: number;
  score: number;
  label: string;
}

interface CandidateOrientation {
  label: string;
  rx: number;
  ry: number;
  rz: number;
}

const _corner = new THREE.Vector3();
const _sample = new THREE.Vector3();
const _zOffset = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _qTmp = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);
const _qStep = new THREE.Quaternion();
const _qCand = new THREE.Quaternion();

function eulerToQuat(
  rx: number,
  ry: number,
  rz: number,
  out = new THREE.Quaternion()
): THREE.Quaternion {
  _euler.set(rx, ry, rz, 'YXZ');
  return out.setFromEuler(_euler);
}

function makeCameraSpaceQuat(pitchX: number, yawY: number, rollZ: number): THREE.Quaternion {
  const q = new THREE.Quaternion();
  if (rollZ !== 0) q.premultiply(_qStep.setFromAxisAngle(_axisZ, rollZ));
  if (pitchX !== 0) q.premultiply(_qStep.setFromAxisAngle(_axisX, pitchX));
  if (yawY !== 0) q.premultiply(_qStep.setFromAxisAngle(_axisY, yawY));
  return q;
}

/**
 * Dense 3D coarse pose bank:
 *  - 12 in-plane rolls (every 30° around 360°) flat + tilted (+32° looking down at table)
 *    so ANY oblique/rotated part starts within ±15° of the true 3D pose!
 *  - Front, Back, Side, and 4 Isometric 3/4 views for volumetric assemblies.
 */
function buildCoarsePoseBank(): { label: string; quat: THREE.Quaternion }[] {
  const H = Math.PI / 2;
  const PI = Math.PI;
  const list: { label: string; quat: THREE.Quaternion }[] = [];

  for (let deg = 0; deg < 360; deg += 30) {
    const rad = THREE.MathUtils.degToRad(deg);
    list.push({ label: `Topo ${deg}°`, quat: makeCameraSpaceQuat(0, 0, rad) });
    list.push({ label: `Ângulo ${deg}°`, quat: makeCameraSpaceQuat(0.55, 0, rad) });
  }

  list.push(
    { label: 'Frente 0°', quat: eulerToQuat(-H, 0, 0) },
    { label: 'Frente 90°', quat: eulerToQuat(-H, 0, H) },
    { label: 'Traseira', quat: eulerToQuat(-H, PI, 0) },
    { label: 'Lado Dir.', quat: eulerToQuat(-H, H, 0) },
    { label: 'Lado Esq.', quat: eulerToQuat(-H, -H, 0) },
    { label: 'Iso NE', quat: eulerToQuat(-0.68, 0.45, 0.18) },
    { label: 'Iso NW', quat: eulerToQuat(-0.68, -0.45, -0.18) },
    { label: 'Iso SE', quat: eulerToQuat(-0.68, PI - 0.45, -0.18) },
    { label: 'Iso SW', quat: eulerToQuat(-0.68, -PI + 0.45, 0.18) }
  );

  return list;
}

function projectGeometrySpanAtScaleOne(
  dims: DimensionsMm,
  edgeSamplesLocal: THREE.Vector3[],
  quat: THREE.Quaternion,
  depth: number,
  camera: THREE.PerspectiveCamera
): { projW: number; projH: number; centerOffsetU: number; centerOffsetV: number } {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  _zOffset.set(0, 0, -depth);

  if (edgeSamplesLocal.length >= 12) {
    // Use actual CAD geometry vertices so rotated non-rectangular parts get exact 100% scale!
    for (let i = 0; i < edgeSamplesLocal.length; i++) {
      _corner.copy(edgeSamplesLocal[i]).applyQuaternion(quat).add(_zOffset).project(camera);
      const u = (_corner.x + 1) * 0.5;
      const v = (1 - _corner.y) * 0.5;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  } else {
    const hx = dims.x * 0.5;
    const hy = dims.y * 0.5;
    const hz = dims.z;
    for (const sx of [-hx, hx]) {
      for (const sy of [-hy, hy]) {
        for (const sz of [0, hz]) {
          _corner.set(sx, sy, sz).applyQuaternion(quat).add(_zOffset).project(camera);
          const u = (_corner.x + 1) * 0.5;
          const v = (1 - _corner.y) * 0.5;
          if (u < minU) minU = u;
          if (u > maxU) maxU = u;
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
      }
    }
  }

  return {
    projW: Math.max(0.03, maxU - minU),
    projH: Math.max(0.03, maxV - minV),
    centerOffsetU: (minU + maxU) * 0.5 - 0.5,
    centerOffsetV: (minV + maxV) * 0.5 - 0.5,
  };
}

/**
 * Samples ~90 evenly distributed foreground pixels from the clean silhouette mask
 * so Recall (physical part coverage) can be measured in O(90) per pose evaluation!
 */
function sampleForegroundPixels(sil: SegmentedSilhouetteMask, maxPts = 90): { x: number; y: number }[] {
  const { width, height, mask, foregroundCount } = sil;
  if (foregroundCount <= 0) return [];
  const stride = Math.max(1, Math.floor(foregroundCount / maxPts));
  const pts: { x: number; y: number }[] = [];
  let seen = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[row + x]) {
        if (seen % stride === 0) {
          pts.push({ x, y });
          if (pts.length >= maxPts) return pts;
        }
        seen++;
      }
    }
  }
  return pts;
}

/**
 * ZERO-BACKGROUND-NOISE 6DoF Silhouette + Contour Chamfer Scorer:
 * Evaluates a candidate 3D pose directly against the clean segmented physical part mask:
 *  1) Contour Chamfer Attraction: CAD edges aligned with the physical part's exact boundary
 *  2) Interior Precision & Spill Distance Penalty: penalizes any virtual CAD area spilling onto background
 *  3) Physical Coverage (Recall): penalizes any physical part area left exposed outside the virtual CAD
 */
function scorePoseAgainstCleanSilhouette(
  edgeSamplesLocal: THREE.Vector3[],
  surfaceSamplesLocal: THREE.Vector3[],
  fgSamples: { x: number; y: number }[],
  sil: SegmentedSilhouetteMask,
  hitBuf: Uint8Array,
  worldPos: THREE.Vector3,
  quat: THREE.Quaternion,
  scale: number,
  camera: THREE.PerspectiveCamera
): { combined: number; coveragePct: number } {
  const { width, height, mask, contourAttraction, outsideDistPx } = sil;
  const maxX = width - 1;
  const maxY = height - 1;

  // 1) Contour Chamfer Attraction on CAD feature edges
  let contourSum = 0;
  let edgeSpillSum = 0;
  let validEdges = 0;
  const edgeStep = edgeSamplesLocal.length > 150 ? 2 : 1;

  for (let i = 0; i < edgeSamplesLocal.length; i += edgeStep) {
    _sample
      .copy(edgeSamplesLocal[i])
      .multiplyScalar(scale)
      .applyQuaternion(quat)
      .add(worldPos)
      .project(camera);

    if (_sample.z <= -1 || _sample.z >= 1) continue;
    const fx = Math.round((_sample.x * 0.5 + 0.5) * width);
    const fy = Math.round((-_sample.y * 0.5 + 0.5) * height);

    if (fx < 0 || fx > maxX || fy < 0 || fy > maxY) {
      edgeSpillSum += 12;
      validEdges++;
      continue;
    }

    const idx = fy * width + fx;
    contourSum += contourAttraction[idx];
    edgeSpillSum += outsideDistPx[idx];
    validEdges++;
  }

  if (validEdges < 6) return { combined: -1e6, coveragePct: 0 };
  const contourScore = contourSum / validEdges; // 0..1
  const edgeSpillMean = edgeSpillSum / validEdges; // 0 = no spill

  // 2) Surface Precision + Spill Penalty + Rasterized Hit Buffer for Recall
  const surfList = surfaceSamplesLocal.length >= 20 ? surfaceSamplesLocal : edgeSamplesLocal;
  const surfStep = surfList.length > 360 ? 2 : 1;
  hitBuf.fill(0);

  let surfHits = 0;
  let surfTotal = 0;
  let surfSpillDistSum = 0;

  // Tight 1px splat radius (3x3 px in 224px space) prevents a shrunken CAD from getting fake 100% recall!
  const splatR = 1;

  for (let i = 0; i < surfList.length; i += surfStep) {
    _sample
      .copy(surfList[i])
      .multiplyScalar(scale)
      .applyQuaternion(quat)
      .add(worldPos)
      .project(camera);

    if (_sample.z <= -1 || _sample.z >= 1) continue;
    const fx = Math.round((_sample.x * 0.5 + 0.5) * width);
    const fy = Math.round((-_sample.y * 0.5 + 0.5) * height);

    if (fx < 0 || fx > maxX || fy < 0 || fy > maxY) {
      surfSpillDistSum += 14;
      surfTotal++;
      continue;
    }

    const idx = fy * width + fx;
    if (mask[idx]) {
      surfHits++;
    } else {
      surfSpillDistSum += outsideDistPx[idx];
    }
    surfTotal++;

    const y0 = Math.max(0, fy - splatR);
    const y1 = Math.min(maxY, fy + splatR);
    const x0 = Math.max(0, fx - splatR);
    const x1 = Math.min(maxX, fx + splatR);
    for (let yy = y0; yy <= y1; yy++) {
      const row = yy * width;
      for (let xx = x0; xx <= x1; xx++) {
        hitBuf[row + xx] = 1;
      }
    }
  }

  const precision = surfTotal > 0 ? surfHits / surfTotal : 0;
  const surfSpillMean = surfTotal > 0 ? surfSpillDistSum / surfTotal : 10;

  // 3) Physical Recall (fraction of isolated physical part covered by projected CAD)
  let fgCovered = 0;
  for (let i = 0; i < fgSamples.length; i++) {
    const pt = fgSamples[i];
    if (hitBuf[pt.y * width + pt.x]) {
      fgCovered++;
    }
  }
  const recall = fgSamples.length > 0 ? fgCovered / fgSamples.length : precision;

  // Harmonic mean (F1) strongly penalizes leaving physical part exposed OR spilling onto background!
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  const combined =
    contourScore * 58 +
    f1 * 95 +
    precision * 10 +
    recall * 24 -
    surfSpillMean * 1.8 -
    edgeSpillMean * 1.4;

  const coveragePct = Math.min(100, Math.max(0, Math.round(f1 * 100)));
  return { combined, coveragePct };
}

/**
 * Fallback raw Sobel edge scorer when no clean segmented silhouette mask is available
 * (e.g., low-contrast metallic steel on steel without tap flood-fill).
 */
function scorePoseRawEdges(
  edgeSamplesLocal: THREE.Vector3[],
  worldPos: THREE.Vector3,
  quat: THREE.Quaternion,
  scale: number,
  camera: THREE.PerspectiveCamera,
  edgeField: CameraEdgeField,
  viewportW: number,
  viewportH: number,
  boxMinPxX: number,
  boxMaxPxX: number,
  boxMinPxY: number,
  boxMaxPxY: number
): { combined: number; coveragePct: number } {
  const { width, height, scaleX, scaleY, fine, coarse } = edgeField;
  let fineSum = 0;
  let coarseSum = 0;
  let valid = 0;
  let insideBox = 0;
  const step = edgeSamplesLocal.length > 140 ? 2 : 1;

  for (let i = 0; i < edgeSamplesLocal.length; i += step) {
    _sample
      .copy(edgeSamplesLocal[i])
      .multiplyScalar(scale)
      .applyQuaternion(quat)
      .add(worldPos)
      .project(camera);

    if (_sample.z <= -1 || _sample.z >= 1) continue;
    const vx = (_sample.x * 0.5 + 0.5) * viewportW;
    const vy = (-_sample.y * 0.5 + 0.5) * viewportH;
    const fx = Math.round(vx * scaleX);
    const fy = Math.round(vy * scaleY);
    if (fx < 0 || fx >= width || fy < 0 || fy >= height) continue;

    const idx = fy * width + fx;
    fineSum += fine[idx];
    coarseSum += coarse[idx];
    valid++;
    if (vx >= boxMinPxX && vx <= boxMaxPxX && vy >= boxMinPxY && vy <= boxMaxPxY) {
      insideBox++;
    }
  }

  if (valid < 8) return { combined: -1e6, coveragePct: 0 };
  const meanFine = fineSum / valid;
  const meanCoarse = coarseSum / valid;
  const inBoxRatio = insideBox / valid;
  return {
    combined: meanFine * 75 + meanCoarse * 20 + inBoxRatio * 18,
    coveragePct: Math.min(100, Math.round(meanFine * 130)),
  };
}

function projectEdgeSamplesForPose(
  edgeSamplesLocal: THREE.Vector3[],
  worldPos: THREE.Vector3,
  quat: THREE.Quaternion,
  scale: number,
  camera: THREE.PerspectiveCamera,
  viewportW: number,
  viewportH: number
): ScreenSample2D[] {
  const out: ScreenSample2D[] = [];
  for (let i = 0; i < edgeSamplesLocal.length; i++) {
    _sample
      .copy(edgeSamplesLocal[i])
      .multiplyScalar(scale)
      .applyQuaternion(quat)
      .add(worldPos)
      .project(camera);

    if (_sample.z > -1 && _sample.z < 1) {
      out.push({
        x: (_sample.x * 0.5 + 0.5) * viewportW,
        y: (-_sample.y * 0.5 + 0.5) * viewportH,
      });
    }
  }
  return out;
}

/**
 * Full 6DoF Multi-View + Clean Silhouette IoU & Chamfer 3D Pose Optimizer:
 * When `silhouetteMask` is provided (from tap segmentation), completely ignores noisy
 * background texture (woven fabric, wood, concrete) and optimizes Pitch (rx), Yaw (ry),
 * Roll (rz), X, Y, and Scale directly against the physical part's exact contour and silhouette!
 */
export function findBestGeometricFit(params: {
  dims: DimensionsMm;
  edgeSamplesLocal: THREE.Vector3[];
  surfaceSamplesLocal?: THREE.Vector3[];
  edgeField: CameraEdgeField | null;
  silhouetteMask?: SegmentedSilhouetteMask;
  camera: THREE.PerspectiveCamera;
  viewportW: number;
  viewportH: number;
  fovDeg: number;
  depth: number;
  boxCenterXNorm: number;
  boxCenterYNorm: number;
  boxWidthNorm: number;
  boxHeightNorm: number;
  currentQuat?: THREE.Quaternion;
}): GeometryAutoFitResult {
  const {
    dims,
    edgeSamplesLocal,
    surfaceSamplesLocal = [],
    edgeField,
    silhouetteMask,
    camera,
    viewportW,
    viewportH,
    fovDeg,
    depth,
    boxCenterXNorm,
    boxCenterYNorm,
    boxWidthNorm,
    boxHeightNorm,
  } = params;

  const aspect = Math.max(viewportW, 1) / Math.max(viewportH, 1);
  const visibleWorldH = 2 * depth * Math.tan(THREE.MathUtils.degToRad(fovDeg / 2));
  const visibleWorldW = visibleWorldH * aspect;
  const targetBoxAspect = Math.max(
    0.15,
    (boxWidthNorm * viewportW) / Math.max(1, boxHeightNorm * viewportH)
  );

  const boxMinPxX = (boxCenterXNorm - boxWidthNorm * 0.52) * viewportW;
  const boxMaxPxX = (boxCenterXNorm + boxWidthNorm * 0.52) * viewportW;
  const boxMinPxY = (boxCenterYNorm - boxHeightNorm * 0.52) * viewportH;
  const boxMaxPxY = (boxCenterYNorm + boxHeightNorm * 0.52) * viewportH;

  const useSilhouette = Boolean(silhouetteMask && silhouetteMask.foregroundCount >= 24);
  const fgSamples = useSilhouette && silhouetteMask ? sampleForegroundPixels(silhouetteMask, 95) : [];
  const hitBuf =
    useSilhouette && silhouetteMask
      ? new Uint8Array(silhouetteMask.width * silhouetteMask.height)
      : new Uint8Array(0);

  const evaluateQuatPose = (
    q: THREE.Quaternion,
    nx: number,
    ny: number,
    nsc: number
  ): { combined: number; coveragePct: number } => {
    const tmpPos = new THREE.Vector3(nx, ny, -depth);

    if (useSilhouette && silhouetteMask) {
      return scorePoseAgainstCleanSilhouette(
        edgeSamplesLocal,
        surfaceSamplesLocal,
        fgSamples,
        silhouetteMask,
        hitBuf,
        tmpPos,
        q,
        nsc,
        camera
      );
    }

    if (edgeField && edgeSamplesLocal.length >= 10) {
      return scorePoseRawEdges(
        edgeSamplesLocal,
        tmpPos,
        q,
        nsc,
        camera,
        edgeField,
        viewportW,
        viewportH,
        boxMinPxX,
        boxMaxPxX,
        boxMinPxY,
        boxMaxPxY
      );
    }

    return { combined: 0, coveragePct: 0 };
  };

  const coarseBank = buildCoarsePoseBank();

  interface ScoredCandidate {
    label: string;
    quat: THREE.Quaternion;
    worldPos: THREE.Vector3;
    scale: number;
    combined: number;
    score: number;
  }

  const scoredList: ScoredCandidate[] = [];

  for (const cand of coarseBank) {
    const span = projectGeometrySpanAtScaleOne(dims, edgeSamplesLocal, cand.quat, depth, camera);
    const scale = THREE.MathUtils.clamp(
      Math.min(boxWidthNorm / span.projW, boxHeightNorm / span.projH) * 1.0,
      0.12,
      4.5
    );

    const worldX = (boxCenterXNorm - 0.5 - span.centerOffsetU * scale) * visibleWorldW;
    const worldY = (0.5 - boxCenterYNorm + span.centerOffsetV * scale) * visibleWorldH;
    const worldPos = new THREE.Vector3(worldX, worldY, -depth);

    const candAspect = (span.projW * viewportW) / Math.max(1, span.projH * viewportH);
    const aspectSim = Math.min(candAspect / targetBoxAspect, targetBoxAspect / candAspect);

    let combined = aspectSim * 100;
    let score = Math.round(aspectSim * 100);

    if (useSilhouette || (edgeField && edgeSamplesLocal.length >= 10)) {
      const ev = evaluateQuatPose(cand.quat, worldPos.x, worldPos.y, scale);
      combined = ev.combined + aspectSim * 6;
      score = ev.coveragePct;
    }

    scoredList.push({
      label: cand.label,
      quat: cand.quat.clone(),
      worldPos,
      scale,
      combined,
      score,
    });
  }

  scoredList.sort((a, b) => b.combined - a.combined);

  // Stage B: Gimbal-Lock-Free Camera-Space 6DoF Coordinate Descent on top 3 coarse seeds
  let best = scoredList[0];

  if (useSilhouette || (edgeField && edgeSamplesLocal.length >= 10)) {
    const seeds = scoredList.slice(0, 3);
    const stages = [
      { dRot: THREE.MathUtils.degToRad(14), dPosFrac: 0.045, dScaleFrac: 0.14, iters: 2 },
      { dRot: THREE.MathUtils.degToRad(7), dPosFrac: 0.022, dScaleFrac: 0.07, iters: 2 },
      { dRot: THREE.MathUtils.degToRad(3.2), dPosFrac: 0.01, dScaleFrac: 0.03, iters: 2 },
      { dRot: THREE.MathUtils.degToRad(1.4), dPosFrac: 0.005, dScaleFrac: 0.012, iters: 2 },
    ];

    let globalBest = best;

    for (const seed of seeds) {
      const q = seed.quat.clone();
      const pos = seed.worldPos.clone();
      let sc = seed.scale;
      let curCombined = seed.combined;
      let curScore = seed.score;

      for (const st of stages) {
        const stepX = visibleWorldW * st.dPosFrac;
        const stepY = visibleWorldH * st.dPosFrac;

        for (let iter = 0; iter < st.iters; iter++) {
          let improvedThisIter = false;

          // 1) Pure camera-space Roll (around camera Z)
          for (const dir of [-1, 1]) {
            _qCand.copy(q).premultiply(_qStep.setFromAxisAngle(_axisZ, dir * st.dRot));
            const ev = evaluateQuatPose(_qCand, pos.x, pos.y, sc);
            if (ev.combined > curCombined) {
              q.copy(_qCand);
              curCombined = ev.combined;
              curScore = ev.coveragePct;
              improvedThisIter = true;
            }
          }
          // 2) Pure camera-space Pitch (around camera X)
          for (const dir of [-1, 1]) {
            _qCand.copy(q).premultiply(_qStep.setFromAxisAngle(_axisX, dir * st.dRot));
            const ev = evaluateQuatPose(_qCand, pos.x, pos.y, sc);
            if (ev.combined > curCombined) {
              q.copy(_qCand);
              curCombined = ev.combined;
              curScore = ev.coveragePct;
              improvedThisIter = true;
            }
          }
          // 3) Pure camera-space Yaw (around camera Y)
          for (const dir of [-1, 1]) {
            _qCand.copy(q).premultiply(_qStep.setFromAxisAngle(_axisY, dir * st.dRot));
            const ev = evaluateQuatPose(_qCand, pos.x, pos.y, sc);
            if (ev.combined > curCombined) {
              q.copy(_qCand);
              curCombined = ev.combined;
              curScore = ev.coveragePct;
              improvedThisIter = true;
            }
          }
          // 4) Optimize X
          for (const dir of [-1, 1]) {
            const ev = evaluateQuatPose(q, pos.x + dir * stepX, pos.y, sc);
            if (ev.combined > curCombined) {
              pos.x += dir * stepX;
              curCombined = ev.combined;
              curScore = ev.coveragePct;
              improvedThisIter = true;
            }
          }
          // 5) Optimize Y
          for (const dir of [-1, 1]) {
            const ev = evaluateQuatPose(q, pos.x, pos.y + dir * stepY, sc);
            if (ev.combined > curCombined) {
              pos.y += dir * stepY;
              curCombined = ev.combined;
              curScore = ev.coveragePct;
              improvedThisIter = true;
            }
          }
          // 6) Optimize Scale
          for (const factor of [1 - st.dScaleFrac, 1 + st.dScaleFrac]) {
            const nsc = THREE.MathUtils.clamp(sc * factor, 0.12, 4.5);
            const ev = evaluateQuatPose(q, pos.x, pos.y, nsc);
            if (ev.combined > curCombined) {
              sc = nsc;
              curCombined = ev.combined;
              curScore = ev.coveragePct;
              improvedThisIter = true;
            }
          }

          if (!improvedThisIter) break;
        }
      }

      if (curCombined > globalBest.combined) {
        globalBest = {
          label: seed.label,
          quat: q,
          worldPos: pos,
          scale: sc,
          combined: curCombined,
          score: curScore,
        };
      }
    }

    best = globalBest;
  }

  const finalQuat = best.quat.clone();
  const finalPos = best.worldPos.clone();
  let finalScale = best.scale;
  let finalScore = best.score;

  // Only run raw Sobel 2D polish when we did NOT have a clean silhouette mask (otherwise raw fabric edges can pull it off!)
  if (!useSilhouette && edgeField && edgeSamplesLocal.length >= 10) {
    const projected = projectEdgeSamplesForPose(
      edgeSamplesLocal,
      finalPos,
      finalQuat,
      finalScale,
      camera,
      viewportW,
      viewportH
    );
    const snap = optimizeEdgeSnapTransform(edgeField, projected, true);
    if (snap.improved) {
      const wpp = visibleWorldH / Math.max(1, viewportH);
      _qRoll.setFromAxisAngle(_axisZ, -snap.dAngleRad);
      finalQuat.premultiply(_qRoll);
      finalPos.x += snap.dxPx * wpp;
      finalPos.y -= snap.dyPx * wpp;
      finalScale = THREE.MathUtils.clamp(finalScale * snap.scaleFactor, 0.12, 4.5);
      finalScore = Math.max(finalScore, scoreCadSilhouetteMatch(edgeField, projected));
    }
  }

  return {
    quaternion: finalQuat,
    worldPos: finalPos,
    scale: finalScale,
    score: finalScore,
    label: best.label,
  };
}
