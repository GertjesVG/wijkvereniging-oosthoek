// Evenementencommunicatie: inhoud van een evenementmail, gedeeld door de server (server/communicatie.ts) en het beheer
// (src/beheer/communicatie/). Bewust zonder imports en zonder DOM: Node-tests, Workers en de browser gebruiken dit bestand.
//
// De inhoud is gestructureerde JSON, nooit HTML: tekst staat in "runs" (stukjes tekst met vet, cursief of een https-link).
// De opmaak (src/communicatie/opmaak.ts) bouwt daar zelf de HTML van en escapet alles; ruwe HTML van een gebruiker
// bestaat dus niet.

export type Run = { text: string; bold?: boolean; italic?: boolean; href?: string };
export type Rich = Run[];
export type NewsletterImage = { id: number; caption: string; alt: string };

export type NewsletterContent = {
  subject: string;
  // Korte zin die mailprogramma's naast het onderwerp tonen (wordt niet in de mail zelf getoond).
  preheader: string;
  title: string;
  subtitle: string;
  greeting: string;
  blocks: Rich[];
  // De eerste afbeelding komt bovenaan onder de titel, de andere onder de tekst.
  images: NewsletterImage[];
  outlook: { title: string; blocks: Rich[] };
  buttons: { facebook: boolean; website: boolean };
  closing: Rich[];
};

