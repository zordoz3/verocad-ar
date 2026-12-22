import * as THREE from 'three';

/**
 * Standard ArUco DICT_4X4_50 first 8 marker bit matrices (4x4 inner bits: 1 = white, 0 = black).
 * Surrounded by a 1-cell solid black border to form a 6x6 fiducial grid.
 */
export const ARUCO_4X4_PATTERNS: Record<number, number[][]> = {
  0: [
    [1, 0, 1, 1],
    [0, 1, 0, 1],
    [0, 0, 1, 1],
    [0, 0, 1, 0],
  ],
  1: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [1, 0, 0, 1],
    [1, 0, 1, 0],
  ],
  2: [
    [0, 0, 1, 1],
    [0, 0, 1, 1],
    [0, 0, 1, 0],
    [1, 1, 0, 1],
  ],
  3: [
    [1, 0, 0, 1],
    [1, 0, 0, 1],
    [0, 1, 0, 0],
    [0, 1, 1, 0],
  ],
  4: [
    [0, 1, 0, 1],
    [0, 1, 0, 0],
    [1, 0, 1, 1],
    [1, 1, 1, 0],
  ],
  5: [
    [1, 0, 1, 0],
    [0, 0, 0, 1],
    [1, 1, 0, 0],
    [0, 1, 1, 1],
  ],
};

export interface ArucoPoseResult {
  detected: boolean;
  markerId: number;
  positionMm: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** Detected marker corners in normalized viewport coords (0..1) */
  cornersNorm: { x: number; y: number }[];
}

interface Point2 {
  x: number;
  y: number;
}

function rotateMatrix90CW(mat: number[][]): number[][] {
  const n = mat.length;
  const out: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      out[c][n - 1 - r] = mat[r][c];
    }
  }
  return out;
}

/**
 * Solves linear system A * x = b using Gaussian elimination with partial pivoting.
 */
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
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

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
 * Computes planar 3x3 homography H mapping 4 source points (src) to 4 destination points (dst).
 */
