import { supabase } from './supabase.js'
import ActiverNotifs from './ActiverNotifs.jsx'
import Installer from './Installer.jsx'
import Icone from './IconesLivreur.jsx'
import LiensLegaux from './LiensLegaux.jsx'

/* global __VERSION__ */

// Réglages du compte ; les services en plus (envoi de colis) sont rangés ici.
export default function Reglages({ user, nbColis, onColis, estLivreur }) {
  return (
    <div className="page-etroite reglages">
      <h1>Réglages</h1>
      <div className="carte reglages-bloc">
        <span className="reglages-titre">Mon compte</span>
        <div className="reglages-ligne"><Icone nom="personne" taille={18} /><span>{user.email}</span></div>
      </div>
      <ActiverNotifs texte="Pour suivre tes commandes et tes envois." toujours />
      <Installer toujours />

      <div className="carte reglages-bloc">
        <span className="reglages-titre">Plus de services</span>
        <button className="reglages-service" onClick={onColis}>
          <span className="reglages-service-icone"><Icone nom="colis" taille={24} /></span>
          <span className="reglages-service-texte">
            <b>Envoyer un colis <span className="badge">Nouveau</span></b>
            <small>Un livreur BeeCook récupère ton colis et le livre près de chez toi.</small>
          </span>
          {nbColis > 0 && <span className="reglages-compteur">{nbColis}</span>}
          <Icone nom="suivant" taille={18} />
        </button>
        <a className="reglages-service" href="./livreur/">
          <span className="reglages-service-icone"><Icone nom="scooter" taille={24} /></span>
          <span className="reglages-service-texte">
            <b>{estLivreur ? 'Mon appli livreur' : 'Devenir livreur'}</b>
            <small>{estLivreur ? 'Tes courses, tes gains, ton dossier.' : 'Livre des plats et des colis près de chez toi.'}</small>
          </span>
          <Icone nom="suivant" taille={18} />
        </a>
      </div>

      <button className="btn clair" onClick={() => supabase.auth.signOut()}>Déconnexion</button>
      <p className="muted" style={{ textAlign: 'center' }}>BeeCook v{__VERSION__} · une question : <a href="mailto:contact@beecook.fr" style={{ color: 'inherit' }}>contact@beecook.fr</a></p>
      <LiensLegaux />
    </div>
  )
}
