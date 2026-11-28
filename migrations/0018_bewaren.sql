-- Bewaren en wissen per evenementjaar (server/bewaren.ts, server/wissen.ts). Alleen nieuwe tabellen: bestaande rijen
-- en het gedrag van 2026 blijven ongewijzigd (2026 houdt zijn goedgekeurde wisregel uit src/inschrijving/evenementen.ts).

-- Bewaartermijn van de persoonsgegevens van één jaar (inschrijvingen "sinterklaas-<jaar>").
-- delete_by = uiterste wisdatum (JJJJ-MM-DD); zonder rij geldt het voorstel: 31 januari na het evenement.
-- auto_erase = 1 pas nadat het bestuur automatisch wissen uitdrukkelijk goedkeurde; standaard 0 = alleen met de hand wissen.
CREATE TABLE event_retention (
  year INTEGER PRIMARY KEY,
  delete_by TEXT NOT NULL,
  auto_erase INTEGER NOT NULL DEFAULT 0 CHECK (auto_erase IN (0, 1)),
  updated_at TEXT NOT NULL
);

-- Logboek van uitgevoerde wissingen en gewijzigde bewaarinstellingen. Bevat nooit persoonsgegevens: alleen aantallen.
-- kind: 'gewist-handmatig' | 'gewist-automatisch' | 'instelling'. detail = JSON met aantallen (of de nieuwe instelling).
CREATE TABLE erase_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  event_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX erase_log_at ON erase_log (at);
