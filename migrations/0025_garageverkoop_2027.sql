-- Garageverkoop 2027: datum eerst bevestigen, flyer plannen, herkomst en positie per inschrijving
-- (ontwerp: Project dossier/GARAGEVERKOOP-ONTWERP.md, "Uitbreiding 2027", C2 en C4). Alleen toevoegingen: de code blijft
-- werken zonder deze migratie (nieuwe kolommen ontbreken dan gewoon; zie server/garage.ts). Nummer 0024 is voor een andere stroom.

-- Een voorlopige datum (bv. een voorstel van het bestuur) mag niet als definitief openbaar worden: een jaar kan pas op
-- 'gepland' (= openbaar) zodra de hoofdbeheerder de datum bevestigde. Elk nieuw jaar start onbevestigd.
ALTER TABLE garage_events ADD COLUMN date_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (date_confirmed IN (0, 1));
-- Een jaar dat vóór deze migratie al gepland (= openbaar) of afgesloten was, heeft de hoofdbeheerder toen al gepubliceerd:
-- dat blijft zo en telt als bevestigd, zodat de openbare site, de flyer en het beheer hetzelfde zeggen. Een concept blijft
-- onbevestigd. (Op 04-12-2026 bestond er online nog geen enkel Garageverkoopjaar.)
UPDATE garage_events SET date_confirmed = 1 WHERE status IN ('gepland', 'afgesloten');
-- Moment (UTC, zoals map_publish_at) waarop de flyer vanzelf openbaar wordt; naast het handmatig publiceren.
ALTER TABLE garage_events ADD COLUMN flyer_publish_at TEXT;

-- Herkomst in detail naast garage_registrations.source (website, qr, handmatig): bv. 'link' voor de permanente
-- garageverkooplink. NULL = niet gekend.
ALTER TABLE garage_registrations ADD COLUMN source_detail TEXT;
-- Moment waarop de deelnemer op het openbare formulier aanvinkte dat hij de privacyverklaring las (verplicht, zoals de
-- voorwaarden en de adrespublicatie). NULL = handmatig toegevoegd of van vóór deze migratie.
ALTER TABLE garage_registrations ADD COLUMN privacy_ack_at TEXT;

-- Positie van het VERKOOPadres van de inschrijving (zodat ook nieuwe, nog niet goedgekeurde inschrijvingen op de interne
-- kaart staan). geo_status NULL = nog niet gecontroleerd; gevonden = exacte treffer in het Adressenregister;
-- niet_gevonden = de dienst vond het huisnummer niet (of gaf geen betrouwbare positie); handmatig = aangeduid in het beheer.
-- Bij goedkeuring neemt de locatie deze positie over als ze er zelf nog geen heeft. Nooit publiek.
ALTER TABLE garage_registrations ADD COLUMN lat REAL;
ALTER TABLE garage_registrations ADD COLUMN lon REAL;
ALTER TABLE garage_registrations ADD COLUMN geo_status TEXT CHECK (geo_status IN ('gevonden', 'niet_gevonden', 'handmatig'));
ALTER TABLE garage_registrations ADD COLUMN geo_detail TEXT;
ALTER TABLE garage_registrations ADD COLUMN geo_checked_at TEXT;
