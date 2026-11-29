// Gedeelde stukjes van de Garageverkooppagina's op de wijkwebsite.
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { registrationNotice } from "../../inschrijving/periode";
import { publicFile } from "../../content/wijk";
import type { PublicGarage } from "../api";
import { associationColors } from "../flyer/gegevens";
import "./garage.css";

// Beheerde tekst (teksten van het evenement): lege regel = nieuwe alinea. React zet alles als gewone tekst, nooit als HTML.
export function Paragraphs({ text }: { text: string | undefined }) {
  const blocks = (text ?? "").split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return (
    <>
      {blocks.map((block, i) => (
        <p className="gv-text" key={i}>
          {block}
        </p>
      ))}
    </>
  );
}

export function BackLink({ href = "#/garageverkoop", children = "Terug naar de garageverkoop" }: { href?: string; children?: ReactNode }) {
  return (
    <a className="back-link" href={href}>
      <ArrowLeft size={17} aria-hidden="true" />
      {children}
    </a>
  );
}

// Wat de bezoeker moet weten over de inschrijving, in gewone woorden.
export function registrationLine(garage: PublicGarage, now = new Date().toISOString()): string {
  if (garage.year === null) return "Datum volgt";
  if (garage.registration === "open") return registrationNotice("open", garage.period);
  if (garage.registration === "upcoming") {
    // Het begin is voorbij, maar de inschrijving is nog niet geopend (opent niet vanzelf).
    if (garage.period && now >= garage.period.opensAt) return "De inschrijvingen openen binnenkort.";
    return registrationNotice("upcoming", garage.period);
  }
  return garage.period ? "De inschrijvingen zijn gesloten." : "Inschrijven kan zodra de datum, de periode en de voorwaarden vastliggen.";
}

export const OOSTHOEK_LOGO = publicFile("assets/oosthoek-logo-2026.webp");

// Logo's van de deelnemende wijken: Oosthoek heeft er een in de website, Hemelrijk alleen als er een is opgeladen
// (anders de naam). Nooit een verzonnen logo.
export function WijkLogos({ garage }: { garage: PublicGarage }) {
  const colors = associationColors(garage.associations);
  return (
    <ul className="gv-logos" aria-label="Deelnemende wijken">
      {garage.associations.map((a) => {
        const src = a.logo ?? (a.id === "oosthoek" ? OOSTHOEK_LOGO : null);
        return (
          <li key={a.id} style={{ borderColor: colors.get(a.name) }}>
            {src ? <img src={src} alt={`Logo ${a.name}`} height="64" /> : <span style={{ color: colors.get(a.name) }}>{a.name}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export const joinNames = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} en ${names[names.length - 1]}` : (names[0] ?? ""));
