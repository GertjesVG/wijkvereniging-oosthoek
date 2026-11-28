// Kleurplaten en jaarafbeeldingen: gedeelde types en regels voor de server (server/media.ts), de website en het beheer.
// Alleen wisbare TypeScript zonder imports: de Node-tests gebruiken dit bestand rechtstreeks.

// Grenzen per bestand (bytes). De opslag (Workers KV, server/opslag.ts) neemt hoogstens 25 MiB per bestand; het origineel van
// een kleurplaat wordt niet verkleind, de voorvertoning en de jaarafbeeldingen komen al verkleind uit de browser.
export const LIMITS = {
  colouring: 25 * 1024 * 1024,
  preview: 5 * 1024 * 1024,
  image: 10 * 1024 * 1024,
} as const;

// In de browser: lange zijde van een jaarafbeelding en de kwaliteit van het opnieuw coderen.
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
export const ALLOWED: Record<"colouring" | "a4" | "preview" | "image", readonly MediaType[]> = {
  colouring: ["application/pdf", "image/png", "image/jpeg"],
  a4: ["application/pdf"],
  preview: ["image/jpeg", "image/webp", "image/png"],
  image: ["image/jpeg", "image/webp", "image/png"],
};

export const extensionOf = (type: MediaType) =>
  ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" })[type];

// Eén kleurplaat-upload bestaat uit drie delen onder één upload-id (een UUID uit de browser).
export const validUploadId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
export type ColouringPart = "origineel" | "a4" | "voorbeeld";
export const validPart = (value: unknown): value is ColouringPart => value === "origineel" || value === "a4" || value === "voorbeeld";

export const validYear = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 2000 && value <= 2200;
export const validSide = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 12_000;
export const validDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) &&
  new Date(`${value}T12:00:00Z`).toISOString().startsWith(value);

// Wedstrijdtekst of bestandsnaam: getrimd, zonder stuurtekens; "" = leeg (null); te lang = undefined (fout).
export function cleanText(value: unknown, max: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  if (!text) return null;
  return text.length > max ? undefined : text;
}

// ---------- Wat de server teruggeeft ----------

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
  // Het evenementjaar dat de website nu toont (null zonder evenementjaren): het beginjaar van het beheerscherm.
  activeYear: number | null;
  colourings: AdminColouring[];
  images: AdminImage[];
};
