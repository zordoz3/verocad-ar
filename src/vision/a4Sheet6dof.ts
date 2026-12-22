import * as THREE from 'three';

/**
 * Pure TypeScript real-time 6DoF planar pose tracker using a blank white A4 sheet (297 × 210 mm)
 * as a 1:1 metric spatial anchor — zero external WASM / OpenCV dependencies, tuned for 30+ fps on iOS Safari.
 */

export const A4_LONG_MM = 297;
export const A4_SHORT_MM = 210;
export const A4_HALF_LONG_MM = A4_LONG_MM * 0.5; // 148.5 mm
export const A4_HALF_SHORT_MM = A4_SHORT_MM * 0.5; // 105.0 mm
export const A4_ASPECT = A4_LONG_MM / A4_SHORT_MM; // ~1.4142857

export const A4_LOSS_HOLD_MS = 400;
const CORNER_EMA_ALPHA = 0.35;
const PROCESS_WIDTH = 320;

export interface Point2D {
  x: number;
  y: number;
}

export interface A4TrackFrameResult {
  /** True while actively detected OR within the 400ms grace hold window */
  locked: boolean;
  /** True only when detected on the current frame */
  freshDetection: boolean;
  /** 6DoF position of the A4 sheet center in Three.js camera space (mm) */
  positionMm: THREE.Vector3 | null;
  /** 6DoF orientation of the A4 sheet in Three.js camera space (+X right along 297mm, +Y up along 210mm, +Z up out of paper) */
  quaternion: THREE.Quaternion | null;
  /** Smoothed 4 corners in full viewport pixel coordinates: [CantoZero(TL), TR, BR, BL] */
  cornersViewportPx: [Point2D, Point2D, Point2D, Point2D] | null;
}

// Canonical A4 sheet corners in mm (image/CV plane coordinates: +X right, +Y down)
// Index 0 = Canto Zero (-148.5, -105), 1 = (+148.5, -105), 2 = (+148.5, +105), 3 = (-148.5, +105)
const A4_OBJ_CORNERS_MM: [Point2D, Point2D, Point2D, Point2D] = [
  { x: -A4_HALF_LONG_MM, y: -A4_HALF_SHORT_MM },
  { x: A4_HALF_LONG_MM, y: -A4_HALF_SHORT_MM },
  { x: A4_HALF_LONG_MM, y: A4_HALF_SHORT_MM },
  { x: -A4_HALF_LONG_MM, y: A4_HALF_SHORT_MM },
];

/**
 * Solves an 8×8 linear system A * x = b via Gaussian elimination with partial pivoting.
 */
function solveLinearSystem8x8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M: number[][] = new Array(n);
  for (let i = 0; i < n; i++) {
    M[i] = [
      A[i][0],
      A[i][1],
      A[i][2],
      A[i][3],
      A[i][4],
      A[i][5],
      A[i][6],
      A[i][7],
      b[i],
    ];
  }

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

  return [
    M[0][n],
    M[1][n],
    M[2][n],
    M[3][n],
    M[4][n],
    M[5][n],
    M[6][n],
    M[7][n],
  ];
}

/**
 * Computes planar 3×3 homography H mapping 4 planar source points (mm) to 4 normalized image points.
 */
