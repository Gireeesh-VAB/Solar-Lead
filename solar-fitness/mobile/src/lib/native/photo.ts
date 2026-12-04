// Photos for the vendor screens, shrunk on the phone before upload.
//
// The server keeps each photo as text (a data URL) inside the job or
// installation record and sends it back with every list, with no size limit.
// A phone camera photo is 3-8 MB (4-11 MB as text), so it is redrawn here at
// most PHOTO_MAX_SIDE pixels on its long side as a JPEG: about 200-500 KB,
// still sharp enough to read a meter or a nameplate.

export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.82;
/** Smaller files are sent as they are. */
const KEEP_BELOW_BYTES = 400_000;

/** Width and height that fit inside max x max, keeping the shape; never enlarged. */
export function fitWithin(width: number, height: number, max = PHOTO_MAX_SIDE): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= max || long === 0) return { width, height };
  const scale = max / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the photo."));
    reader.readAsDataURL(file);
  });
}

/**
 * The photo as a data URL ready to upload. Small files pass through; larger
 * ones are redrawn smaller as JPEG. If the phone cannot decode the picture
 * here (an unusual format), the original is sent.
 */
export async function photoToDataUrl(file: File): Promise<string> {
  if (file.size < KEEP_BELOW_BYTES || !file.type.startsWith("image/")) return readAsDataUrl(file);
  try {
    // "from-image" applies the camera's rotation flag, so portrait shots stay upright.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", PHOTO_QUALITY);
  } catch {
    return readAsDataUrl(file);
  }
}
