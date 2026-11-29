import { useEffect, useRef, useState } from "react";
import { Menu, X, Heart, ArrowUpRight } from "lucide-react";
import { pageLinks } from "./components";
import { event, asset } from "./content/event";
import Home from "./Home";
import { ContentPage } from "./Pages";
import { useTexts } from "./teksten";
import { useEventInfo, useEventPhase } from "./evenement/useFase";
import { Afsluiting } from "./Afsluiting";
import { Kleurplaten } from "./galerij/Kleurplaten";

function readPage() {
  return window.location.hash.replace(/^#\/?/, "").split("?")[0] || "home";
}
function Brand({ onNavigate, year }: { onNavigate: () => void; year: number }) {
  return (
    <a
      className="brand"
      href="#/home"
      aria-label="Oosthoek — naar de homepage"
      onClick={onNavigate}
    >
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 40 42">
          <path d="M7 31L9 21 20 5 31 21 33 31Z" fill="#ffdf8c" />
          <path d="M20 10V32M12 23H28" stroke="#a30026" strokeWidth="3" />
          <path d="M8 34H32" stroke="#ffdf8c" strokeWidth="3" />
        </svg>
      </span>
      <span>
        <strong>Oosthoek</strong>
        <small>SINTERKLAAS {year}</small>
      </span>
    </a>
  );
}
function Village() {
  const t = useTexts();
  return (
    <div className="village" aria-hidden="true">
      <img
        src={asset("assets/village.webp")}
        alt=""
        width="2172"
        height="724"
        loading="lazy"
      />
      <p>
        <Heart size={23} />
        {t("sint.voet.slogan")}
      </p>
    </div>
  );
}
const menuLinks = pageLinks.filter(([key]) => key !== "privacy");
// Na het evenement: twee onderdelen, de bedankpagina en de kleurplatengalerij. De actiepagina's (cadeauactie,
// kleurwedstrijd, route, praktische info, contact) tonen dan via een rechtstreeks adres de bedankpagina.
const closedLinks = [
  ["bedankt", "Bedankt"],
  ["kleurplaten", "Kleurplatengalerij"],
] as const;
export default function App() {
  const phase = useEventPhase();
  const info = useEventInfo();
  const closed = phase.status === "ready" && phase.show === "bedankt";
  const year = (phase.status === "ready" ? phase.year : null) ?? event.year;
  const [page, setPage] = useState(readPage);
  const [menuOpen, setMenuOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const previousPage = useRef(page);
  useEffect(() => {
    const change = () => {
      // Online is er één sponsorpagina en één privacyverklaring, op de wijkwebsite (zie ook index.html). Lokaal met
      // `npm run dev` staat Sinterklaas op de hoofdmap en blijft de pagina hier.
      if (window.location.pathname === "/sinterklaas/" && readPage() === "sponsors") {
        window.location.replace(`/${window.location.search}${window.location.hash}`);
        return;
      }
      if (window.location.pathname === "/sinterklaas/" && readPage() === "privacy") {
        window.location.replace(`/${window.location.search}#/privacy?sinterklaas`);
        return;
      }
      setPage(readPage());
      setMenuOpen(false);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    const label =
      page === "kleurplaten" ? "Kleurplatengalerij" : closed ? "Bedankt" : (pageLinks.find(([key]) => key === page)?.[1] ?? "Pagina niet gevonden");
    document.title = `${label} · Sinterklaas Oosthoek ${year}`;
  }, [page, closed, year]);
  useEffect(() => {
    if (previousPage.current !== page) {
      main.current?.focus({ preventScroll: true });
      previousPage.current = page;
    }
    // "#/pagina?anker" opent de pagina bij dat onderdeel (bv. het reglement vanuit het inschrijfformulier).
    const anchor = window.location.hash.split("?")[1];
    const target = anchor ? document.getElementById(anchor) : null;
    if (target) {
      target.scrollIntoView();
      // Webfonts die na de eerste opbouw laden, verschuiven de inhoud erboven (gemeten: tot ±36 px);
      // daarna het onderdeel nog één keer uitlijnen.
      document.fonts?.ready.then(() => target.scrollIntoView());
    } else window.scrollTo({ top: 0, behavior: "instant" });
    // Ook opnieuw zodra de evenementfase geladen is: daarvoor staat de inhoud (en dus het anker) nog niet op de pagina.
  }, [page, phase.status]);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        document.getElementById("menu-toggle")?.focus();
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menuOpen]);
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 75rem)");
    const closeOnDesktop = () => {
      if (!mobile.matches) setMenuOpen(false);
    };
    mobile.addEventListener("change", closeOnDesktop);
    return () => mobile.removeEventListener("change", closeOnDesktop);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !document.getElementById("main-nav")?.contains(target) &&
        !document.getElementById("menu-toggle")?.contains(target)
      )
        setMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [menuOpen]);
  const known = pageLinks.some(([key]) => key === page);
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
      {phase.status === "ready" && phase.preview && (
        <p className="preview-banner" role="status">
          <strong>Voorvertoning voor beheerders</strong> · u ziet{" "}
          {phase.preview === "bedankt" ? "de bedankpagina" : "de volledige Sinterklaaswebsite"}
          {phase.previewYear ? ` van ${phase.previewYear}` : ""}. Bezoekers zien nu{" "}
          {phase.publicShow === "bedankt" ? "de bedankpagina" : "de volledige Sinterklaaswebsite"}.
        </p>
      )}
      <div className="back-bar">
        <div className="container">
          <a className="button button-outline" href="https://wijkvereniging-oosthoek.pages.dev/">
            <span aria-hidden="true">←</span> Terug naar Oosthoek
          </a>
        </div>
      </div>
      <header className="site-header">
        <div className={closed ? "header-inner header-closed" : "header-inner"}>
          <Brand onNavigate={() => setMenuOpen(false)} year={year} />
          {/* Na het evenement: alleen Bedankt en Kleurplatengalerij, zonder uitklapmenu. */}
          {closed && (
            <nav className="navigation navigation-closed" aria-label="Hoofdnavigatie">
              {closedLinks.map(([key, label]) => (
                <a key={key} href={`#/${key}`} aria-current={(key === "kleurplaten") === (page === "kleurplaten") ? "page" : undefined}>
                  {label}
                </a>
              ))}
            </nav>
          )}
          {!closed && (
            <>
              <button
                className="menu-toggle"
                id="menu-toggle"
                aria-label={menuOpen ? "Menu sluiten" : "Menu openen"}
                aria-expanded={menuOpen}
                aria-controls="main-nav"
                onClick={() => setMenuOpen(!menuOpen)}
              >
                {menuOpen ? <X /> : <Menu />}
              </button>
              <nav
                id="main-nav"
                className={menuOpen ? "navigation is-open" : "navigation"}
                aria-label="Hoofdnavigatie"
              >
                {/* Privacy staat in het menu van de wijkwebsite; hier alleen in de voet en bij het formulier. */}
                {(phase.status === "loading" ? [] : menuLinks).map(([key, label]) => (
                  <a
                    key={key}
                    href={`#/${key}`}
                    aria-current={page === key ? "page" : undefined}
                    onClick={() => setMenuOpen(false)}
                  >
                    {label}
                  </a>
                ))}
              </nav>
            </>
          )}
        </div>
      </header>
      <main id="inhoud" ref={main} tabIndex={-1} aria-busy={phase.status === "loading"}>
        {phase.status === "loading" ? (
          // Even wachten op de evenementfase (hoogstens 5 s), zodat na het evenement nooit kort de oude website verschijnt.
          <div className="phase-loading" />
        ) : page === "kleurplaten" ? (
          <Kleurplaten year={year} />
        ) : closed ? (
          <Afsluiting year={year} />
        ) : page === "home" ? (
          <Home />
        ) : known ? (
          <div className="container inner-page">
            <ContentPage page={page} />
          </div>
        ) : (
          <div className="container not-found">
            <p className="eyebrow">VERDWAALD IN DE WIJK?</p>
            <h1>Deze pagina bestaat niet.</h1>
            <a className="button button-primary" href="#/home">
              Terug naar de homepage
            </a>
          </div>
        )}
      </main>
      <footer className="site-footer">
        <Village />
        <div className="footer-bottom container">
          <div>
            <strong>{event.organisation.name}</strong>
            <span>{closed ? `Sinterklaas in Oosthoek ${year}` : info.dateLabel}</span>
          </div>
          <div className="footer-links">
            {!closed && (
              <a href="#/contact">
                Contact <ArrowUpRight size={13} />
              </a>
            )}
            <a href="#/privacy">Privacy</a>
            <span>
              Met liefde voor de wijk <Heart size={12} />
            </span>
          </div>
        </div>
      </footer>
    </>
  );
}
