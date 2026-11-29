// De bedankpagina na het evenement. Vervangt de volledige Sinterklaaswebsite zolang de evenementfase
// "bedankt" is (src/evenement/fase.ts). Alle teksten en cijfers zijn aanpasbaar in het beheer ("Teksten van de
// website", onderdeel Bedankpagina); {jaar} en {volgend jaar} vullen zich vanzelf in.
import { ArrowRight, Heart, Palette, Sparkles, Star } from "lucide-react";
import { asset } from "./content/event";
import type { TextKey } from "./content/teksten";
import { fillYear } from "./evenement/fase";
import { Lines, useTexts } from "./teksten";
import { useYearImage } from "./media/siteMedia";
import { useGallery } from "./galerij/Kleurplaten";
import "./galerij/galerij.css";
import "./afsluiting.css";

const OOSTHOEK = "https://wijkvereniging-oosthoek.pages.dev/";

function useYearTexts(year: number) {
  const t = useTexts();
  return (key: TextKey) => fillYear(t(key), year);
}

export function Afsluiting({ year }: { year: number }) {
  const t = useYearTexts(year);
  // Vervangende afbeelding van het jaar uit het beheer (src/media/siteMedia.ts); anders de vaste.
  const image = useYearImage("bedankt");
  const figures = [
    { value: t("sint.bedankt.cijfer1-waarde"), label: t("sint.bedankt.cijfer1-tekst") },
    { value: t("sint.bedankt.cijfer2-waarde"), label: t("sint.bedankt.cijfer2-tekst") },
    { value: t("sint.bedankt.cijfer3-waarde"), label: t("sint.bedankt.cijfer3-tekst") },
    { value: t("sint.bedankt.cijfer4-waarde"), label: t("sint.bedankt.cijfer4-tekst") },
  ];
  return (
    <div className="farewell">
      <section className="farewell-hero" aria-labelledby="farewell-title">
        <div className="farewell-stage">
          <img
            className="farewell-image"
            {...(image
              ? { src: image.src, width: image.width, height: image.height }
              : {
                  src: asset("assets/afscheid.webp"),
                  srcSet: `${asset("assets/afscheid-768.webp")} 768w, ${asset("assets/afscheid.webp")} 1536w`,
                  sizes: "(max-width: 56rem) 100vw, 1536px",
                  width: 1536,
                  height: 1024,
                })}
            alt="Sinterklaas en zijn Pieten zwaaien vanaf de feestelijk versierde huifkar met paarden de kinderen van Oosthoek uit, in het warme avondlicht."
            fetchPriority="high"
          />
          <span className="farewell-veil" aria-hidden="true" />
          <span className="hero-spark spark-one" aria-hidden="true">
            ✦
          </span>
          <div className="container farewell-content">
            <div className="farewell-copy">
              <p className="eyebrow farewell-eyebrow">
                <span aria-hidden="true">✦</span>
                {t("sint.bedankt.boventitel")}
              </p>
              <h1 id="farewell-title">
                <Lines text={t("sint.bedankt.titel")} />
              </h1>
              <p className="farewell-lead">{t("sint.bedankt.alinea1")}</p>
            </div>
          </div>
        </div>
      </section>

      <div className="container">
        <section className="farewell-figures" aria-label="Wat we samen beleefden">
          {figures.map((f, i) => (
            <div className="farewell-figure" key={i}>
              <Star className="farewell-figure-star" size={18} aria-hidden="true" />
              <strong>{f.value}</strong>
              <span>{f.label}</span>
            </div>
          ))}
        </section>

        <article className="farewell-letter" aria-label="Bedankt van Sinterklaas en het bestuur">
          <span className="farewell-letter-ornament" aria-hidden="true">
            ✦ ✦ ✦
          </span>
          <p>{t("sint.bedankt.alinea2")}</p>
          <p>{t("sint.bedankt.alinea3")}</p>
          <p>{t("sint.bedankt.alinea4")}</p>
          <p className="farewell-hug">
            <Heart size={18} aria-hidden="true" /> {t("sint.bedankt.knuffel")}
          </p>
          <p className="farewell-promise-intro">{t("sint.bedankt.afspraak")}</p>
          <h2 className="farewell-promise">{t("sint.bedankt.afspraak-titel")}</h2>
          <p className="farewell-thanks">{t("sint.bedankt.dank")}</p>
          <p className="farewell-signature">{t("sint.bedankt.ondertekening")}</p>
        </article>

        <GalleryInvite year={year} />

        <section className="farewell-closing" aria-labelledby="farewell-closing-title">
          <img src={asset("assets/oosthoek-logo-2026.webp")} alt="Logo van VZW Wijkvereniging Oosthoek" width="160" height="160" loading="lazy" />
          <div>
            <p className="eyebrow">VZW WIJKVERENIGING OOSTHOEK</p>
            <h2 id="farewell-closing-title">{t("sint.bedankt.slot-titel")}</h2>
            <p>{t("sint.bedankt.slot-tekst")}</p>
          </div>
          <a className="button button-primary" href={OOSTHOEK}>
            Terug naar Oosthoek
            <ArrowRight size={18} aria-hidden="true" />
          </a>
        </section>
      </div>
    </div>
  );
}

// Uitnodiging naar de kleurplatengalerij (#/kleurplaten). Zolang er niets gepubliceerd is: een melding dat de
// kunstwerkjes binnenkort te bewonderen zijn, met de blanco kleurplaat als beeld.
function GalleryInvite({ year }: { year: number }) {
  const t = useYearTexts(year);
  const gallery = useGallery(year);
  const items = gallery?.items.slice(0, 3) ?? [];
  const ready = gallery !== null;
  return (
    <section className="farewell-gallery" aria-labelledby="farewell-gallery-title">
      <div className="farewell-gallery-art" aria-hidden="true">
        {items.length ? (
          items.map((item) => (
            <span className="gallery-frame" key={item.id}>
              <span className="gallery-mat">
                <img src={item.thumb} alt="" width={item.thumbWidth} height={item.thumbHeight} loading="lazy" decoding="async" />
              </span>
            </span>
          ))
        ) : (
          <span className="gallery-frame">
            <span className="gallery-mat">
              <img src={asset("assets/kleurplaat.webp")} alt="" loading="lazy" decoding="async" />
            </span>
          </span>
        )}
      </div>
      <div>
        <p className="eyebrow">
          <Sparkles size={15} aria-hidden="true" />
          {t("sint.bedankt.galerij-boventitel")}
        </p>
        <h2 id="farewell-gallery-title">{t("sint.bedankt.galerij-titel")}</h2>
        <p>{t("sint.bedankt.galerij-tekst1")}</p>
        <p>{t("sint.bedankt.galerij-tekst2")}</p>
        {ready && gallery.count > 0 ? (
          <a className="button button-gold" href="#/kleurplaten">
            <Palette size={19} aria-hidden="true" />
            {t("sint.bedankt.galerij-knop")}
            <ArrowRight size={18} aria-hidden="true" />
          </a>
        ) : (
          ready && (
            <p className="farewell-gallery-soon" role="status">
              <Palette size={19} aria-hidden="true" />
              {t("sint.bedankt.galerij-binnenkort")}
            </p>
          )
        )}
      </div>
    </section>
  );
}
