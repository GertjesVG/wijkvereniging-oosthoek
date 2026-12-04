/**
 * Oosthoek — Automatische bevestigingsmails (en evenementmails)
 * Google Apps Script-project. Dezelfde code draait in het BESTAANDE project van vzwoosthoek@gmail.com (de centrale
 * verbinding) en, als een andere wijk zelf wil versturen, in een eigen project van die wijk (Garageverkoop, december 2026).
 * Het script haalt elke 5 minuten de wachtende mails op bij de website (Cloudflare, server/mail.ts en
 * server/communicatie.ts), verstuurt ze met MailApp vanaf het eigen account en meldt het resultaat terug. Elke verbinding
 * krijgt uitsluitend haar eigen berichten: Oosthoek de Sinterklaasmails en de Garageverkoopmails van Oosthoek, een andere
 * wijk alleen de Garageverkoopmails van die wijk. Het script heeft geen webapp en neemt zelf geen verzoeken aan: het kan
 * dus niet als open mailrelais misbruikt worden.
 *
 * WAT GERT DOET BIJ EEN NIEUWE VERSIE VAN DEZE CODE (Oosthoek, vzwoosthoek@gmail.com) — niet dringend: de website werkt
 * ook met de vorige versie; deze versie meldt daarnaast het dagquotum en het account in Garageverkoop › Communicatie › E-mailverbinding:
 *   1. Open script.google.com met vzwoosthoek@gmail.com en open het bestaande project.
 *   2. Vervang de volledige inhoud van Code.gs door deze code en klik op Opslaan.
 *   3. VERPLICHT, meteen na het opslaan: kies bovenaan de functie verwerkWachtrij en klik één keer op Uitvoeren. Google
 *      vraagt één extra toestemming (het e-mailadres van het account zien, om het in het beheer te tonen); bevestig die.
 *      Zonder deze stap weigert Google de tijdtrigger en vertrekt er GEEN enkele mail meer, ook geen Sinterklaasmail.
 *      Controle: na 5 minuten staat Oosthoek in Garageverkoop › Communicatie › E-mailverbinding op "Verbonden".
 *   4. installeerTrigger alleen uitvoeren als er nog geen tijdtrigger is (Triggers, klokpictogram links). Er moet
 *      precies één trigger zijn: verwerkWachtrij, elke 5 minuten.
 * De scripteigenschappen blijven ongewijzigd.
 *
 * EEN ANDERE WIJK KOPPELEN (bv. Hemelrijk; de wijk doet dit zelf, met haar eigen Gmail-account):
 *   1. In het beheer: Garageverkoop › Communicatie › E-mailverbinding › "Koppelsleutel maken". De sleutel verschijnt één
 *      keer: kopieer hem meteen (hij wordt nergens bewaard; kwijt = een nieuwe maken).
 *   2. Ga met het Gmail-account van de wijk naar script.google.com en maak een nieuw project.
 *   3. Plak deze volledige code in Code.gs en klik op Opslaan.
 *   4. Projectinstellingen (tandwiel) → Scripteigenschappen → toevoegen:
 *        BACKEND_BASE_URL: https://wijkvereniging-oosthoek.pages.dev
 *        MAIL_API_TOKEN: de koppelsleutel uit stap 1
 *   5. Kies bovenaan verwerkWachtrij en klik één keer op Uitvoeren; geef de gevraagde toestemming (mail versturen als
 *      jezelf, externe verbinding, je e-mailadres zien).
 *   6. Kies installeerTrigger en klik één keer op Uitvoeren.
 *   Binnen 5 minuten staat de verbinding in het beheer op "Verbonden". Stuur dan een testmail vanuit het beheer.
 *   Zolang de wijk niet verbonden is, wachten haar mails veilig; ze vertrekken nooit via Oosthoek.
 *
 * Scripteigenschappen (Projectinstellingen → Scripteigenschappen), nooit in deze code:
 *   BACKEND_BASE_URL: https://wijkvereniging-oosthoek.pages.dev
 *   MAIL_API_TOKEN: Oosthoek: hetzelfde geheim als MAIL_API_TOKEN in Cloudflare (minstens 32 tekens);
 *                   een andere wijk: de koppelsleutel uit het beheer.
 * Eenmalig: functie installeerTrigger uitvoeren. Die verwijdert eerst alle bestaande triggers van dit project,
 * zodat er altijd precies één tijdtrigger is.
 *
 * Gratis Gmail-account: MailApp mag ongeveer 100 ontvangers per dag; wat niet past, blijft wachten tot de volgende dag.
 * Per uitvoering hoogstens MAX_PER_RUN mails samen: eerst de bevestigingsmails, dan met wat overblijft (ook van het
 * dagquotum) de evenementmails. Elk bericht gaat naar één ontvanger (nooit cc of bcc). Is het dagquotum op, dan meldt het
 * script alleen dat (de website toont "quotum bereikt") en haalt het niets op.
 * MailApp geeft geen bericht-ID terug: de website bewaart de eigen verzendsleutel en het tijdstip, en toont "Door Gmail
 * aanvaard" (niet "afgeleverd").
 * (Bestandsextensie .js zoals bij clasp; in de Apps Script-editor heet het bestand Code.gs.)
 */

