import { useEffect, useMemo, useState } from 'react'
import { supabase, messageErreur, euros } from './supabase.js'
import { Kpi } from './AdminCommun.jsx'

// Admin · Suivi : tous les parcours en cours (repas et colis), et les actions à la place de chacun
// (livrer, saisir le code, renvoyer le code ou l'e-mail, retirer le livreur, annuler, rétablir…).
// Chaque action est notée dans le journal de la commande.

const heure = (iso) => (iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h') : '')
const jourHeure = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')
const FINIS = ['livree', 'annulee']
const LIVRAISON = {
  attente_paiement: ['Non payée', 'gris'], proposee: ['Cherche un livreur', 'rouge'], acceptee: ['Livreur trouvé', ''], externe_demandee: ['Coursier demandé', ''],
  externe: ['Coursier externe', ''], recuperee: ['En route', ''], livree: ['Livrée', 'vert'], echec: ['Échec', 'rouge'], annulee: ['Annulée', 'gris'],
}
const COLIS = {
  attente_paiement: ['Non payé', 'gris'], proposee: ['Cherche un livreur', 'rouge'], acceptee: ['Livreur trouvé', ''], recuperee: ['En route', ''],
  livree: ['Livré', 'vert'], annulee: ['Annulé', 'gris'],
}
const ACTIONS = {
  prete: 'Marquer prête', remis_livreur: 'Remis au livreur', livree: 'Marquer livrée', recuperee: 'Marquer récupéré', debloquer_code: 'Débloquer le code',
  renvoyer_code: 'Renvoyer le code', renvoyer_email: 'Renvoyer l’e-mail', liberer: 'Retirer le livreur', relancer: 'Relancer les livreurs',
  externe: 'Coursier externe', annuler: 'Annuler', retablir: 'Rétablir', valider_code: 'Code saisi',
}
const CONFIRMER = {
  livree: 'Marquer comme livré, sans le code du client ?', annuler: 'Annuler ? Le client est remboursé s’il a payé.',
  liberer: 'Retirer le livreur et reproposer la course aux autres ?', retablir: 'Rétablir et relancer le parcours ?',
  externe: 'Confier la course au coursier externe ?', remis_livreur: 'Confirmer que la cuisinière a remis le plat au livreur ?',
}

function etatRepas(o) {
  if (o.statut === 'annulee') return ['Annulée', 'gris']
  if (o.statut === 'en_attente') return ['Non payée', 'gris']
  if (o.mode === 'livraison' && o.livraison) return LIVRAISON[o.livraison] || [o.livraison, '']
  if (o.statut === 'livree') return ['Remise', 'vert']
  return o.statut === 'prete' ? ['Prête à récupérer', ''] : ['En cuisine', '']
}

// Actions possibles selon l'étape (repas ou colis).
function actionsPossibles(x) {
  if (x.type === 'repas') {
    const a = []
    if (x.statut === 'annulee') return ['retablir']
    if (x.statut === 'livree') return []
    if (['en_attente', 'payee'].includes(x.statut)) a.push('prete')
    if (x.mode === 'livraison') {
      if (x.livraison === 'acceptee' && x.prestataire === 'interne') a.push('remis_livreur', 'liberer')
      if (x.livraison === 'proposee') a.push('relancer')
      if (['proposee', 'acceptee', 'echec'].includes(x.livraison)) a.push('externe')
    }
    a.push('livree')
    if (x.code) a.push('renvoyer_code')
    if (x.essais >= 5 && !x.valide_at) a.push('debloquer_code')
    a.push('annuler')
    return a
  }
  if (x.statut === 'annulee') return ['retablir']
  if (x.statut === 'livree') return []
  const a = []
  if (x.statut === 'acceptee') a.push('recuperee', 'liberer')
  if (x.statut === 'proposee') a.push('relancer')
  if (['acceptee', 'recuperee'].includes(x.statut)) a.push('livree')
  if (['proposee', 'acceptee', 'recuperee'].includes(x.statut)) a.push('renvoyer_email')
  a.push('renvoyer_code')
  if (x.essais >= 5) a.push('debloquer_code')
  a.push('annuler')
  return a
}

export default function AdminSuivi() {
  const [vue, setVue] = useState(null)
  const [erreur, setErreur] = useState('')
  const [info, setInfo] = useState('')
  const [ouvert, setOuvert] = useState(null)
  const [occupe, setOccupe] = useState(false)
  const [recherche, setRecherche] = useState('')
  const [filtre, setFiltre] = useState('tout')

  async function charger() {
    const { data, error } = await supabase.rpc('admin_suivi')
    if (error) return setErreur(messageErreur(error))
    setErreur('')
    setVue(data)
  }
  useEffect(() => {
    charger()
    const m = setInterval(charger, 20000)
    return () => clearInterval(m)
  }, [])

  async function agir(x, action, valeur) {
    if (CONFIRMER[action] && !window.confirm(CONFIRMER[action])) return
    setOccupe(true)
    setInfo('')
    const { data, error } = await supabase.rpc('admin_agir', { p_type: x.type, p_id: x.id, p_action: action, p_valeur: valeur ?? null })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    setErreur('')
    setInfo(data?.ok === false ? data.message : `${ACTIONS[action]} : fait.`)
    charger()
    return data
  }

  const tous = useMemo(() => {
    if (!vue) return []
    const r = (vue.repas || []).map((o) => ({ ...o, type: 'repas' }))
    const c = (vue.colis || []).map((k) => ({ ...k, type: 'colis' }))
    return [...r, ...c].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  }, [vue])
  const q = recherche.trim().toLowerCase()
  const filtres = tous.filter((x) => (filtre === 'tout' || x.type === filtre) && (!q || [x.numero, x.plat, x.cuisiniere, x.client, x.email_client, x.ville, x.coursier_nom,
    x.dep_nom, x.dest_nom, x.dep_ville, x.dest_ville, x.livreur, x.dest_email, x.code].some((v) => String(v ?? '').toLowerCase().includes(q))))
  const aTraiter = filtres.filter((x) => x.alerte)
  const enCours = filtres.filter((x) => !x.alerte && !FINIS.includes(x.statut))
  const finis = filtres.filter((x) => !x.alerte && FINIS.includes(x.statut))

  if (!vue) return <p className="muted">{erreur || 'Chargement…'}</p>
  return (
    <div className="suivi-admin">
      <div className="kpis">
        <Kpi nom="À traiter" valeur={tous.filter((x) => x.alerte).length} sombre />
        <Kpi nom="En cours" valeur={tous.filter((x) => !FINIS.includes(x.statut)).length} />
        <Kpi nom="Terminés (3 jours)" valeur={tous.filter((x) => FINIS.includes(x.statut)).length} />
      </div>
      <div className="suivi-admin-outils">
        <input type="search" placeholder="N°, nom, ville, e-mail, code…" value={recherche} onChange={(e) => setRecherche(e.target.value)} aria-label="Chercher" />
        <div className="puces">
          {[['tout', 'Tout'], ['repas', 'Repas'], ['colis', 'Colis']].map(([k, t]) => (
            <button key={k} className={`puce ${filtre === k ? 'active' : ''}`} onClick={() => setFiltre(k)}>{t}</button>
          ))}
        </div>
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {info && <div className="bandeau info">{info}</div>}
      <Bloc titre="À traiter" elements={aTraiter} nb={8} vide="Rien à traiter. 👍" ouvert={ouvert} setOuvert={setOuvert} agir={agir} occupe={occupe} />
      <Bloc titre="En cours" elements={enCours} nb={8} vide="Aucun parcours en cours." ouvert={ouvert} setOuvert={setOuvert} agir={agir} occupe={occupe} />
      <Bloc titre="Terminés ou annulés · 3 derniers jours" elements={finis} nb={5} vide="Rien sur les 3 derniers jours." ouvert={ouvert} setOuvert={setOuvert} agir={agir} occupe={occupe} />
    </div>
  )
}

function Bloc({ titre, elements, nb, vide, ouvert, setOuvert, agir, occupe }) {
  const [tout, setTout] = useState(false)
  const visibles = tout ? elements : elements.slice(0, nb)
  return (
    <div className="carte">
      <h2 style={{ marginTop: 0 }}>{titre} <span className="muted">({elements.length})</span></h2>
      {elements.length === 0 && <p className="muted">{vide}</p>}
      <div className="suivi-admin-liste">
        {visibles.map((x) => (
          <Ligne key={`${x.type}-${x.id}`} x={x} ouvert={ouvert === x.id} onOuvrir={() => setOuvert(ouvert === x.id ? null : x.id)} agir={agir} occupe={occupe} />
        ))}
      </div>
      {elements.length > nb && <button className="lien" onClick={() => setTout(!tout)}>{tout ? 'Réduire' : `Tout voir (${elements.length})`}</button>}
    </div>
  )
}

function Ligne({ x, ouvert, onOuvrir, agir, occupe }) {
  const [texte, couleur] = x.type === 'repas' ? etatRepas(x) : (COLIS[x.statut] || [x.statut, ''])
  return (
    <div className={`suivi-admin-ligne ${ouvert ? 'ouverte' : ''} ${x.alerte ? 'alerte' : ''}`}>
      <button className="suivi-admin-resume" onClick={onOuvrir} aria-expanded={ouvert}>
        <span className={`type ${x.type}`}>{x.type === 'repas' ? `N° ${x.numero}` : 'Colis'}</span>
        <span className="quoi">
          <span>
            {x.type === 'repas'
              ? <><b>{x.quantite} × {x.plat}</b> · {x.cuisiniere} → {x.client}{x.mode === 'livraison' ? ` (${x.ville || 'livraison'})` : ' (retrait)'}</>
              : <><b>{x.dep_ville} → {x.dest_ville}</b> · {x.dep_nom} → {x.dest_nom}</>}
          </span>
          {x.alerte && <em>{x.alerte}</em>}
        </span>
        <span className={`badge ${couleur}`}>{texte}</span>
      </button>
      {ouvert && <Fiche x={x} agir={agir} occupe={occupe} />}
    </div>
  )
}

function Fiche({ x, agir, occupe }) {
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  async function saisirCode() {
    setMessage('')
    const r = await agir(x, 'valider_code', code)
    if (r?.ok === false) setMessage('Code incorrect : vérifie avec la personne.')
    else setCode('')
  }
  const enCours = !FINIS.includes(x.statut)
  const etapes = x.type === 'repas'
    ? [['Commande', x.created_at], ['Payée', x.paye_at], x.mode === 'livraison' ? ['Récupérée', x.recuperee_at] : null, [x.mode === 'livraison' ? 'Livrée' : 'Remise', x.livree_at || x.valide_at]].filter(Boolean)
    : [['Créé', x.created_at], ['Payé', x.paye_at], ['Livreur trouvé', x.acceptee_at], ['Récupéré', x.recuperee_at], ['Livré', x.livree_at]]
  return (
    <div className="suivi-admin-fiche">
      <div className="suivi-admin-etapes">
        {etapes.map(([nom, at]) => <span key={nom} className={at ? 'fait' : ''}><i />{nom}{at ? ` · ${heure(at)}` : ''}</span>)}
      </div>
      <div className="suivi-admin-gens">
        {x.type === 'repas' ? (
          <>
            <Personne role="Cuisinière" nom={x.cuisiniere} tel={x.tel_cuisiniere} detail={x.ville_cuisiniere} />
            {x.mode === 'livraison' && <Personne role={x.prestataire === 'stuart' ? 'Coursier externe' : 'Livreur'} nom={x.coursier_nom || 'pas encore trouvé'} tel={x.coursier_tel}
              detail={x.livraison === 'proposee' ? `proposée à ${x.proposes} livreur${x.proposes > 1 ? 's' : ''}` : x.suivi_url ? 'suivi en ligne' : null} lien={x.suivi_url} />}
            <Personne role="Client" nom={x.client} tel={x.tel_client} email={x.email_client}
              detail={x.mode === 'livraison' ? `${x.adresse || ''} ${x.code_postal || ''} ${x.ville || ''} · vers ${String(x.heure || '').slice(0, 5).replace(':', 'h')}` : `retrait le ${new Date(x.date_retrait).toLocaleDateString('fr-FR')}`} />
          </>
        ) : (
          <>
            <Personne role="Expéditeur" nom={x.dep_nom} tel={x.dep_telephone} detail={`${x.dep_adresse}, ${x.dep_code_postal} ${x.dep_ville} · retrait ${jourHeure(x.retrait_at)}`} />
            <Personne role="Livreur" nom={x.livreur || 'pas encore trouvé'} tel={x.tel_livreur} detail={x.statut === 'proposee' ? `proposé à ${x.proposes} livreur${x.proposes > 1 ? 's' : ''}` : null} />
            <Personne role="Destinataire" nom={x.dest_nom} tel={x.dest_telephone} email={x.dest_email}
              detail={`${x.dest_adresse}, ${x.dest_code_postal} ${x.dest_ville}${x.email_dest_at ? ` · e-mail envoyé ${heure(x.email_dest_at)}` : ' · e-mail pas encore envoyé'}`} />
          </>
        )}
      </div>
      {x.code && (
        <div className="suivi-admin-code">
          <div><span>Code de remise</span><b>{x.code}</b><small>{x.essais || 0} essai{(x.essais || 0) > 1 ? 's' : ''} raté{(x.essais || 0) > 1 ? 's' : ''}{x.valide_at ? ` · validé ${heure(x.valide_at)}` : ''}</small></div>
          {enCours && (
            <div className="suivi-admin-saisie">
              <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="Code" aria-label="Code donné par la personne" />
              <button className="btn petit" disabled={code.length !== 4 || occupe} onClick={saisirCode}>Valider à sa place</button>
            </div>
          )}
          {message && <small className="erreur-texte">{message}</small>}
        </div>
      )}
      <div className="suivi-admin-actions">
        {actionsPossibles(x).map((a) => (
          <button key={a} className={`btn petit ${['annuler'].includes(a) ? 'clair danger' : ['livree', 'retablir', 'remis_livreur'].includes(a) ? '' : 'clair'}`} disabled={occupe} onClick={() => agir(x, a)}>{ACTIONS[a]}</button>
        ))}
      </div>
      {x.journal?.length > 0 && (
        <div className="suivi-admin-journal">
          <b>Journal</b>
          {x.journal.slice(0, 5).map((j, i) => <div key={i}>{jourHeure(j.at)} · {ACTIONS[j.action] || j.action}{j.detail ? ` · ${j.detail}` : ''}</div>)}
        </div>
      )}
      {x.type === 'repas' && x.total_cents != null && <small className="muted">{euros(x.total_cents)}{x.remboursement_statut ? ` · remboursement : ${x.remboursement_statut}` : ''}{x.versement_statut ? ` · versement : ${x.versement_statut}` : ''}</small>}
    </div>
  )
}

function Personne({ role, nom, tel, email, detail, lien }) {
  return (
    <div className="suivi-admin-personne">
      <span>{role}</span>
      <b>{nom || '—'}</b>
      {detail && <small>{detail}</small>}
      <div>
        {tel && <a href={`tel:${tel}`}>Appeler</a>}
        {email && <a href={`mailto:${email}`}>E-mail</a>}
        {lien && <a href={lien} target="_blank" rel="noreferrer">Suivi</a>}
      </div>
    </div>
  )
}
