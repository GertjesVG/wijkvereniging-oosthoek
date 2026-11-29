-- Vaste activiteiten van de vereniging (eerst: Breien & Spellen), server/activiteiten.ts, regels in src/activiteiten/regels.ts.
-- Alleen nieuwe tabellen; bestaande tabellen en rijen blijven ongewijzigd. Geen persoonsgegevens: geen inschrijvingen.
--
-- activities: één rij per activiteit zodra het beheer iets aanpast. settings = JSON met teksten, dagen en uren; zonder rij
--   toont de website de standaardinstellingen uit de code. Beelden en flyer staan in Workers KV (binding MEDIA); hier
--   alleen hun sleutel, type en maat. NULL = het vaste beeld van de website, of geen flyer.
-- activity_exceptions: één afzonderlijke namiddag geannuleerd of verplaatst (date = de gewone dag).
CREATE TABLE activities (
  id TEXT PRIMARY KEY,
  settings TEXT NOT NULL,
  page_image TEXT,
  tile_image TEXT,
  flyer TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE activity_exceptions (
  activity_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('geannuleerd', 'verplaatst')),
  new_date TEXT,
  new_start TEXT,
  new_end TEXT,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (activity_id, date)
);
