import React, { useState } from 'react';
import { Check, Download, Printer, QrCode, X } from 'lucide-react';
import { ARUCO_4X4_PATTERNS } from '../vision/aruco6dof';

export interface ArucoMarkerModalProps {
  open: boolean;
  onClose: () => void;
  enabled: boolean;
  detected: boolean;
  markerSizeMm: number;
  onToggleEnabled: () => void;
  onChangeSizeMm: (sizeMm: number) => void;
}

const MARKER_SIZES = [50, 80, 100, 120];

function buildPrintableArucoPng(sizeMm: number): string {
  const pattern = ARUCO_4X4_PATTERNS[0];
  const dpi = 300;
  const pxPerMm = dpi / 25.4;
  const markerPx = Math.round(sizeMm * pxPerMm);
  const quietPx = Math.round(16 * pxPerMm);
  const footerPx = Math.round(22 * pxPerMm);

  const canvas = document.createElement('canvas');
  canvas.width = markerPx + quietPx * 2;
  canvas.height = markerPx + quietPx * 2 + footerPx;

  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle dashed cut border
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 10]);
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
  ctx.setLineDash([]);

  // Crisp 6x6 ArUco grid (outer 1-cell black border + 4x4 inner bits)
  const cell = markerPx / 6;
  ctx.fillStyle = '#000000';
  ctx.fillRect(quietPx, quietPx, markerPx, markerPx);

  ctx.fillStyle = '#FFFFFF';
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (pattern[r][c] === 1) {
        ctx.fillRect(
          quietPx + (c + 1) * cell,
          quietPx + (r + 1) * cell,
          Math.ceil(cell),
          Math.ceil(cell)
        );
      }
    }
  }

  // Ruler label below marker
  ctx.fillStyle = '#0F172A';
  ctx.textAlign = 'center';
  ctx.font = `bold ${Math.round(4.6 * pxPerMm)}px sans-serif`;
  ctx.fillText(
    `VeroCAD AR — Marcador ArUco 4x4 (ID #0)`,
    canvas.width / 2,
    quietPx + markerPx + Math.round(10 * pxPerMm)
  );
  ctx.fillStyle = '#334155';
  ctx.font = `${Math.round(3.8 * pxPerMm)}px monospace`;
  ctx.fillText(
    `Lado do quadrado preto: ${sizeMm} mm (imprimir em escala 100%)`,
    canvas.width / 2,
    quietPx + markerPx + Math.round(17 * pxPerMm)
  );

  return canvas.toDataURL('image/png');
}

function printArucoSheet(sizeMm: number) {
  const pattern = ARUCO_4X4_PATTERNS[0];
  const cellsSvg = pattern
    .map((row, r) =>
      row
        .map((bit, c) =>
          bit === 1
            ? `<rect x="${c + 1}" y="${r + 1}" width="1" height="1" fill="#ffffff" />`
            : ''
        )
        .join('')
    )
    .join('');

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Marcador ArUco ${sizeMm} mm — VeroCAD AR</title>
  <style>
    @page { size: A4 portrait; margin: 15mm; }
    body {
      margin: 0;
      padding: 12mm;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #0f172a;
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
    }
    h1 { font-size: 16pt; margin: 0 0 4mm; }
    p { font-size: 10.5pt; color: #334155; margin: 0 0 8mm; max-width: 150mm; line-height: 1.45; }
    .marker-frame {
      padding: 10mm;
      border: 0.4mm dashed #94a3b8;
      display: inline-block;
      margin-bottom: 10mm;
    }
    .marker-svg {
      width: ${sizeMm}mm;
      height: ${sizeMm}mm;
      display: block;
    }
    .ruler-box {
      margin-top: 6mm;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2mm;
    }
    .ruler-bar {
      width: 100mm;
      height: 3mm;
      border-left: 0.6mm solid #0f172a;
      border-right: 0.6mm solid #0f172a;
      border-bottom: 0.6mm solid #0f172a;
    }
    .mono { font-family: monospace; font-size: 9.5pt; color: #334155; }
  </style>
</head>
<body>
  <h1>Marcador ArUco 4×4 (ID #0) — VeroCAD AR</h1>
  <p>Imprima em <strong>escala real (100% / Sem ajustar à página)</strong>. Depois, confira com uma régua o lado do quadrado preto e coloque esta folha plana na mesma mesa da peça física.</p>
  <div class="marker-frame">
    <svg viewBox="0 0 6 6" class="marker-svg" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="6" height="6" fill="#000000" />
      ${cellsSvg}
    </svg>
  </div>
  <div class="mono"><strong>Medida configurada do quadrado preto: ${sizeMm} mm × ${sizeMm} mm</strong></div>
  <div class="ruler-box">
    <div class="ruler-bar"></div>
    <div class="mono">Barra de conferência: esta linha deve medir exatamente 100 mm (10 cm)</div>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  window.setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) document.body.removeChild(iframe);
      }, 1500);
    }
  }, 150);
}

