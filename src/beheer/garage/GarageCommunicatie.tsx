// Garageverkoop › Evenementencommunicatie, Verzendhistoriek en Deelnemersbeheer › Communicatie. Geen tweede mailsysteem:
// dezelfde editor, foto's, voorvertoning, testmail, goedkeuring, planning, historiek en dubbelzendbeveiliging als in
// src/beheer/communicatie/, via de Garageverkoopingang /api/beheer/garage/communicatie (CommContext = garageComm).
// De server beslist wie wat mag (eigen wijk, gezamenlijk alleen met het recht); dit scherm toont alleen de keuzes die
// hij toelaat (GET .../opties).
import { useCallback, useEffect, useState } from "react";
import { Copy, Mail, Plus, Save } from "lucide-react";
import type { CommEvent, GarageCommOptions, GarageParticipantHistory, NewsletterSummary } from "../../communicatie/api";
import {
  GARAGE_RECIPIENT_STATUSES,
  GARAGE_STATUS_LABELS,
  GARAGE_TEMPLATES,
  GARAGE_TEMPLATE_LABELS,
  defaultStatuses,
  type GarageTemplate,
} from "../../communicatie/garage";
import { RECIPIENT_LABELS, SENDER, STATUS_LABELS } from "../../communicatie/inhoud";
import type { GarageStatus } from "../../garage/api";
import { describeError } from "../client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { CommContext, garageComm } from "../communicatie/api";
import { AllHistory } from "../communicatie/CommunicatiePanel";
import { NewsletterEditor, statusTone } from "../communicatie/Editor";
import "../communicatie/communicatie.css";

const JOINT = "__gezamenlijk";

function scopeText(n: NewsletterSummary) {
  const g = n.garage;
  if (!g) return "";
  if (g.registrationId !== null) return `aan deelnemer ${g.reference ?? g.registrationId}`;
  const who = g.associationId === null ? "alle wijken samen" : (g.associationName ?? g.associationId);
  return `${who} · ${g.statuses.map((s) => GARAGE_STATUS_LABELS[s].toLowerCase()).join(", ")}`;
}

function StatusChecks({ value, onChange, disabled }: { value: GarageStatus[]; onChange: (v: GarageStatus[]) => void; disabled?: boolean }) {
  return (
    <fieldset className="field">
      <legend>Inschrijvingen met status</legend>
      {GARAGE_RECIPIENT_STATUSES.map((s) => (
        <label key={s} className="check">
          <input
            type="checkbox"
            checked={value.includes(s)}
            disabled={disabled}
            onChange={(e) => onChange(e.target.checked ? GARAGE_RECIPIENT_STATUSES.filter((x) => x === s || value.includes(x)) : value.filter((x) => x !== s))}
          />
          {GARAGE_STATUS_LABELS[s]}
        </label>
      ))}
    </fieldset>
  );
}

function targetOptions(options: GarageCommOptions | null) {
  return [
    ...(options?.associations ?? []).map((a) => ({ id: a.id, label: a.name })),
    ...(options?.joint ? [{ id: JOINT, label: "Alle wijken samen (gezamenlijk)" }] : []),
  ];
}

