import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Check,
  Crosshair,
  Eye,
  EyeOff,
  FileText,
  FlipHorizontal2,
  Lock,
  MoreHorizontal,
  Move,
  Pause,
  Play,
  QrCode,
  RotateCcw,
  RotateCw,
  Ruler,
  Scan,
  Scissors,
  SlidersHorizontal,
  SwitchCamera,
  Target,
  Unlock,
  ZoomIn,
} from 'lucide-react';
import {
  Align3PtStep,
  BackdropMode,
  CAD_COLORS,
  CadPartMetadata,
  RenderMode,
  SectionAxis,
  SectionCutConfig,
  VisualConfig,
} from '../types/cad';
import { ViewportDragMode, ViewPreset } from './CadViewport';

export type DockTab = 'none' | 'adjust' | 'visual' | 'more';

export interface BottomControlDockProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  isInteracting: boolean;
  activePart: CadPartMetadata | null;
  isExampleActive: boolean;
  onToggleExample: () => void;
  visual: VisualConfig;
  onChangeVisual: (patch: Partial<VisualConfig>) => void;
  sectionCut: SectionCutConfig;
  onChangeSectionCut: (patch: Partial<SectionCutConfig>) => void;
  dragMode: ViewportDragMode;
  onChangeDragMode: (mode: ViewportDragMode) => void;
  onAutoAlign: () => void;
  onNudgePosition: (dxNorm: number, dyNorm: number) => void;
  onNudgeRoll: (dzDeg: number) => void;
  alignStep: Align3PtStep;
  onStartGuidedInspect: () => void;
  onStartAlign3Pt: () => void;
  onStartSilhouette: () => void;
  onStartA4Tracking: () => void;
  arucoEnabled: boolean;
  arucoDetected: boolean;
  onOpenArucoModal: () => void;
  locked: boolean;
  onToggleLock: () => void;
  scale: number;
  onScaleSliderChange: (scale: number) => void;
  backdropMode: BackdropMode;
  isFrozen: boolean;
  onToggleFreeze: () => void;
  onSwitchCameraFacing: () => void;
  onPickPhoto: () => void;
  onResetAlignment: () => void;
  onSelectViewPreset: (preset: ViewPreset) => void;
  twoPointActive: boolean;
  onToggleTwoPoint: () => void;
}

const RENDER_MODES: { id: RenderMode; label: string }[] = [
  { id: 'translucent', label: 'Transparente' },
  { id: 'xray', label: 'Raio-X' },
  { id: 'wireframe', label: 'Wireframe' },
];

const VIEW_PRESETS: { id: ViewPreset; label: string }[] = [
  { id: 'front', label: 'Frente' },
  { id: 'top', label: 'Topo' },
  { id: 'side', label: 'Lado' },
  { id: 'iso', label: 'Iso' },
];

