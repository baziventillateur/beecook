import { supabase } from './supabase.js'

// Mesure d'audience sans cookie ni identifiant : on compte une visite par page et par onglet ouvert.
// Rien n'est compté si la personne s'y est opposée (page Confidentialité), si son navigateur demande
// de ne pas être suivi, ou pour le compte admin.
export const CLE_SANS_MESURE = 'beecook-sans-mesure'

export function compterVisite(page) {
  try {
    if (/^(localhost|127\.|192\.168\.)/.test(location.hostname)) return
    if (localStorage.getItem(CLE_SANS_MESURE) === 'oui') return
    if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return
    const cle = `beecook-visite-${page}`
    if (sessionStorage.getItem(cle)) return
    sessionStorage.setItem(cle, '1')
    const params = new URLSearchParams(location.search)
    let source = params.get('utm_source') || ''
    if (!source && document.referrer) {
      const hote = new URL(document.referrer).hostname
      if (hote && hote !== location.hostname) source = hote
    }
    const appareil = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'mobile' : 'ordinateur'
    const installe = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true
    supabase.rpc('visite', { p_page: page, p_source: source || 'direct', p_appareil: appareil, p_installe: !!installe }).then(() => {}, () => {})
  } catch {
    /* la mesure ne doit jamais gêner l'appli */
  }
}

// Le compte admin ne fausse pas les chiffres : ses visites ne sont plus comptées sur ce téléphone.
export function exclureAdmin() {
  try { localStorage.setItem(CLE_SANS_MESURE, 'oui') } catch { /* rien */ }
}
