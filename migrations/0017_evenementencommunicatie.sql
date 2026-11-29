-- Evenementencommunicatie: evenementmails samenstellen, testen, goedkeuren, plannen en versturen naar de ingeschreven
-- deelnemers (server/communicatie.ts, src/communicatie/). Versturen gebeurt door het bestaande Apps Script (mail/apps-script.js).
-- Alleen toevoegingen; bestaande tabellen en rijen blijven ongewijzigd. Tijdstippen in UTC (toISOString), zoals elders.

-- Eén evenementmail. event_id zoals in events ("sinterklaas-2026"); event_key + year maken dupliceren naar een ander jaar
-- eenvoudig. content = gecontroleerde JSON (src/communicatie/inhoud.ts); version stijgt bij elke inhoudelijke wijziging.
-- Goedkeuring geldt alleen zolang version = approved_version én de hash van content = approved_hash.
CREATE TABLE comm_newsletters (
  id INTEGER PRIMARY KEY,
  event_id TEXT NOT NULL,
  event_key TEXT NOT NULL,
  year INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('inschrijvingsbevestiging', 'herinnering', 'mededeling', 'wijziging', 'bedankmail')),
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'concept' CHECK (status IN ('concept', 'goedgekeurd', 'gepland', 'bezig', 'verzonden', 'geannuleerd')),
  approved_version INTEGER,
  approved_hash TEXT,
  approved_at TEXT,
  approved_snapshot_id INTEGER,
  -- 1 = na afloop van het evenement automatisch versturen (alleen met een geldige goedkeuring).
  auto_after_event INTEGER NOT NULL DEFAULT 0 CHECK (auto_after_event IN (0, 1)),
  -- Moment "na afloop" voor evenementen zonder evenementjaar (Sinterklaas volgt event_years.closing).
  auto_at TEXT,
  scheduled_at TEXT,
  duplicated_from INTEGER REFERENCES comm_newsletters (id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX comm_newsletters_event ON comm_newsletters (event_id, year);

-- Onveranderlijke kopie van elke goedgekeurde versie: wat verstuurd wordt, is precies wat goedgekeurd werd.
CREATE TABLE comm_snapshots (
  id INTEGER PRIMARY KEY,
  newsletter_id INTEGER NOT NULL REFERENCES comm_newsletters (id),
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  message_bytes INTEGER NOT NULL,
  approved_at TEXT NOT NULL,
  UNIQUE (newsletter_id, version)
);
CREATE TRIGGER comm_snapshots_no_update BEFORE UPDATE ON comm_snapshots BEGIN SELECT RAISE(ABORT, 'snapshot is onveranderlijk'); END;
CREATE TRIGGER comm_snapshots_no_delete BEFORE DELETE ON comm_snapshots BEGIN SELECT RAISE(ABORT, 'snapshot is onveranderlijk'); END;

-- Afbeeldingen in Workers KV (binding MEDIA, server/opslag.ts): het origineel ongewijzigd en de e-mailversie (in de browser
-- verkleind, zonder EXIF). Sleutels zijn per upload uniek. Nooit openbaar: alleen via het beheer of het Bearer-endpoint
-- van het Apps Script. newsletter_id = de mail waarvoor de afbeelding opgeladen werd (een kopie mag ze hergebruiken).
CREATE TABLE comm_images (
  id INTEGER PRIMARY KEY,
  event_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  newsletter_id INTEGER REFERENCES comm_newsletters (id),
  name TEXT,
  original_key TEXT NOT NULL UNIQUE,
  original_type TEXT NOT NULL,
  original_bytes INTEGER NOT NULL,
  original_sha256 TEXT NOT NULL,
  mail_key TEXT NOT NULL UNIQUE,
  mail_type TEXT NOT NULL,
  mail_bytes INTEGER NOT NULL,
  mail_sha256 TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX comm_images_event ON comm_images (event_id, year);

-- Een verzendactie: een testmail (kind 'test') of de definitieve verzending (kind 'definitief'). content = de verstuurde
-- inhoud (bij 'definitief' een kopie van de snapshot). Per goedgekeurde versie hoogstens één definitieve actie (index
-- hieronder); idempotency_key komt van de browser (dubbelklik) of van de server (gepland/automatisch).
CREATE TABLE comm_sends (
  id INTEGER PRIMARY KEY,
  newsletter_id INTEGER NOT NULL REFERENCES comm_newsletters (id),
  snapshot_id INTEGER REFERENCES comm_snapshots (id),
  kind TEXT NOT NULL CHECK (kind IN ('test', 'definitief')),
  mode TEXT NOT NULL CHECK (mode IN ('test', 'nu', 'gepland', 'automatisch')),
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'bezig' CHECK (status IN ('bezig', 'klaar', 'geannuleerd')),
  send_after TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  CHECK (kind = 'test' OR snapshot_id IS NOT NULL)
);
CREATE UNIQUE INDEX comm_sends_one_final ON comm_sends (snapshot_id) WHERE kind = 'definitief';
CREATE INDEX comm_sends_newsletter ON comm_sends (newsletter_id);

-- Eén rij per uniek (genormaliseerd) adres per verzendactie; elk bericht gaat naar één ontvanger, nooit cc/bcc.
-- status: wachtend → in_verwerking (geclaimd met lease) → aanvaard (door Gmail aanvaard) of mislukt (bevestigde fout).
-- Een verlopen lease zonder terugmelding wordt 'onzeker' en wordt nooit automatisch opnieuw verstuurd.
-- send_key = de verzendsleutel die het script onthoudt; provider_message_id blijft NULL: MailApp geeft geen bericht-ID.
CREATE TABLE comm_recipients (
  id INTEGER PRIMARY KEY,
  send_id INTEGER NOT NULL REFERENCES comm_sends (id),
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'wachtend' CHECK (status IN ('wachtend', 'in_verwerking', 'aanvaard', 'mislukt', 'onzeker', 'overgeslagen')),
  reason TEXT,
  generation INTEGER NOT NULL DEFAULT 1,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT,
  send_key TEXT,
  accepted_at TEXT,
  provider_message_id TEXT,
  error TEXT,
  updated_at TEXT NOT NULL
);
-- Na het wissen van de persoonsgegevens staan er meerdere '[gewist]' in één actie.
CREATE UNIQUE INDEX comm_recipients_unique ON comm_recipients (send_id, email) WHERE email <> '[gewist]';
CREATE INDEX comm_recipients_due ON comm_recipients (status, send_id);

-- Adressen die het bestuur voor één mail uitsloot.
CREATE TABLE comm_exclusions (
  id INTEGER PRIMARY KEY,
  newsletter_id INTEGER NOT NULL REFERENCES comm_newsletters (id),
  email TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX comm_exclusions_unique ON comm_exclusions (newsletter_id, email) WHERE email <> '[gewist]';

-- Afmeldlijst: adressen die geen evenementmails meer willen (antwoord "afmelden"). Alleen het adres en de datum.
CREATE TABLE comm_unsubscribes (
  email TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);

-- Instellingen van de module, bv. de testadressen (JSON-lijst).
CREATE TABLE comm_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO comm_settings (key, value, updated_at) VALUES ('test_recipients', '["gert.vg1984@gmail.com"]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Logboek van de handelingen (zonder e-mailadressen).
CREATE TABLE comm_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  newsletter_id INTEGER,
  send_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX comm_log_newsletter ON comm_log (newsletter_id, at);

-- Concept "Bedankmail Sinterklaas 2026" (tekst van het bestuur, 28 november 2026). De groepsfoto voegt het bestuur toe
-- in het beheer: een afbeelding kan niet in een migratie.
INSERT INTO comm_newsletters (event_id, event_key, year, kind, name, content) VALUES ('sinterklaas-2026', 'sinterklaas', 2026, 'bedankmail',
  'Bedankmail Sinterklaas 2026',
  '{"subject":"Bedankt voor de fantastische Sinterklaasdag in Oosthoek!","preheader":"Dankjewel voor de ongeziene opkomst bij onze Sinterklaaskleurwedstrijd. Samen kijken we uit naar 2027.","title":"Een enorme DANK U WEL!","subtitle":"Wat een fantastische Sinterklaasdag in onze wijk.","greeting":"Beste ouders,","blocks":[[{"text":"Namens het voltallige bestuur en alle vrijwilligers van VZW Wijkvereniging Oosthoek willen wij jullie van harte bedanken voor de ongeziene, massale opkomst tijdens onze Sinterklaaskleurwedstrijd."}],[{"text":"Alle prachtige kleurplaten, de blije gezichtjes en jullie enthousiasme hebben van deze dag iets bijzonders gemaakt. Het doet ons enorm veel plezier om te zien hoe onze wijk samenkomt en hoe jong en oud samen genieten."}],[{"text":"De ingekleurde kleurplaten tonen we binnenkort zonder naam, leeftijd of andere gegevens in onze online Kleurplatengalerij. Liever niet dat de tekening van je kind erbij staat? Antwoord gewoon op deze mail, dan halen we ze meteen weg."}],[{"text":"Dankjewel aan alle kinderen, ouders, vrijwilligers en iedereen die deze fantastische dag mee mogelijk heeft gemaakt."}],[{"text":"Dit maakt ons supertrots en enorm blij!","bold":true}]],"images":[],"outlook":{"title":"Op naar een fantastisch 2027!","blocks":[[{"text":"2027 wordt een fantastisch nieuw jaar vol leuke evenementen, gezellige ontmoetingen en wie weet zelfs enkele verrassende nieuwe activiteiten."}],[{"text":"Volg ons zeker op Facebook, waar onze evenementen worden aangekondigd, en hou onze website goed in de gaten voor alle nieuwigheden."}],[{"text":"We hopen jullie volgend jaar opnieuw massaal te mogen verwelkomen!"}]]},"buttons":{"facebook":true,"website":true},"closing":[[{"text":"Met warme groeten,"}],[{"text":"Het bestuur en alle vrijwilligers van"}],[{"text":"VZW Wijkvereniging Oosthoek","bold":true}]]}');
INSERT INTO comm_log (at, newsletter_id, action, detail) SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), MAX(id), 'aangemaakt', 'Concept uit migratie 0017' FROM comm_newsletters;
