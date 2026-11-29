import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Baby,
  Download,
  Flower2,
  Heart,
  Mail,
  MapPin,
  Menu,
  X,
} from "lucide-react";
import { event, websiteMaker } from "../content/event";
import sponsors from "../content/sponsors.json";
import { registrationNotice } from "../inschrijving/periode";
import { useRegistrationStatus } from "../inschrijving/useRegistrationStatus";
import { SponsorList } from "../SponsorCards";
import PrivacyPage from "./Privacy";
import { Lines, useTexts } from "../teksten";
import { optionalKey, type TextKey } from "../content/teksten";
import {
  activities,
  activityStatuses,
  breienPage,
  dateText,
  garageSub,
  imageUrl,
  infoPages,
  legacySinterklaasUrl,
  lifeMoments,
  municipalityJubileeUrl,
  privacyHref,
  privacyPage,
  publicFile,
  readRoute,
  sinterklaas,
  sinterklaasStatuses,
  smallImage,
  sponsorIntro,
  statusLabels,
  todayInBrussels,
  wijkhuisLocation,
  type Activity,
  type ActivityStatus,
  type InfoPage,
} from "../content/wijk";
import { addDays, dayText, hoursText, nextOccurrence, occurrences, timeText, weekdaysText, type Occurrence } from "../activiteiten/regels";
import { nowInBrussels, useBreien } from "../activiteiten/useActiviteit";

const org = event.organisation;
const infoPage = (slug: string) => infoPages.find((page) => page.slug === slug)!;
// Leaflet en de kaarttegels laden pas na de klik op "Toon de kaart".
const WijkhuisMap = lazy(() => import("./WijkhuisMap"));
// De Garageverkooppagina's (evenement, inschrijven, kaart, intrekken) laden pas als ze nodig zijn.
const GarageRoutes = lazy(() => import("../garage/publiek/GarageRoutes"));
const garageTitles: Record<string, string> = {
  "": "Garageverkoop",
  inschrijven: "Garageverkoop: inschrijven",
  kaart: "Garageverkoop: verkooplocaties",
  intrekken: "Garageverkoop: publicatie intrekken",
};

// notice = de zin van de server over de inschrijving; "Voorbij" gaat over de datum en blijft dus zijn eigen woord.
function StatusChips({ statuses, notice }: { statuses: ActivityStatus[]; notice?: string | null }) {
  return (
    <>
      {statuses.map((status) => (
        <span className={`status status-${status}`} key={status}>
          <span className="status-dot" aria-hidden="true" />
          {status !== "past" && notice ? notice : statusLabels[status]}
        </span>
      ))}
    </>
  );
}

type SinterklaasState = { statuses: ActivityStatus[]; notice: string | null };

// De echte inschrijfstatus van Sinterklaas, dezelfde als op de inschrijfpagina, ook na de datum van het evenement.
function useSinterklaas(today: string): SinterklaasState {
  const server = useRegistrationStatus();
  return {
    statuses: sinterklaasStatuses(event.date, server?.status ?? null, today),
    notice: server ? registrationNotice(server.status, server.period) : null,
  };
}

