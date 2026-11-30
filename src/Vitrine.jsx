import { useEffect, useState } from 'react'
import { supabase, photoUrl, euros, dateFr, messageErreur } from './supabase.js'
import { PhotoPlat } from './Assiette.jsx'
import { Note } from './Avis.jsx'
import { CATEGORIE_UN, ETIQUETTE_NOM } from './categories.js'

// Lien public de la page d'une cuisinière : https://…/beecook/?c=<slug>
export function lienVitrine(slug) {
  const base = window.location.href.split(/[?#]/)[0].replace(/(livreur|lancement)\/?$/, '').replace(/[^/]*$/, '')
  return `${base}?c=${encodeURIComponent(slug)}`
}

export function Partager({ slug, nom, petit = true }) {
  const [copie, setCopie] = useState(false)
  async function partager() {
    const url = lienVitrine(slug)
    if (navigator.share) {
      try { await navigator.share({ title: `${nom} sur BeeCook`, text: `Les plats faits maison de ${nom} sur BeeCook`, url }); return } catch { /* partage annulé */ }
    }
    try { await navigator.clipboard.writeText(url); setCopie(true); setTimeout(() => setCopie(false), 2500) } catch { window.prompt('Copie ce lien :', url) }
  }
  return <button className={`btn clair ${petit ? 'petit' : ''}`} onClick={partager}>{copie ? 'Lien copié ✓' : 'Partager'}</button>
}

const mois = (iso) => new Date(iso).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })

// Page d'une cuisinière : sa présentation, ses plats, ses avis. Visible sans compte (lien partagé).
export default function Vitrine({ slug, onCommander, onRetour }) {
  const [donnees, setDonnees] = useState(undefined)
  const [erreur, setErreur] = useState('')
  const [tousAvis, setTousAvis] = useState(false)

  useEffect(() => {
    setDonnees(undefined)
    supabase.rpc('vitrine', { p_slug: slug }).then(({ data, error }) => {
      if (error) setErreur(messageErreur(error))
      setDonnees(data || null)
    })
  }, [slug])

  if (erreur) return <div className="bandeau alerte">{erreur}</div>
  if (donnees === undefined) return <p className="muted">Chargement…</p>
  if (!donnees) {
    return (
      <div className="carte vide">
        <b>Cette page n’existe pas ou plus.</b>
        <p className="muted">La cuisinière a peut-être changé de lien.</p>
        {onRetour && <button className="btn petit" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={onRetour}>Voir tous les plats</button>}
      </div>
    )
  }
  const c = donnees.cuisiniere
  const avis = tousAvis ? donnees.avis : donnees.avis.slice(0, 5)

  return (
    <>
      {onRetour && <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={onRetour}>‹ Tous les plats</button>}
      <section className="vitrine-tete">
        <div className="vitrine-avatar">{(c.nom || '?').slice(0, 1).toUpperCase()}</div>
        <div className="vitrine-texte">
          <h1>{c.nom}</h1>
          <p className="muted">
            {c.ville ? `${c.ville} · ` : ''}sur BeeCook depuis {mois(c.depuis)}
          </p>
          <div className="vitrine-chiffres">
            <Note note={c.nb_avis ? { moyenne: Number(c.note), nb: c.nb_avis } : null} />
            {c.commandes > 0 && <span className="muted"><b style={{ color: 'var(--noir)' }}>{c.commandes}</b> commande{c.commandes > 1 ? 's' : ''} servie{c.commandes > 1 ? 's' : ''}</span>}
            {c.livraison_acceptee && <span className="badge">Livraison possible</span>}
          </div>
          {c.bio && <p className="vitrine-bio">{c.bio}</p>}
        </div>
        <Partager slug={c.slug} nom={c.nom} />
      </section>

      <h2>Ses plats <span className="muted">({donnees.plats.length})</span></h2>
      {donnees.plats.length === 0 && <div className="carte"><p className="muted">Pas de plat publié pour le moment. Reviens bientôt !</p></div>}
      <div className="grille-plats compacte">
        {donnees.plats.map((p) => (
          <article key={p.id} className="carte plat">
            <button className="vignette" onClick={() => onCommander(p)} aria-label={`Voir ${p.nom}`}>
              <PhotoPlat url={photoUrl(p.photo_path, true)} grande={photoUrl(p.photo_path)} sizes="(min-width: 640px) 300px, 72px" nom={p.nom} />
            </button>
            <div className="infos">
              <div className="ligne-titre">
                <button className="titre" onClick={() => onCommander(p)}>{p.nom}</button>
                <Note note={p.nb_avis ? { moyenne: Number(p.note), nb: p.nb_avis } : null} />
              </div>
              <div className="sous">{CATEGORIE_UN[p.categorie] || 'Plat'}{p.allergenes ? ` · allergènes : ${p.allergenes}` : ''}</div>
              <div className="etiquettes">{(p.etiquettes || []).slice(0, 3).map((e) => <span key={e} className="badge gris">{ETIQUETTE_NOM[e]}</span>)}</div>
              <div className="bas">
                <span className="prix">{euros(p.prix_cents)}</span>
                <button className="btn petit" onClick={() => onCommander(p)}>Commander</button>
              </div>
            </div>
          </article>
        ))}
      </div>

      {donnees.avis.length > 0 && (
        <div className="carte">
          <h2 style={{ marginTop: 0 }}>Avis des clients <span className="muted">({c.nb_avis})</span></h2>
          <div className="liste">
            {avis.map((a, i) => (
              <div key={i} className="rang" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                <span><span style={{ color: 'var(--ambre)' }}>{'★'.repeat(a.note)}</span><span style={{ color: '#d6cbae' }}>{'★'.repeat(5 - a.note)}</span> <span className="muted">· {a.plat} · {dateFr(a.created_at)}</span></span>
                {a.commentaire && <span>{a.commentaire}</span>}
              </div>
            ))}
          </div>
          {donnees.avis.length > 5 && <button className="lien" onClick={() => setTousAvis(!tousAvis)}>{tousAvis ? 'Réduire' : `Tout voir (${donnees.avis.length})`}</button>}
        </div>
      )}
    </>
  )
}
