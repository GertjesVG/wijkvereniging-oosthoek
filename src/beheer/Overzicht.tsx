// Algemeen › Dashboard: het hoofddashboard van de vereniging. Eén kaart per evenement (status en aantallen), de meldingen
// die aandacht vragen en de geplande activiteiten van alle evenementen samen. Alleen lezen: elke kaart en melding leidt
// naar het onderdeel waar je iets doet. Zonder namen, adressen of e-mailadressen van deelnemers.
// Daarnaast de pagina van een evenement dat nog in voorbereiding is (Paasfeest, Wijkfeest, Jubilarissen).
import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { NewsletterSummary } from "../communicatie/api";
import { brusselsToMs } from "../evenement/fase";
import type { AdminEventSummary } from "../inschrijving/api";
import type { AdminMe, GarageDashboard, GarageEvent } from "../garage/api";
import { garage } from "../garage/client";
import { api, type AdminEventPhase } from "./client";
import { comm, garageComm } from "./communicatie/api";
import { EventIcon } from "./iconen";
import { EVENTS, commHref, eventOf, garageHref, settingsHref, sinterklaasHref, type EventKey, type PlannedEvent } from "./navigatie";
import { jsonRequest } from "./media/mediaClient";

type Settled<T> = { ok: true; value: T } | { ok: false };
const settle = <T,>(p: Promise<T>): Promise<Settled<T>> => p.then((value) => ({ ok: true as const, value }), () => ({ ok: false as const }));

type Connection = { mailScript: { configured: boolean; lastContact: string | null } };

type Data = {
  phase: Settled<AdminEventPhase>;
  garageEvents: Settled<GarageEvent[]>;
  garageDash: Settled<GarageDashboard> | null;
  connection: Settled<Connection>;
  mails: NewsletterSummary[];
};

const when = new Intl.DateTimeFormat("nl-BE", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Brussels" });
const whenDay = new Intl.DateTimeFormat("nl-BE", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Brussels" });
const dayNumber = new Intl.DateTimeFormat("nl-BE", { day: "numeric", timeZone: "Europe/Brussels" });
const monthShort = new Intl.DateTimeFormat("nl-BE", { month: "short", timeZone: "Europe/Brussels" });
const today = new Intl.DateTimeFormat("nl-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Brussels" });

// "2026-11-28" → het moment 12:00 Belgische tijd die dag (alleen om te sorteren en de dag te tonen).
const dayMs = (date: string | null | undefined) => (date ? brusselsToMs(`${date}T12:00`) : null);
const isoMs = (iso: string | null | undefined) => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(ms) ? null : ms;
};

type Planned = { at: number; allDay: boolean; title: string; event: EventKey; href: string };
type Alert = { tone: "bad" | "warn" | "info"; text: string; href: string; event: EventKey | null };

const SHOW_LABEL = { site: "de Sinterklaaswebsite", bedankt: "de bedankpagina" } as const;
const STAGE_LABEL = {
  seizoen: "Seizoen loopt",
  "afsluiting-wacht": "Afsluiting wacht",
  afgesloten: "Afgesloten",
  voorbereiding: "Voorbereiding",
} as const;
const GARAGE_STATE = { concept: "Concept", gepland: "Gepland", afgesloten: "Afgesloten" } as const;
const GARAGE_REG = { open: "Inschrijven is open", upcoming: "Inschrijven opent later", closed: "Inschrijven is dicht" } as const;

