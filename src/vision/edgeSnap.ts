/**
 * Real-time CAD Silhouette Edge-Snap Engine (inspired by Twyn / Easy Check).
 * Computes a multi-scale Sobel edge-attraction field from the live camera or photo
 * and aligns projected 3D CAD feature edges onto the physical part's real edges.
 */

export interface ScreenSample2D {
  x: number;
  y: number;
}

export interface CameraEdgeField {
  width: number;
  height: number;
  viewportW: number;
  viewportH: number;
  scaleX: number;
  scaleY: number;
  fine: Float32Array;
  coarse: Float32Array;
}

export interface EdgeSnapResult {
  dxPx: number;
  dyPx: number;
  dAngleRad: number;
  scaleFactor: number;
  scoreBefore: number;
  scoreAfter: number;
  improved: boolean;
}

let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCtx: CanvasRenderingContext2D | null = null;

function getSharedContext(w: number, h: number): CanvasRenderingContext2D | null {
  if (!sharedCanvas) {
    sharedCanvas = document.createElement('canvas');
    sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!sharedCtx) return null;
  if (sharedCanvas.width !== w || sharedCanvas.height !== h) {
    sharedCanvas.width = w;
    sharedCanvas.height = h;
  }
  return sharedCtx;
}

/** Fast separable 2-pass box blur to turn crisp Sobel edges into a smooth attraction basin */
function boxBlurSeparable(
  src: Float32Array,
  w: number,
  h: number,
  radius: number
): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const win = radius * 2 + 1;

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cx = Math.min(w - 1, Math.max(0, k));
      sum += src[row + cx];
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / win;
      const outX = Math.max(0, x - radius);
      const inX = Math.min(w - 1, x + radius + 1);
      sum += src[row + inX] - src[row + outX];
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const cy = Math.min(h - 1, Math.max(0, k));
      sum += tmp[cy * w + x];
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / win;
      const outY = Math.max(0, y - radius);
      const inY = Math.min(h - 1, y + radius + 1);
      sum += tmp[inY * w + x] - tmp[outY * w + x];
    }
  }

  return dst;
}

/**
 * Extracts normalized fine & coarse Sobel edge attraction fields from the active
 * camera video or photo, mapped 1:1 to viewport screen coordinates.
 */
export function extractCameraEdgeField(
  source: HTMLVideoElement | HTMLImageElement,
  viewportW: number,
  viewportH: number,
  fitMode: 'cover' | 'contain'
): CameraEdgeField | null {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH || viewportW <= 0 || viewportH <= 0) return null;

  const maxDim = 280;
  const ratio = Math.min(maxDim / viewportW, maxDim / viewportH);
  const w = Math.max(64, Math.round(viewportW * ratio));
  const h = Math.max(64, Math.round(viewportH * ratio));

  const ctx = getSharedContext(w, h);
  if (!ctx) return null;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);

  const srcAspect = srcW / srcH;
  const viewAspect = w / h;
  let drawW = w;
  let drawH = h;
  let offsetX = 0;
  let offsetY = 0;

  if (fitMode === 'cover') {
    if (srcAspect > viewAspect) {
      drawH = h;
      drawW = h * srcAspect;
      offsetX = (w - drawW) / 2;
    } else {
      drawW = w;
      drawH = w / srcAspect;
      offsetY = (h - drawH) / 2;
    }
  } else {
    if (srcAspect > viewAspect) {
      drawW = w;
      drawH = w / srcAspect;
      offsetY = (h - drawH) / 2;
    } else {
      drawH = h;
      drawW = h * srcAspect;
      offsetX = (w - drawW) / 2;
    }
  }

  try {
    ctx.drawImage(source, offsetX, offsetY, drawW, drawH);
  } catch {
    return null;
  }

  const pixels = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = pixels[p] * 0.299 + pixels[p + 1] * 0.587 + pixels[p + 2] * 0.114;
  }

  // Sobel gradient magnitude
  const grad = new Float32Array(w * h);
  let sumGrad = 0;
  let maxGrad = 1;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const gx =
        -gray[idx - w - 1] +
        gray[idx - w + 1] -
        2 * gray[idx - 1] +
        2 * gray[idx + 1] -
        gray[idx + w - 1] +
        gray[idx + w + 1];
      const gy =
        -gray[idx - w - 1] -
        2 * gray[idx - w] -
        gray[idx - w + 1] +
        gray[idx + w - 1] +
        2 * gray[idx + w] +
        gray[idx + w + 1];
      const mag = Math.abs(gx) + Math.abs(gy);
      grad[idx] = mag;
      sumGrad += mag;
      if (mag > maxGrad) maxGrad = mag;
    }
  }

  // Adaptive soft thresholding so metallic & matte parts both yield clean edge ridges
  const meanGrad = sumGrad / Math.max(1, (w - 2) * (h - 2));
  const lowThresh = Math.max(32, meanGrad * 1.15);
  const highThresh = Math.max(lowThresh + 40, Math.min(maxGrad * 0.65, meanGrad * 3.8));
  const invRange = 1 / Math.max(1, highThresh - lowThresh);

  const edgeBinary = new Float32Array(w * h);
  for (let i = 0; i < grad.length; i++) {
    const v = (grad[i] - lowThresh) * invRange;
    edgeBinary[i] = v <= 0 ? 0 : v >= 1 ? 1 : v;
  }

  // Build crisp fine field (radius 2) + wide coarse basin (radius 7)
  const fineRaw = boxBlurSeparable(edgeBinary, w, h, 2);
  const coarseRaw = boxBlurSeparable(edgeBinary, w, h, 7);

  // Boost blurred peaks back to [0, 1] so single-pixel crisp edges have strong response
  const fine = new Float32Array(w * h);
  const coarse = new Float32Array(w * h);
  for (let i = 0; i < fine.length; i++) {
    fine[i] = Math.min(1, Math.max(edgeBinary[i], fineRaw[i] * 2.4));
    coarse[i] = Math.min(1, Math.max(fine[i] * 0.5, coarseRaw[i] * 4.2));
  }

  return {
    width: w,
    height: h,
    viewportW,
    viewportH,
    scaleX: w / viewportW,
    scaleY: h / viewportH,
    fine,
    coarse,
  };
}

