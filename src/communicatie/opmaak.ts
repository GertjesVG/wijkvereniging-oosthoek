// Opmaak van een evenementmail: één renderer voor de server (de echte mail, afbeeldingen als cid:) en het beheer (de
// voorvertoning, afbeeldingen via beveiligde beheer-URL's). Uitvoer: HTML, tekstversie en de lijst inline afbeeldingen.
//
// Mailregels: tabellen, inline CSS, hoogstens 600 px breed en vloeiend op een smartphone (percentages + media query),
// geen externe lettertypen, geen data:-URL's, geen trackingpixels, geen tekst in afbeeldingen. Knoppen zijn echte links
// in een gekleurde tabelcel ("bulletproof"), met een VML-variant voor Outlook op Windows.
// Huisstijl: groen en geel van de wijkwebsite (src/wijk/wijk.css), niet de rood-paarse Sinterklaasstijl.
// Alle tekst van de gebruiker gaat door escapeHtml; opmaak (vet, cursief, https-link) bouwt deze code zelf op.
import { event } from "../content/event.ts";
import { FACEBOOK_URL, WEBSITE_URL, plainText, type NewsletterContent, type Rich } from "./inhoud.ts";

export const C = {
  green: "#24583d",
  dark: "#153d2c",
  yellow: "#f5ce37",
  blue: "#1f7aab",
  ink: "#243c35",
  muted: "#55645b",
  paper: "#faf8f0",
  line: "#d9dfd4",
  outer: "#eceee6",
  soft: "#eef2ea",
};
export const SANS = "'DM Sans','Segoe UI',Arial,Helvetica,sans-serif";
export const SERIF = "Georgia,'Times New Roman',serif";

// Het echte logo uit de kop van de wijkwebsite (public/assets/oosthoek-logo-2026.webp), als PNG op 112 × 122 px
// (2× de getoonde grootte): WebP toont niet in elk mailprogramma. Online op /sinterklaas/email/ (public/email/).
export const LOGO = {
  cid: "oosthoek-logo",
  path: "/sinterklaas/email/oosthoek-logo-mail.png",
  name: "oosthoek-logo.png",
  type: "image/png",
  bytes: 20108,
  width: 112,
  height: 122,
};

export type ImageInfo = { width: number; height: number; type: string; bytes: number };
export type InlineImage = { cid: string; kind: "logo" | "image"; imageId?: number; name: string; type: string; bytes: number };

// Wie de mail verstuurt (kop, logo, voettekst en handtekening). Zonder brand: VZW Wijkvereniging Oosthoek, zoals altijd.
// Een andere wijk (Garageverkoop, server/mailverbinding.ts) heeft haar eigen naam, logo (of geen), contact en handtekening;
// de Facebookknop van Oosthoek staat dan nooit in haar mail.
export type MailLogo = { cid: string; path: string; name: string; type: string; bytes: number; width?: number; height?: number };
export type MailBrand = {
  name: string;
  tagline: string;
  logo: MailLogo | null;
  logoAlt: string;
  footerName: string;
  footerLines: string[];
  email: string | null;
  phone: string | null;
  website: string | null;
  signature: string | null;
  facebook: boolean;
};

export const OOSTHOEK_BRAND: MailBrand = {
  name: "Oosthoek",
  tagline: "VZW WIJKVERENIGING · BEERSE",
  logo: LOGO,
  logoAlt: "Logo van VZW Wijkvereniging Oosthoek",
  footerName: event.organisation.name,
  footerLines: [`Zetel: ${event.organisation.address}`, `Ondernemingsnummer: ${event.organisation.enterprise} · ${event.organisation.register}`],
  email: event.organisation.email,
  phone: null,
  website: null,
  signature: null,
  facebook: true,
};

export type RenderOptions = {
  mode: "mail" | "voorbeeld";
  // Bv. "Sinterklaas in Oosthoek 2026": kleine kop boven de titel en de reden onderaan.
  eventLabel: string;
  images: Record<number, ImageInfo>;
  // Alleen in de voorvertoning: waar de browser de afbeeldingen en het logo ophaalt.
  imageUrl?: (id: number) => string;
  logoUrl?: string;
  brand?: MailBrand;
  // De websiteknop (standaard "Bezoek onze website" naar de wijkwebsite).
  website?: { label: string; url: string };
  // Bericht over de eigen inschrijving (geen nieuwsbrief): geen afmeldregel, want het komt ook bij een afmelding.
  transactional?: boolean;
};

