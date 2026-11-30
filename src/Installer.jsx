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

// Proposition d'installer l'appli sur l'écran d'accueil (Android : bouton ; iPhone : explication).
export default function Installer() {
  const [invite, setInvite] = useState(null)
  const [masque, setMasque] = useState(() => lire('beecook-installer-masque') === '1' || dejaInstallee())

  useEffect(() => {
    const capter = (e) => { e.preventDefault(); setInvite(e) }
    window.addEventListener('beforeinstallprompt', capter)
    return () => window.removeEventListener('beforeinstallprompt', capter)
  }, [])

  if (masque || (!invite && !estIos())) return null

  function fermer() {
    ecrire('beecook-installer-masque', '1')
    setMasque(true)
  }

  return (
    <div className="bandeau sombre" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
      <img src={`${RACINE}icon-192.png`} alt="" style={{ width: 34, height: 34, borderRadius: 8 }} />
      <div style={{ flex: 1 }}>
        <b>Installe BeeCook sur ton téléphone</b>
        <div style={{ color: '#cfcfd6' }}>
          {invite ? 'Accès en un geste, comme une appli.' : 'Touche Partager, puis « Sur l’écran d’accueil ».'}
        </div>
      </div>
      {invite && (
        <button className="btn miel petit" onClick={async () => { invite.prompt(); await invite.userChoice; fermer() }}>
          Installer
        </button>
      )}
      <button className="lien" style={{ color: '#cfcfd6' }} onClick={fermer} aria-label="Masquer">✕</button>
    </div>
  )
}