function Header({ page }: { page: string | null }) {
  const [open, setOpen] = useState(false);
  const breien = useBreien();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        document.getElementById("menu-toggle")?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !document.getElementById("navigation")?.contains(target) &&
        !document.getElementById("menu-toggle")?.contains(target)
      )
        setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
  const close = () => setOpen(false);
  const pageLink = (slug: string, label: string) => (
    <a href={`#/${slug}`} aria-current={page === slug ? "page" : undefined} onClick={close}>
      {label}
    </a>
  );
  return (
    <header className="site-header">
      <div className="wrap header-inner">
        <a className="brand" href="#welkom" aria-label="Oosthoek, naar de hoofdpagina" onClick={close}>
          <img src={publicFile("assets/oosthoek-logo-2026.webp")} alt="Logo van VZW Wijkvereniging Oosthoek" width="600" height="656" />
          <span>
            <strong>Oosthoek</strong>
            <small>VZW Wijkvereniging · Beerse</small>
          </span>
        </a>
        <button
          type="button"
          className="menu"
          id="menu-toggle"
          aria-label={open ? "Menu sluiten" : "Menu openen"}
          aria-expanded={open}
          aria-controls="navigation"
          onClick={() => setOpen(!open)}
        >
          {open ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
        </button>
        <nav id="navigation" className={open ? "is-open" : undefined} aria-label="Hoofdnavigatie">
          <a href="#activiteiten" onClick={close}>Activiteiten</a>
          <a href={sinterklaas.href} onClick={close}>Sinterklaas</a>
          {pageLink(breienPage.slug, breien.settings.name)}
          {pageLink("sponsors", "Onze sponsors")}
          {pageLink("lief-en-leed", "Lief en leed")}
          {pageLink("wijkhuis", "Wijkhuis")}
          {pageLink(privacyPage.slug, "Privacy")}
          <a className="nav-contact" href="#contact" onClick={close}>Contact</a>
        </nav>
      </div>
    </header>
  );
}

function Hero() {
  const t = useTexts();
  return (
    <section className="hero" id="welkom" aria-labelledby="hero-title">
      <div className="wrap hero-grid">
        <div className="hero-copy">
          <p className="eyebrow">
            <span className="dot" aria-hidden="true" />
            {t("wijk.welkom.boventitel")}
          </p>
          <h1 id="hero-title">
            Hier kennen{" "}
            <br />
            we elkaar.{" "}
            <br />
            <em>Hier is Oosthoek.</em>
          </h1>
          <p className="intro">{t("wijk.welkom.intro")}</p>
          <div className="hero-actions">
            <a className="btn" href="#activiteiten">
              Ontdek wat er leeft <ArrowDown size={18} aria-hidden="true" />
            </a>
            <a className="textlink" href="#/lief-en-leed">Een hart voor de wijk</a>
          </div>
        </div>
        <div className="hero-art">
          <img
            src={publicFile("assets/oosthoek-wijk.webp")}
            alt="Sfeerillustratie van buren die samenkomen in een groene straat met bakstenen huizen, vlaggetjes en een gedekte tafel."
            width="1536"
            height="1024"
            fetchPriority="high"
          />
          <div className="stamp" aria-hidden="true">
            Samen
            <br />
            is gezelliger.
            <small>Oosthoek · Beerse</small>
          </div>
        </div>
      </div>
    </section>
  );
}

