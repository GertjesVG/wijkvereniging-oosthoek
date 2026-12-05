// Beheer-API van de Garageverkoop en het gebruikersbeheer (server/garage.ts, server/toegang.ts). Zelfde foutafhandeling
// als src/beheer/client.ts (AdminError, melding bij een verlopen sessie). Typen: src/garage/api.ts.
import type { ApiError } from "../inschrijving/api";
import { AdminError, request, signalUnauthorized } from "../beheer/client";
import type {
  ActivationResult,
  AdminMe,
  AdminRights,
  AdminRole,
  AdminStreetRule,
  AdminUser,
  AdminUsersOverview,
  Association,
  AssociationTest,
  AuditEntry,
  GarageAdminMap,
  GarageDashboard,
  GarageErasure,
  GarageEvent,
  GarageParticipantList,
  GarageRegistration,
  GarageStatus,
  GeocodeResult,
  InviteResult,
  PublicMapLocation,
} from "./api";

const GARAGE = "/api/beheer/garage";
const enc = encodeURIComponent;

export type EventPatch = Partial<{
  title: string;
  eventDate: string | null;
  startTime: string | null;
  endTime: string | null;
  // Belgische tijd, zoals een datetime-local-veld ("2027-05-01T00:00"); null = geen periode.
  period: { opensAt: string; closesAt: string } | null;
  mapPublishAt: string | null;
  // Moment (Belgische tijd) waarop de flyer vanzelf openbaar wordt; null = alleen handmatig.
  flyerPublishAt: string | null;
  // De hoofdbeheerder bevestigt de datum; zonder bevestiging kan het jaar niet op "gepland".
  dateConfirmed: boolean;
  status: "concept" | "gepland" | "afgesloten";
  autoOpen: boolean;
  autoClose: boolean;
  confirmMail: boolean;
  priceText: string | null;
  conditionsText: string | null;
  conditionsVersion: string;
  addressNoticeText: string | null;
  addressNoticeVersion: string;
  texts: Record<string, string | null>;
  numbering: { pattern: string; digits: number };
  associations: Record<string, boolean>;
}>;

export type AssociationInput = Partial<{
  id: string;
  name: string;
  legalName: string | null;
  enterpriseNumber: string | null;
  prefix: string;
  color: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  website: string | null;
  address: string | null;
  active: boolean;
  sort: number;
}>;

export type StreetInput = Partial<{
  associationId: string;
  street: string;
  postcode: string;
  parity: "alle" | "even" | "oneven";
  from: number | null;
  to: number | null;
  note: string | null;
}>;

export type RegistrationInput = {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  street: string;
  houseNumber: string;
  box?: string | null;
  sale?: { street: string; houseNumber: string; box?: string | null } | null;
  categories?: string[];
  note?: string | null;
  publish?: boolean;
  associationId?: string | null;
  internalNote?: string | null;
  addressNoticeAck?: boolean;
};

export type RegistrationPatch = Partial<Omit<RegistrationInput, "addressNoticeAck">> & {
  status?: GarageStatus;
  addressNoticeAck?: true;
};

export type UserInput = { name: string; email: string; role: AdminRole; associationId: string | null; rights: AdminRights };

