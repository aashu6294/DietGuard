export interface PreparedMenuPhoto {
  id: string;
  fileName: string;
  mimeType: 'image/jpeg';
  base64Data: string;
  previewUrl: string;
  approxKb: number;
}

const MAX_DIMENSION_PX = 1440;
const JPEG_QUALITY = 0.8;

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Could not read "${file.name}". Please choose a standard JPEG, PNG, or WebP photo.`));
    };
    img.src = objectUrl;
  });
}

/**
 * Compresses and resizes a camera/gallery photo client-side so menu text stays sharp
 * while keeping mobile uploads fast and well below server size caps.
 */
export async function compressMenuPhoto(file: File): Promise<PreparedMenuPhoto> {
  if (!file.type.startsWith('image/')) {
    throw new Error(`"${file.name}" is not an image file. Please select a menu photo.`);
  }

  const img = await loadImageFromFile(file);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;

  if (naturalW < 60 || naturalH < 60) {
    throw new Error('This image is too small to read menu text. Please take a clearer photo.');
  }

  const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(naturalW, naturalH));
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to prepare the image in this browser.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  // If still large (very busy high-res menu), re-encode slightly tighter
  if (dataUrl.length > 1_350_000) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.68);
  }

  const base64Data = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  if (base64Data.length > 1_650_000) {
    throw new Error('Photo file is too large even after compression. Try cropping to one menu page.');
  }

  const approxKb = Math.max(1, Math.round((base64Data.length * 3) / 4 / 1024));

  return {
    id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fileName: file.name || 'menu-photo.jpg',
    mimeType: 'image/jpeg',
    base64Data,
    previewUrl: dataUrl,
    approxKb,
  };
}

/**
 * Captures the current frame from a live HTMLVideoElement, resizes it to keep
 * printed menu text crisp while staying lightweight, and returns a PreparedMenuPhoto.
 */
export function captureVideoFrameAsMenuPhoto(
  video: HTMLVideoElement,
  pageNumber: number,
): PreparedMenuPhoto {
  const naturalW = video.videoWidth;
  const naturalH = video.videoHeight;

  if (!naturalW || !naturalH || naturalW < 60 || naturalH < 60) {
    throw new Error('Camera is still focusing. Please wait a moment and snap again.');
  }

  const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(naturalW, naturalH));
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to capture photo in this browser.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(video, 0, 0, targetW, targetH);

  let dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  if (dataUrl.length > 1_350_000) {
    dataUrl = canvas.toDataURL('image/jpeg', 0.68);
  }

  const base64Data = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  if (base64Data.length > 1_650_000) {
    throw new Error('Captured photo was too large. Try moving slightly back and snapping again.');
  }

  const approxKb = Math.max(1, Math.round((base64Data.length * 3) / 4 / 1024));

  return {
    id: `cam-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    fileName: `menu-page-${pageNumber}.jpg`,
    mimeType: 'image/jpeg',
    base64Data,
    previewUrl: dataUrl,
    approxKb,
  };
}

