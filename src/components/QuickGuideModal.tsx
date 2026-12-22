import React from 'react';
import {
  Crosshair,
  FileText,
  FolderOpen,
  HelpCircle,
  Layers,
  QrCode,
  Scan,
  Target,
  X,
} from 'lucide-react';

export interface QuickGuideModalProps {
  open: boolean;
  hasPart: boolean;
  onClose: () => void;
  onOpenLibrary: () => void;
  onOpenAruco: () => void;
  onStartGuidedInspect: () => void;
  onStartA4Tracking: () => void;
  onStartSilhouette: () => void;
  onStartAlign3Pt: () => void;
}

export const QuickGuideModal: React.FC<QuickGuideModalProps> = ({
  open,
  hasPart,
  onClose,
  onOpenLibrary,
  onOpenAruco,
  onStartGuidedInspect,
  onStartA4Tracking,
  onStartSilhouette,
  onStartAlign3Pt,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[88vh] bg-[#111622] border border-[#242C3D] rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col"
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-700" />
        </div>

        <div className="px-5 py-3.5 border-b border-[#1E2636] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <HelpCircle className="w-5 h-5 text-cyan-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Como usar o VeroCAD AR
              </h2>
              <p className="text-xs text-slate-400">
                Guia rápido para sobrepor e inspecionar sua peça
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar guia"
            className="w-10 h-10 rounded-xl bg-[#192131] hover:bg-[#232E44] text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Step 1 */}
          <div className="bg-[#0B0E14] border border-[#242C3D] rounded-xl p-3.5 flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 text-cyan-300 font-mono text-xs font-bold flex items-center justify-center shrink-0">
              1
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                <FolderOpen className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>Carregue a peça 3D do SolidWorks</span>
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Toque em <strong className="text-slate-200">Importar</strong> no topo e escolha seu arquivo <span className="font-mono text-slate-300">.STL</span>, <span className="font-mono text-slate-300">.OBJ</span> ou <span className="font-mono text-slate-300">.GLB</span>.
              </p>
            </div>
          </div>

          {/* Step 2 */}
          <div className="bg-[#0B0E14] border border-[#242C3D] rounded-xl p-3.5 space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-cyan-500/15 text-cyan-300 font-mono text-xs font-bold flex items-center justify-center shrink-0">
                2
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-100">
                  Sobreponha o 3D na peça física
                </div>
              </div>
            </div>

            <div className="space-y-2.5 pl-11">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                  <Scan className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <span>Recomendado — Assistente Inspecionar (3 etapas)</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Toque em <strong className="text-slate-200">Inspecionar</strong>: (1) o app detecta objetos na câmera e você <strong className="text-slate-200">toca na peça para confirmar</strong>; (2) o 3D é jogado direto em cima para você escolher a face e ajustar; (3) alterne <strong className="text-slate-200">Transparente / Contorno / Oculto</strong> para checar furos.
                </p>
              </div>

              <div className="h-px bg-[#1E2636]" />

              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Avançado (em Mais) — Folha A4 / 3 Pontos / ArUco</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Para rastreamento 1:1 ao vivo enquanto movimenta o celular, acesse <strong className="text-slate-200">Mais → Folha A4</strong> (usando uma folha branca inteira sobre mesa escura) ou <strong className="text-slate-200">Mais → ArUco</strong>.
                </p>
              </div>

              <div className="h-px bg-[#1E2636]" />

              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <Crosshair className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <span>Ajustar com o dedo</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Toque em <strong className="text-slate-200">Ajustar</strong> para mover, girar ou mudar a escala com 1 dedo (os botões ficam quase invisíveis enquanto você arrasta).
                </p>
              </div>

              <div className="h-px bg-[#1E2636]" />

              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <Target className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                  <span>Alinhar 3 Pontos (furos/cantos)</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Marque 3 cantos/furos no desenho 3D isolado e depois marque os mesmos 3 pontos na peça física (com o 3D oculto e miniatura guia no canto).
                </p>
              </div>

              <div className="h-px bg-[#1E2636]" />

              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <QrCode className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                  <span>Opcional — Marcador ArUco (em Mais)</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  Quer caminhar com a câmera mantendo escala 1:1? Em <strong className="text-slate-200">Mais → ArUco</strong> você imprime o quadrado em A4 e coloca ao lado da peça na mesa.
                </p>
              </div>
            </div>
          </div>

          {/* Step 3 */}
          <div className="bg-[#0B0E14] border border-[#242C3D] rounded-xl p-3.5 flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/15 text-cyan-300 font-mono text-xs font-bold flex items-center justify-center shrink-0">
              3
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                <Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>Compare furos e desvios</span>
              </div>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Após encaixar, use o botão <strong className="text-slate-200">Sólido / Contorno / Oculto</strong> no topo ou a aba <strong className="text-slate-200">Visual</strong> para regular transparência, Raio-X e Corte em seção.
              </p>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#1E2636] bg-[#0E131D] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            {!hasPart ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenLibrary();
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                Importar 3D
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartGuidedInspect();
                  }}
                  className="min-h-[40px] px-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  Iniciar Inspeção
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartA4Tracking();
                  }}
                  className="min-h-[40px] px-3 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-emerald-300 text-xs font-medium cursor-pointer"
                >
                  Folha A4
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartSilhouette();
                  }}
                  className="min-h-[40px] px-3 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-xs font-medium cursor-pointer"
                >
                  Silhueta
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartAlign3Pt();
                  }}
                  className="min-h-[40px] px-3 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-xs font-medium cursor-pointer"
                >
                  3 Pontos
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAruco();
              }}
              className="min-h-[40px] px-3 rounded-xl bg-[#192131] hover:bg-[#232E44] border border-[#283348] text-slate-200 text-xs font-medium cursor-pointer"
            >
              ArUco
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl bg-slate-100 hover:bg-white text-slate-950 text-xs font-semibold cursor-pointer"
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
};
