import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase.js'

// Garde-fous : l'appli plante, le téléphone coupe l'appli ou le réseau tombe… on ne perd rien.
//  · les dernières infos reçues sont gardées sur le téléphone et réaffichées tout de suite au retour ;
//  · une action importante faite sans réseau (colis récupéré, code du client, remise) est gardée
//    et envoyée toute seule dès que le réseau revient ;
//  · côté serveur, renvoyer deux fois la même action ne fait rien de plus (actions « idempotentes »).

export function lireCache(cle, maxHeures = 72) {
  try {
    const x = JSON.parse(localStorage.getItem(cle) || 'null')
    if (!x || Date.now() - x.at > maxHeures * 3600 * 1000) return null
    return x.valeur
  } catch {
    return null
  }
}

export function ecrireCache(cle, valeur) {
  try { localStorage.setItem(cle, JSON.stringify({ at: Date.now(), valeur })) } catch { /* stockage plein ou bloqué */ }
}

// Erreur due au réseau (pas de connexion, serveur injoignable), et non à une règle de BeeCook.
export function erreurReseau(error) {
  if (!error) return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  return !error.code && /fetch|network|load failed|réseau|timed? ?out|abort/i.test(`${error.message || ''} ${error.details || ''}`)
}

export function useEnLigne() {
  const [enLigne, setEnLigne] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  useEffect(() => {
    const oui = () => setEnLigne(true)
    const non = () => setEnLigne(false)
    window.addEventListener('online', oui)
    window.addEventListener('offline', non)
    return () => { window.removeEventListener('online', oui); window.removeEventListener('offline', non) }
  }, [])
  return enLigne
}

// ---- Actions en attente de réseau ----------------------------------------------------------
const CLE_FILE = 'beecook-actions-en-attente'
const abonnes = new Set()
const lireFile = () => { try { return JSON.parse(localStorage.getItem(CLE_FILE) || '[]') } catch { return [] } }
const ecrireFile = (f) => { try { localStorage.setItem(CLE_FILE, JSON.stringify(f)) } catch { /* stockage plein */ } abonnes.forEach((a) => a(f)) }

// Lance l'action tout de suite ; sans réseau, la garde et la renverra au retour du réseau.
// Retour : { data, error } comme supabase.rpc, ou { enAttente: true }.
export async function agirSur(nom, params, libelle) {
  const r = await supabase.rpc(nom, params).then((x) => x, (e) => ({ error: { message: String(e?.message || e) } }))
  if (!erreurReseau(r.error)) return r
  const f = lireFile().filter((a) => !(a.nom === nom && JSON.stringify(a.params) === JSON.stringify(params)))
  ecrireFile([...f, { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, nom, params, libelle, at: Date.now() }])
  return { enAttente: true }
}

let enCours = false
// Renvoie les actions gardées, dans l'ordre. Appelle onResultat(action, { data, error }) pour chacune envoyée.
export async function viderFile(onResultat) {
  if (enCours || (typeof navigator !== 'undefined' && navigator.onLine === false)) return
  enCours = true
  try {
    for (const a of lireFile()) {
      const r = await supabase.rpc(a.nom, a.params).then((x) => x, (e) => ({ error: { message: String(e?.message || e) } }))
      if (erreurReseau(r.error)) break // toujours pas de réseau : on réessaiera
      ecrireFile(lireFile().filter((x) => x.id !== a.id))
      onResultat?.(a, r)
    }
  } finally {
    enCours = false
  }
}

// Les actions en attente (pour les afficher), et leur envoi automatique au retour du réseau.
export function useFileActions(onResultat) {
  const [file, setFile] = useState(lireFile)
  const rappel = useRef(onResultat)
  rappel.current = onResultat
  useEffect(() => {
    const maj = (f) => setFile(f)
    abonnes.add(maj)
    const vider = () => viderFile((a, r) => rappel.current?.(a, r))
    vider()
    window.addEventListener('online', vider)
    const vu = () => { if (document.visibilityState === 'visible') vider() }
    document.addEventListener('visibilitychange', vu)
    const m = setInterval(vider, 20000)
    return () => { abonnes.delete(maj); window.removeEventListener('online', vider); document.removeEventListener('visibilitychange', vu); clearInterval(m) }
  }, [])
  return file
}
