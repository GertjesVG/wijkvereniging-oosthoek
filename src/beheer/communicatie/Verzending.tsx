// Testen, goedkeuren, plannen en versturen van één evenementmail, plus de ontvangers en het verzenddashboard.
// De server dwingt alles af (goedkeuring per versie, één definitieve verzending per goedgekeurde versie); dit scherm
// legt het uit in gewone woorden en vraagt vóór de definitieve verzending een duidelijke bevestiging.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarClock, CheckCircle2, FlaskConical, RefreshCw, Send, Square } from "lucide-react";
import type { Audience, NewsletterDetail, RecipientsAnswer, SendHistory, SendSummary } from "../../communicatie/api";
import { RECIPIENT_LABELS, SENDER, type RecipientState, type RecipientStatus } from "../../communicatie/inhoud";
import { CONNECTION_LABELS, shortName } from "../../communicatie/verbinding";
import { toBrusselsInput } from "../../inschrijving/periode";
import { describeError } from "../client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { useComm } from "./api";

// Knop die eerst om bevestiging vraagt (geen venster dat wegklikt: de vraag staat naast de knop).
export function ConfirmButton({
  label,
  question,
  yes,
  onConfirm,
  disabled,
  danger,
  icon,
}: {
  label: string;
  question: string;
  yes: string;
  onConfirm: () => void;
  disabled?: boolean;
  danger?: boolean;
  icon?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className={`btn btn-small${danger ? " btn-danger" : ""}`} disabled={disabled} onClick={() => setAsking(true)}>
        {icon}
        {label}
      </button>
    );
  return (
    <span className="confirm" role="group" aria-label={question}>
      <span>{question}</span>
      <button
        type="button"
        className={`btn btn-small ${danger ? "btn-danger" : "btn-primary"}`}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {yes}
      </button>
      <button type="button" className="btn btn-small btn-quiet" onClick={() => setAsking(false)}>
        Annuleren
      </button>
    </span>
  );
}

const STATE_LABELS: Record<RecipientState, string> = {
  ok: "Krijgt de mail",
  ongeldig: "Ongeldig adres — overgeslagen",
  ontbreekt: "Geen adres — overgeslagen",
  uitgesloten: "Uitgesloten",
  afgemeld: "Afgemeld — overgeslagen",
  ontvangen: "Al ontvangen — overgeslagen",
  geen_wijk: "Wijk nog niet gekend — wacht op controle",
};
const STATE_TONES: Record<RecipientState, string> = {
  ok: "ok",
  ongeldig: "bad",
  ontbreekt: "bad",
  uitgesloten: "muted",
  afgemeld: "muted",
  ontvangen: "muted",
  geen_wijk: "warn",
};
const STATUS_TONES: Record<RecipientStatus, string> = {
  wachtend: "warn",
  in_verwerking: "warn",
  aanvaard: "ok",
  mislukt: "bad",
  onzeker: "bad",
  overgeslagen: "muted",
};
const MODE_LABELS: Record<SendSummary["mode"], string> = { test: "Testmail", nu: "Verstuurd met de knop", gepland: "Geplande verzending", automatisch: "Automatisch na afloop" };

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {hint && <small>{hint}</small>}
    </div>
  );
}

type Pending = { mode: "nu" } | { mode: "gepland"; at: string };

const senderLabel = (audience: Audience, id: string) => shortName(audience.groups.find((g) => g.associationId === id)?.name ?? id);

