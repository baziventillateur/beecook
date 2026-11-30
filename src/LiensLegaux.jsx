import { RACINE } from './chemins.js'

// Liens vers les pages légales (pages fixes, en français), en bas des réglages et des pages publiques.
export default function LiensLegaux({ textes = {} }) {
  const x = { conditions: 'Conditions générales', confidentialite: 'Confidentialité', mentions: 'Mentions légales', ...textes }
  return (
    <nav className="liens-legaux" aria-label={x.mentions}>
      <a href={`${RACINE}conditions/`} target="_blank" rel="noopener">{x.conditions}</a>
      <a href={`${RACINE}confidentialite/`} target="_blank" rel="noopener">{x.confidentialite}</a>
      <a href={`${RACINE}mentions-legales/`} target="_blank" rel="noopener">{x.mentions}</a>
    </nav>
  )
}
