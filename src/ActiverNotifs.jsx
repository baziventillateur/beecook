import { useEffect, useState } from 'react'
import { pushPossible, pushActif, activerPush } from './push.js'

function lire(cle) {
  try { return localStorage.getItem(cle) } catch { return null }
}
function ecrire(cle, valeur) {
  try { localStorage.setItem(cle, valeur) } catch { /* stockage indisponible */ }
}

// Proposition d'activer les notifications push (affichée tant qu'elles ne sont pas actives).
export default function ActiverNotifs({ texte }) {
  const [etat, setEtat] = useState('verif')
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    if (!pushPossible() || lire('beecook-notifs-masque') === '1') return setEtat('cache')
    pushActif().then((oui) => setEtat(oui ? 'cache' : 'proposer'))
  }, [])

  if (etat === 'cache' || etat === 'verif') return null

  async function activer() {
    setEtat('encours')
    setErreur('')
    try {
      await activerPush()
      setEtat('cache')
    } catch (e) {
      setErreur(e.message)
      setEtat('proposer')
    }
  }

  return (
    <div className="bandeau info" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <div style={{ flex: 1 }}><b>Active les notifications</b><div>{texte}</div></div>
        <button className="btn petit" disabled={etat === 'encours'} onClick={activer}>{etat === 'encours' ? '…' : 'Activer'}</button>
        <button className="lien" onClick={() => { ecrire('beecook-notifs-masque', '1'); setEtat('cache') }} aria-label="Masquer">✕</button>
      </div>
      {erreur && <div style={{ color: '#7c2d12' }}>{erreur}</div>}
    </div>
  )
}
