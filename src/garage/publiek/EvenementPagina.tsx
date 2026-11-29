// #/garageverkoop: de evenementenpagina van de Garageverkoop, uit GET /api/garageverkoop. Zonder antwoord van de server
// (503, 404, geen netwerk) of zonder gepland evenement blijft de "Datum volgt"-inhoud staan. Niets verzonnen: geen datum,
// prijs of voorwaarden die het beheer niet heeft ingevuld.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Mail } from "lucide-react";
import { event as site } from "../../content/event";
import { activities, publicFile, readRoute } from "../../content/wijk";
import type { PublicGarage } from "../api";
import FlyerStudio from "../flyer/FlyerStudio";
import { associationColors, dateLong, datasetFromPublic, hoursText, orderLocations } from "../flyer/gegevens";
import { usePublicMap } from "./api";
import { BackLink, Paragraphs, WijkLogos, joinNames, registrationLine } from "./gedeeld";
import { KaartBlok } from "./KaartPagina";

const fallback = activities.find((a) => a.slug === "garageverkoop")!;

function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section className="gv-section" id={id} aria-labelledby={`${id ?? title}-title`}>
      <h2 id={`${id ?? title}-title`}>{title}</h2>
      {children}
    </section>
  );
}

function Kaart({ garage }: { garage: PublicGarage }) {
  const result = usePublicMap(garage.year, garage.mapPublic);
  const [shown, setShown] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const locations = useMemo(() => (result?.state === "ok" ? orderLocations(garage.associations, result.locations) : []), [result, garage.associations]);
  const colors = useMemo(() => associationColors(garage.associations, locations), [garage.associations, locations]);
  if (!garage.mapPublic || result?.state !== "ok")
    return <p className="gv-text">De kaart met alle verkooplocaties verschijnt hier zodra ze gepubliceerd is.</p>;
  return (
    <>
      <p className="gv-text">
        {locations.length} {locations.length === 1 ? "verkooplocatie" : "verkooplocaties"} op de kaart.{" "}
        <a href="#/garageverkoop/kaart">Zoek op straat en bekijk de volledige lijst</a>.
      </p>
      <KaartBlok locations={locations} colors={colors} selected={selected} onSelect={setSelected} shown={shown} onShow={() => setShown(true)} />
    </>
  );
}

function Flyer({ garage }: { garage: PublicGarage }) {
  const result = usePublicMap(garage.year, garage.mapPublic && garage.flyerPublished);
  const dataset = result?.state === "ok" ? datasetFromPublic(garage, result.locations) : null;
  if (!dataset) return <p className="gv-text">De flyer wordt geladen…</p>;
  return <FlyerStudio dataset={dataset} mode="publiek" />;
}

