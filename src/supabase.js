import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

// La clé publique (« publishable ») est faite pour être dans le navigateur : la sécurité repose
// sur les règles d'accès (RLS) de la base. Les clés secrètes, elles, ne vont jamais ici.
export const configManquante = !url || !key

// Toutes les tables BeeCook sont dans le schéma « beecook », séparé de covoitgo.
export const supabase = configManquante ? null : createClient(url, key, { db: { schema: 'beecook' } })

export const BUCKET = 'beecook-plats'

// Erreur renvoyée tant que le schéma « beecook » n'est pas exposé dans les réglages de l'API Supabase.
export function schemaNonExpose(error) {
  return !!error && (error.code === 'PGRST106' || /schema must be one of/i.test(error.message || ''))
}

export function photoUrl(path, mini = false) {
  if (!path || !supabase) return null
  const fichier = mini ? path.replace(/\.(webp|jpg)$/, '-mini.$1') : path
  return supabase.storage.from(BUCKET).getPublicUrl(fichier).data.publicUrl
}

export function euros(cents) {
  return (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })
}

// Date de demain à Paris, au format AAAA-MM-JJ.
export function demain() {
  const d = new Date(Date.now() + 24 * 3600 * 1000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d)
}

// Ajoute n jours à une date AAAA-MM-JJ.
export function plusJours(iso, n) {
  const d = new Date(iso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// Premier jour où l'on peut encore commander, selon l'heure limite de la veille (« 20:00:00 »).
export function premierJourPossible(heureLimite = '20:00') {
  const maintenant = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  return maintenant >= String(heureLimite).slice(0, 5) ? plusJours(demain(), 1) : demain()
}

export function heureCourte(heure) {
  const [h, m] = String(heure || '').split(':')
  return m && m !== '00' ? `${Number(h)}h${m}` : `${Number(h)}h`
}

export function dateFr(iso) {
  if (!iso) return ''
  const d = iso.length === 10 ? new Date(iso + 'T12:00:00') : new Date(iso)
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
}

// Réglages publics de l'appli (paiement actif, frais de service), lus une fois.
let configPromesse = null
export function chargerConfig() {
  if (!configPromesse) {
    configPromesse = supabase.rpc('config_publique').then(({ data }) => data || { paiement_actif: false, frais_service_cents: 0, livraison_actif: false })
  }
  return configPromesse
}

// Appel d'une fonction serveur ; renvoie toujours un objet { ok, message?, ... }.
async function appeler(fonction, action, extra, defaut) {
  const { data, error } = await supabase.functions.invoke(fonction, { body: { action, ...extra } })
  if (error) {
    try { return await error.context.json() } catch { return { ok: false, message: defaut } }
  }
  return data
}
export const paiement = (action, extra = {}) => appeler('beecook-paiement', action, extra, 'Paiement indisponible pour le moment.')
export const livraison = (action, extra = {}) => appeler('beecook-livraison', action, extra, 'Livraison indisponible pour le moment.')

// Heures de livraison proposées aux clients.
export const CRENEAUX = ['11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00']

// « 2026-12-01T11:00:00+00:00 » → « 12h00 » (heure de Paris).
export function heureDe(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).replace(':', 'h')
}

export function messageErreur(error) {
  if (!error) return ''
  if (schemaNonExpose(error)) return 'La base BeeCook n’est pas encore ouverte à l’appli (réglage Supabase à faire).'
  return error.message || 'Une erreur est survenue.'
}
