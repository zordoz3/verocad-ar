import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import {
  Align3PtResult,
  Align3PtStep,
  FineAdjustOffset,
  HeightRefMode,
} from '../types/cad';
import { Step1ReferenceSnapshot } from './CadViewport';

export interface Align3PtHudProps {
  step: Align3PtStep;
  stlCount: number;
  realCount: number;
  missTapHint: boolean;
  step1Snapshot: Step1ReferenceSnapshot | null;
  step2GhostVisible: boolean;
  onToggleStep2Ghost: () => void;
  onProceedToStep2: () => void;
  autoZMm: number;
  partHeightMm: number;
  heightRefMode: HeightRefMode;
  onChangeHeightRefMode: (mode: HeightRefMode) => void;
  isFrozen: boolean;
  canFreezeCamera: boolean;
  onToggleFreeze: () => void;
  arucoDetected: boolean;
  onUndoPoint: () => void;
  onBackToStep1: () => void;
  onRotateBase90: () => void;
  onCancelWizard: () => void;
  /** Post-alignment confidence & fine adjustment */
  result: Align3PtResult | null;
  fineAdjust: FineAdjustOffset;
  onStepFineAdjust: (delta: Partial<FineAdjustOffset>) => void;
  onResetFineAdjust: () => void;
  onRedo3Points: () => void;
  onClearAlignmentResult: () => void;
}

