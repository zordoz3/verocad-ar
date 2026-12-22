import React, { useEffect, useRef, useState } from 'react';
import { ScreenPoint2D } from '../types/cad';

export interface PrecisionLoupeProps {
  active: boolean;
  activePointNumber: number;
  confirmedScreenPoints: ScreenPoint2D[];
  getVisualSource: () => {
    element: HTMLVideoElement | HTMLImageElement | null;
    fitMode: 'cover' | 'contain';
  };
  onConfirmPoint: (clientX: number, clientY: number) => void;
}

const LOUPE_SIZE = 128;
const ZOOM_FACTOR = 3;
const FINGER_OFFSET_Y = 80;

export const PrecisionLoupe: React.FC<PrecisionLoupeProps> = ({
  active,
  activePointNumber,
  confirmedScreenPoints,
  getVisualSource,
  onConfirmPoint,
}) => {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [aimPos, setAimPos] = useState<{ x: number; y: number } | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  // Draw 3x zoomed crop around aimPos onto the loupe canvas
  useEffect(() => {
    if (!active || !aimPos) return;
    const canvas = loupeCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxSize = Math.round(LOUPE_SIZE * dpr);
    if (canvas.width !== pxSize || canvas.height !== pxSize) {
      canvas.width = pxSize;
      canvas.height = pxSize;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0D1117';
    ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);

    const { element, fitMode } = getVisualSource();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (element) {
      const srcW =
        element instanceof HTMLVideoElement ? element.videoWidth : element.naturalWidth;
      const srcH =
        element instanceof HTMLVideoElement ? element.videoHeight : element.naturalHeight;

      if (srcW > 0 && srcH > 0 && vw > 0 && vh > 0) {
        const srcAspect = srcW / srcH;
        const viewAspect = vw / vh;

        let renderW = vw;
        let renderH = vh;
        let offsetX = 0;
        let offsetY = 0;

        if (fitMode === 'cover') {
          if (srcAspect > viewAspect) {
            renderH = vh;
            renderW = vh * srcAspect;
            offsetX = (vw - renderW) / 2;
          } else {
            renderW = vw;
            renderH = vw / srcAspect;
            offsetY = (vh - renderH) / 2;
          }
        } else {
          if (srcAspect > viewAspect) {
            renderW = vw;
            renderH = vw / srcAspect;
            offsetY = (vh - renderH) / 2;
          } else {
            renderH = vh;
            renderW = vh * srcAspect;
            offsetX = (vw - renderW) / 2;
          }
        }

        const scaleToSrcX = srcW / renderW;
        const scaleToSrcY = srcH / renderH;
        const srcCenterX = (aimPos.x - offsetX) * scaleToSrcX;
        const srcCenterY = (aimPos.y - offsetY) * scaleToSrcY;

        const cropScreenSpan = LOUPE_SIZE / ZOOM_FACTOR;
        const cropSrcW = cropScreenSpan * scaleToSrcX;
        const cropSrcH = cropScreenSpan * scaleToSrcY;

        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(
          element,
          srcCenterX - cropSrcW / 2,
          srcCenterY - cropSrcH / 2,
          cropSrcW,
          cropSrcH,
          0,
          0,
          LOUPE_SIZE,
          LOUPE_SIZE
        );
      }
    } else {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
      ctx.lineWidth = 1;
      const step = 16;
      const ox = -((aimPos.x * ZOOM_FACTOR) % step);
      const oy = -((aimPos.y * ZOOM_FACTOR) % step);
      for (let x = ox; x < LOUPE_SIZE; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, LOUPE_SIZE);
        ctx.stroke();
      }
      for (let y = oy; y < LOUPE_SIZE; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(LOUPE_SIZE, y);
        ctx.stroke();
      }
    }

    const half = LOUPE_SIZE / 2;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(half - 16, half);
    ctx.lineTo(half + 16, half);
    ctx.moveTo(half, half - 16);
    ctx.lineTo(half, half + 16);
    ctx.stroke();

    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(half - 16, half);
    ctx.lineTo(half + 16, half);
    ctx.moveTo(half, half - 16);
    ctx.lineTo(half, half + 16);
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(half, half, 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }, [active, aimPos, getVisualSource]);

  if (!active) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== null) return;
    e.preventDefault();
    e.stopPropagation();
    activePointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setAimPos({ x: e.clientX, y: e.clientY });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    setAimPos({ x: e.clientX, y: e.clientY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    activePointerIdRef.current = null;
    const finalX = e.clientX;
    const finalY = e.clientY;
    setAimPos(null);
    onConfirmPoint(finalX, finalY);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    setAimPos(null);
  };

  const loupeLeft = aimPos
    ? Math.min(window.innerWidth - LOUPE_SIZE / 2 - 12, Math.max(LOUPE_SIZE / 2 + 12, aimPos.x))
    : 0;
  const loupeTop = aimPos
    ? Math.max(LOUPE_SIZE / 2 + 16, aimPos.y - FINGER_OFFSET_Y - LOUPE_SIZE / 2)
    : 0;

  return (
    <div
      ref={overlayRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      className="fixed inset-0 z-25 pointer-events-auto cursor-crosshair touch-none select-none"
    >
      {/* Confirmed physical points (1, 2, 3) on real part */}
      {confirmedScreenPoints.map((pt, idx) => (
        <div
          key={idx}
          style={{ left: `${pt.x}px`, top: `${pt.y}px` }}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
        >
          <span className="w-7 h-7 rounded-full bg-amber-400 text-slate-950 border-2 border-white font-mono text-xs font-bold flex items-center justify-center shadow-lg">
            {idx + 1}
          </span>
        </div>
      ))}

      {/* Live aim point indicator under finger + 3x Precision Magnifier Loupe 80px above */}
      {aimPos && (
        <>
          <div
            style={{ left: `${aimPos.x}px`, top: `${aimPos.y}px` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-amber-400"
          />

          <div
            style={{
              left: `${loupeLeft}px`,
              top: `${loupeTop}px`,
              width: `${LOUPE_SIZE}px`,
              height: `${LOUPE_SIZE}px`,
            }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full overflow-hidden border-2 border-amber-400 shadow-2xl bg-[#0D1117]"
          >
            <canvas
              ref={loupeCanvasRef}
              style={{ width: `${LOUPE_SIZE}px`, height: `${LOUPE_SIZE}px` }}
              className="block"
            />
            <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 bg-[#0B0E14]/90 text-amber-300 text-[10px] font-mono font-bold px-2 py-0.5 rounded whitespace-nowrap">
              Ponto {activePointNumber} · 3×
            </span>
          </div>
        </>
      )}
    </div>
  );
};
