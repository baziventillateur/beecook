import { useEffect, useState } from 'react'
import { supabase, euros, dateFr, messageErreur, chargerConfig, paiement, heureDe, heureCourte } from './supabase.js'
import Conversation from './Conversation.jsx'
import { Noter, ModaleNotation, Note } from './Avis.jsx'
import SuiviAnime, { useSuiviRepas } from './SuiviAnime.jsx'
import { useSuiviDirect } from './direct.js'
import { BoiteInstructions, ChampInstructions } from './Instructions.jsx'
import { lireCache, ecrireCache, erreurReseau, agirSur } from './resilience.js'

const STATUTS = {
  en_attente: ['En attente', 'gris'],
  payee: ['Payée', ''],
  prete: ['Prête', 'vert'],
  livree: ['Remise', 'vert'],
  annulee: ['Annulée', 'rouge'],
}
const EN_COURS = ['en_attente', 'payee', 'prete']

const ETATS_LIVRAISON = {
  attente_paiement: 'après paiement',
  proposee: 'recherche d’un livreur',
  acceptee: 'livreur trouvé',
  externe_demandee: 'réservation du coursier',
  externe: 'coursier réservé',
  recuperee: 'en route',
  livree: 'livrée',
  annulee: 'annulée',
  echec: 'coursier à trouver, BeeCook s’en occupe',
}

function Statut({ s, mode }) {
  const [texte, couleur] = STATUTS[s] || [s, 'gris']
  return <span className={`badge ${couleur}`}>{s === 'livree' && mode === 'livraison' ? 'Livrée' : texte}</span>
}

// Suivi de l'argent : versement (côté cuisinière) ou remboursement (côté client).
function Argent({ c, cuisiniere }) {
  if (cuisiniere && c.statut === 'livree' && c.paye_at) {
    if (c.versement_statut === 'verse') return <span className="badge vert">Versé</span>
    if (c.versement_statut === 'sans_compte') return <span className="badge rouge">Ouvre ton compte de versement</span>
    if (c.versement_statut === 'echec') return <span className="badge rouge">Versement à relancer</span>
    return <span className="badge gris">Versement en cours</span>
  }
  if (!cuisiniere && c.statut === 'annulee' && c.paye_at) {
    return c.remboursement_statut === 'rembourse' ? <span className="badge vert">Remboursée</span> : <span className="badge gris">Remboursement en cours</span>
  }
  return null
}

// Le code que le client donne à la remise : au livreur, ou à la cuisinière s'il vient chercher son plat.
function CodeClient({ code, livraison }) {
  if (!code) return null
  return (
    <div className="code-client">
      <div><span>Ton code de remise</span><b>{code}</b></div>
      <small>{livraison ? 'Donne-le au livreur quand il te remet ton plat.' : 'Donne-le à la cuisinière quand tu récupères ton plat.'} Ne le donne à personne avant.</small>
    </div>
  )
}

// À emporter : la cuisinière valide la remise avec le code du client.
function SaisieCodeRetrait({ c, onFait, onFermer }) {
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [occupe, setOccupe] = useState(false)
  async function valider() {
    setOccupe(true)
    setMessage('')
    const r = await agirSur('commande_remettre', { p_id: c.id, p_code: code }, `N° ${c.numero} · code du client`)
    setOccupe(false)
    if (r.enAttente) return setMessage('Pas de réseau : le code est gardé, la remise sera validée dès que le réseau revient.')
    const { data, error } = r
    if (error) return setMessage(messageErreur(error))
    if (data?.ok) return onFait()
    setCode('')
    setMessage(data?.bloque ? 'Trop d’essais : contacte BeeCook (contact@beecook.fr).'
      : `Code incorrect : redemande-le au client. Encore ${data?.essais_restants ?? 0} essai${(data?.essais_restants ?? 0) > 1 ? 's' : ''}.`)
  }
  return (
    <div className="saisie-code">
      <b>Code du client · N° {c.numero}</b>
      <span className="muted">Demande au client son code à 4 chiffres : il l’a dans son appli BeeCook.</span>
      <div className="saisie-code-ligne">
        <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" autoComplete="one-time-code"
          placeholder="• • • •" aria-label="Code du client" autoFocus />
        <button className="btn petit" disabled={code.length !== 4 || occupe} onClick={valider}>{occupe ? '…' : 'Valider la remise'}</button>
        <button className="lien" onClick={onFermer}>Annuler</button>
      </div>
      {message && <div className="bandeau alerte">{message}</div>}
    </div>
  )
}

