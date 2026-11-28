-- Fotoalbums, kleurplaten en afbeeldingen per evenementjaar (server/media.ts, regels in src/fotos/regels.ts).
-- Alleen toevoegingen; bestaande tabellen en rijen blijven ongewijzigd. Hier staan alleen gegevens óver de bestanden:
-- de beeldbestanden zelf staan in R2 (binding MEDIA), nooit als Base64 in de database.
-- Alles is standaard NIET publiek: een foto is pas zichtbaar als de foto én haar album gepubliceerd zijn.

-- Eén fotoalbum per evenementjaar.
CREATE TABLE media_albums (
  year INTEGER PRIMARY KEY,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  cover_photo_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Foto's: een grote versie (lange zijde hoogstens 2560 px) en een miniatuur, allebei in de browser opnieuw gecodeerd
-- (zonder EXIF- of GPS-gegevens). source_hash = SHA-256 van het oorspronkelijke bestand: herkent een dubbele upload.
CREATE TABLE media_photos (
  id INTEGER PRIMARY KEY,
  year INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  version TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  caption TEXT,
  original_name TEXT,
  full_key TEXT NOT NULL,
  full_type TEXT NOT NULL,
  full_size INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  thumb_key TEXT NOT NULL,
  thumb_type TEXT NOT NULL,
  thumb_size INTEGER NOT NULL,
  thumb_width INTEGER NOT NULL,
  thumb_height INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (year, source_hash)
);
CREATE INDEX media_photos_year ON media_photos (year, position, id);

-- Kleurplaten: per jaar een historiek; hoogstens één gepubliceerde per jaar (bewaakt door server/media.ts).
-- Het origineel blijft ongewijzigd (afdrukkwaliteit); a4 = de downloadbare A4-pdf (bij een pdf-origineel hetzelfde
-- bestand); preview = de websitevoorvertoning.
CREATE TABLE media_colourings (
  id INTEGER PRIMARY KEY,
  year INTEGER NOT NULL,
  version TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  original_name TEXT,
  original_key TEXT NOT NULL,
  original_type TEXT NOT NULL,
  original_size INTEGER NOT NULL,
  a4_key TEXT NOT NULL,
  a4_size INTEGER NOT NULL,
  preview_key TEXT NOT NULL,
  preview_type TEXT NOT NULL,
  preview_width INTEGER NOT NULL,
  preview_height INTEGER NOT NULL,
  contest_text TEXT,
  starts_on TEXT,
  ends_on TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX media_colourings_year ON media_colourings (year, id);

-- Vervangende afbeeldingen per jaar: "hero" (Sinterklaaswebsite) en "bedankt" (bedankpagina). Geen rij = de huidige
-- vaste afbeelding van de website.
CREATE TABLE media_images (
  year INTEGER NOT NULL,
  slot TEXT NOT NULL CHECK (slot IN ('hero', 'bedankt')),
  version TEXT NOT NULL,
  file_key TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (year, slot)
);
