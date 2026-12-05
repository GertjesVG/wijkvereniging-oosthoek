// Garageverkoop › Overzicht (opdracht 04-12-2026 §17, 05-12 §2): gezamenlijke tellingen, voortgang en kaart van beide wijken zonder namen of adressen
// van deelnemers, de status van dit jaar en meldingen die elk naar het scherm leiden waar je het oplost.
import { lazy, Suspense, useMemo } from "react";
import { Mail, MapPin, RefreshCw } from "lucide-react";
import type { MailConnection } from "../../communicatie/api";
import { CONNECTION_LABELS, shortName } from "../../communicatie/verbinding";
import type { AdminMe, GarageDashboard as DashboardData, GarageEvent, GarageStatus } from "../../garage/api";
import { GARAGE_STATUSES } from "../../garage/regels";
import { garage } from "../../garage/client";
import { mailConnections } from "../communicatie/api";
import { garageHref } from "../navigatie";
import { ErrorNote, formatDateTime } from "../ui";
import type { KaartPunt } from "./GezamenlijkeKaart";
import { PanelHead, REGISTRATION_STATE_LABELS, WijkDot, eventDateText, isMainRole, useLoad, type GarageContext } from "./ui";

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

const GezamenlijkeKaart = lazy(() => import("./GezamenlijkeKaart"));

