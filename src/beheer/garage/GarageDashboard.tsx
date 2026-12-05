// Garageverkoop › Overzicht (opdracht 05-12-2026 "praktische afwerking" §2): het totaal en het aantal per wijk, de
// verkooplocaties, datum en status van dit jaar en alleen de meldingen die deze rol kan oplossen, elk met een link naar dat
// scherm. Geen namen of adressen. De kaart staat één keer, bij Kaart.
import { Mail, MapPin, RefreshCw } from "lucide-react";
import type { MailConnection } from "../../communicatie/api";
import { CONNECTION_LABELS, shortName } from "../../communicatie/verbinding";
import type { AdminMe, GarageDashboard as DashboardData, GarageEvent, GarageStatus } from "../../garage/api";
import { GARAGE_STATUSES } from "../../garage/regels";
import { garage } from "../../garage/client";
import { mailConnections } from "../communicatie/api";
import { garageHref } from "../navigatie";
import { ErrorNote, formatDateTime } from "../ui";
import { EVENT_STATUS_LABELS, PanelHead, REGISTRATION_STATE_LABELS, WijkDot, eventDateText, isMainRole, useLoad, type GarageContext } from "./ui";

// Wat er hierna van vanzelf of door een beheerder moet gebeuren, uit de instellingen van het jaar.
function nextAction(event: GarageEvent, now = new Date().toISOString()): string {
  // label = hoe het moment getoond wordt als het geen uur heeft (bv. de garageverkoop zonder beginuur: alleen de datum).
  const steps: { at: string; text: string; label?: string }[] = [];
  if (event.status === "gepland") {
    if (event.period) {
      steps.push({ at: event.period.opensAt, text: "Inschrijven opent" }, { at: event.period.closesAt, text: "Inschrijven sluit" });
    }
    if (event.mapPublishAt && !event.mapPublishedAt) steps.push({ at: event.mapPublishAt, text: "De verkoopkaart wordt openbaar" });
  }
  if (event.eventDate)
    steps.push({ at: `${event.eventDate}T${event.startTime ?? "00:00"}`, text: "De Garageverkoop zelf", label: event.startTime ? undefined : eventDateText(event) });
  const next = steps.filter((s) => s.at > now).sort((a, b) => a.at.localeCompare(b.at))[0];
  if (next) return `${next.text}: ${next.label ?? formatDateTime(next.at)}`;
  if (event.status === "concept") return "Voorbereiden; zodra de datum bevestigd is, zet je het jaar op Gepland bij Instellingen.";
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
  // Voorbereiding: één rustige melding. Alles werkt al; alleen bezoekers zien nog niets en de flyer is een ontwerp.
  if (main && event.status === "concept")
    list.push({
      tone: "info",
      text: `Voorbereiding: dit jaar staat in concept, bezoekers zien nog niets.${event.dateConfirmed ? "" : event.eventDate ? " De datum is voorlopig; bevestig ze zodra beide besturen akkoord zijn." : " Vul een (voorlopige) datum in."}`,
      href: garageHref("instellingen"),
      link: "Naar de instellingen",
    });
  else if (main && !event.dateConfirmed)
    list.push({ tone: "warn", text: "De datum is nog niet bevestigd.", href: garageHref("instellingen"), link: "Datum nakijken en bevestigen" });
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
    list.push({ tone: "info", text: "Inschrijven is dicht en de publieke kaart is nog niet openbaar.", href: garageHref("instellingen"), link: "Kaart publiceren (Instellingen › Publicatie)" });
  return list;
}

type Step = { title: string; detail: string; state: "klaar" | "nu" | "later" };