export const Align3PtHud: React.FC<Align3PtHudProps> = ({
  step,
  stlCount,
  realCount,
  missTapHint,
  step1Snapshot,
  step2GhostVisible,
  onToggleStep2Ghost,
  onProceedToStep2,
  autoZMm,
  partHeightMm,
  heightRefMode,
  onChangeHeightRefMode,
  isFrozen,
  canFreezeCamera,
  onToggleFreeze,
  arucoDetected,
  onUndoPoint,
  onBackToStep1,
  onRotateBase90,
  onCancelWizard,
  result,
  fineAdjust,
  onStepFineAdjust,
  onResetFineAdjust,
  onRedo3Points,
  onClearAlignmentResult,
}) => {
  const [fineOpen, setFineOpen] = useState(false);
  const [pipExpanded, setPipExpanded] = useState(true);

  // Active 2-step guided wizard
  if (step === 'step1-stl' || step === 'step2-real') {
    const isStep1 = step === 'step1-stl';
    const pickedCount = isStep1 ? stlCount : realCount;
    const currentIdx = Math.min(4, pickedCount + 1);
    const step1Ready = isStep1 && stlCount === 4;

    // Designer-friendly progressive plain-Portuguese instructions for 4-Point 6DoF SolvePnP 3D
    const mainInstruction = isStep1
      ? stlCount === 0
        ? 'Toque no 1º ponto na peça 3D (um canto ou centro de furo)'
        : stlCount === 1
          ? 'Agora toque no 2º ponto (outro canto ou furo distante)'
          : stlCount === 2
            ? 'Toque no 3º ponto bem espaçado dos dois primeiros'
            : stlCount === 3
              ? 'Toque no 4º ponto para resolver a perspectiva 3D exata (SolvePnP)'
              : '4 pontos marcados! Confira 1, 2, 3 e 4 e toque em Avançar.'
      : `Aponte para a peça física e toque no mesmo Ponto ${currentIdx} de 4 (segure para lupa 3×)`;

    return (
      <>
        {/* Compact Top Instruction Banner */}
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-35 w-[min(560px,95vw)] pointer-events-auto">
          <div className="bg-[#111622]/94 border border-cyan-500/45 rounded-2xl px-3.5 py-2.5 shadow-2xl space-y-2">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] font-mono font-semibold">
                  <span className={isStep1 ? 'text-cyan-400' : 'text-amber-400'}>
                    {isStep1 ? 'ETAPA 1 DE 2 · NO DESENHO 3D' : 'ETAPA 2 DE 2 · NA PEÇA FÍSICA'}
                  </span>
                  <div className="flex items-center gap-1" aria-label={`Progresso ${pickedCount} de 4`}>
                    {[1, 2, 3, 4].map((n) => {
                      const done = n <= pickedCount;
                      const current = n === currentIdx && pickedCount < 4;
                      return (
                        <span
                          key={n}
                          className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center ${
                            done
                              ? isStep1
                                ? 'bg-cyan-400 text-slate-950'
                                : 'bg-amber-400 text-slate-950'
                              : current
                                ? 'border border-white text-white'
                                : 'border border-slate-600 text-slate-500'
                          }`}
                        >
                          {done ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : n}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <p className="text-xs sm:text-sm font-medium text-slate-100 mt-1 leading-snug">
                  {mainInstruction}
                </p>

                {isStep1 && missTapHint && (
                  <p className="text-[11px] font-medium text-amber-300 mt-1">
                    Toque exatamente sobre a peça azul (ou centro de um furo).
                  </p>
                )}

                {isStep1 && !step1Ready && !missTapHint && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Gire a peça com 1 dedo para deixar a face virada para você antes de marcar.
                  </p>
                )}

                {!isStep1 && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {isFrozen
                      ? 'Foto congelada · Segure o dedo para mirar na lupa 3× e solte.'
                      : 'Dica: enquadre a peça física e toque em "Congelar foto" embaixo para mirar sem tremer.'}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={onCancelWizard}
                aria-label="Sair do alinhamento 3 pontos"
                className="w-8 h-8 rounded-lg bg-[#192131] hover:bg-[#232E44] text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Step 2 Anti-Parallax Z_ref selector (shown cleanly when ArUco is active) */}
            {!isStep1 && arucoDetected && (
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#1E2636]">
                <span className="text-[11px] text-emerald-400 font-medium whitespace-nowrap">
                  ArUco 1:1 · Altura:
                </span>
                <div
                  role="group"
                  aria-label="Referência de altura anti-paralaxe"
                  className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-lg p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => onChangeHeightRefMode('auto')}
                    className={`h-7 px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      heightRefMode === 'auto'
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Auto ({autoZMm.toFixed(0)}mm)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeHeightRefMode('base')}
                    className={`h-7 px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      heightRefMode === 'base'
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Base (0)
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeHeightRefMode('top')}
                    className={`h-7 px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      heightRefMode === 'top'
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Topo ({partHeightMm.toFixed(0)}mm)
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Step 2 Picture-in-Picture (PiP) Reference Thumbnail showing 3D model + Pins 1, 2, 3 */}
        {!isStep1 && step1Snapshot && (
          <div className="fixed left-3 bottom-18 z-35 pointer-events-auto">
            {pipExpanded ? (
              <div className="bg-[#0B111E]/95 border border-[#2B3750] rounded-2xl p-1.5 shadow-2xl w-[118px] sm:w-[144px]">
                <div className="flex items-center justify-between px-1 pb-1">
                  <span className="text-[10px] font-mono font-semibold text-cyan-300">
                    Referência 3D
                  </span>
                  <button
                    type="button"
                    onClick={() => setPipExpanded(false)}
                    aria-label="Recolher miniatura 3D"
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <div className="relative w-full aspect-square rounded-xl overflow-hidden bg-[#0B111E] border border-[#1E293B]">
                  <img
                    src={step1Snapshot.imageUrl}
                    alt="Referência dos 3 pontos no desenho 3D"
                    className="w-full h-full object-cover block select-none"
                    draggable={false}
                  />
                  {step1Snapshot.pinsNorm.map((pt, idx) => {
                    const num = idx + 1;
                    const isDone = idx < realCount;
                    const isActiveTarget = idx === realCount;
                    return (
                      <div
                        key={num}
                        style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                      >
                        <span
                          className={`rounded-full font-mono font-bold flex items-center justify-center border-2 shadow-md transition-transform ${
                            isActiveTarget
                              ? 'w-6 h-6 text-xs bg-amber-400 text-slate-950 border-white scale-110'
                              : isDone
                                ? 'w-5 h-5 text-[10px] bg-emerald-400 text-slate-950 border-white'
                                : 'w-5 h-5 text-[10px] bg-cyan-500/80 text-slate-950 border-white/80'
                          }`}
                        >
                          {isDone ? <Check className="w-3 h-3 stroke-[3]" /> : num}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1 text-center text-[10px] font-semibold text-amber-300">
                  Marque o Ponto {currentIdx}
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setPipExpanded(true)}
                className="min-h-[34px] px-2.5 rounded-xl bg-[#111622]/94 border border-cyan-500/45 text-cyan-300 text-[11px] font-semibold shadow-xl cursor-pointer"
              >
                Ver guia 3D (P{currentIdx})
              </button>
            )}
          </div>
        )}

        {/* Ultra-slim Bottom Helper Strip */}
        <div className="fixed left-1/2 -translate-x-1/2 bottom-3 z-35 pb-[env(safe-area-inset-bottom)] pointer-events-auto">
          <div className="bg-[#111622]/95 border border-[#242C3D] rounded-2xl px-2.5 py-1.5 shadow-2xl flex items-center gap-1.5">
            {isStep1 ? (
              step1Ready ? (
                <>
                  <button
                    type="button"
                    onClick={onUndoPoint}
                    className="min-h-[40px] px-3 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-xs text-slate-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    <span>Refazer nº 3</span>
                  </button>
                  <button
                    type="button"
                    onClick={onProceedToStep2}
                    className="min-h-[40px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shadow-lg cursor-pointer"
                  >
                    <span>Avançar para Peça Física</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onRotateBase90}
                    className="min-h-[36px] px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-xs text-slate-200 whitespace-nowrap cursor-pointer"
                  >
                    Girar base 90°
                  </button>
                  {stlCount > 0 && (
                    <button
                      type="button"
                      onClick={onUndoPoint}
                      className="min-h-[36px] px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-xs text-slate-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>Desfazer ({stlCount})</span>
                    </button>
                  )}
                </>
              )
            ) : (
              <>
                {canFreezeCamera && (
                  <button
                    type="button"
                    onClick={onToggleFreeze}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      isFrozen
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-cyan-500 text-slate-950'
                    }`}
                  >
                    {isFrozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{isFrozen ? 'Retomar câmera' : 'Congelar foto'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onToggleStep2Ghost}
                  title="Mostrar ou ocultar o desenho 3D enquanto marca na peça física"
                  className={`min-h-[38px] px-2.5 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer border ${
                    step2GhostVisible
                      ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/45'
                      : 'bg-[#192131] hover:bg-[#232E44] text-slate-300 border-[#283348]'
                  }`}
                >
                  {step2GhostVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>{step2GhostVisible ? '3D: 14%' : '3D oculto'}</span>
                </button>

                {realCount > 0 ? (
                  <button
                    type="button"
                    onClick={onUndoPoint}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-xs text-slate-200 flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    <span>Desfazer</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onBackToStep1}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-xs text-slate-200 whitespace-nowrap cursor-pointer"
                  >
                    Voltar
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </>
    );
  }

  // Post-alignment RMS Confidence Badge + Retractable "Ajuste Fino" Mini-Panel
  if (!result) return null;

  const isGood = result.rmsMm <= 2.0;
  const isCritical = result.rmsMm > 4.5;

  const badgeTone = isGood
    ? 'bg-emerald-950/92 border-emerald-500/50 text-emerald-300'
    : isCritical
      ? 'bg-rose-950/92 border-rose-500/55 text-rose-300'
      : 'bg-amber-950/92 border-amber-500/55 text-amber-300';

  const hasFineOffset =
    fineAdjust.dxMm !== 0 ||
    fineAdjust.dyMm !== 0 ||
    fineAdjust.dzMm !== 0 ||
    fineAdjust.dRotDeg !== 0;

  return (
    <div className="fixed top-14 left-1/2 -translate-x-1/2 z-30 w-[min(560px,95vw)] pointer-events-auto flex flex-col items-center gap-2">
      {/* Discreet RMS Confidence Strip */}
      <div
        className={`rounded-xl border px-3 py-1.5 shadow-xl flex flex-wrap items-center justify-center gap-2 ${badgeTone}`}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold font-mono tabular-nums whitespace-nowrap">
          {isGood ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${isCritical ? 'text-rose-400' : 'text-amber-400'}`}
            />
          )}
          <span>
            {isGood
              ? `Encaixe: ${result.rmsMm.toFixed(1)} mm`
              : `Divergência: ${result.rmsMm.toFixed(1)} mm`}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFineOpen((v) => !v)}
            className={`h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer ${
              fineOpen
                ? 'bg-white text-slate-950 font-semibold'
                : 'bg-[#0B0E14]/70 hover:bg-[#0B0E14] text-slate-100 border border-white/15'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Ajuste Fino</span>
          </button>

          <button
            type="button"
            onClick={onRedo3Points}
            className="h-7 px-2.5 rounded-lg bg-[#0B0E14]/70 hover:bg-[#0B0E14] text-slate-100 border border-white/15 text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Refazer</span>
          </button>

          <button
            type="button"
            onClick={onClearAlignmentResult}
            aria-label="Ocultar aviso de encaixe"
            className="w-7 h-7 rounded-lg bg-[#0B0E14]/50 hover:bg-[#0B0E14] text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Retractable Mini-Panel "Ajuste Fino" (0.5 mm X/Y/Z and 0.2° Rot) */}
      {fineOpen && (
        <div className="w-full bg-[#111622]/96 border border-[#283348] rounded-2xl p-2.5 shadow-2xl space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-400">
            <span>
              ΔX {fineAdjust.dxMm >= 0 ? `+${fineAdjust.dxMm.toFixed(1)}` : fineAdjust.dxMm.toFixed(1)} ·
              ΔY {fineAdjust.dyMm >= 0 ? `+${fineAdjust.dyMm.toFixed(1)}` : fineAdjust.dyMm.toFixed(1)} ·
              ΔZ {fineAdjust.dzMm >= 0 ? `+${fineAdjust.dzMm.toFixed(1)}` : fineAdjust.dzMm.toFixed(1)} mm ·
              Δθ {fineAdjust.dRotDeg >= 0 ? `+${fineAdjust.dRotDeg.toFixed(1)}` : fineAdjust.dRotDeg.toFixed(1)}°
            </span>
            {hasFineOffset && (
              <button
                type="button"
                onClick={onResetFineAdjust}
                className="text-cyan-400 hover:text-cyan-300 font-sans font-medium cursor-pointer"
              >
                Zerar
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <div className="flex items-center justify-between bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => onStepFineAdjust({ dxMm: -0.5 })}
                className="h-9 flex-1 rounded-lg hover:bg-[#1E273B] text-xs font-mono font-semibold text-slate-200 cursor-pointer"
              >
                X−
              </button>
              <span className="text-[10px] font-mono text-slate-500 px-1">0.5</span>
              <button
                type="button"
                onClick={() => onStepFineAdjust({ dxMm: 0.5 })}
                className="h-9 flex-1 rounded-lg hover:bg-[#1E273B] text-xs font-mono font-semibold text-slate-200 cursor-pointer"
              >
                X+
              </button>
            </div>

            <div className="flex items-center justify-between bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => onStepFineAdjust({ dyMm: -0.5 })}
                className="h-9 flex-1 rounded-lg hover:bg-[#1E273B] text-xs font-mono font-semibold text-slate-200 cursor-pointer"
              >
                Y−
              </button>
              <span className="text-[10px] font-mono text-slate-500 px-1">0.5</span>
              <button
                type="button"
                onClick={() => onStepFineAdjust({ dyMm: 0.5 })}
                className="h-9 flex-1 rounded-lg hover:bg-[#1E273B] text-xs font-mono font-semibold text-slate-200 cursor-pointer"
              >
                Y+
              </button>
            </div>

            <div className="flex items-center justify-between bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => onStepFineAdjust({ dzMm: -0.5 })}
                className="h-9 flex-1 rounded-lg hover:bg-[#1E273B] text-xs font-mono font-semibold text-slate-200 cursor-pointer"
              >
                Z−
              </button>
              <span className="text-[10px] font-mono text-slate-500 px-1">0.5</span>
              <button
                type="button"
                onClick={() => onStepFineAdjust({ dzMm: 0.5 })}
                className="h-9 flex-1 rounded-lg hover:bg-[#1E273B] text-xs font-mono font-semibold text-slate-200 cursor-pointer"
              >
                Z+
              </button>
            </div>

            <div className="flex items-center justify-between bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
              <button
                type="button"
                onClick={() => onStepFineAdjust({ dRotDeg: -0.2 })}
                className="h-9 flex-1 rounded-lg hover:bg-[#1E273B] text-xs font-mono font-semibold text-cyan-300 cursor-pointer"
              >
                Rot−
              </button>
              <span className="text-[10px] font-mono text-slate-500 px-1">0.2°</span>
              <button
                type="button"
                onClick={() => onStepFineAdjust({ dRotDeg: 0.2 })}
                className="h-9 flex-1 rounded-lg hover:bg-[#1E273B] text-xs font-mono font-semibold text-cyan-300 cursor-pointer"
              >
                Rot+
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
