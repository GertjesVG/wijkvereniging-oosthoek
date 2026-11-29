-- Evenementencommunicatie voor de Garageverkoop (server/communicatie.ts, src/communicatie/garage.ts). Geen tweede
-- mailsysteem: een Garageverkoopmail is een gewone rij in comm_newsletters (migratie 0017) en gaat via dezelfde
-- wachtrij en hetzelfde Apps Script. Hier alleen wat er voor de Garageverkoop bij komt. Alleen nieuwe tabellen.
-- Bewust geen verwijzingen naar garage_registrations of associations: zo blokkeert een mail nooit het wissen of
-- verwijderen van een inschrijving.

-- Voor wie is een Garageverkoopmail? Eén rij per mail (comm_newsletters.event_key = 'garageverkoop').
-- template = het Garageverkoopsjabloon (comm_newsletters.kind blijft een van de vijf bestaande soorten).
-- association_id NULL = gezamenlijk (alle meedoende wijken; alleen hoofdbeheerder of recht gezamenlijke_communicatie).
-- statuses = JSON-lijst van inschrijvingsstatussen die de mail krijgen. registration_id = één deelnemer ("contacteren").
CREATE TABLE comm_garage (
  newsletter_id INTEGER PRIMARY KEY REFERENCES comm_newsletters (id),
  event_id TEXT NOT NULL,
  template TEXT NOT NULL CHECK (template IN ('inschrijvingsbevestiging', 'deelnamebevestiging', 'praktisch', 'herinnering', 'wijziging', 'annulering', 'bedankmail')),
  association_id TEXT,
  statuses TEXT NOT NULL DEFAULT '["nieuw","te_controleren","goedgekeurd","bevestigd"]',
  registration_id INTEGER,
  -- id van de beheerder (admin_users); NULL = verenigingswachtwoord.
  created_by INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX comm_garage_event ON comm_garage (event_id, association_id);
CREATE INDEX comm_garage_registration ON comm_garage (registration_id);

-- Automatische inschrijvingsbevestiging (alleen als garage_events.confirm_mail = 1 en er een goedgekeurde
-- bevestigingsmail is): hoogstens één keer per inschrijving, ook als de mail later opnieuw goedgekeurd wordt.
-- newsletter_id en send_id NULL = ingeschreven terwijl confirm_mail uit stond: krijgt ook later geen bevestiging.
CREATE TABLE comm_garage_confirmations (
  registration_id INTEGER PRIMARY KEY,
  newsletter_id INTEGER REFERENCES comm_newsletters (id),
  send_id INTEGER REFERENCES comm_sends (id),
  created_at TEXT NOT NULL
);
