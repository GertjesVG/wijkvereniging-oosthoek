import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ChevronRight, Download, LogOut, Mail, Menu, RefreshCw, Trash2, X } from "lucide-react";
import type { AdminEventSummary, AdminRegistration } from "../inschrijving/api";
import { renderConfirmation, repliesInGmail } from "../inschrijving/bevestigingsmail";
import { registrationNotice, toBrusselsInput } from "../inschrijving/periode";
import type { AdminMe } from "../garage/api";
import { garage } from "../garage/client";
import { Activeren, Login } from "./Aanmelden";
import { AppNotices, InstallButton } from "./AppBalk";
import { AdminError, api, describeError, downloadExport, setUnauthorizedHandler } from "./client";
import { GpsPanel } from "./GpsPanel";
import { RegistrationItem } from "./RegistrationItem";
import { SinterklaasPanel } from "./SinterklaasPanel";
import { StatsPanel } from "./StatsPanel";
import { TextsPanel } from "./TextsPanel";
import { BewarenPanel } from "./BewarenPanel";
import { BedankPanel, OpslagPanel, PrivacyPanel, VerbindingPanel } from "./InstellingenPanels";
import { SectionIcon } from "./iconen";
import { menuFor, routeOf, routeTitle, subNavOf, type Route } from "./navigatie";
import { GeplandEvenement, Overzicht } from "./Overzicht";
const ActiviteitenPanel = lazy(() => import("./activiteiten/ActiviteitenPanel"));
import { ErrorNote, formatDay, useAction } from "./ui";

// Leaflet en de kaart pas laden als het onderdeel "Kinderen op kaart" geopend wordt.
const MapPanel = lazy(() => import("./MapPanel"));
const MediaPanel = lazy(() => import("./media/MediaPanel"));
const RoutesPanel = lazy(() => import("./routes/RoutesPanel")); // Gereden routes (#routes)
const GaleriePanel = lazy(() => import("./galerij/GaleriePanel")); // Kleurplatengalerij (#galerij)
// Vereniging › Communicatie (#communicatie…): één module voor alle evenementen.
const Communicatie = lazy(() => import("./communicatie/Communicatie"));
// Garageverkoop (#garage/...) en Gebruikersbeheer (#gebruikers).
const GarageApp = lazy(() => import("./garage/GarageApp"));
const Gebruikers = lazy(() => import("./garage/Gebruikers").then((m) => ({ default: m.Gebruikers })));

// ---------- Evenement: kaarten en bediening ----------

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {hint && <small>{hint}</small>}
    </div>
  );
}