export type Rendered = {
  subject: string;
  preheader: string;
  html: string;
  text: string;
  inline: InlineImage[];
  // Afbeeldingen uit de inhoud die (nog) niet bestaan; die worden overgeslagen.
  missing: number[];
};

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => entities[c]);
export const textHtml = (value: string) => escapeHtml(value).replace(/\n/g, "<br>");

const extension = (type: string) => (type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg");

// E-mailadressen, telefoonnummers en https-adressen in gewone tekst worden vanzelf aanklikbaar (opdracht Gert 07-12-2026).
// Telefoon: Belgische nummers met 9 of 10 cijfers ("014 61 10 03", "0800 25 101") en de noodnummers 101 en 112 aan het
// einde van een regel na een dubbelepunt. Alles wordt eerst ontsnapt; er komt nooit tekst ongefilterd in een href.
const LINKABLE =
  /(https:\/\/[^\s<>"')]*[^\s<>"').,;:!?])|([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)|((?<![\d-])0\d{1,3}(?:[ .]\d{2,3}){2,3}(?![\d-]))|((?<=: )(?:101|112)(?=$))/gm;
export function autolinkHtml(text: string, linkColor: string) {
  const style = `color:${linkColor};text-decoration:underline;`;
  let html = "";
  let last = 0;
  for (const m of text.matchAll(LINKABLE)) {
    const [found, url, email, phone, short] = m;
    const digits = (phone ?? short ?? "").replace(/\D/g, "");
    const href = url ? url : email ? `mailto:${email}` : short || digits.length === 9 || digits.length === 10 ? `tel:${digits}` : null;
    if (!href) continue;
    html += textHtml(text.slice(last, m.index));
    html += `<a href="${escapeHtml(href)}"${url ? ' target="_blank"' : ""} style="${style}">${escapeHtml(found)}</a>`;
    last = m.index + found.length;
  }
  return html + textHtml(text.slice(last));
}

function richHtml(value: Rich, linkColor: string) {
  return value
    .map((run) => {
      const linked = Boolean(run.href && /^https:\/\//.test(run.href));
      let html = linked ? textHtml(run.text) : autolinkHtml(run.text, linkColor);
      if (run.italic) html = `<em style="font-style:italic;">${html}</em>`;
      if (run.bold) html = `<strong style="font-weight:bold;">${html}</strong>`;
      // run.href is al gecontroleerd (alleen https, zie cleanContent); toch nog eens: anders geen link.
      if (linked) html = `<a href="${escapeHtml(run.href!)}" target="_blank" style="color:${linkColor};text-decoration:underline;">${html}</a>`;
      return html;
    })
    .join("");
}

// Tekstversie van een alinea: links voluit tussen haakjes.
const richText = (value: Rich) => value.map((r) => (r.href && r.href !== r.text ? `${r.text} (${r.href})` : r.text)).join("");
const hasText = (value: Rich) => plainText(value).trim().length > 0;

export const spacer = (height: number, color: string) =>
  `<tr><td height="${height}" bgcolor="${color}" style="height:${height}px;font-size:0;line-height:0;background-color:${color};">&nbsp;</td></tr>`;

export function button(label: string, href: string, color: string) {
  const url = escapeHtml(href);
  const text = escapeHtml(label);
  return `<tr><td class="pad" style="padding:0 40px 12px 40px;">
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr><td class="knop" align="center" bgcolor="${color}" style="background-color:${color};border-radius:6px;">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:50px;v-text-anchor:middle;width:520px;" arcsize="12%" stroked="f" fillcolor="${color}"><w:anchorlock/><center style="font-family:Arial,sans-serif;font-size:16px;font-weight:bold;color:#ffffff;">${text}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${url}" target="_blank" style="display:block;background-color:${color};border:1px solid ${color};border-radius:6px;padding:15px 12px;color:#ffffff;font-family:${SANS};font-size:16px;line-height:20px;font-weight:bold;text-align:center;text-decoration:none;">${text}</a><!--<![endif]-->
</td></tr></table></td></tr>`;
}

export function renderNewsletter(content: NewsletterContent, options: RenderOptions): Rendered {
  const mail = options.mode === "mail";
  const brand = options.brand ?? OOSTHOEK_BRAND;
  const logo = brand.logo;
  const inline: InlineImage[] = logo ? [{ cid: logo.cid, kind: "logo", name: logo.name, type: logo.type, bytes: logo.bytes }] : [];
  const logoSrc = logo ? (mail ? `cid:${logo.cid}` : (options.logoUrl ?? logo.path)) : "";
  const website = options.website ?? { label: "Bezoek onze website", url: WEBSITE_URL };
  const facebook = content.buttons.facebook && brand.facebook;
  const signature = (brand.signature ?? "").trim();
  const missing: number[] = [];
  const images = content.images.filter((img) => {
    if (options.images[img.id]) return true;
    missing.push(img.id);
    return false;
  });

  const imageRow = (img: (typeof images)[number]) => {
    const info = options.images[img.id];
    const cid = `foto-${img.id}`;
    if (mail && !inline.some((i) => i.cid === cid))
      inline.push({ cid, kind: "image", imageId: img.id, name: `foto-${img.id}.${extension(info.type)}`, type: info.type, bytes: info.bytes });
    const src = mail ? `cid:${cid}` : (options.imageUrl?.(img.id) ?? "");
    const height = Math.max(1, Math.round((600 * info.height) / info.width));
    const alt = img.alt || img.caption || `Foto van ${options.eventLabel}`;
    return (
      `<tr><td bgcolor="${C.soft}" style="background-color:${C.soft};"><img src="${escapeHtml(src)}" width="600" height="${height}" alt="${escapeHtml(alt)}" ` +
      `style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;text-decoration:none;color:${C.green};font-family:${SANS};font-size:15px;"></td></tr>` +
      (img.caption
        ? `<tr><td class="pad" style="padding:10px 40px 0 40px;font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};">${textHtml(img.caption)}</td></tr>`
        : "")
    );
  };

  const paragraphs = (blocks: Rich[], style: string) =>
    blocks
      .filter(hasText)
      .map((b, i, all) => `<p style="margin:0 0 ${i === all.length - 1 ? 0 : 16}px 0;${style}">${richHtml(b, C.green)}</p>`)
      .join("\n");

  const [first, ...rest] = images;
  const blocks = content.blocks.filter(hasText);
  const outlook = content.outlook.title || content.outlook.blocks.some(hasText);
  const closing = content.closing.filter(hasText);
  const bodyStyle = `font-family:${SANS};font-size:16px;line-height:26px;color:${C.ink};`;
  // Logo: het Oosthoeklogo met vaste maat; een ander logo 56 px breed met de eigen verhouding (of de breedte alleen).
  const logoHeight = logo?.width && logo.height ? Math.max(1, Math.round((56 * logo.height) / logo.width)) : logo === LOGO ? 61 : null;
  const logoCell = logo
    ? `<td width="56" valign="middle"><img src="${escapeHtml(logoSrc)}" width="56"${logoHeight ? ` height="${logoHeight}"` : ""} alt="${escapeHtml(brand.logoAlt)}" style="display:block;border:0;width:56px;height:${logoHeight ? `${logoHeight}px` : "auto"};"></td>\n<td valign="middle" style="padding-left:12px;font-family:${SANS};color:${C.dark};">`
    : `<td valign="middle" style="font-family:${SANS};color:${C.dark};">`;

  const rows: string[] = [];
  // Kopstrook en logo.
  rows.push(
    `<tr><td><table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr><td width="50%" height="6" bgcolor="${C.green}" style="font-size:0;line-height:0;background-color:${C.green};">&nbsp;</td><td width="50%" height="6" bgcolor="${C.yellow}" style="font-size:0;line-height:0;background-color:${C.yellow};">&nbsp;</td></tr></table></td></tr>`,
    `<tr><td class="pad" style="padding:22px 40px 20px 40px;border-bottom:1px solid ${C.line};">
<table role="presentation" border="0" cellspacing="0" cellpadding="0"><tr>${logoCell}<span style="font-family:${SERIF};font-size:26px;line-height:30px;font-weight:bold;color:${C.dark};">${escapeHtml(brand.name)}</span>${brand.tagline ? `<br><span style="font-size:11px;line-height:16px;letter-spacing:1.4px;color:${C.muted};">${escapeHtml(brand.tagline)}</span>` : ""}</td></tr></table>
</td></tr>`,
  );
  // Titel.
  rows.push(
    `<tr><td class="pad" style="padding:30px 40px 26px 40px;">
<p style="margin:0 0 12px 0;font-family:${SANS};font-size:12px;line-height:17px;font-weight:bold;letter-spacing:1.6px;color:${C.green};">${escapeHtml(options.eventLabel.toUpperCase())}</p>
<h1 class="titel" style="margin:0;font-family:${SERIF};font-size:42px;line-height:47px;font-weight:bold;color:${C.dark};">${textHtml(content.title)}</h1>
<table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin-top:14px;"><tr><td width="120" height="5" bgcolor="${C.yellow}" style="font-size:0;line-height:0;background-color:${C.yellow};">&nbsp;</td></tr></table>
${content.subtitle ? `<p style="margin:16px 0 0 0;font-family:${SANS};font-size:18px;line-height:27px;color:${C.ink};">${textHtml(content.subtitle)}</p>` : ""}
</td></tr>`,
  );
  if (first) rows.push(imageRow(first));
  // Tekst.
  if (content.greeting || blocks.length)
    rows.push(
      `<tr><td class="pad" style="padding:28px 40px 28px 40px;${bodyStyle}">
${content.greeting ? `<p style="margin:0 0 16px 0;">${textHtml(content.greeting)}</p>` : ""}
${paragraphs(blocks, "")}
</td></tr>`,
    );
  for (const img of rest) rows.push(imageRow(img), spacer(20, C.paper));
  // Vooruitblik.
  if (outlook)
    rows.push(
      `<tr><td class="pad" style="padding:0 40px 28px 40px;">
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr><td bgcolor="${C.soft}" style="background-color:${C.soft};border-left:5px solid ${C.yellow};padding:22px 24px;${bodyStyle}">
${content.outlook.title ? `<h2 style="margin:0 0 10px 0;font-family:${SERIF};font-size:26px;line-height:31px;font-weight:bold;color:${C.dark};">${textHtml(content.outlook.title)}</h2>` : ""}
${paragraphs(content.outlook.blocks, "")}
</td></tr></table></td></tr>`,
    );
  // Knoppen.
  if (facebook) rows.push(button("Volg ons op Facebook", FACEBOOK_URL, C.blue));
  if (content.buttons.website) rows.push(button(website.label, website.url, C.green));
  // Groet en handtekening van de afzender.
  if (closing.length || signature)
    rows.push(
      `<tr><td class="pad" style="padding:20px 40px 32px 40px;font-family:${SANS};font-size:16px;line-height:25px;color:${C.ink};">${
        closing.length ? `<p style="margin:0;">${closing.map((line) => richHtml(line, C.green)).join("<br>")}</p>` : ""
      }${signature ? `<p style="margin:${closing.length ? 16 : 0}px 0 0 0;">${textHtml(signature)}</p>` : ""}</td></tr>`,
    );
  // Voettekst met de verenigingsgegevens van de afzender (Oosthoek: src/content/event.ts) en, bij een nieuwsbrief, de
  // afmeldregel.
  const contact = [
    ...brand.footerLines.map(escapeHtml),
    ...(brand.email ? [`<a href="mailto:${escapeHtml(brand.email)}" style="color:#ffffff;text-decoration:underline;">${escapeHtml(brand.email)}</a>`] : []),
    ...(brand.phone ? [`Telefoon: ${escapeHtml(brand.phone)}`] : []),
    ...(brand.website && /^https:\/\//.test(brand.website)
      ? [`<a href="${escapeHtml(brand.website)}" target="_blank" style="color:#ffffff;text-decoration:underline;">${escapeHtml(brand.website)}</a>`]
      : []),
  ];
  rows.push(
    spacer(5, C.yellow),
    `<tr><td class="pad" bgcolor="${C.dark}" style="padding:22px 40px 24px 40px;background-color:${C.dark};font-family:${SANS};font-size:13px;line-height:20px;color:#e6ece4;">
<p style="margin:0 0 6px 0;font-weight:bold;color:#ffffff;">${escapeHtml(brand.footerName)}</p>
${contact.length ? `<p style="margin:0 0 10px 0;">${contact.join("<br>")}</p>` : ""}
${
  options.transactional
    ? `<p style="margin:0;">Je ontvangt dit bericht over je inschrijving voor ${escapeHtml(options.eventLabel)}.</p>`
    : `<p style="margin:0 0 10px 0;">Je ontvangt dit bericht omdat je ingeschreven was voor ${escapeHtml(options.eventLabel)}.</p>
<p style="margin:0;">Liever geen berichten meer over onze evenementen? Antwoord op deze mail met &lsquo;afmelden&rsquo;.</p>`
}
</td></tr>`,
  );

  const preheader = content.preheader || content.subtitle;
  const html = `<!doctype html>
<html lang="nl-BE" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(content.subject)}</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style type="text/css">
body{margin:0;padding:0;}
@media only screen and (max-width:620px){
.buiten{padding:0 !important;}
.pad{padding-left:20px !important;padding-right:20px !important;}
.titel{font-size:34px !important;line-height:39px !important;}
}
</style></head>
<body style="margin:0;padding:0;background-color:${C.outer};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:${C.outer};">${escapeHtml(preheader)}${"&#8199;&#847;".repeat(40)}</div>
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${C.outer}" style="background-color:${C.outer};"><tr><td class="buiten" align="center" style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="600" align="center" border="0" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${C.paper}" style="width:100%;max-width:600px;background-color:${C.paper};">
${rows.join("\n")}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>
`;

  // Tekstversie: leesbaar zonder opmaak, met de adressen van de knoppen voluit.
  const lines: string[] = [content.title.toUpperCase()];
  if (content.subtitle) lines.push(content.subtitle);
  lines.push("");
  if (content.greeting) lines.push(content.greeting, "");
  for (const b of blocks) lines.push(richText(b), "");
  for (const img of images) if (img.caption) lines.push(`[Foto: ${img.caption}]`, "");
  if (outlook) {
    if (content.outlook.title) lines.push(content.outlook.title.toUpperCase());
    for (const b of content.outlook.blocks.filter(hasText)) lines.push(richText(b));
    lines.push("");
  }
  if (facebook) lines.push(`Volg ons op Facebook: ${FACEBOOK_URL}`);
  if (content.buttons.website) lines.push(`${website.label}: ${website.url}`);
  if (facebook || content.buttons.website) lines.push("");
  if (closing.length) lines.push(...closing.map(richText), "");
  if (signature) lines.push(signature, "");
  lines.push(
    "--",
    brand.footerName,
    ...brand.footerLines,
    ...(brand.email ? [brand.email] : []),
    ...(brand.phone ? [`Telefoon: ${brand.phone}`] : []),
    ...(brand.website && /^https:\/\//.test(brand.website) ? [brand.website] : []),
    "",
    ...(options.transactional
      ? [`Je ontvangt dit bericht over je inschrijving voor ${options.eventLabel}.`]
      : [
          `Je ontvangt dit bericht omdat je ingeschreven was voor ${options.eventLabel}.`,
          "Liever geen berichten meer over onze evenementen? Antwoord op deze mail met 'afmelden'.",
        ]),
    "",
  );

  return { subject: content.subject, preheader, html, text: lines.join("\n"), inline: mail ? inline : [], missing };
}

// Geschatte grootte van het bericht zoals MailApp het verpakt: HTML en tekst (quoted-printable, ~5 % meer) en de
// afbeeldingen in base64 (4/3 plus regeleinden), plus de kopregels. Voor de logo- en fotogrootte: zie LOGO en ImageInfo.
export function messageBytes(rendered: Pick<Rendered, "html" | "text">, imageBytes: number[]) {
  const utf8 = (s: string) => new TextEncoder().encode(s).length;
  const base64 = (n: number) => Math.ceil(n / 3) * 4 * (78 / 76);
  return Math.round((utf8(rendered.html) + utf8(rendered.text)) * 1.05 + imageBytes.reduce((sum, n) => sum + base64(n), 0) + 4000);
}
