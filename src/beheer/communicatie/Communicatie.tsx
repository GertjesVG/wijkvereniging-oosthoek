// Vereniging › Communicatie: één module en één nieuwsbriefeditor voor alle evenementen. Bovenaan kies je het evenement
// (de context); dat bepaalt de ontvangers en de ingang naar de server:
// - Sinterklaas → /api/beheer/communicatie (ingeschreven ouders), CommunicatiePanel;
// - Garageverkoop → /api/beheer/garage/communicatie (deelnemers per wijk, met de rechten van de gebruiker), GarageCommunicatie.
// Beide gebruiken dezelfde editor, foto's, voorvertoning, testmail, goedkeuring, planning, historiek en dubbelzendbeveiliging.
// Een evenement opent deze module met zijn context via het adres #communicatie?evenement=<id> (commHref).
import { lazy, Suspense, useEffect, useState } from "react";
import { Mail } from "lucide-react";
import type { CommEvent } from "../../communicatie/api";
import { SENDER } from "../../communicatie/inhoud";
import type { AdminMe } from "../../garage/api";
import { describeError } from "../client";
import { commHref, type CommView } from "../navigatie";
import { ErrorNote } from "../ui";
import { comm, garageComm } from "./api";
import CommunicatiePanel, { Settings } from "./CommunicatiePanel";
import "./communicatie.css";

const GarageCommunicatie = lazy(() => import("../garage/GarageCommunicatie"));

type Context = { id: string; title: string; group: "Sinterklaas" | "Garageverkoop"; mails: number | null };

const isGarage = (id: string) => id.startsWith("garageverkoop-");

const TITLES: Record<CommView, string> = { berichten: "Berichten", historiek: "Verzendhistoriek", instellingen: "Testadressen en afmeldingen" };

export default function Communicatie({ me, view, eventId }: { me: AdminMe; view: CommView; eventId: string | null }) {
  const main = me.role === "hoofdbeheerder";
  const [contexts, setContexts] = useState<Context[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const sint: Promise<CommEvent[]> = main ? comm.events() : Promise.resolve([]);
    Promise.allSettled([sint, garageComm.events()]).then(([s, g]) => {
      if (!alive) return;
      const list: Context[] = [];
      if (s.status === "fulfilled") for (const e of s.value) list.push({ id: e.id, title: e.title, group: "Sinterklaas", mails: e.newsletters });
      if (g.status === "fulfilled") for (const e of g.value) list.push({ id: e.id, title: e.title, group: "Garageverkoop", mails: e.newsletters });
      const failed = [s, g].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (failed && !list.length) setError(describeError(failed.reason));
      setContexts(list);
    });
    return () => {
      alive = false;
    };
  }, [main]);

  // Zonder evenement in het adres: het evenement waarvoor al mails bestaan, anders het eerste.
  const selected = contexts && (contexts.find((c) => c.id === eventId) ?? contexts.find((c) => (c.mails ?? 0) > 0) ?? contexts[0]);
  const choose = (id: string) => {
    window.location.hash = commHref(view, id);
  };

  return (
    <div className="comm">
      <section className="panel comm-head">
        <div className="panel-top">
          <div>
            <p className="eyebrow">COMMUNICATIE</p>
            <h2>{TITLES[view]}</h2>
            <p className="muted small">
              {view === "instellingen"
                ? "Geldt voor alle evenementen: testmails gaan alleen naar deze adressen, afgemelde adressen krijgen geen evenementmails meer."
                : `Eén plek voor alle mails en nieuwsbrieven. Kies het evenement: dat bepaalt wie de ontvangers zijn. Eerst een testmail, dan goedkeuren en versturen of plannen. Afzender: ${SENDER.address} (bij de Garageverkoop verstuurt elke wijk vanuit haar eigen adres).`}
            </p>
          </div>
          {view !== "instellingen" && contexts && contexts.length > 0 && selected && (
            <label className="field event-pick">
              <span>Evenement</span>
              <select value={selected.id} onChange={(e) => choose(e.target.value)}>
                {(["Sinterklaas", "Garageverkoop"] as const).map((group) => {
                  const items = contexts.filter((c) => c.group === group);
                  return items.length ? (
                    <optgroup key={group} label={group}>
                      {items.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </select>
            </label>
          )}
        </div>
        {view !== "instellingen" && selected && (
          <p className="comm-recipients">
            <Mail size={16} aria-hidden="true" />
            <span>
              <strong>Ontvangers:</strong>{" "}
              {isGarage(selected.id)
                ? "deelnemers van de garageverkoop, per wijk of gezamenlijk, volgens je toegangsrechten."
                : "de ingeschreven ouders van dit evenement, één mail per e-mailadres."}
            </span>
          </p>
        )}
        <ErrorNote>{error}</ErrorNote>
      </section>

      {view === "instellingen" ? (
        <Settings />
      ) : !contexts ? (
        <p className="muted">Laden…</p>
      ) : !selected ? (
        <p className="empty">Er is nog geen evenement om mails voor te maken.</p>
      ) : isGarage(selected.id) ? (
        <Suspense fallback={<p className="muted">Laden…</p>}>
          <GarageCommunicatie key={selected.id} eventId={selected.id} mode={view === "historiek" ? "historiek" : "overzicht"} />
        </Suspense>
      ) : (
        <CommunicatiePanel key={selected.id} eventId={selected.id} mode={view === "historiek" ? "historiek" : "overzicht"} onEventChange={choose} />
      )}
    </div>
  );
}