// Ligne de suivi de la livraison (heure, livreur, lien de suivi).
function SuiviLivraison({ l, cuisiniere }) {
  if (!l) return null
  const quand = cuisiniere ? `passage vers ${heureDe(l.retrait_at)}` : `livraison vers ${heureCourte(String(l.heure).slice(0, 5))}`
  const qui = l.coursier_nom ? ` · ${l.coursier_nom}${l.prestataire === 'interne' ? ' (BeeCook)' : l.prestataire === 'stuart' ? ' (Stuart)' : ''}` : ''
  return (
    <div className="muted">
      🛵 {quand} · {ETATS_LIVRAISON[l.statut] || l.statut}{qui}
      {l.suivi_url && <> · <a href={l.suivi_url} target="_blank" rel="noreferrer">Suivre</a></>}
      {l.coursier_tel && <> · <a href={`tel:${l.coursier_tel}`}>Appeler</a></>}
    </div>
  )
}

// Suivi animé d'une commande (livraison ou retrait), avec l'appel au livreur une fois trouvé.
// En direct tant que la livraison n'est pas terminée : position du livreur, heure d'arrivée, état.
const LIVRAISON_FINIE = ['livree', 'annulee', 'echec']
function SuiviCommande({ c, l, onStatut }) {
  const actif = c.mode === 'livraison' && l?.suivi_jeton && !LIVRAISON_FINIE.includes(l.statut) && c.statut !== 'annulee'
  const direct = useSuiviDirect(actif ? l.suivi_jeton : null, onStatut)
  const suivi = useSuiviRepas(c, l, direct)
  if (!suivi) return null
  return (
    <SuiviAnime {...suivi} enfants={(
      <>
        {(l?.coursier_tel || l?.suivi_url) && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {l.coursier_tel && <a className="btn clair petit" href={`tel:${l.coursier_tel}`}>Appeler le livreur</a>}
            {l.suivi_url && <a className="btn clair petit" href={l.suivi_url} target="_blank" rel="noreferrer">Suivi du coursier</a>}
          </div>
        )}
        {c.mode === 'livraison' && l && !LIVRAISON_FINIE.includes(l.statut) && c.statut !== 'annulee' && (
          <InstructionsLivraison commandeId={c.id} texte={l.instructions} onFait={onStatut} />
        )}
      </>
    )} />
  )
}

