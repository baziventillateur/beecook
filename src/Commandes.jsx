import { useEffect, useState } from 'react'
import { supabase, euros, dateFr, messageErreur } from './supabase.js'

const STATUTS = {
  en_attente: ['En attente', 'gris'],
  payee: ['Payée', ''],
  prete: ['Prête', 'vert'],
  livree: ['Remise', 'vert'],
  annulee: ['Annulée', 'rouge'],
}

function Statut({ s }) {
  const [texte, couleur] = STATUTS[s] || [s, 'gris']
  return <span className={`badge ${couleur}`}>{texte}</span>
}

export default function Commandes({ user, estCuisiniere }) {
  const [miennes, setMiennes] = useState(null)
  const [recues, setRecues] = useState(null)
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    const champs = 'id, date_retrait, mode, statut, quantite, total_cents, created_at, plats(nom), cuisinieres(nom)'
    supabase.from('commandes').select(champs).eq('client_id', user.id).order('date_retrait', { ascending: false }).limit(50)
      .then(({ data, error }) => { if (error) setErreur(messageErreur(error)); setMiennes(data || []) })
    if (estCuisiniere) {
      supabase.from('commandes').select(champs).eq('cuisiniere_id', user.id).order('date_retrait', { ascending: true }).limit(100)
        .then(({ data }) => setRecues(data || []))
    }
  }, [user.id, estCuisiniere])

  return (
    <>
      <h1>Commandes</h1>
      {erreur && <div className="bandeau alerte">{erreur}</div>}

      {estCuisiniere && (
        <div className="carte">
          <h2 style={{ marginTop: 0 }}>Reçues (à préparer)</h2>
          {recues === null && <p className="muted">Chargement…</p>}
          {recues?.length === 0 && <p className="muted">Aucune commande reçue pour l’instant.</p>}
          <div className="liste">
            {recues?.map((c) => (
              <div key={c.id} className="rang">
                <div><b>{c.quantite} × {c.plats?.nom}</b><div className="muted">{dateFr(c.date_retrait)} · {c.mode === 'retrait' ? 'Retrait' : 'Livraison'}</div></div>
                <Statut s={c.statut} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="carte">
        <h2 style={{ marginTop: 0 }}>Mes commandes</h2>
        {miennes === null && <p className="muted">Chargement…</p>}
        {miennes?.length === 0 && <p className="muted">Tu n’as pas encore commandé.</p>}
        <div className="liste">
          {miennes?.map((c) => (
            <div key={c.id} className="rang">
              <div>
                <b>{c.quantite} × {c.plats?.nom}</b>
                <div className="muted">{c.cuisinieres?.nom} · {dateFr(c.date_retrait)} · {euros(c.total_cents)}</div>
              </div>
              <Statut s={c.statut} />
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