// De voortgang van dit jaar in zes stappen, zoals de levenscyclus van Sinterklaas.
function lifecycle(event: GarageEvent, pending: number, approved: number, now = Date.now()): Step[] {
  const day = event.eventDate ? Date.parse(`${event.eventDate}T${event.endTime ?? "23:59"}:00`) : null;
  const closed = event.period ? now > Date.parse(event.period.closesAt) : false;
  let current: number;
  if (event.status === "afgesloten") current = 6;
  else if (day !== null && now > day) current = 5;
  else if (event.mapPublic) current = 4;
  else if (event.registration === "closed" && closed) current = pending > 0 ? 2 : 3;
  else if (event.status === "gepland" && event.dateConfirmed) current = 1;
  else current = 0;
  const steps: Omit<Step, "state">[] = [
    { title: "Voorbereiden", detail: event.dateConfirmed ? "Datum bevestigd door beide besturen" : "Datum nog voorlopig" },
    {
      title: "Inschrijvingen",
      detail: event.period ? `${REGISTRATION_STATE_LABELS[event.registration]} · ${periodText(event)}` : "Nog geen inschrijvingsperiode",
    },
    { title: "Nakijken en goedkeuren", detail: pending ? `${pending} ${pending === 1 ? "wacht" : "wachten"} op goedkeuring` : `${approved} goedgekeurd` },
    {
      title: "Kaart en flyer openbaar",
      detail: event.mapPublic ? "De verkoopkaart is openbaar" : event.mapPublishAt ? `Gepland: ${formatDateTime(event.mapPublishAt)}` : "Nog niet openbaar",
    },
    { title: "Garageverkoop", detail: eventDateText(event) },
    { title: "Afgesloten", detail: event.status === "afgesloten" ? "Dit jaar is afgesloten" : "Na de garageverkoop" },
  ];
  return steps.map((s, i) => ({ ...s, state: i < current ? "klaar" : i === current ? "nu" : "later" }));
}

type WijkCount = DashboardData["associations"][number];
const active = (a: { byStatus: Record<GarageStatus, number> }) => GARAGE_STATUSES.filter((s) => s !== "geannuleerd").reduce((n, s) => n + a.byStatus[s], 0);
const approvedOf = (a: WijkCount) => a.byStatus.goedgekeurd + a.byStatus.bevestigd;
const pendingOf = (a: WijkCount) => a.byStatus.nieuw + a.byStatus.te_controleren;

