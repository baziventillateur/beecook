import { useEffect, useState } from 'react'
import { supabase, euros, dateFr, messageErreur } from './supabase.js'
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

  const champs = 'id, date_retrait, mode, statut, quantite, total_cents, created_at, plats(nom), cuisinieres(nom)'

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
  const aTraiter = (recues || []).filter((c) => EN_COURS.includes(c.statut))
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
                        <div><b>{c.quantite} × {c.plats?.nom}</b><div className="muted">{dateFr(c.date_retrait)}</div></div>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                          <BoutonMessage nonLus={nonLus[c.id]} onClick={() => setConversation({ c, cuisiniere: true })} />
                          <Statut s={c.statut} />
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
                <div className="muted">{c.cuisinieres?.nom} · {dateFr(c.date_retrait)} · {euros(c.total_cents)}</div>
              </div>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                <BoutonMessage nonLus={nonLus[c.id]} onClick={() => setConversation({ c, cuisiniere: false })} />
                <Statut s={c.statut} />
                {c.statut === 'en_attente' && (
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
