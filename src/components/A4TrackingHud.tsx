import React, { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import {
  CheckCircle2,
  Lock,
  RotateCcw,
  RotateCw,
  Scan,
  Unlock,
  X,
} from 'lucide-react';
import { A4FitMode } from '../types/cad';
import { Point2D } from '../vision/a4Sheet6dof';

export interface A4OverlayHandle {
  drawCorners: (corners: [Point2D, Point2D, Point2D, Point2D] | null) => void;
}

export interface A4TrackingHudProps {
  active: boolean;
  locked: boolean;
  fitMode: A4FitMode;
  fixed: boolean;
  isInteracting: boolean;
  hasPart: boolean;
  onChangeFitMode: (mode: A4FitMode) => void;
  onToggleFixed: () => void;
  onRotate180: () => void;
  onNudgeFreeRotZ: (deltaDeg: number) => void;
  onResetFreeOffset: () => void;
  onExit: () => void;
}

const FIT_MODES: { id: A4FitMode; label: string }[] = [
  { id: 'corner', label: 'Canto Zero A4' },
  { id: 'center', label: 'Centro A4' },
  { id: 'free', label: 'Livre' },
];

export const A4TrackingHud = forwardRef<A4OverlayHandle, A4TrackingHudProps>(
  (
    {
      active,
      locked,
      fitMode,
      fixed,
      isInteracting,
      hasPart,
      onChangeFitMode,
      onToggleFixed,
      onRotate180,
      onNudgeFreeRotZ,
      onResetFreeOffset,
      onExit,
    },
    ref
  ) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    // Keep 2D overlay canvas matched to viewport pixel dimensions
    useEffect(() => {
      if (!active) return;
      const syncSize = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = window.innerWidth;
        const h = window.innerHeight;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
      };
      syncSize();
      window.addEventListener('resize', syncSize);
      return () => window.removeEventListener('resize', syncSize);
    }, [active]);

    useImperativeHandle(
      ref,
      () => ({
        drawCorners(corners: [Point2D, Point2D, Point2D, Point2D] | null) {
          const canvas = canvasRef.current;
          if (!canvas) return;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);

          if (!corners) return;

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          // Thin green quad outline connecting the 4 detected A4 corners
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(corners[0].x, corners[0].y);
          ctx.lineTo(corners[1].x, corners[1].y);
          ctx.lineTo(corners[2].x, corners[2].y);
          ctx.lineTo(corners[3].x, corners[3].y);
          ctx.closePath();

          ctx.strokeStyle = 'rgba(16, 185, 129, 0.92)';
          ctx.lineWidth = 2;
          ctx.lineJoin = 'round';
          ctx.stroke();

          // Subtle small corner ticks on corners 1, 2, 3
          ctx.fillStyle = '#10B981';
          for (let i = 1; i < 4; i++) {
            ctx.beginPath();
            ctx.arc(corners[i].x, corners[i].y, 3.2, 0, Math.PI * 2);
            ctx.fill();
          }

          // Highlighted Canto Zero marker at corners[0]
          const c0 = corners[0];
          ctx.beginPath();
          ctx.arc(c0.x, c0.y, 9, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.25)';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#10B981';
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(c0.x, c0.y, 4, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();

          // Clean compact "0" label near Canto Zero
          ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
          const label = 'Canto 0';
          const tw = ctx.measureText(label).width;
          const lx = Math.min(window.innerWidth - tw - 16, Math.max(8, c0.x + 12));
          const ly = Math.max(66, c0.y - 8);
          ctx.fillStyle = 'rgba(11, 14, 20, 0.85)';
          ctx.fillRect(lx - 4, ly - 12, tw + 8, 16);
          ctx.fillStyle = '#6EE7B7';
          ctx.fillText(label, lx, ly);

          ctx.restore();
        },
      }),
      []
    );

    if (!active) return null;

    const fadeClass = isInteracting
      ? 'opacity-15 pointer-events-none'
      : 'opacity-100 pointer-events-auto';

    return (
      <>
        {/* Full-screen 2D overlay canvas for thin green A4 contour + Canto Zero dot */}
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="fixed inset-0 w-full h-full pointer-events-none z-15"
        />

        {/* Visual A4 framing guide while searching so the screen never feels dead */}
        {!locked && (
          <div className="pointer-events-none fixed inset-0 z-15 flex items-center justify-center px-8">
            <div className="w-[min(76vw,340px)] aspect-[297/210] border-2 border-dashed border-amber-400/55 rounded-2xl flex flex-col items-center justify-center text-center px-4 bg-black/15">
              <span className="text-xs font-semibold text-amber-200">
                Enquadre os 4 cantos da folha A4 branca
              </span>
              <span className="text-[11px] text-slate-300 mt-1">
                Apoie a folha sobre uma mesa mais escura, sem cortar as bordas
              </span>
            </div>
          </div>
        )}

        {/* Discreet top status bar: "Folha A4 Travada" (green) or "Aponte para a Folha A4" (yellow) */}
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-30 pointer-events-none">
          <div
            className={`px-3 py-1.5 rounded-xl bg-[#111622]/94 border shadow-lg flex items-center gap-2 whitespace-nowrap ${
              locked
                ? 'border-emerald-500/50 text-emerald-300'
                : 'border-amber-500/50 text-amber-300'
            }`}
          >
            {locked ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Scan className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span className="text-xs font-semibold">
              {locked ? 'Folha A4 Travada' : 'Aponte para a Folha A4'}
            </span>
            {locked && fixed && (
              <>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span className="text-xs font-medium text-cyan-300">1:1 Fixado</span>
              </>
            )}
          </div>
        </div>

        {/* Compact Bottom A4 Controls (Auto-Fit selector + Fixar + Girar 180° + Free Z-rotation) */}
        <div
          className={`fixed left-1/2 -translate-x-1/2 bottom-2.5 sm:bottom-3.5 z-30 w-[min(640px,96vw)] pb-[env(safe-area-inset-bottom)] transition-opacity duration-150 ${fadeClass}`}
        >
          <div className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-2 shadow-2xl space-y-1.5">
            {/* Row 1: Auto-Fit 3-mode selector + Exit */}
            <div className="flex items-center gap-1.5">
              <div
                role="group"
                aria-label="Modo de encaixe na folha A4"
                className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5 flex-1 min-w-0"
              >
                {FIT_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={fixed}
                    onClick={() => onChangeFitMode(m.id)}
                    className={`min-h-[36px] flex-1 px-2 rounded-[9px] text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate cursor-pointer disabled:opacity-45 ${
                      fitMode === m.id
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onExit}
                aria-label="Sair do rastreamento Folha A4"
                title="Sair do modo Folha A4"
                className="w-9 h-9 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Row 2: Fixar + Girar 180° (+ quick Z rotate controls when in Livre mode) */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!hasPart}
                  onClick={onToggleFixed}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                    fixed
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                      : 'bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/45 text-cyan-300'
                  }`}
                >
                  {fixed ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                  <span>{fixed ? 'Fixado' : 'Fixar'}</span>
                </button>

                <button
                  type="button"
                  onClick={onRotate180}
                  className="min-h-[38px] px-3 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Girar 180°</span>
                </button>
              </div>

              {fitMode === 'free' && !fixed ? (
                <div className="flex items-center gap-1 bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
                  <button
                    type="button"
                    onClick={() => onNudgeFreeRotZ(-5)}
                    className="h-8 px-2 rounded-lg text-[11px] font-mono text-slate-200 hover:bg-[#1E273B] cursor-pointer"
                    title="Girar peça −5° no eixo Z"
                  >
                    −5°
                  </button>
                  <button
                    type="button"
                    onClick={() => onNudgeFreeRotZ(5)}
                    className="h-8 px-2 rounded-lg text-[11px] font-mono text-slate-200 hover:bg-[#1E273B] cursor-pointer"
                    title="Girar peça +5° no eixo Z"
                  >
                    +5°
                  </button>
                  <button
                    type="button"
                    onClick={onResetFreeOffset}
                    aria-label="Centralizar peça na folha A4"
                    title="Resetar posição Livre"
                    className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-[#1E273B] flex items-center justify-center cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <span className="text-[11px] text-slate-400 truncate hidden sm:inline pr-1">
                  {fixed
                    ? 'Mova o celular ao redor da folha A4'
                    : fitMode === 'corner'
                      ? 'Encoste a peça no Canto 0 da folha'
                      : fitMode === 'center'
                        ? 'Apoie a peça no centro da folha A4'
                        : 'Arraste 1 dedo (XY) · 2 dedos (girar Z)'}
                </span>
              )}
            </div>
          </div>
        </div>
      </>
    );
  }
);

A4TrackingHud.displayName = 'A4TrackingHud';
