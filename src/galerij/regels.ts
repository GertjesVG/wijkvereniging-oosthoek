// Kleurplatengalerij: gedeelde types, grenzen en rekenregels voor de server (server/galerij.ts), de publieke galerij en
// het beheer. Alleen wisbare TypeScript zonder imports: de Node-tests gebruiken dit bestand rechtstreeks.

// Grenzen per bestand (bytes). De oorspronkelijke scan wordt nooit verkleind of opnieuw gecodeerd (hoogstens 25 MiB, de
// grens van Workers KV); de openbare versie en de miniatuur komen verkleind uit de browser.
export const GALLERY_LIMITS = {
  source: 25 * 1024 * 1024,
  image: 4 * 1024 * 1024,
  thumb: 1024 * 1024,
} as const;
// Lange zijde van de openbare versie en van de miniatuur; kwaliteit van het opnieuw coderen (WebP, anders JPEG).
export const GALLERY_IMAGE_SIDE = 2000;
export const GALLERY_THUMB_SIDE = 560;
export const GALLERY_QUALITY = 0.86;
// Hoogstens zoveel kunstwerkjes per jaar (ruim boven de ±150 verwachte).
export const GALLERY_MAX_PER_YEAR = 1000;

export type SourceType = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
export type ImageType = "image/jpeg" | "image/png" | "image/webp";

export const validHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
export const validPage = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 500);

// ---------- Bewerkingen ----------
// Volgorde bij het tekenen: de afdekkingen komen op de oorspronkelijke scan (dus ze bewegen mee met draaien en
// rechtzetten), daarna draaien (kwartslagen + rechtzetten rond het midden) en tot slot bijsnijden.
// Punten van een afdekking: genormaliseerd (0..1) op de breedte en hoogte van de scan.
// Bijsnijden: genormaliseerd (0..1) op het gedraaide beeld.
export type Point = [number, number];
export type Mask = { points: Point[]; color: "wit" | "zwart" };
export type Crop = { x: number; y: number; w: number; h: number };
export type Edits = { rotate: 0 | 90 | 180 | 270; straighten: number; crop: Crop | null; masks: Mask[] };

export const NO_EDITS: Edits = { rotate: 0, straighten: 0, crop: null, masks: [] };
export const MAX_STRAIGHTEN = 20;
export const MAX_MASKS = 30;

const unit = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= -0.5 && v <= 1.5;

export function validEdits(value: unknown): value is Edits {
  const e = value as Edits | null;
  if (!e || typeof e !== "object") return false;
  if (![0, 90, 180, 270].includes(e.rotate)) return false;
  if (typeof e.straighten !== "number" || !Number.isFinite(e.straighten) || Math.abs(e.straighten) > MAX_STRAIGHTEN) return false;
  if (e.crop !== null) {
    const c = e.crop;
    if (!c || typeof c !== "object" || ![c.x, c.y, c.w, c.h].every((v) => typeof v === "number" && Number.isFinite(v))) return false;
    if (c.x < 0 || c.y < 0 || c.w < 0.02 || c.h < 0.02 || c.x + c.w > 1.0001 || c.y + c.h > 1.0001) return false;
  }
  if (!Array.isArray(e.masks) || e.masks.length > MAX_MASKS) return false;
  return e.masks.every(
    (m) =>
      m && (m.color === "wit" || m.color === "zwart") && Array.isArray(m.points) && m.points.length >= 3 && m.points.length <= 8 &&
      m.points.every((p) => Array.isArray(p) && p.length === 2 && unit(p[0]) && unit(p[1])),
  );
}

export const totalAngle = (e: Pick<Edits, "rotate" | "straighten">) => ((e.rotate + e.straighten) * Math.PI) / 180;

// Grootte van het gedraaide beeld (het kader rond de gedraaide scan).
export function rotatedSize(width: number, height: number, angle: number) {
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  return { width: width * c + height * s, height: width * s + height * c };
}

// Van een punt op de scan (pixels) naar het gedraaide beeld (pixels), en terug.
export function toRotated(x: number, y: number, width: number, height: number, angle: number): Point {
  const r = rotatedSize(width, height, angle);
  const dx = x - width / 2;
  const dy = y - height / 2;
  return [dx * Math.cos(angle) - dy * Math.sin(angle) + r.width / 2, dx * Math.sin(angle) + dy * Math.cos(angle) + r.height / 2];
}
export function fromRotated(x: number, y: number, width: number, height: number, angle: number): Point {
  const r = rotatedSize(width, height, angle);
  const dx = x - r.width / 2;
  const dy = y - r.height / 2;
  return [dx * Math.cos(angle) + dy * Math.sin(angle) + width / 2, -dx * Math.sin(angle) + dy * Math.cos(angle) + height / 2];
}

// Het uiteindelijke kader in pixels van het gedraaide beeld.
export function cropBox(width: number, height: number, edits: Edits) {
  const r = rotatedSize(width, height, totalAngle(edits));
  const c = edits.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  return { x: c.x * r.width, y: c.y * r.height, width: c.w * r.width, height: c.h * r.height, rotated: r };
}

// Openbare grootte: hoogstens maxSide aan de lange zijde, nooit groter dan de scan zelf.
export function outputSize(box: { width: number; height: number }, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(box.width, box.height));
  return { width: Math.max(1, Math.round(box.width * scale)), height: Math.max(1, Math.round(box.height * scale)), scale };
}

// Dubbele upload: dezelfde scan (SHA-256 van het bestand) en dezelfde pagina in hetzelfde jaar.
export const duplicateKey = (hash: string, page: number | null) => `${hash}:${page ?? 0}`;

// ---------- Wat de server teruggeeft ----------

export type PublicArtwork = {
  id: number;
  src: string;
  width: number;
  height: number;
  thumb: string;
  thumbWidth: number;
  thumbHeight: number;
};
// years: jaren met minstens één openbaar kunstwerkje; year: het getoonde jaar (null = er is nog niets).
export type PublicGallery = { years: number[]; year: number | null; count: number; items: PublicArtwork[] };

export type AdminArtwork = PublicArtwork & {
  year: number;
  position: number;
  published: boolean;
  sourceHash: string;
  sourcePage: number | null;
  sourceName: string | null;
  sourceType: SourceType;
  sourceSize: number;
  // Adres van de oorspronkelijke scan in het beheer; null = gearchiveerd en uit de online opslag gehaald.
  source: string | null;
  edits: Edits;
  imageSize: number;
  thumbSize: number;
  createdAt: string;
  publishedAt: string | null;
};
export type AdminGallery = {
  year: number;
  years: number[];
  activeYear: number | null;
  // Is het evenementjaar zelf gepubliceerd? Zo niet, dan is ook een "openbaar" kunstwerkje nog niet zichtbaar.
  yearPublished: boolean;
  items: AdminArtwork[];
};
