// Uitnodigingsmail van het gebruikersbeheer (server/uitnodiging.ts): zelfde huisstijl, logo en mailregels als de
// evenementmails (src/communicatie/opmaak.ts). Bevat de eenmalige activatiecode, nooit een wachtwoord: dat maakt het
// systeem pas bij het activeren en toont het alleen aan de gebruiker zelf.
import { event } from "../content/event.ts";
import type { AccessLine } from "../garage/regels.ts";
import { C, LOGO, SANS, SERIF, button, escapeHtml, spacer, textHtml, type InlineImage } from "./opmaak.ts";

export type InvitationMail = {
  name: string;
  email: string;
  roleLabel: string;
  // null = hoofdbeheerder (geen eigen wijk).
  wijk: string | null;
  access: AccessLine[];
  // Zoals getoond: "ABCD-EFGH-JKLM".
  code: string;
  expiresAt: string;
  // Adres van de website, zonder schuine streep op het einde.
  base: string;
  // Al geactiveerd account dat een nieuwe code krijgt (toegang herstellen).
  reset: boolean;
};

export const activationLink = (base: string, code: string) => `${base}/beheer/?code=${encodeURIComponent(code.replace(/-/g, ""))}#activeren`;

// "dinsdag 3 december 2026 om 14:05" (Belgische tijd).
export function brusselsDateTime(iso: string) {
  const d = new Date(iso);
  const day = new Intl.DateTimeFormat("nl-BE", { timeZone: "Europe/Brussels", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("nl-BE", { timeZone: "Europe/Brussels", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return `${day} om ${time}`;
}

export function renderInvitation(m: InvitationMail): { subject: string; html: string; text: string; inline: InlineImage[] } {
  const org = event.organisation;
  const link = activationLink(m.base, m.code);
  const loginUrl = `${m.base}/beheer/`;
  const until = brusselsDateTime(m.expiresAt);
  const wijk = m.wijk ?? "VZW Wijkvereniging Oosthoek";
  const subject = m.reset
    ? "Nieuwe activatiecode voor je account in het beheer van Wijkvereniging Oosthoek"
    : "Uitnodiging: je account in het beheer van Wijkvereniging Oosthoek";
  const intro = m.reset
    ? "Er is een nieuwe activatiecode voor je persoonlijke account in de beheeromgeving van de website van VZW Wijkvereniging Oosthoek. Daarmee stel je je toegang opnieuw in; je vorige wachtwoord en eerdere codes werken daarna niet meer."
    : "Er is een persoonlijk account voor je aangemaakt in de beheeromgeving van de website van VZW Wijkvereniging Oosthoek. Fijn dat je meehelpt!";
  const body = `font-family:${SANS};font-size:16px;line-height:26px;color:${C.ink};`;
  const small = `font-family:${SANS};font-size:14px;line-height:22px;color:${C.muted};`;
  const accessRows = m.access
    .map(
      (a) =>
        `<tr><td style="padding:4px 0;${body}"><strong style="color:${a.level === "geen" ? C.muted : C.dark};">${escapeHtml(a.event)}</strong> ${escapeHtml(a.text)}</td></tr>`,
    )
    .join("");
  const steps = [
    "Klik op de knop <strong>Mijn account activeren</strong>. De code staat dan al ingevuld; klik op <strong>Activeren</strong>.",
    "Je krijgt één keer je persoonlijke wachtwoord te zien. Kopieer en bewaar het meteen, bijvoorbeeld in je wachtwoordbeheerder of laat je browser het onthouden.",
    `Daarna meld je je aan op <a href="${escapeHtml(loginUrl)}" style="color:${C.green};text-decoration:underline;">${escapeHtml(loginUrl)}</a>: kies <strong>Persoonlijk account</strong> en vul je e-mailadres (${escapeHtml(m.email)}) en dat wachtwoord in.`,
  ];

  const rows = [
    `<tr><td><table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr><td width="50%" height="6" bgcolor="${C.green}" style="font-size:0;line-height:0;background-color:${C.green};">&nbsp;</td><td width="50%" height="6" bgcolor="${C.yellow}" style="font-size:0;line-height:0;background-color:${C.yellow};">&nbsp;</td></tr></table></td></tr>`,
    `<tr><td class="pad" style="padding:22px 40px 20px 40px;border-bottom:1px solid ${C.line};">
<table role="presentation" border="0" cellspacing="0" cellpadding="0"><tr><td width="56" valign="middle"><img src="cid:${LOGO.cid}" width="56" height="61" alt="Logo van VZW Wijkvereniging Oosthoek" style="display:block;border:0;width:56px;height:61px;"></td>
<td valign="middle" style="padding-left:12px;font-family:${SANS};color:${C.dark};"><span style="font-family:${SERIF};font-size:26px;line-height:30px;font-weight:bold;color:${C.dark};">Oosthoek</span><br><span style="font-size:11px;line-height:16px;letter-spacing:1.4px;color:${C.muted};">VZW WIJKVERENIGING &middot; BEERSE</span></td></tr></table>
</td></tr>`,
    `<tr><td class="pad" style="padding:30px 40px 22px 40px;">
<p style="margin:0 0 12px 0;font-family:${SANS};font-size:12px;line-height:17px;font-weight:bold;letter-spacing:1.6px;color:${C.green};">${m.reset ? "NIEUWE ACTIVATIECODE" : "UITNODIGING BEHEEROMGEVING"}</p>
<h1 class="titel" style="margin:0;font-family:${SERIF};font-size:38px;line-height:44px;font-weight:bold;color:${C.dark};">Welkom, ${textHtml(m.name)}!</h1>
<table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin-top:14px;"><tr><td width="120" height="5" bgcolor="${C.yellow}" style="font-size:0;line-height:0;background-color:${C.yellow};">&nbsp;</td></tr></table>
<p style="margin:18px 0 0 0;${body}">${escapeHtml(intro)}</p>
</td></tr>`,
    `<tr><td class="pad" style="padding:0 40px 26px 40px;">
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr><td bgcolor="${C.soft}" style="background-color:${C.soft};border-left:5px solid ${C.yellow};padding:18px 22px;">
<h2 style="margin:0 0 8px 0;font-family:${SERIF};font-size:22px;line-height:28px;font-weight:bold;color:${C.dark};">Jouw toegang</h2>
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0">
<tr><td style="padding:4px 0;${body}"><strong style="color:${C.dark};">Wijkvereniging:</strong> ${escapeHtml(wijk)}</td></tr>
<tr><td style="padding:4px 0;${body}"><strong style="color:${C.dark};">Rol:</strong> ${escapeHtml(m.roleLabel)}</td></tr>
${accessRows}
</table></td></tr></table></td></tr>`,
    button("Mijn account activeren", link, C.green),
    `<tr><td class="pad" style="padding:8px 40px 26px 40px;">
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"><tr><td align="center" style="border:2px dashed ${C.green};border-radius:6px;padding:16px 12px;">
<p style="margin:0 0 6px 0;${small}">Je eenmalige activatiecode</p>
<p style="margin:0 0 6px 0;font-family:Consolas,'Courier New',monospace;font-size:26px;line-height:32px;font-weight:bold;letter-spacing:3px;color:${C.dark};">${escapeHtml(m.code)}</p>
<p style="margin:0;${small}">Geldig tot ${escapeHtml(until)} (72 uur) en maar één keer te gebruiken.</p>
</td></tr></table></td></tr>`,
    `<tr><td class="pad" style="padding:0 40px 8px 40px;${body}">
<h2 style="margin:0 0 10px 0;font-family:${SERIF};font-size:22px;line-height:28px;font-weight:bold;color:${C.dark};">Zo activeer je je account</h2>
<ol style="margin:0 0 0 22px;padding:0;">${steps.map((s) => `<li style="margin:0 0 10px 0;">${s}</li>`).join("")}</ol>
<p style="margin:6px 0 0 0;${small}">Werkt de knop niet? Ga naar <a href="${escapeHtml(`${m.base}/beheer/#activeren`)}" style="color:${C.green};text-decoration:underline;">${escapeHtml(`${m.base}/beheer/#activeren`)}</a> en typ de code hierboven.</p>
</td></tr>`,
    `<tr><td class="pad" style="padding:18px 40px 30px 40px;${small}">
<p style="margin:0 0 10px 0;"><strong style="color:${C.dark};">Veilig:</strong> we sturen nooit een wachtwoord per e-mail en vragen er ook nooit een. Geef de code aan niemand door. Is ze vervallen, vraag dan een nieuwe uitnodiging aan de hoofdbeheerder.</p>
<p style="margin:0;">Verwachtte je deze mail niet? Dan mag je ze gewoon negeren; zonder activatie gebeurt er niets.</p>
</td></tr>`,
    spacer(5, C.yellow),
    `<tr><td class="pad" bgcolor="${C.dark}" style="padding:22px 40px 24px 40px;background-color:${C.dark};font-family:${SANS};font-size:13px;line-height:20px;color:#e6ece4;">
<p style="margin:0 0 6px 0;font-weight:bold;color:#ffffff;">${escapeHtml(org.name)}</p>
<p style="margin:0 0 10px 0;">Zetel: ${escapeHtml(org.address)}<br>Ondernemingsnummer: ${escapeHtml(org.enterprise)} &middot; ${escapeHtml(org.register)}<br><a href="mailto:${escapeHtml(org.email)}" style="color:#ffffff;text-decoration:underline;">${escapeHtml(org.email)}</a></p>
<p style="margin:0;">Je ontvangt deze mail omdat een beheerder van de vereniging een account voor je aanmaakte.</p>
</td></tr>`,
  ];

  const html = `<!doctype html>
<html lang="nl-BE" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(subject)}</title>
<!--[if mso]><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><![endif]-->
<style type="text/css">
body{margin:0;padding:0;}
@media only screen and (max-width:620px){
.buiten{padding:0 !important;}
.pad{padding-left:20px !important;padding-right:20px !important;}
.titel{font-size:30px !important;line-height:36px !important;}
}
</style></head>
<body style="margin:0;padding:0;background-color:${C.outer};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;color:${C.outer};">Activeer je account in het beheer van de website; je code is 72 uur geldig.${"&#8199;&#847;".repeat(40)}</div>
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${C.outer}" style="background-color:${C.outer};"><tr><td class="buiten" align="center" style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="600" align="center" border="0" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" bgcolor="${C.paper}" style="width:100%;max-width:600px;background-color:${C.paper};">
${rows.join("\n")}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>
`;

  const text = [
    `Welkom, ${m.name}!`,
    "",
    m.reset
      ? "Er is een nieuwe activatiecode voor je persoonlijke account in de beheeromgeving van de website van VZW Wijkvereniging Oosthoek. Je vorige wachtwoord en eerdere codes werken daarna niet meer."
      : "Er is een persoonlijk account voor je aangemaakt in de beheeromgeving van de website van VZW Wijkvereniging Oosthoek. Fijn dat je meehelpt!",
    "",
    "JOUW TOEGANG",
    `Wijkvereniging: ${wijk}`,
    `Rol: ${m.roleLabel}`,
    ...m.access.map((a) => `${a.event} ${a.text}`),
    "",
    `Mijn account activeren: ${link}`,
    "",
    `Je eenmalige activatiecode: ${m.code}`,
    `Geldig tot ${until} (72 uur) en maar één keer te gebruiken.`,
    "",
    "ZO ACTIVEER JE JE ACCOUNT",
    "1. Open de link hierboven. De code staat dan al ingevuld; klik op Activeren.",
    "2. Je krijgt één keer je persoonlijke wachtwoord te zien. Kopieer en bewaar het meteen, bijvoorbeeld in je wachtwoordbeheerder of laat je browser het onthouden.",
    `3. Daarna meld je je aan op ${loginUrl}: kies Persoonlijk account en vul je e-mailadres (${m.email}) en dat wachtwoord in.`,
    `Werkt de link niet? Ga naar ${m.base}/beheer/#activeren en typ de code.`,
    "",
    "Veilig: we sturen nooit een wachtwoord per e-mail en vragen er ook nooit een. Geef de code aan niemand door. Is ze vervallen, vraag dan een nieuwe uitnodiging aan de hoofdbeheerder.",
    "Verwachtte je deze mail niet? Dan mag je ze gewoon negeren; zonder activatie gebeurt er niets.",
    "",
    "--",
    org.name,
    `Zetel: ${org.address}`,
    `Ondernemingsnummer: ${org.enterprise} · ${org.register}`,
    org.email,
    "",
  ].join("\n");

  return { subject, html, text, inline: [{ cid: LOGO.cid, kind: "logo", name: LOGO.name, type: LOGO.type, bytes: LOGO.bytes }] };
}
