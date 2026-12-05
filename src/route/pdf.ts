// Kleine, afhankelijkheidsvrije PDF-schrijver voor de routeafdruk (beheer → Gereden routes): pagina's met tekst
// (Helvetica, WinAnsi: ook é, ë, – en €), rechthoeken, lijnen en JPEG-afbeeldingen (de kaart en het logo).
// Coördinaten in punten (1/72 inch) vanaf linksboven. Alleen wisbare TypeScript (de Node-tests draaien dit rechtstreeks).

export const PAGE = {
  A4: { width: 842, height: 595 }, // liggend
  A3: { width: 1191, height: 842 }, // liggend
};

export type Rgb = [number, number, number]; // 0..255
type TextOptions = { bold?: boolean; color?: Rgb; align?: "left" | "center" | "right" };

// Breedtes (1/1000 em) van Helvetica en Helvetica-Bold voor de tekens 32..126 (Adobe AFM).
const W_REG = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278,
  584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
  667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const W_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333,
  584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944,
  667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556,
  333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

// WinAnsi (cp1252): Latijn-1 plus enkele leestekens; alles daarbuiten wordt "?".
const CP1252: Record<string, number> = { "€": 0x80, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97 };
// Wiskundige tekens zonder WinAnsi-plaats krijgen een leesbare vervanging in plaats van een vraagteken.
const ASCII_FALLBACK: Record<string, string> = { "≤": "<=", "≥": ">=", "→": "->", "≈": "~" };
function winAnsi(text: string): number[] {
  const out: number[] = [];
  for (const ch of text.normalize("NFC").replace(/[≤≥→≈]/g, (c) => ASCII_FALLBACK[c])) {
    const code = ch.codePointAt(0)!;
    if (CP1252[ch] !== undefined) out.push(CP1252[ch]);
    else if ((code >= 32 && code < 127) || (code >= 0xa0 && code <= 0xff)) out.push(code);
    else if (code === 9) out.push(32);
    else out.push(63);
  }
  return out;
}

export function textWidth(text: string, size: number, bold = false) {
  const widths = bold ? W_BOLD : W_REG;
  let total = 0;
  for (const ch of text) {
    const base = ch.normalize("NFD")[0];
    const code = base.codePointAt(0)!;
    total += code >= 32 && code <= 126 ? widths[code - 32] : 556;
  }
  return (total * size) / 1000;
}

