import { useEffect, useRef, useState } from 'react'

// Vraie carte (fond IGN, comme CovoitGo) : le livreur glisse vers l'adresse d'arrivée à chaque nouvelle position.
// Le départ n'est montré qu'en zone approximative (~1 km), jamais au point exact.
const TUILES =
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2' +
  '&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}'

async function itineraire(a, b) {
  try {
    const url = 'https://data.geopf.fr/navigation/itineraire?resource=bdtopo-osrm&profile=car&optimization=fastest' +
      `&start=${a.lng},${a.lat}&end=${b.lng},${b.lat}&geometryFormat=geojson&getSteps=false`
    const res = await fetch(url)
    if (!res.ok) return null
    const json = await res.json()
    const g = json.geometry ?? json.routes?.[0]?.geometry
    return g?.type === 'LineString' ? g.coordinates.map(([x, y]) => [y, x]) : null
  } catch {
    return null
  }
}

const depuis = (iso) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  return s < 10 ? 'à l’instant' : s < 60 ? `il y a ${s} s` : `il y a ${Math.round(s / 60)} min`
}

export default function CarteDirect({ pos, dep, dest }) {
  const boite = useRef(null)
  const c = useRef({})
  const [pret, setPret] = useState(false)
  const [, setTic] = useState(0)

  // Création de la carte (Leaflet chargé seulement quand on l'ouvre).
  useEffect(() => {
    let annule = false
    ;(async () => {
      const L = (await import('leaflet')).default
      await import('leaflet/dist/leaflet.css')
      if (annule || !boite.current) return
      const carte = L.map(boite.current, { zoomControl: false, attributionControl: true })
      L.tileLayer(TUILES, { maxZoom: 19, attribution: '© IGN' }).addTo(carte)
      carte.attributionControl.setPrefix(false)
      L.control.zoom({ position: 'bottomright' }).addTo(carte)
      if (dep?.lat) L.circle([dep.lat, dep.lng], { radius: 700, color: '#8a7d5c', weight: 1, fillColor: '#FFD84D', fillOpacity: 0.12, interactive: false }).addTo(carte)
      L.marker([dest.lat, dest.lng], {
        icon: L.divIcon({ className: '', html: '<span class="carte-arrivee"><i></i></span>', iconSize: [28, 34], iconAnchor: [14, 32] }),
        interactive: false,
      }).addTo(carte)
      const route = L.polyline([], { color: '#0A0A0E', weight: 5, opacity: 0.8, lineCap: 'round' }).addTo(carte)
      const routeMiel = L.polyline([], { color: '#FFD84D', weight: 2.5, opacity: 1, dashArray: '2 8', lineCap: 'round' }).addTo(carte)
      carte.on('dragstart zoomstart', () => { c.current.libre = true })
      c.current = { L, carte, route, routeMiel }
      setPret(true)
    })()
    const m = setInterval(() => setTic((x) => x + 1), 5000)
    return () => {
      annule = true
      clearInterval(m)
      cancelAnimationFrame(c.current.anim)
      c.current.carte?.remove()
      c.current = {}
    }
  }, [])

  // Nouvelle position : le livreur glisse jusqu'au nouveau point ; l'itinéraire est recalculé toutes les 2 min.
  useEffect(() => {
    const { L, carte } = c.current
    if (!pret || !L || pos?.lat == null) return
    const cible = [Number(pos.lat), Number(pos.lng)]
    if (!c.current.livreur) {
      c.current.livreur = L.marker(cible, {
        icon: L.divIcon({ className: '', html: '<span class="carte-livreur"><i></i></span>', iconSize: [30, 30], iconAnchor: [15, 15] }),
        interactive: false, zIndexOffset: 500,
      }).addTo(carte)
      carte.fitBounds(L.latLngBounds([cible, [dest.lat, dest.lng]]).pad(0.3), { maxZoom: 16 })
    } else {
      const m = c.current.livreur
      const de = m.getLatLng()
      const debut = performance.now()
      cancelAnimationFrame(c.current.anim)
      const pas = (t) => {
        const k = Math.min(1, (t - debut) / 1400)
        const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
        m.setLatLng([de.lat + (cible[0] - de.lat) * e, de.lng + (cible[1] - de.lng) * e])
        if (k < 1) c.current.anim = requestAnimationFrame(pas)
      }
      c.current.anim = requestAnimationFrame(pas)
      if (!c.current.libre && !carte.getBounds().pad(-0.1).contains(cible)) carte.panTo(cible)
    }
    if (!c.current.routeAt || Date.now() - c.current.routeAt > 120000) {
      c.current.routeAt = Date.now()
      itineraire({ lat: cible[0], lng: cible[1] }, dest).then((ligne) => {
        if (!ligne || !c.current.route) return
        c.current.route.setLatLngs(ligne)
        c.current.routeMiel.setLatLngs(ligne)
      })
    }
  }, [pret, pos?.lat, pos?.lng])

  return (
    <div className="carte-direct">
      <div ref={boite} className="carte-direct-fond" />
      {pos?.at && <span className="carte-direct-maj"><i /> Position {depuis(pos.at)}</span>}
    </div>
  )
}
