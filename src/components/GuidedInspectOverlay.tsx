import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronLeft,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Move,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Scan,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Target,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  DetectedObjectCandidate,
  segmentObjectAtTap,
  selectOrCreateObjectAtTap,
} from '../vision/objectDetector';
import { LiveTrackStatus } from '../vision/hybridLiveTracker';
import { CompareVisualOverride, ViewportDragMode, ViewPreset } from './CadViewport';
import { SectionCutConfig, VisualConfig } from '../types/cad';

export type GuidedInspectStep = 'idle' | 'step1-select' | 'step2-overlay' | 'step3-inspect';

export interface GuidedInspectOverlayProps {
  step: GuidedInspectStep;
  candidates: DetectedObjectCandidate[];
  selectedObject: DetectedObjectCandidate | null;
  onSelectObject: (obj: DetectedObjectCandidate | null) => void;
  onConfirmObject: (obj: DetectedObjectCandidate) => void;
  onConfirmOverlay: () => void;
  getVisualSource?: () => {
    element: HTMLVideoElement | HTMLImageElement | null;
    fitMode: 'cover' | 'contain';
  };
  onBackToStep1: () => void;
  onBackToStep2: () => void;
  onExit: () => void;
  // Camera freeze toggle
  canFreezeCamera: boolean;
  isFrozen: boolean;
  onToggleFreeze: () => void;
  // Step 2 controls
  isInteracting: boolean;
  dragMode: ViewportDragMode;
  onChangeDragMode: (mode: ViewportDragMode) => void;
  onSelectViewPreset: (preset: ViewPreset) => void;
  onRoll90: () => void;
  onAutoEdgeSnap: () => void;
  onStartPnP4Pt?: () => void;
  autoFitInfo?: { label: string; score: number } | null;
  // Step 3 live tracking + inspection comparator controls
  liveTrackStatus?: LiveTrackStatus;
  liveTrackPoints?: number;
  liveTrackImu?: boolean;
  onRelockLiveTrack?: () => void;
  compareMode: CompareVisualOverride;
  onChangeCompareMode: (mode: CompareVisualOverride) => void;
  visual: VisualConfig;
  onChangeOpacity: (opacity: number) => void;
  sectionCut: SectionCutConfig;
  onToggleSectionCut: () => void;
  onNudgePosition: (dxNorm: number, dyNorm: number) => void;
  onNudgeRoll: (deg: number) => void;
  onNudgeScale: (factor: number) => void;
}

type CornerKey = 'tl' | 'tr' | 'bl' | 'br';

const VIEW_PRESETS: { id: ViewPreset; label: string }[] = [
  { id: 'top', label: 'Topo' },
  { id: 'front', label: 'Frente' },
  { id: 'side', label: 'Lado' },
  { id: 'iso', label: 'Iso' },
];

