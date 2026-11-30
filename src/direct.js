import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase.js'

// Suivi en direct : la position du livreur arrive par un canal Realtime secret (un par livraison ou colis),
// l'état est relu par une petite requête, le temps d'arrivée vient de beecook-trajet (avec la circulation).
// Rien ne recharge l'écran : seules les valeurs changent.

export function distanceKm(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null
  const r = Math.PI / 180
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}

const FRAIS_MS = 75 * 1000 // au-delà, la position n'est plus « en direct »
const plusRecent = (a, b) => (!a ? b : !b ? a : new Date(b.at) > new Date(a.at) ? b : a)

export function useSuiviDirect(jeton, onStatut) {
  const [d, setD] = useState(null)
  const [pos, setPos] = useState(null)
  const [trajet, setTrajet] = useState(null)
  const [, setTic] = useState(0)
  const rappel = useRef(onStatut)
  rappel.current = onStatut

  useEffect(() => {
    if (!jeton) return undefined
    let fini = false
    let dernierDirect = 0, derniereLecture = 0, dernierTrajet = 0
    let statut = null, phase = null, avecGps = false

    async function calculerTrajet(force) {
      if (!['attente', 'approche', 'route'].includes(phase)) return
      if (!force && Date.now() - dernierTrajet < 60 * 1000) return
      dernierTrajet = Date.now()
      const { data } = await supabase.functions.invoke('beecook-trajet', { body: { jeton } }).catch(() => ({}))
      if (!fini && data?.ok && data.trajet) setTrajet(data.trajet)
    }

    async function lire() {
      derniereLecture = Date.now()
      const { data } = await supabase.rpc('suivi_direct', { p_jeton: jeton })
      if (fini || !data) return
      const cle = `${data.statut}/${data.commande || ''}`
      const changement = statut !== null && cle !== statut
      const nouvellePhase = data.phase !== phase
      statut = cle
      phase = data.phase
      setD(data)
      if (data.pos) setPos((p) => plusRecent(p, data.pos))
      if (data.trajet) {
        data.trajet.phase = data.phase
        setTrajet((t) => (t && t.phase === data.phase && Date.parse(t.calcule_at) >= Date.parse(data.trajet.calcule_at) ? t : data.trajet))
      }
      const gps = !!data.pos && Date.now() - new Date(data.pos.at).getTime() < FRAIS_MS
      calculerTrajet(nouvellePhase || gps !== avecGps)
      avecGps = gps
      if (changement) rappel.current?.(data)
    }

    const canal = supabase.channel(`beecook-suivi-${jeton}`)
      .on('broadcast', { event: 'position' }, ({ payload }) => {
        if (!payload?.at) return
        dernierDirect = Date.now()
        setPos((p) => plusRecent(p, payload))
      })
      .on('broadcast', { event: 'statut' }, () => lire())
      .subscribe()

    lire()
    // Relecture légère : toutes les 10 s sans message en direct, toutes les 30 s sinon ; rien quand l'écran est caché.
    const minuteur = setInterval(() => {
      setTic((x) => x + 1)
      if (document.visibilityState === 'hidden' || phase === 'fini') return
      const vivant = Date.now() - dernierDirect < 25 * 1000
      if (Date.now() - derniereLecture >= (vivant ? 30 : 10) * 1000) lire()
      else calculerTrajet(false)
    }, 5000)
    const vu = () => { if (document.visibilityState === 'visible') lire() }
    document.addEventListener('visibilitychange', vu)
    return () => {
      fini = true
      clearInterval(minuteur)
      document.removeEventListener('visibilitychange', vu)
      supabase.removeChannel(canal)
    }
  }, [jeton])

  const enDirect = !!pos && Date.now() - new Date(pos.at).getTime() < FRAIS_MS
  return jeton ? { d, pos: enDirect ? pos : null, trajet, enDirect } : null
}

// Appli livreur : partage la position tant qu'il a une course en cours.
// Envoi toutes les ~8 s s'il bouge (plus de 30 m), toutes les 25 s s'il est arrêté.
export function usePartagePosition(actif) {
  const [etat, setEtat] = useState('off')
  const [derniere, setDerniere] = useState(null)
  const [essai, setEssai] = useState(0)

  useEffect(() => {
    if (!actif) { setEtat('off'); return undefined }
    if (!('geolocation' in navigator)) { setEtat('indispo'); return undefined }
    let fini = false, dernierEnvoi = 0, dernierPoint = null, enCours = false
    const canaux = new Map()
    setEtat((e) => (e === 'actif' ? e : 'demande'))

    async function envoyer(p, force) {
      if (fini || enCours) return
      const bouge = !dernierPoint || distanceKm(dernierPoint, p) > 0.03
      if (!force && Date.now() - dernierEnvoi < (bouge ? 8000 : 25000)) return
      enCours = true
      dernierEnvoi = Date.now()
      dernierPoint = p
      const { data, error } = await supabase.rpc('livreur_position', { p_lat: p.lat, p_lng: p.lng, p_precision: p.precision })
      enCours = false
      if (fini) return
      if (error) return
      setEtat('actif')
      setDerniere(new Date())
      for (const e of data?.envois || []) {
        let ch = canaux.get(e.canal)
        if (!ch) {
          ch = supabase.channel(e.canal)
          ch.subscribe()
          canaux.set(e.canal, ch)
        }
        ch.send({ type: 'broadcast', event: 'position', payload: e.contenu })
      }
    }
    const point = (g) => ({ lat: g.coords.latitude, lng: g.coords.longitude, precision: Math.round(g.coords.accuracy || 0) || null })
    const surErreur = (err) => { if (!fini) setEtat(err.code === 1 ? 'refuse' : 'indispo') }
    const suivi = navigator.geolocation.watchPosition((g) => envoyer(point(g)), surErreur,
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 })
    // À l'arrêt, le téléphone ne signale plus rien : on renvoie le dernier point pour rester « en direct ».
    const relance = setInterval(() => {
      if (dernierPoint && Date.now() - dernierEnvoi > 25000) envoyer(dernierPoint, true)
    }, 10000)
    return () => {
      fini = true
      navigator.geolocation.clearWatch(suivi)
      clearInterval(relance)
      canaux.forEach((c) => supabase.removeChannel(c))
      supabase.rpc('livreur_position_stop').then(() => {}, () => {})
    }
  }, [actif, essai])

  // Bouton « Autoriser » : redemande la position (affiche la demande du téléphone si besoin).
  function autoriser() {
    navigator.geolocation?.getCurrentPosition(() => setEssai((x) => x + 1), (err) => setEtat(err.code === 1 ? 'refuse' : 'indispo'),
      { enableHighAccuracy: true, timeout: 15000 })
  }
  return { etat, derniere, autoriser }
}

// Livreur actif (sans course) : sa position approximative, toutes les 3 minutes, pour lui proposer d'abord les courses proches.
export function usePositionActif(actif) {
  useEffect(() => {
    if (!actif || !('geolocation' in navigator)) return undefined
    let fini = false
    const envoyer = () => navigator.geolocation.getCurrentPosition(
      (g) => { if (!fini) supabase.rpc('livreur_ici', { p_lat: g.coords.latitude, p_lng: g.coords.longitude }).then(() => {}, () => {}) },
      () => {}, { enableHighAccuracy: false, maximumAge: 120000, timeout: 20000 })
    envoyer()
    const m = setInterval(envoyer, 3 * 60 * 1000)
    return () => { fini = true; clearInterval(m) }
  }, [actif])
}
