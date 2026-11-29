-- Kleurplatengalerij: de ingekleurde tekeningen van de kinderen per evenementjaar (server/galerij.ts, regels in
-- src/galerij/regels.ts). Alleen een nieuwe tabel; bestaande tabellen en rijen blijven ongewijzigd.
-- Hier staan alleen gegevens óver de bestanden; de bestanden zelf staan in Workers KV (binding MEDIA, server/opslag.ts).
--
-- Per kunstwerkje drie bestanden:
--   - source_key: de oorspronkelijke scan zoals opgeladen (jpg, png, webp of pdf). Kan een naam of andere gegevens tonen
--     en is daarom NOOIT openbaar bereikbaar, alleen in het beheer. Eén scan (bv. een pdf met meerdere pagina's) kan bij
--     meerdere kunstwerkjes horen (source_page); de sleutel is de SHA-256 van het bestand. NULL = de scan is na
--     archivering uit de online opslag gehaald (de openbare versie blijft).
--   - image_key: de openbare versie (gedraaid, bijgesneden, rechtgezet en met afgedekte persoonsgegevens), verkleind.
--   - thumb_key: de miniatuur voor de galerij.
-- Nieuw = niet openbaar (published 0). Openbaar alleen als published = 1 én het evenementjaar gepubliceerd is.
CREATE TABLE gallery_artworks (
  id INTEGER PRIMARY KEY,
  year INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  version TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  source_page INTEGER,
  source_name TEXT,
  source_key TEXT,
  source_type TEXT NOT NULL,
  source_size INTEGER NOT NULL,
  image_key TEXT NOT NULL,
  image_type TEXT NOT NULL,
  image_size INTEGER NOT NULL,
  image_width INTEGER NOT NULL,
  image_height INTEGER NOT NULL,
  thumb_key TEXT NOT NULL,
  thumb_type TEXT NOT NULL,
  thumb_size INTEGER NOT NULL,
  thumb_width INTEGER NOT NULL,
  thumb_height INTEGER NOT NULL,
  edits TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX gallery_artworks_year ON gallery_artworks (year, position, id);
CREATE INDEX gallery_artworks_source ON gallery_artworks (year, source_hash, source_page);
