import React, { useEffect, useRef, useState } from 'react';
import { Check, Ruler, X } from 'lucide-react';
import { ReferencePoint } from '../types/cad';

export interface TwoPointScaleOverlayProps {
  active: boolean;
  defaultKnownMm: number;
  onApply: (pixelDistance: number, knownMm: number) => void;
  onCancel: () => void;
}

export const TwoPointScaleOverlay: React.FC<TwoPointScaleOverlayProps> = ({
  active,
  defaultKnownMm,
  onApply,
  onCancel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [p1, setP1] = useState<ReferencePoint>({ x: 0.32, y: 0.48 });
  const [p2, setP2] = useState<ReferencePoint>({ x: 0.68, y: 0.48 });
  const [knownMmInput, setKnownMmInput] = useState<string>(String(Math.round(defaultKnownMm)));
  const [dragging, setDragging] = useState<'p1' | 'p2' | null>(null);

  useEffect(() => {
    if (active) {
      setKnownMmInput(String(Math.round(defaultKnownMm)));
    }
  }, [active, defaultKnownMm]);

  if (!active) return null;

  const updatePointFromEvent = (which: 'p1' | 'p2', clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = Math.min(0.95, Math.max(0.05, (clientX - rect.left) / Math.max(rect.width, 1)));
    const ny = Math.min(0.85, Math.max(0.12, (clientY - rect.top) / Math.max(rect.height, 1)));
    if (which === 'p1') setP1({ x: nx, y: ny });
    else setP2({ x: nx, y: ny });
  };

  const handlePointerDown = (which: 'p1' | 'p2') => (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(which);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragging) return;
    e.stopPropagation();
    updatePointFromEvent(dragging, e.clientX, e.clientY);
  };

  const handlePointerUp = () => {
    setDragging(null);
  };

  const handleApply = () => {
    const el = containerRef.current;
    const knownMm = parseFloat(knownMmInput.replace(',', '.'));
    if (!el || !Number.isFinite(knownMm) || knownMm <= 0) return;
    const rect = el.getBoundingClientRect();
    const dx = (p2.x - p1.x) * rect.width;
    const dy = (p2.y - p1.y) * rect.height;
    const pixelDistance = Math.hypot(dx, dy);
    onApply(pixelDistance, knownMm);
  };

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="absolute inset-0 z-30 pointer-events-auto select-none"
    >
      {/* Measuring line SVG */}
      <svg className="absolute inset-0 w-full h-full pointer-events-none">
        <line
          x1={`${p1.x * 100}%`}
          y1={`${p1.y * 100}%`}
          x2={`${p2.x * 100}%`}
          y2={`${p2.y * 100}%`}
          stroke="#F59E0B"
          strokeWidth="2.5"
          strokeDasharray="6 4"
        />
      </svg>

      {/* Handle P1 */}
      <button
        type="button"
        aria-label="Ponto de referência 1"
        onPointerDown={handlePointerDown('p1')}
        style={{ left: `${p1.x * 100}%`, top: `${p1.y * 100}%` }}
        className="absolute -translate-x-1/2 -translate-y-1/2 w-12 h-12 flex items-center justify-center cursor-move touch-none"
      >
        <span className="w-7 h-7 rounded-full border-2 border-amber-400 bg-[#0B0E14]/80 flex items-center justify-center text-[11px] font-mono font-semibold text-amber-300 shadow-lg">
          1
        </span>
      </button>

      {/* Handle P2 */}
      <button
        type="button"
        aria-label="Ponto de referência 2"
        onPointerDown={handlePointerDown('p2')}
        style={{ left: `${p2.x * 100}%`, top: `${p2.y * 100}%` }}
        className="absolute -translate-x-1/2 -translate-y-1/2 w-12 h-12 flex items-center justify-center cursor-move touch-none"
      >
        <span className="w-7 h-7 rounded-full border-2 border-amber-400 bg-[#0B0E14]/80 flex items-center justify-center text-[11px] font-mono font-semibold text-amber-300 shadow-lg">
          2
        </span>
      </button>

      {/* Compact calibration action bar at top-center */}
      <div className="absolute top-16 left-1/2 -translate-x-1/2 w-[min(480px,94vw)] bg-[#111622] border border-amber-500/40 rounded-2xl p-3.5 shadow-2xl">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
            <Ruler className="w-4 h-4 shrink-0" />
            <span>Arraste os pontos 1 e 2 sobre uma medida conhecida da peça real</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar calibração"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl px-3 h-11 flex-1">
            <span className="text-xs text-slate-400 mr-2 whitespace-nowrap">Medida real</span>
            <input
              type="number"
              inputMode="decimal"
              min="1"
              step="1"
              value={knownMmInput}
              onChange={(e) => setKnownMmInput(e.target.value)}
              className="w-full bg-transparent text-right font-mono tabular-nums text-sm font-semibold text-slate-100 focus:outline-none"
            />
            <span className="text-xs font-mono text-slate-400 ml-1.5">mm</span>
          </div>
          <button
            type="button"
            onClick={handleApply}
            className="h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Check className="w-4 h-4" />
            Aplicar 1:1
          </button>
        </div>
      </div>
    </div>
  );
};