// Ontvangers van een (nog niet geplande of verstuurde) mail wijzigen: wijk en statussen.
function ScopePanel({ id, options, onSaved }: { id: number; options: GarageCommOptions | null; onSaved: () => void }) {
  const [summary, setSummary] = useState<NewsletterSummary | null>(null);
  const [target, setTarget] = useState("");
  const [statuses, setStatuses] = useState<GarageStatus[]>([]);
  const action = useAction();
  useEffect(() => {
    garageComm.get(id).then(
      (d) => {
        setSummary(d);
        setTarget(d.garage?.associationId ?? JOINT);
        setStatuses(d.garage?.statuses ?? []);
      },
      (e) => action.setError(describeError(e)),
    );
  }, [id, action.setError]);
  const g = summary?.garage;
  if (!summary || !g) return <ErrorNote>{action.error}</ErrorNote>;
  if (g.registrationId !== null)
    return (
      <section className="panel">
        <h3>Ontvanger</h3>
        <p className="muted small">Dit bericht gaat alleen naar deelnemer {g.reference ?? g.registrationId}.</p>
      </section>
    );
  const editable = ["concept", "goedgekeurd", "geannuleerd"].includes(summary.status);
  const targets = targetOptions(options);
  if (!targets.some((t) => t.id === target))
    targets.push({ id: target, label: target === JOINT ? "Alle wijken samen (gezamenlijk)" : (g.associationName ?? target) });
  return (
    <section className="panel" aria-labelledby="garage-scope">
      <h3 id="garage-scope">Ontvangers</h3>
      <p className="muted small">Kies voor welke wijk en welke inschrijvingen deze mail is. Kan alleen zolang de mail niet gepland of verstuurd is.</p>
      <div className="inline-form">
        <label className="field">
          <span>Voor</span>
          <select value={target} disabled={!editable} onChange={(e) => setTarget(e.target.value)}>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <StatusChecks value={statuses} onChange={setStatuses} disabled={!editable} />
        <button
          type="button"
          className="btn btn-small"
          disabled={!editable || action.busy || !statuses.length}
          onClick={() =>
            action.run(async () => {
              setSummary(await garageComm.setScope(id, { associationId: target === JOINT ? null : target, statuses }));
              onSaved();
            })
          }
        >
          <Save size={15} aria-hidden="true" />
          Ontvangers bewaren
        </button>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
    </section>
  );
}

// De editor met daarboven de ontvangerskeuze. Na het bewaren van de ontvangers laadt de editor opnieuw (nieuwe lijst).
function OpenMail({ id, options, onClose, onChanged }: { id: number; options: GarageCommOptions | null; onClose: () => void; onChanged: () => void }) {
  const [round, setRound] = useState(0);
  return (
    <>
      <ScopePanel key={`scope-${id}-${round}`} id={id} options={options} onSaved={() => setRound((r) => r + 1)} />
      <NewsletterEditor key={`${id}-${round}`} id={id} onClose={onClose} onChanged={onChanged} />
    </>
  );
}

