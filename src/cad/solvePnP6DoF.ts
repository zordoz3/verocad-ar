import * as THREE from 'three';
import { ScreenPoint2D, Vec3Mm } from '../types/cad';

/**
 * Pure-TypeScript 6DoF Perspective-n-Point (SolvePnP) 3D Alignment Solver.
 * Given 4+ 3D points on the CAD model (mm) and 4+ corresponding 2D screen pixels
 * from the camera/photo, solves the exact 6DoF camera-space pose (positionMm + quaternion)
 * minimizing nonlinear perspective reprojection error via Levenberg-Marquardt.
 *
 * Works for BOTH coplanar points (e.g. 4 corners of a flat plate/bow) and non-coplanar
 * 3D points (e.g. welded steel structures up to 1700 mm) with exact 1:1 metric depth!
 */

export interface SolvePnPResult {
  positionMm: THREE.Vector3;
  quaternion: THREE.Quaternion;
  reprojectionRmsPx: number;
  pairErrorsPx: number[];
}

function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-11) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Projects 3D CAD point P (mm) through Three.js camera pose (R, t) into screen pixel (u, v).
 * Three.js camera looks down -Z: u = cx + f * (Xc / -Zc), v = cy - f * (Yc / -Zc).
 */
function projectPoint(
  p: Vec3Mm,
  q: THREE.Quaternion,
  t: THREE.Vector3,
  fPx: number,
  cx: number,
  cy: number,
  out: { u: number; v: number }
): boolean {
  const v3 = new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(q).add(t);
  const depth = -v3.z;
  if (depth < 5) return false;
  out.u = cx + (fPx * v3.x) / depth;
  out.v = cy - (fPx * v3.y) / depth;
  return true;
}

/**
 * Computes an initial 6DoF pose estimate from the 4 correspondences using the user's
 * Step 1 inspection view quaternion (or planar centroid/scale estimate) so LM starts
 * well inside the global convergence basin.
 */
function buildInitialGuess(
  cadPts: Vec3Mm[],
  screenPts: ScreenPoint2D[],
  initialQuat: THREE.Quaternion,
  fPx: number,
  cx: number,
  cy: number
): { q: THREE.Quaternion; t: THREE.Vector3 } {
  const n = cadPts.length;
  // Rotate CAD points by initialQuat to estimate 2D in-plane roll & scale
  const rotPts = cadPts.map((p) => new THREE.Vector3(p.x, p.y, p.z).applyQuaternion(initialQuat));

  let mCadX = 0;
  let mCadY = 0;
  let mCadZ = 0;
  let mScrX = 0;
  let mScrY = 0;
  for (let i = 0; i < n; i++) {
    mCadX += rotPts[i].x;
    mCadY += rotPts[i].y;
    mCadZ += rotPts[i].z;
    mScrX += screenPts[i].x;
    mScrY += screenPts[i].y;
  }
  mCadX /= n;
  mCadY /= n;
  mCadZ /= n;
  mScrX /= n;
  mScrY /= n;

  // Estimate 2D similarity (roll + scale) from rotated CAD XY to screen XY (note screen +Y is down!)
  let denom = 0;
  let numA = 0;
  let numB = 0;
  for (let i = 0; i < n; i++) {
    const ux = rotPts[i].x - mCadX;
    const uy = rotPts[i].y - mCadY;
    const vx = screenPts[i].x - mScrX;
    const vy = -(screenPts[i].y - mScrY); // flip screen Y to Three.js +Y up
    denom += ux * ux + uy * uy;
    numA += ux * vx + uy * vy;
    numB += ux * vy - uy * vx;
  }

  let roll = 0;
  let pxPerMm = 1;
  if (denom > 1e-4) {
    const c = numA / denom;
    const s = numB / denom;
    roll = Math.atan2(s, c);
    pxPerMm = Math.max(0.05, Math.hypot(c, s));
  }

  const qRoll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll);
  const q = initialQuat.clone().premultiply(qRoll);

  // Depth from pinhole relation: pxPerMm = fPx / depth -> depth = fPx / pxPerMm
  const depth = THREE.MathUtils.clamp(fPx / pxPerMm, 50, 15000);
  const centRot = new THREE.Vector3(mCadX, mCadY, mCadZ).applyQuaternion(qRoll);

  const tx = ((mScrX - cx) * depth) / fPx - centRot.x;
  const ty = -((mScrY - cy) * depth) / fPx - centRot.y;
  const tz = -depth - centRot.z;

  return { q, t: new THREE.Vector3(tx, ty, tz) };
}

/**
 * Solves exact 6DoF Perspective-n-Point (PnP) via Levenberg-Marquardt nonlinear least squares
 * with multi-start pitch/yaw perturbations to avoid planar reflection local minima.
 */