function planning(data: Data, events: AdminEventSummary[], now: number): Planned[] {
  const list: Planned[] = [];
  if (data.phase.ok) {
    const { phase, years } = data.phase.value;
    const next = isoMs(phase.next?.at);
    if (phase.next && next) list.push({ at: next, allDay: false, title: `Website toont vanzelf ${SHOW_LABEL[phase.next.show]} (${phase.next.year})`, event: "sinterklaas", href: sinterklaasHref("planning") });
    for (const y of years) {
      const day = dayMs(y.eventDate);
      if (day) list.push({ at: day, allDay: !y.departureTime, title: `${y.title}${y.departureTime ? ` · vertrek ${y.departureTime}` : ""}`, event: "sinterklaas", href: sinterklaasHref("instellingen") });
    }
  }
  for (const e of events) {
    if (!e.period) continue;
    const opens = isoMs(e.period.opensAt);
    const closes = isoMs(e.period.closesAt);
    if (opens) list.push({ at: opens, allDay: false, title: `Inschrijven opent · ${e.title}`, event: "sinterklaas", href: sinterklaasHref("inschrijvingen") });
    if (closes) list.push({ at: closes, allDay: false, title: `Inschrijven sluit · ${e.title}`, event: "sinterklaas", href: sinterklaasHref("inschrijvingen") });
  }
  if (data.garageEvents.ok) {
    for (const e of data.garageEvents.value) {
      if (e.status === "afgesloten") continue;
      if (e.status === "gepland" && e.period) {
        const opens = isoMs(e.period.opensAt);
        const closes = isoMs(e.period.closesAt);
        if (opens) list.push({ at: opens, allDay: false, title: `Inschrijven opent · ${e.title}`, event: "garage", href: garageHref("instellingen") });
        if (closes) list.push({ at: closes, allDay: false, title: `Inschrijven sluit · ${e.title}`, event: "garage", href: garageHref("instellingen") });
      }
      const map = isoMs(e.mapPublishAt);
      if (e.status === "gepland" && map && !e.mapPublishedAt) list.push({ at: map, allDay: false, title: `Verkoopkaart wordt openbaar · ${e.title}`, event: "garage", href: garageHref("verkoopkaart") });
      const day = e.eventDate ? brusselsToMs(`${e.eventDate}T${e.startTime ?? "12:00"}`) : null;
      if (day) list.push({ at: day, allDay: !e.startTime, title: `${e.title}${e.startTime ? ` · ${e.startTime}${e.endTime ? `–${e.endTime}` : ""}` : ""}`, event: "garage", href: garageHref("dashboard") });
    }
  }
  for (const m of data.mails) {
    const at = m.status === "gepland" ? isoMs(m.scheduledAt) : null;
    if (at) list.push({ at, allDay: false, title: `Mail "${m.name}" wordt verstuurd`, event: m.eventId.startsWith("garageverkoop-") ? "garage" : "sinterklaas", href: commHref("berichten", m.eventId) });
  }
  const seen = new Set<string>();
  return list
    .filter((p) => p.at > now)
    .sort((a, b) => a.at - b.at)
    .filter((p) => {
      const key = `${p.at}|${p.title}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 8);
}

function alerts(data: Data, events: AdminEventSummary[], now: number): Alert[] {
  const list: Alert[] = [];
  if (data.connection.ok) {
    const { configured, lastContact } = data.connection.value.mailScript;
    const contact = isoMs(lastContact);
    if (!configured) list.push({ tone: "bad", text: "Het mailscript is niet ingesteld: er vertrekken geen mails.", href: settingsHref("systeem"), event: null });
    else if (!contact || now - contact > 20 * 60_000)
      list.push({ tone: "warn", text: "Het mailscript heeft de laatste 20 minuten geen contact gehad. Mails wachten tot het weer draait.", href: settingsHref("systeem"), event: null });
  }
  const current = events[0];
  if (current) {
    if (current.pendingDecisions.length) list.push({ tone: "warn", text: `${current.title}: ${current.pendingDecisions.length} beslissing(en) nog goed te keuren voor de inschrijving open kan.`, href: sinterklaasHref("inschrijvingen"), event: "sinterklaas" });
    if (current.mail.failed) list.push({ tone: "bad", text: `${current.title}: ${current.mail.failed} bevestigingsmail(s) niet verstuurd.`, href: sinterklaasHref("inschrijvingen"), event: "sinterklaas" });
    if (current.addressReview) list.push({ tone: "warn", text: `${current.title}: ${current.addressReview} adres(sen) na te kijken.`, href: sinterklaasHref("inschrijvingen"), event: "sinterklaas" });
  }
  if (data.garageDash?.ok) {
    const d = data.garageDash.value;
    const check = d.associations.reduce((n, a) => n + a.byStatus.te_controleren, 0) + d.unassigned;
    const fresh = d.associations.reduce((n, a) => n + a.byStatus.nieuw, 0);
    const noPos = d.associations.reduce((n, a) => n + a.withoutPosition, 0);
    if (check) list.push({ tone: "warn", text: `Garageverkoop: ${check} inschrijving(en) te controleren.`, href: garageHref("inschrijvingen", null, { status: "te_controleren" }), event: "garage" });
    if (fresh) list.push({ tone: "info", text: `Garageverkoop: ${fresh} nieuwe inschrijving(en) wachten op goedkeuring.`, href: garageHref("inschrijvingen", null, { status: "nieuw" }), event: "garage" });
    if (noPos) list.push({ tone: "info", text: `Garageverkoop: ${noPos} verkooplocatie(s) nog zonder plaats op de kaart.`, href: garageHref("kaart"), event: "garage" });
  }
  const failed = [data.phase, data.garageEvents, data.connection].filter((s) => !s.ok).length;
  if (failed) list.push({ tone: "info", text: "Niet alle gegevens konden geladen worden. Vernieuw de pagina om het opnieuw te proberen.", href: "#dashboard", event: null });
  return list;
}

function Badge({ tone, children }: { tone: "ok" | "warn" | "bad" | "muted" | "brand"; children: React.ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

function Figure({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="ev-figure">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function EventCard({ eventKey, status, tone, figures, lines, href, compact = false }: {
  eventKey: EventKey;
  status: string;
  tone: "ok" | "warn" | "bad" | "muted" | "brand";
  figures: { value: string | number; label: string }[];
  lines: string[];
  href: string;
  compact?: boolean;
}) {
  const def = eventOf(eventKey);
  return (
    <a className={`ev-card ev-${eventKey} ${def.state === "voorbereiding" ? "is-planned" : ""} ${compact ? "ev-card-compact" : ""}`} href={href}>
      <div className="ev-card-head">
        <span className="ev-icon" aria-hidden="true">
          <EventIcon event={eventKey} size={22} />
        </span>
        <div>
          <h3>{def.label}</h3>
          <Badge tone={tone}>{status}</Badge>
        </div>
      </div>
      {figures.length > 0 && (
        <div className="ev-figures">
          {figures.map((f) => (
            <Figure key={f.label} value={f.value} label={f.label} />
          ))}
        </div>
      )}
      {lines.map((l) => (
        <p key={l} className="ev-line">
          {l}
        </p>
      ))}
      <span className="ev-open">
        {compact ? "" : def.state === "voorbereiding" ? "Bekijken " : "Openen "}
        <ArrowRight size={15} aria-hidden="true" />
      </span>
    </a>
  );
}

export function Overzicht({ me, events }: { me: AdminMe; events: AdminEventSummary[] }) {
  const [data, setData] = useState<Data | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    (async () => {
      const [phase, garageEvents, connection, sintMails] = await Promise.all([
        settle(api.sinterklaas()),
        settle(garage.events()),
        settle(jsonRequest<Connection>("/api/beheer/status", "GET", "/verbinding")),
        events[0] ? settle(comm.list(events[0].id)) : Promise.resolve({ ok: false as const }),
      ]);
      const latest = garageEvents.ok ? (garageEvents.value.find((e) => e.status !== "afgesloten") ?? garageEvents.value[0]) : undefined;
      const [garageDash, garageMails] = latest
        ? await Promise.all([settle(garage.dashboard(latest.year)), settle(garageComm.list(latest.id))])
        : [null, { ok: false as const }];
      if (!alive) return;
      setData({
        phase,
        garageEvents,
        garageDash,
        connection,
        mails: [...(sintMails.ok ? sintMails.value : []), ...(garageMails.ok ? garageMails.value : [])],
      });
    })();
    return () => {
      alive = false;
    };
  }, [events]);

  const sint = events[0];
  const phase = data?.phase.ok ? data.phase.value.phase : null;
  const garageList = data?.garageEvents.ok ? data.garageEvents.value : null;
  const garageEvent = garageList ? (garageList.find((e) => e.status !== "afgesloten") ?? garageList[0]) : null;
  const dash = data?.garageDash?.ok ? data.garageDash.value : null;
  // Zoals het Garageverkoop-overzicht: alle inschrijvingen (ook die nog zonder wijk) zonder de geannuleerde.
  const garageActive = dash ? dash.total - dash.associations.reduce((n, a) => n + a.byStatus.geannuleerd, 0) : null;
  const garageLocations = dash ? dash.associations.reduce((n, a) => n + a.locations, 0) : null;
  const scheduled = data ? planning(data, events, now) : [];
  const notes = data ? alerts(data, events, now) : [];
  const firstName = me.name && me.name !== "Verenigingswachtwoord" ? me.name.split(" ")[0] : null;

  return (
    <div className="overview">
      <section className="overview-hero">
        <div>
          <p className="eyebrow">VZW WIJKVERENIGING OOSTHOEK</p>
          <h1>{firstName ? `Welkom, ${firstName}` : "Welkom in het beheer"}</h1>
          <p className="muted">
            {today.format(new Date(now))} · Alle evenementen en de vereniging op één plek.
          </p>
        </div>
      </section>

      <section aria-labelledby="ov-events">
        <div className="section-head">
          <h2 id="ov-events">Evenementen</h2>
        </div>
        <div className="ev-grid ev-grid-active">
          <EventCard
            eventKey="sinterklaas"
            status={phase ? STAGE_LABEL[phase.stage] : "Laden…"}
            tone={phase?.stage === "seizoen" ? "ok" : phase?.stage === "afsluiting-wacht" ? "warn" : "muted"}
            figures={
              sint
                ? [
                    { value: sint.registrations, label: "inschrijvingen" },
                    { value: sint.active, label: "kinderen" },
                  ]
                : []
            }
            lines={[sint ? sint.title : "Nog geen evenementjaar", phase ? `Bezoekers zien ${SHOW_LABEL[phase.show]}` : ""].filter(Boolean)}
            href={sinterklaasHref("dashboard")}
          />
          <EventCard
            eventKey="garage"
            status={garageEvent ? GARAGE_STATE[garageEvent.status] : data ? "Nog geen jaar" : "Laden…"}
            tone={garageEvent?.status === "gepland" ? "ok" : "muted"}
            figures={
              garageActive !== null
                ? [
                    { value: garageActive, label: "inschrijvingen" },
                    { value: garageLocations ?? 0, label: "verkooplocaties" },
                  ]
                : []
            }
            lines={
              garageEvent
                ? [
                    garageEvent.eventDate ? `${garageEvent.title} · ${whenDay.format(new Date(dayMs(garageEvent.eventDate)!))}` : `${garageEvent.title} · datum volgt`,
                    GARAGE_REG[garageEvent.registration],
                  ]
                : ["Oosthoek en Hemelrijk samen"]
            }
            href={garageHref("dashboard")}
          />
        </div>
        <p className="ev-subhead">In voorbereiding</p>
        <div className="ev-grid ev-grid-planned">
          {EVENTS.filter((e) => e.state === "voorbereiding").map((e) => (
            <EventCard key={e.key} eventKey={e.key} status="Nog geen editie" tone="brand" figures={[]} lines={[]} href={e.href} compact />
          ))}
        </div>
      </section>

      <div className="overview-cols">
        <section className="panel" aria-labelledby="ov-alerts">
          <div className="section-head">
            <h2 id="ov-alerts">Meldingen</h2>
            {data && <Badge tone={notes.some((n) => n.tone === "bad") ? "bad" : notes.length ? "warn" : "ok"}>{notes.length ? `${notes.length} open` : "Alles in orde"}</Badge>}
          </div>
          {!data ? (
            <p className="muted">Laden…</p>
          ) : notes.length === 0 ? (
            <p className="alert-empty">
              <CircleCheck size={18} aria-hidden="true" /> Geen meldingen. Alles loopt zoals gepland.
            </p>
          ) : (
            <ul className="alert-list">
              {notes.map((n) => (
                <li key={n.text} className={`alert alert-${n.tone}`}>
                  <a href={n.href}>
                    {n.tone === "bad" ? <CircleAlert size={18} aria-hidden="true" /> : n.tone === "warn" ? <TriangleAlert size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}
                    <span>{n.text}</span>
                    <ArrowRight size={15} aria-hidden="true" className="alert-go" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="ov-plan">
          <div className="section-head">
            <h2 id="ov-plan">Gepland</h2>
            <CalendarDays size={18} aria-hidden="true" className="muted" />
          </div>
          {!data ? (
            <p className="muted">Laden…</p>
          ) : scheduled.length === 0 ? (
            <p className="alert-empty">Er staat nog niets gepland.</p>
          ) : (
            <ol className="plan-list">
              {scheduled.map((p) => (
                <li key={`${p.at}-${p.title}`}>
                  <a href={p.href}>
                    <span className="plan-date" aria-hidden="true">
                      <strong>{dayNumber.format(new Date(p.at))}</strong>
                      <span>{monthShort.format(new Date(p.at)).replace(".", "")}</span>
                    </span>
                    <span className="plan-text">
                      <strong>{p.title}</strong>
                      <span className="muted small">
                        {eventOf(p.event).label} · {(p.allDay ? whenDay : when).format(new Date(p.at))}
                      </span>
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------- Evenement in voorbereiding ----------

const BLOCKS = [
  { title: "Inschrijvingen", text: "Online inschrijven met een eigen periode, maximum en bevestiging." },
  { title: "Communicatie", text: "Mails en nieuwsbrieven aan de deelnemers via de centrale module." },
  { title: "Websitepagina", text: "Een eigen pagina met teksten en afbeeldingen per jaar." },
  { title: "Jaarplanning", text: "Elk jaar opnieuw voorbereiden, plannen en automatisch publiceren." },
  { title: "Toegangsrechten", text: "Nu alleen de hoofdbeheerder; later per evenement toe te kennen in Gebruikersbeheer." },
  { title: "Privacy en bewaren", text: "Dezelfde privacyverklaring en bewaartermijnen als de andere evenementen." },
];

export function GeplandEvenement({ event }: { event: PlannedEvent }) {
  const def = eventOf(event);
  return (
    <section className="panel planned" aria-labelledby="planned-title">
      <div className="planned-head">
        <span className="ev-icon ev-icon-large" aria-hidden="true">
          <EventIcon event={event} size={30} />
        </span>
        <div>
          <p className="eyebrow">EVENEMENT</p>
          <h2 id="planned-title">{def.label}</h2>
          <Badge tone="brand">In voorbereiding</Badge>
        </div>
      </div>
      <p className="planned-lead">
        De plaats voor {def.label} staat klaar in het beheer, maar er is nog geen editie ingesteld. Zodra het bestuur datum, plaats en
        deelnamevoorwaarden vastlegt, krijgt {def.label} dezelfde bouwstenen als Sinterklaas en Garageverkoop:
      </p>
      <ul className="planned-blocks">
        {BLOCKS.map((b) => (
          <li key={b.title}>
            <strong>{b.title}</strong>
            <span className="muted small">{b.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
