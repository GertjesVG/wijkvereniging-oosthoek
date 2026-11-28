// Een nieuwe kleurplaat voorbereiden in de browser van de beheerder. Het origineel gaat ongewijzigd naar de opslag
// (afdrukkwaliteit). Daarnaast: een websitevoorvertoning (pdf: de eerste pagina via pdf.js, alleen hier in het beheer
// geladen; afbeelding: verkleind) en, bij een afbeelding, een downloadbare A4-pdf.
import { decode, encode, ImageError, type Encoded } from "./beeld";

const PREVIEW_SIDE = 1400;
// A4 in punten (1/72 inch) en de marge die de meeste printers toch niet bedrukken.
const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 14;

// sizeMm: het papierformaat van pagina 1 van een pdf (null bij een afbeelding: daar maakt het beheer zelf een A4-pdf).
export type PreparedColouring = { original: File; preview: Encoded; a4: Blob | null; pages: number; sizeMm: { w: number; h: number } | null };

// Is dit (ongeveer) A4, staand of liggend? Marge 2 mm voor afrondingen in pdf-bestanden.
export function isA4(size: { w: number; h: number }) {
  const [short, long] = size.w < size.h ? [size.w, size.h] : [size.h, size.w];
  return Math.abs(short - 210) <= 2 && Math.abs(long - 297) <= 2;
}

async function pdfPreview(file: File): Promise<{ preview: Encoded; pages: number; sizeMm: { w: number; h: number } }> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // Alleen pagina 1 tekenen; scripts in de pdf worden niet uitgevoerd (geen scripting-laag van pdf.js geladen).
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: PREVIEW_SIDE / Math.max(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport, background: "#ffffff" }).promise;
    const preview = await encode({ image: canvas, width: canvas.width, height: canvas.height }, PREVIEW_SIDE);
    const mm = (points: number) => Math.round(((points * 25.4) / 72) * 10) / 10;
    return { preview, pages: doc.numPages, sizeMm: { w: mm(base.width), h: mm(base.height) } };
  } finally {
    await task.destroy();
  }
}

export async function prepareColouring(file: File): Promise<PreparedColouring> {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const isPdf = String.fromCharCode(...head) === "%PDF-";
  if (isPdf) {
    try {
      const { preview, pages, sizeMm } = await pdfPreview(file);
      return { original: file, preview, a4: null, pages, sizeMm };
    } catch {
      throw new ImageError("Deze pdf kon niet gelezen worden. Is het een geldige, niet-beveiligde pdf?");
    }
  }
  if (!/^image\/(png|jpeg)$/.test(file.type) && !/\.(png|jpe?g)$/i.test(file.name))
    throw new ImageError("Kies een pdf, PNG of JPEG.");
  const source = await decode(file);
  try {
    const preview = await encode(source, PREVIEW_SIDE);
    // Voor de A4-pdf: hoge kwaliteit, hoogstens 300 dpi op A4 (3508 px).
    const print = await encode(source, 3508, { type: "image/jpeg", quality: 0.95 });
    const a4 = jpegToA4Pdf(new Uint8Array(await print.blob.arrayBuffer()), print.width, print.height);
    return { original: file, preview, a4, pages: 1, sizeMm: null };
  } finally {
    source.close();
  }
}

// Een pdf van één A4-pagina met de JPEG gecentreerd (staand of liggend, volgens de afbeelding).
export function jpegToA4Pdf(jpeg: Uint8Array, width: number, height: number): Blob {
  const landscape = width > height;
  const pw = landscape ? A4.h : A4.w;
  const ph = landscape ? A4.w : A4.h;
  const scale = Math.min((pw - 2 * MARGIN) / width, (ph - 2 * MARGIN) / height);
  const dw = width * scale;
  const dh = height * scale;
  const n = (v: number) => v.toFixed(2);
  const content = `q ${n(dw)} 0 0 ${n(dh)} ${n((pw - dw) / 2)} ${n((ph - dh) / 2)} cm /Im0 Do Q`;
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (body: string) => {
    offsets.push(length);
    push(`${offsets.length} 0 obj\n${body}\nendobj\n`);
  };
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  object("<< /Type /Catalog /Pages 2 0 R >>");
  object("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(pw)} ${n(ph)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets.push(length);
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push("\nendstream\nendobj\n");
  object(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = length;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}