function Ticker() {
  return (
    <div className="ticker">
      <div className="wrap">
        <span className="ticker-label">Op de kalender</span>
        <p>
          <strong>{dateText(event.date)}</strong>
          <span aria-hidden="true"> · </span> {sinterklaas.title}
        </p>
        <a href={sinterklaas.href}>
          Naar de Sinterklaaswebsite <ArrowRight size={16} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

// De hele tegel is aanklikbaar: de hoofdlink rekt uit over de tegel (.event-main in wijk.css).
function Tile({
  href,
  image,
  alt,
  title,
  text,
  more,
  className,
  meta,
  extraLink,
  note,
}: {
  href: string;
  image: string;
  alt: string;
  title: string;
  text: string;
  more: string;
  className?: string;
  meta?: ReactNode;
  extraLink?: ReactNode;
  note?: string;
}) {
  const small = smallImage(image);
  return (
    <article className={`event${className ? ` ${className}` : ""}`}>
      <div className="event-art">
        <img
          src={imageUrl(image)}
          srcSet={small ? `${publicFile(small)} 768w, ${publicFile(image)} 1536w` : undefined}
          sizes="(max-width: 560px) 100vw, (max-width: 1100px) 50vw, 33vw"
          alt={alt}
          width="1536"
          height="1024"
          loading="lazy"
          decoding="async"
        />
        {note && <span className="event-art-note">{note}</span>}
      </div>
      <div className="event-copy">
        {meta && <div className="event-meta">{meta}</div>}
        <h3>{title}</h3>
        <p>{text}</p>
        <div className="event-links">
          <a className="event-main" href={href}>
            {more} <ArrowRight size={17} aria-hidden="true" />
          </a>
          {extraLink}
        </div>
      </div>
    </article>
  );
}

// De tekst bij een slug ("wijk.pasen.tegel"), of de vaste tekst als er geen beheerbare bestaat.
function useSlugText() {
  const t = useTexts();
  return (slug: string, part: "tegel" | "tekst", fallback: string) => {
    const key = optionalKey(`wijk.${slug}.${part}`);
    return key ? t(key) : fallback;
  };
}

function ActivityTile({ activity, today }: { activity: Activity; today: string }) {
  const slugText = useSlugText();
  return (
    <Tile
      href={`#/${activity.slug}`}
      image={activity.tile.src}
      alt={activity.tile.alt}
      title={activity.name}
      text={slugText(activity.slug, "tegel", activity.teaser)}
      more={activity.more}
      meta={
        <>
          <span className="pill">{dateText(activity.date)}</span>
          <StatusChips statuses={activityStatuses(activity, today)} />
        </>
      }
    />
  );
}

function SinterklaasTile({ statuses, notice }: SinterklaasState) {
  const t = useTexts();
  return (
    <Tile
      className="event-sinterklaas"
      href={sinterklaas.href}
      image={sinterklaas.image}
      alt={sinterklaas.imageAlt}
      title={sinterklaas.name}
      text={t("wijk.sinterklaas.tegel")}
      more="Naar Sinterklaas"
      meta={
        <>
          <span className="pill">{dateText(event.date)}</span>
          <StatusChips statuses={statuses} notice={notice} />
        </>
      }
      extraLink={
        statuses.includes("open") && (
          <a href={sinterklaas.registrationHref}>
            Inschrijven voor de cadeauactie <ArrowRight size={17} aria-hidden="true" />
          </a>
        )
      }
    />
  );
}

function InfoTile({ page }: { page: InfoPage }) {
  const slugText = useSlugText();
  return (
    <Tile
      className="event-info"
      href={`#/${page.slug}`}
      image={page.tile.src}
      alt={page.tile.alt}
      note={page.tile.note}
      title={page.name}
      text={slugText(page.slug, "tegel", page.teaser)}
      more={page.more}
    />
  );
}

function Tiles({ today, sinterklaasState }: { today: string; sinterklaasState: SinterklaasState }) {
  const t = useTexts();
  return (
    <section className="section" id="activiteiten" aria-labelledby="activiteiten-title">
      <div className="wrap">
        <div className="section-head">
          <div>
            <p className="eyebrow">{t("wijk.activiteiten.boventitel")}</p>
            <h2 id="activiteiten-title">{t("wijk.activiteiten.titel")}</h2>
          </div>
          <p>{t("wijk.activiteiten.intro")}</p>
        </div>
        <div className="events">
          {activities.map((activity) => (
            <ActivityTile activity={activity} today={today} key={activity.slug} />
          ))}
          <SinterklaasTile {...sinterklaasState} />
          <BreienTile today={today} />
          {infoPages.map((page) => (
            <InfoTile page={page} key={page.slug} />
          ))}
        </div>
      </div>
    </section>
  );
}

function Contact() {
  const t = useTexts();
  return (
    <section className="wrap" id="contact" aria-labelledby="contact-title">
      <div className="contact-band">
        <div>
          <h2 id="contact-title">
            <Lines text={t("wijk.contact.titel")} />
          </h2>
          <p>{t("wijk.contact.tekst")}</p>
        </div>
        <div className="contact-links">
          <a href={`mailto:${org.email}`}>
            <Mail size={18} aria-hidden="true" />
            {org.email}
          </a>
          <p>Zetel en correspondentie: {org.address}</p>
        </div>
      </div>
    </section>
  );
}

function Home({ today, sinterklaasState }: { today: string; sinterklaasState: SinterklaasState }) {
  return (
    <>
      <Hero />
      {today <= event.date && <Ticker />}
      <Tiles today={today} sinterklaasState={sinterklaasState} />
      <Contact />
    </>
  );
}

function OtherLink({ href, image, name, detail }: { href: string; image: string; name: string; detail: string }) {
  return (
    <li>
      <a href={href}>
        <img src={imageUrl(smallImage(image) ?? image)} alt="" width="768" height="512" loading="lazy" decoding="async" />
        <span>
          <strong>{name}</strong>
          <small>{detail}</small>
        </span>
        <ArrowRight size={18} aria-hidden="true" />
      </a>
    </li>
  );
}

// De vaste opbouw van elke eigen pagina: de weg terug, het beeld met de kop, de inhoud en de andere tegels.
function SubPage({
  slug,
  image,
  alt,
  note,
  eyebrow,
  title,
  lead,
  side,
  children,
}: {
  slug: string;
  image: string;
  alt: string;
  note?: string;
  eyebrow: string;
  title: string;
  lead: ReactNode;
  side?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article className="section activity">
      <div className="wrap">
        <a className="back-link" href="#activiteiten">
          <ArrowLeft size={17} aria-hidden="true" />
          Terug naar de hoofdpagina
        </a>
        <div className="activity-grid">
          <div className="activity-hero">
            <img src={imageUrl(image)} alt={alt} width="1536" height="1024" fetchPriority="high" />
            {note && <span className="event-art-note">{note}</span>}
          </div>
          <div className="activity-copy">
            <p className="eyebrow">{eyebrow}</p>
            <h1>{title}</h1>
            <p className="lead">{lead}</p>
            {side}
          </div>
        </div>
        {children}
        <section className="other" aria-labelledby="other-title">
          <h2 id="other-title">Ook in Oosthoek</h2>
          <ul>
            {activities
              .filter((other) => other.slug !== slug)
              .map((other) => (
                <OtherLink href={`#/${other.slug}`} image={other.image} name={other.name} detail={dateText(other.date)} key={other.slug} />
              ))}
            <OtherLink href={sinterklaas.href} image={sinterklaas.image} name={sinterklaas.name} detail={dateText(event.date)} />
            {slug !== breienPage.slug && <BreienLink />}
            {infoPages
              .filter((other) => other.slug !== slug)
              .map((other) => (
                <OtherLink href={`#/${other.slug}`} image={other.image} name={other.name} detail="Wijkinformatie" key={other.slug} />
              ))}
          </ul>
        </section>
      </div>
    </article>
  );
}

function ActivityPage({ activity, today }: { activity: Activity; today: string }) {
  const slugText = useSlugText();
  const statuses = activityStatuses(activity, today);
  return (
    <SubPage
      slug={activity.slug}
      image={activity.image}
      alt={activity.imageAlt}
      eyebrow="Activiteit in Oosthoek"
      title={activity.title}
      lead={slugText(activity.slug, "tekst", activity.text)}
      side={
        <>
          <dl className="activity-facts">
            <div>
              <dt>Datum</dt>
              <dd>{dateText(activity.date)}</dd>
            </div>
            {activity.location && (
              <div>
                <dt>Locatie</dt>
                <dd>{activity.location}</dd>
              </div>
            )}
            <div>
              <dt>Stand van zaken</dt>
              <dd className="status-list">
                <StatusChips statuses={statuses} />
              </dd>
            </div>
          </dl>
          <div className="activity-actions">
            {statuses.includes("open") && activity.registrationHref && (
              <a className="btn" href={activity.registrationHref}>
                Inschrijven <ArrowRight size={17} aria-hidden="true" />
              </a>
            )}
            <a className="btn outline" href={`mailto:${org.email}`}>
              Een vraag? Mail ons <Mail size={17} aria-hidden="true" />
            </a>
          </div>
        </>
      }
    />
  );
}

function SponsorsPage() {
  const page = infoPage("sponsors");
  return (
    <SubPage
      slug={page.slug}
      image={page.image}
      alt={page.imageAlt}
      eyebrow="Met dank aan onze sponsors"
      title={page.name}
      lead={`${sponsorIntro(sponsors.length)} Koop lokaal en steun onze middenstand.`}
      side={
        <p className="sponsors-correction">
          Een onjuistheid opgemerkt? <a href={`mailto:${org.email}`}>Laat het ons gerust weten.</a>
        </p>
      }
    >
      <section className="sponsors-page" aria-label="Alle sponsors">
        <SponsorList assetUrl={publicFile} />
      </section>
    </SubPage>
  );
}

function LifeIcon({ icon }: { icon: (typeof lifeMoments)[number]["icon"] }) {
  const Icon = icon === "birth" ? Baby : icon === "loss" ? Flower2 : Heart;
  return <Icon size={34} strokeWidth={1.5} aria-hidden="true" />;
}

// Beheerbare tekst per attentie (src/content/teksten.ts).
const momentText = {
  birth: "wijk.lief-en-leed.geboorte",
  loss: "wijk.lief-en-leed.overlijden",
  jubilee: "wijk.lief-en-leed.jubilarissen",
} as const satisfies Record<(typeof lifeMoments)[number]["icon"], TextKey>;

function LifePage() {
  const t = useTexts();
  const page = infoPage("lief-en-leed");
  return (
    <SubPage
      slug={page.slug}
      image={page.image}
      alt={page.imageAlt}
      eyebrow="Oosthoek leeft mee"
      title={page.name}
      lead={t("wijk.lief-en-leed.intro")}
    >
      <section className="moments-band" aria-label="Onze attenties">
        <div className="moments">
          {lifeMoments.map((moment) => (
            <div className="moment" key={moment.title}>
              <div className="symbol">
                <LifeIcon icon={moment.icon} />
              </div>
              <h2>{moment.title}</h2>
              <p>{t(momentText[moment.icon])}</p>
              {moment.icon === "jubilee" && (
                <>
                  <a className="btn jubilee-link" href={municipalityJubileeUrl} target="_blank" rel="noopener noreferrer">
                    Huwelijksjubileum melden bij de gemeente <ArrowUpRight size={17} aria-hidden="true" />
                    <span className="visually-hidden"> (opent in een nieuw venster)</span>
                  </a>
                  <p className="jubilee-note">
                    Vul het gemeentelijke formulier volledig en correct in. Wil je dat Wijkvereniging Oosthoek jouw jubileum kan
                    opvolgen? Vink dan aan:{" "}
                    <strong>‘Wij geven toestemming om onze persoonlijke gegevens te bezorgen aan het bestuur van de wijk/buurt’</strong>
                    . Zo mag de gemeente jullie gegevens aan het wijkbestuur bezorgen en kunnen wij ermee aan de slag.
                  </p>
                </>
              )}
            </div>
          ))}
        </div>
        <p className="mailbox">
          Deponeer het originele geboortekaartje of de originele doodsbrief in de brievenbus op <strong>{org.address}</strong>.
        </p>
        <p className="mailbox-privacy">
          Wat we met de gegevens op die stukken doen, lees je in onze <a href={privacyHref("lief-en-leed")}>privacyverklaring</a>.
        </p>
      </section>
    </SubPage>
  );
}

// ---------- Breien & Spellen: vaste activiteit (instellingen uit het beheer, src/activiteiten) ----------

// "dinsdag 1 december, 13.00 tot 16.00 uur"
const occurrenceText = (o: Occurrence, withYear = false) => `${dayText(o.date, withYear)}, ${hoursText(o.start, o.end)}`;

function useBreienNext(today: string) {
  const breien = useBreien();
  return { breien, next: nextOccurrence(breien.settings, breien.exceptions, today, nowInBrussels()) };
}

function BreienTile({ today }: { today: string }) {
  const { breien, next } = useBreienNext(today);
  const s = breien.settings;
  return (
    <Tile
      href={`#/${breienPage.slug}`}
      image={breien.images.tile?.url ?? breienPage.tile.src}
      alt={breienPage.tile.alt}
      title={s.name}
      text={s.teaser}
      more={`Meer over ${s.name}`}
      meta={
        <>
          <span className="pill">
            {weekdaysText(s.weekdays)} · {timeText(s.start)}–{timeText(s.end)} uur
          </span>
          {next && (
            <span className="status status-open">
              <span className="status-dot" aria-hidden="true" />
              Volgende keer: {dayText(next.date, false)}
            </span>
          )}
        </>
      }
    />
  );
}

function BreienLink() {
  const breien = useBreien();
  const s = breien.settings;
  return <OtherLink href={`#/${breienPage.slug}`} image={breien.images.tile?.url ?? breienPage.tile.src} name={s.name} detail={weekdaysText(s.weekdays)} />;
}

const occurrenceLabel = (o: Occurrence) =>
  o.status === "geannuleerd"
    ? "Gaat niet door"
    : o.status === "verplaatst-weg"
      ? `Verplaatst naar ${dayText(o.movedTo!, false)}`
      : o.status === "verplaatst"
        ? `Verplaatst van ${dayText(o.movedFrom!, false)}`
        : null;

function BreienPage({ today }: { today: string }) {
  const { breien, next } = useBreienNext(today);
  const s = breien.settings;
  const now = nowInBrussels();
  const upcoming = occurrences(s, breien.exceptions, today, addDays(today, 42))
    .filter((o) => o.date > today || o.end > now)
    .slice(0, 8);
  const when = (
    <>
      <p>{s.text}</p>
      <h2>Wanneer?</h2>
      <ul>
        <li>
          {weekdaysText(s.weekdays)} van {hoursText(s.start, s.end)}.
        </li>
        {s.whenNote && <li>{s.whenNote}</li>}
        <li>{s.holidayNote}</li>
      </ul>
    </>
  );
  const where = (
    <>
      <h2>Waar?</h2>
      <p>{s.location}.</p>
      <p>{s.closing}</p>
      <p className="breien-welcome">{s.welcome}</p>
      <p>
        Meer informatie: <a href={`mailto:${s.email}`}>{s.email}</a>
      </p>
    </>
  );
  return (
    <SubPage
      slug={breienPage.slug}
      image={breien.images.page?.url ?? breienPage.image}
      alt={breienPage.imageAlt}
      eyebrow="Vaste activiteit in het wijkhuis"
      title={s.title}
      lead={s.intro}
      side={
        <>
          <dl className="activity-facts">
            <div>
              <dt>Eerstvolgende namiddag</dt>
              <dd>{next ? occurrenceText(next, true) : "Datum volgt"}</dd>
            </div>
            {next?.holiday && (
              <div>
                <dt>Feestdag</dt>
                <dd>{next.holiday}: in overleg met de leden</dd>
              </div>
            )}
            <div>
              <dt>Wanneer</dt>
              <dd>
                {weekdaysText(s.weekdays)}, {hoursText(s.start, s.end)}
              </dd>
            </div>
            <div>
              <dt>Inschrijven</dt>
              <dd>Niet nodig</dd>
            </div>
          </dl>
          <div className="activity-actions">
            <a className="btn" href={`mailto:${s.email}`}>
              Meer informatie <Mail size={17} aria-hidden="true" />
            </a>
            {s.showFlyer && breien.flyer && (
              <a className="btn outline" href={breien.flyer.url} download>
                Flyer downloaden <Download size={17} aria-hidden="true" />
              </a>
            )}
          </div>
        </>
      }
    >
      {/* Zonder datumoverzicht staan "Wanneer?" en "Waar?" naast elkaar: geen lege kolom. */}
      <section className={`breien-band${s.showSchedule ? "" : " is-split"}`} aria-label={s.name}>
        {s.showSchedule ? (
          <div className="breien-text">
            {when}
            {where}
          </div>
        ) : (
          <>
            <div className="breien-text">{when}</div>
            <div className="breien-text">{where}</div>
          </>
        )}
        {s.showSchedule && (
        <div className="breien-dates">
          <h2>De komende namiddagen</h2>
          {upcoming.length ? (
            <ul>
              {upcoming.map((o) => {
                const label = occurrenceLabel(o);
                const off = o.status === "geannuleerd" || o.status === "verplaatst-weg";
                return (
                  <li key={`${o.key}-${o.status}`} className={off ? "is-off" : undefined}>
                    <strong>{dayText(o.date, false)}</strong>
                    <span>{hoursText(o.start, o.end)}</span>
                    {label && (
                      <span className={`status ${off ? "status-closed" : "status-upcoming"}`}>
                        <span className="status-dot" aria-hidden="true" />
                        {label}
                      </span>
                    )}
                    {o.holiday && !off && (
                      <span className="status status-upcoming">
                        <span className="status-dot" aria-hidden="true" />
                        {o.holiday}: in overleg met de leden
                      </span>
                    )}
                    {o.note && <small>{o.note}</small>}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>Er staan geen namiddagen gepland in de komende weken.</p>
          )}
        </div>
        )}
      </section>
    </SubPage>
  );
}

// Geen externe kaarttegels vóór de klik van de bezoeker; onze website vraagt nooit om de locatie van de bezoeker.
function WijkhuisMapBlock() {
  const [shown, setShown] = useState(false);
  return (
    <section className="wijkhuis-map-block" aria-labelledby="wijkhuis-map-title">
      <h2 id="wijkhuis-map-title">Het wijkhuis op de kaart</h2>
      {shown ? (
        <Suspense fallback={<p className="wijkhuis-map-loading">De kaart wordt geladen…</p>}>
          <WijkhuisMap />
        </Suspense>
      ) : (
        <div className="wijkhuis-map-start">
          <p>
            De kaart komt van OpenStreetMap en laadt pas na je klik. OpenStreetMap ontvangt dan technische gegevens zoals je
            IP-adres. Meer lees je in onze <a href={privacyHref("website")}>privacyverklaring</a>.
          </p>
          <button type="button" className="btn outline" onClick={() => setShown(true)}>
            Toon de kaart <MapPin size={17} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}

function WijkhuisPage({ today }: { today: string }) {
  const t = useTexts();
  const page = infoPage("wijkhuis");
  return (
    <SubPage
      slug={page.slug}
      image={page.image}
      alt={page.imageAlt}
      note={page.tile.note}
      eyebrow="Wijkinformatie"
      title={page.name}
      lead={t("wijk.wijkhuis.intro")}
      side={
        <>
          <dl className="activity-facts">
            <div>
              <dt>Naam</dt>
              <dd>{wijkhuisLocation.name}</dd>
            </div>
            <div>
              <dt>Locatie</dt>
              <dd>{wijkhuisLocation.address}</dd>
            </div>
            {today <= event.date && (
              <div>
                <dt>Sinterklaas, {dateText(event.date)}</dt>
                <dd>{event.departure}</dd>
              </div>
            )}
          </dl>
          <div className="activity-actions">
            <a className="btn" href={wijkhuisLocation.routeUrl} target="_blank" rel="noopener noreferrer">
              Route naar het wijkhuis <ArrowUpRight size={17} aria-hidden="true" />
              <span className="visually-hidden"> (opent in een nieuw venster)</span>
            </a>
          </div>
        </>
      }
    >
      <WijkhuisMapBlock />
    </SubPage>
  );
}

export default function WijkApp() {
  const t = useTexts();
  const [route, setRoute] = useState(() => readRoute(location.hash));
  const main = useRef<HTMLElement>(null);
  const previousPage = useRef(route.page);
  const today = todayInBrussels();
  const sinterklaasState = useSinterklaas(today);
  const garage = garageSub(route.page);
  const activity = garage === null ? activities.find((a) => a.slug === route.page) : undefined;
  const info = infoPages.find((p) => p.slug === route.page);
  const breienName = useBreien().settings.name;

  useEffect(() => {
    const change = () => {
      const legacy = legacySinterklaasUrl(location.search, location.hash);
      if (legacy) location.replace(legacy);
      else setRoute(readRoute(location.hash));
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);

  useEffect(() => {
    const pageTitle = garage !== null ? (garageTitles[garage] ?? garageTitles[""]) : (activity?.title ?? info?.name ?? (route.page === privacyPage.slug ? "Privacyverklaring" : route.page === breienPage.slug ? breienName : null));
    document.title = pageTitle ? `${pageTitle} · Wijkvereniging Oosthoek` : "Wijkvereniging Oosthoek · Beerse";
    if (previousPage.current !== route.page) {
      main.current?.focus({ preventScroll: true });
      previousPage.current = route.page;
    }
    const target = route.anchor ? document.getElementById(route.anchor) : null;
    if (target) {
      target.scrollIntoView();
      // Webfonts die na de eerste opbouw laden, verschuiven de inhoud erboven; daarna nog één keer uitlijnen.
      document.fonts?.ready.then(() => target.scrollIntoView());
    } else window.scrollTo({ top: 0, behavior: "instant" });
  }, [activity, info, garage, route, breienName]);

  return (
    <>
      <a
        className="skip-link"
        href="#inhoud"
        onClick={(e) => {
          e.preventDefault();
          main.current?.focus();
          main.current?.scrollIntoView();
        }}
      >
        Ga naar de inhoud
      </a>
      <div className="topline" aria-hidden="true" />
      <Header page={route.page} />
      <main id="inhoud" ref={main} tabIndex={-1}>
        {garage !== null ? (
          <Suspense fallback={<p className="wrap garage-loading">De pagina wordt geladen…</p>}>
            <GarageRoutes sub={garage} />
          </Suspense>
        ) : activity ? (
          <ActivityPage activity={activity} today={today} />
        ) : route.page === breienPage.slug ? (
          <BreienPage today={today} />
        ) : route.page === "sponsors" ? (
          <SponsorsPage />
        ) : route.page === "lief-en-leed" ? (
          <LifePage />
        ) : route.page === "wijkhuis" ? (
          <WijkhuisPage today={today} />
        ) : route.page === privacyPage.slug ? (
          <PrivacyPage />
        ) : (
          <Home today={today} sinterklaasState={sinterklaasState} />
        )}
      </main>
      <footer className="site-footer">
        <div className="wrap">
          <div className="footer-top">
            <div>
              <p className="footer-name">{org.name}</p>
              <p className="footer-motto">{t("wijk.voet.motto")}</p>
            </div>
            <p className="footer-tagline">{t("wijk.voet.slogan")}</p>
          </div>
          {/* Verplichte vermeldingen van de vzw (art. 2:20 WVV): naam en rechtsvorm hierboven, zetel, nummer en rechtspersonenregister hier. */}
          <div className="footer-row footer-legal">
            <ul className="footer-details">
              <li>Zetel: {org.address}</li>
              <li>Ondernemingsnummer: {org.enterprise}</li>
              <li>{org.register}</li>
            </ul>
            <a className="footer-privacy" href={privacyHref()}>
              Privacy
            </a>
          </div>
          <div className="footer-row footer-bottom">
            <p>
              © {today.slice(0, 4)} {org.name}
            </p>
            <p>
              Website ontwikkeld door <strong>{websiteMaker}</strong>
            </p>
          </div>
        </div>
      </footer>
    </>
  );
}