function evaluateField(
  data: Float32Array,
  w: number,
  h: number,
  scaleX: number,
  scaleY: number,
  pts: ScreenSample2D[],
  cx: number,
  cy: number,
  dxPx: number,
  dyPx: number,
  dAngleRad: number,
  scaleFactor: number
): number {
  const cosA = Math.cos(dAngleRad);
  const sinA = Math.sin(dAngleRad);
  let total = 0;
  let valid = 0;

  for (let i = 0; i < pts.length; i++) {
    const rx = pts[i].x - cx;
    const ry = pts[i].y - cy;
    const tx = cx + scaleFactor * (rx * cosA - ry * sinA) + dxPx;
    const ty = cy + scaleFactor * (rx * sinA + ry * cosA) + dyPx;

    const bx = Math.round(tx * scaleX);
    const by = Math.round(ty * scaleY);
    if (bx >= 1 && bx < w - 1 && by >= 1 && by < h - 1) {
      total += data[by * w + bx];
      valid++;
    }
  }

  if (valid < Math.max(8, pts.length * 0.25)) return 0;
  return total / valid;
}

/**
 * Evaluates current silhouette-to-camera edge overlap percentage (0..100)
 * for real-time green visual alignment feedback while moving the phone.
 */
export function scoreCadSilhouetteMatch(
  field: CameraEdgeField,
  pts: ScreenSample2D[]
): number {
  if (pts.length < 8) return 0;
  const raw = evaluateField(
    field.fine,
    field.width,
    field.height,
    field.scaleX,
    field.scaleY,
    pts,
    0,
    0,
    0,
    0,
    0,
    1
  );
  // Rescale typical real-world edge overlap (0.05..0.68) into intuitive 0..100% score
  return Math.round(Math.min(100, Math.max(0, raw * 155)));
}

/**
 * Multi-scale Chamfer Edge-Snap optimizer:
 * Pulls the CAD silhouette smoothly onto the physical part's real camera edges
 * (optimizing X/Y shift, in-plane roll angle, and fine scale around the user's framing).
 */
