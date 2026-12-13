import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  captureVideoFrameAsMenuPhoto,
  type PreparedMenuPhoto,
} from '../lib/imageCompression';

interface MultiShotCameraModalProps {
  isOpen: boolean;
  existingPhotos: PreparedMenuPhoto[];
  maxPhotos: number;
  onSavePhotos: (updatedPhotos: PreparedMenuPhoto[]) => void;
  onClose: () => void;
  onFallbackNativeCamera: () => void;
  onFallbackGallery: () => void;
}

export function MultiShotCameraModal({
  isOpen,
  existingPhotos,
  maxPhotos,
  onSavePhotos,
  onClose,
  onFallbackNativeCamera,
  onFallbackGallery,
}: MultiShotCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [sessionPhotos, setSessionPhotos] = useState<PreparedMenuPhoto[]>(existingPhotos);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [isStarting, setIsStarting] = useState(false);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [flashActive, setFlashActive] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsVideoReady(false);
  }, []);

  // Sync queue when opening
  useEffect(() => {
    if (isOpen) {
      setSessionPhotos(existingPhotos);
      setCaptureError(null);
      setCameraError(null);
    }
  }, [isOpen, existingPhotos]);

  // Lock background scroll while viewfinder is open
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  // Start/restart live rear camera stream whenever modal opens or facingMode flips
  useEffect(() => {
    if (!isOpen) {
      stopStream();
      return;
    }

    let cancelled = false;

    const startCamera = async () => {
      stopStream();
      setIsStarting(true);
      setCameraError(null);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setIsStarting(false);
        setCameraError(
          'Live in-app camera is not available in this browser. Use your device camera or upload photos instead.',
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch {
          // Fallback to any available camera (e.g., laptop webcam)
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          try {
            await videoRef.current.play();
          } catch {
            // AutoPlay handled via playsInline + muted attributes
          }
        }
        setIsVideoReady(true);
      } catch (err) {
        if (cancelled) return;
        const name = (err as { name?: string })?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser settings, or use the device camera button below.',
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError(
            'No camera was detected on this device. You can upload menu photos from your gallery instead.',
          );
        } else {
          setCameraError(
            'Could not open the live camera right now. You can use your device camera or upload photos below.',
          );
        }
      } finally {
        if (!cancelled) setIsStarting(false);
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [isOpen, facingMode, stopStream]);

  // Keyboard shortcuts (Escape to close, Space to snap)
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopStream();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose, stopStream]);

  if (!isOpen) return null;

  const canCaptureMore = sessionPhotos.length < maxPhotos;

  const handleSnap = () => {
    if (!videoRef.current || !isVideoReady || !canCaptureMore) return;
    setCaptureError(null);
    try {
      const nextPageNumber = sessionPhotos.length + 1;
      const captured = captureVideoFrameAsMenuPhoto(videoRef.current, nextPageNumber);
      setSessionPhotos((prev) => [...prev, captured]);
      setFlashActive(true);
      window.setTimeout(() => setFlashActive(false), 140);
    } catch (err) {
      setCaptureError(
        err instanceof Error ? err.message : 'Could not capture frame. Please try again.',
      );
    }
  };

  const handleRemove = (id: string) => {
    setSessionPhotos((prev) => prev.filter((p) => p.id !== id));
    setCaptureError(null);
  };

  const handleDone = () => {
    stopStream();
    onSavePhotos(sessionPhotos);
    onClose();
  };

  const handleCancel = () => {
    stopStream();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Multi-page menu camera"
      className="fixed inset-0 z-50 bg-[#0B100D] text-white flex flex-col"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 py-3 bg-black/70 border-b border-white/10 shrink-0">
        <button
          type="button"
          onClick={handleCancel}
          aria-label="Close camera"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white/90 hover:text-white bg-white/10 hover:bg-white/20 rounded-lg cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" aria-hidden="true" />
          <span>Cancel</span>
        </button>

        <div className="text-center">
          <p className="text-xs sm:text-sm font-semibold tracking-tight">
            Scan Menu Pages ({sessionPhotos.length}/{maxPhotos})
          </p>
          <p className="text-[11px] text-white/70 hidden sm:block">
            Snap pages back-to-back, then tap Done
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
          }
          disabled={isStarting}
          aria-label="Switch camera"
          title="Switch front or rear camera"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white/90 hover:text-white bg-white/10 hover:bg-white/20 disabled:opacity-40 rounded-lg cursor-pointer transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Flip</span>
        </button>
      </div>

      {/* Live Viewfinder Area */}
      <div className="relative flex-1 bg-black overflow-hidden flex items-center justify-center">
        {cameraError ? (
          <div className="max-w-sm mx-auto px-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center mx-auto">
              <AlertCircle className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-semibold text-white">Live camera unavailable</p>
              <p className="text-xs text-white/75 leading-relaxed">{cameraError}</p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onClose();
                  onFallbackNativeCamera();
                }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#196838] rounded-lg cursor-pointer"
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                <span>Use Device Camera</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onClose();
                  onFallbackGallery();
                }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-white/15 hover:bg-white/25 rounded-lg cursor-pointer"
              >
                <ImagePlus className="w-4 h-4" aria-hidden="true" />
                <span>Upload Photos</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={() => setIsVideoReady(true)}
              className="w-full h-full object-cover"
            />

            {/* Subtle framing corners for holding menu page flat */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-6 sm:inset-10 border border-white/25 rounded-xl"
            >
              <div className="absolute -top-px -left-px w-6 h-6 border-t-2 border-l-2 border-white/85 rounded-tl-xl" />
              <div className="absolute -top-px -right-px w-6 h-6 border-t-2 border-r-2 border-white/85 rounded-tr-xl" />
              <div className="absolute -bottom-px -left-px w-6 h-6 border-b-2 border-l-2 border-white/85 rounded-bl-xl" />
              <div className="absolute -bottom-px -right-px w-6 h-6 border-b-2 border-r-2 border-white/85 rounded-br-xl" />
            </div>

            {/* Brief shutter flash */}
            {flashActive ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-white/75 transition-opacity"
              />
            ) : null}

            {/* Starting indicator */}
            {isStarting ? (
              <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center gap-2 text-xs text-white/85">
                <Loader2 className="w-6 h-6 animate-spin text-[#86EFAC]" aria-hidden="true" />
                <span>Starting camera...</span>
              </div>
            ) : null}

            {/* Status tip overlay */}
            {!isStarting && isVideoReady ? (
              <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-md bg-black/65 text-[11px] font-medium text-white/90 whitespace-nowrap">
                {canCaptureMore
                  ? sessionPhotos.length === 0
                    ? 'Frame page 1 and tap shutter'
                    : `Page ${sessionPhotos.length} saved · Flip to next page or tap Done`
                  : `Maximum ${maxPhotos} pages captured · Tap Done to scan`}
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* Bottom Controls & Live Thumbnail Strip */}
      <div className="bg-[#111814] border-t border-white/10 px-4 pt-3 pb-5 sm:pb-4 space-y-3 shrink-0">
        {captureError ? (
          <p role="alert" className="text-center text-xs text-amber-300">
            {captureError}
          </p>
        ) : null}

        {/* Captured Pages Queue */}
        {sessionPhotos.length > 0 ? (
          <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
            {sessionPhotos.map((photo, idx) => (
              <div
                key={photo.id}
                className="relative w-14 h-16 rounded-lg overflow-hidden border border-white/30 bg-black shrink-0"
              >
                <img
                  src={photo.previewUrl}
                  alt={`Captured menu page ${idx + 1}`}
                  className="w-full h-full object-cover"
                />
                <span className="absolute bottom-0.5 left-0.5 px-1 py-0.25 text-[9px] font-bold bg-black/75 text-white rounded">
                  P{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemove(photo.id)}
                  aria-label={`Remove page ${idx + 1}`}
                  className="absolute top-0.5 right-0.5 p-0.5 bg-black/80 hover:bg-[#991B1B] text-white rounded-full cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {/* Shutter + Action Row */}
        <div className="grid grid-cols-3 items-center gap-3 max-w-md mx-auto">
          <div className="flex justify-start">
            <button
              type="button"
              onClick={() => {
                stopStream();
                onSavePhotos(sessionPhotos);
                onClose();
                onFallbackGallery();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white/90 bg-white/10 hover:bg-white/20 rounded-lg cursor-pointer transition-colors"
            >
              <ImagePlus className="w-4 h-4" aria-hidden="true" />
              <span>Gallery</span>
            </button>
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleSnap}
              disabled={!isVideoReady || !canCaptureMore || Boolean(cameraError)}
              aria-label={
                canCaptureMore
                  ? `Snap menu page ${sessionPhotos.length + 1}`
                  : 'Maximum pages reached'
              }
              className="w-16 h-16 rounded-full border-4 border-white flex items-center justify-center bg-white/15 hover:bg-white/25 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-transform"
            >
              <span className="w-12 h-12 rounded-full bg-white block" />
            </button>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleDone}
              disabled={sessionPhotos.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#14532D] hover:bg-[#196838] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg cursor-pointer transition-colors whitespace-nowrap"
            >
              <Check className="w-4 h-4" aria-hidden="true" />
              <span>
                Done{sessionPhotos.length > 0 ? ` (${sessionPhotos.length})` : ''}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
