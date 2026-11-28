// Fotoalbums, kleurplaten en afbeeldingen per jaar: gedeelde types en regels voor de server (server/media.ts), de
// website en het beheer. Alleen wisbare TypeScript zonder imports: de Node-tests gebruiken dit bestand rechtstreeks.

// Grenzen per bestand (bytes). Foto's komen al verkleind uit de browser; het origineel van een kleurplaat niet.
export const LIMITS = {
  photo: 15 * 1024 * 1024,
  thumb: 2 * 1024 * 1024,
  colouring: 30 * 1024 * 1024,
  preview: 5 * 1024 * 1024,
  image: 10 * 1024 * 1024,
  // Hele upload (alle delen samen, met wat ruimte voor de formuliervelden).
  request: 64 * 1024 * 1024,
} as const;

// In de browser: lange zijde van de grote foto en van de miniatuur, en de kwaliteit van het opnieuw coderen.
export const PHOTO_MAX_SIDE = 2560;
export const THUMB_MAX_SIDE = 640;
export const IMAGE_MAX_SIDE = 2400;
export const ENCODE_QUALITY = 0.85;

export type MediaType = "image/jpeg" | "image/png" | "image/webp" | "application/pdf";

// Bepaalt het bestandstype uit de eerste bytes (magische bytes), nooit uit de naam of het opgegeven type.
export function sniffType(bytes: Uint8Array): MediaType | null {
  const at = (offset: number, ...values: number[]) => values.every((v, i) => bytes[offset + i] === v);
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (bytes.length >= 5 && at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  return null;
}

// Welke types elk soort bestand mag hebben.
export const ALLOWED: Record<"photo" | "thumb" | "colouring" | "a4" | "preview" | "image", readonly MediaType[]> = {
  photo: ["image/jpeg", "image/webp", "image/png"],
  thumb: ["image/jpeg", "image/webp", "image/png"],
  colouring: ["application/pdf", "image/png", "image/jpeg"],
  a4: ["application/pdf"],
  preview: ["image/jpeg", "image/webp", "image/png"],
  image: ["image/jpeg", "image/webp", "image/png"],
};

export const extensionOf = (type: MediaType) =>
  ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" })[type];

export const validHash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
export const validYear = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 2000 && value <= 2200;
export const validSide = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 12_000;
export const validDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) &&
  new Date(`${value}T12:00:00Z`).toISOString().startsWith(value);

// Onderschrift of wedstrijdtekst: getrimd, zonder stuurtekens; "" = leeg (null); te lang = undefined (fout).
export function cleanText(value: unknown, max: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  if (!text) return null;
  return text.length > max ? undefined : text;
}

// Is een foto voor bezoekers zichtbaar? Alleen een gepubliceerde foto in een gepubliceerd album.
export const photoVisible = (photo: { published: number | boolean }, album: { published: number | boolean } | null) =>
  Boolean(album?.published) && Boolean(photo.published);

// De omslagfoto van een album: de gekozen foto als die zichtbaar is, anders de eerste zichtbare.
export function coverOf<T extends { id: number; published: number | boolean }>(photos: T[], coverId: number | null) {
  const visible = photos.filter((p) => p.published);
  return visible.find((p) => p.id === coverId) ?? visible[0] ?? null;
}

// Een nieuwe volgorde: de opgegeven ids eerst (in die volgorde), daarna de rest zoals ze stonden. Onbekende ids vallen weg.
export function reorder(current: number[], wanted: number[]) {
  const known = new Set(current);
  const first = [...new Set(wanted.filter((id) => known.has(id)))];
  const taken = new Set(first);
  return [...first, ...current.filter((id) => !taken.has(id))];
}

// ---------- Wat de server teruggeeft ----------

export type PublicPhoto = {
  id: number;
  src: string;
  thumb: string;
  width: number;
  height: number;
  thumbWidth: number;
  thumbHeight: number;
  caption: string | null;
};
export type PublicAlbum = { years: number[]; year: number | null; cover: number | null; photos: PublicPhoto[] };

export type PublicImage = { src: string; width: number; height: number };
export type PublicColouring = {
  year: number;
  preview: PublicImage;
  download: string; // de A4-pdf
  text: string | null;
  startsOn: string | null;
  endsOn: string | null;
};
// Wat de website per actief jaar gebruikt; null = de vaste bestanden van de website.
export type SiteMedia = {
  year: number | null;
  colouring: PublicColouring | null;
  hero: PublicImage | null;
  farewell: PublicImage | null;
};

export type AdminPhoto = PublicPhoto & {
  published: boolean;
  originalName: string | null;
  size: number;
  createdAt: string;
};
export type AdminAlbum = { year: number; published: boolean; coverId: number | null; photos: AdminPhoto[] };
export type AdminColouring = {
  id: number;
  year: number;
  published: boolean;
  originalName: string | null;
  originalType: MediaType;
  originalSize: number;
  original: string;
  a4: string;
  preview: PublicImage;
  text: string | null;
  startsOn: string | null;
  endsOn: string | null;
  createdAt: string;
};
export type ImageSlot = "hero" | "bedankt";
export type AdminImage = PublicImage & { year: number; slot: ImageSlot; updatedAt: string };
export type AdminMedia = {
  years: number[];
  albums: { year: number; published: boolean; total: number; visible: number }[];
  colourings: AdminColouring[];
  images: AdminImage[];
};
export type MediaCount = { storage: boolean; year: number | null; visible: number; total: number; albumPublished: boolean };
