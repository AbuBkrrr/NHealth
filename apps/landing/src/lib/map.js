// Leaflet + OpenStreetMap street map and Esri satellite imagery (no API key). Loaded lazily so it doesn't slow first paint.
let L = null;
async function lib() {
  if (L) return L;
  const [mod] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
  L = mod.default || mod;
  return L;
}
// Road routing (OSRM). The public demo server is fine for light use; set VITE_ROUTING_URL to your own OSRM server for heavy traffic.
const ROUTER = import.meta.env.VITE_ROUTING_URL || 'https://router.project-osrm.org';
const distM = (p, q) => { const R = 6371000, r = Math.PI / 180, dLat = (q[0] - p[0]) * r, dLng = (q[1] - p[1]) * r; const h = Math.sin(dLat / 2) ** 2 + Math.cos(p[0] * r) * Math.cos(q[0] * r) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const pin = (emoji) => ({ html: `<div style="font-size:26px;line-height:26px">${emoji}</div>`, className: '', iconSize: [26, 26], iconAnchor: [13, 24] });

/** Creates a map in `el`. Returns { setMarker(key, lat, lng, emoji, label), moveMarker(...), setLine(key, a, b), setRoute(key, a, b), fit(), destroy() }. */
export async function createMap(el, center = [6.5244, 3.3792], zoom = 13) {
  const Lf = await lib();
  const m = Lf.map(el, { zoomControl: true, attributionControl: true }).setView(center, zoom);
  // Street map (OpenStreetMap) or satellite photos with road and place names on top (Esri World Imagery, no key).
  // The control at the top right switches between them; the last choice is remembered on this device.
  const street = Lf.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
  const satellite = Lf.layerGroup([
    Lf.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' }),
    Lf.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18 }),
    Lf.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18, opacity: 0.7 }),
  ]);
  let view = 'map'; try { view = localStorage.getItem('nh_map_view') || 'map'; } catch { /* storage blocked */ }
  (view === 'satellite' ? satellite : street).addTo(m);
  Lf.control.layers({ '🗺️ Map': street, '🛰️ Satellite': satellite }, null, { position: 'topright', collapsed: false }).addTo(m);
  m.on('baselayerchange', (e) => { try { localStorage.setItem('nh_map_view', e.layer === satellite ? 'satellite' : 'map'); } catch { /* storage blocked */ } });
  const markers = {}, routes = {};
  let gone = false;
  return {
    map: m,
    setMarker(key, lat, lng, emoji = '📍', label = '') {
      if (gone || lat == null || lng == null) return;
      if (markers[key]) markers[key].setLatLng([lat, lng]);
      else { markers[key] = Lf.marker([lat, lng], { icon: Lf.divIcon(pin(emoji)) }).addTo(m); if (label) markers[key].bindPopup(label); }
    },
    /** Glides a marker to its new position (like a ride app) instead of jumping. */
    moveMarker(key, lat, lng, emoji, label) {
      if (gone || lat == null || lng == null) return;
      const mk = markers[key];
      if (!mk) return this.setMarker(key, lat, lng, emoji, label);
      const from = mk.getLatLng(); const t0 = performance.now(); const dur = 1200;
      cancelAnimationFrame(mk._nhAnim);
      const step = (t) => { if (gone) return; const k = Math.min(1, (t - t0) / dur); mk.setLatLng([from.lat + (lat - from.lat) * k, from.lng + (lng - from.lng) * k]); if (k < 1) mk._nhAnim = requestAnimationFrame(step); };
      mk._nhAnim = requestAnimationFrame(step);
    },
    /** Dashed line between two points (e.g. ambulance -> patient). */
    setLine(key, a, b) {
      if (gone || !a || !b) return;
      if (markers['line:' + key]) markers['line:' + key].setLatLngs([a, b]);
      else markers['line:' + key] = Lf.polyline([a, b], { color: '#D32F2F', weight: 3, dashArray: '6 8', opacity: 0.8 }).addTo(m);
    },
    /**
     * Recommended road route from a to b (OpenStreetMap routing, fastest by car), drawn as a solid line.
     * Re-routes only when an end moves more than 150 m or after 60 s, and falls back to a straight dashed line offline.
     * Resolves with { km, min } of the route (or null when only the straight line could be drawn).
     */
    async setRoute(key, a, b) {
      if (gone || !a || !b) return null;
      const r = routes[key] || (routes[key] = {});
      const moved = (p, q) => !q || distM(p, q) > 150;
      if (r.info && !moved(a, r.a) && !moved(b, r.b) && Date.now() - r.at < 60000) return r.info;
      r.a = a; r.b = b; r.at = Date.now();
      try {
        const res = await fetch(`${ROUTER}/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(8000) });
        const j = await res.json();
        const rt = j.routes?.[0];
        if (gone || !rt) throw new Error('no route');
        const pts = rt.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
        markers['line:' + key]?.remove(); delete markers['line:' + key];
        if (r.line) r.line.setLatLngs(pts); else r.line = Lf.polyline(pts, { color: '#1565C0', weight: 5, opacity: 0.85 }).addTo(m);
        r.info = { km: Math.round(rt.distance / 100) / 10, min: Math.max(1, Math.round(rt.duration / 60)) };
        return r.info;
      } catch {
        if (gone) return null;
        r.line?.remove(); r.line = null; r.info = null;
        this.setLine(key, a, b);
        return null;
      }
    },
    /** True when the point is inside the visible map. */
    inView(lat, lng) { if (gone) return true; m.invalidateSize(); return m.getBounds().pad(-0.1).contains([lat, lng]); },
    fit(animate = false) { if (gone) return; m.invalidateSize(); const pts = Object.entries(markers).filter(([k]) => !k.startsWith('line:')).map(([, x]) => x.getLatLng()); if (pts.length > 1) m.fitBounds(Lf.latLngBounds(pts), { padding: [30, 30], animate }); else if (pts[0]) m.setView(pts[0], 15, { animate }); },
    destroy() {
      gone = true;
      Object.values(markers).forEach((x) => cancelAnimationFrame(x._nhAnim));
      Object.values(routes).forEach((r) => r.line?.remove());
      // A zoom animation still running when the map is removed would throw (Leaflet issue): stop it first.
      m.stop(); m._onZoomTransitionEnd = () => {}; m._move = () => m;
      m.remove();
    },
  };
}