export const GuidedInspectOverlay: React.FC<GuidedInspectOverlayProps> = ({
  step,
  candidates,
  selectedObject,
  onSelectObject,
  onConfirmObject,
  onConfirmOverlay,
  getVisualSource,
  onBackToStep1,
  onBackToStep2,
  onExit,
  canFreezeCamera,
  isFrozen,
  onToggleFreeze,
  isInteracting,
  dragMode,
  onChangeDragMode,
  onSelectViewPreset,
  onRoll90,
  onAutoEdgeSnap,
  onStartPnP4Pt,
  autoFitInfo,
  liveTrackStatus = 'locked',
  liveTrackPoints = 0,
  liveTrackImu = false,
  onRelockLiveTrack,
  compareMode,
  onChangeCompareMode,
  visual,
  onChangeOpacity,
  sectionCut,
  onToggleSectionCut,
  onNudgePosition,
  onNudgeRoll,
  onNudgeScale,
}) => {
  const [fineOpen, setFineOpen] = useState(false);
  const dragCornerRef = useRef<{
    corner: CornerKey;
    startBox: DetectedObjectCandidate;
  } | null>(null);

  if (step === 'idle') return null;

  const handleStage1Tap = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragCornerRef.current) return;
    const w = Math.max(window.innerWidth, 1);
    const h = Math.max(window.innerHeight, 1);
    const nx = e.clientX / w;
    const ny = e.clientY / h;
    const src = getVisualSource ? getVisualSource() : null;
    const picked = src?.element
      ? segmentObjectAtTap(src.element, w, h, src.fitMode, nx, ny, candidates)
      : selectOrCreateObjectAtTap(nx, ny, candidates);
    onSelectObject(picked);
  };

  const handleCornerPointerDown = (
    corner: CornerKey,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!selectedObject) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragCornerRef.current = {
      corner,
      startBox: { ...selectedObject },
    };
  };

  const handleCornerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragCornerRef.current;
    if (!drag) return;
    e.stopPropagation();
    const w = Math.max(window.innerWidth, 1);
    const h = Math.max(window.innerHeight, 1);
    const nx = Math.max(0.03, Math.min(0.97, e.clientX / w));
    const ny = Math.max(0.08, Math.min(0.88, e.clientY / h));

    let minX = drag.startBox.minX;
    let minY = drag.startBox.minY;
    let maxX = drag.startBox.minX + drag.startBox.width;
    let maxY = drag.startBox.minY + drag.startBox.height;

    if (drag.corner === 'tl' || drag.corner === 'bl') minX = Math.min(nx, maxX - 0.1);
    if (drag.corner === 'tr' || drag.corner === 'br') maxX = Math.max(nx, minX + 0.1);
    if (drag.corner === 'tl' || drag.corner === 'tr') minY = Math.min(ny, maxY - 0.08);
    if (drag.corner === 'bl' || drag.corner === 'br') maxY = Math.max(ny, minY + 0.08);

    const width = maxX - minX;
    const height = maxY - minY;
    onSelectObject({
      ...drag.startBox,
      minX,
      minY,
      width,
      height,
      centerX: minX + width * 0.5,
      centerY: minY + height * 0.5,
    });
  };

  const handleCornerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragCornerRef.current) return;
    e.stopPropagation();
    dragCornerRef.current = null;
  };

  // =========================================================================
  // ETAPA 1 DE 3 — IDENTIFICAR E CONFIRMAR A PEÇA REAL NA CÂMERA
  // =========================================================================
  if (step === 'step1-select') {
    return (
      <>
        {/* Full-screen tappable camera detection layer — every tap responds immediately! */}
        <div
          onPointerDown={handleStage1Tap}
          className="fixed inset-0 z-20 cursor-crosshair touch-none"
        >
          {/* Candidate object boxes detected live in camera */}
          {candidates.map((obj) => {
            const isSelected = selectedObject?.id === obj.id;
            if (isSelected) return null;
            return (
              <div
                key={obj.id}
                style={{
                  left: `${obj.minX * 100}%`,
                  top: `${obj.minY * 100}%`,
                  width: `${obj.width * 100}%`,
                  height: `${obj.height * 100}%`,
                }}
                className="pointer-events-none absolute border-2 border-dashed border-cyan-400/75 bg-cyan-500/5 rounded-xl transition-all duration-150"
              >
                <span className="absolute -top-6 left-1 bg-[#0B0E14]/92 border border-cyan-500/50 text-cyan-300 text-[11px] font-semibold px-2 py-0.5 rounded-md whitespace-nowrap shadow">
                  {obj.label} · Toque
                </span>
              </div>
            );
          })}

          {/* Highlighted selected object box with draggable corners */}
          {selectedObject && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                left: `${selectedObject.minX * 100}%`,
                top: `${selectedObject.minY * 100}%`,
                width: `${selectedObject.width * 100}%`,
                height: `${selectedObject.height * 100}%`,
              }}
              className="absolute border-2 border-emerald-400 bg-emerald-500/12 rounded-xl shadow-[0_0_0_9999px_rgba(0,0,0,0.28)]"
            >
              <span className="absolute -top-7 left-0 bg-emerald-500 text-slate-950 text-[11px] font-bold px-2.5 py-0.5 rounded-md whitespace-nowrap shadow-lg">
                Peça escolhida · Arraste os cantos se precisar
              </span>

              {(
                [
                  { key: 'tl', cls: '-top-2.5 -left-2.5' },
                  { key: 'tr', cls: '-top-2.5 -right-2.5' },
                  { key: 'bl', cls: '-bottom-2.5 -left-2.5' },
                  { key: 'br', cls: '-bottom-2.5 -right-2.5' },
                ] as { key: CornerKey; cls: string }[]
              ).map((c) => (
                <div
                  key={c.key}
                  onPointerDown={(e) => handleCornerPointerDown(c.key, e)}
                  onPointerMove={handleCornerPointerMove}
                  onPointerUp={handleCornerPointerUp}
                  onPointerCancel={handleCornerPointerUp}
                  className={`absolute ${c.cls} w-7 h-7 flex items-center justify-center cursor-nwse-resize touch-none`}
                >
                  <div className="w-4 h-4 rounded-full bg-emerald-400 border-2 border-white shadow-md" />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Top concise Step 1 instruction */}
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-30 w-[min(560px,95vw)] pointer-events-none">
          <div className="pointer-events-auto bg-[#111622]/94 border border-[#242C3D] rounded-xl px-3 py-2 shadow-xl flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10px] font-mono font-semibold text-cyan-400">
                Etapa 1 de 3 · Identificar peça física
              </div>
              <div className="text-xs font-medium text-slate-100 truncate">
                {selectedObject
                  ? 'É esta a peça que você quer analisar?'
                  : candidates.length > 0
                    ? `${candidates.length} ${candidates.length === 1 ? 'objeto encontrado' : 'objetos encontrados'} — toque sobre a peça`
                    : 'Aponte para a peça física e toque sobre ela na tela'}
              </div>
            </div>
            <button
              type="button"
              onClick={onExit}
              aria-label="Sair do assistente"
              className="w-8 h-8 rounded-lg bg-[#192131] hover:bg-[#232E44] text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Bottom Step 1 confirmation / action bar */}
        <div className="fixed left-1/2 -translate-x-1/2 bottom-3 z-30 w-[min(560px,95vw)] pb-[env(safe-area-inset-bottom)]">
          {selectedObject ? (
            <div className="bg-[#111622]/96 border border-emerald-500/45 rounded-2xl p-2.5 shadow-2xl space-y-2">
              <div className="text-xs text-slate-200 font-medium px-1">
                Confirmar esta área para jogar o modelo 3D por cima?
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectObject(null)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  Escolher outro
                </button>
                <button
                  type="button"
                  onClick={() => onConfirmObject(selectedObject)}
                  className="min-h-[44px] flex-1 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-slate-950 text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shadow-lg cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>Sim, é esta peça</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-2 shadow-2xl flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 pl-1">
                <Scan className="w-4 h-4 text-cyan-400 shrink-0" />
                <span className="text-xs text-slate-300 truncate">
                  Toque diretamente na peça na tela
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {canFreezeCamera && (
                  <button
                    type="button"
                    onClick={onToggleFreeze}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                      isFrozen
                        ? 'bg-cyan-500 text-slate-950'
                        : 'bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200'
                    }`}
                  >
                    {isFrozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{isFrozen ? 'Retomar' : 'Congelar'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </>
    );
  }

  // =========================================================================
  // ETAPA 2 DE 3 — JOGAR E AJUSTAR O 3D SOBRE A PEÇA CONFIRMADA
  // =========================================================================
  if (step === 'step2-overlay') {
    const fadeClass = isInteracting
      ? 'opacity-15 pointer-events-none'
      : 'opacity-100 pointer-events-auto';

    return (
      <>
        {/* Subtle green target guide where the user confirmed the physical part */}
        {selectedObject && (
          <div
            aria-hidden="true"
            style={{
              left: `${selectedObject.minX * 100}%`,
              top: `${selectedObject.minY * 100}%`,
              width: `${selectedObject.width * 100}%`,
              height: `${selectedObject.height * 100}%`,
            }}
            className="pointer-events-none fixed z-15 border border-dashed border-emerald-400/45 rounded-xl"
          />
        )}

        {/* Top Step 2 header */}
        <div
          className={`fixed top-14 left-1/2 -translate-x-1/2 z-30 w-[min(580px,95vw)] transition-opacity duration-150 ${fadeClass}`}
        >
          <div className="bg-[#111622]/94 border border-[#242C3D] rounded-xl px-2.5 py-2 shadow-xl flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onBackToStep1}
              className="min-h-[32px] px-2 rounded-lg bg-[#192131] hover:bg-[#232E44] text-slate-200 text-xs font-medium flex items-center gap-0.5 shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Etapa 1</span>
            </button>
            <div className="min-w-0 flex-1 text-center">
              <div className="text-[10px] font-mono font-semibold text-cyan-400">
                Etapa 2 de 3 · Auto-encaixe por geometria
                {autoFitInfo ? ` · ${autoFitInfo.label} (${autoFitInfo.score}%)` : ''}
              </div>
              <div className="text-xs font-medium text-slate-100 truncate">
                Ajuste se precisar e toque em &quot;Fixar Ao Vivo&quot;
              </div>
            </div>
            {canFreezeCamera ? (
              <button
                type="button"
                onClick={onToggleFreeze}
                className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer ${
                  isFrozen
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'bg-[#192131] text-slate-300 border border-[#283348]'
                }`}
              >
                {isFrozen ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                <span>{isFrozen ? 'Ao vivo' : 'Congelar'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onExit}
                aria-label="Sair"
                className="w-8 h-8 rounded-lg bg-[#192131] text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Bottom Step 2 ultra-compact alignment bar */}
        <div
          className={`fixed left-1/2 -translate-x-1/2 bottom-2.5 sm:bottom-3.5 z-30 w-[min(640px,96vw)] pb-[env(safe-area-inset-bottom)] transition-opacity duration-150 ${fadeClass}`}
        >
          <div className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-2 shadow-2xl space-y-1.5">
            {/* Row 1: Face selector + 90° + Auto Edge Snap */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5 flex-1 min-w-0">
                {VIEW_PRESETS.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onSelectViewPreset(v.id)}
                    className="min-h-[34px] flex-1 px-1.5 rounded-[8px] text-[11px] font-medium text-slate-300 hover:text-white hover:bg-[#1E273B] whitespace-nowrap cursor-pointer"
                  >
                    {v.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onRoll90}
                title="Girar peça 90°"
                className="min-h-[36px] px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5 text-cyan-400" />
                <span>90°</span>
              </button>

              <button
                type="button"
                onClick={onAutoEdgeSnap}
                title="Ajuste fino automático nas bordas da peça física"
                className="min-h-[36px] px-2.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/45 text-cyan-300 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Auto</span>
              </button>

              {onStartPnP4Pt && (
                <button
                  type="button"
                  onClick={onStartPnP4Pt}
                  title="Cravar perspectiva 3D exata com 4 pontos (SolvePnP)"
                  className="min-h-[36px] px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 text-amber-300 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Target className="w-3.5 h-3.5" />
                  <span>4 Pts 3D</span>
                </button>
              )}
            </div>

            {/* Row 2: 1-finger gesture mode + Confirm primary button */}
            <div className="flex items-center gap-1.5">
              <div
                role="group"
                aria-label="Ação de 1 dedo na tela"
                className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5 flex-1 min-w-0"
              >
                <button
                  type="button"
                  onClick={() => onChangeDragMode('move')}
                  className={`min-h-[38px] flex-1 px-2 rounded-[9px] text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
                    dragMode === 'move'
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Move className="w-3.5 h-3.5 shrink-0" />
                  <span>Mover</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDragMode('rotate')}
                  className={`min-h-[38px] flex-1 px-2 rounded-[9px] text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
                    dragMode === 'rotate'
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <RotateCw className="w-3.5 h-3.5 shrink-0" />
                  <span>Girar</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDragMode('scale')}
                  className={`min-h-[38px] flex-1 px-2 rounded-[9px] text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
                    dragMode === 'scale'
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <ZoomIn className="w-3.5 h-3.5 shrink-0" />
                  <span>Tamanho</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onConfirmOverlay}
                className="min-h-[40px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.98] text-slate-950 text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 shadow-lg cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Fixar Ao Vivo</span>
              </button>
            </div>
          </div>
        </div>
      </>
    );
  }

  // =========================================================================
  // ETAPA 3 DE 3 — INSPECIONAR COM PEÇA TRAVADA AO VIVO NA CÂMERA
  // =========================================================================
  const trackBadgeColor = isFrozen
    ? 'border-cyan-500/45'
    : liveTrackStatus === 'locked'
      ? 'border-emerald-500/50'
      : liveTrackStatus === 'weak'
        ? 'border-amber-500/50'
        : 'border-rose-500/50';

  const trackLabel = isFrozen
    ? 'Quadro congelado · Inspeção parada'
    : liveTrackStatus === 'locked'
      ? `Travado ao vivo · ${liveTrackPoints} pts${liveTrackImu ? ' · Giroscópio' : ''}`
      : liveTrackStatus === 'weak'
        ? `Rastreamento leve · ${liveTrackPoints} pts${liveTrackImu ? ' · Giroscópio' : ''}`
        : 'Rastreamento perdido · Toque em Re-encaixar';

  const trackLabelColor = isFrozen
    ? 'text-cyan-400'
    : liveTrackStatus === 'locked'
      ? 'text-emerald-400'
      : liveTrackStatus === 'weak'
        ? 'text-amber-400'
        : 'text-rose-400';

  return (
    <>
      {/* Top Step 3 live tracking status strip */}
      <div className="fixed top-14 left-1/2 -translate-x-1/2 z-30 w-[min(580px,95vw)] pointer-events-none">
        <div
          className={`pointer-events-auto bg-[#111622]/94 border ${trackBadgeColor} rounded-xl px-2.5 py-2 shadow-xl flex items-center justify-between gap-2`}
        >
          <div className="min-w-0">
            <div className={`text-[10px] font-mono font-semibold flex items-center gap-1.5 ${trackLabelColor}`}>
              <Radio className={`w-3 h-3 shrink-0 ${!isFrozen && liveTrackStatus === 'locked' ? 'animate-pulse' : ''}`} />
              <span className="truncate">{trackLabel}</span>
            </div>
            <div className="text-xs font-medium text-slate-100 truncate">
              Mova o iPhone para conferir furos, chapas e reforços
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onRelockLiveTrack && !isFrozen && (
              <button
                type="button"
                onClick={onRelockLiveTrack}
                title="Re-encaixar nas bordas da peça física"
                className="min-h-[32px] px-2.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                <span>Re-encaixar</span>
              </button>
            )}
            {canFreezeCamera && (
              <button
                type="button"
                onClick={onToggleFreeze}
                className={`min-h-[32px] px-2 rounded-lg text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                  isFrozen
                    ? 'bg-cyan-500 text-slate-950'
                    : 'bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200'
                }`}
              >
                {isFrozen ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                <span className="hidden sm:inline">{isFrozen ? 'Ao vivo' : 'Congelar'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackToStep2}
              className="min-h-[32px] px-2.5 rounded-lg bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-[11px] font-medium whitespace-nowrap cursor-pointer"
            >
              Ajustar
            </button>
            <button
              type="button"
              onClick={onBackToStep1}
              title="Nova peça"
              className="min-h-[32px] px-2 rounded-lg bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-300 text-[11px] font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Step 3 Comparator Bar */}
      <div className="fixed left-1/2 -translate-x-1/2 bottom-2.5 sm:bottom-3.5 z-30 w-[min(640px,96vw)] pb-[env(safe-area-inset-bottom)]">
        <div className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-2 shadow-2xl space-y-2">
          {/* Optional fine nudge strip */}
          {fineOpen && (
            <div className="flex items-center justify-between gap-1.5 bg-[#0B0E14] border border-[#242C3D] rounded-xl p-1">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => onNudgePosition(-0.008, 0)}
                  aria-label="Mover esquerda"
                  className="w-8 h-8 rounded-lg text-slate-200 hover:bg-[#1E273B] flex items-center justify-center cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNudgePosition(0, -0.008)}
                  aria-label="Mover cima"
                  className="w-8 h-8 rounded-lg text-slate-200 hover:bg-[#1E273B] flex items-center justify-center cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNudgePosition(0, 0.008)}
                  aria-label="Mover baixo"
                  className="w-8 h-8 rounded-lg text-slate-200 hover:bg-[#1E273B] flex items-center justify-center cursor-pointer"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNudgePosition(0.008, 0)}
                  aria-label="Mover direita"
                  className="w-8 h-8 rounded-lg text-slate-200 hover:bg-[#1E273B] flex items-center justify-center cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onNudgeRoll(1)}
                  className="h-8 px-2 rounded-lg text-[11px] font-mono text-slate-200 hover:bg-[#1E273B] cursor-pointer"
                >
                  −1°
                </button>
                <button
                  type="button"
                  onClick={() => onNudgeRoll(-1)}
                  className="h-8 px-2 rounded-lg text-[11px] font-mono text-slate-200 hover:bg-[#1E273B] cursor-pointer"
                >
                  +1°
                </button>
                <button
                  type="button"
                  onClick={() => onNudgeScale(0.985)}
                  className="h-8 px-2 rounded-lg text-[11px] font-mono text-slate-200 hover:bg-[#1E273B] cursor-pointer"
                >
                  −2%
                </button>
                <button
                  type="button"
                  onClick={() => onNudgeScale(1.015)}
                  className="h-8 px-2 rounded-lg text-[11px] font-mono text-slate-200 hover:bg-[#1E273B] cursor-pointer"
                >
                  +2%
                </button>
              </div>
            </div>
          )}

          {/* Row 1: 1-tap visual comparator buttons */}
          <div className="grid grid-cols-3 gap-1 bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
            <button
              type="button"
              onClick={() => onChangeCompareMode('normal')}
              className={`min-h-[38px] rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                compareMode === 'normal'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Transparente</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeCompareMode('outline')}
              className={`min-h-[38px] rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                compareMode === 'outline'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Só Contorno</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeCompareMode('hidden')}
              className={`min-h-[38px] rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                compareMode === 'hidden'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span>Ocultar 3D</span>
            </button>
          </div>

          {/* Row 2: Live opacity slider + Fine + Section Cut + Done */}
          <div className="flex items-center gap-2 px-0.5">
            <input
              type="range"
              aria-label="Transparência do modelo 3D"
              min={0.1}
              max={0.95}
              step={0.01}
              value={visual.opacity}
              onChange={(e) => {
                if (compareMode !== 'normal') onChangeCompareMode('normal');
                onChangeOpacity(parseFloat(e.target.value));
              }}
              className="cad-slider flex-1 min-w-0"
            />
            <span className="font-mono tabular-nums text-xs text-cyan-300 w-9 text-right shrink-0">
              {Math.round(visual.opacity * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setFineOpen((v) => !v)}
              className={`h-8 px-2.5 rounded-xl text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                fineOpen
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/45'
                  : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Fino</span>
            </button>
            <button
              type="button"
              onClick={onToggleSectionCut}
              className={`h-8 px-2.5 rounded-xl text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                sectionCut.enabled
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                  : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Corte</span>
            </button>
            <button
              type="button"
              onClick={onExit}
              className="h-8 px-3 rounded-xl bg-slate-100 hover:bg-white text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sair
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
