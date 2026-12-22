export interface DetectedPartRect {
  found: boolean;
  /** Normalized viewport coordinates (0..1) */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  confidence: number;
}

/**
 * Draws the current camera video, frozen frame, or uploaded photo onto an offscreen
 * canvas matching CSS object-cover / object-contain geometry so detected coordinates
 * map 1:1 to screen viewport coordinates (0..1).
 */
function drawSourceMatchedToViewport(
  source: HTMLVideoElement | HTMLImageElement,
  viewportW: number,
  viewportH: number,
  fitMode: 'cover' | 'contain',
  targetW = 240
): ImageData | null {
  const srcW =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;

  if (!srcW || !srcH || viewportW <= 0 || viewportH <= 0) {
    return null;
  }

  const targetH = Math.max(80, Math.round((targetW * viewportH) / viewportW));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = '#0B0E14';
  ctx.fillRect(0, 0, targetW, targetH);

  const srcAspect = srcW / srcH;
  const dstAspect = targetW / targetH;

  let drawW = targetW;
  let drawH = targetH;
  let offsetX = 0;
  let offsetY = 0;

  if (fitMode === 'cover') {
    if (srcAspect > dstAspect) {
      drawH = targetH;
      drawW = targetH * srcAspect;
      offsetX = (targetW - drawW) / 2;
    } else {
      drawW = targetW;
      drawH = targetW / srcAspect;
      offsetY = (targetH - drawH) / 2;
    }
  } else {
    if (srcAspect > dstAspect) {
      drawW = targetW;
      drawH = targetW / srcAspect;
      offsetY = (targetH - drawH) / 2;
    } else {
      drawH = targetH;
      drawW = targetH * srcAspect;
      offsetX = (targetW - drawW) / 2;
    }
  }

  ctx.drawImage(source, offsetX, offsetY, drawW, drawH);
  return ctx.getImageData(0, 0, targetW, targetH);
}

/**
 * Detects the dominant physical part silhouette in the camera/photo frame using
 * Sobel edge gradients + border-referenced contrast segmentation with percentile
 * outlier rejection so workshop reflections don't skew the bounding box.
 */
export function detectPhysicalPartInFrame(
  source: HTMLVideoElement | HTMLImageElement,
  viewportW: number,
  viewportH: number,
  fitMode: 'cover' | 'contain'
): DetectedPartRect | null {
  const imageData = drawSourceMatchedToViewport(source, viewportW, viewportH, fitMode);
  if (!imageData) return null;

  const { data, width, height } = imageData;
  const total = width * height;
  const gray = new Float32Array(total);

  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }

  // Estimate outer frame background luminance from a 6% perimeter ring
  const marginX = Math.max(4, Math.floor(width * 0.06));
  const marginY = Math.max(4, Math.floor(height * 0.06));
  let borderSum = 0;
  let borderCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < marginX || x >= width - marginX || y < marginY || y >= height - marginY) {
        borderSum += gray[y * width + x];
        borderCount++;
      }
    }
  }
  const bgLuma = borderCount > 0 ? borderSum / borderCount : 128;

  // Compute combined Sobel edge magnitude + foreground contrast score in central ROI
  const roiMinX = Math.floor(width * 0.08);
  const roiMaxX = Math.ceil(width * 0.92);
  const roiMinY = Math.floor(height * 0.1);
  const roiMaxY = Math.ceil(height * 0.86);

  const scores = new Float32Array(total);
  let maxScore = 0;
  let sumScore = 0;
  let roiCount = 0;

  for (let y = roiMinY; y < roiMaxY; y++) {
    for (let x = roiMinX; x < roiMaxX; x++) {
      const i = y * width + x;
      const gx =
        -gray[(y - 1) * width + (x - 1)] +
        gray[(y - 1) * width + (x + 1)] -
        2 * gray[y * width + (x - 1)] +
        2 * gray[y * width + (x + 1)] -
        gray[(y + 1) * width + (x - 1)] +
        gray[(y + 1) * width + (x + 1)];
      const gy =
        -gray[(y - 1) * width + (x - 1)] -
        2 * gray[(y - 1) * width + x] -
        gray[(y - 1) * width + (x + 1)] +
        gray[(y + 1) * width + (x - 1)] +
        2 * gray[(y + 1) * width + x] +
        gray[(y + 1) * width + (x + 1)];

      const edgeMag = Math.hypot(gx, gy) * 0.25;
      const contrast = Math.abs(gray[i] - bgLuma) * 0.45;

      // Gentle radial preference toward center where user aims the phone
      const nx = (x / width - 0.5) * 2;
      const ny = (y / height - 0.5) * 2;
      const centerWeight = Math.max(0.45, 1 - 0.35 * (nx * nx + ny * ny));

      const score = (edgeMag + contrast) * centerWeight;
      scores[i] = score;
      if (score > maxScore) maxScore = score;
      sumScore += score;
      roiCount++;
    }
  }

  if (maxScore < 14 || roiCount === 0) {
    return {
      found: false,
      minX: 0.25,
      minY: 0.25,
      maxX: 0.75,
      maxY: 0.75,
      centerX: 0.5,
      centerY: 0.5,
      width: 0.5,
      height: 0.5,
      confidence: 0,
    };
  }

  const meanScore = sumScore / roiCount;
  const threshold = Math.max(18, meanScore * 1.65, maxScore * 0.26);

  const xs: number[] = [];
  const ys: number[] = [];
  let weightedX = 0;
  let weightedY = 0;
  let weightTotal = 0;

  for (let y = roiMinY; y < roiMaxY; y++) {
    for (let x = roiMinX; x < roiMaxX; x++) {
      const s = scores[y * width + x];
      if (s >= threshold) {
        xs.push(x);
        ys.push(y);
        weightedX += x * s;
        weightedY += y * s;
        weightTotal += s;
      }
    }
  }

  if (xs.length < 25) {
    return {
      found: false,
      minX: 0.25,
      minY: 0.25,
      maxX: 0.75,
      maxY: 0.75,
      centerX: 0.5,
      centerY: 0.5,
      width: 0.5,
      height: 0.5,
      confidence: 0,
    };
  }

  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);

  // Trim 6% outliers on each edge so stray specular pixels don't stretch the box
  const loIdx = Math.floor(xs.length * 0.06);
  const hiIdx = Math.min(xs.length - 1, Math.floor(xs.length * 0.94));

  const minX = xs[loIdx] / width;
  const maxX = xs[hiIdx] / width;
  const minY = ys[loIdx] / height;
  const maxY = ys[hiIdx] / height;

  const boxW = Math.max(0.12, maxX - minX);
  const boxH = Math.max(0.12, maxY - minY);

  // Blend box midpoint and gradient centroid for steady centering
  const centroidX = weightTotal > 0 ? weightedX / weightTotal / width : (minX + maxX) / 2;
  const centroidY = weightTotal > 0 ? weightedY / weightTotal / height : (minY + maxY) / 2;
  const centerX = ((minX + maxX) * 0.5) * 0.65 + centroidX * 0.35;
  const centerY = ((minY + maxY) * 0.5) * 0.65 + centroidY * 0.35;

  const coverage = xs.length / roiCount;
  const confidence = Math.min(1, Math.max(0.25, coverage * 3.5));

  return {
    found: true,
    minX,
    minY,
    maxX,
    maxY,
    centerX,
    centerY,
    width: boxW,
    height: boxH,
    confidence,
  };
}