// Toont de bevestigingsmail zoals ouders ze krijgen, met verzonnen voorbeeldgegevens. De tekst ligt vast in
// src/inschrijving/bevestigingsmail.ts (goedgekeurd ontwerp; de meeste tekst staat in de illustraties).
function MailPreview({ eventId }: { eventId: string }) {
  const [open, setOpen] = useState(false);
  const mail = useMemo(
    () => (open ? renderConfirmation(eventId, { reference: "SINT26-0123", childNames: ["Noor", "Milan"] }) : null),
    [open, eventId],
  );
  return (
    <details className="mail-preview" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Bevestigingsmail bekijken (voorbeeld)</summary>
      {mail ? (
        <>
          <p className="muted small">
            Onderwerp: <strong>{mail.subject}</strong> · afzender: {mail.fromName} · voorbeeldgegevens, geen echte
            inschrijving. Het script verstuurt wachtende mails elke 5 minuten.
          </p>
          {/* Beelden van dezelfde publicatie als het beheer, zodat het voorbeeld ook op een testadres klopt. */}
          <iframe
            title="Voorbeeld van de bevestigingsmail"
            sandbox=""
            srcDoc={mail.html.replaceAll("https://wijkvereniging-oosthoek.pages.dev/sinterklaas/email/", "/sinterklaas/email/")}
          />
          <details>
            <summary>Tekstversie (voor mailprogramma's zonder opmaak)</summary>
            <pre>{mail.text}</pre>
          </details>
        </>
      ) : (
        open && <p className="muted small">Voor dit evenement is geen bevestigingsmail ingesteld.</p>
      )}
    </details>
  );
}

// De periode instellen. Velden in Belgische tijd; de server rekent om en bewaakt de periode bij elke nieuwe inschrijving.
function PeriodBlock({
  event,
  onChange,
}: {
  event: AdminEventSummary;
  onChange: (updated: AdminEventSummary) => void;
}) {
  const save = useAction();
  const savedOpens = event.period ? toBrusselsInput(event.period.opensAt) : "";
  const savedCloses = event.period ? toBrusselsInput(event.period.closesAt) : "";
  const [opensAt, setOpensAt] = useState(savedOpens);
  const [closesAt, setClosesAt] = useState(savedCloses);

  useEffect(() => {
    setOpensAt(savedOpens);
    setClosesAt(savedCloses);
  }, [savedOpens, savedCloses, event.id]);

  const complete = opensAt !== "" && closesAt !== "";
  const inOrder = complete && opensAt < closesAt;
  const changed = opensAt !== savedOpens || closesAt !== savedCloses;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!inOrder || !changed) return;
    const updated = await save.run(() => api.patchEvent(event.id, { period: { opensAt, closesAt } }));
    if (updated) onChange(updated);
  }

  return (
    <div className="period">
      <h3>Inschrijvingsperiode</h3>
      <p className="period-now">
        Bezoekers zien nu: <strong>{registrationNotice(event.publicStatus, event.period)}</strong>
      </p>
      {!event.period && (
        <p className="note">
          Er is nog geen periode ingesteld. Zonder periode blijft de inschrijving dicht, ook als de schakelaar op open staat.
        </p>
      )}
      {!event.personalDataErased && (
        <form className="period-form" onSubmit={submit}>
          <label className="field">
            <span>Inschrijven vanaf</span>
            <input
              type="datetime-local"
              value={opensAt}
              onChange={(e) => setOpensAt(e.target.value)}
              disabled={save.busy}
              required
            />
          </label>
          <label className="field">
            <span>Inschrijven tot</span>
            <input
              type="datetime-local"
              value={closesAt}
              onChange={(e) => setClosesAt(e.target.value)}
              disabled={save.busy}
              aria-invalid={complete && !inOrder ? true : undefined}
              required
            />
          </label>
          <button type="submit" className="btn btn-small" disabled={save.busy || !inOrder || !changed}>
            Periode opslaan
          </button>
        </form>
      )}
      {complete && !inOrder && <p className="note note-error">"Inschrijven tot" moet na "Inschrijven vanaf" liggen.</p>}
      <p className="muted small">
        Belgische tijd. "Vanaf" telt mee, "tot" niet: voor 27 november als laatste dag vul je 28 november 00:00 in. De site opent en
        sluit dan vanzelf. "Handmatig gesloten" gaat altijd voor; na het einde gaat de inschrijving niet vanzelf opnieuw open.
      </p>
      <ErrorNote>{save.error}</ErrorNote>
    </div>
  );
}