// Garageverkoop: voor wie en via welke e-mailverbinding ("Alleen Hemelrijk", "Beide wijken"), met wat (nog) wacht.
function AudienceNote({ audience }: { audience: Audience }) {
  return (
    <div className="note">
      <strong>Doelgroep: {audience.label}.</strong> Elke wijk verstuurt via haar eigen e-mailverbinding.
      <ul>
        {audience.groups.map((g) => (
          <li key={g.associationId ?? "centraal"}>
            {shortName(g.name)}: {g.messages} bericht(en)
            {g.connection && ` · ${CONNECTION_LABELS[g.connection]}`}
            {g.waiting && <strong> · {g.waiting}</strong>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Recipients({ detail, answer, onAnswer }: { detail: NewsletterDetail; answer: RecipientsAnswer | null; onAnswer: (a: RecipientsAnswer) => void }) {
  const comm = useComm();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"alle" | "ok" | "overgeslagen">("alle");
  const action = useAction();
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (answer?.rows ?? []).filter(
      (r) => (!q || r.email.includes(q)) && (filter === "alle" || (filter === "ok" ? r.state === "ok" : r.state !== "ok")),
    );
  }, [answer, query, filter]);
  if (!answer) return <p className="muted">Ontvangers laden…</p>;
  const locked = detail.status === "bezig" || detail.status === "verzonden";
  return (
    <section className="panel" aria-labelledby="recipients-title">
      <h3 id="recipients-title">Ontvangers</h3>
      <p className="muted small">
        {answer.description ?? (
          <>
            Alleen de ouders die ingeschreven zijn voor {detail.eventTitle} (actieve inschrijvingen). Eén mail per uniek adres: een ouder met
            drie kinderen krijgt één mail. De lijst wordt vastgelegd op het moment van verzenden.
          </>
        )}
      </p>
      {answer.erased && <p className="note">De persoonsgegevens van dit evenement zijn gewist: er zijn geen ontvangers meer.</p>}
      <dl className="stats">
        <Stat label="Inschrijvingen" value={answer.registrations} />
        <Stat label="Unieke ontvangers" value={answer.sendable} hint="krijgen de mail" />
        <Stat label="Samengevoegd" value={answer.merged} hint="dubbele adressen" />
        <Stat label="Ongeldig of ontbrekend" value={answer.invalid + answer.missing} hint="overgeslagen" />
        <Stat label="Uitgesloten" value={answer.excluded} />
        <Stat label="Afmeldlijst" value={answer.unsubscribed} hint="overgeslagen" />
        {answer.received > 0 && <Stat label="Al ontvangen" value={answer.received} hint="eerdere verzending" />}
        {(answer.hidden ?? 0) > 0 && <Stat label="Andere wijk" value={answer.hidden!} hint="adres niet zichtbaar" />}
        {(answer.noWijk ?? 0) > 0 && <Stat label="Wijk nog niet gekend" value={answer.noWijk!} hint="wacht op controle" />}
      </dl>
      {answer.audience && <AudienceNote audience={answer.audience} />}
      <div className="controls">
        <label className="field">
          <span>Zoeken</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e-mailadres" />
        </label>
        <label className="field">
          <span>Tonen</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
            <option value="alle">Alle adressen</option>
            <option value="ok">Krijgen de mail</option>
            <option value="overgeslagen">Overgeslagen of uitgesloten</option>
          </select>
        </label>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
      <ul className="recipient-list">
        {rows.map((r) => (
          <li key={`${r.email}|${r.registrationId ?? ""}|${r.sender ?? ""}`}>
            <span className="recipient-mail">{r.email || "(geen adres)"}</span>
            {r.registrations > 1 && <span className="muted small">{r.registrations} inschrijvingen</span>}
            {r.sender && answer.audience && <span className="muted small">via {senderLabel(answer.audience, r.sender)}</span>}
            <span className={`badge badge-${STATE_TONES[r.state]}`}>{STATE_LABELS[r.state]}</span>
            {(r.state === "ok" || r.state === "uitgesloten") && (
              <button
                type="button"
                className="btn btn-small btn-quiet"
                disabled={action.busy || locked}
                onClick={() => action.run(async () => onAnswer(await comm.exclude(detail.id, r.email, r.state === "ok")))}
              >
                {r.state === "ok" ? "Uitsluiten" : "Weer insluiten"}
              </button>
            )}
          </li>
        ))}
        {rows.length === 0 && <li className="muted">Geen adressen.</li>}
      </ul>
    </section>
  );
}

export function History({ history, onRetry, busy }: { history: SendHistory | null; onRetry: (sendId: number) => void; busy: boolean }) {
  if (!history) return null;
  if (!history.length)
    return (
      <section className="panel">
        <h3>Verzendingen</h3>
        <p className="muted">Nog niets verstuurd.</p>
      </section>
    );
  return (
    <section className="panel" aria-labelledby="history-title">
      <h3 id="history-title">Verzendingen</h3>
      <p className="muted small">
        "Door Gmail aanvaard" betekent dat Gmail de mail aannam om te versturen; of ze in elke inbox aankwam, kan niemand
        zien. "Onzeker": het script meldde niets terug — de mail is misschien toch vertrokken en wordt daarom nooit
        automatisch opnieuw verstuurd.
      </p>
      {history.map((s) => {
        const withSender = s.recipients.some((r) => r.senderName !== undefined);
        return (
        <article key={s.id} className={`send-card send-${s.kind}`}>
          <header className="panel-top">
            <div>
              <strong>{s.confirmation ? "Automatische bevestiging" : MODE_LABELS[s.mode]}</strong> · versie {s.version} ·{" "}
              {formatDateTime(s.createdAt)}
              <span className={`badge badge-${s.status === "klaar" ? "ok" : s.status === "bezig" ? "warn" : "bad"}`}>
                {s.status === "klaar" ? "Afgerond" : s.status === "bezig" ? "Bezig" : "Gestopt"}
              </span>
            </div>
            {s.counts.mislukt > 0 && s.status !== "geannuleerd" && (
              <ConfirmButton
                label={`Mislukte opnieuw proberen (${s.counts.mislukt})`}
                question={`${s.counts.mislukt} mislukte mail(s) opnieuw in de wachtrij zetten? "Onzeker" blijft ongemoeid.`}
                yes="Ja, opnieuw proberen"
                disabled={busy}
                icon={<RefreshCw size={15} aria-hidden="true" />}
                onConfirm={() => onRetry(s.id)}
              />
            )}
          </header>
          <dl className="stats stats-compact">
            <Stat label="Totaal" value={s.counts.total} />
            <Stat label="Wacht op verzending" value={s.counts.wachtend} />
            <Stat label="Wordt verstuurd" value={s.counts.in_verwerking} />
            <Stat label="Verzonden" value={s.counts.aanvaard} hint="door Gmail aanvaard" />
            <Stat label="Mislukt" value={s.counts.mislukt} />
            <Stat label="Verzending onzeker" value={s.counts.onzeker} />
            <Stat label="Overgeslagen" value={s.counts.overgeslagen} />
          </dl>
          <details>
            <summary>Per ontvanger</summary>
            <div className="table-wrap">
              <table className="send-table">
                <thead>
                  <tr>
                    <th>Adres</th>
                    {withSender && <th>Via</th>}
                    <th>Status</th>
                    <th>Pogingen</th>
                    <th>Tijdstip</th>
                    <th>Opmerking</th>
                  </tr>
                </thead>
                <tbody>
                  {s.recipients.map((r) => (
                    <tr key={r.id}>
                      <td>{r.email || "(geen adres)"}</td>
                      {withSender && <td>{r.senderName ? shortName(r.senderName) : "–"}</td>}
                      <td>
                        <span className={`badge badge-${STATUS_TONES[r.status]}`}>{RECIPIENT_LABELS[r.status]}</span>
                        {r.waiting && <small className="muted"> · {r.waiting}</small>}
                      </td>
                      <td>{r.attempts}</td>
                      <td>{formatDateTime(r.acceptedAt ?? r.updatedAt)}</td>
                      <td className="small">{r.error ?? r.reason ?? (r.sendKey ? `Verzendsleutel ${r.sendKey}` : "")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </article>
        );
      })}
    </section>
  );
}

export function SendPanel({
  detail,
  dirty,
  flush,
  onDetail,
  onChanged,
}: {
  detail: NewsletterDetail;
  dirty: boolean;
  flush: () => Promise<boolean>;
  onDetail: (d: NewsletterDetail) => void;
  onChanged: () => void;
}) {
  const comm = useComm();
  const action = useAction();
  const [notice, setNotice] = useState<string | null>(null);
  const [testRecipients, setTestRecipients] = useState<string[]>([]);
  // Alleen bij de Garageverkoop: een uitdrukkelijk ingevuld testadres (leeg = je eigen adres).
  const [testTo, setTestTo] = useState("");
  const [recipients, setRecipients] = useState<RecipientsAnswer | null>(null);
  const [history, setHistory] = useState<SendHistory | null>(null);
  const [planAt, setPlanAt] = useState("");
  const [pending, setPending] = useState<(Pending & { key: string }) | null>(null);
  const [autoAt, setAutoAt] = useState(detail.autoAt ? toBrusselsInput(detail.autoAt) : "");

  const refresh = useCallback(async () => {
    try {
      const [r, h] = await Promise.all([comm.recipients(detail.id), comm.history(detail.id)]);
      setRecipients(r);
      setHistory(h);
    } catch (e) {
      action.setError(describeError(e));
    }
  }, [comm, detail.id, action.setError]);
  useEffect(() => void refresh(), [refresh, detail.status, detail.version]);
  useEffect(() => {
    comm.settings().then((s) => setTestRecipients(s.testRecipients), () => {});
  }, [comm]);
  // Tijdens een verzending elke 30 seconden de stand ophalen (het script komt elke 5 minuten langs).
  const busy = history?.some((s) => s.status === "bezig") ?? false;
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(async () => {
      await refresh();
      try {
        onDetail(await comm.get(detail.id));
      } catch {}
    }, 30_000);
    return () => clearInterval(timer);
  }, [busy, refresh, comm, detail.id, onDetail]);

  const sentOrBusy = detail.status === "bezig" || detail.status === "verzonden";
  const canApprove = !sentOrBusy && !detail.approvalValid;
  const canSend = detail.approvalValid && (detail.status === "goedgekeurd" || detail.status === "gepland") && !dirty;
  const sinterklaas = detail.eventId.startsWith("sinterklaas-");

  async function step<T>(fn: () => Promise<T>, done?: (value: T) => string | null) {
    setNotice(null);
    if (!(await flush())) return;
    const value = await action.run(fn);
    if (value !== undefined) {
      setNotice(done?.(value) ?? null);
      onChanged();
      await refresh();
    }
  }

  async function confirmSend() {
    if (!pending) return;
    const current = pending;
    setPending(null);
    await step(
      async () => {
        if (current.mode === "nu") {
          const res = await comm.send(detail.id, detail.version, current.key);
          onDetail(await comm.get(detail.id));
          return res.created ? "De verzending is gestart. Het script verstuurt de mails in de komende minuten (hoogstens 20 per 5 minuten, en niet meer dan het dagquotum van Gmail)." : "Deze verzending was al gestart; er is niets dubbel verstuurd.";
        }
        onDetail(await comm.schedule(detail.id, detail.version, current.at));
        return `Verzending gepland op ${current.at.replace("T", " om ")} (Belgische tijd).`;
      },
      (message) => message,
    );
  }

  return (
    <>
      <section className="panel send-panel" aria-labelledby="send-title">
        <h3 id="send-title">Testen, goedkeuren en versturen</h3>
        <ol className="steps">
          <li>
            <strong>Testmail versturen</strong> naar {(comm.garage && testTo.trim()) || testRecipients.join(", ") || "de testadressen"}. Het
            onderwerp begint met "TEST –"; een testmail telt nooit als verzending naar de deelnemers.
            <div className="actions">
              {comm.garage && (
                <label className="field">
                  <span>Ander testadres (optioneel)</span>
                  <input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={testRecipients[0] ?? "naam@voorbeeld.be"} />
                </label>
              )}
              <button
                type="button"
                className="btn btn-small"
                disabled={action.busy || !detail.content.subject}
                onClick={() =>
                  step(
                    () => comm.test(detail.id, detail.version, comm.garage ? testTo.trim() || undefined : undefined),
                    (r) =>
                      comm.garage
                        ? `Testmail klaargezet (${r.recipients} bericht(en)), via de e-mailverbinding van elke afzenderwijk. Ze vertrekt zodra die verbinding ze ophaalt (meestal binnen 5 minuten).`
                        : `Testmail klaargezet voor ${r.recipients} adres(sen). Het script verstuurt ze binnen 5 minuten.`,
                  )
                }
              >
                <FlaskConical size={15} aria-hidden="true" />
                Testmail versturen
              </button>
            </div>
          </li>
          <li>
            <strong>Definitieve versie goedkeuren.</strong> Daarna maakt elke wijziging aan de tekst of de foto's de goedkeuring ongeldig.
            <div className="actions">
              <button
                type="button"
                className="btn btn-small btn-primary"
                disabled={action.busy || !canApprove}
                onClick={() => step(async () => onDetail(await comm.approve(detail.id, detail.version)), () => "De definitieve versie is goedgekeurd.")}
              >
                <CheckCircle2 size={15} aria-hidden="true" />
                Definitieve versie goedkeuren
              </button>
              {detail.approvalValid && detail.approval && (
                <span className="badge badge-ok">
                  Versie {detail.approval.version} goedgekeurd op {formatDateTime(detail.approval.at)}
                </span>
              )}
              {!detail.approvalValid && detail.approval && <span className="badge badge-warn">Goedkeuring vervallen door een wijziging</span>}
            </div>
          </li>
          <li>
            <strong>Versturen</strong>: nu, op een gekozen moment, of automatisch na afloop van het evenement.
            <div className="actions">
              <button
                type="button"
                className="btn btn-small btn-primary"
                disabled={action.busy || !canSend || detail.status === "gepland"}
                onClick={() => setPending({ mode: "nu", key: crypto.randomUUID() })}
              >
                <Send size={15} aria-hidden="true" />
                Versturen naar deelnemers
              </button>
            </div>
            <div className="actions plan-row">
              <label className="field">
                <span>Datum en uur (Belgische tijd)</span>
                <input type="datetime-local" value={planAt} onChange={(e) => setPlanAt(e.target.value)} disabled={!canSend} />
              </label>
              <button
                type="button"
                className="btn btn-small"
                disabled={action.busy || !canSend || !planAt}
                onClick={() => setPending({ mode: "gepland", at: planAt, key: crypto.randomUUID() })}
              >
                <CalendarClock size={15} aria-hidden="true" />
                Verzending plannen
              </button>
              {detail.status === "gepland" && (
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={action.busy}
                  onClick={() => step(async () => onDetail(await comm.unschedule(detail.id)), () => "De geplande verzending is geannuleerd; de goedkeuring blijft.")}
                >
                  Geplande verzending annuleren
                </button>
              )}
            </div>
            {detail.status === "gepland" && detail.scheduledAt && (
              <p className="note">Gepland op {formatDateTime(detail.scheduledAt)}. Het script verstuurt binnen 5 minuten na dat moment.</p>
            )}
            <div className="auto-row">
              <label className="check">
                <input
                  type="checkbox"
                  checked={detail.autoAfterEvent}
                  disabled={action.busy || sentOrBusy}
                  onChange={(e) => step(async () => onDetail(await comm.setAuto(detail.id, { autoAfterEvent: e.target.checked })))}
                />
                Automatisch versturen na afloop van het evenement
              </label>
              {!sinterklaas && (
                <label className="field">
                  <span>Na afloop = (Belgische tijd)</span>
                  <input
                    type="datetime-local"
                    value={autoAt}
                    disabled={action.busy || sentOrBusy}
                    onChange={(e) => setAutoAt(e.target.value)}
                    onBlur={() => step(async () => onDetail(await comm.setAuto(detail.id, { autoAt: autoAt || null })))}
                  />
                </label>
              )}
              <p className="muted small">
                {detail.autoMoment
                  ? `Moment: ${formatDateTime(detail.autoMoment.at)} (${detail.autoMoment.source === "evenementjaar" ? "afsluiting van het evenementjaar bij Sinterklaas › Evenementinstellingen" : "ingesteld tijdstip"}).`
                  : sinterklaas
                    ? "Er is nog geen afsluiting ingesteld voor dit evenementjaar (Sinterklaas › Evenementinstellingen)."
                    : "Stel het moment in waarop het evenement afgelopen is."}{" "}
                Alleen een vooraf goedgekeurde versie wordt verstuurd; het evenement afsluiten verstuurt op zichzelf nooit iets.
                {detail.autoAfterEvent && !detail.approvalValid && " Let op: er is nog geen geldige goedkeuring, dus nu zou er niets vertrekken."}
                {detail.autoAfterEvent && detail.approvalValid && detail.autoMoment && detail.autoMoment.at <= new Date().toISOString() && detail.status === "goedgekeurd"
                  ? " Het moment is al voorbij: de mail vertrekt bij de volgende ronde van het script (binnen 5 minuten)."
                  : ""}
              </p>
            </div>
            {detail.status === "bezig" && (
              <div className="actions">
                <ConfirmButton
                  label="Verzending stoppen"
                  question="Stoppen? Wat nog niet vertrokken is, wordt overgeslagen."
                  yes="Ja, stoppen"
                  danger
                  icon={<Square size={15} aria-hidden="true" />}
                  onConfirm={() => step(() => comm.stop(detail.id), (r) => `Verzending gestopt; ${r.skipped} mail(s) overgeslagen.`)}
                />
              </div>
            )}
          </li>
        </ol>
        {notice && (
          <p className="note note-ok" role="status">
            {notice}
          </p>
        )}
        <ErrorNote>{action.error}</ErrorNote>
      </section>

      <Recipients detail={detail} answer={recipients} onAnswer={setRecipients} />
      <History
        history={history}
        busy={action.busy}
        onRetry={(sendId) => step(() => comm.retry(sendId), (r) => `${r.requeued} mislukte mail(s) staan opnieuw in de wachtrij.`)}
      />

      {pending && (
        <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <div className="overlay-box confirm-box">
            <h3 id="confirm-title">{pending.mode === "nu" ? "Definitief versturen?" : "Verzending plannen?"}</h3>
            <dl className="summary">
              <dt>Evenement</dt>
              <dd>{detail.eventTitle}</dd>
              <dt>Jaar</dt>
              <dd>{detail.year}</dd>
              <dt>Onderwerp</dt>
              <dd>{detail.content.subject}</dd>
              <dt>Afzender</dt>
              <dd>
                {recipients?.audience ? (
                  <>
                    {recipients.audience.label}: elke wijk vanuit haar eigen Gmail-account (
                    {recipients.audience.groups.map((g) => shortName(g.name)).join(", ")})
                  </>
                ) : (
                  <>
                    {SENDER.name} &lt;{SENDER.address}&gt;
                  </>
                )}
              </dd>
              {recipients?.audience?.groups.some((g) => g.waiting) && (
                <>
                  <dt>Let op</dt>
                  <dd>
                    {recipients.audience.groups
                      .filter((g) => g.waiting)
                      .map((g) => g.waiting)
                      .join(". ")}
                    . Die berichten wachten veilig en vertrekken nooit via een andere wijk.
                  </dd>
                </>
              )}
              <dt>Unieke ontvangers</dt>
              <dd>{recipients ? recipients.sendable : "…"}</dd>
              <dt>Verzendtijd</dt>
              <dd>{pending.mode === "nu" ? "Nu (het script verstuurt binnen 5 minuten, hoogstens 20 per 5 minuten)" : `${pending.at.replace("T", " om ")} (Belgische tijd)`}</dd>
              <dt>Goedgekeurde versie</dt>
              <dd>
                Versie {detail.approval?.version} van {detail.approval ? formatDateTime(detail.approval.at) : "–"}
              </dd>
            </dl>
            <p className="muted small">Elke ontvanger krijgt een eigen mail; niemand ziet de andere adressen.</p>
            <div className="actions">
              <button type="button" className="btn btn-primary" onClick={() => void confirmSend()}>
                {pending.mode === "nu" ? "Ja, nu versturen" : "Ja, plannen"}
              </button>
              <button type="button" className="btn btn-quiet" onClick={() => setPending(null)}>
                Annuleren
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
