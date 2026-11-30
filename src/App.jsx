import { useState } from 'react'
import { supabase } from './supabase.js'


export default function App() {
  const [screen, setScreen] = useState('connexion')
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')

  async function envoyerLien(e) {
    e.preventDefault()
    if (!supabase) {
      setMessage('Supabase n’est pas configuré (fichier .env manquant).')
      return
    }
    const { error } = await supabase.auth.signInWithOtp({ email })
    setMessage(error ? error.message : 'Lien envoyé. Vérifie ta boîte mail.')
  }

  if (screen === 'accueil') {
    return (
      <main className="screen">
        <h1 className="title">Mange maison, ce soir ou demain.</h1>
        <p className="muted">Écran d’accueil client : à construire.</p>
        <button className="btn" onClick={() => setScreen('connexion')}>Retour</button>
      </main>
    )
  }

  return (
    <main className="screen">
      <img src="./logo.png" alt="BeeCook" style={{ height: 36, alignSelf: 'flex-start' }} onError={(e) => (e.currentTarget.style.display = 'none')} />
      <h1 className="title" style={{ marginTop: 28 }}>Connecte-toi</h1>
      <p className="muted">On t’envoie un lien par e-mail. Pas de mot de passe à retenir.</p>
      <form onSubmit={envoyerLien} style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, fontWeight: 700 }}>Adresse e-mail</span>
          <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <button className="btn" type="submit">Recevoir le lien</button>
      </form>
      {message && <p className="muted">{message}</p>}
      <button className="btn" style={{ background: '#fff', color: '#0a0a0e', border: '2px solid #0a0a0e' }} onClick={() => setScreen('accueil')}>Voir l’accueil (aperçu)</button>
    </main>
  )
}
