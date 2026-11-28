// Afspraken tussen het beheer (Gereden routes) en de server (server/routes.ts). Alleen types, geen code.
import type { AdminPlan } from "./plan.ts";

export type RouteYearSummary = {
  year: number;
  eventId: string;
  points: number;
  sessions: number;
  first: string | null;
  last: string | null;
  imports: number;
  plan: { updatedAt: string; publishedAt: string | null } | null;
};

// Punt: [tijd in ms, lat, lon, nauwkeurigheid, snelheid km/u, richting, hoogte]; null = niet gemeten.
export type CompactPoint = [number, number, number, number | null, number | null, number | null, number | null];

export type RouteYearData = {
  year: number;
  eventId: string;
  sessions: { since: string; segments: { since: string; points: CompactPoint[] }[] }[];
  log: { session: string; kind: string; at: string; until: string | null }[];
  // Keuze van de beheerder per sessie (true = testsessie); ontbreekt een sessie, dan beslist de regel.
  flags: Record<string, boolean>;
  imports: RouteImportSummary[];
  plan: AdminPlan | null;
  nextPlan: AdminPlan | null; // het plan van het volgende jaar, als dat al bestaat
};

export type RouteImportSummary = {
  id: number;
  year: number;
  name: string;
  format: "gpx" | "kml" | "geojson";
  points: number;
  segments: number;
  timed: boolean;
  importedAt: string;
};

// Segmenten van een import: [lat, lon, tijd in ms of null, hoogte of null].
export type RouteImportData = RouteImportSummary & { data: [number, number, number | null, number | null][][] };
