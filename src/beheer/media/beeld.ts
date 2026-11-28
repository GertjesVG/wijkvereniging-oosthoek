// Beeldverwerking in de browser van de beheerder, vóór de upload: decoderen, verkleinen en opnieuw coderen (WebP, of
// JPEG als de browser geen WebP kan maken). Opnieuw coderen via een canvas neemt geen EXIF-gegevens mee: geen
// GPS-locatie, geen toestel, geen tijdstip. De draaiing uit EXIF wordt wel eerst toegepast.
import { ENCODE_QUALITY, IMAGE_MAX_SIDE, PHOTO_MAX_SIDE, THUMB_MAX_SIDE } from "../../fotos/regels";

export class ImageError extends Error {}

const HEIC = /\.(heic|heif)$/i;
const MAX_INPUT = 80 * 1024 * 1024;

type Source = { image: CanvasImageSource; width: number; height: number; close: () => void };

export function isHeic(file: File) {
  return HEIC.test(file.name) || /hei[cf]/i.test(file.type);
}

export async function decode(file: File): Promise<Source> {
  if (file.size > MAX_INPUT) throw new ImageError("Dit bestand is te groot (meer dan 80 MB).");
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    // Sommige browsers (Safari met HEIC) openen het bestand wel als gewone afbeelding.
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
    } catch {
      URL.revokeObjectURL(url);
      throw new ImageError(
        isHeic(file)
          ? "Deze browser kan HEIC-foto's (iPhone) niet openen. Open het beheer in Safari, of zet de foto eerst om naar JPEG " +
              "(op de iPhone: Instellingen › Camera › Formaten › Meest compatibel)."
          : "Dit bestand kan niet als afbeelding geopend worden. Gebruik JPEG, PNG, WebP of HEIC.",
      );
    }
  }
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

export type Encoded = { blob: Blob; width: number; height: number };

// Tekent (een uitsnede van) de bron op hoogstens maxSide pixels aan de lange zijde, op een witte achtergrond.
export async function encode(
  source: Pick<Source, "image" | "width" | "height">,
  maxSide: number,
  options: { ratio?: number; type?: "image/webp" | "image/jpeg"; quality?: number } = {},
): Promise<Encoded> {
  let sx = 0;
  let sy = 0;
  let sw = source.width;
  let sh = source.height;
  if (options.ratio) {
    // Uitsnede in het midden met de gevraagde verhouding (breedte / hoogte).
    if (sw / sh > options.ratio) {
      sw = Math.round(sh * options.ratio);
      sx = Math.round((source.width - sw) / 2);
    } else {
      sh = Math.round(sw / options.ratio);
      sy = Math.round((source.height - sh) / 2);
    }
  }
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ImageError("De browser kan dit beeld niet verwerken.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source.image, sx, sy, sw, sh, 0, 0, width, height);
  const quality = options.quality ?? ENCODE_QUALITY;
  let blob = options.type === "image/jpeg" ? null : await toBlob(canvas, "image/webp", quality);
  if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", quality);
  canvas.width = canvas.height = 0;
  if (!blob) throw new ImageError("De browser kon het beeld niet opslaan.");
  return { blob, width, height };
}

export async function sha256(blob: Blob) {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type PreparedPhoto = { full: Encoded; thumb: Encoded; hash: string; name: string };

// Een foto voor het album: grote versie (lange zijde 2560 px) en miniatuur (640 px), plus de hash van het origineel.
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const hash = await sha256(file);
  const source = await decode(file);
  try {
    const full = await encode(source, PHOTO_MAX_SIDE);
    const thumb = await encode(source, THUMB_MAX_SIDE);
    return { full, thumb, hash, name: file.name };
  } finally {
    source.close();
  }
}

// Een vervangende afbeelding (hero of bedankpagina): in het midden bijgesneden tot de verhouding van de vaste afbeelding.
export async function prepareImage(file: File, ratio: number) {
  const source = await decode(file);
  try {
    return await encode(source, IMAGE_MAX_SIDE, { ratio });
  } finally {
    source.close();
  }
}

export function photoForm(photo: PreparedPhoto) {
  const form = new FormData();
  const ext = (b: Blob) => (b.type === "image/webp" ? "webp" : "jpg");
  form.append("groot", photo.full.blob, `groot.${ext(photo.full.blob)}`);
  form.append("klein", photo.thumb.blob, `klein.${ext(photo.thumb.blob)}`);
  form.append("hash", photo.hash);
  form.append("naam", photo.name);
  form.append("breedte", String(photo.full.width));
  form.append("hoogte", String(photo.full.height));
  form.append("kbreedte", String(photo.thumb.width));
  form.append("khoogte", String(photo.thumb.height));
  return form;
}
