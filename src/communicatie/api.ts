// Antwoorden van de beheer-API /api/beheer/communicatie/* (server/communicatie.ts), gedeeld met het beheer.
import type { GarageStatus } from "../garage/api.ts";
import type { GarageTemplate, PersonalValues } from "./garage.ts";
import type { Kind, NewsletterContent, NewsletterStatus, RecipientOverview, RecipientStatus } from "./inhoud.ts";
import type { MailBrand } from "./opmaak.ts";
import type { ConnectionState } from "./verbinding.ts";

export type CommEvent = {
  id: string;
  title: string;
  key: string;
  year: number;
  // Afsluiting van het evenementjaar (Belgische tijd, "2026-11-28T20:00"); null = geen evenementjaar of nog niet ingesteld.
  closing: string | null;
  newsletters: number;
};

export type NewsletterSummary = {
  id: number;
  eventId: string;
  year: number;
  kind: Kind;
  name: string;
  status: NewsletterStatus;
  version: number;
  approvedVersion: number | null;
  approvalValid: boolean;
  scheduledAt: string | null;
  autoAfterEvent: boolean;
  updatedAt: string;
  // Alleen bij een Garageverkoopmail (server/communicatie.ts, /api/beheer/garage/communicatie).
  garage?: GarageScope;
};

// Voor wie een Garageverkoopmail is: een wijk (associationId) of gezamenlijk (null), de statussen, of één deelnemer.
export type GarageScope = {
  template: GarageTemplate;
  templateLabel: string;
  associationId: string | null;
  associationName: string | null;
  statuses: GarageStatus[];
  registrationId: number | null;
  reference: string | null;
};

export type CommImage = {
  id: number;
  eventId: string;
  year: number;
  name: string | null;
  width: number;
  height: number;
  type: string;
  bytes: number;
  originalType: string;
  originalBytes: number;
  createdAt: string;
  // Beheer-URL (alleen met beheersessie).
  src: string;
};

export type SendCounts = Record<RecipientStatus, number> & { total: number };

export type SendSummary = {
  id: number;
  kind: "test" | "definitief";
  mode: "test" | "nu" | "gepland" | "automatisch";
  version: number;
  status: "bezig" | "klaar" | "geannuleerd";
  sendAfter: string;
  createdAt: string;
  finishedAt: string | null;
  counts: SendCounts;
  // true = de automatische inschrijvingsbevestiging van de Garageverkoop (aangevuld bij elke nieuwe inschrijving).
  confirmation?: boolean;
};

export type SendRecipient = {
  id: number;
  email: string;
  status: RecipientStatus;
  reason: string | null;
  attempts: number;
  generation: number;
  sendKey: string | null;
  acceptedAt: string | null;
  // Altijd null: MailApp geeft geen bericht-ID terug (zie mail/apps-script.js).
  providerMessageId: string | null;
  error: string | null;
  updatedAt: string;
  // Alleen bij de Garageverkoop: de wijk waarvan de verbinding dit bericht verstuurt (null = centraal) en, als het wacht
  // omdat die verbinding er (nog) niet is of gepauzeerd staat, de uitleg in mensentaal ("Wacht op verbinding Hemelrijk").
  sender?: string | null;
  senderName?: string | null;
  waiting?: string | null;
};

export type NewsletterDetail = NewsletterSummary & {
  eventTitle: string;
  content: NewsletterContent;
  approval: { version: number; at: string; snapshotId: number } | null;
  autoAt: string | null;
  // Het moment "na afloop" (UTC) en waar het vandaan komt; null = (nog) geen moment.
  autoMoment: { at: string; source: "evenementjaar" | "ingesteld" } | null;
  duplicatedFrom: number | null;
  createdAt: string;
  images: Record<number, CommImage>;
  messageBytes: number;
  sends: SendSummary[];
  log: { at: string; action: string; detail: string | null }[];
  storage: boolean;
  // Alleen bij de Garageverkoop: afzender(s) en voorbeeldwaarden voor de voorvertoning.
  mail?: MailPreview;
};

