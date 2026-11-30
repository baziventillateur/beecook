import { useState } from 'react'

// Listes courtes par défaut, puis « Tout voir ».
export function Liste({ titre, elements, nb = 5, rendu, vide, large }) {
  const [tout, setTout] = useState(false)
  const visibles = tout ? elements : elements.slice(0, nb)
  return (
    <div className="carte" style={large ? { gridColumn: '1 / -1' } : undefined}>
      <h2 style={{ marginTop: 0 }}>{titre} <span className="muted">({elements.length})</span></h2>
      {elements.length === 0 && <p className="muted">{vide}</p>}
      <div className="liste">{visibles.map(rendu)}</div>
      {elements.length > nb && (
        <button className="lien" style={{ marginTop: 6 }} onClick={() => setTout(!tout)}>
          {tout ? 'Réduire' : `Tout voir (${elements.length})`}
        </button>
      )}
    </div>
  )
}

export function euroAdmin(cents) {
  return ((cents || 0) / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
}

export function Kpi({ nom, valeur, sombre, aide }) {
  return (
    <div className={`kpi ${sombre ? 'sombre' : ''}`} title={aide}>
      <div className="valeur">{valeur ?? '–'}</div>
      <div className="nom">{nom}{aide ? ' ⓘ' : ''}</div>
    </div>
  )
}
