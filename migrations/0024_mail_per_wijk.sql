-- Mail per wijkvereniging (opdracht 04-12-2026, C5; server/mailverbinding.ts, server/communicatie.ts). Geen tweede
-- mailsysteem: dezelfde wachtrij (comm_recipients), hetzelfde Apps Script (mail/apps-script.js), maar elke wijk verstuurt
-- via haar EIGEN Gmail-account met een eigen koppelsleutel. Alleen toevoegingen; bestaande rijen blijven ongewijzigd.
-- Zonder deze migratie werkt alles zoals vroeger via de centrale verbinding (MAIL_API_TOKEN).

-- Eén verzendverbinding per wijk. Oosthoek = het bestaande Apps Script met het Cloudflare-geheim MAIL_API_TOKEN
-- (token_hash blijft NULL). Een andere wijk koppelt een eigen Apps Script in het eigen Google-account met een koppelsleutel
-- die het beheer één keer toont; hier staat alleen de SHA-256 (hex) van die sleutel.
-- sending 0 = gepauzeerd: de garagemails van deze wijk blijven wachten (nooit via een andere wijk).
-- auto_receipt / auto_approval = automatische ontvangstbevestiging / deelnamebevestiging na goedkeuring (standaard uit).
-- account_email, quota_remaining = wat het script zelf meldt; last_error = de laatste fout die het script meldde.
CREATE TABLE mail_connections (
  association_id TEXT PRIMARY KEY REFERENCES associations (id),
  token_hash TEXT,
  token_created_at TEXT,
  token_created_by INTEGER,
  sending INTEGER NOT NULL DEFAULT 1 CHECK (sending IN (0, 1)),
  auto_receipt INTEGER NOT NULL DEFAULT 0 CHECK (auto_receipt IN (0, 1)),
  auto_approval INTEGER NOT NULL DEFAULT 0 CHECK (auto_approval IN (0, 1)),
  signature TEXT,
  account_email TEXT,
  last_contact_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  quota_remaining INTEGER,
  quota_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX mail_connections_token ON mail_connections (token_hash) WHERE token_hash IS NOT NULL;
-- Startrijen: Oosthoek (centraal geheim) en Hemelrijk (nog geen sleutel = niet verbonden).
INSERT INTO mail_connections (association_id) SELECT id FROM associations WHERE id IN ('oosthoek', 'hemelrijk');

-- Afzender per bericht: sender = de wijk waarvan de verbinding dit bericht verstuurt; NULL = de centrale
-- Oosthoek-verbinding (Sinterklaas, uitnodigingen en alle berichten van vóór deze migratie).
-- registration_id = de garage-inschrijving waarvoor dit bericht is (persoonlijke velden, historiek per deelnemer).
ALTER TABLE comm_recipients ADD COLUMN sender TEXT;
ALTER TABLE comm_recipients ADD COLUMN registration_id INTEGER;
-- Per verzendactie één bericht per (adres, inschrijving, afzender): een gezamenlijke mail gaat per wijk via de eigen
-- verbinding; zonder inschrijving en afzender blijft het één bericht per adres, zoals vroeger.
DROP INDEX comm_recipients_unique;
CREATE UNIQUE INDEX comm_recipients_unique ON comm_recipients (send_id, email, IFNULL(registration_id, 0), IFNULL(sender, ''))
  WHERE email <> '[gewist]';
CREATE INDEX comm_recipients_sender ON comm_recipients (sender, status);

-- Automatische deelnamebevestiging na goedkeuring: hoogstens één keer per inschrijving (zelfde patroon als
-- comm_garage_confirmations). newsletter_id en send_id NULL = goedgekeurd terwijl het automatisch versturen uit stond (of
-- zonder goedgekeurde deelnamebevestiging): krijgt ook later geen automatische mail.
CREATE TABLE comm_garage_approvals (
  registration_id INTEGER PRIMARY KEY,
  newsletter_id INTEGER REFERENCES comm_newsletters (id),
  send_id INTEGER REFERENCES comm_sends (id),
  created_at TEXT NOT NULL
);
