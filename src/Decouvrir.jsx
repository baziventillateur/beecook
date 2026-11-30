import { useEffect, useState } from 'react'
import { supabase, photoUrl, euros, messageErreur } from './supabase.js'
import { PhotoPlat } from './Assiette.jsx'
import Installer from './Installer.jsx'
import ActiverNotifs from './ActiverNotifs.jsx'
import { Note, chargerNotes } from './Avis.jsx'

export default function Decouvrir({ onCommander, onLivrer }) {
  const [plats, setPlats] = useState(null)
  const [erreur, setErreur] = useState('')
  const [filtre, setFiltre] = useState('')
  const [notes, setNotes] = useState({})

  useEffect(() => {
    supabase
      .from('plats')
      .select('id, nom, description, ingredients, allergenes, prix_cents, delai_preparation, photo_path, portions_max_jour, heure_limite, cuisiniere_id, cuisinieres(nom, ville, livraison_acceptee)')
      .eq('actif', true)
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (error) setErreur(messageErreur(error))
        setPlats(data || [])
        chargerNotes((data || []).map((p) => p.id)).then(setNotes)
      })
  }, [])

  const visibles = (plats || []).filter((p) => {
    const q = filtre.trim().toLowerCase()
    if (!q) return true
    return [p.nom, p.ingredients, p.cuisinieres?.nom, p.cuisinieres?.ville].some((t) => (t || '').toLowerCase().includes(q))
  })

  return (
    <>
      <Installer />
      <ActiverNotifs texte="Pour savoir quand ta commande est prête." />
      <div>
        <h1>Mange maison, demain.</h1>
        <p className="muted">Commande la veille, la cuisinière prépare pour toi.</p>
      </div>
      <input
        className="carte"
        style={{ padding: '8px 10px', boxShadow: 'none', border: '1.5px solid var(--noir)' }}
        placeholder="Chercher un plat, une ville, une cuisinière…"
        value={filtre}
        onChange={(e) => setFiltre(e.target.value)}
      />
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {plats === null && <p className="muted">Chargement des plats…</p>}
      {plats && visibles.length === 0 && !erreur && (
        <div className="carte">
          <b>Aucun plat pour l’instant.</b>
          <p className="muted">Les premières cuisinières sont en cours de validation. Reviens bientôt !</p>        </div>
      )}
      {visibles.map((p) => (
        <div key={p.id} className="carte plat">
          <div className="vignette"><PhotoPlat url={photoUrl(p.photo_path, true)} nom={p.nom} /></div>
          <div className="infos">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' }}>
              <div className="titre">{p.nom}</div>
              <Note note={notes[p.id]} />
            </div>
            <div className="sous">{p.cuisinieres?.nom}{p.cuisinieres?.ville ? ` · ${p.cuisinieres.ville}` : ''}{p.cuisinieres?.livraison_acceptee ? ' · 🛵' : ''}</div>
            {p.allergenes && <div className="muted">Allergènes : {p.allergenes}</div>}
            <div className="bas">
              <span className="prix">{euros(p.prix_cents)}</span>
              <button className="btn petit" onClick={() => onCommander(p)}>Commander</button>
            </div>
          </div>
        </div>
      ))}
      {onLivrer && <button className="lien" style={{ alignSelf: 'center', marginTop: 6 }} onClick={onLivrer}>Tu veux livrer pour BeeCook ? Deviens livreur</button>}
    </>
  )
}
