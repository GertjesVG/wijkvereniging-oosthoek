// Het statistiekenoverzicht van een gereden route, één keer opgesteld voor het scherm, Excel, PDF en HTML.
// Elke waarde zegt of ze gemeten is of afgeleid (berekend met een drempel), met een korte toelichting.
import { clock, duration, km, LIMITS, type Analysis } from "./analyse.ts";

export type StatRow = { key: string; label: string; value: string; kind: "gemeten" | "afgeleid"; note: string };

export function statRows(a: Analysis): StatRow[] {
  const s = a.stats;
  const tests = a.sessions.filter((x) => x.test);
  const acc = s.accuracy;
  return [
    { key: "afstand", label: "Afgelegde afstand", value: km(s.distanceM), kind: "afgeleid", note: "Som van de afstanden (haversine) tussen opeenvolgende punten van de opgeschoonde lijn; onderbrekingen en pauzes tellen niet mee." },
    { key: "vertrek", label: "Werkelijke vertrektijd", value: clock(s.start), kind: "gemeten", note: "Tijdstip van de eerste GPS-meting van de rondrit." },
    { key: "einde", label: "Werkelijke eindtijd", value: clock(s.end), kind: "gemeten", note: "Tijdstip van de laatste GPS-meting van de rondrit." },
    { key: "duur", label: "Totale duur", value: duration(s.durationMs), kind: "gemeten", note: "Van de eerste tot de laatste meting, pauzes inbegrepen." },
    {
      key: "verplaatsing",
      label: "Effectieve verplaatsingstijd",
      value: duration(s.movingMs),
      kind: "afgeleid",
      note: `Per stuk (laatste min eerste geldige meting) min de stilstand; stilstand = minstens ${LIMITS.stopMinMs / 60_000} min binnen ${LIMITS.stopRadius} m. Pauzeknop en onderbrekingen zitten er niet in.`,
    },
    { key: "stilstand", label: "Stilstandtijd", value: duration(s.stoppedMs), kind: "afgeleid", note: "Som van alle stilstanden tijdens de opname (niet de middagpauze)." },
    {
      key: "middagpauze",
      label: "Middagpauze",
      value: s.pauseMs ? duration(s.pauseMs) : "geen",
      kind: "gemeten",
      note: s.pauseMs ? "Logboek van de pauzeknop: tijd tussen \"pauze\" en \"hervat\"; tijdens de pauze werd niets opgenomen." : "Geen pauze in het logboek.",
    },
    {
      key: "snelheid",
      label: "Gemiddelde snelheid",
      value: s.avgKmh === null ? "onbekend" : `${s.avgKmh.toLocaleString("nl-BE", { maximumFractionDigits: 1 })} km/u`,
      kind: "afgeleid",
      note: "Afstand gedeeld door de effectieve verplaatsingstijd (niet door de totale duur).",
    },
    {
      key: "punten",
      label: "Geregistreerde GPS-punten",
      value: s.points.toLocaleString("nl-BE"),
      kind: "gemeten",
      note: tests.length
        ? `Zonder ${tests.length === 1 ? "de niet-meegetelde sessie" : `${tests.length} niet-meegetelde sessies`} (testsessie of uitgesloten; ${tests.reduce((n, t) => n + t.points, 0)} punten).`
        : "Alle opgenomen punten.",
    },
    { key: "segmenten", label: "Routesegmenten", value: String(s.segments), kind: "gemeten", note: "Aantal segmenten van de meegetelde sessies; een nieuw segment begint bij de start en na elke pauze." },
    {
      key: "nauwkeurigheid",
      label: "GPS-nauwkeurigheid (mediaan)",
      value: acc.median === null ? "onbekend" : `${acc.median} m (90 % ≤ ${acc.p90} m)`,
      kind: "gemeten",
      note: `Foutmarge volgens de telefoon; ${acc.over} punten boven ${LIMITS.maxAccuracy} m (weggelaten in de opgeschoonde weergave).`,
    },
    {
      key: "onderbrekingen",
      label: "Verbindingsonderbrekingen",
      value: s.interruptions ? `${s.interruptions} · ${duration(s.gapMs)}` : "geen",
      kind: "afgeleid",
      note: `Langer dan ${LIMITS.gapMs / 60_000} minuten geen meting buiten een pauze; nooit met een lijn verbonden.`,
    },
  ];
}