// Kort een tekst in tot hij in `max` punten past (met "…").
export function fit(text: string, size: number, max: number, bold = false) {
  if (textWidth(text, size, bold) <= max) return text;
  let s = text;
  while (s.length > 1 && textWidth(`${s}…`, size, bold) > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

// Breekt een tekst af in regels van hooguit `max` punten.
export function wrap(text: string, size: number, max: number, bold = false) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && textWidth(next, size, bold) > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();
const color = (c: Rgb) => c.map((v) => n(v / 255)).join(" ");
const pdfString = (text: string) =>
  `(${winAnsi(text)
    .map((b) => (b === 40 || b === 41 || b === 92 ? `\\${String.fromCharCode(b)}` : b < 32 || b > 126 ? `\\${b.toString(8).padStart(3, "0")}` : String.fromCharCode(b)))
    .join("")})`;
// Documentinformatie in UTF-16 (hex), zodat ook accenten in de titel goed staan.
const pdfUnicode = (text: string) =>
  `<FEFF${[...text].map((ch) => ch.charCodeAt(0).toString(16).padStart(4, "0")).join("")}>`;

export type PdfImage = { name: string; jpeg: Uint8Array; width: number; height: number };

// Pad van een afgeronde rechthoek in PDF-coördinaten (linksonder = x, bottom); de straal is hooguit de helft van de kleinste
// zijde. Toegevoegd voor de inschrijvingsflyer Garageverkoop; de bestaande methoden gebruiken dit niet.
function roundRectPath(x: number, bottom: number, w: number, h: number, radius: number) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const k = 0.5523 * r;
  const right = x + w;
  const top = bottom + h;
  return [
    `${n(x + r)} ${n(bottom)} m`,
    `${n(right - r)} ${n(bottom)} l`,
    `${n(right - r + k)} ${n(bottom)} ${n(right)} ${n(bottom + r - k)} ${n(right)} ${n(bottom + r)} c`,
    `${n(right)} ${n(top - r)} l`,
    `${n(right)} ${n(top - r + k)} ${n(right - r + k)} ${n(top)} ${n(right - r)} ${n(top)} c`,
    `${n(x + r)} ${n(top)} l`,
    `${n(x + r - k)} ${n(top)} ${n(x)} ${n(top - r + k)} ${n(x)} ${n(top - r)} c`,
    `${n(x)} ${n(bottom + r)} l`,
    `${n(x)} ${n(bottom + r - k)} ${n(x + r - k)} ${n(bottom)} ${n(x + r)} ${n(bottom)} c`,
    "h",
  ].join(" ");
}

export class PdfPage {
  readonly width: number;
  readonly height: number;
  readonly ops: string[] = [];
  readonly images = new Set<string>();
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  private y(top: number) {
    return this.height - top;
  }
  // Tekst met de basislijn op `top`.
  text(x: number, top: number, size: number, text: string, opts: TextOptions = {}) {
    const w = textWidth(text, size, opts.bold);
    const left = opts.align === "center" ? x - w / 2 : opts.align === "right" ? x - w : x;
    this.ops.push(`BT /${opts.bold ? "F2" : "F1"} ${n(size)} Tf ${color(opts.color ?? [12, 41, 61])} rg ${n(left)} ${n(this.y(top))} Td ${pdfString(text)} Tj ET`);
  }
  rect(x: number, top: number, w: number, h: number, opts: { fill?: Rgb; stroke?: Rgb; lineWidth?: number }) {
    const parts = [`${n(opts.lineWidth ?? 1)} w`];
    if (opts.fill) parts.push(`${color(opts.fill)} rg`);
    if (opts.stroke) parts.push(`${color(opts.stroke)} RG`);
    parts.push(`${n(x)} ${n(this.y(top + h))} ${n(w)} ${n(h)} re ${opts.fill && opts.stroke ? "B" : opts.fill ? "f" : "S"}`);
    this.ops.push(`q ${parts.join(" ")} Q`);
  }
  line(x1: number, top1: number, x2: number, top2: number, stroke: Rgb, lineWidth = 1, dash: number[] = []) {
    this.ops.push(`q ${n(lineWidth)} w ${color(stroke)} RG [${dash.map(n).join(" ")}] 0 d ${n(x1)} ${n(this.y(top1))} m ${n(x2)} ${n(this.y(top2))} l S Q`);
  }
  circle(cx: number, cTop: number, r: number, fill: Rgb, stroke?: Rgb) {
    const k = 0.5523 * r;
    const cy = this.y(cTop);
    const path = [
      `${n(cx + r)} ${n(cy)} m`,
      `${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c`,
      `${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c`,
      `${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c`,
      `${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c`,
    ].join(" ");
    this.ops.push(`q ${color(fill)} rg ${stroke ? `${color(stroke)} RG 1 w ` : ""}${path} ${stroke ? "B" : "f"} Q`);
  }
  image(img: PdfImage, x: number, top: number, w: number, h: number) {
    this.images.add(img.name);
    this.ops.push(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(this.y(top + h))} cm /${img.name} Do Q`);
  }
  // Afgeronde rechthoek met vulling en/of rand (toegevoegd voor de inschrijvingsflyer Garageverkoop).
  roundRect(x: number, top: number, w: number, h: number, radius: number, opts: { fill?: Rgb; stroke?: Rgb; lineWidth?: number }) {
    const parts = [`${n(opts.lineWidth ?? 1)} w`];
    if (opts.fill) parts.push(`${color(opts.fill)} rg`);
    if (opts.stroke) parts.push(`${color(opts.stroke)} RG`);
    parts.push(`${roundRectPath(x, this.y(top + h), w, h, radius)} ${opts.fill && opts.stroke ? "B" : opts.fill ? "f" : "S"}`);
    this.ops.push(`q ${parts.join(" ")} Q`);
  }
  // Afbeelding op (x, top, w, h), afgeknipt tot een afgeronde rechthoek `clip`: een foto die zijn vak vult.
  imageClipped(img: PdfImage, x: number, top: number, w: number, h: number, clip: { x: number; top: number; w: number; h: number; radius: number }) {
    this.images.add(img.name);
    const path = roundRectPath(clip.x, this.y(clip.top + clip.h), clip.w, clip.h, clip.radius);
    this.ops.push(`q ${path} W n ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(this.y(top + h))} cm /${img.name} Do Q`);
  }
}

export class PdfDocument {
  private pages: PdfPage[] = [];
  private images: PdfImage[] = [];
  title: string;
  constructor(title: string) {
    this.title = title;
  }
  addPage(size: { width: number; height: number }) {
    const page = new PdfPage(size.width, size.height);
    this.pages.push(page);
    return page;
  }
  // JPEG-bestand (bv. canvas.toDataURL("image/jpeg")) met zijn afmetingen in pixels.
  addImage(jpeg: Uint8Array, width: number, height: number): PdfImage {
    const img = { name: `Im${this.images.length + 1}`, jpeg, width, height };
    this.images.push(img);
    return img;
  }
  build(createdAt = new Date()): Uint8Array<ArrayBuffer> {
    const enc = new TextEncoder();
    const chunks: Uint8Array[] = [];
    const offsets: number[] = [];
    let size = 0;
    const push = (data: Uint8Array | string) => {
      const bytes = typeof data === "string" ? enc.encode(data) : data;
      chunks.push(bytes);
      size += bytes.length;
    };
    // Objectnummers: 1 catalogus, 2 paginaboom, 3–4 lettertypes, 5 info, dan de afbeeldingen, dan per pagina 2 objecten.
    const imageBase = 6;
    const pageBase = imageBase + this.images.length;
    const total = pageBase + this.pages.length * 2 - 1;
    const object = (id: number, body: string | Uint8Array[], dict?: string) => {
      offsets[id] = size;
      if (typeof body === "string") push(`${id} 0 obj\n${body}\nendobj\n`);
      else {
        push(`${id} 0 obj\n${dict}\nstream\n`);
        for (const b of body) push(b);
        push("\nendstream\nendobj\n");
      }
    };
    push("%PDF-1.4\n%âãÏÓ\n".replace(/[\u0080-ÿ]/g, (c) => c)); // binaire markering
    const kids = this.pages.map((_, i) => `${pageBase + i * 2} 0 R`).join(" ");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, `<< /Type /Pages /Kids [${kids}] /Count ${this.pages.length} >>`);
    object(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    object(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const d = createdAt.toISOString().replace(/[-:T]/g, "").slice(0, 14);
    object(5, `<< /Title ${pdfUnicode(this.title)} /Producer (Wijkvereniging Oosthoek - beheer) /CreationDate (D:${d}Z) >>`);
    this.images.forEach((img, i) =>
      object(imageBase + i, [img.jpeg], `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>`),
    );
    this.pages.forEach((page, i) => {
      const id = pageBase + i * 2;
      const xobjects = this.images
        .map((img, k) => (page.images.has(img.name) ? `/${img.name} ${imageBase + k} 0 R` : ""))
        .filter(Boolean)
        .join(" ");
      object(
        id,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjects ? ` /XObject << ${xobjects} >>` : ""} >> /Contents ${id + 1} 0 R >>`,
      );
      const content = enc.encode(page.ops.join("\n"));
      object(id + 1, [content], `<< /Length ${content.length} >>`);
    });
    const xref = size;
    push(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
    for (let id = 1; id <= total; id++) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
    push(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}
