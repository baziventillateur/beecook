import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { TEXTES } from './textes-livreur.js'

// Langues de l'appli livreur. La langue du téléphone est prise d'office ; le livreur peut en changer.
export const LANGUES = [
  ['fr', 'Français', 'fr-FR'],
  ['en', 'English', 'en-GB'],
  ['ar', 'العربية', 'ar-u-nu-latn'],
  ['es', 'Español', 'es-ES'],
  ['pt', 'Português', 'pt-PT'],
]
const CLE = 'beecook-langue'

function langueDuTelephone() {
  try {
    const choisie = localStorage.getItem(CLE)
    if (LANGUES.some(([k]) => k === choisie)) return choisie
  } catch { /* stockage indisponible */ }
  for (const l of navigator.languages || [navigator.language || 'fr']) {
    const k = String(l).slice(0, 2).toLowerCase()
    if (LANGUES.some(([x]) => x === k)) return k
  }
  return 'fr'
}

function traduire(langue, cle, vars) {
  let texte = TEXTES[langue]?.[cle] ?? TEXTES.fr[cle] ?? cle
  if (typeof texte === 'function') texte = texte(vars || {})
  if (vars && typeof texte === 'string') texte = texte.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m))
  return texte
}

function outils(langue) {
  const locale = LANGUES.find(([k]) => k === langue)?.[2] || 'fr-FR'
  return {
    langue,
    rtl: langue === 'ar',
    t: (cle, vars) => traduire(langue, cle, vars),
    euros: (cents) => ((cents || 0) / 100).toLocaleString(locale, { style: 'currency', currency: 'EUR' }),
    date: (iso) => {
      if (!iso) return ''
      const d = iso.length === 10 ? new Date(iso + 'T12:00:00') : new Date(iso)
      return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })
    },
    heure: (iso) => {
      if (!iso) return ''
      const x = new Date(iso).toLocaleTimeString(locale, { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })
      return langue === 'fr' ? x.replace(':', 'h') : x
    },
    heureTexte: (h) => {
      const [hh, mm] = String(h || '').split(':')
      if (!mm) return ''
      return langue === 'fr' ? `${Number(hh)}h${mm === '00' ? '' : mm}` : `${hh}:${mm}`
    },
  }
}

const Contexte = createContext(outils('fr'))

export function FournisseurLangue({ children }) {
  const [langue, setLangue] = useState(langueDuTelephone)
  useEffect(() => {
    document.documentElement.lang = langue
    document.documentElement.dir = langue === 'ar' ? 'rtl' : 'ltr'
  }, [langue])
  const valeur = useMemo(() => ({
    ...outils(langue),
    choisir: (k) => {
      try { localStorage.setItem(CLE, k) } catch { /* stockage indisponible */ }
      setLangue(k)
    },
  }), [langue])
  return <Contexte.Provider value={valeur}>{children}</Contexte.Provider>
}

export const useLangue = () => useContext(Contexte)

// Bouton de choix de la langue (globe + nom de la langue).
export function ChoixLangue({ sombre = false, court = false }) {
  const { langue, choisir, t } = useLangue()
  const [ouvert, setOuvert] = useState(false)
  const boite = useRef(null)
  useEffect(() => {
    if (!ouvert) return
    const fermer = (e) => { if (!boite.current?.contains(e.target)) setOuvert(false) }
    document.addEventListener('pointerdown', fermer)
    return () => document.removeEventListener('pointerdown', fermer)
  }, [ouvert])
  return (
    <div className={`choix-langue ${sombre ? 'sombre' : ''}`} ref={boite}>
      <button className="choix-langue-bouton" onClick={() => setOuvert(!ouvert)} aria-expanded={ouvert} aria-label={t('langue')}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" />
        </svg>
        <span>{court ? langue.toUpperCase() : LANGUES.find(([k]) => k === langue)?.[1]}</span>
      </button>
      {ouvert && (
        <div className="choix-langue-liste" role="menu">
          {LANGUES.map(([k, nom]) => (
            <button key={k} role="menuitemradio" aria-checked={k === langue} className={k === langue ? 'actif' : ''} lang={k}
              onClick={() => { choisir(k); setOuvert(false) }}>{nom}</button>
          ))}
        </div>
      )}
    </div>
  )
}
