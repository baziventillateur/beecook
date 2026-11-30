import { useEffect, useState } from 'react'
import { supabase, dateFr, messageErreur } from './supabase.js'

// Petite note affichée sur les cartes : « ★ 4,7 (12) » ou « Nouveau ».
export function Note({ note }) {
  if (!note || !note.nb) return <span className="badge">Nouveau</span>
  return (
    <span style={{ fontSize: 12, fontWeight: 700 }}>
      <span style={{ color: 'var(--ambre)' }}>★</span> {String(note.moyenne).replace('.', ',')} <span className="muted">({note.nb})</span>
    </span>
  )
}

// Notes moyennes pour une liste de plats : { [plat_id]: { moyenne, nb } }.
export async function chargerNotes(ids) {
  if (!ids.length) return {}
  const { data } = await supabase.rpc('notes_plats', { p_plats: ids })
  return Object.fromEntries((data || []).map((n) => [n.plat_id, { moyenne: Number(n.moyenne), nb: Number(n.nb) }]))
}

function Etoiles({ valeur, onChange }) {
  return (
    <div style={{ display: 'flex', gap: 2 }} role="radiogroup" aria-label="Note">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={valeur === n} aria-label={`${n} sur 5`} onClick={() => onChange(n)}
          style={{ border: 0, background: 'none', fontSize: 24, lineHeight: 1, padding: '0 2px', cursor: 'pointer', color: n <= valeur ? 'var(--ambre)' : '#d6cbae' }}>
          ★
        </button>
      ))}
    </div>
  )
}

// Formulaire d'avis pour une commande remise.
export function Noter({ commande, onFait }) {
  const [note, setNote] = useState(0)
  const [commentaire, setCommentaire] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  async function envoyer() {
    setOccupe(true)
    setErreur('')
    const { error } = await supabase.rpc('donner_avis', { p_commande: commande.id, p_note: note, p_commentaire: commentaire })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    onFait()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 0 4px', width: '100%' }}>
      <div style={{ fontSize: 12 }}>Comment était ton <b>{commande.plats?.nom}</b> ?</div>
      <Etoiles valeur={note} onChange={setNote} />
      <textarea value={commentaire} maxLength={500} onChange={(e) => setCommentaire(e.target.value)} placeholder="Un mot pour la cuisinière (facultatif)"
        style={{ border: '1.5px solid var(--noir)', borderRadius: 9, padding: '6px 8px', minHeight: 44, background: '#fff' }} />
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <button className="btn petit" style={{ alignSelf: 'flex-start' }} disabled={!note || occupe} onClick={envoyer}>{occupe ? 'Envoi…' : 'Publier mon avis'}</button>
    </div>
  )
}

// Derniers avis d'un plat (fiche de commande).
export function DerniersAvis({ platId }) {
  const [avis, setAvis] = useState(null)
  const [tout, setTout] = useState(false)
  useEffect(() => {
    supabase.from('avis').select('id, note, commentaire, created_at').eq('plat_id', platId)
      .order('created_at', { ascending: false }).limit(20).then(({ data }) => setAvis(data || []))
  }, [platId])
  if (!avis || avis.length === 0) return null
  const visibles = tout ? avis : avis.slice(0, 3)
  return (
    <div className="carte">
      <b style={{ fontSize: 13 }}>Avis des clients</b>
      <div className="liste">
        {visibles.map((a) => (
          <div key={a.id} className="rang" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
            <span><span style={{ color: 'var(--ambre)' }}>{'★'.repeat(a.note)}</span><span style={{ color: '#d6cbae' }}>{'★'.repeat(5 - a.note)}</span> <span className="muted">· {dateFr(a.created_at)}</span></span>
            {a.commentaire && <span>{a.commentaire}</span>}
          </div>
        ))}
      </div>
      {avis.length > 3 && <button className="lien" onClick={() => setTout(!tout)}>{tout ? 'Réduire' : `Tout voir (${avis.length})`}</button>}
    </div>
  )
}

// Fenêtre de notation : plat (client) ou client (cuisinière), avec « Plus tard » (rappel dans 1 h).
export function ModaleNotation({ item, onFin }) {
  const [note, setNote] = useState(0)
  const [commentaire, setCommentaire] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const client = item.type === 'noter_client'

  async function envoyer() {
    setOccupe(true)
    setErreur('')
    const { error } = client
      ? await supabase.rpc('noter_client', { p_commande: item.commande_id, p_note: note, p_commentaire: commentaire })
      : await supabase.rpc('donner_avis', { p_commande: item.commande_id, p_note: note, p_commentaire: commentaire })
    setOccupe(false)
    if (error && !/déjà/.test(error.message || '')) return setErreur(messageErreur(error))
    onFin(true)
  }

  async function plusTard() {
    setOccupe(true)
    await supabase.rpc('noter_plus_tard', { p_commande: item.commande_id, p_type: item.type })
    onFin(false)
  }

  return (
    <div className="voile" role="dialog" aria-modal="true" aria-label={client ? 'Noter le client' : 'Noter le plat'}>
      <div className="modale">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
          <div>
            <b style={{ fontSize: 15 }}>{client ? 'Comment s’est passé ce client ?' : `Alors, ce ${item.plat} ?`}</b>
            <div className="muted">
              {client ? `Commande ${item.plat} · ta note reste entre toi et BeeCook.` : `${item.qui ? `Cuisiné par ${item.qui} · ` : ''}ta note aide les autres clients.`}
            </div>
          </div>
          <button className="lien" aria-label="Plus tard" disabled={occupe} onClick={plusTard} style={{ fontSize: 18, textDecoration: 'none' }}>×</button>
        </div>
        <Etoiles valeur={note} onChange={setNote} />
        <textarea value={commentaire} maxLength={500} onChange={(e) => setCommentaire(e.target.value)}
          placeholder={client ? 'Ponctuel, sympa… (facultatif)' : 'Un mot pour la cuisinière (facultatif)'}
          style={{ border: '1.5px solid var(--noir)', borderRadius: 9, padding: '6px 8px', minHeight: 44, background: '#fff' }} />
        {erreur && <div className="bandeau alerte">{erreur}</div>}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button className="btn" style={{ flex: 1 }} disabled={!note || occupe} onClick={envoyer}>{occupe ? 'Envoi…' : 'Publier ma note'}</button>
          <button className="btn clair" disabled={occupe} onClick={plusTard}>Plus tard</button>
        </div>
        <div className="muted" style={{ textAlign: 'center' }}>« Plus tard » : on te le rappelle dans 1 heure.</div>
      </div>
    </div>
  )
}

// Notes à donner : vérifiées à l'ouverture de l'appli et à chaque retour dessus.
export function NotationsEnAttente({ actif = true }) {
  const [liste, setListe] = useState([])
  function charger() {
    supabase.rpc('notations_en_attente').then(({ data }) => setListe(Array.isArray(data) ? data : []))
  }
  useEffect(() => {
    charger()
    const vu = () => { if (document.visibilityState === 'visible') charger() }
    document.addEventListener('visibilitychange', vu)
    return () => document.removeEventListener('visibilitychange', vu)
  }, [])
  if (!actif || liste.length === 0) return null
  return <ModaleNotation key={liste[0].commande_id + liste[0].type} item={liste[0]} onFin={() => setListe(liste.slice(1))} />
}
