import { useState } from 'react'
import { supabase } from './supabase.js'
import { RACINE } from './chemins.js'

// Connexion sans mot de passe : un code est envoyé par e-mail (comme le secours de covoitgo).
// Props facultatives : la page de lancement remplace l'introduction et le texte du bouton.
export default function Auth({ intro, bouton = 'Recevoir mon code', bas, sansCadre = false }) {
  const [etape, setEtape] = useState('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [occupe, setOccupe] = useState(false)

  async function envoyer(e) {
    e.preventDefault()
    setOccupe(true)
    setMessage('')
    // L'adresse de retour BeeCook sert au modèle d'e-mail commun pour afficher « BeeCook » au lieu de « CovoitGo ».
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true, emailRedirectTo: 'https://baziventillateur.github.io/beecook/' },
    })
    setOccupe(false)
    if (error) return setMessage(error.message)
    setEtape('code')
  }

  async function valider(e) {
    e.preventDefault()
    setOccupe(true)
    setMessage('')
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' })
    setOccupe(false)
    if (error) setMessage('Code incorrect ou expiré. Vérifie-le ou demande-en un nouveau.')
  }

  // sansCadre : le formulaire seul, à placer dans une autre page (landing de l'appli livreur).
  const Cadre = sansCadre ? 'div' : 'main'
  return (
    <Cadre className={sansCadre ? 'connexion' : 'ecran-centre'}>
      {intro || (
        <>
          <img src={`${RACINE}logo.png`} alt="BeeCook" style={{ height: 56, alignSelf: 'flex-start', filter: 'drop-shadow(0 4px 6px rgba(10,10,14,.25))' }} />
          <h1 style={{ marginTop: 18 }}>Mange maison, demain midi ou soir.</h1>
          <p className="muted">Des plats faits maison par des cuisinières près de chez toi.</p>
        </>
      )}

      {etape === 'email' ? (
        <form onSubmit={envoyer} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
          <label className="champ">
            <span>Adresse e-mail</span>
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nom@exemple.fr" />
          </label>
          <button className="btn large" disabled={occupe}>{occupe ? 'Envoi…' : bouton}</button>
          <p className="muted">Pas de mot de passe : on t’envoie un code à usage unique.</p>
        </form>
      ) : (
        <form onSubmit={valider} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
          <p className="muted">Un code vient d’être envoyé à <b>{email}</b>. Regarde aussi dans les indésirables.</p>
          <label className="champ">
            <span>Code reçu</span>
            <input className="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </label>
          <button className="btn large" disabled={occupe || code.length < 6}>{occupe ? 'Vérification…' : 'Me connecter'}</button>
          <button type="button" className="lien" onClick={() => { setEtape('email'); setCode('') }}>Changer d’adresse ou renvoyer un code</button>
        </form>
      )}
      {message && <div className="bandeau alerte">{message}</div>}
      {bas || <p className="muted" style={{ marginTop: 'auto' }}>Tu cuisines ? Après connexion, va dans l’onglet « Cuisiner » pour créer ton profil.</p>}
    </Cadre>
  )
}
