// Antwoorden van de beheer-API /api/beheer/communicatie/* (server/communicatie.ts), gedeeld met het beheer.
import type { GarageStatus } from "../garage/api.ts";
import type { GarageTemplate } from "./garage.ts";
import type { Kind, NewsletterContent, NewsletterStatus, RecipientOverview, RecipientStatus } from "./inhoud.ts";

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
};

// hidden: adressen van een andere wijk die deze beheerder niet mag zien (ze tellen wel mee in de aantallen).
// description: uitleg bij de ontvangers (Garageverkoop); zonder = de Sinterklaasuitleg.
export type RecipientsAnswer = RecipientOverview & { erased: boolean; hidden?: number; description?: string };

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
