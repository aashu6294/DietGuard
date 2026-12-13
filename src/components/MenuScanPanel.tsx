import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  Database,
  ImagePlus,
  Loader2,
  MapPin,
  Sparkles,
  Store,
  Trash2,
  X,
} from 'lucide-react';
import { buildCandidateMenuIds } from '../lib/dietEvaluator';
import { compressMenuPhoto, type PreparedMenuPhoto } from '../lib/imageCompression';
import { getCachedRestaurantMenu } from '../lib/menuCache';
import type {
  AreaContext,
  CachedRestaurantMenu,
  LatLngPoint,
  SelectedBranch,
} from '../types';
import { MultiShotCameraModal } from './MultiShotCameraModal';

const MAX_PHOTOS = 4;

interface MenuScanPanelProps {
  photos: PreparedMenuPhoto[];
  onChangePhotos: (photos: PreparedMenuPhoto[]) => void;
  restaurantName: string;
  onChangeRestaurantName: (value: string) => void;
  selectedBranch: SelectedBranch | null;
  onSelectBranch: (branch: SelectedBranch | null) => void;
  areaContext: AreaContext;
  manualAreaCity: string;
  mapsAvailable: boolean;
  isLoading: boolean;
  onScanMenu: () => void;
  onLoadExistingCachedMenu: (menu: CachedRestaurantMenu) => void;
  renderRestaurantPicker: (props: {
    value: string;
    onChangeValue: (val: string) => void;
    biasLatLng?: LatLngPoint;
    selectedBranch: SelectedBranch | null;
    onSelectBranch: (branch: SelectedBranch | null) => void;
    placeholder: string;
  }) => React.ReactNode;
}

