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

export function dateFr(iso) {
  if (!iso) return ''
  const d = iso.length === 10 ? new Date(iso + 'T12:00:00') : new Date(iso)
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function messageErreur(error) {
  if (!error) return ''
  if (schemaNonExpose(error)) return 'La base BeeCook n’est pas encore ouverte à l’appli (réglage Supabase à faire).'
  return error.message || 'Une erreur est survenue.'
}
