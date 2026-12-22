import { Align3PtResult, HeightRefMode, Vec3Mm } from '../types/cad';

/**
 * Computes the reference plane height Z_ref (in mm above Z = 0 workbench)
 * for anti-parallax raycasting during Step 2.
 */
export function computeReferenceHeightMm(
  stlPoints: Vec3Mm[],
  partHeightMm: number,
  mode: HeightRefMode
): number {
  if (mode === 'base') {
    return 0;
  }
  if (mode === 'top') {
    return Math.max(0, partHeightMm);
  }
  // Auto: mean Z height of the chosen STL points (in mm)
  if (stlPoints.length === 0) return 0;
  const sumZ = stlPoints.reduce((acc, p) => acc + p.z, 0);
  return sumZ / stlPoints.length;
}

/**
 * Exact 2D Rigid Procrustes / Kabsch alignment (NO scale factor — strict 1:1 mm)
 * between 3 local STL points (S1, S2, S3) and 3 local markerGroup physical points (P1, P2, P3).
 *
 * Formulas:
 *   S_bar = mean(S_i), P_bar = mean(P_i)
 *   s_i = S_i - S_bar, p_i = P_i - P_bar
 *   theta = atan2( sum(s_ix * p_iy - s_iy * p_ix), sum(s_ix * p_ix + s_iy * p_iy) )
 *   T = P_bar - R(theta) * S_bar
 */
export function solveRigidAlignment2D(
  stlPoints: [Vec3Mm, Vec3Mm, Vec3Mm],
  realPoints: [Vec3Mm, Vec3Mm, Vec3Mm],
  zRefMm: number
): Align3PtResult {
  // 1. Centroids
  const sBarX = (stlPoints[0].x + stlPoints[1].x + stlPoints[2].x) / 3;
  const sBarY = (stlPoints[0].y + stlPoints[1].y + stlPoints[2].y) / 3;

  const pBarX = (realPoints[0].x + realPoints[1].x + realPoints[2].x) / 3;
  const pBarY = (realPoints[0].y + realPoints[1].y + realPoints[2].y) / 3;

  // 2. Centered vectors & cross/dot sums for optimal Z-axis rotation
  let sumCross = 0;
  let sumDot = 0;

  for (let i = 0; i < 3; i++) {
    const six = stlPoints[i].x - sBarX;
    const siy = stlPoints[i].y - sBarY;
    const pix = realPoints[i].x - pBarX;
    const piy = realPoints[i].y - pBarY;

    sumCross += six * piy - siy * pix;
    sumDot += six * pix + siy * piy;
  }

  const thetaRad = Math.atan2(sumCross, sumDot);
  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);

  // 3. Rigid translation T = P_bar - R(theta) * S_bar (strict 1:1 scale)
  const rotSBarX = cosT * sBarX - sinT * sBarY;
  const rotSBarY = sinT * sBarX + cosT * sBarY;
  const txMm = pBarX - rotSBarX;
  const tyMm = pBarY - rotSBarY;

  // 4. Residual RMS error (in mm) across the 3 pairs
  const pairErrors: number[] = [];
  let sumSq = 0;

  for (let i = 0; i < 3; i++) {
    const sx = stlPoints[i].x;
    const sy = stlPoints[i].y;
    const predX = cosT * sx - sinT * sy + txMm;
    const predY = sinT * sx + cosT * sy + tyMm;
    const dx = predX - realPoints[i].x;
    const dy = predY - realPoints[i].y;
    const dist = Math.hypot(dx, dy);
    pairErrors.push(dist);
    sumSq += dx * dx + dy * dy;
  }

  const rmsMm = Math.sqrt(sumSq / 3);

  return {
    thetaRad,
    txMm,
    tyMm,
    zRefMm,
    rmsMm,
    pairErrorsMm: [pairErrors[0], pairErrors[1], pairErrors[2]],
  };
}

export interface Freehand3PtSolution {
  thetaRad: number;
  worldPosMm: Vec3Mm;
  rmsMm: number;
  pairErrorsMm: [number, number, number];
}

/**
 * Freehand (no-ArUco) 3-Point alignment on the camera-facing plane.
 * Keeps the 3D CAD model in true 1:1 mm geometry while solving camera distance (depth Z),
 * in-plane rotation (theta), and XY translation so S1, S2, S3 land directly on top of
 * the 3 physical points tapped on screen.
 */
export function solveFreehandCameraPlaneAlignment(
  viewStlPoints: [Vec3Mm, Vec3Mm, Vec3Mm],
  refPlaneHits: [Vec3Mm, Vec3Mm, Vec3Mm],
  refDepthMm: number
): Freehand3PtSolution | null {
  const vBarX = (viewStlPoints[0].x + viewStlPoints[1].x + viewStlPoints[2].x) / 3;
  const vBarY = (viewStlPoints[0].y + viewStlPoints[1].y + viewStlPoints[2].y) / 3;
  const vBarZ = (viewStlPoints[0].z + viewStlPoints[1].z + viewStlPoints[2].z) / 3;

  const uBarX = (refPlaneHits[0].x + refPlaneHits[1].x + refPlaneHits[2].x) / 3;
  const uBarY = (refPlaneHits[0].y + refPlaneHits[1].y + refPlaneHits[2].y) / 3;

  let sumCross = 0;
  let sumDot = 0;
  let sumV2 = 0;

  for (let i = 0; i < 3; i++) {
    const dvx = viewStlPoints[i].x - vBarX;
    const dvy = viewStlPoints[i].y - vBarY;
    const dux = refPlaneHits[i].x - uBarX;
    const duy = refPlaneHits[i].y - uBarY;

    sumCross += dvx * duy - dvy * dux;
    sumDot += dvx * dux + dvy * duy;
    sumV2 += dvx * dvx + dvy * dvy;
  }

  if (sumV2 < 1e-4) return null;

  const thetaRad = Math.atan2(sumCross, sumDot);
  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);

  const projScale = (cosT * sumDot + sinT * sumCross) / sumV2;
  if (projScale <= 1e-4) return null;

  const realDepthMm = Math.min(25000, Math.max(25, refDepthMm / projScale));
  const k = refDepthMm / realDepthMm;

  const rotVBarX = cosT * vBarX - sinT * vBarY;
  const rotVBarY = sinT * vBarX + cosT * vBarY;

  const txMm = uBarX / k - rotVBarX;
  const tyMm = uBarY / k - rotVBarY;
  const tzMm = -realDepthMm - vBarZ;

  const pairErrors: number[] = [];
  let sumSq = 0;
  for (let i = 0; i < 3; i++) {
    const predX = cosT * viewStlPoints[i].x - sinT * viewStlPoints[i].y + txMm;
    const predY = sinT * viewStlPoints[i].x + cosT * viewStlPoints[i].y + tyMm;
    const targetX = refPlaneHits[i].x / k;
    const targetY = refPlaneHits[i].y / k;
    const dx = predX - targetX;
    const dy = predY - targetY;
    const dist = Math.hypot(dx, dy);
    pairErrors.push(dist);
    sumSq += dx * dx + dy * dy;
  }

  return {
    thetaRad,
    worldPosMm: { x: txMm, y: tyMm, z: tzMm },
    rmsMm: Math.sqrt(sumSq / 3),
    pairErrorsMm: [pairErrors[0], pairErrors[1], pairErrors[2]],
  };
}
