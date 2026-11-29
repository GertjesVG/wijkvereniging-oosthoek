// Evenementencommunicatie (#communicatie): mails aan de ingeschreven deelnemers van een evenement. Herbruikbaar voor
// elk evenement uit de tabel events (Sinterklaas, later ook garageverkoop e.a.). Zelfstandig paneel met een kleine
// koppeling in Dashboard.tsx, zodat het later makkelijk als tabblad in Sinterklaasbeheer kan.
import { useCallback, useEffect, useState } from "react";
import { Copy, Mail, Plus } from "lucide-react";
import type { CommEvent, CommSettings, NewsletterSummary, SendHistory } from "../../communicatie/api";
import { KINDS, KIND_LABELS, MAX_TEST_RECIPIENTS, STATUS_LABELS, eventParts, type Kind } from "../../communicatie/inhoud";
import { describeError } from "../client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { comm, useComm } from "./api";
import { NewsletterEditor, statusTone } from "./Editor";
import { History } from "./Verzending";
import "./communicatie.css";

function Settings() {
  const [settings, setSettings] = useState<CommSettings | null>(null);
  const [tests, setTests] = useState<string[]>([]);
  const [unsubscribe, setUnsubscribe] = useState("");
  const action = useAction();
  useEffect(() => {
    comm.settings().then(
      (s) => {
        setSettings(s);
        setTests(s.testRecipients);
      },
      (e) => action.setError(describeError(e)),
    );
  }, [action.setError]);
  if (!settings) return <ErrorNote>{action.error}</ErrorNote>;
  return (
    <section className="panel" aria-labelledby="comm-settings">
      <h3 id="comm-settings">Instellingen</h3>
      <div className="settings-grid">
        <div>
          <h4>Testadressen</h4>
          <p className="muted small">Een testmail gaat alleen naar deze adressen (hoogstens {MAX_TEST_RECIPIENTS}).</p>
          {Array.from({ length: MAX_TEST_RECIPIENTS }, (_, i) => (
            <label className="field" key={i}>
              <span>Testadres {i + 1}</span>
              <input
                type="email"
                value={tests[i] ?? ""}
                onChange={(e) => setTests((t) => Object.assign([...t], { [i]: e.target.value }))}
                placeholder={i === 0 ? "naam@voorbeeld.be" : "(optioneel)"}
              />
            </label>
          ))}
          <button
            type="button"
            className="btn btn-small"
            disabled={action.busy}
            onClick={() => action.run(async () => setSettings(await comm.setTestRecipients(tests.map((t) => t.trim()).filter(Boolean))))}
          >
            Testadressen bewaren
          </button>
        </div>
        <div>
          <h4>Afmeldlijst</h4>
          <p className="muted small">
            Wie op een mail antwoordt met "afmelden", zet je hier. Die adressen krijgen geen evenementmails meer (alleen het adres en
            de datum worden bewaard).
          </p>
          <div className="inline-form">
            <label className="field">
              <span>E-mailadres</span>
              <input type="email" value={unsubscribe} onChange={(e) => setUnsubscribe(e.target.value)} />
            </label>
            <button
              type="button"
              className="btn btn-small"
              disabled={action.busy || !unsubscribe.trim()}
              onClick={() =>
                action.run(async () => {
                  setSettings(await comm.setUnsubscribe(unsubscribe));
                  setUnsubscribe("");
                })
              }
            >
              Afmelden
            </button>
          </div>
          <ul className="recipient-list">
            {settings.unsubscribes.map((u) => (
              <li key={u.email}>
                <span className="recipient-mail">{u.email}</span>
                <span className="muted small">sinds {formatDateTime(u.createdAt)}</span>
                <button type="button" className="btn btn-small btn-quiet" disabled={action.busy} onClick={() => action.run(async () => setSettings(await comm.setUnsubscribe(u.email, true)))}>
                  Weer toelaten
                </button>
              </li>
            ))}
            {settings.unsubscribes.length === 0 && <li className="muted small">Niemand afgemeld.</li>}
          </ul>
        </div>
      </div>
      <ErrorNote>{action.error}</ErrorNote>
    </section>
  );
}

// Doelen om naar te kopiëren: alle evenementen, plus hetzelfde evenement volgend jaar (bv. bedankmail 2026 → 2027).
function copyTargets(events: CommEvent[], current: string) {
  const { key, year } = eventParts(current);
  const next = `${key}-${year + 1}`;
  const ids = events.map((e) => ({ id: e.id, title: e.title }));
  if (/-\d{4}$/.test(current) && !ids.some((e) => e.id === next)) ids.unshift({ id: next, title: `${events.find((e) => e.id === current)?.title.replace(String(year), String(year + 1)) ?? next}` });
  return ids;
}