function EventPanel({
  event,
  summaryError,
  onChange,
  onErased,
}: {
  event: AdminEventSummary;
  summaryError: string | null;
  onChange: (updated: AdminEventSummary) => void;
  onErased: () => void;
}) {
  const open = event.status === "open";
  const toggle = useAction();
  const cap = useAction();
  const erase = useAction();
  const download = useAction();
  // Leeg veld = geen maximum.
  const capacityText = (value: number | null) => (value === null ? "" : String(value));
  const [capacity, setCapacity] = useState(capacityText(event.capacity));
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    setCapacity(capacityText(event.capacity));
  }, [event.capacity, event.id]);
  useEffect(() => {
    setConfirming(false);
    setTyped("");
  }, [event.id]);

  const capacityNumber = capacity.trim() === "" ? null : Number(capacity);
  const capacityValid =
    capacityNumber === null || (Number.isInteger(capacityNumber) && capacityNumber >= 0);

  async function setStatus() {
    const updated = await toggle.run(() =>
      api.patchEvent(event.id, { status: open ? "closed" : "open" }),
    );
    if (updated) onChange(updated);
  }
  async function saveCapacity(e: FormEvent) {
    e.preventDefault();
    if (!capacityValid || capacityNumber === event.capacity) return;
    const updated = await cap.run(() => api.patchEvent(event.id, { capacity: capacityNumber }));
    if (updated) onChange(updated);
  }
  async function doErase(e: FormEvent) {
    e.preventDefault();
    if (typed !== "WISSEN") return;
    const updated = await erase.run(() => api.erase(event.id));
    if (updated) {
      setConfirming(false);
      setTyped("");
      onChange(updated);
      onErased();
    }
  }

  const mailWaiting = event.mail.pending + event.mail.sending;
  const gmail = repliesInGmail(event.id);

  return (
    <section className="panel" aria-labelledby="event-title">
      <div className="panel-top">
        <div>
          <h2 id="event-title">{event.title}</h2>
          <p className="muted">{event.date}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={open}
          className={`switch ${open ? "is-on" : ""}`}
          onClick={setStatus}
          disabled={toggle.busy || (!open && event.pendingDecisions.length > 0)}
        >
          <span className="switch-track" aria-hidden="true">
            <span className="switch-thumb" />
          </span>
          <span>Handmatig {open ? "open" : "gesloten"}</span>
        </button>
      </div>
      {event.pendingDecisions.length > 0 && (
        <p className="note">
          De inschrijving kan nog niet open: eerst goedkeuren door de vereniging:{" "}
          {event.pendingDecisions.join("; ")}.
        </p>
      )}
      {!event.personalDataErased && event.deleteByPassed && (
        <p className="note note-error">
          De wisdatum ({formatDay(event.deleteBy)}) is bereikt. Wis nu de persoonsgegevens met de knop onderaan.
        </p>
      )}
      <ErrorNote>{toggle.error}</ErrorNote>

      <PeriodBlock event={event} onChange={onChange} />

      <dl className="stats">
        <Stat label="Kinderen ingeschreven" value={event.active} />
        <Stat
          label="Maximum"
          value={event.capacity ?? "geen"}
          hint={event.capacity === null ? "geen grens ingesteld" : undefined}
        />
        {event.available !== null && <Stat label="Vrije plaatsen" value={event.available} />}
        <Stat label="Inschrijvingen" value={event.registrations} />
        <Stat label="Afgehaald" value={event.pickedUp} hint={`van ${event.active}`} />
        <Stat label="Adres nakijken" value={event.addressReview} hint="actieve inschrijvingen" />
        <Stat
          label="Mails"
          value={`${mailWaiting} / ${event.mail.sent} / ${event.mail.failed}`}
          hint="wachtend / verstuurd / mislukt"
        />
      </dl>
      <ErrorNote>
        {summaryError &&
          `De cijfers hierboven konden niet vernieuwd worden en zijn mogelijk verouderd. ${summaryError} Probeer "Vernieuwen" opnieuw.`}
      </ErrorNote>

      <div className="controls">
        <form className="inline-form" onSubmit={saveCapacity}>
          <label className="field">
            <span>Maximum aantal kinderen (leeg = geen maximum)</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              placeholder="geen maximum"
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              disabled={cap.busy}
              aria-invalid={capacityValid ? undefined : true}
            />
          </label>
          <button
            type="submit"
            className="btn btn-small"
            disabled={cap.busy || !capacityValid || capacityNumber === event.capacity}
          >
            Maximum opslaan
          </button>
        </form>
        <button type="button" className="btn btn-small" onClick={() => void download.run(() => downloadExport(event.id))} disabled={download.busy}>
          <Download size={15} aria-hidden="true" />
          {download.busy ? "Export maken…" : "Excel-export (.xlsx)"}
        </button>
        {gmail && (
          <a className="btn btn-small" href={gmail} target="_blank" rel="noopener noreferrer">
            <Mail size={15} aria-hidden="true" />
            Antwoorden van ouders (Gmail)
          </a>
        )}
      </div>
      <ErrorNote>{cap.error}</ErrorNote>
      <ErrorNote>{download.error}</ErrorNote>

      <MailPreview eventId={event.id} />

      <div className="erase">
        {!event.personalDataErased && (
          <p className="muted small">
            Namen, e-mailadressen en adressen worden gewist uiterlijk op {formatDay(event.deleteBy)}.{" "}
            {event.autoErase
              ? "De server sluit en wist dan automatisch."
              : "Automatisch wissen staat nog uit tot de vereniging de wisdatum goedkeurt; wis dus zelf met deze knop."}{" "}
            Aantallen en leeftijden blijven bewaard voor de historiek.
          </p>
        )}
        {event.personalDataErased ? (
          <p className="note">De persoonsgegevens van dit evenement zijn gewist.</p>
        ) : confirming ? (
          <form className="erase-confirm" onSubmit={doErase}>
            <p>
              Hiermee worden alle namen, e-mailadressen en adressen van dit evenement definitief
              gewist. Dit kan niet ongedaan gemaakt worden. Mails in Gmail, gedownloade Excel-bestanden en afdrukken
              wist dit niet: die verwijder je zelf (opruimprocedure in INSCHRIJVEN.md).
            </p>
            <label className="field">
              <span>Typ WISSEN om te bevestigen</span>
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                disabled={erase.busy}
              />
            </label>
            <div className="actions">
              <button
                type="submit"
                className="btn btn-danger btn-small"
                disabled={erase.busy || typed !== "WISSEN"}
              >
                Definitief wissen
              </button>
              <button
                type="button"
                className="btn btn-small btn-quiet"
                onClick={() => {
                  setConfirming(false);
                  setTyped("");
                }}
              >
                Annuleren
              </button>
            </div>
          </form>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-small btn-quiet"
              disabled={open}
              onClick={() => setConfirming(true)}
            >
              <Trash2 size={15} aria-hidden="true" />
              Persoonsgegevens wissen
            </button>
            {open && (
              <span className="muted small">Zet de schakelaar eerst op "Handmatig gesloten" om te kunnen wissen.</span>
            )}
          </>
        )}
        <ErrorNote>{erase.error}</ErrorNote>
      </div>
    </section>
  );
}