export default function EvenementPagina({ garage }: { garage: PublicGarage | null }) {
  const planned = garage !== null && garage.year !== null && garage.title !== null;
  const names = garage?.associations.map((a) => a.name) ?? [];
  const hours = planned ? hoursText(garage.startTime, garage.endTime) : null;
  const open = planned && garage.registration === "open" && garage.turnstileSiteKey !== null;
  const note = garage ? registrationLine(garage) : "Datum volgt";
  // "#/garageverkoop?flyer" of "?kaart": de pagina laadt eerst, daarna schuift ze naar dat onderdeel.
  useEffect(() => {
    const anchor = readRoute(location.hash).anchor;
    if (planned && anchor) document.getElementById(anchor)?.scrollIntoView();
  }, [planned]);
  return (
    <article className="section activity gv-page">
      <div className="wrap">
        <BackLink href="#activiteiten">Terug naar de hoofdpagina</BackLink>
        <div className="activity-grid">
          <div className="activity-hero">
            <img src={publicFile(fallback.image)} alt={fallback.imageAlt} width="1536" height="1024" fetchPriority="high" />
          </div>
          <div className="activity-copy">
            <p className="eyebrow">{planned ? "Garageverkoop" : "Activiteit in Oosthoek"}</p>
            <h1 className="gv-h1">{planned ? garage.title : fallback.title}</h1>
            <p className="lead">
              {planned && names.length > 1
                ? `Een gezamenlijke garageverkoop van ${joinNames(names)}. Samen snuisteren, een tweede leven voor spullen en een gezellige babbel erbij.`
                : fallback.teaser}
            </p>
            {planned && <WijkLogos garage={garage} />}
            <dl className="activity-facts">
              <div>
                <dt>Datum</dt>
                <dd>{planned ? dateLong(garage.eventDate) : "Datum volgt"}</dd>
              </div>
              <div>
                <dt>Uren</dt>
                <dd>{hours ?? "Uren volgen"}</dd>
              </div>
              {planned && garage.priceText && (
                <div>
                  <dt>Deelname</dt>
                  <dd>{garage.priceText}</dd>
                </div>
              )}
              {planned && garage.mapPublic && (
                <div>
                  <dt>Verkooplocaties</dt>
                  <dd>{garage.confirmedLocations}</dd>
                </div>
              )}
              <div>
                <dt>Inschrijving</dt>
                <dd>{note}</dd>
              </div>
            </dl>
            <div className="activity-actions">
              {open && (
                <a className="btn" href="#/garageverkoop/inschrijven">
                  Inschrijven als verkoper <ArrowRight size={17} aria-hidden="true" />
                </a>
              )}
              {planned && garage.mapPublic && (
                <a className="btn outline" href="#/garageverkoop/kaart">
                  Bekijk de kaart
                </a>
              )}
              {planned && garage.mapPublic && garage.flyerPublished && (
                <a className="btn outline" href="#/garageverkoop?flyer">
                  Flyer downloaden
                </a>
              )}
              <a className="btn outline" href={`mailto:${site.organisation.email}`}>
                Een vraag? Mail ons <Mail size={17} aria-hidden="true" />
              </a>
            </div>
          </div>
        </div>

        {!planned ? (
          <p className="gv-banner gv-banner-wide" role="status">
            {fallback.text} De datum en de uren worden hier bekendgemaakt zodra ze vastliggen.
          </p>
        ) : (
          <div className="gv-sections">
            <Section id="verkopers" title="Voor verkopers">
              {garage.texts.verkopersinfo ? <Paragraphs text={garage.texts.verkopersinfo} /> : <p className="gv-text">De informatie voor verkopers volgt.</p>}
              {open ? (
                <p className="gv-text">
                  <a className="gv-link" href="#/garageverkoop/inschrijven">
                    Schrijf je in als verkoper
                  </a>
                  . Je adres komt alleen op de openbare kaart en flyer als je dat zelf toestaat, en je kan dat altijd{" "}
                  <a href="#/garageverkoop/intrekken">intrekken</a>.
                </p>
              ) : (
                <p className="gv-text">{note}</p>
              )}
            </Section>
            <Section id="bezoekers" title="Voor bezoekers">
              {garage.texts.bezoekersinfo ? <Paragraphs text={garage.texts.bezoekersinfo} /> : <p className="gv-text">De informatie voor bezoekers volgt.</p>}
            </Section>
            {garage.texts.praktisch && (
              <Section id="praktisch" title="Praktisch">
                <Paragraphs text={garage.texts.praktisch} />
              </Section>
            )}
            <Section id="kaart" title="De kaart">
              <Kaart garage={garage} />
            </Section>
            {garage.mapPublic && garage.flyerPublished && (
              <Section id="flyer" title="Flyer en kaart downloaden">
                <p className="gv-text">Download de flyer met de kaart en de adressenlijst, om af te drukken of te delen.</p>
                <Flyer garage={garage} />
              </Section>
            )}
            <Section id="contact" title="Contact">
              {garage.texts.contact && <Paragraphs text={garage.texts.contact} />}
              <p className="gv-text">
                Vragen? Mail ons op <a href={`mailto:${site.organisation.email}`}>{site.organisation.email}</a>.
              </p>
            </Section>
            {garage.texts.sponsors && (
              <Section id="sponsors" title="Met de steun van">
                <Paragraphs text={garage.texts.sponsors} />
              </Section>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