function computeHomography(src: Point2[], dst: Point2[]): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solveLinearSystem(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

function applyHomography(H: number[], x: number, y: number): Point2 {
  const w = H[6] * x + H[7] * y + H[8];
  const invW = Math.abs(w) > 1e-9 ? 1 / w : 1;
  return {
    x: (H[0] * x + H[1] * y + H[2]) * invW,
    y: (H[3] * x + H[4] * y + H[5]) * invW,
  };
}

/**
 * Orthonormalizes a 3x3 matrix to a proper right-handed rotation matrix in SO(3)
 * using iterative polar decomposition (R <- 0.5 * (R + R^-T)).
 */
function orthonormalizeRotation(r1: THREE.Vector3, r2: THREE.Vector3, r3: THREE.Vector3): THREE.Matrix4 {
  const m = new THREE.Matrix3();
  m.set(r1.x, r2.x, r3.x, r1.y, r2.y, r3.y, r1.z, r2.z, r3.z);

  const inv = new THREE.Matrix3();
  for (let iter = 0; iter < 5; iter++) {
    const det = m.determinant();
    if (Math.abs(det) < 1e-8) break;
    inv.copy(m).invert().transpose();
    const me = m.elements;
    const ie = inv.elements;
    for (let i = 0; i < 9; i++) {
      me[i] = 0.5 * (me[i] + ie[i]);
    }
  }

  const e = m.elements;
  const mat4 = new THREE.Matrix4();
  mat4.set(
    e[0], e[3], e[6], 0,
    e[1], e[4], e[7], 0,
    e[2], e[5], e[8], 0,
    0, 0, 0, 1
  );
  return mat4;
}

/**
 * Decomposes planar homography into exact 6DoF camera-space pose (position in mm + quaternion)
 * matching Three.js right-handed camera coordinates (+X right, +Y up, -Z forward).
 */
function solve6DoFPoseFromCorners(
  cornersPx: Point2[],
  markerSizeMm: number,
  viewportW: number,
  viewportH: number,
  fovDeg: number
): { positionMm: THREE.Vector3; quaternion: THREE.Quaternion } | null {
  const half = markerSizeMm * 0.5;
  // Marker corners in markerGroup local space (Z = 0, +Y up, +X right):
  // Top-Left, Top-Right, Bottom-Right, Bottom-Left
  const objCorners: Point2[] = [
    { x: -half, y: half },
    { x: half, y: half },
    { x: half, y: -half },
    { x: -half, y: -half },
  ];

  // Camera focal length in pixels for Three.js PerspectiveCamera
  const f = (viewportH * 0.5) / Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
  const cx = viewportW * 0.5;
  const cy = viewportH * 0.5;

  // Convert pixel coordinates to normalized Three.js camera rays (x_n right, y_n up, z = -1)
  const normImgCorners: Point2[] = cornersPx.map((p) => ({
    x: (p.x - cx) / f,
    y: -(p.y - cy) / f,
  }));

  const H = computeHomography(objCorners, normImgCorners);
  if (!H) return null;

  // Projection in Three.js camera coords: x_n = X_c / (-Z_c), y_n = Y_c / (-Z_c)
  // => [X_c, Y_c, -Z_c]^T = lambda * H * [X_m, Y_m, 1]^T
  const h1 = new THREE.Vector3(H[0], H[3], -H[6]);
  const h2 = new THREE.Vector3(H[1], H[4], -H[7]);
  const h3 = new THREE.Vector3(H[2], H[5], -H[8]);

  const len1 = h1.length();
  const len2 = h2.length();
  if (len1 < 1e-8 || len2 < 1e-8) return null;

  let lambda = 2 / (len1 + len2);
  // Ensure marker lies in front of camera (Z_c < 0)
  if (h3.z * lambda > 0) {
    lambda = -lambda;
  }

  const r1 = h1.multiplyScalar(lambda);
  const r2 = h2.multiplyScalar(lambda);
  const t = h3.multiplyScalar(lambda);

  // Sanity guard: reject physically impossible depths (< 40mm or > 8000mm)
  if (!Number.isFinite(t.z) || t.z > -40 || t.z < -8000) {
    return null;
  }

  const r3 = new THREE.Vector3().crossVectors(r1, r2).normalize();
  const rotMat = orthonormalizeRotation(r1, r2, r3);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(rotMat);

  return {
    positionMm: t,
    quaternion,
  };
}

/**
 * Ramer-Douglas-Peucker polyline simplification.
 */
function rdpSimplify(pts: Point2[], epsilon: number): Point2[] {
  if (pts.length <= 2) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const lenSq = dx * dx + dy * dy;

  let maxDist = 0;
  let splitIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    let dist: number;
    if (lenSq < 1e-9) {
      dist = Math.hypot(pts[i].x - first.x, pts[i].y - first.y);
    } else {
      const t = Math.max(
        0,
        Math.min(1, ((pts[i].x - first.x) * dx + (pts[i].y - first.y) * dy) / lenSq)
      );
      dist = Math.hypot(pts[i].x - (first.x + t * dx), pts[i].y - (first.y + t * dy));
    }
    if (dist > maxDist) {
      maxDist = dist;
      splitIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(pts.slice(0, splitIdx + 1), epsilon);
    const right = rdpSimplify(pts.slice(splitIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function approxQuadFromHull(pts: Point2[]): Point2[] | null {
  if (pts.length < 4) return null;
  // Find 4 extreme corners via convex hull + RDP
  const sorted = [...pts].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Point2, a: Point2, b: Point2) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  if (hull.length < 4) return null;

  let perimeter = 0;
  for (let i = 0; i < hull.length; i++) {
    const next = hull[(i + 1) % hull.length];
    perimeter += Math.hypot(next.x - hull[i].x, next.y - hull[i].y);
  }

  // Try progressive RDP tolerances to find a clean 4-corner quadrilateral
  for (const frac of [0.035, 0.05, 0.07, 0.09]) {
    const closed = [...hull, hull[0]];
    const simp = rdpSimplify(closed, perimeter * frac);
    const verts = simp.slice(0, -1);
    if (verts.length === 4) {
      // Ensure clockwise ordering in image coords (Y down): TL, TR, BR, BL
      let signedArea = 0;
      for (let i = 0; i < 4; i++) {
        const a = verts[i];
        const b = verts[(i + 1) % 4];
        signedArea += a.x * b.y - b.x * a.y;
      }
      if (signedArea < 0) verts.reverse();
      return verts;
    }
  }
  return null;
}

/**
 * Reusable analysis canvas to avoid per-frame DOM allocations.
 */
let _arucoCanvas: HTMLCanvasElement | null = null;
let _arucoCtx: CanvasRenderingContext2D | null = null;

/**
 * Detects an ArUco 4x4 marker in the live camera video or photo and solves its exact 6DoF pose in mm.
 */
export function detectAruco6DoF(
  source: HTMLVideoElement | HTMLImageElement,
  viewportW: number,
  viewportH: number,
  fitMode: 'cover' | 'contain',
  markerSizeMm: number,
  fovDeg: number
): ArucoPoseResult | null {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH || viewportW <= 0 || viewportH <= 0) return null;

  const targetW = 320;
  const targetH = Math.max(120, Math.round((targetW * viewportH) / viewportW));

  if (!_arucoCanvas) {
    _arucoCanvas = document.createElement('canvas');
    _arucoCtx = _arucoCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!_arucoCtx) return null;

  if (_arucoCanvas.width !== targetW || _arucoCanvas.height !== targetH) {
    _arucoCanvas.width = targetW;
    _arucoCanvas.height = targetH;
  }

  _arucoCtx.fillStyle = '#000000';
  _arucoCtx.fillRect(0, 0, targetW, targetH);

  const srcAspect = srcW / srcH;
  const dstAspect = targetW / targetH;
  let drawW = targetW;
  let drawH = targetH;
  let offX = 0;
  let offY = 0;

  if (fitMode === 'cover') {
    if (srcAspect > dstAspect) {
      drawH = targetH;
      drawW = targetH * srcAspect;
      offX = (targetW - drawW) / 2;
    } else {
      drawW = targetW;
      drawH = targetW / srcAspect;
      offY = (targetH - drawH) / 2;
    }
  } else {
    if (srcAspect > dstAspect) {
      drawW = targetW;
      drawH = targetW / srcAspect;
      offY = (targetH - drawH) / 2;
    } else {
      drawH = targetH;
      drawW = targetH * srcAspect;
      offX = (targetW - drawW) / 2;
    }
  }

  _arucoCtx.drawImage(source, offX, offY, drawW, drawH);
  const imgData = _arucoCtx.getImageData(0, 0, targetW, targetH);
  const data = imgData.data;

  // Grayscale + integral image for fast adaptive thresholding
  const total = targetW * targetH;
  const gray = new Uint8Array(total);
  const integral = new Int32Array((targetW + 1) * (targetH + 1));

  for (let y = 0; y < targetH; y++) {
    let rowSum = 0;
    const rowOff = y * targetW;
    const intRow = (y + 1) * (targetW + 1);
    const prevIntRow = y * (targetW + 1);
    for (let x = 0; x < targetW; x++) {
      const idx = (rowOff + x) * 4;
      const g = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
      gray[rowOff + x] = g;
      rowSum += g;
      integral[intRow + x + 1] = integral[prevIntRow + x + 1] + rowSum;
    }
  }

  // Binary dark-pixel mask (black marker borders = 1)
  const dark = new Uint8Array(total);
  const rad = 9;
  for (let y = 0; y < targetH; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(targetH - 1, y + rad);
    for (let x = 0; x < targetW; x++) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(targetW - 1, x + rad);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (targetW + 1) + (x1 + 1)] -
        integral[y0 * (targetW + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (targetW + 1) + x0] +
        integral[y0 * (targetW + 1) + x0];
      const mean = sum / area;
      if (gray[y * targetW + x] < mean - 10) {
        dark[y * targetW + x] = 1;
      }
    }
  }

  // Connected component labeling on dark regions to find candidate square marker borders
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const minPixels = 80;
  const maxPixels = Math.floor(total * 0.45);
  const unitCorners: Point2[] = [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6, y: 6 },
    { x: 0, y: 6 },
  ];

  let bestMatch: {
    id: number;
    corners: Point2[];
    hamming: number;
    area: number;
  } | null = null;

  for (let y = 2; y < targetH - 2; y += 2) {
    for (let x = 2; x < targetW - 2; x += 2) {
      const startIdx = y * targetW + x;
      if (!dark[startIdx] || visited[startIdx]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      const boundaryPts: Point2[] = [];

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % targetW;
        const cy = (cur - cx) / targetW;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        let isEdge = false;
        const neighbors = [cur - 1, cur + 1, cur - targetW, cur + targetW];
        for (const nb of neighbors) {
          if (nb < 0 || nb >= total) continue;
          if (!dark[nb]) {
            isEdge = true;
          } else if (!visited[nb]) {
            visited[nb] = 1;
            if (tail < total) queue[tail++] = nb;
          }
        }
        if (isEdge && boundaryPts.length < 400) {
          boundaryPts.push({ x: cx, y: cy });
        }
      }

      const count = tail;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (count < minPixels || count > maxPixels) continue;
      if (bw < 18 || bh < 18 || bw > targetW * 0.85 || bh > targetH * 0.85) continue;
      const aspect = bw / bh;
      if (aspect < 0.35 || aspect > 2.8) continue;

      const quad = approxQuadFromHull(boundaryPts);
      if (!quad) continue;

      // Sample 6x6 grid inside quad via homography
      const H = computeHomography(unitCorners, quad);
      if (!H) continue;

      // Compute local min/max luminance inside the quad for crisp bit classification
      const cellLuma: number[][] = Array.from({ length: 6 }, () => new Array(6).fill(0));
      let minL = 255;
      let maxL = 0;

      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 6; c++) {
          const p = applyHomography(H, c + 0.5, r + 0.5);
          const px = Math.round(p.x);
          const py = Math.round(p.y);
          if (px < 1 || px >= targetW - 1 || py < 1 || py >= targetH - 1) {
            minL = -1;
            break;
          }
          // 3x3 average at cell center
          const avg =
            (gray[(py - 1) * targetW + (px - 1)] +
              gray[(py - 1) * targetW + px] +
              gray[(py - 1) * targetW + (px + 1)] +
              gray[py * targetW + (px - 1)] +
              gray[py * targetW + px] +
              gray[py * targetW + (px + 1)] +
              gray[(py + 1) * targetW + (px - 1)] +
              gray[(py + 1) * targetW + px] +
              gray[(py + 1) * targetW + (px + 1)]) /
            9;
          cellLuma[r][c] = avg;
          if (avg < minL) minL = avg;
          if (avg > maxL) maxL = avg;
        }
        if (minL < 0) break;
      }

      if (minL < 0 || maxL - minL < 38) continue;
      const midThresh = (minL + maxL) * 0.5;

      // Verify outer 1-cell border is black (allow max 1 noisy cell out of 20)
      let borderErrors = 0;
      for (let i = 0; i < 6; i++) {
        if (cellLuma[0][i] > midThresh) borderErrors++;
        if (cellLuma[5][i] > midThresh) borderErrors++;
      }
      for (let r = 1; r < 5; r++) {
        if (cellLuma[r][0] > midThresh) borderErrors++;
        if (cellLuma[r][5] > midThresh) borderErrors++;
      }
      if (borderErrors > 1) continue;

      // Extract inner 4x4 bits
      const bits: number[][] = Array.from({ length: 4 }, (_, r) =>
        Array.from({ length: 4 }, (_, c) => (cellLuma[r + 1][c + 1] > midThresh ? 1 : 0))
      );

      // Match against known 4x4 ArUco dictionary across all 4 rotations
      for (const [idStr, basePattern] of Object.entries(ARUCO_4X4_PATTERNS)) {
        let pat = basePattern;
        for (let rot = 0; rot < 4; rot++) {
          let hamming = 0;
          for (let r = 0; r < 4; r++) {
            for (let c = 0; c < 4; c++) {
              if (bits[r][c] !== pat[r][c]) hamming++;
            }
          }
          if (hamming <= 1) {
            // Reorder quad corners so index 0 is true Top-Left of marker
            const alignedCorners: Point2[] = [
              quad[(rot) % 4],
              quad[(rot + 1) % 4],
              quad[(rot + 2) % 4],
              quad[(rot + 3) % 4],
            ];
            const area = bw * bh;
            if (!bestMatch || hamming < bestMatch.hamming || area > bestMatch.area) {
              bestMatch = {
                id: Number(idStr),
                corners: alignedCorners,
                hamming,
                area,
              };
            }
          }
          pat = rotateMatrix90CW(pat);
        }
      }
    }
  }

  if (!bestMatch) return null;

  // Map corners back to full viewport pixel coordinates
  const scaleX = viewportW / targetW;
  const scaleY = viewportH / targetH;
  const fullCornersPx: Point2[] = bestMatch.corners.map((p) => ({
    x: p.x * scaleX,
    y: p.y * scaleY,
  }));

  const pose = solve6DoFPoseFromCorners(
    fullCornersPx,
    markerSizeMm,
    viewportW,
    viewportH,
    fovDeg
  );
  if (!pose) return null;

  return {
    detected: true,
    markerId: bestMatch.id,
    positionMm: pose.positionMm,
    quaternion: pose.quaternion,
    cornersNorm: bestMatch.corners.map((p) => ({
      x: p.x / targetW,
      y: p.y / targetH,
    })),
  };
}
