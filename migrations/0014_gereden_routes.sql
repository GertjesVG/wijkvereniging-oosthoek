-- Gereden routes in het beheer (server/routes.ts). Alleen toevoegingen: gps_track, gps_track_log en gps_live (en hun
-- rijen) blijven ongewijzigd; de oorspronkelijke GPS-metingen worden hier nooit gekopieerd, gewijzigd of gewist.

-- Testsessie of echte rondrit, per opgenomen sessie. Zonder rij beslist de regel in src/route/analyse.ts (korter dan
-- 2 minuten of minder dan 10 punten = testsessie); is_test = de keuze van de beheerder.
CREATE TABLE route_session_flags (
  event_id TEXT NOT NULL,
  session_since TEXT NOT NULL,
  is_test INTEGER NOT NULL CHECK (is_test IN (0, 1)),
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
