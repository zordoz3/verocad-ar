import React from 'react';
import { Camera, FolderOpen, Grid3X3, HelpCircle, Image as ImageIcon } from 'lucide-react';
import { BackdropMode, CadPartMetadata } from '../types/cad';

export interface TopBarProps {
  activePart: CadPartMetadata | null;
  backdropMode: BackdropMode;
  onChangeBackdrop: (mode: BackdropMode) => void;
  onOpenLibrary: () => void;
  onOpenGuide: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activePart,
  backdropMode,
  onChangeBackdrop,
  onOpenLibrary,
  onOpenGuide,
}) => {
  const fmtDim = (v: number) => (v > 0 && v < 10 ? v.toFixed(1) : v.toFixed(0));
  const dimText = activePart
    ? `${fmtDim(activePart.dimensionsMm.x)} × ${fmtDim(activePart.dimensionsMm.y)} × ${fmtDim(activePart.dimensionsMm.z)} mm`
    : '';

  return (
    <header className="fixed top-0 left-0 right-0 z-30 h-12 bg-[#0B0E14]/92 border-b border-[#1E2636] px-2.5 sm:px-5 flex items-center justify-between gap-2">
      {/* Zone 1: Brand wordmark + quiet unboxed active part metadata on desktop */}
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-sm sm:text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          VeroCAD AR
        </span>
        {activePart && (
          <button
            type="button"
            onClick={onOpenLibrary}
            title="Trocar ou importar peça 3D"
            className="hidden md:flex items-center gap-2 text-xs text-slate-400 hover:text-slate-200 transition-colors min-w-0 cursor-pointer"
          >
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="truncate max-w-[200px] font-medium text-slate-300">
              {activePart.name}
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
              {dimText}
            </span>
          </button>
        )}
      </div>

      {/* Zone 2: Backdrop source segmented buttons */}
      <div
        role="group"
        aria-label="Fundo de comparação"
        className="flex items-center bg-[#141A26] border border-[#242C3D] rounded-xl p-0.5 shrink-0"
      >
        <button
          type="button"
          onClick={() => onChangeBackdrop('camera')}
          className={`min-h-[34px] px-2 sm:px-3 rounded-[9px] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            backdropMode === 'camera'
              ? 'bg-[#222C40] text-cyan-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Camera className="w-3.5 h-3.5" />
          <span className="hidden xs:inline sm:inline">Câmera</span>
        </button>
        <button
          type="button"
          onClick={() => onChangeBackdrop('photo')}
          className={`min-h-[34px] px-2 sm:px-3 rounded-[9px] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            backdropMode === 'photo'
              ? 'bg-[#222C40] text-cyan-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <ImageIcon className="w-3.5 h-3.5" />
          <span>Foto</span>
        </button>
        <button
          type="button"
          onClick={() => onChangeBackdrop('bench')}
          aria-label="Bancada virtual"
          title="Bancada virtual"
          className={`min-h-[34px] px-2 sm:px-3 rounded-[9px] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            backdropMode === 'bench'
              ? 'bg-[#222C40] text-cyan-300'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Grid3X3 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Bancada</span>
        </button>
      </div>

      {/* Zone 3: Help guide icon + Primary Import CTA */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onOpenGuide}
          aria-label="Como usar o aplicativo"
          title="Como usar (Guia rápido)"
          className="w-9 h-9 rounded-xl bg-[#141A26] hover:bg-[#1E273B] border border-[#242C3D] text-slate-300 hover:text-cyan-300 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
        >
          <HelpCircle className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onOpenLibrary}
          className="min-h-[36px] px-2.5 sm:px-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 active:scale-[0.98] text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span>Importar</span>
        </button>
      </div>
    </header>
  );
};
