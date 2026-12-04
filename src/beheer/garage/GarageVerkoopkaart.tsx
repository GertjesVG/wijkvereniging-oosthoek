// Garageverkoop › Publieke verkoopkaart (opdracht §10): de kaart voor bezoekers publiceren of offline halen. De openbare kaart
// toont alleen nummer, adres, wijk en categorieën van locaties die aan alle voorwaarden voldoen; nooit namen of contactgegevens.
import { ExternalLink } from "lucide-react";
import { garage } from "../../garage/client";
import { ErrorNote, formatDateTime, useAction } from "../ui";
import { CopyButton, PanelHead, isMainRole, readOnlyNote, useLoad, type GarageContext } from "./ui";

export function GarageVerkoopkaart({ ctx }: { ctx: GarageContext }) {
  const { me, event, onEvent } = ctx;
  const e = event!;
  const main = isMainRole(me);
  const dash = useLoad(() => garage.dashboard(e.year), [e.year]);
  const action = useAction();

  // De kaart staat op de wijkwebsite zelf (niet in het beheer).
  const path = "/#/garageverkoop/kaart";
  const link = `${window.location.origin}${path}`;
  const totals = (dash.data?.associations ?? []).reduce((t, a) => ({ locations: t.locations + a.locations, shown: t.shown + a.publicLocations, noPosition: t.noPosition + a.withoutPosition }), { locations: 0, shown: 0, noPosition: 0 });

  async function publish(what: "kaart" | "flyer", published: boolean, question: string) {
    if (!window.confirm(question)) return;
    const updated = await action.run(() => garage.publish(e.year, what, published));
    if (updated) {
      onEvent(updated);
      void dash.reload();
    }
  }

  return (
    <>
      <section className="panel" aria-labelledby="gv-pk">
        <PanelHead id="gv-pk" title="Publieke verkoopkaart" hint="Wat bezoekers zien op de wijkwebsite: een kaart met genummerde verkooplocaties, zonder namen of contactgegevens." />
        <dl className="gv-facts">
          <div>
            <dt>Kaart voor bezoekers</dt>
            <dd>
              <span className={`badge badge-${e.mapPublic ? "ok" : "muted"}`}>{e.mapPublic ? "Openbaar" : "Niet openbaar"}</span>
              {e.mapPublishedAt && <small className="muted"> met de hand gepubliceerd op {formatDateTime(e.mapPublishedAt)}</small>}
              {!e.mapPublic && e.mapPublishAt && <small className="muted"> gepland voor {formatDateTime(e.mapPublishAt)}</small>}
            </dd>
          </div>
          <div>
            <dt>Locaties op de openbare kaart</dt>
            <dd>{dash.data ? `${totals.shown} van ${totals.locations}` : dash.error ? "–" : "laden…"}</dd>
          </div>
          <div>
            <dt>Evenement</dt>
            <dd>{e.status === "gepland" ? "Gepland (openbaar)" : e.status === "concept" ? "Concept (niet openbaar)" : "Afgesloten (niet openbaar)"}</dd>
          </div>
        </dl>
        <ErrorNote>{dash.error}</ErrorNote>
        {e.status !== "gepland" && <p className="note">De kaart is pas openbaar als het jaar op Gepland staat (Instellingen › Evenement).</p>}
        {totals.noPosition > 0 && <p className="note">{totals.noPosition} locatie(s) hebben nog geen positie op de kaart; die staan niet op de kaart tot ze opgezocht of aangeduid zijn.</p>}

        {!main && <p className="note">{readOnlyNote}</p>}
        {main && (
          <div className="actions gv-publish">
            {e.mapPublishedAt || e.mapPublic ? (
              <button type="button" className="btn" disabled={action.busy} onClick={() => void publish("kaart", false, "De kaart offline halen? Bezoekers zien ze niet meer (binnen een minuut). Een geplande publicatiedatum vervalt ook.")}>
                Kaart offline halen
              </button>
            ) : (
              <button type="button" className="btn btn-primary" disabled={action.busy} onClick={() => void publish("kaart", true, "De kaart nu publiceren? Alle goedgekeurde locaties die publiek mogen, zijn dan voor iedereen zichtbaar.")}>
                Kaart nu publiceren
              </button>
            )}
          </div>
        )}
        <ErrorNote>{action.error}</ErrorNote>
        <p className="muted small">
          Een locatie verdwijnt hoogstens een minuut nadat ze is ingetrokken. Reeds gedrukte of gedeelde flyers kunnen niet achteraf worden ingetrokken.
        </p>
      </section>

      <section className="panel" aria-labelledby="gv-pk-link">
        <h2 id="gv-pk-link">Link naar de kaart</h2>
        <p className="muted small">Deze link staat ook als QR-code op de flyer.</p>
        <div className="gv-copy">
          <input readOnly value={link} aria-label="Link naar de publieke kaart" onFocus={(ev) => ev.currentTarget.select()} />
          <CopyButton text={link} label="Link kopiëren" />
          <a className="btn btn-small" href={path} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={15} aria-hidden="true" />
            Kaart bekijken op de website
          </a>
        </div>
      </section>

      <section className="panel" aria-labelledby="gv-pk-flyer">
        <h2 id="gv-pk-flyer">Flyer</h2>
        <p className="muted">
          Flyer {e.flyerPublishedAt ? <span className="badge badge-ok">Gepubliceerd op {formatDateTime(e.flyerPublishedAt)}</span> : <span className="badge badge-muted">Niet gepubliceerd</span>}
        </p>
        <p className="muted small">De flyer maak je bij het tabblad Flyer en QR-code. Gepubliceerd betekent dat bezoekers hem op de evenementpagina kunnen downloaden.</p>
        {main && (
          <div className="actions">
            {e.flyerPublishedAt ? (
              <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void publish("flyer", false, "De flyer niet meer aanbieden op de website?")}>
                Flyer offline halen
              </button>
            ) : (
              <button type="button" className="btn btn-small" disabled={action.busy} onClick={() => void publish("flyer", true, "De flyer aanbieden op de website?")}>
                Flyer publiceren
              </button>
            )}
          </div>
        )}
      </section>
    </>
  );
}