// Voorvertoning van een Garageverkoopmail: per afzenderwijk de opmaak (naam, logo, contact, handtekening) en fictieve
// voorbeeldwaarden voor de persoonlijke velden. Een gezamenlijke mail heeft er één per wijk.
export type MailPreview = {
  senders: { associationId: string | null; name: string; brand: MailBrand; logoUrl: string | null; values: PersonalValues }[];
  website: { label: string; url: string };
  transactional: boolean;
};

// Voor wie een mail is, in mensentaal ("Alleen Oosthoek", "Alleen Hemelrijk", "Beide wijken") met het aantal berichten
// per afzenderwijk en, als die verbinding er niet is of gepauzeerd staat, waarom ze wachten.
export type Audience = {
  label: string;
  groups: { associationId: string | null; name: string; messages: number; connection: ConnectionState | null; waiting: string | null }[];
};

// hidden: adressen van een andere wijk die deze beheerder niet mag zien (ze tellen wel mee in de aantallen).
// description: uitleg bij de ontvangers (Garageverkoop); zonder = de Sinterklaasuitleg.
export type RecipientsAnswer = RecipientOverview & { erased: boolean; hidden?: number; description?: string; audience?: Audience };

// ---------- E-mailverbindingen per wijk (/api/beheer/garage/mailverbindingen, server/mailverbinding.ts) ----------

export type MailCounts = { wachtend: number; in_verwerking: number; aanvaard: number; mislukt: number; onzeker: number };

export type MailConnection = {
  associationId: string;
  name: string;
  // true = de centrale verbinding (Oosthoek: het bestaande Apps Script met het Cloudflare-geheim, geen koppelsleutel).
  central: boolean;
  // Is er een sleutel (Oosthoek: het geheim is ingesteld)?
  keySet: boolean;
  state: ConnectionState;
  account: string | null;
  lastContactAt: string | null;
  lastSuccessAt: string | null;
  sending: boolean;
  autoReceipt: boolean;
  autoApproval: boolean;
  signature: string | null;
  quota: { remaining: number | null; at: string | null; reached: boolean };
  counts: MailCounts;
  // Mag de aangemelde gebruiker deze verbinding wijzigen (sleutel, testmail, instellingen)?
  canManage: boolean;
  // Alleen voor de hoofdbeheerder.
  technical?: { keyCreatedAt: string | null; keyCreatedBy: string | null; lastError: string | null };
};

export type MailConnectionsAnswer = { available: boolean; message?: string; connections: MailConnection[] };
export type MailKeyAnswer = { key: string; connection: MailConnection };

export type SendHistory = (SendSummary & { recipients: SendRecipient[] })[];

export type CommSettings = { testRecipients: string[]; unsubscribes: { email: string; createdAt: string }[]; storage: boolean };

// Communicatiehistoriek van één Garageverkoopdeelnemer (Deelnemersbeheer).
export type GarageParticipantMessage = {
  recipientId: number;
  sendId: number;
  newsletterId: number;
  name: string;
  templateLabel: string;
  mode: SendSummary["mode"];
  confirmation: boolean;
  status: RecipientStatus;
  reason: string | null;
  at: string;
  createdAt: string;
};
export type GarageParticipantHistory = {
  registrationId: number;
  reference: string;
  eventId: string;
  // Mag deze beheerder hem een bericht sturen (eigen wijk, of hoofdbeheerder)?
  canContact: boolean;
  messages: GarageParticipantMessage[];
  // Berichten die alleen voor deze deelnemer gemaakt zijn (concepten en verstuurde).
  newsletters: NewsletterSummary[];
};

// Voor het keuzemenu "nieuwe mail": de wijken waarvoor deze beheerder mag mailen en of gezamenlijk mag.
export type GarageCommOptions = { associations: { id: string; name: string }[]; joint: boolean };