export const KINDS = ["inschrijvingsbevestiging", "herinnering", "mededeling", "wijziging", "bedankmail"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABELS: Record<Kind, string> = {
  inschrijvingsbevestiging: "Inschrijvingsbevestiging",
  herinnering: "Herinnering",
  mededeling: "Praktische mededeling",
  wijziging: "Wijziging of annulering",
  bedankmail: "Bedankmail",
};

export const STATUSES = ["concept", "goedgekeurd", "gepland", "bezig", "verzonden", "geannuleerd"] as const;
export type NewsletterStatus = (typeof STATUSES)[number];
export const STATUS_LABELS: Record<NewsletterStatus, string> = {
  concept: "Concept",
  goedgekeurd: "Goedgekeurd",
  gepland: "Gepland",
  bezig: "Wordt verstuurd",
  verzonden: "Verzonden",
  geannuleerd: "Gestopt",
};

export type RecipientStatus = "wachtend" | "in_verwerking" | "aanvaard" | "mislukt" | "onzeker" | "overgeslagen";
// Mensentaal (opdracht 04-12-2026 §14). "Verzonden" = Gmail nam het bericht aan om te versturen (MailApp meldt niet of
// het aankwam): nooit "afgeleverd". "Verzending onzeker" = geen terugmelding; wordt nooit vanzelf opnieuw verstuurd.
export const RECIPIENT_LABELS: Record<RecipientStatus, string> = {
  wachtend: "Wacht op verzending",
  in_verwerking: "Wordt verstuurd",
  aanvaard: "Verzonden",
  mislukt: "Mislukt",
  onzeker: "Verzending onzeker",
  overgeslagen: "Overgeslagen",
};

// Afzender: het verenigingsaccount waarin het Apps Script draait (mail/apps-script.js).
export const SENDER = { name: "VZW Wijkvereniging Oosthoek", address: "vzwoosthoek@gmail.com" };
export const FACEBOOK_URL = "https://www.facebook.com/wijkverenigingoosthoek.beerse";
export const WEBSITE_URL = "https://wijkvereniging-oosthoek.pages.dev/";
export const DEFAULT_TEST_RECIPIENTS = ["gert.vg1984@gmail.com"];
export const MAX_TEST_RECIPIENTS = 3;

// Grootte van één bericht (html + tekst + afbeeldingen, zoals MailApp het verpakt).
export const SIZE_TARGET = 1.5 * 1024 * 1024;
export const SIZE_LIMIT = 5 * 1024 * 1024;

export const LIMITS = {
  subject: 150,
  preheader: 200,
  title: 120,
  subtitle: 250,
  greeting: 100,
  blocks: 20,
  runs: 60,
  run: 3000,
  images: 6,
  caption: 200,
  closing: 6,
  href: 500,
  total: 20_000,
} as const;

// ---------- Opbouw van standaardteksten ----------

// "Tekst met **vet**" → runs. Alleen voor de standaardteksten in deze code.
export function rich(text: string): Rich {
  return text
    .split("**")
    .map((part, i) => (i % 2 ? { text: part, bold: true } : { text: part }))
    .filter((r) => r.text);
}

export const plainText = (value: Rich) => value.map((r) => r.text).join("");

type TemplateContext = { eventTitle: string; year: number };

// Standaardtemplate per soort. Neutrale tekst zonder verzonnen feiten: datum, uur en plaats vult het bestuur zelf in.
export function defaultContent(kind: Kind, { eventTitle, year }: TemplateContext): NewsletterContent {
  const base = {
    greeting: "Beste ouders,",
    images: [] as NewsletterImage[],
    buttons: { facebook: true, website: true },
    closing: [rich("Met warme groeten,"), rich("Het bestuur en alle vrijwilligers van"), rich("**VZW Wijkvereniging Oosthoek**")],
  };
  switch (kind) {
    case "inschrijvingsbevestiging":
      return {
        ...base,
        subject: `Jullie inschrijving voor ${eventTitle}`,
        preheader: `Alles wat je moet weten over ${eventTitle}.`,
        title: "Fijn dat jullie erbij zijn!",
        subtitle: `Jullie inschrijving voor ${eventTitle} is goed ontvangen.`,
        blocks: [rich("Hier volgt de praktische informatie: datum, uur en plaats."), rich("Heb je een vraag? Antwoord gewoon op deze mail.")],
        outlook: { title: "", blocks: [] },
      };
    case "herinnering":
      return {
        ...base,
        subject: `Herinnering: ${eventTitle}`,
        preheader: `Een korte herinnering aan ${eventTitle}.`,
        title: "Tot binnenkort!",
        subtitle: `Een korte herinnering aan ${eventTitle}.`,
        blocks: [rich(`Graag herinneren we jullie aan **${eventTitle}**.`), rich("Hier volgt de praktische informatie: datum, uur en plaats.")],
        outlook: { title: "", blocks: [] },
      };
    case "mededeling":
      return {
        ...base,
        subject: `Praktische informatie over ${eventTitle}`,
        preheader: `Praktische informatie over ${eventTitle}.`,
        title: "Praktische informatie",
        subtitle: eventTitle,
        blocks: [rich("Schrijf hier de mededeling.")],
        outlook: { title: "", blocks: [] },
      };
    case "wijziging":
      return {
        ...base,
        subject: `Belangrijke wijziging: ${eventTitle}`,
        preheader: `Er is een wijziging voor ${eventTitle}.`,
        title: "Belangrijke wijziging",
        subtitle: eventTitle,
        blocks: [rich("Schrijf hier wat er verandert, en wat ouders moeten doen.")],
        outlook: { title: "", blocks: [] },
      };
    case "bedankmail":
      return {
        ...base,
        subject: `Bedankt voor ${eventTitle}!`,
        preheader: `Dankjewel voor jullie komst naar ${eventTitle}.`,
        title: "Een enorme DANK U WEL!",
        subtitle: `Wat een fijne dag in onze wijk.`,
        blocks: [rich("Namens het bestuur en alle vrijwilligers van VZW Wijkvereniging Oosthoek bedanken we jullie van harte.")],
        outlook: { title: `Op naar ${year + 1}!`, blocks: [rich("Volg ons op Facebook en hou onze website in de gaten voor alle nieuwigheden.")] },
      };
  }
}

// ---------- Controle ----------

export type CleanResult = { ok: true; content: NewsletterContent } | { ok: false; field: string; message: string };

const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;
const oneLine = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, max + 1) : null;

// Alleen volledige https-adressen, zonder gebruikersnaam of wachtwoord.
export function safeHref(value: unknown): string | null {
  if (typeof value !== "string" || value.length > LIMITS.href) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
    return url.href;
  } catch {
    return null;
  }
}