var MAX_PER_RUN = 20;
var SENT_PREFIX = 'verstuurd:';
var KEEP_DAYS = 60;

function verwerkWachtrij() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // vorige uitvoering loopt nog
  try {
    var props = PropertiesService.getScriptProperties();
    var base = String(props.getProperty('BACKEND_BASE_URL') || '').replace(/\/+$/, '');
    var sleutel = String(props.getProperty('MAIL_API_TOKEN') || '');
    if (!/^https:\/\/[^/]+$/.test(base) || sleutel.length < 32)
      throw new Error('Scripteigenschap BACKEND_BASE_URL of MAIL_API_TOKEN ontbreekt of is ongeldig.');
    var quota = MailApp.getRemainingDailyQuota();
    if (quota < 1) {
      // Dagquotum op: alleen melden (max 0), niets ophalen.
      call_(base, sleutel, '/api/mail/nieuwsbrief/wachtrij', { max: 0, quota: 0, account: account_() }, [400, 404, 503]);
      return;
    }
    // 1. Bevestigingsmails van inschrijvingen (zoals voordien).
    var reply = call_(base, sleutel, '/api/mail/wachtrij', { max: Math.min(MAX_PER_RUN, quota) });
    var jobs = reply && reply.jobs ? reply.jobs : [];
    var results = [];
    for (var i = 0; i < jobs.length; i++) results.push(send_(props, jobs[i]));
    if (results.length) call_(base, sleutel, '/api/mail/resultaat', { results: results });
    // 2. Evenementmails met het resterende quotum van deze uitvoering en van vandaag.
    var rest = Math.min(MAX_PER_RUN - jobs.length, MailApp.getRemainingDailyQuota());
    if (rest > 0) verwerkEvenementmails_(props, base, sleutel, rest);
    cleanUp_(props);
  } finally {
    lock.releaseLock();
  }
}

// Verstuurt één mail, tenzij dit bericht-id al verstuurd is (bv. als de terugmelding eerder mislukte).
function send_(props, job) {
  var result = { outboxId: job.outboxId, generation: job.generation, ok: true };
  var key = SENT_PREFIX + job.id;
  if (props.getProperty(key)) return result;
  try {
    if (!job.to || !job.subject || !job.html || !job.text) throw new Error('Onvolledige mail van de website.');
    MailApp.sendEmail({ to: job.to, subject: job.subject, body: job.text, htmlBody: job.html, name: job.fromName });
    props.setProperty(key, new Date().toISOString());
  } catch (e) {
    result.ok = false;
    result.error = String((e && e.message) || e).slice(0, 300);
  }
  return result;
}

// Evenementmails (server/communicatie.ts): HTML met ingebedde afbeeldingen (Content-ID) en een tekstversie. MailApp
// maakt zelf de juiste opbouw: multipart/alternative met tekst en multipart/related (HTML + afbeeldingen).
function verwerkEvenementmails_(props, base, sleutel, max) {
  // 404 of 503: de website heeft de evenementmails nog niet (oudere publicatie of migratie 0017 ontbreekt). Dan stil
  // overslaan, zodat de bevestigingsmails gewoon blijven werken en er geen foutmelding per 5 minuten komt.
  // quota en account: alleen om te tonen in Garageverkoop › E-mailverbindingen.
  var reply = call_(base, sleutel, '/api/mail/nieuwsbrief/wachtrij', { max: max, quota: MailApp.getRemainingDailyQuota(), account: account_() }, [404, 503]);
  var jobs = reply && reply.jobs ? reply.jobs : [];
  if (!jobs.length) return;
  var cache = {}; // afbeeldingen één keer per uitvoering ophalen
  var results = [];
  for (var i = 0; i < jobs.length; i++) results.push(sendNewsletter_(props, base, sleutel, jobs[i], cache));
  call_(base, sleutel, '/api/mail/nieuwsbrief/resultaat', { results: results, quota: MailApp.getRemainingDailyQuota() });
}