export function MenuScanPanel({
  photos,
  onChangePhotos,
  restaurantName,
  onChangeRestaurantName,
  selectedBranch,
  onSelectBranch,
  areaContext,
  manualAreaCity,
  isLoading,
  onScanMenu,
  onLoadExistingCachedMenu,
  renderRestaurantPicker,
}: MenuScanPanelProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);

  const handleOpenCamera = () => {
    setPhotoError(null);
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    ) {
      setIsCameraOpen(true);
    } else {
      cameraInputRef.current?.click();
    }
  };

  // Pre-scan DB check when a user selects/enters a restaurant before snapping photos
  const [existingCachedMenu, setExistingCachedMenu] =
    useState<CachedRestaurantMenu | null>(null);
  const [isCheckingCache, setIsCheckingCache] = useState(false);

  const effectiveAreaLabel =
    manualAreaCity.trim() ||
    (areaContext.source === 'auto' || areaContext.source === 'gps'
      ? areaContext.label
      : '');

  useEffect(() => {
    const targetName = (selectedBranch?.name || restaurantName).trim();
    if (targetName.length < 3) {
      setExistingCachedMenu(null);
      setIsCheckingCache(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      setIsCheckingCache(true);
      const ids = buildCandidateMenuIds(
        targetName,
        selectedBranch?.formattedAddress || effectiveAreaLabel,
        selectedBranch?.placeId,
      );
      void getCachedRestaurantMenu(ids)
        .then((cached) => {
          if (!cancelled) {
            setExistingCachedMenu(cached);
          }
        })
        .catch(() => {
          if (!cancelled) setExistingCachedMenu(null);
        })
        .finally(() => {
          if (!cancelled) setIsCheckingCache(false);
        });
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    restaurantName,
    selectedBranch?.name,
    selectedBranch?.formattedAddress,
    selectedBranch?.placeId,
    effectiveAreaLabel,
  ]);

  const handleFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const remainingSlots = MAX_PHOTOS - photos.length;
    if (remainingSlots <= 0) {
      setPhotoError(`You can scan up to ${MAX_PHOTOS} menu pages at once.`);
      return;
    }

    setPhotoError(null);
    setIsCompressing(true);

    try {
      const toProcess = incoming.slice(0, remainingSlots);
      const prepared: PreparedMenuPhoto[] = [];
      for (const file of toProcess) {
        const compressed = await compressMenuPhoto(file);
        prepared.push(compressed);
      }
      onChangePhotos([...photos, ...prepared]);
      if (incoming.length > remainingSlots) {
        setPhotoError(
          `Added ${remainingSlots} photo${remainingSlots === 1 ? '' : 's'} (maximum ${MAX_PHOTOS} pages per scan).`,
        );
      }
    } catch (err) {
      setPhotoError(
        err instanceof Error
          ? err.message
          : 'Could not read that photo. Please try again with a clear menu image.',
      );
    } finally {
      setIsCompressing(false);
    }
  };

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handleRemovePhoto = (id: string) => {
    onChangePhotos(photos.filter((p) => p.id !== id));
    setPhotoError(null);
  };

  return (
    <div className="space-y-4">
      {/* Optional Restaurant Name Picker + Instant DB-First Check */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="scan-restaurant-input"
            className="text-xs font-semibold text-[#3C4A42] flex items-center gap-1.5"
          >
            <Store className="w-3.5 h-3.5 text-[#14532D]" aria-hidden="true" />
            <span>
              Restaurant Name{' '}
              <span className="font-normal text-[#78857D]">
                (Optional — leave blank to auto-read from the menu)
              </span>
            </span>
          </label>
          {effectiveAreaLabel ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-[#55635B]">
              <MapPin className="w-3 h-3 text-[#14532D]" aria-hidden="true" />
              <span>Near {effectiveAreaLabel}</span>
            </span>
          ) : null}
        </div>

        {renderRestaurantPicker({
          value: restaurantName,
          onChangeValue: onChangeRestaurantName,
          biasLatLng: areaContext.latLng,
          selectedBranch,
          onSelectBranch,
          placeholder:
            'Optional: type restaurant name to check if we already have its menu...',
        })}

        {selectedBranch?.formattedAddress ? (
          <p className="text-xs text-[#3C4A42] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#14532D] shrink-0" aria-hidden="true" />
            <span className="truncate">
              Matched branch: <strong className="font-semibold">{selectedBranch.name}</strong> ·{' '}
              {selectedBranch.formattedAddress}
            </span>
          </p>
        ) : null}

        {/* Instant Pre-Scan Shared DB Match Banner */}
        {isCheckingCache ? (
          <div className="px-3.5 py-2 rounded-lg bg-[#FAFBF9] border border-[#E4E7E4] text-xs text-[#55635B] inline-flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#14532D]" aria-hidden="true" />
            <span>Checking shared menu database...</span>
          </div>
        ) : existingCachedMenu ? (
          <div className="p-3.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0 text-xs text-[#166534]">
              <Database className="w-4 h-4 text-[#14532D] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold text-[#14532D]">
                  We already have {existingCachedMenu.restaurantName}&rsquo;s menu ({existingCachedMenu.dishes.length} dishes)
                </p>
                <p className="text-[#166534]/90 mt-0.5">
                  {existingCachedMenu.updatedAtMs
                    ? `Updated ${new Date(existingCachedMenu.updatedAtMs).toLocaleDateString()} · `
                    : ''}
                  View instant 3-tier verdicts now with zero wait, or snap extra pages below to merge new dishes.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onLoadExistingCachedMenu(existingCachedMenu)}
              className="self-start sm:self-auto px-3.5 py-2 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              View Saved Menu Now
            </button>
          </div>
        ) : null}
      </div>

      {/* Camera Capture & Multi-Photo Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed p-5 transition-colors ${
          isDragging
            ? 'border-[#14532D] bg-[#F3F8F4]'
            : 'border-[#CFE0D3] bg-[#FAFBF9]'
        }`}
      >
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleInputChange}
          className="hidden"
          aria-label="Take a photo of the physical menu"
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleInputChange}
          className="hidden"
          aria-label="Upload menu photos from gallery"
        />

        {photos.length === 0 ? (
          <div className="text-center space-y-3 py-2">
            <div className="w-11 h-11 rounded-xl bg-[#E9F2EB] text-[#14532D] flex items-center justify-center mx-auto">
              <Camera className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <p className="text-sm font-semibold text-[#141B17]">
                Snap or upload 1 to {MAX_PHOTOS} menu pages
              </p>
              <p className="text-xs text-[#55635B] leading-relaxed">
                Snap up to {MAX_PHOTOS} pages back-to-back in one camera session, or upload from your gallery. Photos are read once for dish ingredients and never stored.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={isLoading || isCompressing}
                onClick={handleOpenCamera}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-lg cursor-pointer transition-colors"
              >
                <Camera className="w-4 h-4" aria-hidden="true" />
                <span>Take Menu Photos</span>
              </button>
              <button
                type="button"
                disabled={isLoading || isCompressing}
                onClick={() => galleryInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] disabled:opacity-60 rounded-lg cursor-pointer transition-colors"
              >
                <ImagePlus className="w-4 h-4" aria-hidden="true" />
                <span>Upload Photos</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#141B17]">
                Menu Pages Ready ({photos.length}/{MAX_PHOTOS})
              </p>
              <div className="flex items-center gap-2">
                {photos.length < MAX_PHOTOS ? (
                  <>
                    <button
                      type="button"
                      disabled={isLoading || isCompressing}
                      onClick={handleOpenCamera}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] rounded-lg cursor-pointer transition-colors"
                    >
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Take More</span>
                    </button>
                    <button
                      type="button"
                      disabled={isLoading || isCompressing}
                      onClick={() => galleryInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#3C4A42] bg-white border border-[#D4DCD5] hover:border-[#14532D] rounded-lg cursor-pointer transition-colors"
                    >
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Upload</span>
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => {
                    onChangePhotos([]);
                    setPhotoError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#55635B] hover:text-[#991B1B] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {photos.map((photo, idx) => (
                <div
                  key={photo.id}
                  className="relative group bg-white border border-[#DCE2DD] rounded-lg overflow-hidden"
                >
                  <img
                    src={photo.previewUrl}
                    alt={`Menu page ${idx + 1}`}
                    className="w-full h-32 object-cover"
                  />
                  <div className="px-2.5 py-1.5 flex items-center justify-between text-[11px] text-[#4A554E] bg-white border-t border-[#EDF0ED]">
                    <span className="font-semibold text-[#141B17]">Page {idx + 1}</span>
                    <span className="tabular-nums text-[#78857D]">{photo.approxKb} KB</span>
                  </div>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => handleRemovePhoto(photo.id)}
                    aria-label={`Remove page ${idx + 1}`}
                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-[#141B17]/80 hover:bg-[#991B1B] text-white flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {isCompressing ? (
          <div className="mt-3 flex items-center justify-center gap-2 text-xs text-[#14532D]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <span>Optimizing photo for sharp menu text...</span>
          </div>
        ) : null}

        {photoError ? (
          <p role="alert" className="mt-3 text-xs text-[#991B1B] text-center font-medium">
            {photoError}
          </p>
        ) : null}
      </div>

      {/* Primary Scan Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-[#55635B]">
          Your active diet &amp; allergen rules above apply immediately—and you can switch diets anytime with zero extra scans.
        </p>
        <button
          type="button"
          disabled={isLoading || isCompressing || photos.length === 0}
          onClick={onScanMenu}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Reading Menu...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>
                {photos.length > 0
                  ? `Scan Menu (${photos.length} ${photos.length === 1 ? 'Page' : 'Pages'})`
                  : 'Scan Menu'}
              </span>
            </>
          )}
        </button>
      </div>

      <MultiShotCameraModal
        isOpen={isCameraOpen}
        existingPhotos={photos}
        maxPhotos={MAX_PHOTOS}
        onSavePhotos={onChangePhotos}
        onClose={() => setIsCameraOpen(false)}
        onFallbackNativeCamera={() => cameraInputRef.current?.click()}
        onFallbackGallery={() => galleryInputRef.current?.click()}
      />
    </div>
  );
}
