// Position et adresses, comme dans CovoitGo : géolocalisation du téléphone et services publics de l'IGN
// (Géoplateforme : recherche d'adresse et adresse d'un point), sans clé ni compte.

const CLE = 'beecook-zone'
export const RAYONS = [2, 5, 10, 20]
export const RAYON_DEFAUT = 5

// Zone choisie : { lat, lng, label, rayon } (rayon null = partout), gardée sur le téléphone.
export function zoneMemorisee() {
  try { return JSON.parse(localStorage.getItem(CLE) || 'null') } catch { return null }
}
export function memoriserZone(zone) {
  try { zone ? localStorage.setItem(CLE, JSON.stringify(zone)) : localStorage.removeItem(CLE) } catch { /* stockage indisponible */ }
}

// Villes et adresses (5 suggestions).
export async function chercherLieux(texte) {
  if (texte.trim().length < 3) return []
  const res = await fetch(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(texte)}&limit=5`)
  if (!res.ok) throw new Error('Recherche d’adresse indisponible pour le moment.')
  const json = await res.json()
  return (json.features ?? []).map(lieu)
}

// Un résultat IGN → { label, rue, ville, codePostal, type, lat, lng } (rue : « 12 Rue des Lilas »).
function lieu(f) {
  const p = f.properties
  return {
    label: p.label,
    rue: p.type === 'municipality' ? '' : p.name,
    ville: p.city || p.name,
    codePostal: p.postcode,
    type: p.type,
    lng: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
  }
}

// Adresse la plus proche d'un point (bouton « Me localiser »), ou null.
export async function adresseDuPoint(lat, lng) {
  try {
    const res = await fetch(`https://data.geopf.fr/geocodage/reverse?lon=${lng}&lat=${lat}&limit=1&index=address`)
    if (!res.ok) return null
    const f = (await res.json()).features?.[0]
    return f ? { ...lieu(f), lat, lng } : null
  } catch {
    return null
  }
}

// Ville la plus proche d'un point (pour afficher « Autour de Argenteuil »).
export async function villeDuPoint(lat, lng) {
  try {
    const res = await fetch(`https://data.geopf.fr/geocodage/reverse?lon=${lng}&lat=${lat}&limit=1`)
    if (!res.ok) return null
    const p = (await res.json()).features?.[0]?.properties
    return p ? (p.city || p.name) : null
  } catch {
    return null
  }
}

// Position du téléphone (le navigateur demande l'autorisation la première fois).
export function maPosition() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('La position n’est pas disponible sur cet appareil.'))
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (e) => reject(new Error(e.code === e.PERMISSION_DENIED
        ? 'Position refusée : autorise-la dans les réglages du navigateur, ou choisis une ville.'
        : 'Position introuvable pour le moment : choisis une ville.')),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 },
    )
  })
}

// Coordonnées d'une adresse complète (adresse de la cuisinière), ou null.
export async function coordonneesAdresse(adresse, codePostal, ville) {
  try {
    const lieux = await chercherLieux(`${adresse} ${codePostal} ${ville}`)
    return lieux[0] ? { lat: lieux[0].lat, lng: lieux[0].lng } : null
  } catch {
    return null
  }
}

export function distanceTexte(km) {
  if (km === null || km === undefined) return null
  if (km < 1) return '< 1 km'
  return `${String(Math.round(km * 10) / 10).replace('.', ',')} km`
}
