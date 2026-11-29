// De Garageverkooppagina's op de wijkwebsite, achter één lazy import in src/wijk/WijkApp.tsx:
//   #/garageverkoop              evenementenpagina
//   #/garageverkoop/inschrijven  inschrijfformulier (ook QR-doel; ?bron=qr)
//   #/garageverkoop/kaart        openbare verkoopkaart
//   #/garageverkoop/intrekken    publicatie intrekken
import { event as site } from "../../content/event";
import { useGarage } from "./api";
import EvenementPagina from "./EvenementPagina";
import Inschrijven from "./Inschrijven";
import Intrekken from "./Intrekken";
import KaartPagina from "./KaartPagina";
import { BackLink } from "./gedeeld";

export default function GarageRoutes({ sub }: { sub: string }) {
  const { ready, garage } = useGarage();
  if (!ready) return <p className="gv-loading wrap">De pagina wordt geladen…</p>;
  const planned = garage !== null && garage.year !== null;
  if (sub === "inschrijven" || sub === "kaart" || sub === "intrekken") {
    // Zonder gepland evenement valt er niets te doen: terug naar de "Datum volgt"-pagina.
    if (!planned)
      return (
        <article className="section activity gv-page">
          <div className="wrap gv-narrow">
            <BackLink />
            <h1 className="gv-h1">Datum volgt</h1>
            <p className="gv-banner" role="status">
              De volgende garageverkoop ligt nog niet vast. Zodra de datum en de inschrijving bekend zijn, vind je alles hier. Een vraag? Mail ons op {site.organisation.email}.
            </p>
          </div>
        </article>
      );
    if (sub === "inschrijven") return <Inschrijven garage={garage} />;
    if (sub === "kaart") return <KaartPagina garage={garage} />;
    return <Intrekken garage={garage} />;
  }
  return <EvenementPagina garage={garage} />;
}
