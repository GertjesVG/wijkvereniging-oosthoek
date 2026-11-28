// Het gepubliceerde routeplan van het getoonde evenementjaar, één keer per jaar opgehaald en gedeeld door de routepagina,
// de praktische informatie en de kaart. Geen antwoord, geen plan of een fout: null (de vaste route blijft dan staan).
import { useEffect, useSyncExternalStore } from "react";
import { fetchPublishedPlan } from "./openbaar";
import type { RoutePlan } from "./plan";

const cache = new Map<number, RoutePlan | null>();
const started = new Set<number>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function usePublishedPlan(year: number | null): RoutePlan | null {
  const plan = useSyncExternalStore(
    subscribe,
    () => (year === null ? null : cache.get(year) ?? null),
    () => null,
  );
  useEffect(() => {
    if (year === null || started.has(year)) return;
    started.add(year);
    void fetchPublishedPlan(year).then((found) => {
      cache.set(year, found);
      if (found) listeners.forEach((listener) => listener());
    });
  }, [year]);
  return plan;
}
