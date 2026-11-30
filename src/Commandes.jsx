import { useEffect, useState } from 'react'
import { supabase, euros, dateFr, messageErreur, chargerConfig, paiement } from './supabase.js'
import Conversation from './Conversation.jsx'
import { Noter } from './Avis.jsx'

const STATUTS = {
  en_attente: ['En attente', 'gris'],
  payee: ['Payée', ''],
  prete: ['Prête', 'vert'],
  livree: ['Remise', 'vert'],
  annulee: ['Annulée', 'rouge'],
}
const EN_COURS = ['en_attente', 'payee', 'prete']

function Statut({ s }) {
  const [texte, couleur] = STATUTS[s] || [s, 'gris']
  return <span className={`badge ${couleur}`}>{texte}</span>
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
  const [miennes, setMiennes] = useState(null)
  const [recues, setRecues] = useState(null)
  const [nonLus, setNonLus] = useState({})
  const [erreur, setErreur] = useState('')
  const [occupe, setOccupe] = useState(null)
  const [toutesRecues, setToutesRecues] = useState(false)
  const [conversation, setConversation] = useState(null)
  const [notees, setNotees] = useState(new Set())
  const [enNotation, setEnNotation] = useState(null)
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

  const champs = 'id, date_retrait, mode, statut, quantite, total_cents, part_cuisiniere_cents, reduction_cents, paye_at, versement_statut, remboursement_statut, created_at, plats(nom), cuisinieres(nom)'

  function charger() {
    supabase.from('commandes').select(champs).eq('client_id', user.id).order('date_retrait', { ascending: false }).limit(50)
      .then(({ data, error }) => { if (error) setErreur(messageErreur(error)); setMiennes(data || []) })
    if (estCuisiniere) {
      supabase.from('commandes').select(champs).eq('cuisiniere_id', user.id).order('date_retrait', { ascending: true }).limit(200)
        .then(({ data }) => setRecues(data || []))
    }
    supabase.from('avis').select('commande_id').eq('client_id', user.id)
      .then(({ data }) => setNotees(new Set((data || []).map((a) => a.commande_id))))
    supabase.rpc('mes_non_lus').then(({ data }) => setNonLus(Object.fromEntries((data || []).map((r) => [r.commande_id, Number(r.n)]))))
  }
  useEffect(() => {
    if (conversation) return
    charger()
    const minuteur = setInterval(charger, 30 * 1000)
    return () => clearInterval(minuteur)
  }, [user.id, estCuisiniere, conversation])

  async function changer(c, statut) {
    if (statut === 'annulee' && !window.confirm('Annuler cette commande ?')) return
    setOccupe(c.id)
    setErreur('')
    const { error } = await supabase.rpc('commande_statut', { p_id: c.id, p_statut: statut })
    setOccupe(null)
    if (error) return setErreur(messageErreur(error))
    charger()
  }

  if (conversation) {
    return <Conversation commande={conversation.c} estCuisiniere={conversation.cuisiniere} user={user} onRetour={() => setConversation(null)} />
  }

  // À préparer d'abord ; les commandes terminées passent derrière un bouton.
  // Quand le paiement est actif, une commande non payée n'apparaît pas encore chez la cuisinière.
  const aTraiter = (recues || []).filter((c) => EN_COURS.includes(c.statut) && !(config.paiement_actif && c.statut === 'en_attente'))
  const terminees = (recues || []).filter((c) => !EN_COURS.includes(c.statut))

  return (
    <>
      <h1>Commandes</h1>
      {erreur && <div className="bandeau alerte">{erreur}</div>}

      {estCuisiniere && (
        <>
          <Preparation commandes={aTraiter} />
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
                    <BoutonMessage nonLus={nonLus[c.id]} onClick={() => setConversation({ c, cuisiniere: true })} />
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
                        <div><b>{c.quantite} × {c.plats?.nom}</b><div className="muted">{dateFr(c.date_retrait)}{c.part_cuisiniere_cents ? ` · ${euros(c.part_cuisiniere_cents)} pour toi` : ''}</div></div>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <BoutonMessage nonLus={nonLus[c.id]} onClick={() => setConversation({ c, cuisiniere: true })} />
                          <Statut s={c.statut} />
                          <Argent c={c} cuisiniere />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      <div className="carte">
        <h2 style={{ marginTop: 0 }}>Mes commandes</h2>
        {miennes === null && <p className="muted">Chargement…</p>}
        {miennes?.length === 0 && <p className="muted">Tu n’as pas encore commandé.</p>}
        <div className="liste">
          {miennes?.map((c) => (
            <div key={c.id} className="rang" style={{ flexWrap: 'wrap' }}>
              <div>
                <b>{c.quantite} × {c.plats?.nom}</b>
                <div className="muted">
                  {c.cuisinieres?.nom} · {dateFr(c.date_retrait)} · {euros(c.total_cents)}
                  {c.reduction_cents > 0 && <span className="badge vert" style={{ marginLeft: 4 }}>−{euros(c.reduction_cents)}</span>}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <BoutonMessage nonLus={nonLus[c.id]} onClick={() => setConversation({ c, cuisiniere: false })} />
                {c.statut === 'en_attente' && config.paiement_actif
                  ? <button className="btn petit" disabled={occupe === c.id} onClick={() => payer(c)}>Payer</button>
                  : <Statut s={c.statut} />}
                <Argent c={c} />
                {(c.statut === 'en_attente' || c.statut === 'payee') && (
                  <button className="lien" disabled={occupe === c.id} onClick={() => changer(c, 'annulee')}>Annuler</button>
                )}
                {c.statut === 'livree' && !notees.has(c.id) && enNotation !== c.id && (
                  <button className="btn miel petit" onClick={() => setEnNotation(c.id)}>Noter</button>
                )}
              </div>
              {enNotation === c.id && (
                <Noter commande={c} onFait={() => { setNotees(new Set([...notees, c.id])); setEnNotation(null) }} />
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
