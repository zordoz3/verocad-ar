import React, { useRef, useState } from 'react';
import { Box, Check, Trash2, Upload, X } from 'lucide-react';
import { CadPartMetadata, CadUnit } from '../types/cad';

export interface PartLibraryDrawerProps {
  open: boolean;
  onClose: () => void;
  activePartId: string;
  builtinParts: CadPartMetadata[];
  savedParts: CadPartMetadata[];
  importUnit: CadUnit;
  onChangeImportUnit: (unit: CadUnit) => void;
  onSelectPart: (part: CadPartMetadata) => void;
  onImportFile: (file: File, unit: CadUnit) => Promise<void>;
  onDeletePart: (id: string) => Promise<void>;
  onChangeActivePartUnit: (unit: CadUnit) => Promise<void>;
  activePart: CadPartMetadata | null;
  importing: boolean;
  errorMessage: string | null;
}

const UNITS: { id: CadUnit; label: string }[] = [
  { id: 'mm', label: 'mm' },
  { id: 'cm', label: 'cm' },
  { id: 'm', label: 'm' },
  { id: 'in', label: 'pol (in)' },
];

export const PartLibraryDrawer: React.FC<PartLibraryDrawerProps> = ({
  open,
  onClose,
  activePartId,
  builtinParts,
  savedParts,
  importUnit,
  onChangeImportUnit,
  onSelectPart,
  onImportFile,
  onDeletePart,
  onChangeActivePartUnit,
  activePart,
  importing,
  errorMessage,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  if (!open) return null;

  const handleFileList = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await onImportFile(files[0], importUnit);
  };

  const fmtDim = (v: number) => (v > 0 && v < 10 ? v.toFixed(1) : v.toFixed(0));
  const formatDims = (p: CadPartMetadata) =>
    `${fmtDim(p.dimensionsMm.x)} × ${fmtDim(p.dimensionsMm.y)} × ${fmtDim(p.dimensionsMm.z)} mm`;

  return (
    <div
      className="fixed inset-0 z-40 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl max-h-[86vh] bg-[#111622] border border-[#242C3D] rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E2636] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Peças 3D (SolidWorks)</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Importe arquivos .STL, .OBJ ou .GLB/.GLTF salvos localmente no aparelho.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar biblioteca"
            className="w-10 h-10 rounded-xl bg-[#192131] hover:bg-[#232E44] text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-6">
          {/* Upload Dropzone + SolidWorks Export Unit Selector */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-medium text-slate-300">
                Unidade de exportação do SolidWorks
              </span>
              <div className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-lg p-0.5">
                {UNITS.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => onChangeImportUnit(u.id)}
                    className={`px-2.5 h-7 rounded-md text-xs font-mono font-medium transition-colors cursor-pointer ${
                      importUnit === u.id
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {u.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                void handleFileList(e.dataTransfer.files);
              }}
              className={`rounded-2xl border-2 border-dashed p-5 text-center transition-colors ${
                dragOver
                  ? 'border-cyan-400 bg-cyan-500/10'
                  : 'border-[#2B354B] bg-[#0B0E14] hover:border-cyan-500/60'
              }`}
            >
              <Upload className="w-6 h-6 text-cyan-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-200">
                {importing ? 'Carregando malha 3D...' : 'Selecionar arquivo 3D do SolidWorks'}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Formatos suportados: STL, OBJ, GLB e GLTF
              </p>
              <label
                className={`mt-3.5 inline-flex items-center justify-center min-h-[44px] px-5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold transition-colors cursor-pointer ${
                  importing ? 'opacity-50 pointer-events-none' : ''
                }`}
              >
                <span>{importing ? 'Processando...' : 'Escolher Arquivo'}</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  disabled={importing}
                  className="sr-only"
                  onChange={(e) => {
                    void handleFileList(e.target.files);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {errorMessage && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-300">
                {errorMessage}
              </div>
            )}
          </div>

          {/* Active Imported Part Unit Quick Correction */}
          {activePart && activePart.format !== 'procedural' && (
            <div className="bg-[#0B0E14] border border-[#242C3D] rounded-xl p-3.5 flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-200 truncate">
                  Unidade da peça ativa ({activePart.name})
                </p>
                <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                  Dimensão atual: {formatDims(activePart)}
                </p>
              </div>
              <div className="flex items-center bg-[#141A26] rounded-lg p-0.5 shrink-0">
                {UNITS.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => void onChangeActivePartUnit(u.id)}
                    className={`px-2 h-7 rounded-md text-xs font-mono transition-colors cursor-pointer ${
                      activePart.unit === u.id
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {u.id}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Locally Saved Imported Parts */}
          {savedParts.length > 0 && (
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-400">
                Peças Importadas (Salvas no Aparelho)
              </h3>
              <div className="space-y-2">
                {savedParts.map((part) => {
                  const isActive = part.id === activePartId;
                  return (
                    <div
                      key={part.id}
                      className={`rounded-xl border px-3.5 py-3 flex items-center justify-between gap-3 transition-colors ${
                        isActive
                          ? 'bg-cyan-500/10 border-cyan-500/50'
                          : 'bg-[#0B0E14] border-[#242C3D] hover:border-[#34415C]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectPart(part);
                          onClose();
                        }}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                            isActive ? 'bg-cyan-500 text-slate-950' : 'bg-[#192131] text-slate-300'
                          }`}
                        >
                          {isActive ? <Check className="w-4 h-4" /> : <Box className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-100 truncate">
                            {part.name}
                          </div>
                          <div className="text-xs text-slate-400 flex items-center gap-1.5 font-mono tabular-nums">
                            <span className="uppercase">{part.format}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatDims(part)}</span>
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => void onDeletePart(part.id)}
                        aria-label={`Excluir ${part.name}`}
                        className="w-9 h-9 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Built-in Sample Parts */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-400">
              Peças de Exemplo (Escala Métrica Real)
            </h3>
            <div className="space-y-2">
              {builtinParts.map((part) => {
                const isActive = part.id === activePartId;
                return (
                  <button
                    key={part.id}
                    type="button"
                    onClick={() => {
                      onSelectPart(part);
                      onClose();
                    }}
                    className={`w-full rounded-xl border px-3.5 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-cyan-500/10 border-cyan-500/50'
                        : 'bg-[#0B0E14] border-[#242C3D] hover:border-[#34415C]'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        isActive ? 'bg-cyan-500 text-slate-950' : 'bg-[#192131] text-slate-300'
                      }`}
                    >
                      {isActive ? <Check className="w-4 h-4" /> : <Box className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-100 truncate">{part.name}</div>
                      <div className="text-xs text-slate-400 mt-0.5 truncate">{part.subtitle}</div>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0 hidden sm:block">
                      {formatDims(part)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
