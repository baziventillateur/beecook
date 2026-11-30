import { useEffect, useState } from 'react'
import { supabase, messageErreur } from './supabase.js'
import { useLangue } from './langue.jsx'
import Icone from './IconesLivreur.jsx'

// Pièces de l'appli livreur (livreur/) : courses proposées, courses en cours, courses livrées.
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

// Une course proposée : zone de départ, zone d'arrivée, heure, montant.
export function CourseProposee({ c, occupe, onAccepter }) {
  const { t, euros, date, heure, heureTexte } = useLangue()
  return (
    <div className="carte course">
      <div className="course-haut">
        <div>
          <b>{date(c.date_livraison)}</b>
          <div className="muted"><Icone nom="horloge" taille={13} /> {t('course_horaires', { retrait: heure(c.retrait_at), livraison: heureTexte(c.heure) })}</div>
        </div>
        <span className="montant">{euros(c.prix_cents)}</span>
      </div>
      <div className="trajet">
        <div><span className="pastille" />{c.cp_retrait} {c.ville_retrait}<span className="muted"> · {t('chez_cuisiniere')}</span></div>
        <div><span className="pastille arrivee" />{c.code_postal} {c.ville}<span className="muted"> · {t('chez_client')}</span></div>
      </div>
      <div className="course-bas">
        <span className="muted">{c.quantite} × {c.plat}</span>
        <button className="btn" disabled={occupe === c.commande_id} onClick={onAccepter}>{t('accepter')}</button>
      </div>
    </div>
  )
}

// Une course acceptée : les deux adresses complètes, les appels, les étapes.
export function CourseEnCours({ c, occupe, agir }) {
  const { t, euros, date, heure, heureTexte } = useLangue()
  const depart = `${c.adresse_retrait}, ${c.cp_retrait} ${c.ville_retrait}`
  const arrivee = `${c.adresse}, ${c.code_postal} ${c.ville}`
  const recuperee = c.statut === 'recuperee'
  return (
    <div className="carte course">
      <div className="course-haut">
        <div>
          <b>{date(c.date_livraison)} · {c.quantite} × {c.plat}</b>
          <div className="muted">{recuperee ? t('vers_client') : t('a_recuperer')}</div>
        </div>
        <span className="montant">{euros(c.remuneration_cents)}</span>
      </div>
      <div className="trajet">
        <div className={recuperee ? 'fait' : ''}>
          <span className="pastille" />
          <b>{c.cuisiniere}</b> · {heure(c.retrait_at)} {c.commande_statut === 'prete' && !recuperee && <span className="badge vert">{t('plat_pret')}</span>}
          <div className="muted"><a href={carte(depart)} target="_blank" rel="noreferrer">{depart}</a>{c.complement_retrait ? ` · ${c.complement_retrait}` : ''}</div>
          {c.tel_cuisiniere && <a className="lien" href={`tel:${c.tel_cuisiniere}`}>{t('appeler_cuisiniere')}</a>}
        </div>
        <div>
          <span className="pastille arrivee" />
          <b>{c.prenom}</b> · {heureTexte(c.heure)}
          <div className="muted"><a href={carte(arrivee)} target="_blank" rel="noreferrer">{arrivee}</a>{c.complement ? ` · ${c.complement}` : ''}</div>
          <a className="lien" href={`tel:${c.telephone}`}>{t('appeler_client')}</a>
        </div>
      </div>
      <div className="course-bas">
        {c.statut === 'acceptee' ? (
          <>
            <button className="lien" disabled={occupe === c.commande_id} onClick={() => agir('livreur_desister', { p_commande: c.commande_id }, t('confirmer_desister'))}>{t('me_desister')}</button>
            <button className="btn" disabled={occupe === c.commande_id} onClick={() => agir('livreur_etape', { p_commande: c.commande_id, p_etape: 'recuperee' })}>{t('j_ai_recupere')}</button>
          </>
        ) : (
          <button className="btn miel" style={{ marginInlineStart: 'auto' }} disabled={occupe === c.commande_id} onClick={() => agir('livreur_etape', { p_commande: c.commande_id, p_etape: 'livree' }, t('confirmer_livre'))}>{t('livre_au_client')}</button>
        )}
      </div>
    </div>
  )
}

export function ListeFaites({ faites }) {
  const { t, euros, date } = useLangue()
  const [toutes, setToutes] = useState(false)
  const visibles = toutes ? faites : faites.slice(0, 5)
  return (
    <div className="carte">
      <h2 style={{ marginTop: 0 }}>{t('courses_livrees')} <span className="muted">({faites.length})</span></h2>
      {faites.length === 0 && <p className="muted">{t('courses_livrees_vide')}</p>}
      <div className="liste">
        {visibles.map((c) => (
          <div key={c.commande_id} className="rang">
            <span>{date(c.date_livraison)} · {c.plat} · {c.ville}</span>
            <span className="badge vert">{euros(c.remuneration_cents)}</span>
          </div>
        ))}
      </div>
      {faites.length > 5 && <button className="lien" onClick={() => setToutes(!toutes)}>{toutes ? t('reduire') : `${t('tout_voir')} (${faites.length})`}</button>}
    </div>
  )
}
