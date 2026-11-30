-- Uitnodigingsmails van het gebruikersbeheer (server/uitnodiging.ts). Geen nieuw mailsysteem: het bestaande Apps Script
-- haalt ze op via dezelfde wachtrij als de evenementmails (POST /api/mail/nieuwsbrief/wachtrij). Alleen nieuwe kolommen
-- op admin_invites; bestaande rijen blijven ongewijzigd (mail_status NULL = uitnodiging zonder mail, van voor deze migratie).
--
-- Elke uitnodiging heeft hoogstens één mail. mail_code = de activatiecode, versleuteld (AES-GCM, sleutel afgeleid van
--   ADMIN_PASSWORD, dus niet uit de database of een back-up te lezen), alleen zolang de mail wacht: bij het ophalen door
--   het script wordt ze gewist. mail_base = adres van de website voor de knop in de mail.
-- mail_status: wachtend → in_verwerking → aanvaard (Gmail nam ze aan) of mislukt; onzeker = geen terugmelding binnen de
--   wachttijd (nooit automatisch opnieuw); geannuleerd = vervangen door een nieuwe uitnodiging, account gedeactiveerd,
--   code al gebruikt of vervallen voor de mail vertrok.
ALTER TABLE admin_invites ADD COLUMN mail_status TEXT
  CHECK (mail_status IS NULL OR mail_status IN ('wachtend', 'in_verwerking', 'aanvaard', 'mislukt', 'onzeker', 'geannuleerd'));
ALTER TABLE admin_invites ADD COLUMN mail_code TEXT;
ALTER TABLE admin_invites ADD COLUMN mail_base TEXT;
ALTER TABLE admin_invites ADD COLUMN mail_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE admin_invites ADD COLUMN mail_lease_until TEXT;
ALTER TABLE admin_invites ADD COLUMN mail_at TEXT;
ALTER TABLE admin_invites ADD COLUMN mail_error TEXT;

-- Nooit twee uitnodigingsmails tegelijk onderweg naar dezelfde gebruiker.
CREATE UNIQUE INDEX admin_invites_one_mail ON admin_invites (user_id) WHERE mail_status IN ('wachtend', 'in_verwerking');
CREATE INDEX admin_invites_mail_wait ON admin_invites (mail_status) WHERE mail_status IN ('wachtend', 'in_verwerking');