export const garage = {
  // ----- Aanmelden en activeren (server/toegang.ts) -----
  me: () => request<AdminMe>("GET", "/api/beheer/ik"),
  // email null = het verenigingswachtwoord.
  login: (email: string | null, password: string) =>
    request<void>("POST", "/api/beheer/login", email ? { email, password } : { password }, { login: true }),
  activate: (code: string) => request<ActivationResult>("POST", "/api/beheer/activeren", { code }, { login: true }),

  // ----- Evenementen -----
  events: () => request<GarageEvent[]>("GET", `${GARAGE}/evenementen`),
  // eventDate = voorlopige datum (JJJJ-MM-DD) of leeg; bevestigen blijft een aparte stap bij Instellingen.
  createYear: (year: number, eventDate?: string | null) => request<GarageEvent>("POST", `${GARAGE}/evenementen`, { jaar: year, eventDate: eventDate || null }),
  saveEvent: (year: number, patch: EventPatch) => request<GarageEvent>("PATCH", `${GARAGE}/evenementen/${year}`, patch),
  publish: (year: number, what: "kaart" | "flyer", published: boolean) =>
    request<GarageEvent>("POST", `${GARAGE}/evenementen/${year}/${what}-publiceren`, { published }),
  dashboard: (year: number) => request<GarageDashboard>("GET", `${GARAGE}/evenementen/${year}/dashboard`),
  log: () => request<AuditEntry[]>("GET", `${GARAGE}/logboek`),

  // ----- Inschrijvingen en locaties -----
  registrations: (year: number) => request<GarageRegistration[]>("GET", `${GARAGE}/evenementen/${year}/inschrijvingen`),
  registration: (id: number) => request<GarageRegistration>("GET", `${GARAGE}/inschrijvingen/${id}`),
  addRegistration: (year: number, input: RegistrationInput) =>
    request<GarageRegistration>("POST", `${GARAGE}/evenementen/${year}/inschrijvingen`, input),
  saveRegistration: (id: number, patch: RegistrationPatch) => request<GarageRegistration>("PATCH", `${GARAGE}/inschrijvingen/${id}`, patch),
  cancelRegistration: (id: number) => request<GarageRegistration>("POST", `${GARAGE}/inschrijvingen/${id}/annuleren`),
  withdrawRegistration: (id: number) => request<GarageRegistration>("POST", `${GARAGE}/inschrijvingen/${id}/intrekken`),
  // Persoonsgegevens wissen (alleen hoofdbeheerder; het woord WISSEN is de bevestiging): één inschrijving, of alle van een afgesloten jaar.
  eraseRegistration: (id: number) => request<GarageErasure>("POST", `${GARAGE}/inschrijvingen/${id}/wissen`, { confirm: "WISSEN" }),
  eraseYear: (year: number) => request<GarageErasure>("POST", `${GARAGE}/evenementen/${year}/wissen`, { confirm: "WISSEN" }),
  map: (year: number) => request<GarageAdminMap>("GET", `${GARAGE}/evenementen/${year}/kaart`),
  // Wat de publieke kaart toont of zou tonen (ook vóór publicatie): alleen openbare velden, voor de voorvertoning.
  publicMap: (year: number) =>
    request<{ locations: PublicMapLocation[]; published: boolean }>("GET", `${GARAGE}/evenementen/${year}/publieke-dataset`),
  // ids en registrationIds leeg = alle adressen die nog niet opgezocht zijn (hooguit 8 per aanvraag).
  geocode: (year: number, ids: number[] = [], registrationIds: number[] = []) =>
    request<GeocodeResult>("POST", `${GARAGE}/evenementen/${year}/opzoeken`, { ids, registrationIds }),
  // Positie van het verkoopadres van één inschrijving (ook voor nog niet goedgekeurde); reset = terug naar "niet gecontroleerd".
  setRegistrationPosition: (id: number, lat: number, lon: number) =>
    request<void>("POST", `${GARAGE}/inschrijvingen/${id}/positie`, { lat, lon }),
  resetRegistrationPosition: (id: number) => request<void>("POST", `${GARAGE}/inschrijvingen/${id}/positie`, { reset: true }),
  // Interne deelnemerslijst (zelfde rechten als de export); wijk leeg = alle wijken die je mag zien.
  participantList: (year: number, association?: string) =>
    request<GarageParticipantList>("GET", `${GARAGE}/evenementen/${year}/deelnemerslijst${association ? `?wijk=${enc(association)}` : ""}`),
  setPosition: (locationId: number, lat: number, lon: number) =>
    request<void>("POST", `${GARAGE}/locaties/${locationId}/positie`, { lat, lon }),
  resetPosition: (locationId: number) => request<void>("POST", `${GARAGE}/locaties/${locationId}/positie`, { reset: true }),

  // ----- Wijken en straten -----
  associations: () => request<Association[]>("GET", `${GARAGE}/wijken`),
  saveAssociation: (id: string | null, input: AssociationInput) =>
    id ? request<Association>("PATCH", `${GARAGE}/wijken/${enc(id)}`, input) : request<Association>("POST", `${GARAGE}/wijken`, input),
  uploadLogo: (id: string, file: Blob) => uploadLogo(id, file),
  streets: (association?: string) =>
    request<AdminStreetRule[]>("GET", `${GARAGE}/straten${association ? `?wijk=${enc(association)}` : ""}`),
  saveStreet: (id: number | null, input: StreetInput) =>
    id ? request<AdminStreetRule>("PATCH", `${GARAGE}/straten/${id}`, input) : request<AdminStreetRule>("POST", `${GARAGE}/straten`, input),
  deleteStreet: (id: number) => request<void>("DELETE", `${GARAGE}/straten/${id}`),
  testStreet: (street: string, houseNumber: string, year?: number | null) =>
    request<AssociationTest>(
      "GET",
      `${GARAGE}/straten/test?straat=${enc(street)}&huisnummer=${enc(houseNumber)}${year ? `&jaar=${year}` : ""}`,
    ),

  // ----- Gebruikersbeheer (alleen hoofdbeheerder) -----
  users: () => request<AdminUsersOverview>("GET", "/api/beheer/gebruikers"),
  createUser: (input: UserInput) => request<InviteResult>("POST", "/api/beheer/gebruikers", input),
  saveUser: (id: number, patch: Partial<UserInput> & { active?: boolean }) =>
    request<AdminUser>("PATCH", `/api/beheer/gebruikers/${id}`, patch),
  invite: (id: number) => request<InviteResult>("POST", `/api/beheer/gebruikers/${id}/uitnodigen`),
  revoke: (id: number) => request<AdminUser>("POST", `/api/beheer/gebruikers/${id}/intrekken`),
  setLegacyLogin: (on: boolean) => request<{ legacyLogin: boolean }>("PATCH", "/api/beheer/gebruikers/instellingen", { legacyLogin: on }),
  userLog: () => request<AuditEntry[]>("GET", "/api/beheer/gebruikers/logboek"),
};

