import Icone from './IconesLivreur.jsx'

// Instructions pour arriver (interphone, portail, étage…). Elles ne sont montrées qu'une fois la course payée et acceptée.
export const EXEMPLE_INSTRUCTIONS = 'Ex. : interphone « Benali », portail rouge, 2e étage à gauche'

export function ChampInstructions({ valeur, onChange, titre = 'Pour trouver l’entrée (facultatif)', aide, placeholder = EXEMPLE_INSTRUCTIONS }) {
  return (
    <label className="champ">
      <span>{titre}</span>
      <textarea className="champ-instructions" rows={2} maxLength={300} value={valeur} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      {aide && <small className="muted">{aide}</small>}
    </label>
  )
}

// Encadré lu par le livreur (ou le client qui vient chercher son plat). « actif » : c'est la prochaine adresse.
export function BoiteInstructions({ texte, titre, actif }) {
  if (!texte) return null
  return (
    <div className={`instructions ${actif ? 'actif' : ''}`}>
      <Icone nom="maison" taille={16} />
      <div>
        <b>{titre}</b>
        <p dir="auto">{texte}</p>
      </div>
    </div>
  )
}