export function optimizeEdgeSnapTransform(
  field: CameraEdgeField,
  pts: ScreenSample2D[],
  allowScale = true
): EdgeSnapResult {
  if (pts.length < 10) {
    return {
      dxPx: 0,
      dyPx: 0,
      dAngleRad: 0,
      scaleFactor: 1,
      scoreBefore: 0,
      scoreAfter: 0,
      improved: false,
    };
  }

  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    cx += pts[i].x;
    cy += pts[i].y;
  }
  cx /= pts.length;
  cy /= pts.length;

  const evalCoarse = (dx: number, dy: number, ang: number, sc: number) =>
    evaluateField(
      field.coarse,
      field.width,
      field.height,
      field.scaleX,
      field.scaleY,
      pts,
      cx,
      cy,
      dx,
      dy,
      ang,
      sc
    );

  const evalFine = (dx: number, dy: number, ang: number, sc: number) =>
    evaluateField(
      field.fine,
      field.width,
      field.height,
      field.scaleX,
      field.scaleY,
      pts,
      cx,
      cy,
      dx,
      dy,
      ang,
      sc
    );

  const initialFine = evalFine(0, 0, 0, 1);
  const scoreBefore = Math.round(Math.min(100, Math.max(0, initialFine * 155)));

  let bestDx = 0;
  let bestDy = 0;
  let bestAng = 0;
  let bestScale = 1.0;
  let bestCoarseVal = evalCoarse(0, 0, 0, 1);

  // 1) Coarse XY basin search (±28 px, step 7 px)
  const maxShift = Math.min(36, Math.max(20, Math.min(field.viewportW, field.viewportH) * 0.08));
  const stepShift = maxShift / 4;
  for (let gx = -4; gx <= 4; gx++) {
    for (let gy = -4; gy <= 4; gy++) {
      const dx = gx * stepShift;
      const dy = gy * stepShift;
      const v = evalCoarse(dx, dy, 0, 1);
      if (v > bestCoarseVal) {
        bestCoarseVal = v;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // 2) Coarse Angle (±9°) & Scale (±12%) search around best XY
  const degToRad = Math.PI / 180;
  const scaleSteps = allowScale ? [-0.12, -0.08, -0.04, 0, 0.04, 0.08, 0.12] : [0];
  for (let aDeg = -9; aDeg <= 9; aDeg += 3) {
    const ang = aDeg * degToRad;
    for (const ds of scaleSteps) {
      const sc = 1 + ds;
      const v = evalCoarse(bestDx, bestDy, ang, sc);
      if (v > bestCoarseVal) {
        bestCoarseVal = v;
        bestAng = ang;
        bestScale = sc;
      }
    }
  }

  // 3) Multi-scale coordinate ascent on crisp fine edge map
  let bestFineVal = evalFine(bestDx, bestDy, bestAng, bestScale);
  const schedules = [
    { dxy: 5, dAng: 2.2 * degToRad, dSc: 0.03 },
    { dxy: 2.2, dAng: 0.9 * degToRad, dSc: 0.014 },
    { dxy: 1.0, dAng: 0.35 * degToRad, dSc: 0.006 },
  ];

  for (const s of schedules) {
    let changed = true;
    let iter = 0;
    while (changed && iter < 4) {
      changed = false;
      iter++;

      // X
      for (const dir of [-1, 1]) {
        const cand = bestDx + dir * s.dxy;
        if (Math.abs(cand) > maxShift * 1.35) continue;
        const v = evalFine(cand, bestDy, bestAng, bestScale);
        if (v > bestFineVal + 1e-4) {
          bestFineVal = v;
          bestDx = cand;
          changed = true;
        }
      }
      // Y
      for (const dir of [-1, 1]) {
        const cand = bestDy + dir * s.dxy;
        if (Math.abs(cand) > maxShift * 1.35) continue;
        const v = evalFine(bestDx, cand, bestAng, bestScale);
        if (v > bestFineVal + 1e-4) {
          bestFineVal = v;
          bestDy = cand;
          changed = true;
        }
      }
      // Roll angle
      for (const dir of [-1, 1]) {
        const cand = bestAng + dir * s.dAng;
        if (Math.abs(cand) > 14 * degToRad) continue;
        const v = evalFine(bestDx, bestDy, cand, bestScale);
        if (v > bestFineVal + 1e-4) {
          bestFineVal = v;
          bestAng = cand;
          changed = true;
        }
      }
      // Scale
      if (allowScale) {
        for (const dir of [-1, 1]) {
          const cand = bestScale + dir * s.dSc;
          if (cand < 0.82 || cand > 1.22) continue;
          const v = evalFine(bestDx, bestDy, bestAng, cand);
          if (v > bestFineVal + 1e-4) {
            bestFineVal = v;
            bestScale = cand;
            changed = true;
          }
        }
      }
    }
  }

  const scoreAfter = Math.round(Math.min(100, Math.max(0, bestFineVal * 155)));

  // Reject noisy moves if there were basically no real edges in view
  if (scoreAfter < 16 || bestFineVal <= initialFine + 0.005) {
    return {
      dxPx: 0,
      dyPx: 0,
      dAngleRad: 0,
      scaleFactor: 1,
      scoreBefore,
      scoreAfter: Math.max(scoreBefore, scoreAfter),
      improved: false,
    };
  }

  return {
    dxPx: bestDx,
    dyPx: bestDy,
    dAngleRad: bestAng,
    scaleFactor: bestScale,
    scoreBefore,
    scoreAfter,
    improved: true,
  };
}
