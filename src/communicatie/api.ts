// Antwoorden van de beheer-API /api/beheer/communicatie/* (server/communicatie.ts), gedeeld met het beheer.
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

export type RecipientsAnswer = RecipientOverview & { erased: boolean };

export type SendHistory = (SendSummary & { recipients: SendRecipient[] })[];

export type CommSettings = { testRecipients: string[]; unsubscribes: { email: string; createdAt: string }[]; storage: boolean };