// Verzendhistoriek van alle mails van één evenement (Sinterklaasbeheer › Communicatie › Verzendhistoriek; ook
// Garageverkoop › Verzendhistoriek via CommContext).
export function AllHistory({ list }: { list: NewsletterSummary[] }) {
  const comm = useComm();
  const [histories, setHistories] = useState<Record<number, SendHistory>>({});
  const action = useAction();
  const load = useCallback(async () => {
    const found: Record<number, SendHistory> = {};
    for (const n of list) found[n.id] = await comm.history(n.id);
    setHistories(found);
  }, [comm, list]);
  useEffect(() => void action.run(load), [load]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return <p className="empty">Nog geen mails voor dit evenement.</p>;
  return (
    <>
      <ErrorNote>{action.error}</ErrorNote>
      {list.map((n) => (
        <div key={n.id} className="comm-history-block">
          <h3>
            {n.name} <span className={`badge badge-${statusTone[n.status]}`}>{STATUS_LABELS[n.status]}</span>
          </h3>
          {histories[n.id] ? (
            <History
              history={histories[n.id]}
              busy={action.busy}
              onRetry={(sendId) => void action.run(async () => {
                await comm.retry(sendId);
                await load();
              })}
            />
          ) : (
            <p className="muted">Laden…</p>
          )}
        </div>
      ))}
    </>
  );
}

// mode: overzicht (alle mails, nieuwe mail, instellingen), editor (opent meteen de laatste mail om aan te werken) of
// historiek (alle verzendingen van het evenement).
export type CommMode = "overzicht" | "editor" | "historiek";

export default function CommunicatiePanel({ mode = "overzicht" }: { mode?: CommMode }) {
  const [events, setEvents] = useState<CommEvent[] | null>(null);
  const [eventId, setEventId] = useState("");
  const [list, setList] = useState<NewsletterSummary[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind>("bedankmail");
  const [copy, setCopy] = useState<{ id: number; target: string } | null>(null);
  const action = useAction();

  const loadEvents = useCallback(async () => {
    try {
      const all = await comm.events();
      setEvents(all);
      setEventId((id) => id || all.find((e) => e.newsletters > 0)?.id || all[0]?.id || "");
    } catch (e) {
      action.setError(describeError(e));
    }
  }, [action.setError]);
  useEffect(() => void loadEvents(), [loadEvents]);

  const loadList = useCallback(async () => {
    if (!eventId) return;
    try {
      setList(await comm.list(eventId));
    } catch (e) {
      action.setError(describeError(e));
    }
  }, [eventId, action.setError]);
  useEffect(() => void loadList(), [loadList]);
  // Nieuwsbriefeditor: meteen de mail openen waaraan nog gewerkt wordt (een concept), anders de laatste.
  const [autoOpened, setAutoOpened] = useState(false);
  useEffect(() => {
    if (mode !== "editor" || autoOpened || !list?.length) return;
    setAutoOpened(true);
    setOpenId((list.find((n) => n.status === "concept") ?? list[0]).id);
  }, [mode, list, autoOpened]);

  const event = events?.find((e) => e.id === eventId);

  return (
    <div className="comm">
      <section className="panel">
        <div className="panel-top">
          <div>
            <p className="eyebrow">EVENEMENTENCOMMUNICATIE</p>
            <h2>{mode === "historiek" ? "Verzendhistoriek" : mode === "editor" ? "Nieuwsbriefeditor" : "Mails aan de deelnemers"}</h2>
            <p className="muted small">
              Stel een mail samen, stuur eerst een testmail, keur de definitieve versie goed en verstuur of plan ze. De mails vertrekken
              vanaf vzwoosthoek@gmail.com, één per ouder.
            </p>
          </div>
          {events && events.length > 0 && (
            <label className="field event-pick">
              <span>Evenement</span>
              <select
                value={eventId}
                onChange={(e) => {
                  setEventId(e.target.value);
                  setOpenId(null);
                  setList(null);
                }}
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <ErrorNote>{action.error}</ErrorNote>
      </section>

      {mode === "historiek" ? (
        <section className="panel" aria-label="Verzendingen">
          {list ? <AllHistory list={list} /> : <p className="muted">Laden…</p>}
        </section>
      ) : openId !== null ? (
        <NewsletterEditor
          key={openId}
          id={openId}
          onClose={() => {
            setOpenId(null);
            void loadList();
          }}
          onChanged={() => void loadList()}
        />
      ) : (
        <>
          <section className="panel" aria-labelledby="comm-list">
            <h3 id="comm-list">Mails voor {event?.title ?? "dit evenement"}</h3>
            {!list ? (
              <p className="muted">Laden…</p>
            ) : list.length === 0 ? (
              <p className="empty">Nog geen mails voor dit evenement.</p>
            ) : (
              <ul className="newsletter-list">
                {list.map((n) => (
                  <li key={n.id} className="newsletter-item">
                    <div>
                      <strong>{n.name}</strong>
                      <p className="muted small">
                        {KIND_LABELS[n.kind]} · {n.year} · versie {n.version} · gewijzigd {formatDateTime(n.updatedAt)}
                        {n.status === "gepland" && n.scheduledAt && ` · gepland ${formatDateTime(n.scheduledAt)}`}
                        {n.autoAfterEvent && " · automatisch na afloop"}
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
                              {copyTargets(events ?? [], n.eventId).map((t) => (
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
                                const created = await comm.duplicate(n.id, copy.target);
                                setCopy(null);
                                await loadEvents();
                                setEventId(created.eventId);
                                setOpenId(created.id);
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
                <span>Nieuwe mail: soort</span>
                <select value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {KIND_LABELS[k]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn-small"
                disabled={action.busy || !eventId}
                onClick={() =>
                  action.run(async () => {
                    const created = await comm.create(eventId, kind);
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
          <Settings />
        </>
      )}
    </div>
  );
}
