import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabase.js'

function quand(iso) {
  const min = Math.round((Date.now() - new Date(iso)) / 60000)
  if (min < 1) return 'à l’instant'
  if (min < 60) return `il y a ${min} min`
  if (min < 24 * 60) return `il y a ${Math.round(min / 60)} h`
  return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}

// Cloche avec badge : le panneau se ferme dès qu'on touche ailleurs.
export default function Cloche({ user, onAller, textes = {} }) {
  const [liste, setListe] = useState([])
  const [ouvert, setOuvert] = useState(false)
  const [tout, setTout] = useState(false)
  const zone = useRef(null)

  async function charger() {
    const { data } = await supabase.from('notifications').select('id, titre, corps, onglet, lu_at, created_at')
      .eq('user_id', user.id).order('created_at', { ascending: false }).limit(30)
    if (data) setListe(data)
  }

  useEffect(() => {
    charger()
    const minuteur = setInterval(charger, 60 * 1000)
    const auRetour = () => document.visibilityState === 'visible' && charger()
    document.addEventListener('visibilitychange', auRetour)
    return () => { clearInterval(minuteur); document.removeEventListener('visibilitychange', auRetour) }
  }, [user.id])

  useEffect(() => {
    if (!ouvert) return
    const dehors = (e) => { if (zone.current && !zone.current.contains(e.target)) setOuvert(false) }
    document.addEventListener('pointerdown', dehors)
    return () => document.removeEventListener('pointerdown', dehors)
  }, [ouvert])

  const nonLues = liste.filter((n) => !n.lu_at).length

  async function basculer() {
    const ouvrir = !ouvert
    setOuvert(ouvrir)
    setTout(false)
    if (ouvrir && nonLues > 0) {
      await supabase.rpc('notifications_lues')
      setListe((l) => l.map((n) => ({ ...n, lu_at: n.lu_at || new Date().toISOString() })))
    }
  }

  const visibles = tout ? liste : liste.slice(0, 5)

  return (
    <div ref={zone} style={{ position: 'relative' }}>
      <button className="btn clair petit" aria-label={`Notifications, ${nonLues} non lues`} onClick={basculer} style={{ position: 'relative', padding: '4px 7px' }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block' }}>
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {nonLues > 0 && (
          <span style={{ position: 'absolute', top: -6, right: -6, background: 'var(--noir)', color: 'var(--miel)', fontSize: 9, fontWeight: 800, borderRadius: 999, minWidth: 15, height: 15, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 3px' }}>
            {nonLues > 9 ? '9+' : nonLues}
          </span>
        )}
      </button>
      {ouvert && (
        <div className="carte" style={{ position: 'absolute', right: 0, top: 34, width: 290, maxWidth: '86vw', zIndex: 20, padding: 8 }}>
          <b style={{ fontSize: 13 }}>{textes.titre || 'Notifications'}</b>
          {liste.length === 0 && <p className="muted" style={{ marginTop: 6 }}>{textes.vide || 'Rien de neuf pour l’instant.'}</p>}
          <div className="liste">
            {visibles.map((n) => (
              <button key={n.id} className="rang" style={{ border: 0, borderBottom: '1px solid var(--bord)', background: 'none', textAlign: 'left', cursor: 'pointer', flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}
                onClick={() => { setOuvert(false); onAller(n.onglet) }}>
                <b>{n.titre}</b>
                <span className="muted">{n.corps}</span>
                <span className="muted" style={{ fontSize: 10 }}>{quand(n.created_at)}</span>
              </button>
            ))}
          </div>
          {liste.length > 5 && <button className="lien" style={{ marginTop: 4 }} onClick={() => setTout(!tout)}>{tout ? (textes.reduire || 'Réduire') : `${textes.tout || 'Tout voir'} (${liste.length})`}</button>}
        </div>
      )}
    </div>
  )
}
