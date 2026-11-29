// Kleurplaten voor de galerij voorbereiden in de browser van de beheerder. Geen generatieve AI en geen filters: alleen
// draaien, rechtzetten, bijsnijden en vlakken afdekken (persoonsgegevens), daarna verkleinen. Zo blijft elk kunstwerkje
// authentiek. Opnieuw coderen via een canvas neemt geen EXIF-gegevens mee (geen GPS, toestel of tijdstip).
// De oorspronkelijke scan gaat ongewijzigd naar de opslag en wordt nooit openbaar.
import { decode, ImageError, sha256 } from "../media/beeld";
import {
  GALLERY_IMAGE_SIDE,
  GALLERY_QUALITY,
  GALLERY_THUMB_SIDE,
  cropBox,
  outputSize,
  totalAngle,
  type Edits,
} from "../../galerij/regels";

export { sha256 };

// Een pdf-pagina tekenen we aan ±200 dpi (A4 = 1654 × 2339 px): ruim genoeg voor de openbare versie van 2000 px.
const PDF_RENDER_SIDE = 2400;

export type Drawing = { image: CanvasImageSource; width: number; height: number; close: () => void };
export type Candidate = { file: File; hash: string; page: number | null; pages: number; label: string };

const isPdfFile = async (file: File) => String.fromCharCode(...new Uint8Array(await file.slice(0, 5).arrayBuffer())) === "%PDF-";

async function withPdf<T>(data: Blob, work: (doc: import("pdfjs-dist").PDFDocumentProxy) => Promise<T>): Promise<T> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // Scripts in de pdf worden niet uitgevoerd (geen scripting-laag van pdf.js geladen).
  const task = pdfjs.getDocument({ data: new Uint8Array(await data.arrayBuffer()) });
  try {
    return await work(await task.promise);
  } catch (error) {
    if (error instanceof ImageError) throw error;
    throw new ImageError("Deze pdf kon niet gelezen worden. Is het een geldige, niet-beveiligde pdf?");
  } finally {
    await task.destroy();
  }
}

// Een gekozen bestand opsplitsen in kandidaten: één per afbeelding, één per pdf-pagina.
export async function candidatesOf(file: File): Promise<Candidate[]> {
  if (file.size > 25 * 1024 * 1024) throw new ImageError(`${file.name}: groter dan 25 MB. Scan aan 300 dpi in JPEG of pdf.`);
  const hash = await sha256(file);
  if (await isPdfFile(file)) {
    const pages = await withPdf(file, async (doc) => doc.numPages);
    return Array.from({ length: pages }, (_, i) => ({ file, hash, page: i + 1, pages, label: `${file.name} · pagina ${i + 1} van ${pages}` }));
  }
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name))
    throw new ImageError(`${file.name}: kies JPG, JPEG, PNG, WebP of een pdf.`);
  return [{ file, hash, page: null, pages: 1, label: file.name }];
}

// De tekening als beeld: een afbeelding (met de draaiing uit EXIF) of één pdf-pagina op een wit blad.
export async function openDrawing(source: Blob, page: number | null): Promise<Drawing> {
  if (page === null) return decode(source instanceof File ? source : new File([source], "scan", { type: source.type }));
  return withPdf(source, async (doc) => {
    if (page > doc.numPages) throw new ImageError("Deze pdf-pagina bestaat niet.");
    const p = await doc.getPage(page);
    const base = p.getViewport({ scale: 1 });
    const viewport = p.getViewport({ scale: PDF_RENDER_SIDE / Math.max(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await p.render({ canvas, viewport, background: "#ffffff" }).promise;
    return { image: canvas, width: canvas.width, height: canvas.height, close: () => void (canvas.width = canvas.height = 0) };
  });
}

// Tekent de bewerkte tekening: afdekkingen op de scan, draaien rond het midden, bijsnijden, verkleinen tot maxSide.
export function drawEdited(drawing: Pick<Drawing, "image" | "width" | "height">, edits: Edits, maxSide: number): HTMLCanvasElement {
  const { width: W, height: H } = drawing;
  const box = cropBox(W, H, edits);
  const out = outputSize(box, maxSide);
  const canvas = document.createElement("canvas");
  canvas.width = out.width;
  canvas.height = out.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ImageError("De browser kan dit beeld niet verwerken.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.scale(out.width / box.width, out.height / box.height);
  ctx.translate(-box.x, -box.y);
  ctx.translate(box.rotated.width / 2, box.rotated.height / 2);
  ctx.rotate(totalAngle(edits));
  ctx.translate(-W / 2, -H / 2);
  ctx.drawImage(drawing.image, 0, 0, W, H);
  for (const mask of edits.masks) {
    ctx.beginPath();
    mask.points.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
    ctx.closePath();
    ctx.fillStyle = mask.color === "zwart" ? "#111" : "#fff";
    ctx.fill();
    // Een rand van een pixel extra, zodat er aan de randen nooit een stukje tekst doorschemert.
    ctx.lineWidth = Math.max(2, Math.max(W, H) / 800);
    ctx.strokeStyle = ctx.fillStyle;
    ctx.stroke();
  }
  return canvas;
}

const toBlob = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, GALLERY_QUALITY));

async function encodeCanvas(canvas: HTMLCanvasElement) {
  let blob = await toBlob(canvas, "image/webp");
  if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg");
  if (!blob) throw new ImageError("De browser kon het beeld niet opslaan.");
  return { blob, width: canvas.width, height: canvas.height };
}

export type Rendered = { image: { blob: Blob; width: number; height: number }; thumb: { blob: Blob; width: number; height: number } };

// De openbare versie en de miniatuur.
export async function renderVersions(drawing: Drawing, edits: Edits): Promise<Rendered> {
  const big = drawEdited(drawing, edits, GALLERY_IMAGE_SIDE);
  try {
    const image = await encodeCanvas(big);
    const small = drawEdited({ image: big, width: big.width, height: big.height }, { rotate: 0, straighten: 0, crop: null, masks: [] }, GALLERY_THUMB_SIDE);
    const thumb = await encodeCanvas(small);
    small.width = small.height = 0;
    return { image, thumb };
  } finally {
    big.width = big.height = 0;
  }
}