class Invalid extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

function cleanRich(value: unknown, field: string): Rich {
  if (!Array.isArray(value) || value.length > LIMITS.runs) throw new Invalid(field, "Deze tekst is te lang of onvolledig.");
  const out: Rich = [];
  for (const item of value) {
    const v = (item ?? {}) as Record<string, unknown>;
    if (typeof v.text !== "string" || v.text.length > LIMITS.run) throw new Invalid(field, "Deze tekst is te lang.");
    // Regeleinden blijven (een nieuwe regel binnen een alinea); andere stuurtekens niet.
    const text = v.text.replace(/\r\n?/g, "\n").replace(CONTROL, " ");
    if (!text) continue;
    const run: Run = { text };
    if (v.bold === true) run.bold = true;
    if (v.italic === true) run.italic = true;
    if (v.href !== undefined && v.href !== null && v.href !== "") {
      const href = safeHref(v.href);
      if (!href) throw new Invalid(field, "Een koppeling moet een volledig webadres zijn dat met https:// begint.");
      run.href = href;
    }
    // Aaneengesloten stukjes met dezelfde opmaak samenvoegen: dezelfde inhoud geeft zo altijd dezelfde JSON (en hash).
    const last = out[out.length - 1];
    if (last && last.bold === run.bold && last.italic === run.italic && last.href === run.href) last.text += run.text;
    else out.push(run);
  }
  return out;
}

function cleanList(value: unknown, max: number, field: string) {
  if (!Array.isArray(value)) throw new Invalid(field, "Onvolledige inhoud.");
  if (value.length > max) throw new Invalid(field, `Hoogstens ${max} onderdelen.`);
  return value.map((v, i) => cleanRich(v, `${field}.${i}`));
}

function cleanField(value: unknown, max: number, field: string, label: string) {
  const text = oneLine(value ?? "", max);
  if (text === null) throw new Invalid(field, `${label}: ongeldige tekst.`);
  if (text.length > max) throw new Invalid(field, `${label} is te lang (hoogstens ${max} tekens).`);
  return text;
}

// Maakt van wat de browser stuurt een geldige inhoud, in een vaste volgorde (dezelfde inhoud = dezelfde hash).
export function cleanContent(value: unknown): CleanResult {
  try {
    const v = (value ?? {}) as Record<string, unknown>;
    if (typeof value !== "object" || Array.isArray(value)) throw new Invalid("inhoud", "Onvolledige inhoud.");
    const outlook = (v.outlook ?? {}) as Record<string, unknown>;
    const buttons = (v.buttons ?? {}) as Record<string, unknown>;
    if (!Array.isArray(v.images)) throw new Invalid("images", "Onvolledige inhoud.");
    if (v.images.length > LIMITS.images) throw new Invalid("images", `Hoogstens ${LIMITS.images} afbeeldingen per mail.`);
    const seen = new Set<number>();
    const images = v.images.map((item, i) => {
      const img = (item ?? {}) as Record<string, unknown>;
      const id = img.id;
      if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || seen.has(id)) throw new Invalid(`images.${i}`, "Onbekende afbeelding.");
      seen.add(id);
      return {
        id,
        caption: cleanField(img.caption, LIMITS.caption, `images.${i}.caption`, "Bijschrift"),
        alt: cleanField(img.alt, LIMITS.caption, `images.${i}.alt`, "Beschrijving van de afbeelding"),
      };
    });
    const content: NewsletterContent = {
      subject: cleanField(v.subject, LIMITS.subject, "subject", "Onderwerp"),
      preheader: cleanField(v.preheader, LIMITS.preheader, "preheader", "Voorvertoningstekst"),
      title: cleanField(v.title, LIMITS.title, "title", "Hoofdtitel"),
      subtitle: cleanField(v.subtitle, LIMITS.subtitle, "subtitle", "Subtitel"),
      greeting: cleanField(v.greeting, LIMITS.greeting, "greeting", "Aanhef"),
      blocks: cleanList(v.blocks, LIMITS.blocks, "blocks"),
      images,
      outlook: {
        title: cleanField(outlook.title, LIMITS.title, "outlook.title", "Kop van de vooruitblik"),
        blocks: cleanList(outlook.blocks ?? [], LIMITS.blocks, "outlook.blocks"),
      },
      buttons: { facebook: buttons.facebook === true, website: buttons.website === true },
      closing: cleanList(v.closing, LIMITS.closing, "closing"),
    };
    if (JSON.stringify(content).length > LIMITS.total) throw new Invalid("inhoud", "De mail is te lang.");
    return { ok: true, content };
  } catch (error) {
    if (error instanceof Invalid) return { ok: false, field: error.field, message: error.message };
    throw error;
  }
}