export function GarageDashboard({ ctx }: { ctx: GarageContext }) {
  const { me, event, scope, colorOf, associations } = ctx;
  const year = event!.year;
  const main = isMainRole(me);
  const manager = me.role !== "alleen_lezen";
  const dash = useLoad(() => garage.dashboard(year), [year]);
  // De e-mailverbindingen (status, quotum): alleen voor wie mails beheert.
  const conns = useLoad(() => (manager ? mailConnections.list().catch(() => null) : Promise.resolve(null)), [manager]);

  const d = dash.data;
  // Wijken die dit jaar meedoen (of al inschrijvingen hebben); met een gekozen wijk alleen die.
  const wijken = (d?.associations ?? []).filter((a) => a.active || active(a) > 0);
  const shown = scope ? wijken.filter((a) => a.id === scope) : wijken;
  const unassigned = scope ? 0 : (d?.unassigned ?? 0);
  const sum = (pick: (a: WijkCount) => number) => shown.reduce((n, a) => n + pick(a), 0);
  const registered = sum(active) + unassigned;
  const approved = sum(approvedOf);
  const pending = sum(pendingOf) + unassigned;
  const locations = sum((a) => a.locations);
  const onMap = sum((a) => a.locations - a.withoutPosition);
  const steps = lifecycle(event!, pending, approved);
  const connections = conns.data?.available ? conns.data.connections : [];
  const scoped = d ? { ...d, associations: shown, unassigned } : null;
  const alerts = scoped ? alertsFor(event!, scoped, connections, me) : [];

  const nameOf = (id: string) => associations.find((a) => a.id === id)?.name ?? id;

  return (
    <>
      <section className="panel" aria-labelledby="gd-title">
        <PanelHead
          id="gd-title"
          title={scope ? `Overzicht ${shortName(nameOf(scope))}` : "Gezamenlijk overzicht"}
          hint={scope ? "Alleen deze wijk. Kies bovenaan Beide wijken voor het geheel." : "Oosthoek en Hemelrijk organiseren samen: de aantallen van beide wijken, zonder namen of adressen."}
        >
          <div className="actions">
            {manager && (
              <a className="btn btn-small" href={garageHref("kaart")}>
                <MapPin size={15} aria-hidden="true" />
                Kaart
              </a>
            )}
            {manager && (
              <a className="btn btn-small" href={garageHref("communicatie")}>
                <Mail size={15} aria-hidden="true" />
                Mail aan de deelnemers
              </a>
            )}
            <button type="button" className="btn btn-small btn-quiet" onClick={() => { void dash.reload(); void conns.reload(); }} disabled={dash.loading}>
              <RefreshCw size={15} aria-hidden="true" />
              Vernieuwen
            </button>
          </div>
        </PanelHead>
        <ErrorNote>{dash.error}</ErrorNote>
        {!d && !dash.error && <p className="muted">Cijfers laden…</p>}
        {d && (
          <>
            <dl className="stats gv-totals">
              <div className="stat gv-total">
                <dt>{scope ? "Inschrijvingen" : "Totaal ingeschreven"}</dt>
                <dd>{registered}</dd>
                <small>{approved} goedgekeurd{pending ? ` · ${pending} te behandelen` : ""}</small>
              </div>
              {wijken.map((a) => (
                <div key={a.id} className={`stat gv-total${scope && scope !== a.id ? " is-dim" : ""}`} style={{ borderTopColor: colorOf(a.id) }}>
                  <dt>
                    <WijkDot color={colorOf(a.id)} />
                    {a.name}
                  </dt>
                  <dd>{active(a)}</dd>
                  <small>{a.active ? `${approvedOf(a)} goedgekeurd` : "doet dit jaar niet mee"}</small>
                </div>
              ))}
              {unassigned > 0 && (
                <div className="stat gv-total" style={{ borderTopColor: colorOf(null) }}>
                  <dt>Wijk nog te kiezen</dt>
                  <dd>{unassigned}</dd>
                  <small>{main ? "adres of wijk nakijken" : "de hoofdbeheerder kiest de wijk"}</small>
                </div>
              )}
              <div className="stat gv-total">
                <dt>
                  <MapPin size={15} aria-hidden="true" /> Verkooplocaties
                </dt>
                <dd>{locations}</dd>
                <small>{locations ? `${onMap} op de kaart` : "na goedkeuring krijgt elk adres een nummer"}</small>
              </div>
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
        <h2 id="gd-status">{event!.title}</h2>
        <dl className="sint-status">
          <div>
            <dt>Datum</dt>
            <dd>
              {eventDateText(event!)} <small>· {event!.eventDate ? (event!.dateConfirmed ? "bevestigd" : "voorlopig") : "nog in te vullen"}</small>
              {main && (
                <small>
                  {" "}
                  · <a href={garageHref("instellingen")}>aanpassen</a>
                </small>
              )}
            </dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              {EVENT_STATUS_LABELS[event!.status]}{" "}
              <small>· {event!.status === "gepland" ? "staat op de wijkwebsite" : "bezoekers zien nog niets"}</small>
            </dd>
          </div>
          <div>
            <dt>Inschrijven</dt>
            <dd>
              {REGISTRATION_STATE_LABELS[event!.registration]} <small>· {periodText(event!)}</small>
            </dd>
          </div>
          <div>
            <dt>Publieke kaart en flyer</dt>
            <dd>
              {event!.mapPublic ? "Openbaar" : "Nog niet openbaar"}
              {!event!.mapPublic && event!.mapPublishAt && <small> · gepland {formatDateTime(event!.mapPublishAt)}</small>}
            </dd>
          </div>
          {connections.map((c) => (
            <div key={c.associationId}>
              <dt>Gmail {shortName(c.name)}</dt>
              <dd>
                {CONNECTION_LABELS[c.state]}
                {!c.sending && <small> · verzending op pauze</small>}
                {c.quota.reached && <small> · dagquotum bereikt</small>}
                {c.canManage && (
                  <small>
                    {" "}
                    · <a href={garageHref("mail")}>bekijken</a>
                  </small>
                )}
              </dd>
            </div>
          ))}
          <div>
            <dt>Volgende stap</dt>
            <dd>{nextAction(event!)}</dd>
          </div>
        </dl>

        <h3 className="sint-subtitle">Stappen</h3>
        <ol className="sint-steps">
          {steps.map((step, i) => (
            <li key={step.title} className={`sint-step sint-step-${step.state}`} aria-current={step.state === "nu" ? "step" : undefined}>
              <span className="sint-step-number" aria-hidden="true">
                {step.state === "klaar" ? "✓" : i + 1}
              </span>
              <span>
                <strong>{step.title}</strong>
                <small>{step.detail}</small>
              </span>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
