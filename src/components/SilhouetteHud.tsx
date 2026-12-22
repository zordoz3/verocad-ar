import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  Layers,
  Pause,
  Play,
  RotateCw,
  Scan,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { CompareVisualOverride, ViewPreset } from './CadViewport';

export interface SilhouetteSnapSummary {
  score: number;
  improved: boolean;
}

export interface SilhouetteHudProps {
  active: boolean;
  isInteracting: boolean;
  liveScore: number;
  matched: boolean;
  isFrozen: boolean;
  canFreezeCamera: boolean;
  onSelectViewPreset: (preset: ViewPreset) => void;
  onRoll90: () => void;
  onSnapNow: () => void;
  onToggleFreeze: () => void;
  onExit: () => void;
  /** Post-snap Easy Check Comparator strip */
  snapSummary: SilhouetteSnapSummary | null;
  compareMode: CompareVisualOverride;
  onCycleCompareMode: () => void;
  onNudgePosition: (dxNorm: number, dyNorm: number) => void;
  onNudgeRoll: (deg: number) => void;
  onNudgeScale: (factor: number) => void;
  onRestartSilhouette: () => void;
  onClearSnapSummary: () => void;
}

const FACE_PRESETS: { id: ViewPreset; label: string }[] = [
  { id: 'top', label: 'Topo' },
  { id: 'front', label: 'Frente' },
  { id: 'side', label: 'Lado' },
  { id: 'iso', label: 'Iso' },
];