export const BottomControlDock: React.FC<BottomControlDockProps> = ({
  collapsed,
  onToggleCollapse,
  isInteracting,
  activePart,
  isExampleActive,
  onToggleExample,
  visual,
  onChangeVisual,
  sectionCut,
  onChangeSectionCut,
  dragMode,
  onChangeDragMode,
  onAutoAlign,
  onNudgePosition,
  onNudgeRoll,
  alignStep,
  onStartGuidedInspect,
  onStartAlign3Pt,
  onStartSilhouette,
  onStartA4Tracking,
  arucoEnabled,
  arucoDetected,
  onOpenArucoModal,
  locked,
  onToggleLock,
  scale,
  onScaleSliderChange,
  backdropMode,
  isFrozen,
  onToggleFreeze,
  onSwitchCameraFacing,
  onPickPhoto,
  onResetAlignment,
  onSelectViewPreset,
  twoPointActive,
  onToggleTwoPoint,
}) => {
  const [activeTab, setActiveTab] = useState<DockTab>('none');
  const hasPart = Boolean(activePart);

  const activeAxisMm = activePart
    ? sectionCut.axis === 'x'
      ? activePart.dimensionsMm.x
      : sectionCut.axis === 'y'
        ? activePart.dimensionsMm.y
        : activePart.dimensionsMm.z
    : 100;

  const sectionOffsetMm = (sectionCut.position * (activeAxisMm / 2)).toFixed(1);

  // Full-screen minimal restore button when manually collapsed
  if (collapsed) {
    return (
      <div className="fixed right-3 bottom-3 z-30 pb-[env(safe-area-inset-bottom)]">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="min-h-[42px] px-3.5 rounded-xl bg-[#111622]/92 border border-[#283348] text-slate-200 hover:text-white text-xs font-medium flex items-center gap-1.5 shadow-xl cursor-pointer"
        >
          <Eye className="w-4 h-4 text-cyan-400" />
          <span>Controles</span>
        </button>
      </div>
    );
  }

  // While the user is actively dragging/pinching the 3D piece, fade the dock out of the way
  // so the physical part underneath is 100% visible with zero manual hiding!
  const interactionFadeClass = isInteracting
    ? 'opacity-12 pointer-events-none'
    : 'opacity-100 pointer-events-auto';

  return (
    <div
      className={`fixed left-1/2 -translate-x-1/2 bottom-2.5 sm:bottom-3.5 z-30 w-[min(640px,96vw)] pb-[env(safe-area-inset-bottom)] transition-opacity duration-150 ${interactionFadeClass}`}
    >
      {/* Clear Lock Reminder Strip (only when locked & no panel open, so user never wonders why drag is blocked) */}
      {locked && hasPart && activeTab === 'none' && (
        <div className="flex justify-center mb-1.5">
          <button
            type="button"
            onClick={onToggleLock}
            className="min-h-[32px] px-3 rounded-lg bg-amber-500/95 hover:bg-amber-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 shadow-lg cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Peça travada · Toque para destravar</span>
          </button>
        </div>
      )}

      {/* =====================================================================
          MODE 1: ULTRA-SLIM MANUAL ADJUSTMENT STRIP (replaces main bar — ~92px)
         ===================================================================== */}
      {activeTab === 'adjust' && hasPart && (
        <div className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-2 shadow-2xl space-y-1.5">
          {/* Row A: 1-finger gesture selector + Lock + Done */}
          <div className="flex items-center justify-between gap-1.5">
            <div
              role="group"
              aria-label="Modo do dedo na tela"
              className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5 flex-1 min-w-0"
            >
              <button
                type="button"
                disabled={locked}
                onClick={() => onChangeDragMode('move')}
                className={`min-h-[36px] flex-1 px-2 rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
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
                disabled={locked}
                onClick={() => onChangeDragMode('rotate')}
                className={`min-h-[36px] flex-1 px-2 rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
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
                disabled={locked || arucoEnabled}
                onClick={() => onChangeDragMode('scale')}
                className={`min-h-[36px] flex-1 px-2 rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                  dragMode === 'scale'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <ZoomIn className="w-3.5 h-3.5 shrink-0" />
                <span>Escala</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onToggleLock}
              aria-label={locked ? 'Destravar peça' : 'Travar peça'}
              title={locked ? 'Destravar' : 'Travar posição'}
              className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                locked
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
              }`}
            >
              {locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{locked ? 'Travado' : 'Travar'}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('none')}
              className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-white text-slate-950 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>OK</span>
            </button>
          </div>

          {/* Row B: Contextual fine control for Mover / Girar / Escala */}
          {dragMode === 'move' && (
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1 bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onNudgePosition(-0.015, 0)}
                  aria-label="Mover para esquerda"
                  className="w-9 h-8 rounded-lg text-slate-200 hover:bg-[#1E273B] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onNudgePosition(0, -0.015)}
                  aria-label="Mover para cima"
                  className="w-9 h-8 rounded-lg text-slate-200 hover:bg-[#1E273B] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onNudgePosition(0, 0.015)}
                  aria-label="Mover para baixo"
                  className="w-9 h-8 rounded-lg text-slate-200 hover:bg-[#1E273B] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onNudgePosition(0.015, 0)}
                  aria-label="Mover para direita"
                  className="w-9 h-8 rounded-lg text-slate-200 hover:bg-[#1E273B] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={locked}
                  onClick={onAutoAlign}
                  className="h-9 px-2.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 disabled:opacity-40 text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  title="Tentar encaixar automaticamente no contorno da peça na câmera"
                >
                  <Scan className="w-3.5 h-3.5" />
                  <span>Auto</span>
                </button>
                <button
                  type="button"
                  onClick={onResetAlignment}
                  aria-label="Centralizar peça"
                  title="Centralizar peça"
                  className="h-9 px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-300 text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Reset</span>
                </button>
              </div>
            </div>
          )}

          {dragMode === 'rotate' && (
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
                {VIEW_PRESETS.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    disabled={locked}
                    onClick={() => onSelectViewPreset(v.id)}
                    className="h-8 px-2.5 rounded-lg text-[11px] font-medium text-slate-300 hover:text-white hover:bg-[#1E273B] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                  >
                    {v.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onNudgeRoll(2)}
                  className="h-8 px-2 rounded-lg text-[11px] font-mono text-slate-200 hover:bg-[#1E273B] disabled:opacity-40 cursor-pointer"
                >
                  −2°
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => onNudgeRoll(-2)}
                  className="h-8 px-2 rounded-lg text-[11px] font-mono text-slate-200 hover:bg-[#1E273B] disabled:opacity-40 cursor-pointer"
                >
                  +2°
                </button>
              </div>
            </div>
          )}

          {dragMode === 'scale' && (
            <div className="flex items-center gap-2 px-1">
              <input
                type="range"
                aria-label="Escala da peça 3D"
                min={0.2}
                max={3.5}
                step={0.01}
                disabled={locked || arucoEnabled}
                value={Math.min(3.5, Math.max(0.2, scale))}
                onChange={(e) => onScaleSliderChange(parseFloat(e.target.value))}
                className="cad-slider flex-1 disabled:opacity-40"
              />
              <span className="font-mono tabular-nums text-xs text-cyan-300 w-10 text-right shrink-0">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                disabled={locked}
                onClick={() => {
                  setActiveTab('none');
                  onToggleTwoPoint();
                }}
                className="h-8 px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 disabled:opacity-40 text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Ruler className="w-3.5 h-3.5 text-cyan-400" />
                <span>Medir 1:1</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          MODE 2: COMPACT VISUAL STRIP (Opacity, Mode, Color, Section Cut)
         ===================================================================== */}
      {activeTab === 'visual' && (
        <div className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-2.5 shadow-2xl space-y-2">
          {/* Optional Section Cut row */}
          {sectionCut.enabled && hasPart && (
            <div className="bg-[#0B0E14] border border-amber-500/35 rounded-xl px-2.5 py-2 flex items-center gap-2">
              <div className="flex items-center bg-[#141A26] rounded-lg p-0.5 shrink-0">
                {(['x', 'y', 'z'] as SectionAxis[]).map((axis) => (
                  <button
                    key={axis}
                    type="button"
                    onClick={() => onChangeSectionCut({ axis })}
                    className={`w-7 h-7 rounded-md text-xs font-mono font-semibold uppercase cursor-pointer ${
                      sectionCut.axis === axis
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {axis}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onChangeSectionCut({ invert: !sectionCut.invert })}
                aria-label="Inverter lado do corte"
                title="Inverter lado do corte"
                className="w-8 h-7 rounded-lg bg-[#141A26] hover:bg-[#1E2638] text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                aria-label="Posição do corte em seção"
                min={-1}
                max={1}
                step={0.01}
                value={sectionCut.position}
                onChange={(e) => onChangeSectionCut({ position: parseFloat(e.target.value) })}
                className="cad-slider cad-slider-amber flex-1 min-w-0"
              />
              <span className="font-mono tabular-nums text-[11px] text-amber-300 w-14 text-right shrink-0">
                {Number(sectionOffsetMm) >= 0 ? `+${sectionOffsetMm}` : sectionOffsetMm}mm
              </span>
            </div>
          )}

          {/* Opacity Slider + Done */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-300 whitespace-nowrap shrink-0">
              Transp.
            </span>
            <input
              type="range"
              aria-label="Transparência do modelo 3D"
              min={0.08}
              max={1}
              step={0.01}
              value={visual.opacity}
              onChange={(e) => onChangeVisual({ opacity: parseFloat(e.target.value) })}
              className="cad-slider flex-1 min-w-0"
            />
            <span className="font-mono tabular-nums text-xs font-medium text-cyan-300 w-9 text-right shrink-0">
              {Math.round(visual.opacity * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('none')}
              className="min-h-[34px] px-3 rounded-xl bg-slate-100 hover:bg-white text-slate-950 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>OK</span>
            </button>
          </div>

          {/* Render Mode + Colors + Section Cut toggle */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div
              role="group"
              aria-label="Modo de visualização 3D"
              className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5"
            >
              {RENDER_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeVisual({ mode: m.id })}
                  className={`h-8 px-2.5 rounded-[9px] text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    visual.mode === m.id
                      ? 'bg-[#222C40] text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5" role="group" aria-label="Cor da peça">
                {CAD_COLORS.map((c) => {
                  const selected = visual.color.toUpperCase() === c.hex.toUpperCase();
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-label={c.label}
                      title={c.label}
                      onClick={() => onChangeVisual({ color: c.hex })}
                      className={`w-6 h-6 rounded-full transition-transform cursor-pointer ${
                        selected
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-[#111622] scale-105'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  );
                })}
              </div>

              <button
                type="button"
                disabled={!hasPart}
                onClick={() => onChangeSectionCut({ enabled: !sectionCut.enabled })}
                className={`h-8 px-2.5 rounded-xl text-xs font-medium flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                  sectionCut.enabled
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                    : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Corte</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODE 3: QUICK UTILITIES STRIP ("Mais")
         ===================================================================== */}
      {activeTab === 'more' && (
        <div className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-2 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!hasPart}
                onClick={() => {
                  setActiveTab('none');
                  onStartA4Tracking();
                }}
                className="min-h-[38px] px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Folha A4</span>
              </button>

              <button
                type="button"
                disabled={!hasPart}
                onClick={() => {
                  setActiveTab('none');
                  onStartSilhouette();
                }}
                className="min-h-[38px] px-3 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Scan className="w-3.5 h-3.5 text-cyan-400" />
                <span>Silhueta</span>
              </button>

              <button
                type="button"
                disabled={!hasPart}
                onClick={() => {
                  setActiveTab('none');
                  onStartAlign3Pt();
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                  alignStep !== 'idle'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
                }`}
              >
                <Target className="w-3.5 h-3.5 text-cyan-400" />
                <span>4 Pontos 3D</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('none');
                  onOpenArucoModal();
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  arucoEnabled
                    ? arucoDetected
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                    : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>ArUco</span>
              </button>

              <button
                type="button"
                disabled={!hasPart}
                onClick={() => {
                  onToggleLock();
                  setActiveTab('none');
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                  locked
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
                }`}
              >
                {locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                <span>{locked ? 'Destravar' : 'Travar'}</span>
              </button>

              {backdropMode === 'camera' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onToggleFreeze();
                      setActiveTab('none');
                    }}
                    className={`min-h-[38px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      isFrozen
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
                    }`}
                  >
                    {isFrozen ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{isFrozen ? 'Retomar' : 'Congelar'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onSwitchCameraFacing();
                      setActiveTab('none');
                    }}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <SwitchCamera className="w-3.5 h-3.5" />
                    <span>Virar</span>
                  </button>
                </>
              )}

              {backdropMode === 'photo' && (
                <button
                  type="button"
                  onClick={() => {
                    onPickPhoto();
                    setActiveTab('none');
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348] text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  Trocar Foto
                </button>
              )}

              <button
                type="button"
                disabled={!hasPart}
                onClick={() => {
                  setActiveTab('none');
                  onToggleTwoPoint();
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                  twoPointActive
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50'
                    : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
                }`}
              >
                <Ruler className="w-3.5 h-3.5" />
                <span>Escala 1:1</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleExample();
                  setActiveTab('none');
                }}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  isExampleActive
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50'
                    : 'bg-[#192131] hover:bg-[#232E44] text-slate-200 border border-[#283348]'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                <span>Exemplo</span>
              </button>

              <button
                type="button"
                disabled={!hasPart}
                onClick={() => {
                  onResetAlignment();
                  setActiveTab('none');
                }}
                className="min-h-[38px] px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] disabled:opacity-40 text-slate-300 border border-[#283348] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Resetar</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('none');
                  onToggleCollapse();
                }}
                className="min-h-[38px] px-2.5 rounded-xl bg-[#192131] hover:bg-[#232E44] text-slate-300 border border-[#283348] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>Ocultar</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('none')}
              className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-white text-slate-950 text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>OK</span>
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          DEFAULT MODE: SINGLE-ROW 56px COMPACT THUMB NAVIGATION BAR
         ===================================================================== */}
      {activeTab === 'none' && (
        <nav
          aria-label="Ferramentas principais"
          className="bg-[#111622]/94 border border-[#242C3D] rounded-2xl p-1 shadow-2xl grid grid-cols-4 gap-1"
        >
          <button
            type="button"
            disabled={!hasPart}
            onClick={onStartGuidedInspect}
            className="min-h-[48px] rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex flex-col items-center justify-center gap-0.5 disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Scan className="w-4 h-4" />
            <span className="text-[11px] font-bold leading-none whitespace-nowrap">
              Inspecionar
            </span>
          </button>

          <button
            type="button"
            disabled={!hasPart}
            onClick={() => {
              onChangeDragMode('move');
              setActiveTab('adjust');
            }}
            className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-slate-200 hover:bg-[#192131] disabled:opacity-35 transition-colors cursor-pointer"
          >
            <Crosshair className="w-4 h-4 text-slate-300" />
            <span className="text-[11px] font-medium leading-none whitespace-nowrap">
              Ajustar
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('visual')}
            className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-slate-200 hover:bg-[#192131] transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4 text-slate-300" />
            <span className="text-[11px] font-medium leading-none whitespace-nowrap">
              Visual
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('more')}
            className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-slate-200 hover:bg-[#192131] transition-colors cursor-pointer"
          >
            <MoreHorizontal className="w-4 h-4 text-slate-300" />
            <span className="text-[11px] font-medium leading-none whitespace-nowrap">
              Mais
            </span>
          </button>
        </nav>
      )}
    </div>
  );
};
