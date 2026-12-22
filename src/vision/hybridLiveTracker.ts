import * as THREE from 'three';

/**
 * Hybrid Live Markerless Tracker for iPhone Safari & Desktop Webcams.
 * Fuses:
 *  1) iPhone 3D Gyroscope / IMU (DeviceOrientationEvent) for instant 60Hz rotation lock
 *  2) Zero-mean patch-based Visual Feature Optical Flow + RANSAC 2D similarity transform
 *     for translation (pan/truck) and approach/retreat (scale/depth) on parts from 150 mm to 1700 mm.
 */

export type LiveTrackStatus = 'locked' | 'weak' | 'lost';

export interface NormalizedRoi {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface LiveTrackDelta {
  status: LiveTrackStatus;
  trackedPoints: number;
  imuActive: boolean;
  /** Camera-space inverse rotation delta (qCur^-1 * qPrev) to keep 3D world-locked during phone rotation */
  imuCamInvDelta: THREE.Quaternion | null;
  /** Residual viewport-pixel translation, planar roll (rad), and scale factor from visual feature tracking */
  dxPx: number;
  dyPx: number;
  dAngleRad: number;
  dScale: number;
}

interface TrackedPoint {
  x: number;
  y: number;
  age: number;
}

const PROC_W = 224;
const MAX_KEYPOINTS = 34;
const MIN_KEYPOINTS_REPLENISH = 18;
const PATCH_RADIUS = 3; // 7x7 patch

const _zee = new THREE.Vector3(0, 0, 1);
const _euler = new THREE.Euler();
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X

function getScreenOrientationRad(): number {
  if (typeof window === 'undefined') return 0;
  const angle =
    window.screen?.orientation?.angle ??
    (typeof (window as unknown as { orientation?: number }).orientation === 'number'
      ? (window as unknown as { orientation: number }).orientation
      : 0);
  return THREE.MathUtils.degToRad(angle || 0);
}

/**
 * Converts W3C DeviceOrientation angles (alpha, beta, gamma in deg) to a Three.js camera quaternion.
 */
function deviceOrientationToQuaternion(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenOrientRad: number,
  out: THREE.Quaternion
): void {
  const alpha = THREE.MathUtils.degToRad(alphaDeg);
  const beta = THREE.MathUtils.degToRad(betaDeg);
  const gamma = THREE.MathUtils.degToRad(gammaDeg);
  _euler.set(beta, alpha, -gamma, 'YXZ');
  out.setFromEuler(_euler);
  out.multiply(_q1);
  out.multiply(_q0.setFromAxisAngle(_zee, -screenOrientRad));
}

/**
 * Requests iOS 13+ Safari DeviceOrientation permission. MUST be invoked inside a user click/tap handler.
 */
export async function requestImuPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
    return false;
  }
  const doe = DeviceOrientationEvent as unknown as {
    requestPermission?: () => Promise<'granted' | 'denied'>;
  };
  if (typeof doe.requestPermission === 'function') {
    try {
      const res = await doe.requestPermission();
      return res === 'granted';
    } catch {
      return false;
    }
  }
  return true;
}

export class HybridLiveTracker {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private procW = 0;
  private procH = 0;
  private prevGray: Uint8Array | null = null;
  private points: TrackedPoint[] = [];
  private active = false;
  private framesSinceGood = 0;

  // IMU state
  private imuListening = false;
  private imuReceivedData = false;
  private imuLatestQuat = new THREE.Quaternion();
  private imuLastConsumedQuat = new THREE.Quaternion();
  private imuHasConsumed = false;
  private onOrientationBound: ((e: DeviceOrientationEvent) => void) | null = null;

  public start(enableImu: boolean): void {
    this.stop();
    this.active = true;
    this.prevGray = null;
    this.points = [];
    this.framesSinceGood = 0;

    if (enableImu && typeof window !== 'undefined' && typeof DeviceOrientationEvent !== 'undefined') {
      this.imuReceivedData = false;
      this.imuHasConsumed = false;
      this.onOrientationBound = (e: DeviceOrientationEvent) => {
        if (e.alpha == null || e.beta == null || e.gamma == null) return;
        deviceOrientationToQuaternion(
          e.alpha,
          e.beta,
          e.gamma,
          getScreenOrientationRad(),
          this.imuLatestQuat
        );
        this.imuReceivedData = true;
      };
      window.addEventListener('deviceorientation', this.onOrientationBound, true);
      this.imuListening = true;
    }
  }

