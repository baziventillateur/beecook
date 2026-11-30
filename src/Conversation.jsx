import { useEffect, useRef, useState } from 'react'
import { supabase, dateFr, messageErreur } from './supabase.js'

function heure(iso) {
  return new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

// Conversation entre le client et la cuisinière, pour une commande.
export default function Conversation({ commande, user, estCuisiniere, onRetour }) {
  const [messages, setMessages] = useState(null)
  const [texte, setTexte] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const bas = useRef(null)

  async function charger() {
    const { data, error } = await supabase.from('messages').select('id, auteur_id, corps, created_at, lu_at')
      .eq('commande_id', commande.id).order('created_at', { ascending: true }).limit(300)
    if (error) return setErreur(messageErreur(error))
    setMessages(data)
    if (data.some((m) => m.auteur_id !== user.id && !m.lu_at)) supabase.rpc('messages_lus', { p_commande: commande.id })
  }

  useEffect(() => {
    charger()
    const minuteur = setInterval(charger, 8000)
    return () => clearInterval(minuteur)
  }, [commande.id])

  useEffect(() => { bas.current?.scrollIntoView({ block: 'end' }) }, [messages?.length])

  async function envoyer(e) {
    e.preventDefault()
    const corps = texte.trim()
    if (!corps) return
    setOccupe(true)
    setErreur('')
    const { error } = await supabase.from('messages').insert({ commande_id: commande.id, auteur_id: user.id, corps })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    setTexte('')
    charger()
  }

  const autre = estCuisiniere ? 'le client' : (commande.cuisinieres?.nom || 'la cuisinière')

  return (
    <>
      <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={onRetour}>‹ Retour aux commandes</button>
      <div className="carte" style={{ padding: '8px 10px' }}>
        <b>{commande.quantite} × {commande.plats?.nom}</b>
        <div className="muted">{dateFr(commande.date_retrait)} · conversation avec {autre}</div>
      </div>
      {messages === null && <p className="muted">Chargement…</p>}
      {messages?.length === 0 && (
        <p className="muted">
          {estCuisiniere ? 'Indique au client l’adresse et l’heure de retrait.' : 'Demande l’adresse et l’heure de retrait, ou précise une préférence.'}
        </p>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 60 }}>
        {messages?.map((m) => {
          const moi = m.auteur_id === user.id
          return (
            <div key={m.id} style={{ alignSelf: moi ? 'flex-end' : 'flex-start', maxWidth: '80%' }}>
              <div style={{
                background: moi ? 'var(--noir)' : '#fff', color: moi ? '#fff' : 'var(--noir)',
                border: moi ? 0 : '1px solid var(--bord)', borderRadius: moi ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                padding: '7px 10px', fontSize: 13, whiteSpace: 'pre-wrap', wordBreak: 'break-word', boxShadow: '0 2px 6px rgba(10,10,14,.08)',
              }}>{m.corps}</div>
              <div className="muted" style={{ fontSize: 10, textAlign: moi ? 'right' : 'left', marginTop: 2 }}>
                {heure(m.created_at)}{moi && m.lu_at ? ' · lu' : ''}
              </div>
            </div>
          )
        })}
        <div ref={bas} />
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <form onSubmit={envoyer} style={{ position: 'fixed', left: 0, right: 0, bottom: 'calc(52px + env(safe-area-inset-bottom))', zIndex: 4, display: 'flex', justifyContent: 'center', background: 'var(--creme)', borderTop: '1px solid var(--bord)', padding: '6px 10px' }}>
        <div style={{ display: 'flex', gap: 6, width: '100%', maxWidth: 460 }}>
          <input value={texte} maxLength={1000} onChange={(e) => setTexte(e.target.value)} placeholder="Écrire un message…"
            style={{ flex: 1, border: '1.5px solid var(--noir)', borderRadius: 999, padding: '7px 12px', background: '#fff' }} />
          <button className="btn petit" disabled={occupe || !texte.trim()}>Envoyer</button>
        </div>
      </form>
    </>
  )
}
