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
  const [occupe, setOccupe] = useState(null)
  const [toutesRecues, setToutesRecues] = useState(false)

  const champs = 'id, date_retrait, mode, statut, quantite, total_cents, created_at, plats(nom), cuisinieres(nom)'

  function charger() {
    supabase.from('commandes').select(champs).eq('client_id', user.id).order('date_retrait', { ascending: false }).limit(50)
      .then(({ data, error }) => { if (error) setErreur(messageErreur(error)); setMiennes(data || []) })
    if (estCuisiniere) {
      supabase.from('commandes').select(champs).eq('cuisiniere_id', user.id).order('date_retrait', { ascending: true }).limit(200)
        .then(({ data }) => setRecues(data || []))
    }
  }
  useEffect(charger, [user.id, estCuisiniere])

  async function changer(c, statut) {
    if (statut === 'annulee' && !window.confirm('Annuler cette commande ?')) return
    setOccupe(c.id)
    setErreur('')
    const { error } = await supabase.rpc('commande_statut', { p_id: c.id, p_statut: statut })
    setOccupe(null)
    if (error) return setErreur(messageErreur(error))
    charger()
  }

  // À préparer d'abord ; les commandes terminées passent derrière « Tout voir ».
  const aTraiter = (recues || []).filter((c) => ['en_attente', 'payee', 'prete'].includes(c.statut))
  const terminees = (recues || []).filter((c) => !['en_attente', 'payee', 'prete'].includes(c.statut))

  return (
    <>
      <h1>Commandes</h1>
      {erreur && <div className="bandeau alerte">{erreur}</div>}

      {estCuisiniere && (
        <div className="carte">
          <h2 style={{ marginTop: 0 }}>Reçues · à préparer <span className="muted">({aTraiter.length})</span></h2>
          {recues === null && <p className="muted">Chargement…</p>}
          {recues && aTraiter.length === 0 && <p className="muted">Aucune commande à préparer.</p>}
          <div className="liste">
            {aTraiter.map((c) => (
              <div key={c.id} className="rang">
                <div>
                  <b>{c.quantite} × {c.plats?.nom}</b>
                  <div className="muted">{dateFr(c.date_retrait)} · {c.mode === 'retrait' ? 'Retrait' : 'Livraison'} · {euros(c.total_cents)}</div>
                </div>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  {c.statut === 'prete'
                    ? <button className="btn petit" disabled={occupe === c.id} onClick={() => changer(c, 'livree')}>Remise</button>
                    : <button className="btn petit" disabled={occupe === c.id} onClick={() => changer(c, 'prete')}>Prête</button>}
                  <button className="lien" disabled={occupe === c.id} onClick={() => changer(c, 'annulee')}>Annuler</button>
                </div>
              </div>
            ))}
          </div>
          {terminees.length > 0 && (
            <>
              <button className="lien" style={{ marginTop: 6 }} onClick={() => setToutesRecues(!toutesRecues)}>
                {toutesRecues ? 'Masquer les terminées' : `Voir les terminées (${terminees.length})`}
              </button>
              {toutesRecues && (
                <div className="liste">
                  {terminees.map((c) => (
                    <div key={c.id} className="rang">
                      <div><b>{c.quantite} × {c.plats?.nom}</b><div className="muted">{dateFr(c.date_retrait)}</div></div>
                      <Statut s={c.statut} />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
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
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <Statut s={c.statut} />
                {c.statut === 'en_attente' && (
                  <button className="lien" disabled={occupe === c.id} onClick={() => changer(c, 'annulee')}>Annuler</button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
