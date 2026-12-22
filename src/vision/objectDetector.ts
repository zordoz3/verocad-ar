/**
 * Fast pure-TypeScript multi-object detector & tap-guided region segmenter
 * for live smartphone camera feeds and uploaded photos.
 *
 * Key properties:
 *  - Strictly ignores letterbox/pillarbox black bars in 'contain' photo mode.
 *  - Uses local RGB saliency (pixel vs. wide local background blur) + Sobel edges
 *    so individual objects stand out cleanly even on multi-surface backgrounds.
 *  - Provides `segmentObjectAtTap(...)` using color-similarity + edge-barrier flood-fill
 *    so tapping directly on a physical part isolates its tight bounding box immediately.
 */

export interface SegmentedSilhouetteMask {
  width: number;
  height: number;
  /** Binary foreground mask (1 = isolated physical part, 0 = background) */
  mask: Uint8Array;
  /** Number of foreground pixels in `mask` */
  foregroundCount: number;
  /** Distance (in mask pixels) from each pixel to the nearest clean part contour pixel */
  contourDistPx: Float32Array;
  /** Smooth attraction field exp(-dist / 3.5) in [0..1] peaking at 1.0 on the exact part contour */
  contourAttraction: Float32Array;
  /** Distance (in mask pixels) from background pixels to nearest foreground pixel (0 inside part) */
  outsideDistPx: Float32Array;
}

export interface DetectedObjectCandidate {
  id: string;
  label: string;
  /** Normalized viewport coordinates (0..1) */
  minX: number;
  minY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  score: number;
  /** Clean isolated silhouette mask & contour distance field (populated on tap segmentation) */
  silhouetteMask?: SegmentedSilhouetteMask;
}

const PROC_W = 224;

let _canvas: HTMLCanvasElement | null = null;
let _ctx: CanvasRenderingContext2D | null = null;

interface FittedFrame {
  data: Uint8ClampedArray;
  w: number;
  h: number;
  /** Valid drawn image bounds inside the canvas (excludes black letterbox bars) */
  imgX0: number;
  imgY0: number;
  imgX1: number;
  imgY1: number;
}

function drawFitted(
  source: HTMLVideoElement | HTMLImageElement,
  w: number,
  h: number,
  fitMode: 'cover' | 'contain'
): FittedFrame | null {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH || w <= 0 || h <= 0) return null;

  if (!_canvas) {
    _canvas = document.createElement('canvas');
    _ctx = _canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!_ctx) return null;

  if (_canvas.width !== w || _canvas.height !== h) {
    _canvas.width = w;
    _canvas.height = h;
  }

  _ctx.fillStyle = '#000000';
  _ctx.fillRect(0, 0, w, h);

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

  _ctx.drawImage(source, offX, offY, drawW, drawH);
  const data = _ctx.getImageData(0, 0, w, h).data;

  const imgX0 = Math.max(0, Math.ceil(offX));
  const imgY0 = Math.max(0, Math.ceil(offY));
  const imgX1 = Math.min(w - 1, Math.floor(offX + drawW) - 1);
  const imgY1 = Math.min(h - 1, Math.floor(offY + drawH) - 1);

  return { data, w, h, imgX0, imgY0, imgX1, imgY1 };
}

function boxBlurChannel(
  src: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rad: number
): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const win = rad * 2 + 1;

  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -rad; k <= rad; k++) {
      sum += src[row + Math.min(x1, Math.max(x0, x0 + k))];
    }
    for (let x = x0; x <= x1; x++) {
      tmp[row + x] = sum / win;
      const outX = Math.max(x0, x - rad);
      const inX = Math.min(x1, x + rad + 1);
      sum += src[row + inX] - src[row + outX];
    }
  }

  for (let x = x0; x <= x1; x++) {
    let sum = 0;
    for (let k = -rad; k <= rad; k++) {
      sum += tmp[Math.min(y1, Math.max(y0, y0 + k)) * w + x];
    }
    for (let y = y0; y <= y1; y++) {
      dst[y * w + x] = sum / win;
      const outY = Math.max(y0, y - rad);
      const inY = Math.min(y1, y + rad + 1);
      sum += tmp[inY * w + x] - tmp[outY * w + x];
    }
  }

  return dst;
}