// Het Gmail-account van dit project (alleen om te tonen in het beheer). Lukt het niet, dan gewoon niets.
function account_() {
  try {
    return Session.getEffectiveUser().getEmail() || null;
  } catch (e) {
    return null;
  }
}

function sendNewsletter_(props, base, sleutel, job, cache) {
  var result = { recipientId: job.recipientId, generation: job.generation, ok: true };
  var key = SENT_PREFIX + job.id;
  var sent = props.getProperty(key);
  // Al verstuurd (de terugmelding ging eerder verloren): niet opnieuw, wel opnieuw melden met het oorspronkelijke tijdstip.
  if (sent) {
    result.at = sent;
    return result;
  }
  try {
    if (!job.to || !job.subject || !job.html || !job.text) throw new Error('Onvolledige mail van de website.');
    var inline = {};
    for (var i = 0; i < (job.images || []).length; i++) {
      var img = job.images[i];
      inline[img.cid] = image_(base, sleutel, img, cache);
    }
    MailApp.sendEmail({ to: job.to, subject: job.subject, body: job.text, htmlBody: job.html, name: job.fromName, inlineImages: inline });
  } catch (e) {
    result.ok = false;
    result.error = String((e && e.message) || e).slice(0, 300);
    return result;
  }
  // Verstuurd. Een fout bij het onthouden mag dit nooit als "mislukt" melden: dan zou "opnieuw proberen" een tweede
  // mail sturen. De website registreert de sleutel als aanvaard; het geheugen hier is een extra vangnet.
  var at = new Date().toISOString();
  result.at = at;
  try {
    props.setProperty(key, at);
  } catch (e) {}
  return result;
}

// Haalt een afbeelding op bij de eigen website (nooit bij een ander adres): het logo openbaar, de foto's met het
// gedeelde geheim. Met bestandsnaam en type, zodat de bijlage in elk mailprogramma klopt.
function image_(base, sleutel, img, cache) {
  if (cache[img.path]) return cache[img.path];
  if (!/^\/[A-Za-z0-9._~%\/-]+$/.test(img.path)) throw new Error('Ongeldig afbeeldingspad.');
  var response = UrlFetchApp.fetch(base + img.path, {
    method: 'get',
    headers: img.bearer ? { Authorization: 'Bearer ' + sleutel } : {},
    muteHttpExceptions: true,
    followRedirects: false,
  });
  if (response.getResponseCode() !== 200) throw new Error('Afbeelding niet beschikbaar (HTTP ' + response.getResponseCode() + ').');
  var blob = response.getBlob().setName(img.name).setContentType(img.type);
  cache[img.path] = blob;
  return blob;
}

function call_(base, sleutel, path, body, skipCodes) {
  var response = UrlFetchApp.fetch(base + path, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + sleutel },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
    followRedirects: false,
  });
  var code = response.getResponseCode();
  if (skipCodes && skipCodes.indexOf(code) >= 0) return null;
  // Alleen de statuscode in de foutmelding: het antwoord kan persoonsgegevens bevatten.
  if (code !== 200) throw new Error('Website antwoordde HTTP ' + code + ' op ' + path + '.');
  return JSON.parse(response.getContentText());
}

// Vergeet verstuurde bericht-id's na KEEP_DAYS dagen (scripteigenschappen hebben een beperkte opslag).
function cleanUp_(props) {
  var all = props.getProperties();
  var limit = Date.now() - KEEP_DAYS * 24 * 3600 * 1000;
  for (var key in all) {
    if (key.indexOf(SENT_PREFIX) === 0 && Date.parse(all[key]) < limit) props.deleteProperty(key);
  }
}

function installeerTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) ScriptApp.deleteTrigger(triggers[i]);
  ScriptApp.newTrigger('verwerkWachtrij').timeBased().everyMinutes(5).create();
}