// Logo: ruwe bytes (png, jpeg of webp, hoogstens 1 MB) met de kop X-Oosthoek-Upload, zoals de kleurplaatuploads.
async function uploadLogo(id: string, file: Blob): Promise<Association> {
  let response: Response;
  try {
    response = await fetch(`${GARAGE}/wijken/${enc(id)}/logo`, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": file.type || "application/octet-stream", "X-Oosthoek-Upload": "1" },
      body: file,
    });
  } catch {
    throw new AdminError(0, "ONBEKEND", "Geen verbinding met de server. Probeer het opnieuw.");
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (response.ok && data) return data as Association;
  if (response.status === 401) signalUnauthorized();
  const apiError = data && typeof data === "object" && "error" in data ? (data as ApiError) : null;
  throw new AdminError(response.status, apiError?.error ?? "ONBEKEND", apiError?.message ?? `De server gaf een fout (${response.status}).`, apiError?.fields);
}

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Downloadt de administratieve Excel-export (alleen wijken waarvoor de gebruiker persoonsgegevens mag zien). Via fetch, zodat
// een verlopen sessie of een weigering als melding verschijnt en nooit een foutbericht onder een .xlsx-naam wordt opgeslagen.
export async function downloadGarageExport(year: number, association?: string) {
  let response: Response;
  try {
    response = await fetch(`${GARAGE}/evenementen/${year}/export${association ? `?wijk=${enc(association)}` : ""}`, { credentials: "same-origin" });
  } catch {
    throw new AdminError(0, "ONBEKEND", "Geen verbinding met de server. Probeer het opnieuw.");
  }
  if (response.status === 401) signalUnauthorized();
  if (!response.ok || !(response.headers.get("Content-Type") ?? "").startsWith(XLSX_TYPE)) {
    throw new AdminError(
      response.status,
      response.status === 401 ? "NIET_INGELOGD" : response.status === 403 ? "VERBODEN" : "ONBEKEND",
      response.status === 403 ? "Je mag deze export niet downloaden." : "De export kon niet gemaakt worden. Probeer het opnieuw.",
    );
  }
  const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? `garageverkoop-${year}.xlsx`;
  const url = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: XLSX_TYPE }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
