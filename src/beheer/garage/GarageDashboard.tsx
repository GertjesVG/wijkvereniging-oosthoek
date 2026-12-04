// Garageverkoop › Overzicht (ontwerp §15, opdracht 04-12-2026 §17): tellingen voor beide wijken zonder namen of adressen
// van deelnemers, de status van dit jaar en meldingen die elk naar het scherm leiden waar je het oplost.
import { Mail, RefreshCw } from "lucide-react";
import type { MailConnection } from "../../communicatie/api";
import { CONNECTION_LABELS, shortName } from "../../communicatie/verbinding";
import type { AdminMe, GarageDashboard as DashboardData, GarageEvent, GarageStatus } from "../../garage/api";
import { GARAGE_STATUSES } from "../../garage/regels";
import { garage } from "../../garage/client";
import { mailConnections } from "../communicatie/api";
import { garageHref } from "../navigatie";
import { ErrorNote, formatDateTime } from "../ui";
import { EVENT_STATUS_LABELS, PanelHead, REGISTRATION_STATE_LABELS, STATUS_LABELS, eventDateText, useLoad, type GarageContext } from "./ui";

// Wat er hierna van vanzelf of door een beheerder moet gebeuren, uit de instellingen van het jaar.
function nextAction(event: GarageEvent, now = new Date().toISOString()): string {
  const steps: { at: string; text: string }[] = [];
  if (event.status === "gepland") {
    if (event.period) {
      steps.push({ at: event.period.opensAt, text: "Inschrijven opent" }, { at: event.period.closesAt, text: "Inschrijven sluit" });
    }
    if (event.mapPublishAt && !event.mapPublishedAt) steps.push({ at: event.mapPublishAt, text: "De verkoopkaart wordt openbaar" });
  }
  if (event.eventDate) steps.push({ at: `${event.eventDate}T${event.startTime ?? "00:00"}`, text: "De Garageverkoop zelf" });
  const next = steps.filter((s) => s.at > now).sort((a, b) => a.at.localeCompare(b.at))[0];
  if (next) return `${next.text}: ${formatDateTime(next.at)}`;
  if (event.status === "concept") return "Nog niets gepland: zet het jaar op Gepland bij Instellingen.";
  return "Geen geplande actie meer.";
}

const DAY = 86_400_000;
// Hoe lang inschrijven nog kan (of wanneer het opent), in gewone woorden.
function periodText(event: GarageEvent, now = Date.now()): string {
  if (!event.period) return "Nog geen inschrijvingsperiode ingesteld";
  const opens = Date.parse(event.period.opensAt);
  const closes = Date.parse(event.period.closesAt);
  const days = (ms: number) => Math.ceil(ms / DAY);
  if (event.registration === "upcoming" || now < opens) return `Opent over ${days(opens - now)} ${days(opens - now) === 1 ? "dag" : "dagen"} (${formatDateTime(event.period.opensAt)})`;
  if (event.registration === "open" && now < closes) {
    const left = days(closes - now);
    return `Nog ${left} ${left === 1 ? "dag" : "dagen"} (sluit ${formatDateTime(event.period.closesAt)})`;
  }
  return `Afgelopen (sloot ${formatDateTime(event.period.closesAt)})`;
}

type Alert = { tone: "warn" | "info"; text: string; href?: string; link?: string };