export const SilhouetteHud: React.FC<SilhouetteHudProps> = ({
  active,
  isInteracting,
  liveScore,
  matched,
  isFrozen,
  canFreezeCamera,
  onSelectViewPreset,
  onRoll90,
  onSnapNow,
  onToggleFreeze,
  onExit,
  snapSummary,
  compareMode,
  onCycleCompareMode,
  onNudgePosition,
  onNudgeRoll,
  onNudgeScale,
  onRestartSilhouette,
  onClearSnapSummary,
}) => {
  const [nudgeOpen, setNudgeOpen] = useState(false);

  // =========================================================================
  // ACTIVE EASY-CHECK SILHOUETTE TARGETING HUD
  // =========================================================================
  if (active) {
    const fadeClass = isInteracting
      ? 'opacity-15 pointer-events-none'
      : 'opacity-100 pointer-events-auto';

    const statusLabel = matched
      ? `Contorno alinhado (${liveScore}%) · Toque em Encaixar`
      : liveScore >= 30
        ? `Quase encaixado (${liveScore}%) · Ajuste a distância`
        : 'Mova o celular até a peça real casar com as linhas';

    return (
      <>
        {/* Slim Top Guidance & Live Edge-Match Meter */}
        <div
          className={`fixed top-14 left-1/2 -translate-x-1/2 z-35 w-[min(520px,95vw)] transition-opacity duration-150 ${fadeClass}`}
        >
          <div
            className={`bg-[#111622]/92 border rounded-2xl px-3.5 py-2.5 shadow-2xl space-y-2 transition-colors ${
              matched ? 'border-emerald-500/70' : 'border-cyan-500/45'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div
                  className={`text-[11px] font-mono font-semibold ${
                    matched ? 'text-emerald-400' : 'text-cyan-400'
                  }`}
                >
                  MODO SILHUETA · ESTILO EASY CHECK
                </div>
                <p className="text-xs sm:text-sm font-medium text-slate-100 mt-0.5 leading-snug">
                  {statusLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={onExit}
                aria-label="Sair do modo silhueta"
                className="w-8 h-8 rounded-lg bg-[#192131] hover:bg-[#232E44] text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Clean live edge-overlap bar */}
            <div className="h-1.5 w-full rounded-full bg-[#0B0E14] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  matched ? 'bg-emerald-400' : 'bg-cyan-400'
                }`}
                style={{ width: `${Math.max(6, Math.min(100, liveScore))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Ultra-slim Bottom Controls (Face presets + Encaixar nas Bordas CTA) */}
        <div
          className={`fixed left-1/2 -translate-x-1/2 bottom-2.5 sm:bottom-3.5 z-35 w-[min(540px,95vw)] pb-[env(safe-area-inset-bottom)] transition-opacity duration-150 ${fadeClass}`}
        >
          <div className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-2 shadow-2xl space-y-1.5">
            {/* Row 1: Quick CAD Face Presets + 90° Roll */}
            <div className="flex items-center justify-between gap-1.5">
              <div
                role="group"
                aria-label="Orientação da face do desenho 3D"
                className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5 flex-1"
              >
                {FACE_PRESETS.map((face) => (
                  <button
                    key={face.id}
                    type="button"
                    onClick={() => onSelectViewPreset(face.id)}
                    className="h-8 flex-1 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-[#1E273B] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {face.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onRoll90}
                title="Girar contorno 90°"
                className="h-9 px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>90°</span>
              </button>
            </div>

            {/* Row 2: Main Snap CTA + Freeze toggle */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onSnapNow}
                className={`min-h-[42px] flex-1 px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors whitespace-nowrap shadow-lg cursor-pointer ${
                  matched
                    ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                    : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
                }`}
              >
                <Scan className="w-4 h-4" />
                <span>Encaixar nas Bordas</span>
              </button>

              {canFreezeCamera && (
                <button
                  type="button"
                  onClick={onToggleFreeze}
                  className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                    isFrozen
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
                  }`}
                >
                  {isFrozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  <span>{isFrozen ? 'Retomar' : 'Congelar'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </>
    );
  }

  // =========================================================================
  // POST-SNAP OPTICAL COMPARATOR STRIP (Easy Check inspection feedback)
  // =========================================================================
  if (!snapSummary) return null;

  const isStrong = snapSummary.score >= 42;
  const compareLabel =
    compareMode === 'normal'
      ? 'Sólido'
      : compareMode === 'outline'
        ? 'Contorno'
        : 'Oculto';

  return (
    <div className="fixed top-14 left-1/2 -translate-x-1/2 z-30 w-[min(560px,95vw)] pointer-events-auto flex flex-col items-center gap-1.5">
      <div
        className={`rounded-xl border px-3 py-1.5 shadow-xl flex flex-wrap items-center justify-center gap-2 ${
          isStrong
            ? 'bg-emerald-950/92 border-emerald-500/55 text-emerald-300'
            : 'bg-[#111622]/94 border-cyan-500/45 text-cyan-300'
        }`}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap">
          <CheckCircle2
            className={`w-4 h-4 shrink-0 ${isStrong ? 'text-emerald-400' : 'text-cyan-400'}`}
          />
          <span>
            {isStrong
              ? `Encaixado (${snapSummary.score}%)`
              : 'Travado · Confira o encaixe'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCycleCompareMode}
            title="Alternar entre Sólido transparente, Contorno e Oculto para conferir furos"
            className="h-7 px-2.5 rounded-lg bg-[#0B0E14]/80 hover:bg-[#0B0E14] text-slate-100 border border-white/15 text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            {compareMode === 'hidden' ? (
              <EyeOff className="w-3.5 h-3.5 text-amber-300" />
            ) : compareMode === 'outline' ? (
              <Layers className="w-3.5 h-3.5 text-cyan-300" />
            ) : (
              <Eye className="w-3.5 h-3.5 text-emerald-300" />
            )}
            <span>{compareLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => setNudgeOpen((v) => !v)}
            className={`h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer ${
              nudgeOpen
                ? 'bg-white text-slate-950 font-semibold'
                : 'bg-[#0B0E14]/70 hover:bg-[#0B0E14] text-slate-100 border border-white/15'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Fino</span>
          </button>

          <button
            type="button"
            onClick={onRestartSilhouette}
            className="h-7 px-2.5 rounded-lg bg-[#0B0E14]/70 hover:bg-[#0B0E14] text-slate-100 border border-white/15 text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Scan className="w-3.5 h-3.5" />
            <span>Nova mira</span>
          </button>

          <button
            type="button"
            onClick={onClearSnapSummary}
            aria-label="Fechar barra de encaixe"
            className="w-7 h-7 rounded-lg bg-[#0B0E14]/50 hover:bg-[#0B0E14] text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Compact retractable micro-nudge bar */}
      {nudgeOpen && (
        <div className="bg-[#111622]/96 border border-[#283348] rounded-2xl p-2 shadow-2xl flex flex-wrap items-center justify-center gap-1.5">
          <div className="flex items-center gap-0.5 bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => onNudgePosition(-0.008, 0)}
              aria-label="Mover esquerda"
              className="w-8 h-8 rounded-lg hover:bg-[#1E273B] text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNudgePosition(0, -0.008)}
              aria-label="Mover cima"
              className="w-8 h-8 rounded-lg hover:bg-[#1E273B] text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNudgePosition(0, 0.008)}
              aria-label="Mover baixo"
              className="w-8 h-8 rounded-lg hover:bg-[#1E273B] text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNudgePosition(0.008, 0)}
              aria-label="Mover direita"
              className="w-8 h-8 rounded-lg hover:bg-[#1E273B] text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-0.5 bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => onNudgeRoll(0.8)}
              className="h-8 px-2 rounded-lg hover:bg-[#1E273B] text-[11px] font-mono text-cyan-300 cursor-pointer"
            >
              −0.8°
            </button>
            <button
              type="button"
              onClick={() => onNudgeRoll(-0.8)}
              className="h-8 px-2 rounded-lg hover:bg-[#1E273B] text-[11px] font-mono text-cyan-300 cursor-pointer"
            >
              +0.8°
            </button>
          </div>

          <div className="flex items-center gap-0.5 bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => onNudgeScale(0.98)}
              className="h-8 px-2 rounded-lg hover:bg-[#1E273B] text-[11px] font-mono text-slate-200 cursor-pointer"
            >
              −2%
            </button>
            <button
              type="button"
              onClick={() => onNudgeScale(1.02)}
              className="h-8 px-2 rounded-lg hover:bg-[#1E273B] text-[11px] font-mono text-slate-200 cursor-pointer"
            >
              +2%
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
