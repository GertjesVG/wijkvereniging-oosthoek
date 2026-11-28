// Referentiegegevens van de rondrit van 28 november 2026, gemeten met de lokale back-up van de echte opname (alleen
// lezen; de back-up staat niet in git). Ontbreekt de back-up (bv. op een andere machine), dan worden de tests overgeslagen.
// De cijfers komen uit src/route/analyse.ts: gemeten = rechtstreeks uit de punten of het logboek, afgeleid = met regels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyse, clockSec } from "../src/route/analyse.ts";
import { statRows } from "../src/route/overzicht.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const base = path.resolve(here, "../../../Bewijs/gps-route-2026-backup-2026-11-28-");
const available = ["gps_track", "gps_track_log"].every((n) => existsSync(`${base}${n}.json`));
const read = (name) => JSON.parse(readFileSync(`${base}${name}.json`, "utf8"))[0].results;
const SKIP = available ? false : "lokale back-up van de opname 2026 niet aanwezig";

function load() {
  const rows = read("gps_track");
  const log = read("gps_track_log").map((r) => ({ session: r.session_since, kind: r.kind, at: r.at, until: r.until }));
  const points = rows.map((r) => ({
    t: Date.parse(r.fix_at),
    lat: r.lat,
    lon: r.lon,
    acc: r.accuracy,
    speed: r.speed,
    course: r.course,
    alt: r.altitude,
    session: r.session_since,
    segment: r.segment_since,
  }));
  return { points, log };
}

test("referentie 2026: 2.521 punten, 2 sessies, 3 segmenten, de testsessie telt niet mee", { skip: SKIP }, () => {
  const { points, log } = load();
  assert.equal(points.length, 2521);
  const a = analyse(points, log, {});
  assert.equal(a.sessions.length, 2);
  assert.equal(new Set(points.map((p) => `${p.session}|${p.segment}`)).size, 3);
  const testSession = a.sessions.find((s) => s.points < 10);
  assert.equal(testSession.points, 2);
  assert.equal(testSession.suggested, "test");
  assert.equal(testSession.effective, "test");
  // De testsessie telt niet mee: 2.519 van de 2.521 punten, 2 segmenten van de 3.
  assert.equal(a.stats.points, 2519);
  assert.equal(a.stats.segments, 2);
  // Handmatig als rondrit aanduiden telt haar wel mee; als uitgesloten blijft ze weg.
  assert.equal(analyse(points, log, { [testSession.id]: "rondrit" }).stats.points, 2521);
  assert.equal(analyse(points, log, { [testSession.id]: "uitgesloten" }).stats.points, 2519);
});

test("referentie 2026: afstand, vertrek, einde, rijtijd en middagpauze", { skip: SKIP }, () => {
  const { points, log } = load();
  const s = analyse(points, log, {}).stats;
  assert.equal((s.distanceM / 1000).toFixed(2), "10.75");
  assert.equal(clockSec(s.start).slice(0, 5), "10:34");
  assert.equal(clockSec(s.end).slice(0, 5), "15:01");
  assert.equal(Math.round(s.movingMs / 60_000), 117, "1 u 57 min");
  assert.equal(Math.round(s.pauseMs / 60_000), 42);
  assert.equal(s.interruptions, 0);
  // Totale duur = rijtijd + stilstand + middagpauze (geen gat in de optelling).
  assert.ok(Math.abs(s.durationMs - (s.movingMs + s.stoppedMs + s.pauseMs)) < 60_000);
  const rows = Object.fromEntries(statRows(analyse(points, log, {})).map((r) => [r.key, r.kind]));
  assert.equal(rows.vertrek, "gemeten");
  assert.equal(rows.einde, "gemeten");
  assert.equal(rows.middagpauze, "gemeten");
  assert.equal(rows.afstand, "afgeleid");
  assert.equal(rows.verplaatsing, "afgeleid");
});
