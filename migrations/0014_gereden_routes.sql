-- Gereden routes in het beheer (server/routes.ts). Alleen toevoegingen: gps_track, gps_track_log en gps_live (en hun
-- rijen) blijven ongewijzigd; de oorspronkelijke GPS-metingen worden hier nooit gekopieerd, gewijzigd of gewist.

-- Indeling per opgenomen sessie, handmatig door de beheerder: rondrit = "Werkelijke rondrit", test = "Testsessie",
-- uitgesloten = "Uitgesloten van statistieken". Alleen een werkelijke rondrit telt mee in kaart en statistieken. Zonder
-- rij geldt de voorgestelde standaard van src/route/analyse.ts (korter dan 2 minuten of minder dan 10 punten = testsessie).
CREATE TABLE route_session_flags (
  event_id TEXT NOT NULL,
  session_since TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('rondrit', 'test', 'uitgesloten')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (event_id, session_since)
);

-- Geïmporteerde routes (GPX, KML, GeoJSON) per evenementjaar, los van de opname. fingerprint = SHA-256 van de
-- genormaliseerde punten (src/route/formaten.ts): hetzelfde traject kan maar één keer geïmporteerd worden.
-- segments = JSON [[[lat, lon, tijd-ms of null, hoogte of null], …], …].
CREATE TABLE route_imports (
  id INTEGER PRIMARY KEY,
  year INTEGER NOT NULL,
  name TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('gpx', 'kml', 'geojson')),
  fingerprint TEXT NOT NULL UNIQUE,
  points INTEGER NOT NULL,
  segment_count INTEGER NOT NULL,
  timed INTEGER NOT NULL,
  segments TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE INDEX route_imports_year ON route_imports (year);

-- Routeplan per evenementjaar (src/route/plan.ts): data = het concept dat de beheerder bewerkt; published_data = de
-- versie die bezoekers zien (NULL = niet gepubliceerd). Publiceren kopieert het concept pas na bevestiging.
CREATE TABLE route_plans (
  year INTEGER PRIMARY KEY,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_data TEXT,
  published_at TEXT
);
