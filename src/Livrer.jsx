import { useEffect, useState } from 'react'
import { supabase, messageErreur } from './supabase.js'
import { useLangue } from './langue.jsx'
import Icone from './IconesLivreur.jsx'
import { BoiteInstructions } from './Instructions.jsx'
import { lireCache, ecrireCache, erreurReseau, agirSur } from './resilience.js'

// Pièces de l'appli livreur (livreur/) : courses proposées, courses en cours, courses livrées.
const carte = (texte) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(texte)}`

// Données du livreur (rechargées toutes les 30 s, au retour sur l'appli et au retour du réseau) et actions sur les courses.
// Garde-fou : la dernière version reçue est gardée sur le téléphone ; si l'appli plante ou se ferme, elle se rouvre
// directement dessus, même sans réseau. Une coupure de réseau ne vide jamais l'écran.
export function useCourses(userId) {
  const cle = `beecook-livreur-donnees-${userId}`
  const [donnees, setDonnees] = useState(() => lireCache(cle) ?? undefined)
  const [horsLigne, setHorsLigne] = useState(false)
  const [occupe, setOccupe] = useState(null)
  const [erreur, setErreur] = useState('')
  const [info, setInfo] = useState('')

  // Courses de repas et colis à livrer, chargés ensemble.
  function charger() {
    return Promise.all([supabase.rpc('livreur_courses'), supabase.rpc('livreur_colis')])
      .then((x) => x, (e) => [{ error: { message: String(e?.message || e) } }, {}])
      .then(([r, k]) => {
        if (erreurReseau(r.error) || erreurReseau(k.error)) return setHorsLigne(true)
        setHorsLigne(false)
        if (r.error) return setErreur(messageErreur(r.error))
        const d = r.data ? { ...r.data, colis: k.data || { proposes: [], miens: [], faits: [], gains_cents: 0 } } : null
        setDonnees(d)
        ecrireCache(cle, d)
      })
  }
  useEffect(() => {
    charger()
    const minuteur = setInterval(charger, 30 * 1000)
    const vu = () => { if (document.visibilityState === 'visible') charger() }
    document.addEventListener('visibilitychange', vu)
    window.addEventListener('online', charger)
    return () => { clearInterval(minuteur); document.removeEventListener('visibilitychange', vu); window.removeEventListener('online', charger) }
  }, [])

  // Mise à jour immédiate de l'écran (sans attendre le serveur) : utile quand le réseau manque.
  function modifierCourse(id, champs) {
    setDonnees((d) => {
      if (!d) return d
      const n = { ...d, miennes: d.miennes.map((c) => (c.commande_id === id ? { ...c, ...champs } : c)),
        colis: { ...d.colis, miens: d.colis.miens.map((c) => (c.id === id ? { ...c, ...champs } : c)) } }
      ecrireCache(cle, n)
      return n
    })
  }

  // Une action sur une course. Sans réseau, elle est gardée et partira toute seule (on l'affiche déjà faite).
  async function agir(nom, params, confirmation, libelle, optimiste) {
    if (confirmation && !window.confirm(confirmation)) return false
    setOccupe(params.p_commande || params.p_id || nom)
    setErreur('')
    setInfo('')
    const r = await agirSur(nom, params, libelle || nom)
    setOccupe(null)
    if (r.enAttente) {
      if (optimiste) modifierCourse(params.p_commande || params.p_id, optimiste)
      setInfo('attente')
      return true
    }
    if (r.error) setErreur(messageErreur(r.error))
    await charger()
    return !r.error
  }

  // Accepter une course ou un colis : un seul livreur peut l'avoir ; le refus « déjà prise » est un cas normal.
  async function accepter(nom, params) {
    setOccupe(params.p_commande || params.p_id)
    const [{ error }] = await Promise.all([supabase.rpc(nom, params), new Promise((r) => setTimeout(r, 900))])
    setOccupe(null)
    if (erreurReseau(error)) return { etat: 'erreur', message: 'reseau' }
    await charger()
    if (!error) return { etat: 'ok' }
    if (/déjà pris|plus disponible/i.test(error.message || '')) return { etat: 'prise' }
    return { etat: 'erreur', message: messageErreur(error) }
  }

  return { donnees, charger, agir, accepter, modifierCourse, horsLigne, occupe, erreur, info, setInfo }
}

// Durée estimée d'une course (minutes) selon la distance et le véhicule.
const MIN_PAR_KM = { velo: 4, scooter: 2.6, voiture: 3, pied: 12 }
export const dureeCourse = (km, vehicule) => (km == null ? null : Math.max(5, Math.round(Number(km) * (MIN_PAR_KM[vehicule] || 3) + 4)))
const km = (x) => String(x).replace('.', ',')

// Une course proposée : ce qu'il gagne, la distance et la durée, d'où il part (la cuisinière) et où il va.
// L'adresse exacte de la cuisinière n'est donnée qu'une fois la course acceptée.
export function CourseProposee({ c, occupe, onAccepter, vehicule }) {
  const { t, euros, date, heure, heureTexte } = useLangue()
  const minutes = dureeCourse(c.km_course, vehicule)
  return (
    <div className="carte course proposee">
      <div className="course-gain">
        <div><span>{t('tu_gagnes')}</span><b>{euros(c.prix_cents)}</b></div>
        <div className="course-chiffres">
          {minutes && <span><Icone nom="horloge" taille={13} /> {t('environ_min', { n: minutes })}</span>}
          {c.km_course != null && <span>{t('km', { km: km(c.km_course) })}</span>}
        </div>
      </div>
      <div className="trajet">
        {c.km_retrait != null && (
          <div className="toi"><span className="pastille toi" /><b>{t('toi')}</b><span className="muted"> · {t('a_km', { km: km(c.km_retrait) })}</span></div>
        )}
        <div><span className="pastille" /><b>{c.ville_retrait}</b><span className="muted"> · {t('chez_cuisiniere')} · {heure(c.retrait_at)}</span></div>
        <div><span className="pastille arrivee" /><b>{c.ville}</b><span className="muted"> · {t('chez_client')} · {heureTexte(c.heure)}</span></div>
      </div>
      <div className="course-bas">
        <span className="muted">{date(c.date_livraison)} · {c.quantite} × {c.plat}</span>
        <button className="btn vert" disabled={!!occupe} onClick={onAccepter}>{t('accepter')}</button>
      </div>
    </div>
  )
}

// Après « Accepter » : on vérifie que la course est encore libre (un seul livreur peut l'avoir).
export function VerificationCourse({ etat, message, onFermer }) {
  const { t } = useLangue()
  if (!etat) return null
  return (
    <div className="verif-fond" role="dialog" aria-modal="true">
      <div className={`verif-carte ${etat}`}>
        {etat === 'verif' && <span className="verif-rond" />}
        {etat === 'ok' && <span className="verif-icone ok"><Icone nom="check" taille={30} epaisseur={3} /></span>}
        {etat === 'prise' && <span className="verif-icone prise"><Icone nom="croix" taille={28} epaisseur={3} /></span>}
        <b>{etat === 'verif' ? t('verif_titre') : etat === 'ok' ? t('verif_ok_titre') : etat === 'prise' ? t('verif_prise_titre') : t('erreur_titre')}</b>
        <p>{etat === 'verif' ? t('verif_texte') : etat === 'ok' ? t('verif_ok_texte') : etat === 'prise' ? t('verif_prise_texte') : message === 'reseau' ? t('pas_reseau_accepter') : message}</p>
        {etat !== 'verif' && <button className={`btn large ${etat === 'ok' ? 'vert' : ''}`} onClick={onFermer}>{etat === 'ok' ? t('voir_course') : t('ok')}</button>}
      </div>
    </div>
  )
}

// Une course acceptée, en deux étapes : 1. chez la cuisinière (numéro de commande), 2. chez le client (son code).
export function CourseEnCours({ c, occupe, agir, onLivre }) {
  const { t, euros, date, heure, heureTexte } = useLangue()
  const [saisie, setSaisie] = useState(true)
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const depart = `${c.adresse_retrait}, ${c.cp_retrait} ${c.ville_retrait}`
  const arrivee = `${c.adresse}, ${c.code_postal} ${c.ville}`
  const recuperee = c.statut === 'recuperee'
  async function livrer() {
    setEnvoi(true)
    setMessage('')
    const r = await agirSur('livreur_etape', { p_commande: c.commande_id, p_etape: 'livree', p_code: code }, `${t('numero', { n: c.numero })} · ${t('livrer_code')}`)
    setEnvoi(false)
    if (r.enAttente) return setMessage(t('code_attente'))
    const { data, error } = r
    if (error) return setMessage(messageErreur(error))
    if (!data?.ok) {
      setCode('')
      return setMessage(data?.bloque ? t('code_bloque') : `${t('code_client_faux')} ${t('essais_restants', { n: data?.essais_restants ?? 0 })}`)
    }
    onLivre?.(data.gain_cents ?? c.remuneration_cents)
  }
  return (
    <div className="carte course en-cours">
      <div className="course-etape">
        <span className="etapes-points"><i className="fait" /><i className={recuperee ? 'fait' : ''} /></span>
        <span>{t('etape_n', { n: recuperee ? 2 : 1 })}</span>
        <b>{recuperee ? t('etape2_titre') : t('etape1_titre')}</b>
        <span className="montant">{euros(c.remuneration_cents)}</span>
      </div>
      {!recuperee && (
        <div className="numero-commande">
          <span>{t('donne_numero')}</span>
          <b>{t('numero', { n: c.numero })}</b>
          <small>{date(c.date_livraison)} · {c.quantite} × {c.plat}</small>
        </div>
      )}
      <div className="trajet">
        <div className={recuperee ? 'fait' : 'actuel'}>
          <span className="pastille" />
          <b>{c.cuisiniere}</b> · {heure(c.retrait_at)} {c.commande_statut === 'prete' && !recuperee && <span className="badge vert">{t('plat_pret')}</span>}
          <div className="muted"><a href={carte(depart)} target="_blank" rel="noreferrer">{depart}</a>{c.complement_retrait ? ` · ${c.complement_retrait}` : ''}</div>
          {!recuperee && <BoiteInstructions texte={c.instructions_retrait} titre={t('pour_entrer')} actif />}
          {!recuperee && c.tel_cuisiniere && <a className="lien" href={`tel:${c.tel_cuisiniere}`}>{t('appeler_cuisiniere')}</a>}
        </div>
        <div className={recuperee ? 'actuel' : ''}>
          <span className="pastille arrivee" />
          <b>{c.prenom}</b> · {heureTexte(c.heure)}{c.km_course != null && <span className="muted"> · {t('km', { km: km(c.km_course) })}</span>}
          <div className="muted"><a href={carte(arrivee)} target="_blank" rel="noreferrer">{arrivee}</a>{c.complement ? ` · ${c.complement}` : ''}</div>
          <BoiteInstructions texte={c.instructions} titre={t('pour_entrer')} actif={recuperee} />
          <a className="lien" href={`tel:${c.telephone}`}>{t('appeler_client')}</a>
        </div>
      </div>
      {!recuperee && <p className="attente-cuisiniere"><span className="suivi-rond" /> {t('attente_cuisiniere')}</p>}
      {recuperee && saisie && (
        <div className="code-remise">
          <b>{t('livrer_code')}</b>
          <span className="muted">{t('code_client_aide')}</span>
          <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" autoComplete="one-time-code" placeholder="• • • •" dir="ltr" aria-label={t('livrer_code')} />
          <button className="btn miel large" disabled={code.length !== 4 || envoi} onClick={livrer}>{envoi ? '…' : t('valider_code')}</button>
        </div>
      )}
      {message && <div className={`bandeau ${message === t('code_attente') ? 'info' : 'alerte'}`}>{message}</div>}
      <div className="course-bas">
        {!recuperee ? (
          <>
            <button className="lien" disabled={occupe === c.commande_id} onClick={() => agir('livreur_desister', { p_commande: c.commande_id }, t('confirmer_desister'))}>{t('me_desister')}</button>
            <button className="btn clair" disabled={occupe === c.commande_id} onClick={() => agir('livreur_etape', { p_commande: c.commande_id, p_etape: 'recuperee' }, t('confirmer_remis'), t('numero', { n: c.numero }), { statut: 'recuperee' })}>{t('remis_sans_cuisiniere')}</button>
          </>
        ) : (
          !saisie && <button className="btn miel" style={{ marginInlineStart: 'auto' }} onClick={() => setSaisie(true)}>{t('livrer_code')}</button>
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

const carteColis = (a, cp, v) => carte(`${a}, ${cp} ${v}`)

// Un colis proposé : taille, villes, heure de retrait, montant.
export function ColisPropose({ c, occupe, onAccepter }) {
  const { t, euros, date, heure } = useLangue()
  return (
    <div className="carte course course-colis">
      <div className="course-haut">
        <div>
          <span className="badge-colis"><Icone nom="colis" taille={14} /> {t(`colis_${c.taille}`)} · {String(c.distance_km).replace('.', ',')} km</span>
          <div className="muted"><Icone nom="horloge" taille={13} /> {t('colis_retrait', { jour: date(c.retrait_at), heure: heure(c.retrait_at) })}</div>
        </div>
        <span className="montant">{euros(c.prix_cents)}</span>
      </div>
      <div className="trajet">
        {c.km_retrait != null && (
          <div className="toi"><span className="pastille toi" /><b>{t('toi')}</b><span className="muted"> · {t('a_km', { km: km(c.km_retrait) })}</span></div>
        )}
        <div><span className="pastille" />{c.dep_code_postal} {c.dep_ville}<span className="muted"> · {t('chez_expediteur')}</span></div>
        <div><span className="pastille arrivee" />{c.dest_code_postal} {c.dest_ville}<span className="muted"> · {t('chez_destinataire')}</span></div>
      </div>
      <div className="course-bas">
        <span className="muted">{t('colis')}</span>
        <button className="btn vert" disabled={!!occupe} onClick={onAccepter}>{t('accepter')}</button>
      </div>
    </div>
  )
}

// Un colis accepté : les adresses, les appels, puis récupéré et livré (avec le code du destinataire).
export function ColisEnCours({ c, occupe, agir, onRecharger, onLivre }) {
  const { t, euros, date, heure } = useLangue()
  const [code, setCode] = useState('')
  const [saisie, setSaisie] = useState(false)
  const [message, setMessage] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const recuperee = c.statut === 'recuperee'
  async function livrer() {
    setEnvoi(true)
    setMessage('')
    const r = await agirSur('livreur_colis_etape', { p_id: c.id, p_etape: 'livree', p_code: code }, `${t('colis')} · ${t('code_titre')}`)
    setEnvoi(false)
    if (r.enAttente) return setMessage(t('code_attente'))
    const { data, error } = r
    if (error) return setMessage(messageErreur(error))
    if (!data?.ok) return setMessage(data?.bloque ? t('code_bloque') : `${t('code_faux')} ${t('essais_restants', { n: data?.essais_restants ?? 0 })}`)
    if (onLivre) onLivre(c.remuneration_cents)
    else onRecharger()
  }
  async function signaler() {
    const texte = window.prompt(t('signaler_question'))
    if (texte === null) return
    const { error } = await supabase.rpc('livreur_colis_probleme', { p_id: c.id, p_texte: texte })
    setMessage(error ? messageErreur(error) : t('signale_ok'))
  }
  return (
    <div className="carte course course-colis">
      <div className="course-haut">
        <div>
          <span className="badge-colis"><Icone nom="colis" taille={14} /> {t(`colis_${c.taille}`)}</span>
          <div className="muted">{recuperee ? t('vers_destinataire') : t('colis_retrait', { jour: date(c.retrait_at), heure: heure(c.retrait_at) })}</div>
          {c.contenu && <div className="muted">{t('contenu')} : {c.contenu}</div>}
        </div>
        <span className="montant">{euros(c.remuneration_cents)}</span>
      </div>
      <div className="trajet">
        <div className={recuperee ? 'fait' : ''}>
          <span className="pastille" />
          <b>{c.dep_nom}</b>
          <div className="muted"><a href={carteColis(c.dep_adresse, c.dep_code_postal, c.dep_ville)} target="_blank" rel="noreferrer">{c.dep_adresse}, {c.dep_code_postal} {c.dep_ville}</a>{c.dep_complement ? ` · ${c.dep_complement}` : ''}</div>
          {!recuperee && <BoiteInstructions texte={c.dep_instructions} titre={t('pour_entrer')} actif />}
          <a className="lien" href={`tel:${c.dep_telephone}`}>{t('appeler_expediteur')}</a>
        </div>
        <div>
          <span className="pastille arrivee" />
          <b>{c.dest_nom}</b>
          <div className="muted"><a href={carteColis(c.dest_adresse, c.dest_code_postal, c.dest_ville)} target="_blank" rel="noreferrer">{c.dest_adresse}, {c.dest_code_postal} {c.dest_ville}</a>{c.dest_complement ? ` · ${c.dest_complement}` : ''}</div>
          <BoiteInstructions texte={c.dest_instructions} titre={t('pour_entrer')} actif={recuperee} />
          <a className="lien" href={`tel:${c.dest_telephone}`}>{t('appeler_destinataire')}</a>
        </div>
      </div>
      {recuperee && saisie && (
        <div className="code-remise">
          <b>{t('code_titre')}</b>
          <span className="muted">{t('code_aide')}</span>
          <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" autoComplete="one-time-code" placeholder="• • • •" dir="ltr" aria-label={t('code_titre')} />
          <button className="btn miel large" disabled={code.length !== 4 || envoi} onClick={livrer}>{envoi ? '…' : t('valider_code')}</button>
        </div>
      )}
      {message && <div className="bandeau alerte">{message}</div>}
      <div className="course-bas">
        {c.statut === 'acceptee' ? (
          <>
            <button className="lien" disabled={occupe === c.id} onClick={() => agir('livreur_colis_desister', { p_id: c.id }, t('confirmer_desister'))}>{t('me_desister')}</button>
            <button className="btn" disabled={occupe === c.id} onClick={() => agir('livreur_colis_etape', { p_id: c.id, p_etape: 'recuperee' }, null, t('j_ai_recupere_colis'), { statut: 'recuperee' })}>{t('j_ai_recupere_colis')}</button>
          </>
        ) : (
          <>
            <button className="lien" onClick={signaler}>{t('signaler')}</button>
            {!saisie && <button className="btn miel" onClick={() => setSaisie(true)}>{t('colis_livre')}</button>}
          </>
        )}
      </div>
    </div>
  )
}
