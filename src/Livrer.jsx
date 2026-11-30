import { useEffect, useState } from 'react'
import { supabase, euros, dateFr, messageErreur, heureDe, heureCourte } from './supabase.js'
import ActiverNotifs from './ActiverNotifs.jsx'

const VEHICULES = [['velo', 'Vélo'], ['scooter', 'Scooter'], ['voiture', 'Voiture'], ['pied', 'À pied']]

const carte = (texte) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(texte)}`

function Inscription({ livreur, onFait }) {
  const [f, setF] = useState({ nom: livreur?.nom || '', telephone: livreur?.telephone || '', ville: livreur?.ville || '', vehicule: livreur?.vehicule || 'velo' })
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  async function envoyer() {
    setOccupe(true)
    setErreur('')
    const { error } = await supabase.rpc('livreur_enregistrer', { p_nom: f.nom, p_telephone: f.telephone, p_ville: f.ville, p_vehicule: f.vehicule })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    onFait()
  }
  const champ = (cle) => (e) => setF({ ...f, [cle]: e.target.value })
  return (
    <div className="page-etroite">
      {!livreur && (
        <div>
          <h1>Livre pour BeeCook</h1>
          <p className="muted">Les courses sont proposées d’abord aux livreurs BeeCook, avant tout coursier extérieur. Tu choisis celles qui t’arrangent, près de chez toi.</p>
        </div>
      )}
      <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label className="champ"><span>Prénom et nom</span><input value={f.nom} onChange={champ('nom')} autoComplete="name" /></label>
        <div className="ligne">
          <label className="champ"><span>Téléphone</span><input value={f.telephone} onChange={champ('telephone')} inputMode="tel" placeholder="06…" /></label>
          <label className="champ"><span>Ville ou secteur</span><input value={f.ville} onChange={champ('ville')} placeholder="Argenteuil" /></label>
        </div>
        <label className="champ">
          <span>Je me déplace</span>
          <select value={f.vehicule} onChange={champ('vehicule')}>{VEHICULES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        </label>
        {erreur && <div className="bandeau alerte">{erreur}</div>}
        <button className="btn" disabled={occupe || f.nom.trim().length < 2 || f.telephone.trim().length < 10} onClick={envoyer}>
          {occupe ? 'Envoi…' : livreur ? 'Enregistrer' : 'Envoyer ma candidature'}
        </button>
      </div>
    </div>
  )
}

export default function Livrer() {
  const [donnees, setDonnees] = useState(undefined)
  const [edition, setEdition] = useState(false)
  const [occupe, setOccupe] = useState(null)
  const [erreur, setErreur] = useState('')
  const [toutes, setToutes] = useState(false)

  function charger() {
    supabase.rpc('livreur_courses').then(({ data, error }) => {
      if (error) setErreur(messageErreur(error))
      setDonnees(data || null)
    })
  }
  useEffect(() => {
    charger()
    const minuteur = setInterval(charger, 30 * 1000)
    return () => clearInterval(minuteur)
  }, [])

  async function agir(nom, params, confirmation) {
    if (confirmation && !window.confirm(confirmation)) return
    setOccupe(params.p_commande || nom)
    setErreur('')
    const { error } = await supabase.rpc(nom, params)
    setOccupe(null)
    if (error) setErreur(messageErreur(error))
    charger()
  }

  if (donnees === undefined) return <p className="muted">Chargement…</p>
  if (!donnees || edition) return <Inscription livreur={donnees?.livreur} onFait={() => { setEdition(false); charger() }} />

  const v = donnees.livreur
  const faites = toutes ? donnees.faites : donnees.faites.slice(0, 3)

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <p className="muted">Bonjour {v.nom}</p>
          <h1>Mes courses</h1>
        </div>
        <button className="lien" onClick={() => setEdition(true)}>Mon profil</button>
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {v.statut === 'en_verification' && <div className="bandeau info"><b>Candidature reçue ✓</b> L’équipe BeeCook te valide rapidement, puis tu pourras prendre des courses.</div>}
      {v.statut === 'suspendu' && <div className="bandeau alerte">Ton profil de livreur est suspendu. Contacte l’équipe BeeCook.</div>}

      {v.statut === 'valide' && (
        <>
          <div className="carte" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <label className="interrupteur" style={{ fontSize: 13 }}>
              <input type="checkbox" checked={v.disponible} disabled={occupe === 'livreur_disponible'}
                onChange={(e) => agir('livreur_disponible', { p_disponible: e.target.checked })} />
              {v.disponible ? 'Disponible : je reçois les courses' : 'Indisponible'}
            </label>
            <span className="badge vert">{euros(donnees.gains_cents)} gagnés</span>
          </div>
          <ActiverNotifs texte="Pour être prévenu(e) de chaque nouvelle course." />

          {donnees.miennes.length > 0 && <h2>À livrer</h2>}
          <div className="grille-2">
          {donnees.miennes.map((c) => {
            const depart = `${c.adresse_retrait}, ${c.cp_retrait} ${c.ville_retrait}`
            const arrivee = `${c.adresse}, ${c.code_postal} ${c.ville}`
            return (
              <div key={c.commande_id} className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <b>{dateFr(c.date_livraison)} · {c.quantite} × {c.plat}</b>
                  <span className="badge vert">{euros(c.remuneration_cents)}</span>
                </div>
                <div>
                  <b>1. Chez {c.cuisiniere}</b> vers {heureDe(c.retrait_at)} {c.commande_statut === 'prete' && <span className="badge vert">Prêt</span>}
                  <div className="muted"><a href={carte(depart)} target="_blank" rel="noreferrer">{depart}</a>{c.complement_retrait ? ` · ${c.complement_retrait}` : ''} · <a href={`tel:${c.tel_cuisiniere}`}>Appeler</a></div>
                </div>
                <div>
                  <b>2. Chez {c.prenom}</b> vers {heureCourte(String(c.heure).slice(0, 5))}
                  <div className="muted"><a href={carte(arrivee)} target="_blank" rel="noreferrer">{arrivee}</a>{c.complement ? ` · ${c.complement}` : ''} · <a href={`tel:${c.telephone}`}>Appeler</a></div>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end' }}>
                  {c.statut === 'acceptee' && (
                    <>
                      <button className="lien" disabled={occupe === c.commande_id} onClick={() => agir('livreur_desister', { p_commande: c.commande_id }, 'Te désister de cette course ? Elle sera proposée à quelqu’un d’autre.')}>Me désister</button>
                      <button className="btn petit" disabled={occupe === c.commande_id} onClick={() => agir('livreur_etape', { p_commande: c.commande_id, p_etape: 'recuperee' })}>Plat récupéré</button>
                    </>
                  )}
                  {c.statut === 'recuperee' && (
                    <button className="btn petit" disabled={occupe === c.commande_id} onClick={() => agir('livreur_etape', { p_commande: c.commande_id, p_etape: 'livree' }, 'Confirmer que le plat a bien été remis au client ?')}>Livré au client</button>
                  )}
                </div>
              </div>
            )
          })}
          </div>

          <div className="colonnes">
          <div className="carte">
            <h2 style={{ marginTop: 0 }}>Courses proposées <span className="muted">({donnees.proposees.length})</span></h2>
            {donnees.proposees.length === 0 && <p className="muted">Pas de course pour l’instant. Reste disponible : tu seras prévenu(e).</p>}
            <div className="liste">
              {donnees.proposees.map((c) => (
                <div key={c.commande_id} className="rang">
                  <div>
                    <b>{dateFr(c.date_livraison)} · passage vers {heureDe(c.retrait_at)}</b>
                    <div className="muted">{c.cp_retrait} {c.ville_retrait} → {c.code_postal} {c.ville} · {c.quantite} × {c.plat}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span className="prix">{euros(c.prix_cents)}</span>
                    <button className="btn petit" disabled={occupe === c.commande_id} onClick={() => agir('livreur_accepter', { p_commande: c.commande_id })}>Accepter</button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {donnees.faites.length > 0 && (
            <div className="carte">
              <h2 style={{ marginTop: 0 }}>Livrées <span className="muted">({donnees.faites.length})</span></h2>
              <div className="liste">
                {faites.map((c) => (
                  <div key={c.commande_id} className="rang">
                    <span>{dateFr(c.date_livraison)} · {c.plat} · {c.ville}</span>
                    <span className="badge vert">{euros(c.remuneration_cents)}</span>
                  </div>
                ))}
              </div>
              {donnees.faites.length > 3 && <button className="lien" onClick={() => setToutes(!toutes)}>{toutes ? 'Réduire' : `Tout voir (${donnees.faites.length})`}</button>}
            </div>
          )}
          </div>
        </>
      )}
    </>
  )
}
