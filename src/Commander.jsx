import { useEffect, useState } from 'react'
import { supabase, photoUrl, euros, dateFr, messageErreur, premierJourPossible, heureCourte } from './supabase.js'
import { PhotoPlat } from './Assiette.jsx'
import { DerniersAvis } from './Avis.jsx'

export default function Commander({ plat, user, onRetour, onFait }) {
  const premier = premierJourPossible(plat.heure_limite)
  const [date, setDate] = useState(premier)
  const [quantite, setQuantite] = useState(1)
  const [mode, setMode] = useState('retrait')
  const [restantes, setRestantes] = useState(null)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    setRestantes(null)
    if (!plat.portions_max_jour || !date) return
    supabase.rpc('portions_restantes', { p_plat: plat.id, p_date: date }).then(({ data }) => {
      setRestantes(typeof data === 'number' ? data : null)
      if (typeof data === 'number') setQuantite((q) => Math.max(1, Math.min(q, data)))
    })
  }, [date, plat.id, plat.portions_max_jour])

  const maxQ = restantes === null ? 10 : Math.min(10, restantes)
  const complet = restantes === 0

  async function confirmer() {
    setOccupe(true)
    setErreur('')
    // Le prix, la cuisinière, l'heure limite et les portions sont contrôlés par la base.
    const { error } = await supabase.from('commandes').insert({
      plat_id: plat.id,
      cuisiniere_id: plat.cuisiniere_id,
      client_id: user.id,
      date_retrait: date,
      mode,
      quantite,
      total_cents: 0,
    })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    onFait()
  }

  return (
    <>
      <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={onRetour}>‹ Retour aux plats</button>
      <div className="photo-grande"><PhotoPlat url={photoUrl(plat.photo_path)} nom={plat.nom} /></div>
      <div>
        <h1>{plat.nom}</h1>
        <p className="muted">{plat.cuisinieres?.nom}{plat.cuisinieres?.ville ? ` · ${plat.cuisinieres.ville}` : ''}</p>
      </div>
      {plat.description && <p style={{ margin: 0, fontSize: 13 }}>{plat.description}</p>}
      <div className="carte" style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 3 }}>
        {plat.ingredients && <div><b>Ingrédients :</b> {plat.ingredients}</div>}
        <div><b>Allergènes :</b> {plat.allergenes || 'aucun déclaré'}</div>
        <div className="muted">Commandes jusqu’à {heureCourte(plat.heure_limite)} la veille.</div>
      </div>
      <DerniersAvis platId={plat.id} />

      <div className="ligne">
        <label className="champ">
          <span>Pour le</span>
          <input type="date" min={premier} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="champ">
          <span>Portions</span>
          <select value={quantite} disabled={complet} onChange={(e) => setQuantite(Number(e.target.value))}>
            {Array.from({ length: Math.max(1, maxQ) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      {restantes !== null && (
        complet
          ? <div className="bandeau alerte">Complet ce jour-là. Choisis une autre date.</div>
          : <p className="muted">Il reste {restantes} portion{restantes > 1 ? 's' : ''} pour ce jour.</p>
      )}

      <h2>Comment tu récupères ton plat ?</h2>
      <label className={`choix ${mode === 'retrait' ? 'actif' : ''}`}>
        <input type="radio" name="mode" checked={mode === 'retrait'} onChange={() => setMode('retrait')} />
        <div>
          <b>Retrait chez la cuisinière · sans frais</b>
          <div className="muted" style={{ color: 'inherit' }}>Vous convenez de l’adresse et de l’heure par message.</div>
        </div>
      </label>
      <label className="choix off">
        <input type="radio" name="mode" disabled />
        <div>
          <b>Livraison</b> <span className="badge gris">Bientôt</span>
          <div className="muted">La livraison par coursier arrive prochainement.</div>
        </div>
      </label>

      <div className="carte" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>{quantite} × {euros(plat.prix_cents)} · {dateFr(date)}</span>
        <span className="prix">{euros(plat.prix_cents * quantite)}</span>
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <button className="btn large" disabled={occupe || complet || !date || date < premier} onClick={confirmer}>{occupe ? 'Envoi…' : 'Confirmer la commande'}</button>
      <p className="muted">Le paiement en ligne n’est pas encore branché : ta commande est enregistrée « en attente ».</p>
    </>
  )
}