export function GarageDashboard({ ctx }: { ctx: GarageContext }) {
  const { me, event, scope, colorOf, associations } = ctx;
  const year = event!.year;
  const main = isMainRole(me);
  const manager = me.role !== "alleen_lezen";
  const dash = useLoad(() => garage.dashboard(year), [year]);
  // De e-mailverbindingen (status, quotum): alleen voor wie mails beheert.
  const conns = useLoad(() => (manager ? mailConnections.list().catch(() => null) : Promise.resolve(null)), [manager]);
  // De gezamenlijke kaart: volle locaties van de eigen wijken, van de andere wijk alleen wat openbaar is.
  const map = useLoad(() => garage.map(year), [year]);

  const d = dash.data;
  // Wijken die dit jaar meedoen (of al inschrijvingen hebben); met een gekozen wijk alleen die.
  const wijken = (d?.associations ?? []).filter((a) => a.active || active(a) > 0);
  const shown = scope ? wijken.filter((a) => a.id === scope) : wijken;
  const unassigned = scope ? 0 : (d?.unassigned ?? 0);
  const sum = (pick: (a: WijkCount) => number) => shown.reduce((n, a) => n + pick(a), 0);
  const registered = sum(active) + unassigned;
  const approved = sum(approvedOf);
  const pending = sum(pendingOf) + unassigned;
  const steps = lifecycle(event!, pending, approved);
  const connections = conns.data?.available ? conns.data.connections : [];
  const scoped = d ? { ...d, associations: shown, unassigned } : null;
  const alerts = scoped ? alertsFor(event!, scoped, connections, me) : [];

  const nameOf = (id: string) => associations.find((a) => a.id === id)?.name ?? id;
  const points = useMemo<KaartPunt[]>(() => {
    if (!map.data) return [];
    const own = map.data.locations
      .filter((l) => l.approved > 0 && l.lat !== null && l.lon !== null)
      .map((l) => ({ key: `l${l.id}`, label: l.label, address: `${l.street} ${l.houseNumber}${l.box ? ` bus ${l.box}` : ""}`, wijk: nameOf(l.associationId), color: colorOf(l.associationId), lat: l.lat!, lon: l.lon!, open: l.public, id: l.associationId }));
    const others = map.data.others
      .filter((o) => o.lat !== null && o.lon !== null)
      .map((o) => {
        const id = associations.find((a) => a.name === o.association)?.id ?? null;
        return { key: `o${o.label}`, label: o.label, address: `${o.street} ${o.number}${o.box ? ` bus ${o.box}` : ""}`, wijk: o.association, color: colorOf(id), lat: o.lat!, lon: o.lon!, open: true, id };
      });
    return [...own, ...others].filter((p) => !scope || p.id === scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map.data, scope, colorOf, associations]);
  const perWijk = (id: string) => points.filter((p) => p.wijk === nameOf(id)).length;

  return (
    <>
      <section className="panel" aria-labelledby="gd-title">
        <PanelHead
          id="gd-title"
          title={scope ? `Overzicht ${shortName(nameOf(scope))}` : "Gezamenlijk overzicht"}
          hint={scope ? "Alleen deze wijk. Kies bovenaan Beide wijken voor het geheel." : "Oosthoek en Hemelrijk organiseren samen: de tellingen van beide wijken, zonder namen of adressen."}
        >
          <div className="actions">
            {manager && (
              <a className="btn btn-small" href={garageHref("communicatie")}>
                <Mail size={15} aria-hidden="true" />
                Mail aan de deelnemers
              </a>
            )}
            <button type="button" className="btn btn-small btn-quiet" onClick={() => { void dash.reload(); void map.reload(); void conns.reload(); }} disabled={dash.loading}>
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
                <dt>{scope ? "Inschrijvingen" : "Samen ingeschreven"}</dt>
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
                  <small>{a.active ? `${approvedOf(a)} goedgekeurd · ${a.locations - a.withoutPosition} op de kaart` : "doet dit jaar niet mee"}</small>
                </div>
              ))}
              {unassigned > 0 && (
                <div className="stat gv-total" style={{ borderTopColor: colorOf(null) }}>
                  <dt>Wijk nog te kiezen</dt>
                  <dd>{unassigned}</dd>
                  <small>{main ? "adres of wijk nakijken" : "de hoofdbeheerder kiest de wijk"}</small>
                </div>
              )}
            </dl>

            <div className="gv-progress" aria-label="Gezamenlijke voortgang">
              <p>
                <strong>Voortgang:</strong> {approved} van {registered} {registered === 1 ? "inschrijving" : "inschrijvingen"} goedgekeurd
                {registered ? ` (${Math.round((approved / registered) * 100)} %)` : ""}
              </p>
              <div className="gv-progress-bar" role="img" aria-label={`${approved} van ${registered} goedgekeurd`}>
                {shown.map((a) => (
                  <i key={a.id} style={{ width: `${registered ? (approvedOf(a) / registered) * 100 : 0}%`, background: colorOf(a.id) }} title={`${a.name}: ${approvedOf(a)} goedgekeurd`} />
                ))}
              </div>
              {shown.length > 1 && (
                <p className="muted small">
                  {shown.map((a) => `${shortName(a.name)}: ${approvedOf(a)} van ${active(a)}`).join(" · ")}
                </p>
              )}
            </div>

            <h3 className="sint-subtitle">Stappen · {event!.title}</h3>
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

      <section className="panel" aria-labelledby="gd-map">
        <PanelHead
          id="gd-map"
          title="Gezamenlijke kaart"
          hint={
            main
              ? "De toegelaten verkooplocaties, in de kleur van hun wijk. Klik op een nummer voor het adres."
              : "De toegelaten verkooplocaties, in de kleur van hun wijk. Die van de andere wijk verschijnen zodra de openbare kaart online staat."
          }
        >
          {manager && (
            <a className="btn btn-small btn-quiet" href={garageHref("kaart")}>
              <MapPin size={15} aria-hidden="true" />
              Deelnemers op kaart
            </a>
          )}
        </PanelHead>
        <ErrorNote>{map.error}</ErrorNote>
        <div className="map-box gv-dash-box">
          <Suspense fallback={<p className="muted">Kaart laden…</p>}>
            <GezamenlijkeKaart points={points} />
          </Suspense>
          <div className="map-legend">
            {wijken.map((a) => {
              const n = perWijk(a.id);
              // Andere wijk, nog niets openbaar maar wel goedgekeurde locaties: niet "0 locaties" tonen.
              const notYet = !main && a.id !== me.associationId && n === 0 && a.locations - a.withoutPosition > 0;
              return (
                <span key={a.id}>
                  <WijkDot color={colorOf(a.id)} />
                  {a.name}: {notYet ? "nog niet openbaar" : `${n} ${n === 1 ? "locatie" : "locaties"}`}
                </span>
              );
            })}
          </div>
        </div>
        {map.data && points.length === 0 && <p className="empty">Nog geen goedgekeurde verkooplocaties met een plaats op de kaart.</p>}
      </section>

      <section className="panel" aria-labelledby="gd-status">
        <h2 id="gd-status">Status van dit jaar</h2>
        <dl className="sint-status">
          <div>
            <dt>Datum</dt>
            <dd>
              {eventDateText(event!)} <small>· {event!.dateConfirmed ? "bevestigd" : "voorlopig"}</small>
            </dd>
          </div>
          <div>
            <dt>Inschrijven</dt>
            <dd>
              {REGISTRATION_STATE_LABELS[event!.registration]} <small>· {periodText(event!)}</small>
            </dd>
          </div>
          <div>
            <dt>Verkoopkaart en flyer</dt>
            <dd>
              {event!.mapPublic ? "Openbaar" : "Nog niet openbaar"}
              {!event!.mapPublic && event!.mapPublishAt && <small> · gepland {formatDateTime(event!.mapPublishAt)}</small>}
            </dd>
          </div>
          {connections.map((c) => (
            <div key={c.associationId}>
              <dt>E-mail {shortName(c.name)}</dt>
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
      </section>

      {d && wijken.length > 0 && (
        <section className="panel" aria-labelledby="gd-wijken">
          <h2 id="gd-wijken">Per wijk</h2>
          <div className="table-wrap">
            <table className="history gv-perwijk">
              <thead>
                <tr>
                  <th scope="col">Wijk</th>
                  <th scope="col">Ingeschreven</th>
                  <th scope="col">Nieuw</th>
                  <th scope="col">Te controleren</th>
                  <th scope="col">Goedgekeurd</th>
                  <th scope="col">Geannuleerd</th>
                  <th scope="col">Op de kaart</th>
                  <th scope="col">Openbaar</th>
                  <th scope="col">Mails verzonden</th>
                </tr>
              </thead>
              <tbody>
                {wijken.map((a) => (
                  <tr key={a.id} className={scope && scope !== a.id ? "is-dim" : undefined}>
                    <th scope="row" title={a.name}>
                      <WijkDot color={colorOf(a.id)} /> {shortName(a.name)}
                    </th>
                    <td>{active(a)}</td>
                    <td>{a.byStatus.nieuw}</td>
                    <td>{a.byStatus.te_controleren}</td>
                    <td>{approvedOf(a)}</td>
                    <td>{a.byStatus.geannuleerd}</td>
                    <td>{a.locations - a.withoutPosition}</td>
                    <td>{a.publicLocations}</td>
                    <td>
                      {a.mail.sent}
                      {a.mail.failed + a.mail.uncertain > 0 && <span className="gv-warn small"> · {a.mail.failed + a.mail.uncertain} niet gelukt</span>}
                    </td>
                  </tr>
                ))}
                {!scope && d.unassigned > 0 && (
                  <tr>
                    <th scope="row">
                      <WijkDot color={colorOf(null)} /> Wijk nog te kiezen
                    </th>
                    <td>{d.unassigned}</td>
                    <td colSpan={7} className="muted">
                      {main ? "Adres of wijk nakijken bij Inschrijvingen" : "De hoofdbeheerder kiest de wijk"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
