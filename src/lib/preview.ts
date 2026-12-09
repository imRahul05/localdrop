const MAX_PREVIEW_PX = 128;
const PREVIEW_QUALITY = 0.55;
const PREVIEW_TIMEOUT_MS = 2500;

function drawScaledToDataUrl(
  source: HTMLImageElement | HTMLVideoElement,
  srcWidth: number,
  srcHeight: number,
): string | undefined {
  if (srcWidth <= 0 || srcHeight <= 0) return undefined;
  const scale = Math.min(1, MAX_PREVIEW_PX / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  ctx.drawImage(source, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', PREVIEW_QUALITY);
}

function generateImagePreview(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    const timer = window.setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      resolve(undefined);
    }, PREVIEW_TIMEOUT_MS);

    img.onload = () => {
      window.clearTimeout(timer);
      const dataUrl = drawScaledToDataUrl(
        img,
        img.naturalWidth,
        img.naturalHeight,
      );
      URL.revokeObjectURL(objectUrl);
      resolve(dataUrl);
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(undefined);
    };

    img.src = objectUrl;
  });
}

function generateVideoPreview(file: File): Promise<string | undefined> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    const cleanup = (): void => {
      window.clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(objectUrl);
    };

    const timer = window.setTimeout(() => {
      cleanup();
      resolve(undefined);
    }, PREVIEW_TIMEOUT_MS);

    video.onloadedmetadata = () => {
      const targetTime =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(0.5, video.duration * 0.1)
          : 0;
      video.currentTime = targetTime;
    };

    video.onseeked = () => {
      const dataUrl = drawScaledToDataUrl(
        video,
        video.videoWidth,
        video.videoHeight,
      );
      cleanup();
      resolve(dataUrl);
    };

    video.onerror = () => {
      cleanup();
      resolve(undefined);
    };

    video.src = objectUrl;
  });
}

export async function generateFilePreview(
  file: File,
): Promise<string | undefined> {
  if (typeof document === 'undefined') return undefined;
  if (file.type.startsWith('image/')) {
    return generateImagePreview(file);
  }
  if (file.type.startsWith('video/')) {
    return generateVideoPreview(file);
  }
  return undefined;
}
