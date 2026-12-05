// Garageverkoop › Kaart › Publieke kaart (voorvertoning): wat bezoekers zien of zullen zien, apart van de interne kaart.
// Dezelfde kaart als de interne (GarageKaart, preview), met alleen de openbare velden: nummer, adres, wijk en wat er te koop
// is; nooit namen of contactgegevens. Publiceren of offline halen gebeurt op één plaats: Instellingen › Evenement › Publicatie.
import { lazy, Suspense } from "react";
import { ExternalLink } from "lucide-react";
import { garageHref } from "../navigatie";
import { formatDateTime } from "../ui";
import { CopyButton, isMainRole, type GarageContext } from "./ui";

const GarageKaart = lazy(() => import("./GarageKaart"));

export function GarageVerkoopkaart({ ctx }: { ctx: GarageContext }) {
  const { me, event } = ctx;
  const e = event!;

  // De kaart staat op de wijkwebsite zelf (niet in het beheer).
  const path = "/#/garageverkoop/kaart";
  const link = `${window.location.origin}${path}`;
  const state = e.mapPublic
    ? { tone: "ok", text: "Openbaar: bezoekers zien deze kaart nu." }
    : e.status !== "gepland"
      ? { tone: "muted", text: "Nog niet openbaar: het jaar staat in concept." }
      : e.mapPublishAt
        ? { tone: "warn", text: `Nog niet openbaar: wordt openbaar op ${formatDateTime(e.mapPublishAt)}.` }
        : { tone: "muted", text: "Nog niet openbaar." };

  return (
    <>
      <section className="panel gv-preview-head" aria-label="Status van de publieke kaart">
        <p>
          <span className={`badge badge-${state.tone}`}>{e.mapPublic ? "Openbaar" : "Voorvertoning"}</span> {state.text}{" "}
          {isMainRole(me) && <a href={garageHref("instellingen")}>Publiceren regel je bij Instellingen › Publicatie.</a>}
        </p>
        <div className="gv-copy">
          <input readOnly value={link} aria-label="Link naar de publieke kaart" onFocus={(ev) => ev.currentTarget.select()} />
          <CopyButton text={link} label="Link kopiëren" />
          <a className="btn btn-small" href={path} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={15} aria-hidden="true" />
            Op de website bekijken
          </a>
        </div>
        <p className="muted small">Deze link staat ook als QR-code op de bezoekersflyer. Een ingetrokken adres verdwijnt binnen een minuut.</p>
      </section>
      <Suspense fallback={<p className="muted">Kaart laden…</p>}>
        <GarageKaart key={`preview-${e.id}`} ctx={ctx} preview />
      </Suspense>
    </>
  );
}