// Wat er minstens in een definitieve versie moet staan; null = in orde.
export function approvalProblem(content: NewsletterContent): string | null {
  if (!content.subject) return "Vul een onderwerp in.";
  if (!content.title) return "Vul een hoofdtitel in.";
  if (!content.blocks.some((b) => plainText(b).trim())) return "Schrijf minstens één tekstblok.";
  return null;
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Vingerafdruk van een (gecontroleerde) inhoud: zo ziet de server of de goedgekeurde versie nog ongewijzigd is.
export const contentHash = (content: NewsletterContent) => sha256Hex(JSON.stringify(content));

// Een goedkeuring geldt alleen voor precies de goedgekeurde inhoud: zelfde versienummer én zelfde vingerafdruk.
// Elke inhoudelijke wijziging verhoogt het versienummer (server/communicatie.ts), dus maakt de goedkeuring ongeldig.
export async function approvalValid(
  row: { version: number; approvedVersion: number | null; approvedHash: string | null },
  content: NewsletterContent,
) {
  return row.approvedVersion !== null && row.approvedVersion === row.version && row.approvedHash === (await contentHash(content));
}

// ---------- E-mailadressen en ontvangers ----------

const EMAIL = /^[^\s@<>()[\]",;:\\]+@[^\s@<>()[\]",;:\\]+\.[^\s@<>()[\]",;:\\]{2,}$/;
// Hoofdletters en spaties maken geen ander adres: " Ouder@Example.org " = "ouder@example.org".
export const normalizeEmail = (value: string) => value.normalize("NFC").replace(/\s+/g, "").toLowerCase();
export const validEmail = (value: string) => value.length <= 254 && EMAIL.test(value);

// geen_wijk: een Garageverkoopinschrijving zonder (zekere) wijk wacht op controle en krijgt geen wijkmail.
export type RecipientState = "ok" | "ongeldig" | "ontbreekt" | "uitgesloten" | "afgemeld" | "ontvangen" | "geen_wijk";
// registrationId en sender alleen bij de Garageverkoop: voor welke inschrijving het bericht is en via welke wijk het vertrekt.
export type RecipientRow = { email: string; registrations: number; state: RecipientState; registrationId?: number | null; sender?: string | null };
export type RecipientOverview = {
  registrations: number;
  unique: number;
  sendable: number;
  invalid: number;
  missing: number;
  excluded: number;
  unsubscribed: number;
  // Al verstuurd in een eerdere definitieve verzending van dezelfde mail (bv. na een gestopte verzending).
  received: number;
  merged: number;
  rows: RecipientRow[];
  // Alleen bij de Garageverkoop: inschrijvingen waarvan de wijk nog niet gekend is (overgeslagen).
  noWijk?: number;
};

// Eén bericht van een verzending. key = waarop samengevoegd wordt (standaard het adres: één mail per uniek adres); de
// Garageverkoop voegt samen per adres en wijk, of per inschrijving als de mail persoonlijke inschrijvingsgegevens bevat.
export type RecipientEntry = { email: string; key?: string; registrationId?: number | null; sender?: string | null; noWijk?: boolean };

// Eén mail per uniek adres: één ouder met drie inschrijvingen krijgt één mail. Ongeldige of ontbrekende adressen,
// uitgesloten adressen en de afmeldlijst worden gemarkeerd en overgeslagen.
export function collectRecipients(
  emails: string[],
  excluded: Iterable<string> = [],
  unsubscribed: Iterable<string> = [],
  received: Iterable<string> = [],
): RecipientOverview {
  return collectMessages(emails.map((email) => ({ email })), excluded, unsubscribed, received);
}

// Zoals collectRecipients, per bericht (sleutel). received = sleutels van berichten die al vertrokken in een eerdere
// definitieve verzending van dezelfde mail. Een rij krijgt registrationId en sender alleen als het bericht ze heeft.
export function collectMessages(
  entries: RecipientEntry[],
  excluded: Iterable<string> = [],
  unsubscribed: Iterable<string> = [],
  received: Iterable<string> = [],
): RecipientOverview {
  const out = new Set(excluded);
  const off = new Set(unsubscribed);
  const done = new Set(received);
  const byKey = new Map<string, RecipientRow>();
  let garage = false;
  for (const entry of entries) {
    const email = normalizeEmail(entry.email ?? "");
    const key = entry.key ?? email;
    const row = byKey.get(key);
    if (row) {
      row.registrations++;
      continue;
    }
    const state: RecipientState = !email
      ? "ontbreekt"
      : !validEmail(email)
        ? "ongeldig"
        : entry.noWijk
          ? "geen_wijk"
          : off.has(email)
            ? "afgemeld"
            : out.has(email)
              ? "uitgesloten"
              : done.has(key)
                ? "ontvangen"
                : "ok";
    const extra = entry.registrationId !== undefined || entry.sender !== undefined;
    if (extra || entry.noWijk !== undefined) garage = true;
    byKey.set(key, { email, registrations: 1, state, ...(extra ? { registrationId: entry.registrationId ?? null, sender: entry.sender ?? null } : {}) });
  }
  const rows = [...byKey.values()].sort((a, b) => a.email.localeCompare(b.email) || (a.registrationId ?? 0) - (b.registrationId ?? 0));
  const count = (state: RecipientState) => rows.filter((r) => r.state === state).length;
  return {
    registrations: entries.length,
    unique: rows.length,
    sendable: count("ok"),
    invalid: count("ongeldig"),
    missing: count("ontbreekt"),
    excluded: count("uitgesloten"),
    unsubscribed: count("afgemeld"),
    received: count("ontvangen"),
    merged: entries.length - rows.length,
    rows,
    ...(garage ? { noWijk: count("geen_wijk") } : {}),
  };
}

// Testadressen: alleen geldige, ontdubbeld, hoogstens drie. null = ongeldige invoer.
export function cleanTestRecipients(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_TEST_RECIPIENTS) return null;
  const list = value.map((v) => (typeof v === "string" ? normalizeEmail(v) : ""));
  if (list.some((e) => !validEmail(e))) return null;
  return [...new Set(list)];
}

// ---------- Afbeeldingen ----------

export type ImageType = "image/jpeg" | "image/png" | "image/webp";
export const IMAGE_EXTENSIONS: Record<ImageType, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
// Origineel: zoals de beheerder het kiest. E-mailversie: in de browser verkleind (lange zijde ~1200 px, JPEG ~0,85).
export const ORIGINAL_MAX_BYTES = 15 * 1024 * 1024;
export const MAIL_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const MAIL_IMAGE_SIDE = 1200;

// Bestandstype uit de eerste bytes (de naam of het opgegeven type telt niet).
export function sniffImage(bytes: Uint8Array): ImageType | null {
  const at = (i: number, ...values: number[]) => values.every((v, j) => bytes[i + j] === v);
  if (bytes.length < 16) return null;
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

// ---------- Evenementen ----------

// "sinterklaas-2026" → { key: "sinterklaas", year: 2026 }; zonder jaartal: het jaar van vandaag.
export function eventParts(eventId: string, fallbackYear = new Date().getFullYear()) {
  const match = /^(.+)-(\d{4})$/.exec(eventId);
  return match ? { key: match[1], year: Number(match[2]) } : { key: eventId, year: fallbackYear };
}

export const validEventId = (value: unknown): value is string => typeof value === "string" && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value) && value.length <= 60;