// Adresse de retrait, donnée une fois la commande payée.
function AdresseRetrait({ commandeId }) {
  const [adresse, setAdresse] = useState(undefined)
  const [erreur, setErreur] = useState('')
  async function voir() {
    const { data, error } = await supabase.rpc('adresse_retrait', { p_commande: commandeId })
    if (error) return setErreur(messageErreur(error))
    setAdresse(data)
  }
  if (erreur) return <div className="muted" style={{ width: '100%' }}>{erreur}</div>
  if (adresse === undefined) return <button className="lien" onClick={voir}>📍 Adresse</button>
  if (!adresse) return <div className="muted" style={{ width: '100%' }}>📍 Adresse pas encore renseignée : demande-la par message.</div>
  const texte = `${adresse.adresse}, ${adresse.code_postal} ${adresse.ville}`
  return (
    <div className="muted" style={{ width: '100%' }}>
      📍 <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(texte)}`} target="_blank" rel="noreferrer">{texte}</a>
      {adresse.complement ? ` · ${adresse.complement}` : ''}
      <BoiteInstructions texte={adresse.instructions} titre="Pour trouver l’entrée" actif />
    </div>
  )
}

// Le client relit et corrige ses instructions de livraison, jusqu'à la remise.
function InstructionsLivraison({ commandeId, texte, onFait }) {
  const [edition, setEdition] = useState(false)
  const [valeur, setValeur] = useState(texte || '')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  useEffect(() => { if (!edition) setValeur(texte || '') }, [texte, edition])
  async function enregistrer() {
    setOccupe(true)
    setErreur('')
    const { error } = await supabase.rpc('livraison_instructions', { p_commande: commandeId, p_texte: valeur })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    setEdition(false)
    onFait?.()
  }
  if (!edition) {
    return (
      <div className="instructions-client">
        <span>🚪 {texte ? <>Pour le livreur : <b>{texte}</b></> : 'Aucune instruction pour trouver ton entrée.'}</span>
        <button className="lien" onClick={() => setEdition(true)}>{texte ? 'Modifier' : 'Ajouter'}</button>
      </div>
    )
  }
  return (
    <div className="instructions-client edition">
      <ChampInstructions valeur={valeur} onChange={setValeur} aide="Le livreur les voit seulement après le paiement." />
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="btn petit" disabled={occupe} onClick={enregistrer}>Enregistrer</button>
        <button className="lien" onClick={() => setEdition(false)}>Annuler</button>
      </div>
    </div>
  )
}

function BoutonMessage({ nonLus, onClick }) {
  return (
    <button className="btn clair petit" onClick={onClick} style={{ position: 'relative' }} aria-label={`Messages${nonLus ? `, ${nonLus} non lus` : ''}`}>
      💬
      {nonLus > 0 && (
        <span style={{ position: 'absolute', top: -6, right: -6, background: 'var(--ambre)', color: 'var(--noir)', fontSize: 9, fontWeight: 800, borderRadius: 999, minWidth: 15, height: 15, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{nonLus}</span>
      )}
    </button>
  )
}

// Ce qu'il faut cuisiner, jour par jour : la base de l'anti-gaspillage.
function Preparation({ commandes }) {
  const parJour = {}
  for (const c of commandes) {
    const jour = (parJour[c.date_retrait] ||= {})
    const nom = c.plats?.nom || 'Plat'
    jour[nom] = (jour[nom] || 0) + c.quantite
  }
  const jours = Object.keys(parJour).sort().slice(0, 3)
  if (jours.length === 0) return null
  return (
    <div className="bandeau info">
      <b>À cuisiner</b>
      {jours.map((j) => (
        <div key={j}>{dateFr(j)} : {Object.entries(parJour[j]).map(([nom, n]) => `${nom} × ${n}`).join(' · ')}</div>
      ))}
    </div>
  )
}

export default function Commandes({ user, estCuisiniere }) {
  // Garde-fou : la dernière version reçue est gardée sur le téléphone (commandes, suivi et codes de remise) :
  // après un plantage ou sans réseau, tout se réaffiche tout de suite, et une coupure ne vide jamais l'écran.
  const cle = `beecook-commandes-${user.id}`
  const garde = useState(() => lireCache(cle) || {})[0]
  const [miennes, setMiennes] = useState(garde.miennes ?? null)
  const [recues, setRecues] = useState(garde.recues ?? null)
  const [nonLus, setNonLus] = useState({})
  const [suivis, setSuivis] = useState(garde.suivis || {})
  const [codes, setCodes] = useState(garde.codes || {})
  const [saisieCode, setSaisieCode] = useState(null)
  const [notesClients, setNotesClients] = useState({})
  const [clientsNotes, setClientsNotes] = useState(new Set())
  const [erreur, setErreur] = useState('')
  const [occupe, setOccupe] = useState(null)
  const [toutesRecues, setToutesRecues] = useState(false)
  const [conversation, setConversation] = useState(null)
  const [notees, setNotees] = useState(new Set())
  const [enNotation, setEnNotation] = useState(null)
  const [modale, setModale] = useState(null)
  const [config, setConfig] = useState({ paiement_actif: false })

  useEffect(() => { chargerConfig().then(setConfig) }, [])

  async function payer(c) {
    setOccupe(c.id)
    setErreur('')
    const r = await paiement('payer', { commande_id: c.id })
    if (r?.url) return window.location.assign(r.url)
    setOccupe(null)
    if (r?.payee) return charger()
    setErreur(r?.message || 'Paiement indisponible pour le moment.')
  }

  const champs = 'id, numero, client_id, date_retrait, mode, statut, quantite, total_cents, livraison_cents, part_cuisiniere_cents, reduction_cents, paye_at, versement_statut, remboursement_statut, created_at, plats(nom), cuisinieres(nom)'

  function memoriser(x) { ecrireCache(cle, { ...(lireCache(cle) || {}), ...x }) }

  function charger() {
    supabase.from('commandes').select(champs).eq('client_id', user.id).order('date_retrait', { ascending: false }).limit(50)
      .then(({ data, error }) => {
        if (erreurReseau(error)) return
        if (error) return setErreur(messageErreur(error))
        setMiennes(data || []); memoriser({ miennes: data || [] })
      })
    if (estCuisiniere) {
      supabase.from('commandes').select(champs).eq('cuisiniere_id', user.id).order('date_retrait', { ascending: true }).limit(200)
        .then(({ data, error }) => {
          if (error) return
          setRecues(data || []); memoriser({ recues: data || [] })
          const clients = [...new Set((data || []).map((c) => c.client_id))]
          if (clients.length) {
            supabase.rpc('notes_clients', { p_clients: clients })
              .then(({ data: n }) => setNotesClients(Object.fromEntries((n || []).map((x) => [x.client_id, { moyenne: Number(x.moyenne), nb: Number(x.nb) }]))))
          }
        })
      supabase.from('avis_clients').select('commande_id').eq('cuisiniere_id', user.id)
        .then(({ data }) => setClientsNotes(new Set((data || []).map((a) => a.commande_id))))
    }
    supabase.from('avis').select('commande_id').eq('client_id', user.id)
      .then(({ data }) => setNotees(new Set((data || []).map((a) => a.commande_id))))
    supabase.rpc('mes_non_lus').then(({ data }) => setNonLus(Object.fromEntries((data || []).map((r) => [r.commande_id, Number(r.n)]))))
    supabase.rpc('mes_codes').then(({ data, error }) => { if (!error) { const c = data && typeof data === 'object' ? data : {}; setCodes(c); memoriser({ codes: c }) } })
    supabase.rpc('livraisons_suivi').then(({ data, error }) => {
      if (error) return
      const x = Object.fromEntries((Array.isArray(data) ? data : []).map((l) => [l.commande_id, l]))
      setSuivis(x); memoriser({ suivis: x })
    })
  }
  useEffect(() => {
    if (conversation) return
    charger()
    // Filet de sécurité ; le suivi des livraisons, lui, se met à jour en direct.
    const minuteur = setInterval(charger, 60 * 1000)
    return () => clearInterval(minuteur)
  }, [user.id, estCuisiniere, conversation])

  async function changer(c, statut) {
    if (statut === 'annulee' && !window.confirm('Annuler cette commande ?')) return
    setOccupe(c.id)
    setErreur('')
    const { error } = await supabase.rpc('commande_statut', { p_id: c.id, p_statut: statut })
    setOccupe(null)
    if (error) return setErreur(messageErreur(error))
    // Plat remis : la cuisinière peut noter le client tout de suite (ou plus tard).
    if (statut === 'livree') setModale({ commande_id: c.id, type: 'noter_client', plat: c.plats?.nom || 'plat' })
    charger()
  }

  // Livraison : la cuisinière confirme qu'elle a remis la commande au livreur BeeCook.
  async function remettreAuLivreur(c, l) {
    const qui = l?.coursier_nom ? l.coursier_nom.split(' ')[0] : 'le livreur'
    if (!window.confirm(`As-tu remis la commande N° ${c.numero} à ${qui} ?`)) return
    setOccupe(c.id)
    setErreur('')
    const r = await agirSur('commande_remise_livreur', { p_id: c.id }, `N° ${c.numero} · remise au livreur`)
    setOccupe(null)
    if (r.enAttente) {
      setSuivis((x) => ({ ...x, [c.id]: { ...x[c.id], statut: 'recuperee' } }))
      return setErreur('Pas de réseau : la remise est gardée et sera envoyée dès que le réseau revient.')
    }
    if (r.error) return setErreur(messageErreur(r.error))
    charger()
  }

  if (conversation) {
    return <Conversation commande={conversation.c} estCuisiniere={conversation.cuisiniere} user={user} onRetour={() => setConversation(null)} />
  }

  // À préparer d'abord ; les commandes terminées passent derrière un bouton.
  // Quand le paiement est actif, une commande non payée n'apparaît pas encore chez la cuisinière.
  const aTraiter = (recues || []).filter((c) => EN_COURS.includes(c.statut) && !(config.paiement_actif && c.statut === 'en_attente'))
  const terminees = (recues || []).filter((c) => !EN_COURS.includes(c.statut)).reverse()

  return (
    <>
      <h1>Commandes</h1>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {modale && <ModaleNotation item={modale} onFin={(note) => { if (note) setClientsNotes(new Set([...clientsNotes, modale.commande_id])); setModale(null) }} />}

      <div className={estCuisiniere ? 'colonnes' : 'page-etroite'}>
      {estCuisiniere && (
        <div className="colonne">
          <Preparation commandes={aTraiter} />
          <div className="carte">
            <h2 style={{ marginTop: 0 }}>Reçues · à préparer <span className="muted">({aTraiter.length})</span></h2>
            {recues === null && <p className="muted">Chargement…</p>}
            {recues && aTraiter.length === 0 && <p className="muted">Aucune commande à préparer.</p>}
            <div className="liste">
              {aTraiter.map((c) => {
                const l = suivis[c.id]
                const enRoute = l?.statut === 'recuperee'
                const aRemettre = c.mode === 'livraison' && l?.prestataire === 'interne' && l?.statut === 'acceptee'
                return (
                <div key={c.id} className="rang" style={{ flexWrap: 'wrap' }}>
                  <div>
                    <b><span className="numero">N° {c.numero}</span> {c.quantite} × {c.plats?.nom}</b>
                    <div className="muted">
                      {dateFr(c.date_retrait)} · {c.mode === 'retrait' ? 'Retrait' : 'Livraison'} · {euros(c.part_cuisiniere_cents ?? c.total_cents)}
                      {notesClients[c.client_id] && <> · client <Note note={notesClients[c.client_id]} /></>}
                    </div>
                    {c.mode === 'livraison' && <SuiviLivraison l={l} cuisiniere />}
                  </div>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <BoutonMessage nonLus={nonLus[c.id]} onClick={() => setConversation({ c, cuisiniere: true })} />
                    {c.statut !== 'prete' && !enRoute && <button className="btn clair petit" disabled={occupe === c.id} onClick={() => changer(c, 'prete')}>Prête</button>}
                    {c.mode === 'retrait' && saisieCode !== c.id && <button className="btn petit" onClick={() => setSaisieCode(c.id)}>Remise</button>}
                    {aRemettre && <button className="btn petit" disabled={occupe === c.id} onClick={() => remettreAuLivreur(c, l)}>Remis au livreur</button>}
                    {c.mode === 'livraison' && enRoute && <span className="badge vert">En route</span>}
                    {c.mode === 'livraison' && !aRemettre && !enRoute && c.statut === 'prete' && <span className="badge">Attente livreur</span>}
                    {!enRoute && <button className="lien" disabled={occupe === c.id} onClick={() => changer(c, 'annulee')}>Annuler</button>}
                  </div>
                  {saisieCode === c.id && (
                    <SaisieCodeRetrait c={c} onFermer={() => setSaisieCode(null)}
                      onFait={() => { setSaisieCode(null); setModale({ commande_id: c.id, type: 'noter_client', plat: c.plats?.nom || 'plat' }); charger() }} />
                  )}
                </div>
                )
              })}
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
                        <div><b>{c.quantite} × {c.plats?.nom}</b><div className="muted">{dateFr(c.date_retrait)}{c.part_cuisiniere_cents ? ` · ${euros(c.part_cuisiniere_cents)} pour toi` : ''}</div></div>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <BoutonMessage nonLus={nonLus[c.id]} onClick={() => setConversation({ c, cuisiniere: true })} />
                          <Statut s={c.statut} mode={c.mode} />
                          <Argent c={c} cuisiniere />
                          {c.statut === 'livree' && !clientsNotes.has(c.id) && (
                            <button className="btn miel petit" onClick={() => setModale({ commande_id: c.id, type: 'noter_client', plat: c.plats?.nom || 'plat' })}>Noter le client</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <div className="colonne">
      <div className="carte">
        <h2 style={{ marginTop: 0 }}>Mes commandes</h2>
        {miennes === null && <p className="muted">Chargement…</p>}
        {miennes?.length === 0 && <p className="muted">Tu n’as pas encore commandé.</p>}
        <div className="liste">
          {miennes?.map((c) => (
            <div key={c.id} className="rang" style={{ flexWrap: 'wrap' }}>
              <div>
                <b>{c.quantite} × {c.plats?.nom} <span className="numero">N° {c.numero}</span></b>
                <div className="muted">
                  {c.cuisinieres?.nom} · {dateFr(c.date_retrait)} · {euros(c.total_cents)}
                  {c.reduction_cents > 0 && <span className="badge vert" style={{ marginLeft: 4 }}>−{euros(c.reduction_cents)}</span>}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <BoutonMessage nonLus={nonLus[c.id]} onClick={() => setConversation({ c, cuisiniere: false })} />
                {c.statut === 'en_attente' && config.paiement_actif
                  ? <button className="btn petit" disabled={occupe === c.id} onClick={() => payer(c)}>Payer</button>
                  : <Statut s={c.statut} mode={c.mode} />}
                <Argent c={c} />
                {(c.statut === 'en_attente' || c.statut === 'payee') && (
                  <button className="lien" disabled={occupe === c.id} onClick={() => changer(c, 'annulee')}>Annuler</button>
                )}
                {c.statut === 'livree' && !notees.has(c.id) && enNotation !== c.id && (
                  <button className="btn miel petit" onClick={() => setEnNotation(c.id)}>Noter</button>
                )}
              </div>
              {codes[c.id] && suivis[c.id]?.prestataire !== 'stuart' && (
                <div style={{ width: '100%' }}><CodeClient code={codes[c.id]} livraison={c.mode === 'livraison'} /></div>
              )}
              {EN_COURS.includes(c.statut) && !(c.statut === 'en_attente' && config.paiement_actif) && (
                <div style={{ width: '100%' }}><SuiviCommande c={c} l={suivis[c.id]} onStatut={charger} /></div>
              )}
              {c.mode === 'retrait' && (c.statut === 'payee' || c.statut === 'prete' || (c.statut === 'en_attente' && !config.paiement_actif)) && (
                <AdresseRetrait commandeId={c.id} />
              )}
              {enNotation === c.id && (
                <Noter commande={c} onFait={() => { setNotees(new Set([...notees, c.id])); setEnNotation(null) }} />
              )}
            </div>
          ))}
        </div>
      </div>
      </div>
      </div>
    </>
  )
}