interface RawBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pixels: number;
}

function boxesOverlapOrClose(a: RawBox, b: RawBox, pad: number): boolean {
  return !(
    a.maxX + pad < b.minX ||
    b.maxX + pad < a.minX ||
    a.maxY + pad < b.minY ||
    b.maxY + pad < a.minY
  );
}

/**
 * Detects up to 5 distinct physical candidate objects inside the valid image area
 * using local RGB saliency (contrast against local neighborhood) + Sobel edge energy.
 */
export function detectObjectsInViewport(
  source: HTMLVideoElement | HTMLImageElement,
  viewportW: number,
  viewportH: number,
  fitMode: 'cover' | 'contain'
): DetectedObjectCandidate[] {
  if (viewportW <= 0 || viewportH <= 0) return [];
  const w = PROC_W;
  const h = Math.max(96, Math.round((w * viewportH) / viewportW));
  const frame = drawFitted(source, w, h, fitMode);
  if (!frame) return [];

  const { data, imgX0, imgY0, imgX1, imgY1 } = frame;
  const imgW = imgX1 - imgX0 + 1;
  const imgH = imgY1 - imgY0 + 1;
  if (imgW < 24 || imgH < 24) return [];

  const total = w * h;
  const rArr = new Float32Array(total);
  const gArr = new Float32Array(total);
  const bArr = new Float32Array(total);
  const gray = new Uint8Array(total);

  for (let y = imgY0; y <= imgY1; y++) {
    const row = y * w;
    for (let x = imgX0; x <= imgX1; x++) {
      const i = row + x;
      const p = i * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      rArr[i] = r;
      gArr[i] = g;
      bArr[i] = b;
      gray[i] = (r * 77 + g * 150 + b * 29) >> 8;
    }
  }

  // Wide local background estimate (radius ~20px) so distinct parts pop out from their local surface
  const bgRad = Math.max(10, Math.min(22, Math.round(Math.min(imgW, imgH) * 0.14)));
  const bgR = boxBlurChannel(rArr, w, h, imgX0, imgY0, imgX1, imgY1, bgRad);
  const bgG = boxBlurChannel(gArr, w, h, imgX0, imgY0, imgX1, imgY1, bgRad);
  const bgB = boxBlurChannel(bArr, w, h, imgX0, imgY0, imgX1, imgY1, bgRad);

  // Sobel edge magnitude + local RGB saliency
  const scoreMap = new Float32Array(total);
  const padX = Math.max(3, Math.floor(imgW * 0.03));
  const padY = Math.max(3, Math.floor(imgH * 0.04));
  const rx0 = imgX0 + padX;
  const rx1 = imgX1 - padX;
  const ry0 = imgY0 + padY;
  const ry1 = imgY1 - padY;

  let mean = 0;
  let validCount = 0;

  for (let y = ry0; y <= ry1; y++) {
    const row = y * w;
    for (let x = rx0; x <= rx1; x++) {
      const i = row + x;
      const gx =
        -gray[i - w - 1] +
        gray[i - w + 1] -
        2 * gray[i - 1] +
        2 * gray[i + 1] -
        gray[i + w - 1] +
        gray[i + w + 1];
      const gy =
        -gray[i - w - 1] -
        2 * gray[i - w] -
        gray[i - w + 1] +
        gray[i + w - 1] +
        2 * gray[i + w] +
        gray[i + w + 1];
      const edgeMag = Math.min(255, Math.hypot(gx, gy) * 0.3);

      const dr = Math.abs(rArr[i] - bgR[i]);
      const dg = Math.abs(gArr[i] - bgG[i]);
      const db = Math.abs(bArr[i] - bgB[i]);
      const localColorDiff = (dr + dg + db) / 3 + Math.max(dr, dg, db) * 0.35;

      const s = localColorDiff * 1.15 + edgeMag * 0.45;
      scoreMap[i] = s;
      mean += s;
      validCount++;
    }
  }

  if (validCount === 0) return [];
  mean /= validCount;

  let varSum = 0;
  for (let y = ry0; y <= ry1; y++) {
    const row = y * w;
    for (let x = rx0; x <= rx1; x++) {
      const d = scoreMap[row + x] - mean;
      varSum += d * d;
    }
  }
  const std = Math.sqrt(varSum / validCount);
  const thresh = Math.max(26, mean + std * 0.95);

  const mask = new Uint8Array(total);
  for (let y = ry0; y <= ry1; y++) {
    const row = y * w;
    for (let x = rx0; x <= rx1; x++) {
      if (scoreMap[row + x] >= thresh) {
        mask[row + x] = 1;
      }
    }
  }

  // Connected components (4-connected BFS)
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const rawBoxes: RawBox[] = [];
  const imgArea = imgW * imgH;
  const minPixels = Math.max(28, Math.floor(imgArea * 0.004));
  const maxPixels = Math.floor(imgArea * 0.55);

  for (let y = ry0; y <= ry1; y += 2) {
    for (let x = rx0; x <= rx1; x += 2) {
      const start = y * w + x;
      if (!mask[start] || visited[start]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > rx0 && mask[cur - 1] && !visited[cur - 1]) {
          visited[cur - 1] = 1;
          queue[tail++] = cur - 1;
        }
        if (cx < rx1 && mask[cur + 1] && !visited[cur + 1]) {
          visited[cur + 1] = 1;
          queue[tail++] = cur + 1;
        }
        if (cy > ry0 && mask[cur - w] && !visited[cur - w]) {
          visited[cur - w] = 1;
          queue[tail++] = cur - w;
        }
        if (cy < ry1 && mask[cur + w] && !visited[cur + w]) {
          visited[cur + w] = 1;
          queue[tail++] = cur + w;
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (tail < minPixels || tail > maxPixels) continue;
      if (bw < imgW * 0.05 || bh < imgH * 0.05) continue;
      if (bw > imgW * 0.82 && bh > imgH * 0.82) continue;

      rawBoxes.push({ minX, minY, maxX, maxY, pixels: tail });
    }
  }

  // Gently merge only very close fragments (same part split by thin rib/highlight)
  const mergePad = Math.max(2, Math.round(Math.min(imgW, imgH) * 0.015));
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < rawBoxes.length; i++) {
      for (let j = i + 1; j < rawBoxes.length; j++) {
        if (boxesOverlapOrClose(rawBoxes[i], rawBoxes[j], mergePad)) {
          rawBoxes[i] = {
            minX: Math.min(rawBoxes[i].minX, rawBoxes[j].minX),
            minY: Math.min(rawBoxes[i].minY, rawBoxes[j].minY),
            maxX: Math.max(rawBoxes[i].maxX, rawBoxes[j].maxX),
            maxY: Math.max(rawBoxes[i].maxY, rawBoxes[j].maxY),
            pixels: rawBoxes[i].pixels + rawBoxes[j].pixels,
          };
          rawBoxes.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }

  const candidates: DetectedObjectCandidate[] = rawBoxes
    .map((b) => {
      const nMinX = Math.max(0.02, b.minX / w);
      const nMinY = Math.max(0.06, b.minY / h);
      const nMaxX = Math.min(0.98, (b.maxX + 1) / w);
      const nMaxY = Math.min(0.9, (b.maxY + 1) / h);
      const nw = Math.max(0.04, nMaxX - nMinX);
      const nh = Math.max(0.04, nMaxY - nMinY);
      const cx = nMinX + nw * 0.5;
      const cy = nMinY + nh * 0.5;
      const centerDist = Math.hypot(cx - 0.5, cy - 0.5);
      const fillRatio = b.pixels / Math.max(1, (b.maxX - b.minX + 1) * (b.maxY - b.minY + 1));
      const score = fillRatio * 0.8 + Math.min(0.35, nw * nh * 2.0) + Math.max(0, 0.7 - centerDist);
      return {
        id: '',
        label: '',
        minX: nMinX,
        minY: nMinY,
        width: nw,
        height: nh,
        centerX: cx,
        centerY: cy,
        score,
      };
    })
    .filter((c) => c.width * c.height <= 0.58)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((c, idx) => ({
      ...c,
      id: `obj-${idx + 1}`,
      label: `Objeto ${idx + 1}`,
    }));

  return candidates;
}

/**
 * Fast 2-pass Chamfer (1 / 1.414) Euclidean distance transform on a binary seed map.
 */
function computeChamferDistance(seeds: Uint8Array, w: number, h: number): Float32Array {
  const total = w * h;
  const dist = new Float32Array(total);
  const INF = 1e5;
  for (let i = 0; i < total; i++) {
    dist[i] = seeds[i] ? 0 : INF;
  }

  // Forward pass (top-left -> bottom-right)
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x > 0 && dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
      if (y > 0) {
        const up = i - w;
        if (dist[up] + 1 < d) d = dist[up] + 1;
        if (x > 0 && dist[up - 1] + 1.414 < d) d = dist[up - 1] + 1.414;
        if (x < w - 1 && dist[up + 1] + 1.414 < d) d = dist[up + 1] + 1.414;
      }
      dist[i] = d;
    }
  }

  // Backward pass (bottom-right -> top-left)
  for (let y = h - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x--) {
      const i = row + x;
      let d = dist[i];
      if (d === 0) continue;
      if (x < w - 1 && dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (y < h - 1) {
        const dn = i + w;
        if (dist[dn] + 1 < d) d = dist[dn] + 1;
        if (x > 0 && dist[dn - 1] + 1.414 < d) d = dist[dn - 1] + 1.414;
        if (x < w - 1 && dist[dn + 1] + 1.414 < d) d = dist[dn + 1] + 1.414;
      }
      dist[i] = d;
    }
  }

  return dist;
}