export function solvePnP6DoF(params: {
  cadPointsMm: Vec3Mm[];
  screenPointsPx: ScreenPoint2D[];
  viewportW: number;
  viewportH: number;
  fovDeg: number;
  initialViewQuat: THREE.Quaternion;
}): SolvePnPResult | null {
  const { cadPointsMm, screenPointsPx, viewportW, viewportH, fovDeg, initialViewQuat } = params;
  const n = Math.min(cadPointsMm.length, screenPointsPx.length);
  if (n < 4 || viewportW <= 0 || viewportH <= 0) return null;

  const fPx = viewportH / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5)));
  const cx = viewportW * 0.5;
  const cy = viewportH * 0.5;

  const baseGuess = buildInitialGuess(cadPointsMm, screenPointsPx, initialViewQuat, fPx, cx, cy);

  // Multi-start seeds (base guess + ±28° pitch & yaw tilts) prevent getting trapped in planar mirror minima
  const starts: { q: THREE.Quaternion; t: THREE.Vector3 }[] = [
    baseGuess,
    {
      q: baseGuess.q.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.5)),
      t: baseGuess.t.clone(),
    },
    {
      q: baseGuess.q.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.5)),
      t: baseGuess.t.clone(),
    },
    {
      q: baseGuess.q.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5)),
      t: baseGuess.t.clone(),
    },
  ];

  const axX = new THREE.Vector3(1, 0, 0);
  const axY = new THREE.Vector3(0, 1, 0);
  const axZ = new THREE.Vector3(0, 0, 1);

  const applyDeltaPose = (
    q: THREE.Quaternion,
    t: THREE.Vector3,
    d: number[]
  ): { q: THREE.Quaternion; t: THREE.Vector3 } => {
    const qn = q.clone();
    if (d[0] !== 0) qn.premultiply(new THREE.Quaternion().setFromAxisAngle(axX, d[0]));
    if (d[1] !== 0) qn.premultiply(new THREE.Quaternion().setFromAxisAngle(axY, d[1]));
    if (d[2] !== 0) qn.premultiply(new THREE.Quaternion().setFromAxisAngle(axZ, d[2]));
    qn.normalize();
    return { q: qn, t: new THREE.Vector3(t.x + d[3], t.y + d[4], t.z + d[5]) };
  };

  const computeResiduals = (q: THREE.Quaternion, t: THREE.Vector3): number[] | null => {
    const res: number[] = new Array(n * 2);
    const pr = { u: 0, v: 0 };
    for (let i = 0; i < n; i++) {
      if (!projectPoint(cadPointsMm[i], q, t, fPx, cx, cy, pr)) return null;
      res[i * 2] = pr.u - screenPointsPx[i].x;
      res[i * 2 + 1] = pr.v - screenPointsPx[i].y;
    }
    return res;
  };

  const costOf = (res: number[]): number => {
    let s = 0;
    for (let i = 0; i < res.length; i++) s += res[i] * res[i];
    return s;
  };

  let bestQ = baseGuess.q.clone();
  let bestT = baseGuess.t.clone();
  let bestCost = Infinity;

  const eps = [1e-4, 1e-4, 1e-4, 0.05, 0.05, 0.05];

  for (const start of starts) {
    let q = start.q.clone();
    let t = start.t.clone();
    let res = computeResiduals(q, t);
    if (!res) continue;
    let cost = costOf(res);
    let lambda = 1e-2;

    for (let iter = 0; iter < 35; iter++) {
      // Numerical Jacobian J (2n x 6)
      const J: number[][] = Array.from({ length: 2 * n }, () => new Array(6).fill(0));
      let jacOk = true;

      for (let col = 0; col < 6; col++) {
        const d = [0, 0, 0, 0, 0, 0];
        d[col] = eps[col];
        const pert = applyDeltaPose(q, t, d);
        const rPert = computeResiduals(pert.q, pert.t);
        if (!rPert) {
          jacOk = false;
          break;
        }
        for (let row = 0; row < 2 * n; row++) {
          J[row][col] = (rPert[row] - res[row]) / eps[col];
        }
      }
      if (!jacOk) break;

      // Build normal equations (J^T J + lambda * diag(J^T J)) * delta = -J^T * res
      const H: number[][] = Array.from({ length: 6 }, () => new Array(6).fill(0));
      const g: number[] = new Array(6).fill(0);

      for (let r = 0; r < 2 * n; r++) {
        for (let i = 0; i < 6; i++) {
          g[i] -= J[r][i] * res[r];
          for (let j = i; j < 6; j++) {
            H[i][j] += J[r][i] * J[r][j];
          }
        }
      }
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < i; j++) H[i][j] = H[j][i];
        H[i][i] += lambda * Math.max(H[i][i], 1e-3);
      }

      const delta = solveLinearSystem(H, g);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      const cand = applyDeltaPose(q, t, delta);
      const candRes = computeResiduals(cand.q, cand.t);
      if (candRes && cand.t.z < -25) {
        const candCost = costOf(candRes);
        if (candCost < cost) {
          q = cand.q;
          t = cand.t;
          res = candRes;
          const improvement = cost - candCost;
          cost = candCost;
          lambda = Math.max(1e-5, lambda * 0.35);
          if (improvement < 1e-4) break;
          continue;
        }
      }
      lambda = Math.min(1e4, lambda * 5);
    }

    if (cost < bestCost) {
      bestCost = cost;
      bestQ = q.clone();
      bestT = t.clone();
    }
  }

  const finalRes = computeResiduals(bestQ, bestT);
  if (!finalRes) return null;

  const pairErrorsPx: number[] = [];
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const ex = finalRes[i * 2];
    const ey = finalRes[i * 2 + 1];
    const err = Math.hypot(ex, ey);
    pairErrorsPx.push(Number(err.toFixed(1)));
    sumSq += ex * ex + ey * ey;
  }

  return {
    positionMm: bestT,
    quaternion: bestQ,
    reprojectionRmsPx: Number(Math.sqrt(sumSq / n).toFixed(2)),
    pairErrorsPx,
  };
}
