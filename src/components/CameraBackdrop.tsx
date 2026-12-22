import React, { useEffect, useRef } from 'react';
import { CameraOff, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { BackdropMode } from '../types/cad';

export interface CameraBackdropProps {
  mode: BackdropMode;
  facingMode: 'environment' | 'user';
  frozenFrameUrl: string | null;
  uploadedPhotoUrl: string | null;
  cameraError: string | null;
  onCameraError: (err: string | null) => void;
  onVideoRefReady: (video: HTMLVideoElement | null) => void;
  onImageRefReady: (img: HTMLImageElement | null) => void;
  onPickPhoto: () => void;
  onSwitchToBench: () => void;
  onRetryCamera: () => void;
}

export const CameraBackdrop: React.FC<CameraBackdropProps> = ({
  mode,
  facingMode,
  frozenFrameUrl,
  uploadedPhotoUrl,
  cameraError,
  onCameraError,
  onVideoRefReady,
  onImageRefReady,
  onPickPhoto,
  onSwitchToBench,
  onRetryCamera,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frozenImgRef = useRef<HTMLImageElement | null>(null);
  const photoImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    onVideoRefReady(videoRef.current);
    return () => onVideoRefReady(null);
  }, [onVideoRefReady]);

  useEffect(() => {
    if (mode === 'camera' && frozenFrameUrl) {
      onImageRefReady(frozenImgRef.current);
    } else if (mode === 'photo' && uploadedPhotoUrl) {
      onImageRefReady(photoImgRef.current);
    } else {
      onImageRefReady(null);
    }
  }, [mode, frozenFrameUrl, uploadedPhotoUrl, onImageRefReady]);

  useEffect(() => {
    if (mode !== 'camera') {
      if (videoRef.current && videoRef.current.srcObject) {
        const tracks = (videoRef.current.srcObject as MediaStream).getTracks();
        tracks.forEach((t) => t.stop());
        videoRef.current.srcObject = null;
      }
      return;
    }

    let cancelled = false;
    let activeStream: MediaStream | null = null;

    async function startCamera() {
      onCameraError(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          onCameraError('Câmera não suportada neste navegador ou ambiente.');
        }
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          });
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        activeStream = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Permissão de câmera negada. Libere o acesso ou use uma foto da peça.'
            : 'Nenhuma câmera disponível neste dispositivo. Use uma foto da peça ou o fundo de bancada.';
        onCameraError(msg);
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (activeStream) {
        activeStream.getTracks().forEach((t) => t.stop());
      }
      if (videoRef.current && videoRef.current.srcObject) {
        const tracks = (videoRef.current.srcObject as MediaStream).getTracks();
        tracks.forEach((t) => t.stop());
        videoRef.current.srcObject = null;
      }
    };
  }, [mode, facingMode, onCameraError]);

  // Subtle dark industrial metrology grid backdrop (used in 'bench' mode or behind camera fallback)
  const renderBenchGrid = () => (
    <div
      className="absolute inset-0 bg-[#0D1117]"
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 45%, rgba(30, 41, 59, 0.55) 0%, rgba(11, 14, 20, 0.96) 72%), linear-gradient(rgba(148, 163, 184, 0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(148, 163, 184, 0.06) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 40px 40px, 40px 40px',
      }}
    />
  );

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none select-none z-0">
      {renderBenchGrid()}

      {/* Live camera feed */}
      {mode === 'camera' && (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
            frozenFrameUrl || cameraError ? 'opacity-0' : 'opacity-100'
          }`}
        />
      )}

      {/* Frozen frame from camera */}
      {mode === 'camera' && frozenFrameUrl && (
        <img
          ref={frozenImgRef}
          src={frozenFrameUrl}
          alt="Quadro congelado da câmera para comparação"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}

      {/* Uploaded photo of real fabricated part */}
      {mode === 'photo' && uploadedPhotoUrl && (
        <img
          ref={photoImgRef}
          src={uploadedPhotoUrl}
          alt="Foto da peça física para inspeção"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-contain bg-[#0B0E14]"
        />
      )}

      {/* Empty prompt when in photo mode without an image yet */}
      {mode === 'photo' && !uploadedPhotoUrl && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-auto z-20 px-6">
          <div className="max-w-sm w-full bg-[#111622] border border-[#242C3D] rounded-2xl p-6 text-center shadow-2xl">
            <div className="w-11 h-11 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-400 flex items-center justify-center mx-auto mb-3">
              <ImageIcon className="w-5 h-5" />
            </div>
            <h2 className="text-base font-semibold text-slate-100">Foto da Peça Real</h2>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Carregue uma foto da peça fabricada para alinhar o modelo 3D transparente por cima com calma.
            </p>
            <button
              type="button"
              onClick={onPickPhoto}
              className="mt-4 w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-semibold transition-colors cursor-pointer"
            >
              Selecionar Foto da Peça
            </button>
          </div>
        </div>
      )}

      {/* Graceful camera unavailable banner (non-blocking top-center compact notice) */}
      {mode === 'camera' && cameraError && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 w-[min(460px,92vw)] pointer-events-auto">
          <div className="bg-[#111622] border border-[#2A3347] rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 shadow-xl">
            <div className="flex items-start gap-2.5 flex-1 min-w-0">
              <CameraOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-xs text-slate-300 leading-snug">{cameraError}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onPickPhoto}
                className="px-3 py-1.5 min-h-[36px] rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                Usar Foto
              </button>
              <button
                type="button"
                onClick={onSwitchToBench}
                className="px-3 py-1.5 min-h-[36px] rounded-lg bg-[#1C2434] hover:bg-[#242F44] text-slate-200 text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                Bancada 3D
              </button>
              <button
                type="button"
                onClick={onRetryCamera}
                aria-label="Tentar câmera novamente"
                className="p-2 min-h-[36px] min-w-[36px] rounded-lg bg-[#1C2434] hover:bg-[#242F44] text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
