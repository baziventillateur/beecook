import { useEffect, useState } from 'react'
import { RACINE } from './chemins.js'

function lire(cle) {
  try { return localStorage.getItem(cle) } catch { return null }
}
function ecrire(cle, valeur) {
  try { localStorage.setItem(cle, valeur) } catch { /* stockage indisponible */ }
}

const dejaInstallee = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
const estIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent)

// L'appli livreur (livreur/) s'installe à part : ses propres textes, son icône et son choix « masquer ».
const LIVREUR = /\/livreur\//.test(location.pathname)
const CLE = LIVREUR ? 'beecook-livreur-installer-masque' : 'beecook-installer-masque'

// Proposition d'installer l'appli sur l'écran d'accueil (Android : bouton ; iPhone : explication).
// toujours : affichée même si on l'avait masquée (étape d'installation des premiers pas).
// textes : remplace les textes (appli livreur traduite).
export default function Installer({ toujours = false, textes = {} }) {
  const [invite, setInvite] = useState(() => window.__beecookInvite || null)
  const [masque, setMasque] = useState(() => (!toujours && lire(CLE) === '1') || dejaInstallee())

  useEffect(() => {
    const capter = (e) => { e.preventDefault(); window.__beecookInvite = e; setInvite(e) }
    window.addEventListener('beforeinstallprompt', capter)
    return () => window.removeEventListener('beforeinstallprompt', capter)
  }, [])

  if (dejaInstallee() && toujours) return <div className="bandeau info">{textes.deja || 'Appli déjà installée ✓'}</div>
  if (masque || (!invite && !estIos())) {
    return toujours ? <p className="muted">{textes.ailleurs || 'Ouvre cette page sur ton téléphone pour installer l’appli.'}</p> : null
  }

  function fermer() {
    ecrire(CLE, '1')
    setMasque(true)
  }

  return (
    <div className="bandeau sombre" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
      <img src={LIVREUR ? './icon-192.png' : `${RACINE}icon-192.png`} alt="" style={{ width: 34, height: 34, borderRadius: 8 }} />
      <div style={{ flex: 1 }}>
        <b>{textes.titre || (LIVREUR ? 'Installe l’appli livreur sur ton téléphone' : 'Installe BeeCook sur ton téléphone')}</b>
        <div style={{ color: '#cfcfd6' }}>
          {invite ? (textes.android || 'Accès en un geste, comme une appli.') : (textes.ios || 'Touche Partager, puis « Sur l’écran d’accueil ».')}
        </div>
      </div>
      {invite && (
        <button className="btn miel petit" onClick={async () => { invite.prompt(); await invite.userChoice; window.__beecookInvite = null; fermer() }}>
          {textes.bouton || 'Installer'}
        </button>
      )}
      {!toujours && <button className="lien" style={{ color: '#cfcfd6' }} onClick={fermer} aria-label="Masquer">✕</button>}
    </div>
  )
}
