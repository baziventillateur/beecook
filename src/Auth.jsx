import { useState } from 'react'
import { supabase } from './supabase.js'
import { RACINE } from './chemins.js'

// Connexion sans mot de passe : un code est envoyé par e-mail (comme le secours de covoitgo).
// Props facultatives : la page de lancement remplace l'introduction et le texte du bouton.
const TEXTES = {
  email: 'Adresse e-mail', aide: 'Pas de mot de passe : on t’envoie un code à usage unique.', envoi: 'Envoi…', code: 'Code reçu',
  codeEnvoye: (email) => <>Un code vient d’être envoyé à <b>{email}</b>. Regarde aussi dans les indésirables.</>,
  connecter: 'Me connecter', verification: 'Vérification…', changer: 'Changer d’adresse ou renvoyer un code',
  incorrect: 'Code incorrect ou expiré. Vérifie-le ou demande-en un nouveau.',
  accepte: (
    <>En continuant, tu acceptes les <a href={`${RACINE}conditions/`} target="_blank" rel="noopener">conditions générales</a> et la{' '}
      <a href={`${RACINE}confidentialite/`} target="_blank" rel="noopener">politique de confidentialité</a>.</>
  ),
}

// textes : remplace les textes du formulaire (appli livreur traduite).
export default function Auth({ intro, bouton = 'Recevoir mon code', bas, sansCadre = false, textes }) {
  const x = { ...TEXTES, ...textes }
  const [etape, setEtape] = useState('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [occupe, setOccupe] = useState(false)
  // Champ piège invisible : un humain ne le voit pas, un robot le remplit.
  const [piege, setPiege] = useState('')

  async function envoyer(e) {
    e.preventDefault()
    if (piege) return setEtape('code')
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
    if (error) setMessage(x.incorrect)
  }

  // sansCadre : le formulaire seul, à placer dans une autre page (landing de l'appli livreur).
  const Cadre = sansCadre ? 'div' : 'main'
  return (
    <Cadre className={sansCadre ? 'connexion' : 'ecran-centre'}>
      {intro || (
        <>
          <img src={`${RACINE}logo.png`} alt="BeeCook" width="115" height="96" style={{ height: 56, alignSelf: 'flex-start', filter: 'drop-shadow(0 4px 6px rgba(10,10,14,.25))' }} />
          <h1 style={{ marginTop: 18 }}>Mange maison, demain midi ou soir.</h1>
          <p className="muted">Des plats faits maison par des cuisinières près de chez toi.</p>
        </>
      )}

      {etape === 'email' ? (
        <form onSubmit={envoyer} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
          <label className="champ">
            <span>{x.email}</span>
            <input type="email" required autoComplete="email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nom@exemple.fr" />
          </label>
          <label className="piege" aria-hidden="true">
            Site web <input tabIndex={-1} autoComplete="off" value={piege} onChange={(e) => setPiege(e.target.value)} />
          </label>
          <button className="btn large" disabled={occupe}>{occupe ? x.envoi : bouton}</button>
          <p className="muted">{x.aide}</p>
          <p className="muted accord-legal">{x.accepte}</p>
        </form>
      ) : (
        <form onSubmit={valider} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
          <p className="muted">{x.codeEnvoye(email)}</p>
          <label className="champ">
            <span>{x.code}</span>
            <input className="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </label>
          <button className="btn large" disabled={occupe || code.length < 6}>{occupe ? x.verification : x.connecter}</button>
          <button type="button" className="lien" onClick={() => { setEtape('email'); setCode('') }}>{x.changer}</button>
        </form>
      )}
      {message && <div className="bandeau alerte">{message}</div>}
      {bas || <p className="muted" style={{ marginTop: 'auto' }}>Tu cuisines ? Après connexion, va dans l’onglet « Cuisiner » pour créer ton profil.</p>}
    </Cadre>
  )
}
