import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export interface MapPoint {
  id: string;
  name: string;
  detail?: string;
  lat: number;
  lng: number;
  href?: string;
}

const NIGERIA: L.LatLngExpression = [9.08, 8.67];
const pin = L.divIcon({
  className: "",
  html: '<span style="display:block;width:18px;height:18px;border-radius:50%;background:hsl(145 88% 20%);border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.5)"></span>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

/** Pins on a map. With `onPick`, clicking the map chooses a place instead. */
export default function MapView({
  points,
  onPick,
  className = "h-96",
}: {
  points: MapPoint[];
  onPick?: (lat: number, lng: number) => void;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>();
  const pins = useRef<L.LayerGroup>();
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    const m = L.map(box.current!, { scrollWheelZoom: false }).setView(NIGERIA, 6);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m);
    m.on("click", (e) => pick.current?.(e.latlng.lat, e.latlng.lng));
    map.current = m;
    pins.current = L.layerGroup().addTo(m);
    return () => {
      m.remove();
    };
  }, []);

  useEffect(() => {
    if (!map.current || !pins.current) return;
    pins.current.clearLayers();
    for (const p of points) {
      const marker = L.marker([p.lat, p.lng], { icon: pin, title: p.name, alt: p.name }).addTo(pins.current);
      if (pick.current) continue;
      // Built as text, not HTML: facilities write their own names.
      const popup = document.createElement("div");
      const name = document.createElement(p.href ? "a" : "strong");
      name.textContent = p.name;
      if (p.href) (name as HTMLAnchorElement).href = p.href;
      popup.append(name, document.createElement("br"), p.detail ?? "");
      marker.bindPopup(popup);
    }
    if (points.length === 1) map.current.setView([points[0].lat, points[0].lng], 15);
    else if (points.length) map.current.fitBounds(points.map((p) => [p.lat, p.lng]), { padding: [40, 40], maxZoom: 14 });
  }, [points]);

  return <div ref={box} role="application" aria-label="Map" className={`z-0 w-full overflow-hidden rounded-xl border ${className}`} />;
}
