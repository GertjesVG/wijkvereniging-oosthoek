// Beheer → Gereden routes: verzoeken naar /api/beheer/routes (server/routes.ts).
import type { ApiError } from "../../inschrijving/api";
import type { SessionKind } from "../../route/analyse";
import type { RouteImportData, RouteYearData, RouteYearSummary } from "../../route/api";
import type { AdminPlan, RoutePlan } from "../../route/plan";
import { AdminError, api as adminApi } from "../client";

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/beheer/routes${path}`, {
      method,
      credentials: "same-origin",
      headers: method === "GET" ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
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
  if (response.ok) return data as T;
  // Sessie verlopen: een gewoon beheerverzoek laat het dashboard terugkeren naar het loginscherm.
  if (response.status === 401) void adminApi.events().catch(() => undefined);
  const error = data && typeof data === "object" && "error" in data ? (data as ApiError) : null;
  throw new AdminError(response.status, error?.error ?? "ONBEKEND", error?.message ?? `De server gaf een fout (${response.status}).`);
}

export const routesApi = {
  years: () => call<RouteYearSummary[]>("GET", ""),
  year: (year: number) => call<RouteYearData>("GET", `/${year}`),
  setKind: (year: number, session: string, kind: SessionKind | null) => call<RouteYearData>("POST", `/${year}/sessies`, { session, kind }),
  importFile: (year: number, name: string, content: string) => call<RouteYearData>("POST", `/${year}/import`, { name, content }),
  importData: (id: number) => call<RouteImportData>("GET", `/import/${id}`),
  plan: (year: number) => call<AdminPlan | null>("GET", `/${year}/plan`),
  createPlan: (year: number, plan: RoutePlan, replace: boolean) => call<AdminPlan>("POST", `/${year}/plan`, { action: "create", plan, replace }),
  savePlan: (year: number, plan: RoutePlan, version: number) => call<AdminPlan>("POST", `/${year}/plan`, { action: "save", plan, version }),
  publishPlan: (year: number, version: number) => call<AdminPlan>("POST", `/${year}/plan`, { action: "publish", confirm: "PUBLICEREN", version }),
  unpublishPlan: (year: number) => call<AdminPlan>("POST", `/${year}/plan`, { action: "unpublish" }),
};