function buildSilhouetteMask(
  partMask: Uint8Array,
  foregroundCount: number,
  w: number,
  h: number
): SegmentedSilhouetteMask {
  const total = w * h;
  const contourSeeds = new Uint8Array(total);

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      if (!partMask[i]) continue;
      if (!partMask[i - 1] || !partMask[i + 1] || !partMask[i - w] || !partMask[i + w]) {
        contourSeeds[i] = 1;
      }
    }
  }

  const contourDistPx = computeChamferDistance(contourSeeds, w, h);
  const contourAttraction = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    contourAttraction[i] = Math.exp(-contourDistPx[i] / 3.2);
  }
  const outsideDistPx = computeChamferDistance(partMask, w, h);

  return {
    width: w,
    height: h,
    mask: partMask,
    foregroundCount,
    contourDistPx,
    contourAttraction,
    outsideDistPx,
  };
}

/**
 * Tap-guided smart segmentation:
 * Flood-fills from the user's tapped pixel using color similarity to the seed patch
 * so tapping directly on a physical part produces a tight bounding box around ONLY that part.
 */
export function segmentObjectAtTap(
  source: HTMLVideoElement | HTMLImageElement | null,
  viewportW: number,
  viewportH: number,
  fitMode: 'cover' | 'contain',
  normX: number,
  normY: number,
  candidates: DetectedObjectCandidate[]
): DetectedObjectCandidate {
  // 1) If a compact detected candidate already tightly contains the tap, prefer it if tight
  const tightHit = candidates
    .filter(
      (c) =>
        normX >= c.minX - 0.015 &&
        normX <= c.minX + c.width + 0.015 &&
        normY >= c.minY - 0.015 &&
        normY <= c.minY + c.height + 0.015
    )
    .sort((a, b) => a.width * a.height - b.width * b.height)[0];

  if (source && viewportW > 0 && viewportH > 0) {
    const w = PROC_W;
    const h = Math.max(96, Math.round((w * viewportH) / viewportW));
    const frame = drawFitted(source, w, h, fitMode);

    if (frame) {
      const { data, imgX0, imgY0, imgX1, imgY1 } = frame;
      const sx = Math.round(normX * w);
      const sy = Math.round(normY * h);

      if (sx >= imgX0 + 1 && sx <= imgX1 - 1 && sy >= imgY0 + 1 && sy <= imgY1 - 1) {
        // Sample 5x5 seed color around tap
        let seedR = 0;
        let seedG = 0;
        let seedB = 0;
        let cnt = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const yy = Math.min(imgY1, Math.max(imgY0, sy + dy));
          for (let dx = -2; dx <= 2; dx++) {
            const xx = Math.min(imgX1, Math.max(imgX0, sx + dx));
            const p = (yy * w + xx) * 4;
            seedR += data[p];
            seedG += data[p + 1];
            seedB += data[p + 2];
            cnt++;
          }
        }
        seedR /= cnt;
        seedG /= cnt;
        seedB /= cnt;

        // Illumination-invariant color mask + morphological 2px bridge so 3D shadows, bevels & seams never split a part!
        const seedSum = seedR + seedG + seedB + 1;
        const seedCr = seedR / seedSum;
        const seedCg = seedG / seedSum;
        const seedCb = seedB / seedSum;
        const seedSat =
          (Math.max(seedR, seedG, seedB) - Math.min(seedR, seedG, seedB)) /
          Math.max(1, Math.max(seedR, seedG, seedB));
        const isChromaticPart = seedSat > 0.24;

        const total = w * h;
        const rawMatch = new Uint8Array(total);
        for (let y = imgY0; y <= imgY1; y++) {
          const row = y * w;
          for (let x = imgX0; x <= imgX1; x++) {
            const idx = row + x;
            const p = idx * 4;
            const r = data[p];
            const g = data[p + 1];
            const b = data[p + 2];

            if (isChromaticPart) {
              // Normalized chromaticity distance (invariant to 3D directional lighting & shadows!)
              const sum = r + g + b + 1;
              const cr = r / sum;
              const cg = g / sum;
              const cb = b / sum;
              const chromaErr = Math.abs(cr - seedCr) + Math.abs(cg - seedCg) + Math.abs(cb - seedCb);
              const pxMax = Math.max(r, g, b);
              const pxSat = (pxMax - Math.min(r, g, b)) / Math.max(1, pxMax);
              // Allow shaded/darker faces of the same colored part, reject desaturated background
              if (chromaErr <= 0.22 && pxSat >= Math.max(0.18, seedSat * 0.42)) {
                rawMatch[idx] = 1;
              }
            } else {
              // Neutral/metallic/gray industrial part: perceptual RGB distance
              const dr = r - seedR;
              const dg = g - seedG;
              const db = b - seedB;
              const dist = Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
              if (dist <= 48) {
                rawMatch[idx] = 1;
              }
            }
          }
        }

        // Morphological 2-px dilation bridges thin shadow creases, weld seams & layer lines
        const bridged = new Uint8Array(total);
        const bridgeRad = 2;
        for (let y = imgY0; y <= imgY1; y++) {
          const row = y * w;
          for (let x = imgX0; x <= imgX1; x++) {
            if (!rawMatch[row + x]) continue;
            for (let dy = -bridgeRad; dy <= bridgeRad; dy++) {
              const ny = y + dy;
              if (ny < imgY0 || ny > imgY1) continue;
              const nrow = ny * w;
              for (let dx = -bridgeRad; dx <= bridgeRad; dx++) {
                const nx = x + dx;
                if (nx < imgX0 || nx > imgX1) continue;
                bridged[nrow + nx] = 1;
              }
            }
          }
        }

        // Connected-component BFS starting from the tapped pixel on the bridged mask
        const visited = new Uint8Array(total);
        const queue = new Int32Array(total);
        let head = 0;
        let tail = 0;
        const startIdx = sy * w + sx;
        bridged[startIdx] = 1;
        queue[tail++] = startIdx;
        visited[startIdx] = 1;

        let minX = sx;
        let maxX = sx;
        let minY = sy;
        let maxY = sy;
        let rawPixels = 0;

        const imgArea = (imgX1 - imgX0 + 1) * (imgY1 - imgY0 + 1);
        const maxFloodPixels = Math.floor(imgArea * 0.55);

        while (head < tail && tail < maxFloodPixels) {
          const cur = queue[head++];
          const cx = cur % w;
          const cy = (cur - cx) / w;
          if (rawMatch[cur]) {
            rawPixels++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;
          }

          if (cx > imgX0 && bridged[cur - 1] && !visited[cur - 1]) {
            visited[cur - 1] = 1;
            queue[tail++] = cur - 1;
          }
          if (cx < imgX1 && bridged[cur + 1] && !visited[cur + 1]) {
            visited[cur + 1] = 1;
            queue[tail++] = cur + 1;
          }
          if (cy > imgY0 && bridged[cur - w] && !visited[cur - w]) {
            visited[cur - w] = 1;
            queue[tail++] = cur - w;
          }
          if (cy < imgY1 && bridged[cur + w] && !visited[cur + w]) {
            visited[cur + w] = 1;
            queue[tail++] = cur + w;
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const imgW = imgX1 - imgX0 + 1;
        const imgH = imgY1 - imgY0 + 1;

        // Accept tight flood-fill if it formed a clean, non-tiny, non-background region
        if (
          rawPixels >= 20 &&
          tail < maxFloodPixels &&
          bw >= imgW * 0.04 &&
          bh >= imgH * 0.04 &&
          !(bw > imgW * 0.82 && bh > imgH * 0.82)
        ) {
          // Build exact clean binary mask of ONLY the connected physical part (zero background texture!)
          const partMask = new Uint8Array(total);
          let fgCount = 0;
          for (let i = 0; i < total; i++) {
            if (visited[i] && rawMatch[i]) {
              partMask[i] = 1;
              fgCount++;
            }
          }
          const silhouetteMask = buildSilhouetteMask(partMask, fgCount, w, h);

          const padPx = 2;
          const nMinX = Math.max(0.02, (minX - padPx) / w);
          const nMinY = Math.max(0.06, (minY - padPx) / h);
          const nMaxX = Math.min(0.98, (maxX + 1 + padPx) / w);
          const nMaxY = Math.min(0.9, (maxY + 1 + padPx) / h);
          const nw = Math.max(0.04, nMaxX - nMinX);
          const nh = Math.max(0.04, nMaxY - nMinY);
          return {
            id: 'tap-segmented',
            label: 'Peça isolada',
            minX: nMinX,
            minY: nMinY,
            width: nw,
            height: nh,
            centerX: nMinX + nw * 0.5,
            centerY: nMinY + nh * 0.5,
            score: 1,
            silhouetteMask,
          };
        }
      }
    }
  }

  if (tightHit) return tightHit;
  return selectOrCreateObjectAtTap(normX, normY, candidates);
}

/**
 * Guarantees that tapping ANYWHERE on the camera screen produces a responsive selection box:
 * - If the tap hits an already-detected candidate, returns that candidate.
 * - Otherwise, creates a clean centered selection frame around the user's tap point.
 */
export function selectOrCreateObjectAtTap(
  normX: number,
  normY: number,
  candidates: DetectedObjectCandidate[]
): DetectedObjectCandidate {
  const hit = candidates.find(
    (c) =>
      normX >= c.minX - 0.03 &&
      normX <= c.minX + c.width + 0.03 &&
      normY >= c.minY - 0.03 &&
      normY <= c.minY + c.height + 0.03
  );
  if (hit) return hit;

  const defaultW = 0.28;
  const defaultH = 0.24;
  const minX = Math.max(0.04, Math.min(0.96 - defaultW, normX - defaultW * 0.5));
  const minY = Math.max(0.1, Math.min(0.84 - defaultH, normY - defaultH * 0.5));
  return {
    id: 'manual-tap',
    label: 'Peça selecionada',
    minX,
    minY,
    width: defaultW,
    height: defaultH,
    centerX: minX + defaultW * 0.5,
    centerY: minY + defaultH * 0.5,
    score: 1,
  };
}