function Overview({ eventId, mode }: { eventId: string; mode: "overzicht" | "editor" | "historiek" }) {
  const [list, setList] = useState<NewsletterSummary[] | null>(null);
  const [events, setEvents] = useState<CommEvent[]>([]);
  const [options, setOptions] = useState<GarageCommOptions | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [template, setTemplate] = useState<GarageTemplate>("praktisch");
  const [target, setTarget] = useState("");
  const [statuses, setStatuses] = useState<GarageStatus[]>(defaultStatuses(false));
  const [copy, setCopy] = useState<{ id: number; target: string } | null>(null);
  const action = useAction();

  const loadList = useCallback(async () => {
    try {
      setList(await garageComm.list(eventId));
    } catch (e) {
      action.setError(describeError(e));
    }
  }, [eventId, action.setError]);
  useEffect(() => void loadList(), [loadList]);
  useEffect(() => {
    garageComm.options(eventId).then(
      (o) => {
        setOptions(o);
        setTarget((t) => t || o.associations[0]?.id || (o.joint ? JOINT : ""));
      },
      (e) => action.setError(describeError(e)),
    );
    garageComm.events().then(setEvents, () => {});
  }, [eventId, action.setError]);
  // Nieuwsbriefeditor: meteen de mail openen waaraan nog gewerkt wordt (een concept), anders de laatste.
  const [autoOpened, setAutoOpened] = useState(false);
  useEffect(() => {
    if (mode !== "editor" || autoOpened || !list?.length) return;
    setAutoOpened(true);
    setOpenId((list.find((n) => n.status === "concept") ?? list[0]).id);
  }, [mode, list, autoOpened]);

  const event = events.find((e) => e.id === eventId);
  const title = event?.title ?? eventId;
  const targets = targetOptions(options);

  return (
    <>
      <section className="panel">
        <div className="panel-top">
          <div>
            <p className="eyebrow">EVENEMENTENCOMMUNICATIE · GARAGEVERKOOP</p>
            <h2>{mode === "historiek" ? "Verzendhistoriek" : mode === "editor" ? "Nieuwsbriefeditor" : "Mails aan de deelnemers"}</h2>
            <p className="muted small">
              Mails aan de deelnemers van {title}. Stel een mail samen, stuur eerst een testmail, keur de definitieve versie goed en verstuur of
              plan ze. De mails vertrekken vanaf {SENDER.address}, één per adres. Je ziet en mailt alleen de deelnemers waarvoor je bevoegd bent.
            </p>
            <p className="muted small">
              Een goedgekeurde inschrijvingsbevestiging gaat alleen automatisch naar nieuwe inschrijvingen als de bevestigingsmail in de
              evenementinstellingen aan staat (standaard uit).
            </p>
          </div>
        </div>
        <ErrorNote>{action.error}</ErrorNote>
      </section>

      {mode === "historiek" ? (
        <section className="panel" aria-label="Verzendingen">
          {list ? <AllHistory list={list} /> : <p className="muted">Laden…</p>}
        </section>
      ) : openId !== null ? (
        <OpenMail
          id={openId}
          options={options}
          onClose={() => {
            setOpenId(null);
            void loadList();
          }}
          onChanged={() => void loadList()}
        />
      ) : (
        <section className="panel" aria-labelledby="garage-comm-list">
          <h3 id="garage-comm-list">Mails voor {title}</h3>
          {!list ? (
            <p className="muted">Laden…</p>
          ) : list.length === 0 ? (
            <p className="empty">Nog geen mails voor dit jaar.</p>
          ) : (
            <ul className="newsletter-list">
              {list.map((n) => (
                <li key={n.id} className="newsletter-item">
                  <div>
                    <strong>{n.name}</strong>
                    <p className="muted small">
                      {n.garage?.templateLabel} · {scopeText(n)} · versie {n.version} · gewijzigd {formatDateTime(n.updatedAt)}
                      {n.status === "gepland" && n.scheduledAt && ` · gepland ${formatDateTime(n.scheduledAt)}`}
                    </p>
                  </div>
                  <span className={`badge badge-${statusTone[n.status]}`}>{STATUS_LABELS[n.status]}</span>
                  <div className="actions">
                    <button type="button" className="btn btn-small btn-primary" onClick={() => setOpenId(n.id)}>
                      <Mail size={15} aria-hidden="true" />
                      Openen
                    </button>
                    {copy?.id === n.id ? (
                      <span className="confirm">
                        <label className="field">
                          <span>Kopie voor</span>
                          <select value={copy.target} onChange={(e) => setCopy({ id: n.id, target: e.target.value })}>
                            {(events.length ? events : [{ id: eventId, title }]).map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.title}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          type="button"
                          className="btn btn-small btn-primary"
                          disabled={action.busy}
                          onClick={() =>
                            action.run(async () => {
                              const created = await garageComm.duplicate(n.id, copy.target);
                              setCopy(null);
                              await loadList();
                              if (created.eventId === eventId) setOpenId(created.id);
                            })
                          }
                        >
                          Kopie maken
                        </button>
                        <button type="button" className="btn btn-small btn-quiet" onClick={() => setCopy(null)}>
                          Annuleren
                        </button>
                      </span>
                    ) : (
                      <button type="button" className="btn btn-small" onClick={() => setCopy({ id: n.id, target: n.eventId })}>
                        <Copy size={15} aria-hidden="true" />
                        Dupliceren
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="inline-form new-mail">
            <label className="field">
              <span>Nieuwe mail: sjabloon</span>
              <select value={template} onChange={(e) => setTemplate(e.target.value as GarageTemplate)}>
                {GARAGE_TEMPLATES.map((t) => (
                  <option key={t} value={t}>
                    {GARAGE_TEMPLATE_LABELS[t]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Voor</span>
              <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={!targets.length}>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <StatusChecks value={statuses} onChange={setStatuses} />
            <button
              type="button"
              className="btn btn-small"
              disabled={action.busy || !target || !statuses.length}
              onClick={() =>
                action.run(async () => {
                  const created = await garageComm.createGarage({ eventId, template, associationId: target === JOINT ? null : target, statuses });
                  await loadList();
                  setOpenId(created.id);
                })
              }
            >
              <Plus size={15} aria-hidden="true" />
              Nieuwe mail maken
            </button>
          </div>
        </section>
      )}
    </>
  );
}

// Deelnemersbeheer: welke berichten kreeg deze deelnemer, wanneer en met welke status; en hem een bericht sturen.
function Participant({ eventId, registrationId }: { eventId: string; registrationId?: number }) {
  const [history, setHistory] = useState<GarageParticipantHistory | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [template, setTemplate] = useState<GarageTemplate>("praktisch");
  const action = useAction();
  const load = useCallback(async () => {
    if (!registrationId) return;
    try {
      setHistory(await garageComm.participant(registrationId));
    } catch (e) {
      action.setError(describeError(e));
    }
  }, [registrationId, action.setError]);
  useEffect(() => void load(), [load]);

  if (!registrationId) return <p className="muted">Kies eerst een deelnemer.</p>;
  if (openId !== null)
    return (
      <NewsletterEditor
        key={openId}
        id={openId}
        onClose={() => {
          setOpenId(null);
          void load();
        }}
        onChanged={() => void load()}
      />
    );
  return (
    <section className="panel" aria-labelledby="garage-participant-comm">
      <h3 id="garage-participant-comm">Communicatiehistoriek{history ? ` van ${history.reference}` : ""}</h3>
      <ErrorNote>{action.error}</ErrorNote>
      {!history ? (
        !action.error && <p className="muted">Laden…</p>
      ) : (
        <>
          {history.messages.length === 0 ? (
            <p className="empty">Deze deelnemer kreeg nog geen berichten.</p>
          ) : (
            <div className="table-wrap">
              <table className="send-table">
                <thead>
                  <tr>
                    <th>Bericht</th>
                    <th>Soort</th>
                    <th>Verzending gestart</th>
                    <th>Status</th>
                    <th>Tijdstip</th>
                  </tr>
                </thead>
                <tbody>
                  {history.messages.map((m) => (
                    <tr key={m.recipientId}>
                      <td>{m.name}</td>
                      <td>{m.confirmation ? "Automatische inschrijvingsbevestiging" : m.templateLabel}</td>
                      <td>{formatDateTime(m.createdAt)}</td>
                      <td>{RECIPIENT_LABELS[m.status]}</td>
                      <td>
                        {formatDateTime(m.at)}
                        {m.reason ? ` · ${m.reason}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {history.newsletters.length > 0 && (
            <>
              <h4>Berichten aan deze deelnemer</h4>
              <ul className="newsletter-list">
                {history.newsletters.map((n) => (
                  <li key={n.id} className="newsletter-item">
                    <div>
                      <strong>{n.name}</strong>
                      <p className="muted small">
                        {n.garage?.templateLabel} · versie {n.version} · gewijzigd {formatDateTime(n.updatedAt)}
                      </p>
                    </div>
                    <span className={`badge badge-${statusTone[n.status]}`}>{STATUS_LABELS[n.status]}</span>
                    <div className="actions">
                      <button type="button" className="btn btn-small btn-primary" onClick={() => setOpenId(n.id)}>
                        <Mail size={15} aria-hidden="true" />
                        Openen
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {history.canContact && (
            <div className="inline-form new-mail">
              <label className="field">
                <span>Bericht aan deze deelnemer: sjabloon</span>
                <select value={template} onChange={(e) => setTemplate(e.target.value as GarageTemplate)}>
                  {GARAGE_TEMPLATES.map((t) => (
                    <option key={t} value={t}>
                      {GARAGE_TEMPLATE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn-small"
                disabled={action.busy}
                onClick={() =>
                  action.run(async () => {
                    const created = await garageComm.createGarage({ eventId, template, registrationId });
                    setOpenId(created.id);
                  })
                }
              >
                <Plus size={15} aria-hidden="true" />
                Bericht opstellen
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default function GarageCommunicatie({
  eventId,
  mode,
  registrationId,
}: {
  eventId: string;
  mode: "overzicht" | "editor" | "historiek" | "deelnemer";
  registrationId?: number;
}) {
  return (
    <CommContext.Provider value={garageComm}>
      <div className="comm">{mode === "deelnemer" ? <Participant eventId={eventId} registrationId={registrationId} /> : <Overview eventId={eventId} mode={mode} />}</div>
    </CommContext.Provider>
  );
}
