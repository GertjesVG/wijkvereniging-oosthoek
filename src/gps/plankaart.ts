// Gepubliceerd routeplan op de publieke routekaart (LiveMap.tsx): pas na "Publiceren" in Beheer → Gereden routes.
// Zonder gepubliceerd plan (of zonder verbinding) blijft de vaste kaart uit route-kaart.json staan, zoals voorheen.
import L from "leaflet";
import { publicStops, timeLabel } from "../route/openbaar";
import type { RoutePlan } from "../route/plan";
import { numberIcon, RED } from "./routeLagen";

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function addPlan(target: L.Map, plan: RoutePlan) {
  const layer = L.layerGroup().addTo(target);
  for (const line of plan.lines) {
    L.polyline(line, { color: "#fff", weight: 9, opacity: 0.9, lineCap: "round", interactive: false }).addTo(layer);
    L.polyline(line, { color: RED, weight: 5, opacity: 0.95, lineCap: "round", lineJoin: "round" }).addTo(layer);
  }
  // numbers[i] hoort bij de i-de straat van publicStops (null = nog geen plaats op de kaart).
  const numbers: (L.Marker | null)[] = [];
  const places: ([number, number] | null)[] = [];
  publicStops(plan, []).forEach((stop, i) => {
    const street = plan.streets[stop.index];
    const label = `${i + 1}. ${stop.name}${stop.time ? ` · rond ${timeLabel(stop.time)} uur` : ""}`;
    places.push(street.label);
    numbers.push(street.label ? L.marker(street.label, { icon: numberIcon(i + 1, false), keyboard: false, title: label, riseOnHover: true }).bindTooltip(escape(label)).addTo(layer) : null);
  });
  for (const place of plan.places) {
    const what = place.kind === "pauze" ? "Pauze" : "Ontmoetingsplaats";
    const text = `${what}${place.name ? `: ${place.name}` : ""}${place.time ? ` · ${place.time.replace(":", ".")} uur` : ""}`;
    L.marker([place.lat, place.lon], {
      icon: L.divIcon({ className: `plan-place is-${place.kind}`, html: `<span>${place.kind === "pauze" ? "P" : "K"}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
      keyboard: false,
      title: text,
    })
      .bindTooltip(escape(text))
      .addTo(layer);
  }
  if (plan.start)
    L.marker([plan.start.lat, plan.start.lon], {
      icon: L.divIcon({ className: "route-start", html: "<span>Vertrek</span>", iconSize: [58, 22], iconAnchor: [29, 11] }),
      keyboard: false,
      title: `Vertrek: ${plan.start.name}${plan.start.time ? ` om ${plan.start.time.replace(":", ".")} uur` : ""}`,
      zIndexOffset: 500,
    }).addTo(layer);
  const bounds = L.latLngBounds(plan.lines.flat());
  return { layer, bounds, numbers, places };
}
