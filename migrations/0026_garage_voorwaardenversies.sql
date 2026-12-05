-- Garageverkoop: de tekst van elke aanvaarde versie van de deelnamevoorwaarden (opdracht Gert 05-12-2026,
-- 20261205-garageverkoop-inhoud). garage_registrations bewaart al welke versie (conditions_version) en wanneer
-- (conditions_ack_at); deze tabel bewaart de tekst van die versie, ook als het bestuur de voorwaarden later aanpast.
-- Alleen een toevoeging; de code werkt ook zonder deze tabel (server/garage.ts, rememberConditions).
CREATE TABLE garage_conditions_versions (
  event_id TEXT NOT NULL REFERENCES garage_events (id),
  version TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (event_id, version)
);

-- De versie die nu bij elk jaar staat (online op 05-12-2026: Garageverkoop 2027 zonder voorwaarden, dus geen rij).
INSERT INTO garage_conditions_versions (event_id, version, text)
SELECT id, conditions_version, conditions_text FROM garage_events WHERE conditions_text IS NOT NULL AND conditions_version IS NOT NULL;
