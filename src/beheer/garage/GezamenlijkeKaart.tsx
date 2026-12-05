// Garageverkoop › Overzicht: de gezamenlijke kaart van beide wijken. Alleen de toegelaten verkooplocaties (goedgekeurd of
// bevestigd, met een positie), in de kleur van hun wijk, met nummer en adres: nooit namen of contactgegevens. Van een andere
// wijk krijgt een wijkbeheerder van de server alleen de openbare locaties (src/garage/regels.ts).
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "../kaart.css";
import { routeBounds } from "../../gps/routeLagen";
import { osmTiles } from "../kaart";

export type KaartPunt = { key: string; label: string; address: string; wijk: string; color: string; lat: number; lon: number; open: boolean };

function icon(p: KaartPunt) {
  const el = document.createElement("span");
  el.className = "gv-marker";
  el.textContent = p.label;
  el.style.background = p.color;
  return L.divIcon({ className: "gv-marker-wrap", html: el, iconSize: [54, 26], iconAnchor: [27, 13], popupAnchor: [0, -14] });
}

function popup(p: KaartPunt) {
  const root = document.createElement("div");
  root.className = "kid-popup";
  const add = (tag: string, text: string, className?: string) => {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    root.append(el);
  };
  add("p", `Nr. ${p.label}`, "kid-popup-nr");
  add("strong", p.address);
  add("p", p.wijk, "kid-popup-muted");
  add("p", p.open ? "Staat op de openbare kaart" : "Nog niet op de openbare kaart", "kid-popup-count");
  return root;
}

export default function GezamenlijkeKaart({ points }: { points: KaartPunt[] }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!box.current) return;
    // Scrollen over de pagina blijft scrollen; zoomen met de knoppen of twee vingers.
    const created = L.map(box.current, { zoomSnap: 0.5, scrollWheelZoom: false });
    osmTiles().addTo(created);
    layer.current = L.layerGroup().addTo(created);
    created.fitBounds(routeBounds, { padding: [18, 18] });
    map.current = created;
    return () => {
      created.remove();
      map.current = layer.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layer.current;
    if (!group || !map.current) return;
    group.clearLayers();
    for (const p of points)
      L.marker([p.lat, p.lon], { icon: icon(p), title: `Nr. ${p.label} · ${p.address}`, alt: `Nr. ${p.label}, ${p.address}`, riseOnHover: true })
        .bindPopup(() => popup(p), { maxWidth: 280 })
        .addTo(group);
    const bounds = points.map((p) => L.latLng(p.lat, p.lon));
    map.current.fitBounds(bounds.length ? L.latLngBounds(bounds) : routeBounds, { padding: [36, 36], maxZoom: 16 });
  }, [points]);

  return <div ref={box} className="kid-map gv-dash-map" role="region" aria-label="Gezamenlijke kaart met de toegelaten verkooplocaties" />;
}