// ---------- Inschrijvingen: zoeken, filters, lijst ----------

type Filters = {
  query: string;
  status: "all" | "active" | "cancelled";
  mail: "all" | "waiting" | "sent" | "failed" | "none";
  duplicate: boolean;
  addressReview: boolean;
  pickup: "all" | "done" | "open";
};
const emptyFilters: Filters = {
  query: "",
  status: "all",
  mail: "all",
  duplicate: false,
  addressReview: false,
  pickup: "all",
};

const fold = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function matches(reg: AdminRegistration, f: Filters): boolean {
  if (f.status !== "all" && reg.status !== f.status) return false;
  if (f.duplicate && !reg.suspectedDuplicate) return false;
  if (f.addressReview && !reg.addressReview) return false;
  const mail = reg.mail?.status ?? null;
  if (f.mail === "none" && mail !== null) return false;
  if (f.mail === "waiting" && mail !== "pending" && mail !== "sending") return false;
  if (f.mail === "sent" && mail !== "sent") return false;
  if (f.mail === "failed" && mail !== "failed") return false;
  if (f.pickup !== "all") {
    const active = reg.participants.filter((p) => p.status === "active");
    const done = active.length > 0 && active.every((p) => p.pickedUpAt !== null);
    const open = active.some((p) => p.pickedUpAt === null);
    if (f.pickup === "done" && !done) return false;
    if (f.pickup === "open" && !open) return false;
  }
  const q = fold(f.query.trim());
  if (q) {
    const hay = fold(
      [
        reg.reference,
        reg.parentName,
        reg.email,
        reg.street ?? "",
        `${reg.street ?? ""} ${reg.houseNumber ?? ""}`,
        ...reg.participants.map((p) => p.name),
      ].join("\n"),
    );
    if (!hay.includes(q)) return false;
  }
  return true;
}