function computeHomographyDLT(
  src: [Point2D, Point2D, Point2D, Point2D],
  dst: [Point2D, Point2D, Point2D, Point2D]
): number[] | null {
  const A: number[][] = new Array(8);
  const b: number[] = new Array(8);

  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A[i * 2] = [x, y, 1, 0, 0, 0, -u * x, -u * y];
    b[i * 2] = u;
    A[i * 2 + 1] = [0, 0, 0, x, y, 1, -v * x, -v * y];
    b[i * 2 + 1] = v;
  }

  const h = solveLinearSystem8x8(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/**
 * Decomposes planar homography H into a metric 6DoF Three.js camera-space pose + aspect quality metrics.
 */
function decomposeA4Homography(
  cornersViewportPx: [Point2D, Point2D, Point2D, Point2D],
  viewportW: number,
  viewportH: number,
  fovDeg: number
): {
  positionMm: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scaleRatio: number;
  orthoError: number;
} | null {
  // Exact mathematical focal length synchronized with Three.js PerspectiveCamera
  const f = (viewportH * 0.5) / Math.tan((fovDeg * Math.PI) / 180 / 2);
  const cx = viewportW * 0.5;
  const cy = viewportH * 0.5;

  // Normalized image coordinates: u_n = (u - cx) / f, v_n = (v - cy) / f
  const normCorners: [Point2D, Point2D, Point2D, Point2D] = [
    { x: (cornersViewportPx[0].x - cx) / f, y: (cornersViewportPx[0].y - cy) / f },
    { x: (cornersViewportPx[1].x - cx) / f, y: (cornersViewportPx[1].y - cy) / f },
    { x: (cornersViewportPx[2].x - cx) / f, y: (cornersViewportPx[2].y - cy) / f },
    { x: (cornersViewportPx[3].x - cx) / f, y: (cornersViewportPx[3].y - cy) / f },
  ];

  const H = computeHomographyDLT(A4_OBJ_CORNERS_MM, normCorners);
  if (!H) return null;

  // Columns h1, h2, h3 of H; ensure h3[2] > 0 (otherwise multiply H by -1)
  const sign = H[8] < 0 ? -1 : 1;
  const h1 = new THREE.Vector3(H[0] * sign, H[3] * sign, H[6] * sign);
  const h2 = new THREE.Vector3(H[1] * sign, H[4] * sign, H[7] * sign);
  const h3 = new THREE.Vector3(H[2] * sign, H[5] * sign, H[8] * sign);

  const len1 = h1.length();
  const len2 = h2.length();
  if (len1 < 1e-8 || len2 < 1e-8) return null;

  // Perspective-invariant A4 aspect ratio metric:
  // If physical quad truly has 297:210 aspect ratio, ||h1|| and ||h2|| are equal (ratio ≈ 1.0).
  const scaleRatio = Math.min(len1, len2) / Math.max(len1, len2);

  // Scale factor lambda = 2 / (||h1|| + ||h2||)
  const lambda = 2 / (len1 + len2);

  const r1 = h1.multiplyScalar(lambda);
  const r2 = h2.multiplyScalar(lambda);
  const tCv = h3.multiplyScalar(lambda);

  // Depth sanity guard in CV camera coords (+Z forward, in mm): 120 mm to 4500 mm
  if (!Number.isFinite(tCv.z) || tCv.z < 120 || tCv.z > 4500) {
    return null;
  }

  // Orthonormalize basis:
  // r1 = normalize(r1); r2 = normalize(r2 - dot(r1, r2) * r1); r3 = cross(r1, r2)
  r1.normalize();
  const rawDot = r1.dot(r2);
  const orthoError = Math.abs(rawDot);
  r2.addScaledVector(r1, -rawDot);
  if (r2.lengthSq() < 1e-6) return null;
  r2.normalize();
  const r3 = new THREE.Vector3().crossVectors(r1, r2).normalize();

  // Convert from image/CV space (+X right, +Y down, +Z forward)
  // to Three.js camera space (+X right, +Y up, -Z forward):
  //   S = diag(1, -1, -1) maps CV camera vectors into Three.js camera vectors.
  //   For the A4 workbench anchor frame (a4AnchorGroup) so an STL resting on Z=0
  //   rises UPWARD (+Z) out of the paper toward the camera:
  //     X_anchor = S * r1        (+X along 297mm long edge, rightward)
  //     Y_anchor = -(S * r2)     (+Y along 210mm short edge, upward toward Canto Zero)
  //     Z_anchor = -(S * r3)     (+Z = X_anchor × Y_anchor, upward out of the A4 plane)
  //     t_three  = S * tCv       (position in Three.js camera space, Z < 0)
  const xAxis = new THREE.Vector3(r1.x, -r1.y, -r1.z).normalize();
  const yAxis = new THREE.Vector3(-r2.x, r2.y, r2.z).normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();

  const rotMat = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(rotMat);
  const positionMm = new THREE.Vector3(tCv.x, -tCv.y, -tCv.z);

  return {
    positionMm,
    quaternion,
    scaleRatio,
    orthoError,
  };
}

/**
 * Computes Otsu's dynamic threshold over a 256-bin grayscale histogram,
 * returning both the threshold and class means so we can verify real paper-vs-bench contrast.
 */
function computeOtsuThreshold(
  hist: Int32Array,
  totalPixels: number
): { threshold: number; fgMean: number; bgMean: number; p80: number } {
  let sumAll = 0;
  let cum80 = 0;
  const target80 = totalPixels * 0.8;
  let p80 = 180;
  let found80 = false;

  for (let i = 0; i < 256; i++) {
    const c = hist[i];
    sumAll += i * c;
    cum80 += c;
    if (!found80 && cum80 >= target80) {
      p80 = i;
      found80 = true;
    }
  }

  let sumBg = 0;
  let weightBg = 0;
  let maxBetween = -1;
  let bestT = 160;
  let bestBgMean = 80;
  let bestFgMean = 200;

  for (let t = 0; t < 255; t++) {
    weightBg += hist[t];
    if (weightBg === 0) continue;
    const weightFg = totalPixels - weightBg;
    if (weightFg === 0) break;

    sumBg += t * hist[t];
    const meanBg = sumBg / weightBg;
    const meanFg = (sumAll - sumBg) / weightFg;
    const diff = meanFg - meanBg;
    const between = weightBg * weightFg * diff * diff;
    if (between > maxBetween) {
      maxBetween = between;
      bestT = t;
      bestBgMean = meanBg;
      bestFgMean = meanFg;
    }
  }

  return {
    threshold: bestT,
    fgMean: bestFgMean,
    bgMean: bestBgMean,
    p80,
  };
}

function cross2D(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Andrew's Monotone Chain convex hull (returns vertices in clockwise order in image Y-down coords).
 */
function convexHull(points: Point2D[]): Point2D[] {
  if (points.length < 3) return points;
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));

  const lower: Point2D[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function polygonAreaSigned(pts: Point2D[]): number {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function polygonPerimeter(pts: Point2D[]): number {
  let p = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    p += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return p;
}

/**
 * Ramer-Douglas-Peucker simplification (approxPolyDP).
 */
function rdpSimplify(pts: Point2D[], epsilon: number): Point2D[] {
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
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/**
 * Simplifies a convex hull into an exact 4-corner clockwise quadrilateral using Douglas-Peucker,
 * with a fallback smallest-triangle reduction if RDP jumps from 5 to 3 vertices.
 */
function simplifyHullToQuad(hull: Point2D[]): [Point2D, Point2D, Point2D, Point2D] | null {
  if (hull.length < 4) return null;

  // Start closed polyline at vertex furthest from centroid so RDP split aligns cleanly with a true corner
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < hull.length; i++) {
    cx += hull[i].x;
    cy += hull[i].y;
  }
  cx /= hull.length;
  cy /= hull.length;

  let startIdx = 0;
  let maxDistSq = -1;
  for (let i = 0; i < hull.length; i++) {
    const d2 = (hull[i].x - cx) ** 2 + (hull[i].y - cy) ** 2;
    if (d2 > maxDistSq) {
      maxDistSq = d2;
      startIdx = i;
    }
  }

  const rotated: Point2D[] = [];
  for (let i = 0; i < hull.length; i++) {
    rotated.push(hull[(startIdx + i) % hull.length]);
  }
  const closed = [...rotated, rotated[0]];
  const perim = polygonPerimeter(hull);
  const hullArea = Math.abs(polygonAreaSigned(hull));
  if (perim < 40 || hullArea < 100) return null;

  let quad: Point2D[] | null = null;
  for (const frac of [0.02, 0.03, 0.04, 0.055, 0.07, 0.09]) {
    const simplified = rdpSimplify(closed, perim * frac);
    const verts = simplified.slice(0, -1);
    if (verts.length === 4) {
      quad = verts;
      break;
    }
    if (verts.length > 4 && verts.length <= 7 && !quad) {
      // Greedily remove the vertex forming the smallest triangle with its neighbors until 4 remain
      const reduced = [...verts];
      while (reduced.length > 4) {
        let minTriArea = Infinity;
        let removeIdx = 0;
        for (let i = 0; i < reduced.length; i++) {
          const prev = reduced[(i - 1 + reduced.length) % reduced.length];
          const curr = reduced[i];
          const next = reduced[(i + 1) % reduced.length];
          const tri = Math.abs(cross2D(prev, curr, next)) * 0.5;
          if (tri < minTriArea) {
            minTriArea = tri;
            removeIdx = i;
          }
        }
        reduced.splice(removeIdx, 1);
      }
      quad = reduced;
    }
  }

  if (!quad || quad.length !== 4) return null;

  // Ensure clockwise order in image coords (Y down): signedArea > 0
  if (polygonAreaSigned(quad) < 0) {
    quad.reverse();
  }

  // Verify convexity and high rectangular fill ratio vs convex hull
  const qArea = Math.abs(polygonAreaSigned(quad));
  if (qArea / hullArea < 0.86) return null;

  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    if (cross2D(a, b, c) <= 0) return null;

    // Interior angle check (between 28° and 152° in perspective)
    const v1x = a.x - b.x;
    const v1y = a.y - b.y;
    const v2x = c.x - b.x;
    const v2y = c.y - b.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 12 || l2 < 12) return null;
    const cosAngle = (v1x * v2x + v1y * v2y) / (l1 * l2);
    if (Math.abs(cosAngle) > 0.88) return null;
  }

  return [quad[0], quad[1], quad[2], quad[3]];
}

function edgeLen(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * Stateful real-time A4 sheet 6DoF tracker with temporal corner continuity, EMA smoothing (0.35),
 * 180° flip support, and 400 ms tracking persistence on brief occlusions.
 */
export class A4SheetTracker {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;

  // Reusable typed buffers (zero GC per frame)
  private bufSize = 0;
  private gray = new Uint8Array(0);
  private mask = new Uint8Array(0);
  private visited = new Uint8Array(0);
  private queue = new Int32Array(0);
  private hist = new Int32Array(256);

  // Temporal tracking state (stored in full viewport pixels)
  private smoothedCorners: [Point2D, Point2D, Point2D, Point2D] | null = null;
  private lastValidPos: THREE.Vector3 | null = null;
  private lastValidQuat: THREE.Quaternion | null = null;
  private lastValidTimeMs = 0;

  public reset(): void {
    this.smoothedCorners = null;
    this.lastValidPos = null;
    this.lastValidQuat = null;
    this.lastValidTimeMs = 0;
  }

  /**
   * Instantly rotates the A4 reference by 180° around its Z normal by cyclically shifting
   * the tracked corner indices [0,1,2,3] -> [2,3,0,1] (Canto Zero moves to the opposite corner).
   */
  public rotate180(): A4TrackFrameResult | null {
    if (this.smoothedCorners) {
      const [c0, c1, c2, c3] = this.smoothedCorners;
      this.smoothedCorners = [c2, c3, c0, c1];
    }
    if (this.lastValidQuat) {
      const flipZ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
      this.lastValidQuat = this.lastValidQuat.clone().multiply(flipZ);
    }
    if (this.lastValidPos && this.lastValidQuat && this.smoothedCorners) {
      return {
        locked: true,
        freshDetection: true,
        positionMm: this.lastValidPos,
        quaternion: this.lastValidQuat,
        cornersViewportPx: this.smoothedCorners,
      };
    }
    return null;
  }

  private ensureBuffers(total: number): void {
    if (this.bufSize === total) return;
    this.bufSize = total;
    this.gray = new Uint8Array(total);
    this.mask = new Uint8Array(total);
    this.visited = new Uint8Array(total);
    this.queue = new Int32Array(total);
  }

  public processFrame(
    source: HTMLVideoElement | HTMLImageElement,
    viewportW: number,
    viewportH: number,
    fitMode: 'cover' | 'contain',
    fovDeg: number,
    nowMs: number = performance.now()
  ): A4TrackFrameResult {
    const holdFallback = (): A4TrackFrameResult => {
      if (
        this.lastValidPos &&
        this.lastValidQuat &&
        this.smoothedCorners &&
        nowMs - this.lastValidTimeMs <= A4_LOSS_HOLD_MS
      ) {
        return {
          locked: true,
          freshDetection: false,
          positionMm: this.lastValidPos,
          quaternion: this.lastValidQuat,
          cornersViewportPx: this.smoothedCorners,
        };
      }
      // Grace period expired: reset temporal corners so next detection re-acquires cleanly
      if (this.lastValidTimeMs > 0 && nowMs - this.lastValidTimeMs > A4_LOSS_HOLD_MS) {
        this.smoothedCorners = null;
      }
      return {
        locked: false,
        freshDetection: false,
        positionMm: null,
        quaternion: null,
        cornersViewportPx: null,
      };
    };

    const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
    const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
    if (!srcW || !srcH || viewportW <= 0 || viewportH <= 0) {
      return holdFallback();
    }

    const w = PROCESS_WIDTH;
    const h = Math.max(120, Math.round((w * viewportH) / viewportW));

    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.ctx) return holdFallback();

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, w, h);

    // Draw respecting exact CSS object-cover / object-contain geometry
    const srcAspect = srcW / srcH;
    const dstAspect = w / h;
    let drawW = w;
    let drawH = h;
    let offX = 0;
    let offY = 0;

    if (fitMode === 'cover') {
      if (srcAspect > dstAspect) {
        drawH = h;
        drawW = h * srcAspect;
        offX = (w - drawW) * 0.5;
      } else {
        drawW = w;
        drawH = w / srcAspect;
        offY = (h - drawH) * 0.5;
      }
    } else {
      if (srcAspect > dstAspect) {
        drawW = w;
        drawH = w / srcAspect;
        offY = (h - drawH) * 0.5;
      } else {
        drawH = h;
        drawW = h * srcAspect;
        offX = (w - drawW) * 0.5;
      }
    }

    this.ctx.drawImage(source, offX, offY, drawW, drawH);
    const imgData = this.ctx.getImageData(0, 0, w, h).data;

    const total = w * h;
    this.ensureBuffers(total);
    this.hist.fill(0);

    // a) Grayscale conversion + histogram + neutral white saturation preference
    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      // Penalize strongly saturated colors slightly so blank white A4 paper stands out cleanly
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const chroma = maxC - minC;
      const whiteScore = chroma > 55 ? Math.max(0, lum - ((chroma - 55) >> 1)) : lum;
      this.gray[i] = whiteScore;
      this.hist[whiteScore]++;
    }

    const otsu = computeOtsuThreshold(this.hist, total);
    // Require clear luminance separation between white sheet and darker background
    if (otsu.fgMean - otsu.bgMean < 16 || otsu.fgMean < 105) {
      return holdFallback();
    }

    // Blend Otsu with upper-percentile floor to reject dim tabletops
    const threshold = Math.max(otsu.threshold, Math.min(otsu.p80, 132), 100);

    for (let i = 0; i < total; i++) {
      this.mask[i] = this.gray[i] >= threshold ? 1 : 0;
    }
    this.visited.fill(0);

    // b) Find largest bright connected component (>= 3% of screen area)
    const minArea = Math.floor(total * 0.03);
    const maxArea = Math.floor(total * 0.88);
    const borderMargin = 2;

    let bestCandidate: {
      quadViewport: [Point2D, Point2D, Point2D, Point2D];
      pose: {
        positionMm: THREE.Vector3;
        quaternion: THREE.Quaternion;
        scaleRatio: number;
        orthoError: number;
      };
      area: number;
    } | null = null;

    const scaleX = viewportW / w;
    const scaleY = viewportH / h;

    for (let y = 2; y < h - 2; y += 2) {
      for (let x = 2; x < w - 2; x += 2) {
        const startIdx = y * w + x;
        if (!this.mask[startIdx] || this.visited[startIdx]) continue;

        let head = 0;
        let tail = 0;
        this.queue[tail++] = startIdx;
        this.visited[startIdx] = 1;

        const boundary: Point2D[] = [];
        let touchesBorder = false;

        while (head < tail) {
          const cur = this.queue[head++];
          const cx = cur % w;
          const cy = (cur - cx) / w;

          if (
            cx <= borderMargin ||
            cx >= w - 1 - borderMargin ||
            cy <= borderMargin ||
            cy >= h - 1 - borderMargin
          ) {
            touchesBorder = true;
          }

          let isBoundary = false;
          // 4-connected flood fill
          if (cx > 0) {
            const nb = cur - 1;
            if (!this.mask[nb]) isBoundary = true;
            else if (!this.visited[nb]) {
              this.visited[nb] = 1;
              this.queue[tail++] = nb;
            }
          }
          if (cx < w - 1) {
            const nb = cur + 1;
            if (!this.mask[nb]) isBoundary = true;
            else if (!this.visited[nb]) {
              this.visited[nb] = 1;
              this.queue[tail++] = nb;
            }
          }
          if (cy > 0) {
            const nb = cur - w;
            if (!this.mask[nb]) isBoundary = true;
            else if (!this.visited[nb]) {
              this.visited[nb] = 1;
              this.queue[tail++] = nb;
            }
          }
          if (cy < h - 1) {
            const nb = cur + w;
            if (!this.mask[nb]) isBoundary = true;
            else if (!this.visited[nb]) {
              this.visited[nb] = 1;
              this.queue[tail++] = nb;
            }
          }

          if (isBoundary) {
            boundary.push({ x: cx, y: cy });
          }
        }

        const pixelCount = tail;
        if (pixelCount < minArea || pixelCount > maxArea) continue;
        if (touchesBorder) continue;
        if (boundary.length < 16) continue;

        // Convex hull + Douglas-Peucker simplification to exact 4 vertices
        const hull = convexHull(boundary);
        const quadSmall = simplifyHullToQuad(hull);
        if (!quadSmall) continue;

        // c) Reject if any corner is clipped near screen edge
        let clipped = false;
        for (let i = 0; i < 4; i++) {
          if (
            quadSmall[i].x <= borderMargin ||
            quadSmall[i].x >= w - 1 - borderMargin ||
            quadSmall[i].y <= borderMargin ||
            quadSmall[i].y >= h - 1 - borderMargin
          ) {
            clipped = true;
            break;
          }
        }
        if (clipped) continue;

        const quadFull: [Point2D, Point2D, Point2D, Point2D] = [
          { x: quadSmall[0].x * scaleX, y: quadSmall[0].y * scaleY },
          { x: quadSmall[1].x * scaleX, y: quadSmall[1].y * scaleY },
          { x: quadSmall[2].x * scaleX, y: quadSmall[2].y * scaleY },
          { x: quadSmall[3].x * scaleX, y: quadSmall[3].y * scaleY },
        ];

        // d) Order corners (long edge 297mm vs short edge 210mm on first frame,
        // or nearest-corner cyclic match to previous frame for temporal continuity)
        const ordered = this.orderCornersForA4(quadFull, viewportW, viewportH, fovDeg);
        if (!ordered) continue;

        if (!bestCandidate || pixelCount > bestCandidate.area) {
          bestCandidate = {
            quadViewport: ordered.corners,
            pose: ordered.pose,
            area: pixelCount,
          };
        }
      }
    }

    if (!bestCandidate) {
      return holdFallback();
    }

    // e) Apply EMA smoothing (alpha = 0.35) on 2D corners before final pose computation
    const raw = bestCandidate.quadViewport;
    if (!this.smoothedCorners) {
      this.smoothedCorners = [
        { x: raw[0].x, y: raw[0].y },
        { x: raw[1].x, y: raw[1].y },
        { x: raw[2].x, y: raw[2].y },
        { x: raw[3].x, y: raw[3].y },
      ];
    } else {
      const a = CORNER_EMA_ALPHA;
      const b = 1 - a;
      for (let i = 0; i < 4; i++) {
        this.smoothedCorners[i] = {
          x: this.smoothedCorners[i].x * b + raw[i].x * a,
          y: this.smoothedCorners[i].y * b + raw[i].y * a,
        };
      }
    }

    // Compute final 6DoF pose from the EMA-smoothed 2D corners
    const finalPose = decomposeA4Homography(this.smoothedCorners, viewportW, viewportH, fovDeg);
    if (!finalPose) {
      return holdFallback();
    }

    this.lastValidPos = finalPose.positionMm;
    this.lastValidQuat = finalPose.quaternion;
    this.lastValidTimeMs = nowMs;

    return {
      locked: true,
      freshDetection: true,
      positionMm: finalPose.positionMm,
      quaternion: finalPose.quaternion,
      cornersViewportPx: this.smoothedCorners,
    };
  }

  /**
   * Resolves A4 corner ordering and validates perspective A4 aspect ratio (297:210 ≈ 1.414):
   * - If already tracking: matches cyclic shift with minimum sum of distances to previous frame (prevents 180° flips).
   * - On first valid frame: identifies long (297mm) vs short (210mm) edges via both 3D homography scale ratio
   *   (||h1|| ≈ ||h2||) and 2D edge lengths, picking the upper-left corner as Canto Zero.
   */
  private orderCornersForA4(
    quad: [Point2D, Point2D, Point2D, Point2D],
    viewportW: number,
    viewportH: number,
    fovDeg: number
  ): {
    corners: [Point2D, Point2D, Point2D, Point2D];
    pose: {
      positionMm: THREE.Vector3;
      quaternion: THREE.Quaternion;
      scaleRatio: number;
      orthoError: number;
    };
  } | null {
    const getShift = (s: number): [Point2D, Point2D, Point2D, Point2D] => [
      quad[s % 4],
      quad[(s + 1) % 4],
      quad[(s + 2) % 4],
      quad[(s + 3) % 4],
    ];

    if (this.smoothedCorners) {
      // Temporal continuity: choose the cyclic shift minimizing total corner distance from previous frame
      let bestShift = 0;
      let bestCost = Infinity;
      for (let s = 0; s < 4; s++) {
        const shifted = getShift(s);
        let cost = 0;
        for (let i = 0; i < 4; i++) {
          cost += Math.hypot(
            shifted[i].x - this.smoothedCorners[i].x,
            shifted[i].y - this.smoothedCorners[i].y
          );
        }
        if (cost < bestCost) {
          bestCost = cost;
          bestShift = s;
        }
      }

      const candidate = getShift(bestShift);
      const pose = decomposeA4Homography(candidate, viewportW, viewportH, fovDeg);
      if (!pose) return null;
      // Validate perspective-invariant A4 ratio & orthogonality
      if (pose.scaleRatio < 0.72 || pose.orthoError > 0.36) return null;

      return { corners: candidate, pose };
    }

    // First valid frame: test edge-pair parity (shift 0/2 vs shift 1/3) to distinguish 297mm long edge from 210mm short edge
    const c0 = getShift(0);
    const c1 = getShift(1);
    const p0 = decomposeA4Homography(c0, viewportW, viewportH, fovDeg);
    const p1 = decomposeA4Homography(c1, viewportW, viewportH, fovDeg);

    // Also compute 2D edge length averages as tie-breaker when nearly overhead
    const avg02 = (edgeLen(quad[0], quad[1]) + edgeLen(quad[2], quad[3])) * 0.5;
    const avg13 = (edgeLen(quad[1], quad[2]) + edgeLen(quad[3], quad[0])) * 0.5;
    const ratio2D = Math.max(avg02, avg13) / Math.max(1, Math.min(avg02, avg13));
    if (ratio2D < 1.08 || ratio2D > 2.65) {
      return null;
    }

    const score0 = p0 ? p0.scaleRatio - p0.orthoError * 0.5 : -1;
    const score1 = p1 ? p1.scaleRatio - p1.orthoError * 0.5 : -1;

    const chosenParity = score0 >= score1 ? 0 : 1;
    const chosenPose = chosenParity === 0 ? p0 : p1;
    if (!chosenPose || chosenPose.scaleRatio < 0.76 || chosenPose.orthoError > 0.32) {
      return null;
    }

    // Between the two 180°-equivalent options (chosenParity vs chosenParity + 2),
    // pick the one whose Canto Zero (index 0) is closer to the top-left of the screen.
    const optA = getShift(chosenParity);
    const optB = getShift(chosenParity + 2);
    const scoreCornerA = optA[0].x + optA[0].y;
    const scoreCornerB = optB[0].x + optB[0].y;
    const finalCorners = scoreCornerA <= scoreCornerB ? optA : optB;

    const finalPose = decomposeA4Homography(finalCorners, viewportW, viewportH, fovDeg);
    if (!finalPose || finalPose.scaleRatio < 0.76 || finalPose.orthoError > 0.32) {
      return null;
    }

    return { corners: finalCorners, pose: finalPose };
  }
}
