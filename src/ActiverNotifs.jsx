import { useEffect, useState } from 'react'
import { pushPossible, pushActif, activerPush } from './push.js'

function lire(cle) {
  try { return localStorage.getItem(cle) } catch { return null }
}
function ecrire(cle, valeur) {
  try { localStorage.setItem(cle, valeur) } catch { /* stockage indisponible */ }
}

// Proposition d'activer les notifications push (affichée tant qu'elles ne sont pas actives).
// textes : remplace les textes (appli livreur traduite).
export default function ActiverNotifs({ texte, toujours = false, textes = {} }) {
  const [etat, setEtat] = useState('verif')
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    if (!pushPossible()) return setEtat(toujours ? 'impossible' : 'cache')
    if (!toujours && lire('beecook-notifs-masque') === '1') return setEtat('cache')
    pushActif().then((oui) => setEtat(oui ? (toujours ? 'actif' : 'cache') : 'proposer'))
  }, [])

  if (etat === 'cache' || etat === 'verif') return null
  if (etat === 'actif') return <div className="bandeau info">{textes.actives || 'Notifications actives ✓'}</div>
  if (etat === 'impossible') return <p className="muted">{textes.impossible || 'Ce navigateur ne gère pas les notifications. Sur iPhone, installe d’abord l’appli sur l’écran d’accueil.'}</p>

  async function activer() {
    setEtat('encours')
    setErreur('')
    try {
      await activerPush()
      setEtat(toujours ? 'actif' : 'cache')
    } catch (e) {
      setErreur(e.message)
      setEtat('proposer')
    }
  }

  return (
    <div className="bandeau info" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <div style={{ flex: 1 }}><b>{textes.titre || 'Active les notifications'}</b><div>{texte}</div></div>
        <button className="btn petit" disabled={etat === 'encours'} onClick={activer}>{etat === 'encours' ? '…' : (textes.bouton || 'Activer')}</button>
        {!toujours && <button className="lien" onClick={() => { ecrire('beecook-notifs-masque', '1'); setEtat('cache') }} aria-label="Masquer">✕</button>}
      </div>
      {erreur && <div style={{ color: '#7c2d12' }}>{erreur}</div>}
    </div>
  )
}