function Registrations({
  eventId,
  reloadKey,
  preset,
  onReload,
  onMutated,
}: {
  eventId: string;
  reloadKey: number;
  // Inschrijvingsnummer vanuit "Kinderen op kaart": die inschrijving zoeken en openklappen.
  preset: { reference: string } | null;
  // Haalt de kaarten bovenaan opnieuw op; faalt nooit (een fout toont het overzicht zelf).
  onReload: () => Promise<void>;
  onMutated: () => void;
}) {
  const [items, setItems] = useState<AdminRegistration[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [expanded, setExpanded] = useState<number | null>(null);
  const requestId = useRef(0);

  // De lijst en de kaarten bovenaan altijd samen ophalen (ook bij "Vernieuwen" en bij terugkeer naar dit onderdeel),
  // anders toont de lijst nieuwe inschrijvingen terwijl de kaarten nog de stand van bij het inloggen tonen.
  const load = useCallback(async () => {
    const mine = ++requestId.current;
    setLoading(true);
    setLoadError(null);
    const cards = onReload();
    try {
      const list = await api.registrations(eventId);
      if (mine === requestId.current) setItems(list);
    } catch (e) {
      if (mine === requestId.current) setLoadError(describeError(e));
    } finally {
      await cards;
      if (mine === requestId.current) setLoading(false);
    }
  }, [eventId, onReload]);

  useEffect(() => {
    setItems(null);
    setExpanded(null);
    void load();
  }, [load, reloadKey]);

  useEffect(() => {
    if (preset) setFilters({ ...emptyFilters, query: preset.reference });
  }, [preset]);
  useEffect(() => {
    const found = preset && items?.find((r) => r.reference === preset.reference);
    if (found) setExpanded(found.id);
  }, [preset, items]);

  const visible = useMemo(
    () => (items ? items.filter((r) => matches(r, filters)) : []),
    [items, filters],
  );
  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));
  const filtered =
    filters.query !== "" ||
    filters.status !== "all" ||
    filters.mail !== "all" ||
    filters.duplicate ||
    filters.addressReview ||
    filters.pickup !== "all";

  function update(updated: AdminRegistration) {
    setItems((list) => list && list.map((r) => (r.id === updated.id ? updated : r)));
    onMutated();
  }
  function remove(id: number) {
    setItems((list) => list && list.filter((r) => r.id !== id));
    setExpanded((current) => (current === id ? null : current));
    onMutated();
  }

  return (
    <section className="panel" aria-labelledby="regs-title">
      <div className="panel-top">
        <h2 id="regs-title">Inschrijvingen</h2>
        <button type="button" className="btn btn-small btn-quiet" onClick={load} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" />
          Vernieuwen
        </button>
      </div>
      <div className="filters">
        <label className="field search">
          <span>Zoeken</span>
          <input
            type="search"
            placeholder="Nummer, naam, e-mail, kind of straat"
            value={filters.query}
            onChange={(e) => set("query", e.target.value)}
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>Status</span>
          <select value={filters.status} onChange={(e) => set("status", e.target.value as Filters["status"])}>
            <option value="all">Alle</option>
            <option value="active">Actief</option>
            <option value="cancelled">Geannuleerd</option>
          </select>
        </label>
        <label className="field">
          <span>Mail</span>
          <select value={filters.mail} onChange={(e) => set("mail", e.target.value as Filters["mail"])}>
            <option value="all">Alle</option>
            <option value="waiting">Wachtend</option>
            <option value="sent">Verstuurd</option>
            <option value="failed">Mislukt</option>
            <option value="none">Geen mail</option>
          </select>
        </label>
        <label className="field">
          <span>Afgehaald</span>
          <select value={filters.pickup} onChange={(e) => set("pickup", e.target.value as Filters["pickup"])}>
            <option value="all">Alle</option>
            <option value="done">Alles afgehaald</option>
            <option value="open">Nog af te halen</option>
          </select>
        </label>
        <label className="check filter-check">
          <input
            type="checkbox"
            checked={filters.duplicate}
            onChange={(e) => set("duplicate", e.target.checked)}
          />
          <span>Mogelijk dubbel</span>
        </label>
        <label className="check filter-check">
          <input
            type="checkbox"
            checked={filters.addressReview}
            onChange={(e) => set("addressReview", e.target.checked)}
          />
          <span>Adres nakijken</span>
        </label>
        {filtered && (
          <button type="button" className="btn btn-small btn-quiet" onClick={() => setFilters(emptyFilters)}>
            Filters wissen
          </button>
        )}
      </div>

      {loadError && (
        <div>
          <ErrorNote>{loadError}</ErrorNote>
        </div>
      )}
      {items === null && !loadError && <p className="muted">Inschrijvingen laden…</p>}
      {items && (
        <>
          <p className="muted small" aria-live="polite">
            {visible.length === items.length
              ? `${items.length} ${items.length === 1 ? "inschrijving" : "inschrijvingen"}`
              : `${visible.length} van ${items.length} inschrijvingen`}
          </p>
          {visible.length === 0 ? (
            <p className="empty">
              {items.length === 0 ? "Nog geen inschrijvingen." : "Geen inschrijvingen gevonden met deze zoekopdracht."}
            </p>
          ) : (
            <ul className="registrations">
              {visible.map((r) => (
                <RegistrationItem
                  key={r.id}
                  registration={r}
                  expanded={expanded === r.id}
                  onToggle={() => setExpanded((id) => (id === r.id ? null : r.id))}
                  onUpdate={update}
                  onDelete={remove}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// ---------- Historiek: alle edities, ook na het wissen van de persoonsgegevens ----------

const percent = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–");

function History({ events }: { events: AdminEventSummary[] }) {
  const rows = [...events].sort((a, b) => a.series.localeCompare(b.series, "nl") || b.edition - a.edition);
  const known = rows.flatMap((e) => e.ages.map((a) => a.age));
  const ages = known.length
    ? Array.from({ length: Math.max(...known) - Math.min(...known) + 1 }, (_, i) => Math.min(...known) + i)
    : [];
  return (
    <section className="panel" aria-labelledby="history-title">
      <div className="panel-top">
        <div>
          <h2 id="history-title">Historiek per editie</h2>
          <p className="muted small">Cijfers zonder naam, e-mailadres of adres: blijven bewaard nadat de persoonsgegevens gewist zijn.</p>
        </div>
      </div>
      <div className="table-wrap">
        <table className="history">
          <thead>
            <tr>
              <th scope="col">Evenement</th>
              <th scope="col">Editie</th>
              <th scope="col">Inschrijvingen</th>
              <th scope="col">Kinderen</th>
              <th scope="col">Maximum</th>
              <th scope="col">Afgehaald</th>
              <th scope="col">Geannuleerd</th>
              <th scope="col">Persoonsgegevens</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <th scope="row">{e.series}</th>
                <td>{e.edition}</td>
                <td>{e.registrations}</td>
                <td>{e.active}</td>
                <td>
                  {e.capacity === null ? (
                    "geen"
                  ) : (
                    <>
                      {e.capacity} <small className="muted">({percent(e.active, e.capacity)} bezet)</small>
                    </>
                  )}
                </td>
                <td>
                  {e.pickedUp} <small className="muted">({percent(e.pickedUp, e.active)})</small>
                </td>
                <td>{e.cancelled}</td>
                <td>{e.personalDataErased ? "gewist" : `wissen uiterlijk ${formatDay(e.deleteBy)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="history-sub">Leeftijdsverdeling (ingeschreven kinderen, leeftijd op de evenementdag)</h3>
      {ages.length === 0 ? (
        <p className="muted small">Nog geen leeftijden.</p>
      ) : (
        <div className="table-wrap">
          <table className="history">
            <thead>
              <tr>
                <th scope="col">Editie</th>
                {ages.map((age) => (
                  <th scope="col" key={age}>
                    {age} j
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <th scope="row">
                    {e.series} {e.edition}
                  </th>
                  {ages.map((age) => (
                    <td key={age}>{e.ages.find((a) => a.age === age)?.count ?? 0}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---------- De beheeromgeving ----------

// Het menu: Algemeen, Evenementen en Vereniging (src/beheer/navigatie.ts), met de onderdelen die deze rol mag zien. Onder
// het gekozen evenement (of Communicatie, Instellingen) klappen zijn eigen onderdelen open. Op een groot scherm staat het
// menu links; op een tablet of smartphone schuift het met de knop "Menu" over de pagina.
const LOGO = "/sinterklaas/assets/oosthoek-logo-2026.webp";

function Navigation({ route, me, open, onClose }: { route: Route; me: AdminMe; open: boolean; onClose: () => void }) {
  const groups = menuFor(me.role);
  const sub = subNavOf(route, me.role);
  // Een wijkbeheerder van een andere wijk (bv. Hemelrijk) ziet de naam van de eigen wijk, zonder het Oosthoek-logo.
  const ownWijk = me.role !== "hoofdbeheerder" && me.associationId !== null && me.associationId !== "oosthoek" ? me.associationName : null;
  return (
    <>
      <div className={`nav-backdrop ${open ? "is-open" : ""}`} onClick={onClose} aria-hidden="true" />
      <nav id="side-nav" className={`side-nav ${open ? "is-open" : ""}`} aria-label="Onderdelen van het beheer">
        <div className="side-nav-brand">
          {ownWijk ? <WijkLogo id={me.associationId} /> : <img src={LOGO} alt="" width="44" height="48" />}
          <span>
            <strong>{ownWijk ?? "Wijkvereniging Oosthoek"}</strong>
            <small>Beheeromgeving</small>
          </span>
          <button type="button" className="side-nav-close" onClick={onClose} aria-label="Menu sluiten">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="side-nav-groups">
          {groups.map((group) => (
            <div key={group.title} className="side-nav-group">
              <p className="side-nav-title">{group.title}</p>
              <ul>
                {group.items.map((item) => {
                  const current = route.section === item.id;
                  return (
                    <li key={item.id}>
                      <a href={item.href} className="side-nav-item" aria-current={current && sub.length === 0 ? "page" : current ? "true" : undefined}>
                        <SectionIcon section={item.id} />
                        <span>{item.label}</span>
                        {sub.length > 0 && current && <ChevronRight size={15} aria-hidden="true" className="side-nav-chevron" />}
                      </a>
                      {current && sub.length > 0 && (
                        <div className="side-nav-sub">
                          {sub.map((g) => (
                            <div key={g.title}>
                              {sub.length > 1 && <p className="side-nav-subtitle">{g.title}</p>}
                              <ul>
                                {g.items.map((i) => (
                                  <li key={i.href}>
                                    <a href={i.href} aria-current={i.current ? "page" : undefined}>
                                      {i.label}
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        <InstallButton variant="menu" />
      </nav>
    </>
  );
}

// Het eigen logo van een andere wijk (Instellingen › Wijken), zodra het opgeladen is; zonder logo alleen de wijknaam.
function WijkLogo({ id }: { id: string | null }) {
  const [missing, setMissing] = useState(false);
  if (!id || missing) return null;
  return <img src={`/api/garageverkoop/logo/${encodeURIComponent(id)}`} alt="" width="44" height="48" onError={() => setMissing(true)} />;
}

const lazyView = (node: ReactNode) => <Suspense fallback={<p className="muted">Laden…</p>}>{node}</Suspense>;

function Dashboard({
  me,
  initialEvents,
  onLogout,
}: {
  me: AdminMe;
  initialEvents: AdminEventSummary[];
  onLogout: () => void;
}) {
  const [events, setEvents] = useState(initialEvents);
  const [selected, setSelected] = useState(initialEvents[0]?.id ?? "");
  const [reloadKey, setReloadKey] = useState(0);
  const [route, setRoute] = useState<Route>(() => routeOf(window.location.hash, me.role));
  const [menuOpen, setMenuOpen] = useState(false);
  // Het onderdeel van Sinterklaas (null = een ander onderdeel van het beheer).
  const view = route.section === "sinterklaas" ? route.view : null;
  // Eenmaal geopend blijft het tekstenscherm bestaan, zodat een niet-opgeslagen tekst niet verloren gaat bij het wisselen.
  const [textsOpened, setTextsOpened] = useState(view === "teksten");
  const [websiteOpened, setWebsiteOpened] = useState(route.section === "website");
  const [preset, setPreset] = useState<{ reference: string } | null>(null);
  const logout = useAction();
  const openRegistration = useCallback((reference: string) => {
    setPreset({ reference });
    window.location.hash = "#sinterklaas/inschrijvingen";
  }, []);

  useEffect(() => {
    const change = () => {
      const next = routeOf(window.location.hash, me.role);
      setRoute(next);
      setMenuOpen(false);
      if (next.section === "sinterklaas" && next.view === "teksten") setTextsOpened(true);
      if (next.section === "website") setWebsiteOpened(true);
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, [me.role]);
  useEffect(() => {
    const otherWijk = me.role !== "hoofdbeheerder" && me.associationId !== null && me.associationId !== "oosthoek";
    document.title = `${routeTitle(route)} · Beheer ${otherWijk && me.associationName ? me.associationName : "Oosthoek"}`;
  }, [route, me]);
  // Het schuifmenu op tablet en smartphone sluit met Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [menuOpen]);

  // Alleen het laatste antwoord telt. Een mislukte verversing laat de laatst gekende cijfers staan, maar nooit stil:
  // het overzicht toont dan een melding tot een volgende verversing lukt.
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const summaryRequest = useRef(0);
  const refreshEvents = useCallback(async () => {
    const mine = ++summaryRequest.current;
    try {
      const fresh = await api.events();
      if (mine === summaryRequest.current) {
        setEvents(fresh);
        setSummaryError(null);
      }
    } catch (e) {
      if (mine === summaryRequest.current) setSummaryError(describeError(e));
    }
  }, []);
  const event = events.find((e) => e.id === selected) ?? events[0];

  async function doLogout() {
    await logout.run(() => api.logout());
    // Ook bij een mislukte logout verdwijnen de gegevens uit het scherm.
    onLogout();
  }

  const [pageTitle, sectionTitle] = routeTitle(route).split(" · ");

  return (
    <div className="shell">
      <Navigation route={route} me={me} open={menuOpen} onClose={() => setMenuOpen(false)} />
      <div className="shell-main">
        <header className="topbar">
          <div className="topbar-inner">
            <button type="button" className="menu-toggle" aria-expanded={menuOpen} aria-controls="side-nav" onClick={() => setMenuOpen(true)}>
              <Menu size={20} aria-hidden="true" />
              <span>Menu</span>
            </button>
            <div className="topbar-title">
              {sectionTitle && <small>{sectionTitle}</small>}
              <strong>{pageTitle}</strong>
            </div>
            {(view === "inschrijvingen" || view === "kaart") && events.length > 1 && (
              <label className="field event-pick">
                <span>Evenementjaar</span>
                <select value={event?.id ?? ""} onChange={(e) => setSelected(e.target.value)}>
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <span className="topbar-user">
              <span className="avatar" aria-hidden="true">
                {(me.name || "?").trim().charAt(0).toUpperCase()}
              </span>
              <span className="topbar-user-text">
                <strong>{me.name}</strong>
                {me.associationName && <small>{me.associationName}</small>}
              </span>
            </span>
            <button type="button" className="btn btn-small btn-quiet topbar-logout" onClick={doLogout}>
              <LogOut size={15} aria-hidden="true" />
              <span>Uitloggen</span>
            </button>
          </div>
        </header>
        <main className="page">
          {textsOpened && (
            <div hidden={view !== "teksten"}>
              <TextsPanel scope="sinterklaas" />
            </div>
          )}
          {websiteOpened && (
            <div hidden={route.section !== "website"}>
              <TextsPanel scope="wijk" />
            </div>
          )}
          {route.section === "overzicht" && <Overzicht me={me} events={events} />}
          {(route.section === "paasfeest" || route.section === "wijkfeest" || route.section === "jubilarissen") && <GeplandEvenement event={route.section} />}
          {route.section === "garage" && lazyView(<GarageApp me={me} view={route.view} id={route.id} query={route.query} />)}
          {route.section === "communicatie" && lazyView(<Communicatie me={me} view={route.view} eventId={route.eventId} />)}
          {route.section === "gebruikers" && lazyView(<Gebruikers />)}
          {route.section === "activiteiten" && lazyView(<ActiviteitenPanel />)}
          {route.section === "statistieken" && <StatsPanel />}
          {route.section === "instellingen" && route.view === "privacy" && <PrivacyPanel />}
          {route.section === "instellingen" && route.view === "bewaren" && <BewarenPanel />}
          {route.section === "instellingen" && route.view === "systeem" && (
            <>
              <OpslagPanel />
              <VerbindingPanel />
            </>
          )}
          {/* Bij elk openen opnieuw opgebouwd: zo haalt het scherm meteen de actuele cijfers op. */}
          {view === "dashboard" && <SinterklaasPanel events={events} section="dashboard" />}
          {view === "instellingen" && <SinterklaasPanel events={events} section="instellingen" />}
          {view === "planning" && <SinterklaasPanel events={events} section="planning" />}
          {view === "historiek" && (
            <>
              <SinterklaasPanel events={events} section="historiek" />
              <History events={events} />
            </>
          )}
          {view === "kleurwedstrijd" && lazyView(<MediaPanel section="kleurplaat" />)}
          {view === "afbeeldingen" && lazyView(<MediaPanel section="beelden" />)}
          {view === "galerij" && lazyView(<GaleriePanel />)}
          {view === "bedankpagina" && <BedankPanel />}
          {view === "gps" && <GpsPanel />}
          {view === "routes" && lazyView(<RoutesPanel section="routes" />)}
          {view === "route-editor" && lazyView(<RoutesPanel section="editor" />)}
          {view === "downloads" && lazyView(<RoutesPanel section="downloads" />)}
          {/* Bij elk openen opnieuw opgebouwd: zo komen verbeterde adressen en nieuwe inschrijvingen meteen mee. */}
          {view === "kaart" &&
            (!event ? (
              <p className="empty">Er zijn geen evenementen.</p>
            ) : event.personalDataErased ? (
              <p className="note">De persoonsgegevens van dit evenement zijn gewist; er staan geen adressen meer op de kaart.</p>
            ) : (
              <Suspense fallback={<p className="muted">Kaart laden…</p>}>
                <MapPanel key={event.id} eventId={event.id} eventTitle={event.title} onOpenRegistration={openRegistration} />
              </Suspense>
            ))}
          {view === "inschrijvingen" &&
            (!event ? (
              <p className="empty">Er zijn geen evenementen.</p>
            ) : (
              <>
                <EventPanel
                  event={event}
                  summaryError={summaryError}
                  onChange={(updated) => setEvents((list) => list.map((e) => (e.id === updated.id ? updated : e)))}
                  onErased={() => setReloadKey((n) => n + 1)}
                />
                <Registrations eventId={event.id} reloadKey={reloadKey} preset={preset} onReload={refreshEvents} onMutated={refreshEvents} />
              </>
            ))}
        </main>
      </div>
    </div>
  );
}

type Phase =
  | { name: "checking" }
  | { name: "login" }
  | { name: "error"; message: string }
  | { name: "ready"; me: AdminMe; events: AdminEventSummary[] };

// Het beheer na het aanmelden. Eerst wie er aangemeld is (GET /api/beheer/ik): dat bepaalt het menu. Alleen een
// hoofdbeheerder haalt ook de Sinterklaas-evenementen op; voor de anderen zou de server 403 geven.
function Beheer() {
  const [phase, setPhase] = useState<Phase>({ name: "checking" });

  const check = useCallback(async () => {
    setPhase({ name: "checking" });
    try {
      const me = await garage.me();
      setPhase({ name: "ready", me, events: me.role === "hoofdbeheerder" ? await api.events() : [] });
    } catch (e) {
      if (e instanceof AdminError && e.status === 401) setPhase({ name: "login" });
      else setPhase({ name: "error", message: describeError(e) });
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setPhase({ name: "login" }));
    void check();
    return () => setUnauthorizedHandler(null);
  }, [check]);

  if (phase.name === "login") return <Login onLoggedIn={check} />;
  if (phase.name === "ready")
    return <Dashboard key={phase.me.id ?? "vereniging"} me={phase.me} initialEvents={phase.events} onLogout={() => setPhase({ name: "login" })} />;
  if (phase.name === "error")
    return (
      <main className="login-wrap">
        <div className="login-card">
          <h1>Beheer</h1>
          <ErrorNote>{phase.message}</ErrorNote>
          <button type="button" className="btn btn-primary" onClick={check}>
            Opnieuw proberen
          </button>
        </div>
      </main>
    );
  return (
    <main className="login-wrap">
      <p className="muted" role="status">
        Laden…
      </p>
    </main>
  );
}

const isActivation = () => window.location.hash.replace(/^#\/?/, "").split("?")[0] === "activeren";

// #activeren is bereikbaar zonder aanmelding (de code uit de uitnodiging); alle andere adressen vragen eerst aan te melden.
export function App() {
  const [activating, setActivating] = useState(isActivation);
  useEffect(() => {
    const change = () => setActivating(isActivation());
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  // AppNotices: "Nieuwe versie beschikbaar" en "Geen internetverbinding", boven elk scherm.
  if (!activating)
    return (
      <>
        <AppNotices />
        <Beheer />
      </>
    );
  return (
    <>
      <AppNotices />
      <Activeren
        onDone={() => {
          // Weg uit het adres (ook de code uit ?code=…) en verder naar het beheer.
          if (isActivation()) window.history.replaceState(null, "", window.location.pathname);
          setActivating(false);
        }}
      />
    </>
  );
}
