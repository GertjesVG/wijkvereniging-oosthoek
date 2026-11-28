-- Jaarbeheer: evenementgegevens en teksten per evenementjaar (src/evenement/fase.ts, server/evenement.ts, server/teksten.ts).
-- Alleen toevoegingen: nieuwe kolommen met een standaardwaarde en een nieuwe tabel. Bestaande rijen (inschrijvingen,
-- GPS, teksten) blijven ongewijzigd; alleen de nieuwe kolommen van de jaren 2026 en 2027 krijgen hun waarde.

-- Vertrek van de stoet per jaar ("10.30" en de plaats); de website maakt er "Vertrek om 10.30 uur aan …." van.
ALTER TABLE event_years ADD COLUMN departure_time TEXT;
ALTER TABLE event_years ADD COLUMN departure_place TEXT;
-- 1 = dit jaar heeft een online inschrijving (evenement "sinterklaas-<jaar>"; src/inschrijving/evenementen.ts).
ALTER TABLE event_years ADD COLUMN registration INTEGER NOT NULL DEFAULT 0;

-- Een tekst voor één evenementjaar. Gaat voor op de algemene tekst (site_texts, migratie 0009) en de tekst uit de code.
-- value NULL = de algemene tekst volgen; previous = de tekst vóór de laatste wijziging, zoals in site_texts.
CREATE TABLE site_texts_year (
  year INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  previous TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (year, key)
);

-- 2026 zoals de website het nu toont (src/content/event.ts); 2027 neemt het vertrek over. 2026 had al een online
-- inschrijving (sinterklaas-2026, vast in de code); 2027 krijgt er een zodra de datum ingevuld is.
UPDATE event_years SET departure_time = '10.30', departure_place = 'Wijkhuis Oosthoek, Oosteneinde, bij de kanaalbrug, 2340 Beerse',
  registration = 1 WHERE year IN (2026, 2027);