  public stop(): void {
    this.active = false;
    this.prevGray = null;
    this.points = [];
    this.framesSinceGood = 0;
    if (this.imuListening && this.onOrientationBound && typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this.onOrientationBound, true);
    }
    this.imuListening = false;
    this.imuReceivedData = false;
    this.imuHasConsumed = false;
    this.onOrientationBound = null;
  }

  public isActive(): boolean {
    return this.active;
  }

  private extractGrayscale(
    source: HTMLVideoElement | HTMLImageElement,
    viewportW: number,
    viewportH: number,
    fitMode: 'cover' | 'contain'
  ): Uint8Array | null {
    const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
    const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
    if (!srcW || !srcH || viewportW <= 0 || viewportH <= 0) return null;

    const w = PROC_W;
    const h = Math.max(96, Math.round((w * viewportH) / viewportW));

    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.ctx) return null;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.prevGray = null;
      this.points = [];
    }
    this.procW = w;
    this.procH = h;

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
    const rgba = this.ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    return gray;
  }

  /**
   * Detects strong Shi-Tomasi / Harris corner keypoints within the target ROI (with grid NMS).
   */
  private seedKeypoints(gray: Uint8Array, w: number, h: number, roi: NormalizedRoi): void {
    const padX = Math.max(0.08, (roi.maxX - roi.minX) * 0.25);
    const padY = Math.max(0.08, (roi.maxY - roi.minY) * 0.25);

    const x0 = Math.max(PATCH_RADIUS + 4, Math.floor((roi.minX - padX) * w));
    const x1 = Math.min(w - PATCH_RADIUS - 5, Math.ceil((roi.maxX + padX) * w));
    const y0 = Math.max(PATCH_RADIUS + 4, Math.floor((roi.minY - padY) * h));
    const y1 = Math.min(h - PATCH_RADIUS - 5, Math.ceil((roi.maxY + padY) * h));

    if (x1 - x0 < 16 || y1 - y0 < 16) return;

    const candidates: { x: number; y: number; score: number }[] = [];

    for (let y = y0; y <= y1; y += 3) {
      for (let x = x0; x <= x1; x += 3) {
        let sxx = 0;
        let syy = 0;
        let sxy = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const row = (y + dy) * w;
          for (let dx = -2; dx <= 2; dx++) {
            const idx = row + (x + dx);
            const gx = gray[idx + 1] - gray[idx - 1];
            const gy = gray[idx + w] - gray[idx - w];
            sxx += gx * gx;
            syy += gy * gy;
            sxy += gx * gy;
          }
        }
        const trace = sxx + syy;
        const det = sxx * syy - sxy * sxy;
        const score = det - 0.04 * trace * trace;
        if (score > 14000) {
          candidates.push({ x, y, score });
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    const minDistSq = 10 * 10;
    for (let i = 0; i < candidates.length && this.points.length < MAX_KEYPOINTS; i++) {
      const c = candidates[i];
      let tooClose = false;
      for (let j = 0; j < this.points.length; j++) {
        const dx = this.points[j].x - c.x;
        const dy = this.points[j].y - c.y;
        if (dx * dx + dy * dy < minDistSq) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) {
        this.points.push({ x: c.x, y: c.y, age: 0 });
      }
    }
  }

  /**
   * Zero-mean Sum of Absolute Differences (ZN-SAD) for illumination-invariant patch matching.
   */
  private patchZeroMeanSad(
    prev: Uint8Array,
    cur: Uint8Array,
    w: number,
    px: number,
    py: number,
    cx: number,
    cy: number
  ): number {
    let meanP = 0;
    let meanC = 0;
    let count = 0;
    for (let dy = -PATCH_RADIUS; dy <= PATCH_RADIUS; dy++) {
      const rP = (py + dy) * w + px;
      const rC = (cy + dy) * w + cx;
      for (let dx = -PATCH_RADIUS; dx <= PATCH_RADIUS; dx++) {
        meanP += prev[rP + dx];
        meanC += cur[rC + dx];
        count++;
      }
    }
    meanP /= count;
    meanC /= count;

    let sad = 0;
    for (let dy = -PATCH_RADIUS; dy <= PATCH_RADIUS; dy++) {
      const rP = (py + dy) * w + px;
      const rC = (cy + dy) * w + cx;
      for (let dx = -PATCH_RADIUS; dx <= PATCH_RADIUS; dx++) {
        const dp = prev[rP + dx] - meanP;
        const dc = cur[rC + dx] - meanC;
        sad += Math.abs(dp - dc);
      }
    }
    return sad / count;
  }

  private trackPoint(
    prev: Uint8Array,
    cur: Uint8Array,
    w: number,
    h: number,
    pt: TrackedPoint,
    initDx: number,
    initDy: number
  ): { x: number; y: number; error: number } | null {
    const px = Math.round(pt.x);
    const py = Math.round(pt.y);
    const margin = PATCH_RADIUS + 2;
    if (px < margin || px >= w - margin || py < margin || py >= h - margin) return null;

    const baseCx = Math.round(pt.x + initDx);
    const baseCy = Math.round(pt.y + initDy);

    // Coarse search (±12 px, stride 2)
    let bestX = baseCx;
    let bestY = baseCy;
    let bestErr = Infinity;

    for (let dy = -12; dy <= 12; dy += 2) {
      const cy = baseCy + dy;
      if (cy < margin || cy >= h - margin) continue;
      for (let dx = -12; dx <= 12; dx += 2) {
        const cx = baseCx + dx;
        if (cx < margin || cx >= w - margin) continue;
        const err = this.patchZeroMeanSad(prev, cur, w, px, py, cx, cy);
        if (err < bestErr) {
          bestErr = err;
          bestX = cx;
          bestY = cy;
        }
      }
    }

    // Fine search (±2 px, stride 1)
    let fineX = bestX;
    let fineY = bestY;
    let fineErr = bestErr;
    for (let dy = -2; dy <= 2; dy++) {
      const cy = bestY + dy;
      if (cy < margin || cy >= h - margin) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const cx = bestX + dx;
        if (cx < margin || cx >= w - margin) continue;
        const err = this.patchZeroMeanSad(prev, cur, w, px, py, cx, cy);
        if (err < fineErr) {
          fineErr = err;
          fineX = cx;
          fineY = cy;
        }
      }
    }

    // Reject poor patch matches (occlusion, blur, or out-of-frame)
    if (fineErr > 22) return null;

    // Sub-pixel parabolic refinement
    let subX = fineX;
    let subY = fineY;
    if (fineX > margin && fineX < w - margin - 1) {
      const eL = this.patchZeroMeanSad(prev, cur, w, px, py, fineX - 1, fineY);
      const eR = this.patchZeroMeanSad(prev, cur, w, px, py, fineX + 1, fineY);
      const denom = eL - 2 * fineErr + eR;
      if (Math.abs(denom) > 0.5) {
        subX += THREE.MathUtils.clamp((0.5 * (eL - eR)) / denom, -0.5, 0.5);
      }
    }
    if (fineY > margin && fineY < h - margin - 1) {
      const eU = this.patchZeroMeanSad(prev, cur, w, px, py, fineX, fineY - 1);
      const eD = this.patchZeroMeanSad(prev, cur, w, px, py, fineX, fineY + 1);
      const denom = eU - 2 * fineErr + eD;
      if (Math.abs(denom) > 0.5) {
        subY += THREE.MathUtils.clamp((0.5 * (eU - eD)) / denom, -0.5, 0.5);
      }
    }

    return { x: subX, y: subY, error: fineErr };
  }

  /**
   * Fits a robust 2D similarity transform (tx, ty, dAngle, dScale) via RANSAC.
   */
  private estimateSimilarityRansac(
    pairs: { x0: number; y0: number; x1: number; y1: number }[],
    pivotX: number,
    pivotY: number
  ): { dx: number; dy: number; dAngle: number; dScale: number; inliers: number[] } | null {
    const n = pairs.length;
    if (n < 4) return null;

    let bestInliers: number[] = [];
    const threshSq = 2.4 * 2.4;
    const iterations = Math.min(48, Math.max(18, n * 2));

    for (let it = 0; it < iterations; it++) {
      const i1 = (it * 7) % n;
      const i2 = (i1 + 1 + ((it * 13) % (n - 1))) % n;
      const a = pairs[i1];
      const b = pairs[i2];

      const v0x = b.x0 - a.x0;
      const v0y = b.y0 - a.y0;
      const len0Sq = v0x * v0x + v0y * v0y;
      if (len0Sq < 64) continue; // require >= 8px baseline

      const v1x = b.x1 - a.x1;
      const v1y = b.y1 - a.y1;
      const len1Sq = v1x * v1x + v1y * v1y;
      if (len1Sq < 16) continue;

      const scale = Math.sqrt(len1Sq / len0Sq);
      if (scale < 0.91 || scale > 1.09) continue;

      const dot = v0x * v1x + v0y * v1y;
      const cross = v0x * v1y - v0y * v1x;
      const angle = Math.atan2(cross, dot);
      if (Math.abs(angle) > 0.28) continue;

      const c = Math.cos(angle) * scale;
      const s = Math.sin(angle) * scale;

      const dx = a.x1 - (pivotX + c * (a.x0 - pivotX) - s * (a.y0 - pivotY));
      const dy = a.y1 - (pivotY + s * (a.x0 - pivotX) + c * (a.y0 - pivotY));

      const inliers: number[] = [];
      for (let k = 0; k < n; k++) {
        const p = pairs[k];
        const px = pivotX + c * (p.x0 - pivotX) - s * (p.y0 - pivotY) + dx;
        const py = pivotY + s * (p.x0 - pivotX) + c * (p.y0 - pivotY) + dy;
        const ex = px - p.x1;
        const ey = py - p.y1;
        if (ex * ex + ey * ey <= threshSq) {
          inliers.push(k);
        }
      }

      if (inliers.length > bestInliers.length) {
        bestInliers = inliers;
      }
    }

    if (bestInliers.length < 4) return null;

    // Refit least-squares 2D similarity on all inliers
    let m0x = 0;
    let m0y = 0;
    let m1x = 0;
    let m1y = 0;
    for (const idx of bestInliers) {
      m0x += pairs[idx].x0;
      m0y += pairs[idx].y0;
      m1x += pairs[idx].x1;
      m1y += pairs[idx].y1;
    }
    const cnt = bestInliers.length;
    m0x /= cnt;
    m0y /= cnt;
    m1x /= cnt;
    m1y /= cnt;

    let denom = 0;
    let numA = 0;
    let numB = 0;
    for (const idx of bestInliers) {
      const p = pairs[idx];
      const u0 = p.x0 - m0x;
      const v0 = p.y0 - m0y;
      const u1 = p.x1 - m1x;
      const v1 = p.y1 - m1y;
      denom += u0 * u0 + v0 * v0;
      numA += u0 * u1 + v0 * v1;
      numB += u0 * v1 - v0 * u1;
    }

    let c = 1;
    let s = 0;
    let dScale = 1;
    let dAngle = 0;
    if (denom > 1e-3) {
      c = numA / denom;
      s = numB / denom;
      dScale = THREE.MathUtils.clamp(Math.hypot(c, s), 0.93, 1.07);
      dAngle = THREE.MathUtils.clamp(Math.atan2(s, c), -0.22, 0.22);
      c = Math.cos(dAngle) * dScale;
      s = Math.sin(dAngle) * dScale;
    }

    const dx = m1x - (pivotX + c * (m0x - pivotX) - s * (m0y - pivotY));
    const dy = m1y - (pivotY + s * (m0x - pivotX) + c * (m0y - pivotY));

    return { dx, dy, dAngle, dScale, inliers: bestInliers };
  }

  /**
   * Advances the hybrid tracker by one live camera frame.
   */
  public step(
    source: HTMLVideoElement | HTMLImageElement,
    viewportW: number,
    viewportH: number,
    fitMode: 'cover' | 'contain',
    roi: NormalizedRoi,
    fovDeg: number
  ): LiveTrackDelta {
    if (!this.active) {
      return {
        status: 'lost',
        trackedPoints: 0,
        imuActive: false,
        imuCamInvDelta: null,
        dxPx: 0,
        dyPx: 0,
        dAngleRad: 0,
        dScale: 1,
      };
    }

    // 1) Consume iPhone IMU gyroscope rotation delta if available
    let imuCamInvDelta: THREE.Quaternion | null = null;
    let predictedShiftXProc = 0;
    let predictedShiftYProc = 0;
    const imuActive = this.imuListening && this.imuReceivedData;

    if (imuActive) {
      if (!this.imuHasConsumed) {
        this.imuLastConsumedQuat.copy(this.imuLatestQuat);
        this.imuHasConsumed = true;
      } else {
        const invCur = this.imuLatestQuat.clone().invert();
        const delta = invCur.multiply(this.imuLastConsumedQuat);
        const angle = 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(delta.w), 0, 1));
        this.imuLastConsumedQuat.copy(this.imuLatestQuat);

        // Guard against sensor spikes (> 28 deg in one frame) and ignore micro-noise
        if (angle > 0.0004 && angle < 0.48) {
          imuCamInvDelta = delta;
          // Predict approximate 2D pixel shift caused by pure camera rotation so optical flow starts on target
          const e = new THREE.Euler().setFromQuaternion(delta, 'YXZ');
          const focalProc =
            (this.procH || 224) / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5)));
          predictedShiftXProc = THREE.MathUtils.clamp(e.y * focalProc, -14, 14);
          predictedShiftYProc = THREE.MathUtils.clamp(-e.x * focalProc, -14, 14);
        }
      }
    }

    // 2) Extract grayscale frame & track visual keypoints on the physical part
    const curGray = this.extractGrayscale(source, viewportW, viewportH, fitMode);
    if (!curGray) {
      return {
        status: imuActive ? 'weak' : 'lost',
        trackedPoints: 0,
        imuActive,
        imuCamInvDelta,
        dxPx: 0,
        dyPx: 0,
        dAngleRad: 0,
        dScale: 1,
      };
    }

    const w = this.procW;
    const h = this.procH;

    if (!this.prevGray || this.points.length < 6) {
      this.points = [];
      this.seedKeypoints(curGray, w, h, roi);
      this.prevGray = curGray;
      return {
        status: this.points.length >= 8 ? 'locked' : 'weak',
        trackedPoints: this.points.length,
        imuActive,
        imuCamInvDelta,
        dxPx: 0,
        dyPx: 0,
        dAngleRad: 0,
        dScale: 1,
      };
    }

    const pairs: { x0: number; y0: number; x1: number; y1: number; age: number }[] = [];
    for (let i = 0; i < this.points.length; i++) {
      const pt = this.points[i];
      const matched = this.trackPoint(
        this.prevGray,
        curGray,
        w,
        h,
        pt,
        predictedShiftXProc,
        predictedShiftYProc
      );
      if (matched) {
        pairs.push({
          x0: pt.x,
          y0: pt.y,
          x1: matched.x,
          y1: matched.y,
          age: pt.age + 1,
        });
      }
    }

    const pivotX = ((roi.minX + roi.maxX) * 0.5) * w;
    const pivotY = ((roi.minY + roi.maxY) * 0.5) * h;
    const fit = this.estimateSimilarityRansac(pairs, pivotX, pivotY);

    let dxPx = 0;
    let dyPx = 0;
    let dAngleRad = 0;
    let dScale = 1;
    let trackedCount = 0;

    if (fit) {
      this.framesSinceGood = 0;
      trackedCount = fit.inliers.length;

      // Subtract IMU-predicted pure-rotation pixel shift so we don't double-count rotation!
      const resDxProc = imuCamInvDelta ? fit.dx - predictedShiftXProc : fit.dx;
      const resDyProc = imuCamInvDelta ? fit.dy - predictedShiftYProc : fit.dy;

      const scaleToViewportX = viewportW / w;
      const scaleToViewportY = viewportH / h;

      dxPx = resDxProc * scaleToViewportX;
      dyPx = resDyProc * scaleToViewportY;
      // When IMU is active, damp planar roll from visual flow slightly to avoid fighting gyro roll
      dAngleRad = imuCamInvDelta ? fit.dAngle * 0.35 : fit.dAngle;
      dScale = fit.dScale;

      // Keep inlier keypoints for next frame
      this.points = fit.inliers.map((idx) => ({
        x: pairs[idx].x1,
        y: pairs[idx].y1,
        age: pairs[idx].age,
      }));
    } else {
      this.framesSinceGood++;
      this.points = [];
    }

    // Replenish keypoints inside the active CAD ROI when count gets low
    if (this.points.length < MIN_KEYPOINTS_REPLENISH) {
      this.seedKeypoints(curGray, w, h, roi);
    }

    this.prevGray = curGray;

    const status: LiveTrackStatus =
      trackedCount >= 10 ? 'locked' : trackedCount >= 4 || imuActive ? 'weak' : 'lost';

    return {
      status,
      trackedPoints: trackedCount,
      imuActive,
      imuCamInvDelta,
      dxPx,
      dyPx,
      dAngleRad,
      dScale,
    };
  }
}
