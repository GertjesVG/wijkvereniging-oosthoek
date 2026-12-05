// Interactieve kaart van de verkooplocaties (Leaflet + OpenStreetMap). Wordt pas geladen na de klik op "Toon de kaart"
// (zie KaartBlok in KaartPagina.tsx): tot dan gaat er geen enkel verzoek naar OpenStreetMap, zoals bij de wijkhuiskaart.
// Tegelgebruik volgens operations.osmfoundation.org/policies/tiles: zichtbare bronvermelding, geen eigen Referrer-Policy.
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { PublicMapLocation } from "../api";
import { addressText } from "../flyer/gegevens";
import { wijkenBounds } from "../wijk";
import { routeUrl } from "./route";

export default function LeafletKaart({
  locations,
  colors,
  selected,
  onSelect,
  label,
}: {
  locations: PublicMapLocation[];
  colors: Map<string, string>;
  selected: string | null;
  onSelect: (label: string | null) => void;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const select = useRef(onSelect);
  select.current = onSelect;

  useEffect(() => {
    // Bij het openen: beide wijken in beeld (ook als er nog geen locaties zijn).
    const created = L.map(box.current!, { scrollWheelZoom: false, zoomSnap: 0.5 }).fitBounds(wijkenBounds(), { padding: [20, 20] });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-bijdragers',
    }).addTo(created);
    layer.current = L.layerGroup().addTo(created);
    // De knop "Toon de kaart" is net verdwenen: de toetsenbordfocus gaat naar de kaart zelf.
    created.getContainer().focus({ preventScroll: true });
    map.current = created;
    return () => {
      created.remove();
      map.current = null;
      layer.current = null;
      markers.current.clear();
    };
  }, []);

  // Markeringen volgen de gefilterde lijst.
  useEffect(() => {
    const group = layer.current;
    const current = map.current;
    if (!group || !current) return;
    group.clearLayers();
    markers.current.clear();
    const bounds: L.LatLngTuple[] = [];
    for (const l of locations) {
      if (l.lat === null || l.lon === null) continue;
      const color = colors.get(l.association) ?? "#24583d";
      const pin = document.createElement("span");
      pin.className = "gv-pin";
      pin.style.background = color;
      pin.textContent = l.label;
      const icon = L.divIcon({ className: "gv-marker", html: pin, iconSize: [Math.max(40, l.label.length * 8 + 12), 22], iconAnchor: [Math.max(40, l.label.length * 8 + 12) / 2, 11] });
      const marker = L.marker([l.lat, l.lon], { icon, title: `${l.label}: ${addressText(l)}`, alt: `${l.label}: ${addressText(l)}`, keyboard: true });
      const popup = document.createElement("div");
      popup.className = "gv-popup";
      const strong = document.createElement("strong");
      strong.textContent = `${l.label} · ${addressText(l)}`;
      const wijk = document.createElement("span");
      wijk.textContent = l.association;
      popup.append(strong, document.createElement("br"), wijk);
      if (l.categories.length) {
        const cats = document.createElement("span");
        cats.textContent = `Te koop: ${l.categories.join(", ")}`;
        popup.append(document.createElement("br"), cats);
      }
      const route = document.createElement("a");
      route.href = routeUrl(l);
      route.target = "_blank";
      route.rel = "noopener noreferrer";
      route.textContent = "Routebeschrijving (opent in een nieuw venster)";
      popup.append(document.createElement("br"), route);
      marker.bindPopup(popup);
      marker.on("click", () => select.current(l.label));
      marker.addTo(group);
      markers.current.set(l.label, marker);
      bounds.push([l.lat, l.lon]);
    }
    current.fitBounds(bounds.length ? L.latLngBounds(bounds) : L.latLngBounds(wijkenBounds()), { padding: [30, 30], maxZoom: 17 });
  }, [locations, colors]);

  // Gekozen in de lijst: kaart schuift ernaartoe en opent de uitleg.
  useEffect(() => {
    const current = map.current;
    const marker = selected ? markers.current.get(selected) : null;
    if (current && marker) {
      current.setView(marker.getLatLng(), Math.max(current.getZoom(), 17));
      marker.openPopup();
    }
  }, [selected]);

  return <div ref={box} className="gv-map" role="region" aria-label={label} tabIndex={-1} />;
}