// Actiegerichte meldingen: alleen wat deze rol kan oplossen, met een link naar dat scherm. Een wijkbeheerder telt alleen
// de eigen wijk mee; inschrijvingen zonder wijk corrigeert de hoofdbeheerder (de tellingen hierboven tonen wel alles).
function alertsFor(event: GarageEvent, d: DashboardData, connections: MailConnection[], me: Pick<AdminMe, "role" | "associationId">, now = Date.now()): Alert[] {
  const main = me.role === "hoofdbeheerder";
  const manager = main || me.role === "garage_beheerder";
  const list: Alert[] = [];
  const own = main ? d.associations : d.associations.filter((a) => a.id === me.associationId);
  const sum = (pick: (a: DashboardData["associations"][number]) => number) => own.reduce((n, a) => n + pick(a), 0);
  const toCheck = (main ? d.unassigned : 0) + sum((a) => a.byStatus.te_controleren);
  const fresh = sum((a) => a.byStatus.nieuw);
  const failed = sum((a) => a.mail.failed);
  const uncertain = sum((a) => a.mail.uncertain);
  const noPosition = sum((a) => a.withoutPosition);
  if (main && !event.dateConfirmed)
    list.push({ tone: "warn", text: "De datum is nog niet bevestigd: niets wordt als definitief getoond en er is geen drukklare flyer.", href: garageHref("instellingen"), link: "Datum nakijken en bevestigen" });
  if (main && event.status === "concept") list.push({ tone: "info", text: "Dit jaar staat nog in concept: bezoekers zien het niet.", href: garageHref("instellingen"), link: "Naar de instellingen" });
  if (manager && toCheck > 0)
    list.push({ tone: "warn", text: `${toCheck} ${toCheck === 1 ? "inschrijving moet" : "inschrijvingen moeten"} nagekeken worden (adres of wijk onzeker).`, href: garageHref("inschrijvingen", null, { status: "te_controleren" }), link: "Nakijken" });
  if (manager && fresh > 0) list.push({ tone: "info", text: `${fresh} ${fresh === 1 ? "nieuwe inschrijving wacht" : "nieuwe inschrijvingen wachten"} op goedkeuring.`, href: garageHref("inschrijvingen", null, { status: "nieuw" }), link: "Bekijken" });
  if (manager && failed + uncertain > 0)
    list.push({
      tone: "warn",
      text: `${failed ? `${failed} ${failed === 1 ? "mail is" : "mails zijn"} mislukt` : ""}${failed && uncertain ? " en " : ""}${uncertain ? `${uncertain} ${uncertain === 1 ? "mail is" : "mails zijn"} onzeker (niet blind opnieuw versturen)` : ""}.`,
      href: garageHref("verzendhistoriek"),
      link: "Naar de verzendhistoriek",
    });
  for (const c of connections) {
    if (!c.canManage) continue;
    const who = shortName(c.name);
    if (c.state !== "verbonden" && (c.autoReceipt || c.autoApproval || c.counts.wachtend > 0))
      list.push({ tone: "warn", text: `De e-mailverbinding van ${who} is ${CONNECTION_LABELS[c.state].toLowerCase()}: mails van ${who} wachten.`, href: garageHref("mail"), link: "Verbinding herstellen" });
    else if (c.quota.reached) list.push({ tone: "warn", text: `Het dagquotum van Gmail ${who} is bereikt: de rest vertrekt morgen.`, href: garageHref("mail"), link: "Details" });
    else if (!c.sending) list.push({ tone: "info", text: `De verzending van ${who} staat op pauze.`, href: garageHref("mail"), link: "Hervatten" });
  }
  if (manager && noPosition > 0)
    list.push({ tone: "info", text: `${noPosition} ${noPosition === 1 ? "verkooplocatie staat" : "verkooplocaties staan"} nog niet op de kaart.`, href: garageHref("kaart"), link: "Op de kaart aanduiden" });
  if (event.registration === "open" && event.period) {
    const left = Date.parse(event.period.closesAt) - now;
    if (left > 0 && left < 7 * DAY) list.push({ tone: "info", text: `Inschrijven sluit binnen ${Math.ceil(left / DAY)} ${Math.ceil(left / DAY) === 1 ? "dag" : "dagen"}.` });
  }
  if (main && event.status === "gepland" && event.registration === "closed" && !event.mapPublic && !event.mapPublishAt)
    list.push({ tone: "info", text: "Inschrijven is dicht en de verkoopkaart is nog niet openbaar.", href: garageHref("verkoopkaart"), link: "Kaart publiceren" });
  return list;
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function GarageDashboard({ ctx }: { ctx: GarageContext }) {
  const { me, event } = ctx;
  const year = event!.year;
  const manager = me.role !== "alleen_lezen";
  const dash = useLoad(() => garage.dashboard(year), [year]);
  // De e-mailverbindingen (status, quotum): alleen voor wie mails beheert.
  const conns = useLoad(() => (manager ? mailConnections.list().catch(() => null) : Promise.resolve(null)), [manager]);
  // Straten tellen uit de kaartgegevens (volle locaties van de eigen wijken, van de rest alleen wat openbaar is).
  const map = useLoad(() => garage.map(year), [year]);
  // Het logboek kent geen persoonsgegevens; alleen lezen krijgt het niet.
  const canLog = me.role !== "alleen_lezen";
  const log = useLoad(() => (canLog ? garage.log() : Promise.resolve([])), [canLog]);

  const d = dash.data;
  const totals = (d?.associations ?? []).reduce(
    (t, a) => {
      for (const s of GARAGE_STATUSES) t.status[s] += a.byStatus[s];
      t.locations += a.locations;
      t.publicLocations += a.publicLocations;
      t.withoutPosition += a.withoutPosition;
      return t;
    },
    { status: Object.fromEntries(GARAGE_STATUSES.map((s) => [s, 0])) as Record<GarageStatus, number>, locations: 0, publicLocations: 0, withoutPosition: 0 },
  );
  const registered = (a: { byStatus: Record<GarageStatus, number> }) => GARAGE_STATUSES.filter((s) => s !== "geannuleerd").reduce((n, s) => n + a.byStatus[s], 0);
  const toCheck = (d?.unassigned ?? 0) + totals.status.te_controleren;
  const streets = map.data ? new Set([...map.data.locations.map((l) => l.street), ...map.data.others.map((l) => l.street)].map((s) => s.toLowerCase())).size : null;
  const recent = (log.data ?? []).filter((l) => l.eventId === event!.id).slice(0, 8);
  const connections = conns.data?.available ? conns.data.connections : [];
  const mail = (d?.associations ?? []).reduce((t, a) => ({ sent: t.sent + a.mail.sent, waiting: t.waiting + a.mail.waiting, failed: t.failed + a.mail.failed, uncertain: t.uncertain + a.mail.uncertain }), {
    sent: 0,
    waiting: 0,
    failed: 0,
    uncertain: 0,
  });
  const alerts = d ? alertsFor(event!, d, connections, me) : [];

  return (
    <>
      <section className="panel" aria-labelledby="gd-title">
        <PanelHead id="gd-title" title="Overzicht" hint="Tellingen voor beide wijken. Zonder namen, e-mailadressen of adressen van deelnemers.">
          {manager && (
            <a className="btn btn-small" href={garageHref("communicatie")}>
              <Mail size={15} aria-hidden="true" />
              Mail aan de deelnemers
            </a>
          )}
          <button type="button" className="btn btn-small btn-quiet" onClick={() => { void dash.reload(); void map.reload(); void log.reload(); void conns.reload(); }} disabled={dash.loading}>
            <RefreshCw size={15} aria-hidden="true" />
            Vernieuwen
          </button>
        </PanelHead>
        <ErrorNote>{dash.error}</ErrorNote>
        {!d && !dash.error && <p className="muted">Cijfers laden…</p>}
        {d && (
          <>
            <dl className="stats">
              <Stat label="Inschrijvingen" value={d.total - totals.status.geannuleerd} hint="zonder geannuleerde" />
              {d.associations.map((a) => (
                <Stat key={a.id} label={`Deelnemers ${a.name}`} value={registered(a)} hint={a.active ? undefined : "doet dit jaar niet mee"} />
              ))}
              <Stat label="Nieuw" value={totals.status.nieuw} hint="wachten op goedkeuring" />
              <Stat label="Te controleren" value={toCheck} hint={d.unassigned ? `${d.unassigned} zonder vaste wijk` : "wijk of adres onzeker"} />
              <Stat label="Goedgekeurd" value={totals.status.goedgekeurd} />
              <Stat label="Bevestigd" value={totals.status.bevestigd} />
              <Stat label="Geannuleerd" value={totals.status.geannuleerd} />
              <Stat label="Locaties op de kaart" value={totals.locations - totals.withoutPosition} hint={`${totals.publicLocations} openbaar${totals.withoutPosition ? `, ${totals.withoutPosition} nog zonder plaats` : ""}`} />
              <Stat label="Deelnemende straten" value={streets ?? "–"} hint={map.error ? "kaartgegevens niet beschikbaar" : "met een verkooplocatie"} />
              <Stat label="Bevestigingsmails verzonden" value={mail.sent} />
              <Stat label="Mails wachtend" value={mail.waiting} />
              <Stat label="Mails mislukt of onzeker" value={mail.failed + mail.uncertain} hint={mail.uncertain ? `${mail.uncertain} onzeker` : undefined} />
            </dl>
            {alerts.length > 0 && (
              <ul className="gv-alerts" aria-label="Wat aandacht vraagt">
                {alerts.map((a) => (
                  <li key={a.text} className={`note${a.tone === "warn" ? " note-warn" : ""}`}>
                    {a.text}
                    {a.href && (
                      <>
                        {" "}
                        <a href={a.href}>{a.link}</a>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <section className="panel" aria-labelledby="gd-status">
        <h2 id="gd-status">Status van dit jaar</h2>
        <dl className="gv-facts">
          <div>
            <dt>Evenement</dt>
            <dd>
              <span className={`badge badge-${event!.status === "gepland" ? "ok" : event!.status === "concept" ? "warn" : "muted"}`}>{EVENT_STATUS_LABELS[event!.status]}</span>{" "}
              {eventDateText(event!)}
            </dd>
          </div>
          <div>
            <dt>Datum</dt>
            <dd>
              <span className={`badge badge-${event!.dateConfirmed ? "ok" : "warn"}`}>{event!.dateConfirmed ? "Bevestigd" : "Voorlopig, nog niet bevestigd"}</span>
            </dd>
          </div>
          <div>
            <dt>Inschrijven</dt>
            <dd>
              <span className={`badge badge-${event!.registration === "open" ? "ok" : event!.registration === "upcoming" ? "warn" : "muted"}`}>
                {REGISTRATION_STATE_LABELS[event!.registration]}
              </span>{" "}
              <small className="muted">{periodText(event!)}</small>
            </dd>
          </div>
          <div>
            <dt>Verkoopkaart</dt>
            <dd>
              <span className={`badge badge-${event!.mapPublic ? "ok" : "muted"}`}>{event!.mapPublic ? "Openbaar" : "Niet openbaar"}</span>
              {!event!.mapPublic && event!.mapPublishAt && <small className="muted"> gepland: {formatDateTime(event!.mapPublishAt)}</small>}
            </dd>
          </div>
          <div>
            <dt>Flyer</dt>
            <dd>
              <span className={`badge badge-${event!.flyerPublishedAt ? "ok" : "muted"}`}>{event!.flyerPublishedAt ? "Gepubliceerd" : "Niet gepubliceerd"}</span>
              {!event!.flyerPublishedAt && event!.flyerPublishAt && <small className="muted"> gepland: {formatDateTime(event!.flyerPublishAt)}</small>}
              {!event!.dateConfirmed && <small className="muted"> · alleen een ontwerp zolang de datum niet bevestigd is</small>}
            </dd>
          </div>
          {connections.map((c) => (
            <div key={c.associationId}>
              <dt>E-mail {shortName(c.name)}</dt>
              <dd>
                <span className={`badge badge-${c.state === "verbonden" ? "ok" : c.state === "tijdelijk" ? "warn" : "muted"}`}>{CONNECTION_LABELS[c.state]}</span>
                {!c.sending && <small className="muted"> · verzending op pauze</small>}
                {c.quota.reached && <small className="muted"> · dagquotum bereikt</small>}
                {c.canManage && (
                  <>
                    {" "}
                    <a href={garageHref("mail")}>Bekijken</a>
                  </>
                )}
              </dd>
            </div>
          ))}
          <div>
            <dt>Volgende geplande actie</dt>
            <dd>{nextAction(event!)}</dd>
          </div>
        </dl>
      </section>

      {d && (
        <section className="panel" aria-labelledby="gd-wijken">
          <h2 id="gd-wijken">Inschrijvingsstatus per wijk</h2>
          <div className="table-wrap">
            <table className="history">
              <thead>
                <tr>
                  <th scope="col">Wijk</th>
                  {GARAGE_STATUSES.map((s) => (
                    <th scope="col" key={s}>
                      {STATUS_LABELS[s]}
                    </th>
                  ))}
                  <th scope="col">Locaties</th>
                  <th scope="col">Openbaar</th>
                  <th scope="col">Zonder positie</th>
                  <th scope="col">Niet publiek</th>
                  <th scope="col">Ingetrokken</th>
                  <th scope="col">Mails verzonden</th>
                  <th scope="col">Wachtend</th>
                  <th scope="col">Mislukt / onzeker</th>
                </tr>
              </thead>
              <tbody>
                {d.associations.map((a) => (
                  <tr key={a.id}>
                    <th scope="row">{a.name}</th>
                    {GARAGE_STATUSES.map((s) => (
                      <td key={s}>{a.byStatus[s]}</td>
                    ))}
                    <td>{a.locations}</td>
                    <td>{a.publicLocations}</td>
                    <td>{a.withoutPosition}</td>
                    <td>{a.notPublic}</td>
                    <td>{a.withdrawn}</td>
                    <td>{a.mail.sent}</td>
                    <td>{a.mail.waiting}</td>
                    <td>
                      {a.mail.failed} / {a.mail.uncertain}
                    </td>
                  </tr>
                ))}
                {d.unassigned > 0 && (
                  <tr>
                    <th scope="row">Wijk nog te kiezen</th>
                    <td colSpan={GARAGE_STATUSES.length + 8}>{d.unassigned}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {canLog && (
        <section className="panel" aria-labelledby="gd-recent">
          <h2 id="gd-recent">Recente wijzigingen</h2>
          <p className="muted small">Wie wat deed, zonder gegevens van deelnemers. Alleen binnen je toegekende rechten.</p>
          <ErrorNote>{log.error}</ErrorNote>
          {log.data && recent.length === 0 && <p className="empty">Nog geen wijzigingen voor dit jaar.</p>}
          {recent.length > 0 && (
            <ul className="gv-log">
              {recent.map((l) => (
                <li key={l.id}>
                  <span className="muted small">{formatDateTime(l.at)}</span> <strong>{l.action}</strong>
                  <span className="muted small"> · {l.userName ?? "bezoeker of verenigingswachtwoord"}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
