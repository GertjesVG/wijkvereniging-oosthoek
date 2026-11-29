-- Garageverkoop Oosthoek & Hemelrijk en individuele beheeraccounts (ontwerp: Project dossier/GARAGEVERKOOP-ONTWERP.md).
-- Alleen nieuwe tabellen en startgegevens; bestaande tabellen en rijen (Sinterklaas) blijven ongewijzigd.
-- Code: server/toegang.ts (accounts), server/garage.ts (beheer), server/garage-publiek.ts (openbaar), src/garage/*.

-- ---------- 1. Toegang ----------

-- Persoonlijke beheeraccounts. Geen zelfgekozen wachtwoorden: het systeem maakt bij het activeren een willekeurig
-- wachtwoord van 20 tekens; daarom volstaat een gezouten SHA-256 (snel genoeg voor 10 ms CPU per aanvraag).
-- secret_hash NULL = nog niet geactiveerd. session_version + 1 = alle sessies van die gebruiker meteen ongeldig.
CREATE TABLE admin_users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  association_id TEXT REFERENCES associations (id),
  role TEXT NOT NULL CHECK (role IN ('hoofdbeheerder', 'garage_beheerder', 'alleen_lezen')),
  -- JSON: {"alle_wijken_lezen":true,"gezamenlijke_communicatie":true,"events":["garageverkoop-2027"]}
  rights TEXT NOT NULL DEFAULT '{}',
  secret_salt TEXT,
  secret_hash TEXT,
  session_version INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  activated_at TEXT,
  last_login_at TEXT,
  deactivated_at TEXT,
  -- id van de beheerder die het account maakte; NULL = verenigingswachtwoord.
  created_by INTEGER
);

-- Uitnodigingen: alleen de SHA-256 van de activatiecode, 72 uur geldig, één keer bruikbaar.
CREATE TABLE admin_invites (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES admin_users (id),
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  created_by INTEGER
);
CREATE INDEX admin_invites_user ON admin_invites (user_id);

-- Logboek van beheerhandelingen. Nooit persoonsgegevens van deelnemers: alleen een handeling en een doel als
-- "inschrijving 12" of "gebruiker 3". user_id NULL = verenigingswachtwoord of bezoeker.
CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  user_id INTEGER,
  action TEXT NOT NULL,
  target TEXT,
  event_id TEXT,
  association_id TEXT
);
CREATE INDEX admin_audit_at ON admin_audit (at);

CREATE TABLE admin_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Het bestaande verenigingswachtwoord blijft werken als hoofdbeheerder tot een hoofdbeheerder het uitzet.
INSERT INTO admin_settings (key, value) VALUES ('legacy_login', '1');

-- ---------- 2. Wijkverenigingen en straten ----------

CREATE TABLE associations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  legal_name TEXT,
  enterprise_number TEXT,
  prefix TEXT NOT NULL UNIQUE,
  color TEXT,
  logo_key TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  website TEXT,
  address TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Oosthoek: naam, ondernemingsnummer, zetel en e-mail zoals in src/content/event.ts (nagekeken in de KBO op
-- 14-11-2026); kleur = het groen van de huisstijl (src/wijk/wijk.css, --green).
-- Hemelrijk: KBO 0423.375.801 (vzw), website en wijklokaal volgens WIJKINDELING-OOSTHOEK-HEMELRIJK.md. Kleur en logo
-- niet beschikbaar: leeg, in te vullen in het beheer. Niets verzonnen.
INSERT INTO associations (id, name, legal_name, enterprise_number, prefix, color, contact_email, website, address, sort) VALUES
  ('oosthoek', 'Wijkvereniging Oosthoek', 'VZW Wijkvereniging Oosthoek', '0553.481.505', 'O', '#24583d', 'vzwoosthoek@gmail.com', NULL, 'Opstal 5, 2340 Beerse', 1),
  ('hemelrijk', 'Wijk Hemelrijk', 'Wijk Hemelrijk vzw', '0423.375.801', 'H', NULL, NULL, 'https://wijkhemelrijk.wordpress.com/', 'Stadionlaan 10, 2340 Beerse', 2);

-- Straatregels. parity alle/even/oneven; from_number en to_number inclusief, beide NULL = de hele straat.
CREATE TABLE association_streets (
  id INTEGER PRIMARY KEY,
  association_id TEXT NOT NULL REFERENCES associations (id),
  street TEXT NOT NULL,
  postcode TEXT NOT NULL DEFAULT '2340',
  parity TEXT NOT NULL DEFAULT 'alle' CHECK (parity IN ('alle', 'even', 'oneven')),
  from_number INTEGER,
  to_number INTEGER,
  source TEXT NOT NULL CHECK (source IN ('gemeente-beerse-2017', 'beheer')),
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT,
  CHECK (from_number IS NULL OR to_number IS NULL OR from_number <= to_number)
);
CREATE INDEX association_streets_association ON association_streets (association_id, street);

-- Exact de 51 regels uit WIJKINDELING-OOSTHOEK-HEMELRIJK.md (bron: "Wijken Beerse 2017 per straat", gemeente Beerse).
-- Wijk Oosthoek: 30 regels.
INSERT INTO association_streets (association_id, street, parity, from_number, to_number, source) VALUES
  ('oosthoek', 'Asterstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Beukenlaan', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Boterbloemstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Daliastraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Dijkstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Dr. Paul Janssenstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Edward Woutersstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Frans Lauwersstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Gammerstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Gorenstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Huffelenstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Jan Vaertenstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Kattespoelstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Korenbloemstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Krikskensstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Leemstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Leliestraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Oosteneinde', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Opstal', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Paddesteenstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Rozenstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Scheperstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Tulpenstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Veerpontstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Veldstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Violierstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Zandstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('oosthoek', 'Steenbakkersdam', 'alle', 10, 48, 'gemeente-beerse-2017'),
  ('oosthoek', 'Steenovensstraat', 'oneven', 51, 57, 'gemeente-beerse-2017'),
  ('oosthoek', 'Steenovensstraat', 'even', 46, 68, 'gemeente-beerse-2017');

-- Wijk Hemelrijk: 21 regels.
INSERT INTO association_streets (association_id, street, parity, from_number, to_number, source) VALUES
  ('hemelrijk', 'Bareelstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Egelspoelstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Europaplein', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Hemelrijkstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Herfststraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Laakstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Lentestraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Rerum Novarumlaan', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Sint-Lambertusstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Stadionlaan', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Tanseleerstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Voetbalstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Volkstuinplein', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Zomerstraat', 'alle', NULL, NULL, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Antwerpseweg', 'even', 2, 76, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Brugstraat', 'oneven', 47, 65, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Brugstraat', 'even', 48, 78, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Nieuwe Dreef', 'oneven', 1, 1, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Nieuwe Dreef', 'even', 2, 38, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Sint-Corneliusstraat', 'oneven', 45, 87, 'gemeente-beerse-2017'),
  ('hemelrijk', 'Sint-Corneliusstraat', 'even', 54, 72, 'gemeente-beerse-2017');

-- ---------- 3. Evenementen per jaar ----------

-- Geen startrij: een nieuw jaar maakt de hoofdbeheerder aan (status concept, zonder datum, prijs of voorwaarden).
-- Momenten in UTC (toISOString), ingevoerd in Belgische tijd; event_date = "2027-05-01", start_time = "09:00".
-- Openbaar = status 'gepland'. Kaart openbaar = gepland én (map_published_at of map_publish_at voorbij).
CREATE TABLE garage_events (
  id TEXT PRIMARY KEY,
  year INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL,
  event_date TEXT,
  start_time TEXT,
  end_time TEXT,
  reg_opens_at TEXT,
  reg_closes_at TEXT,
  map_publish_at TEXT,
  status TEXT NOT NULL DEFAULT 'concept' CHECK (status IN ('concept', 'gepland', 'afgesloten')),
  auto_open INTEGER NOT NULL DEFAULT 1 CHECK (auto_open IN (0, 1)),
  auto_close INTEGER NOT NULL DEFAULT 1 CHECK (auto_close IN (0, 1)),
  -- Vrije tekst; er is geen betaalsysteem.
  price_text TEXT,
  conditions_text TEXT,
  conditions_version TEXT,
  address_notice_text TEXT,
  address_notice_version TEXT,
  texts TEXT NOT NULL DEFAULT '{}',
  numbering TEXT NOT NULL DEFAULT '{"pattern":"{prefix}-{nr}","digits":3}',
  -- Bevestigingsmail: standaard uit tot Gert toestemming geeft.
  confirm_mail INTEGER NOT NULL DEFAULT 0 CHECK (confirm_mail IN (0, 1)),
  map_published_at TEXT,
  flyer_published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Welke wijken doen mee aan welk jaar. next_number = het volgende locatienummer van die wijk (stijgt alleen).
CREATE TABLE garage_event_associations (
  event_id TEXT NOT NULL REFERENCES garage_events (id),
  association_id TEXT NOT NULL REFERENCES associations (id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  next_number INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (event_id, association_id)
);

-- ---------- 4. Inschrijvingen, locaties en nummering ----------

-- Een verkoopadres = één locatie met één vast nummer (label), gegeven bij de eerste goedkeuring en nooit hergebruikt.
-- address_key = genormaliseerd verkoopadres (straat|nummer|bus, zoals mapKey in server/locaties.ts).
CREATE TABLE garage_locations (
  id INTEGER PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES garage_events (id),
  association_id TEXT NOT NULL REFERENCES associations (id),
  street TEXT NOT NULL,
  house_number TEXT NOT NULL,
  box TEXT,
  address_key TEXT NOT NULL,
  seq INTEGER NOT NULL,
  label TEXT NOT NULL,
  lat REAL,
  lon REAL,
  -- NULL = nog niet opgezocht.
  geo_status TEXT CHECK (geo_status IN ('gevonden', 'niet_gevonden', 'handmatig')),
  geo_detail TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  first_published_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (event_id, label),
  UNIQUE (event_id, address_key),
  UNIQUE (event_id, association_id, seq)
);

CREATE TABLE garage_registrations (
  id INTEGER PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES garage_events (id),
  submission_id TEXT UNIQUE,
  seq INTEGER NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  -- NULL = wijk nog niet zeker ("Te controleren").
  association_id TEXT REFERENCES associations (id),
  street TEXT NOT NULL,
  house_number TEXT NOT NULL,
  box TEXT,
  -- Alleen als het verkoopadres afwijkt van het woonadres.
  sale_street TEXT,
  sale_number TEXT,
  sale_box TEXT,
  categories TEXT NOT NULL DEFAULT '[]',
  participant_note TEXT,
  internal_note TEXT,
  status TEXT NOT NULL DEFAULT 'nieuw' CHECK (status IN ('nieuw', 'te_controleren', 'goedgekeurd', 'bevestigd', 'geannuleerd')),
  -- 0 = "Niet publiek": niet op kaart of flyer.
  publish INTEGER NOT NULL DEFAULT 1 CHECK (publish IN (0, 1)),
  conditions_ack_at TEXT,
  conditions_version TEXT,
  address_notice_ack_at TEXT,
  address_notice_version TEXT,
  publication_withdrawn_at TEXT,
  source TEXT NOT NULL DEFAULT 'website' CHECK (source IN ('website', 'qr', 'handmatig')),
  location_id INTEGER REFERENCES garage_locations (id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  cancelled_at TEXT,
  erased_at TEXT,
  UNIQUE (event_id, seq)
);
CREATE INDEX garage_registrations_event ON garage_registrations (event_id, association_id, status);
CREATE INDEX garage_registrations_location ON garage_registrations (location_id);

-- Misbruikgrens voor de openbare formulieren (inschrijven en intrekken), per internetaansluiting (gehasht).
CREATE TABLE garage_submit_log (
  id INTEGER PRIMARY KEY,
  client_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX garage_submit_log_client ON garage_submit_log (client_key, kind, created_at);
