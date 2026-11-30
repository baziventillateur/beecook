import { useEffect, useState } from 'react'
import { supabase, euros, dateFr, messageErreur, heureDe, heureCourte } from './supabase.js'

// Pièces de l'appli livreur (livreur/) : profil, courses proposées, courses en cours, gains.
export const VEHICULES = [['velo', 'Vélo'], ['scooter', 'Scooter'], ['voiture', 'Voiture'], ['pied', 'À pied']]

const carte = (texte) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(texte)}`

// Données du livreur (rechargées toutes les 30 s et au retour sur l'appli) et actions sur les courses.
export function useCourses() {
  const [donnees, setDonnees] = useState(undefined)
  const [occupe, setOccupe] = useState(null)
  const [erreur, setErreur] = useState('')

  function charger() {
    return supabase.rpc('livreur_courses').then(({ data, error }) => {
      if (error) setErreur(messageErreur(error))
      setDonnees(data || null)
    })
  }
  useEffect(() => {
    charger()
    const minuteur = setInterval(charger, 30 * 1000)
    const vu = () => { if (document.visibilityState === 'visible') charger() }
    document.addEventListener('visibilitychange', vu)
    return () => { clearInterval(minuteur); document.removeEventListener('visibilitychange', vu) }
  }, [])

  async function agir(nom, params, confirmation) {
    if (confirmation && !window.confirm(confirmation)) return false
    setOccupe(params.p_commande || nom)
    setErreur('')
    const { error } = await supabase.rpc(nom, params)
    setOccupe(null)
    if (error) setErreur(messageErreur(error))
    await charger()
    return !error
  }

  return { donnees, charger, agir, occupe, erreur }
}

export function ProfilLivreur({ livreur, onFait, bouton }) {
  const [f, setF] = useState({ nom: livreur?.nom || '', telephone: livreur?.telephone || '', ville: livreur?.ville || '', vehicule: livreur?.vehicule || 'velo' })
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const [ok, setOk] = useState(false)
  async function envoyer() {
    setOccupe(true)
    setErreur('')
    setOk(false)
    const { error } = await supabase.rpc('livreur_enregistrer', { p_nom: f.nom, p_telephone: f.telephone, p_ville: f.ville, p_vehicule: f.vehicule })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    setOk(true)
    onFait?.()
  }
  const champ = (cle) => (e) => setF({ ...f, [cle]: e.target.value })
  return (
    <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label className="champ"><span>Prénom et nom</span><input value={f.nom} onChange={champ('nom')} autoComplete="name" /></label>
      <div className="ligne">
        <label className="champ"><span>Téléphone</span><input value={f.telephone} onChange={champ('telephone')} inputMode="tel" autoComplete="tel" placeholder="06…" /></label>
        <label className="champ"><span>Ville ou secteur</span><input value={f.ville} onChange={champ('ville')} placeholder="Argenteuil" /></label>
      </div>
      <div className="champ">
        <span>Je me déplace</span>
        <div className="segments" style={{ boxShadow: 'none' }}>
          {VEHICULES.map(([v, t]) => (
            <button key={v} type="button" className={f.vehicule === v ? 'actif' : ''} aria-pressed={f.vehicule === v} onClick={() => setF({ ...f, vehicule: v })}>{t}</button>
          ))}
        </div>
      </div>
      <p className="muted">Ton numéro est donné à la cuisinière et au client seulement pour les courses que tu acceptes.</p>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {ok && livreur && <div className="bandeau info">Profil enregistré.</div>}
      <button className="btn" disabled={occupe || f.nom.trim().length < 2 || f.telephone.trim().length < 10} onClick={envoyer}>
        {occupe ? 'Envoi…' : bouton || (livreur ? 'Enregistrer' : 'Envoyer ma candidature')}
      </button>
    </div>
  )
}

// Une course proposée : zone de départ, zone d'arrivée, heure, montant.
export function CourseProposee({ c, occupe, onAccepter }) {
  return (
    <div className="carte course">
      <div className="course-haut">
        <div>
          <b>{dateFr(c.date_livraison)}</b>
          <div className="muted">Passage vers {heureDe(c.retrait_at)} · livraison vers {heureCourte(String(c.heure).slice(0, 5))}</div>
        </div>
        <span className="montant">{euros(c.prix_cents)}</span>
      </div>
      <div className="trajet">
        <div><span className="pastille" />{c.cp_retrait} {c.ville_retrait}<span className="muted"> · chez la cuisinière</span></div>
        <div><span className="pastille arrivee" />{c.code_postal} {c.ville}<span className="muted"> · chez le client</span></div>
      </div>
      <div className="course-bas">
        <span className="muted">{c.quantite} × {c.plat}</span>
        <button className="btn petit" disabled={occupe === c.commande_id} onClick={onAccepter}>Accepter</button>
      </div>
    </div>
  )
}

// Une course acceptée : les deux adresses complètes, les appels, les étapes.
export function CourseEnCours({ c, occupe, agir }) {
  const depart = `${c.adresse_retrait}, ${c.cp_retrait} ${c.ville_retrait}`
  const arrivee = `${c.adresse}, ${c.code_postal} ${c.ville}`
  const recuperee = c.statut === 'recuperee'
  return (
    <div className="carte course">
      <div className="course-haut">
        <div>
          <b>{dateFr(c.date_livraison)} · {c.quantite} × {c.plat}</b>
          <div className="muted">{recuperee ? 'En route vers le client' : 'À récupérer chez la cuisinière'}</div>
        </div>
        <span className="montant">{euros(c.remuneration_cents)}</span>
      </div>
      <div className="trajet">
        <div className={recuperee ? 'fait' : ''}>
          <span className="pastille" />
          <b>{c.cuisiniere}</b> vers {heureDe(c.retrait_at)} {c.commande_statut === 'prete' && !recuperee && <span className="badge vert">Plat prêt</span>}
          <div className="muted"><a href={carte(depart)} target="_blank" rel="noreferrer">{depart}</a>{c.complement_retrait ? ` · ${c.complement_retrait}` : ''}</div>
          {c.tel_cuisiniere && <a className="lien" href={`tel:${c.tel_cuisiniere}`}>Appeler la cuisinière</a>}
        </div>
        <div>
          <span className="pastille arrivee" />
          <b>{c.prenom}</b> vers {heureCourte(String(c.heure).slice(0, 5))}
          <div className="muted"><a href={carte(arrivee)} target="_blank" rel="noreferrer">{arrivee}</a>{c.complement ? ` · ${c.complement}` : ''}</div>
          <a className="lien" href={`tel:${c.telephone}`}>Appeler le client</a>
        </div>
      </div>
      <div className="course-bas">
        {c.statut === 'acceptee' ? (
          <>
            <button className="lien" disabled={occupe === c.commande_id} onClick={() => agir('livreur_desister', { p_commande: c.commande_id }, 'Te désister de cette course ? Elle sera proposée à quelqu’un d’autre.')}>Me désister</button>
            <button className="btn" disabled={occupe === c.commande_id} onClick={() => agir('livreur_etape', { p_commande: c.commande_id, p_etape: 'recuperee' })}>J’ai récupéré le plat</button>
          </>
        ) : (
          <button className="btn miel" style={{ marginLeft: 'auto' }} disabled={occupe === c.commande_id} onClick={() => agir('livreur_etape', { p_commande: c.commande_id, p_etape: 'livree' }, 'Confirmer que le plat a bien été remis au client ?')}>Livré au client</button>
        )}
      </div>
    </div>
  )
}

export function ListeFaites({ faites }) {
  const [toutes, setToutes] = useState(false)
  const visibles = toutes ? faites : faites.slice(0, 5)
  return (
    <div className="carte">
      <h2 style={{ marginTop: 0 }}>Courses livrées <span className="muted">({faites.length})</span></h2>
      {faites.length === 0 && <p className="muted">Tes courses livrées s’afficheront ici.</p>}
      <div className="liste">
        {visibles.map((c) => (
          <div key={c.commande_id} className="rang">
            <span>{dateFr(c.date_livraison)} · {c.plat} · {c.ville}</span>
            <span className="badge vert">{euros(c.remuneration_cents)}</span>
          </div>
        ))}
      </div>
      {faites.length > 5 && <button className="lien" onClick={() => setToutes(!toutes)}>{toutes ? 'Réduire' : `Tout voir (${faites.length})`}</button>}
    </div>
  )
}