export const ArucoMarkerModal: React.FC<ArucoMarkerModalProps> = ({
  open,
  onClose,
  enabled,
  detected,
  markerSizeMm,
  onToggleEnabled,
  onChangeSizeMm,
}) => {
  const [downloaded, setDownloaded] = useState(false);

  if (!open) return null;

  const pattern = ARUCO_4X4_PATTERNS[0];

  const handleDownloadPng = () => {
    const dataUrl = buildPrintableArucoPng(markerSizeMm);
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `aruco-id0-${markerSizeMm}mm-verocad.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 2200);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[90vh] bg-[#111622] border border-[#242C3D] rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl flex flex-col"
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-700" />
        </div>

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#1E2636] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <QrCode className="w-5 h-5 text-cyan-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                Marcador ArUco (Opcional)
              </h2>
              <p className="text-xs text-slate-400">
                Folha impressa para escala real 1:1 na câmera
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela ArUco"
            className="w-10 h-10 rounded-xl bg-[#192131] hover:bg-[#232E44] text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Plain-language explanation */}
          <div className="bg-[#0B0E14] border border-[#242C3D] rounded-xl p-3.5 space-y-2">
            <p className="text-xs text-slate-200 font-medium leading-relaxed">
              Sim — para usar o ArUco, você imprime o quadrado abaixo em uma folha A4 comum e coloca na mesa ao lado da peça física.
            </p>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Ele funciona como uma régua automática: a câmera mede esse quadrado e trava a peça 3D no tamanho exato em milímetros. <strong className="text-slate-300">Não tem impressora agora?</strong> Deixe desativado e use o modo <strong className="text-slate-300">Ajustar</strong> manualmente.
            </p>
          </div>

          {/* 3-Step Visual Instructions */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-[#0B0E14] border border-[#1E2636] rounded-xl p-2.5">
              <div className="text-[11px] font-mono font-bold text-cyan-400">Passo 1</div>
              <p className="text-[11px] text-slate-300 mt-1 leading-snug">
                Imprima o quadrado em papel branco
              </p>
            </div>
            <div className="bg-[#0B0E14] border border-[#1E2636] rounded-xl p-2.5">
              <div className="text-[11px] font-mono font-bold text-cyan-400">Passo 2</div>
              <p className="text-[11px] text-slate-300 mt-1 leading-snug">
                Meça com régua e escolha o mm abaixo
              </p>
            </div>
            <div className="bg-[#0B0E14] border border-[#1E2636] rounded-xl p-2.5">
              <div className="text-[11px] font-mono font-bold text-cyan-400">Passo 3</div>
              <p className="text-[11px] text-slate-300 mt-1 leading-snug">
                Coloque na mesa ao lado da peça e ative
              </p>
            </div>
          </div>

          {/* Crisp ArUco 4x4 ID #0 SVG + Print / Download */}
          <div className="bg-white rounded-2xl p-4 flex flex-col items-center">
            <svg
              viewBox="0 0 6 6"
              className="w-36 h-36 block"
              shapeRendering="crispEdges"
              aria-label="Marcador ArUco 4x4 ID 0"
            >
              <rect x="0" y="0" width="6" height="6" fill="#000000" />
              {pattern.map((row, r) =>
                row.map((bit, c) =>
                  bit === 1 ? (
                    <rect key={`${r}-${c}`} x={c + 1} y={r + 1} width="1" height="1" fill="#FFFFFF" />
                  ) : null
                )
              )}
            </svg>
            <p className="mt-2 text-[11px] font-mono text-slate-700 font-semibold">
              ArUco 4×4 ID #0 · Lado preto = {markerSizeMm} mm
            </p>
            <div className="mt-3 w-full grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => printArucoSheet(markerSizeMm)}
                className="min-h-[40px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir A4</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPng}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 border border-slate-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {downloaded ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Salvo!</span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span>Baixar PNG</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Physical Marker Size Selector */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-300">Medida impressa na régua:</span>
            <div className="flex items-center bg-[#0B0E14] border border-[#242C3D] rounded-xl p-0.5">
              {MARKER_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onChangeSizeMm(sz)}
                  className={`h-8 px-2.5 rounded-lg text-xs font-mono transition-colors cursor-pointer ${
                    markerSizeMm === sz
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sz} mm
                </button>
              ))}
            </div>
          </div>

          {/* Enable / Disable tracking */}
          <div className="flex items-center justify-between bg-[#0B0E14] border border-[#242C3D] rounded-xl px-3.5 py-3">
            <div className="min-w-0 pr-2">
              <div className="text-xs font-semibold text-slate-100">
                Leitura automática pela câmera
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {enabled
                  ? detected
                    ? 'Marcador encontrado! Peça em escala 1:1.'
                    : 'Aponte a câmera para o quadrado impresso na mesa...'
                  : 'Desativado — usando ajuste livre com os dedos'}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleEnabled}
              className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold transition-colors shrink-0 cursor-pointer ${
                enabled
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'
              }`}
            >
              {enabled ? 'Ativado' : 'Ativar'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
