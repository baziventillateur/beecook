import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase, photoUrl, euros, messageErreur, chargerConfig } from './supabase.js'
import { PhotoPlat } from './Assiette.jsx'
import Installer from './Installer.jsx'
import ActiverNotifs from './ActiverNotifs.jsx'
import { Note } from './Avis.jsx'
import { CATEGORIES, ETIQUETTES, ETIQUETTE_NOM, score } from './categories.js'
import { RAYONS, RAYON_DEFAUT, zoneMemorisee, memoriserZone, chercherLieux, villeDuPoint, maPosition, distanceTexte } from './geo.js'

const TRIS = [['pertinence', 'Pertinence'], ['note', 'Mieux notés'], ['prix', 'Prix croissant'], ['nouveaux', 'Nouveautés']]

function Icone({ d, taille = 14 }) {
  return (
    <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}
const PIN = 'M12 21s-7-6.1-7-11.5A7 7 0 0 1 19 9.5C19 14.9 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'
const LOUPE = 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3'

// Zone de recherche : position du téléphone ou ville tapée, puis rayon.
function ChoixZone({ zone, onChange, onFermer }) {
  const [texte, setTexte] = useState('')
  const [lieux, setLieux] = useState([])
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    if (texte.trim().length < 3) return setLieux([])
    const t = setTimeout(() => chercherLieux(texte).then(setLieux).catch((e) => setErreur(e.message)), 300)
    return () => clearTimeout(t)
  }, [texte])

  async function localiser() {
    setOccupe(true)
    setErreur('')
    try {
      const p = await maPosition()
      const ville = await villeDuPoint(p.lat, p.lng)
      onChange({ ...p, label: ville || 'Ma position', rayon: zone?.rayon ?? RAYON_DEFAUT, gps: true })
      onFermer()
    } catch (e) {
      setErreur(e.message)
    }
    setOccupe(false)
  }

  return (
    <div className="zone-panneau carte" role="dialog" aria-label="Choisir ma zone">
      <button className="btn petit" disabled={occupe} onClick={localiser} style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'center' }}>
        <Icone d={PIN} /> {occupe ? 'Recherche de ta position…' : 'Utiliser ma position'}
      </button>
      <div className="champ">
        <span>Ou une ville, une adresse</span>
        <input value={texte} onChange={(e) => setTexte(e.target.value)} placeholder="Argenteuil, Paris 18e…" autoFocus />
      </div>
      {lieux.length > 0 && (
        <div className="liste">
          {lieux.map((l) => (
            <button key={`${l.lat},${l.lng}`} className="rang suggestion" onClick={() => { onChange({ lat: l.lat, lng: l.lng, label: l.ville || l.label, rayon: zone?.rayon ?? RAYON_DEFAUT }); onFermer() }}>
              {l.label}
            </button>
          ))}
        </div>
      )}
      {zone && (
        <div className="champ">
          <span>Distance</span>
          <div className="puces">
            {RAYONS.map((r) => (
              <button key={r} className={`puce ${zone.rayon === r ? 'active' : ''}`} onClick={() => onChange({ ...zone, rayon: r })}>{r} km</button>
            ))}
            <button className={`puce ${zone.rayon === null ? 'active' : ''}`} onClick={() => onChange({ ...zone, rayon: null })}>Partout</button>
          </div>
        </div>
      )}
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        {zone ? <button className="lien" onClick={() => { onChange(null); onFermer() }}>Oublier ma zone</button> : <span />}
        <button className="lien" onClick={onFermer}>Fermer</button>
      </div>
    </div>
  )
}

// Aide au choix : meilleurs plats, cuisinières les mieux notées, les plus actives (dans la zone choisie).
function AideAuChoix({ plats, onCommander, onCuisiniere }) {
  const cuisinieres = useMemo(() => {
    const parId = {}
    for (const p of plats) {
      const c = (parId[p.cuisiniere_id] ||= { id: p.cuisiniere_id, ...p.cuisinieres, nb: 0, somme: 0, commandes: 0, plats: 0, photo: null, distance: p.distance_km })
      c.nb += p.nb_avis
      c.somme += (Number(p.note) || 0) * p.nb_avis
      c.commandes += p.commandes_30j
      c.plats += 1
      c.photo ||= p.photo_path
    }
    return Object.values(parId).map((c) => ({ ...c, note: c.nb ? Math.round((c.somme / c.nb) * 10) / 10 : null }))
  }, [plats])

  const rails = [
    ['plats', 'Les mieux notés', plats.filter((p) => p.nb_avis > 0).sort((a, b) => score(b.note, b.nb_avis) - score(a.note, a.nb_avis)).slice(0, 8)],
    ['cuisinieres', 'Cuisinières favorites', cuisinieres.filter((c) => c.nb > 0).sort((a, b) => score(b.note, b.nb) - score(a.note, a.nb)).slice(0, 8)],
    ['actives', 'Les plus actives', cuisinieres.filter((c) => c.commandes > 0).sort((a, b) => b.commandes - a.commandes).slice(0, 8)],
  ].filter(([, , l]) => l.length > 0)
  const [choix, setChoix] = useState(null)
  const actif = rails.find(([cle]) => cle === choix) || rails[0]
  if (!actif) return null
  const [cle, , liste] = actif

  return (
    <section className="aide-choix">
      <div className="aide-entete">
        <h2>Pour t’aider à choisir</h2>
        <div className="onglets-mini" role="tablist">
          {rails.map(([k, titre]) => (
            <button key={k} role="tab" aria-selected={k === cle} className={k === cle ? 'actif' : ''} onClick={() => setChoix(k)}>{titre}</button>
          ))}
        </div>
      </div>
      <div className="rail">
        {cle === 'plats' && liste.map((p, i) => (
          <button key={p.id} className="mini-carte" onClick={() => onCommander(p)}>
            <span className="rang-num">{i + 1}</span>
            <span className="mini-photo"><PhotoPlat url={photoUrl(p.photo_path, true)} nom={p.nom} /></span>
            <span className="mini-texte">
              <b>{p.nom}</b>
              <span className="muted">{p.cuisinieres?.nom} · {euros(p.prix_cents)}</span>
              <Note note={{ moyenne: Number(p.note), nb: p.nb_avis }} />
            </span>
          </button>
        ))}
        {cle !== 'plats' && liste.map((c, i) => (
          <button key={c.id} className="mini-carte" onClick={() => onCuisiniere(c.slug)}>
            <span className="rang-num">{i + 1}</span>
            <span className="mini-photo avatar">{c.photo ? <PhotoPlat url={photoUrl(c.photo, true)} nom={c.nom} /> : (c.nom || '?').slice(0, 1).toUpperCase()}</span>
            <span className="mini-texte">
              <b>{c.nom}</b>
              <span className="muted">{c.ville || ''}{c.ville ? ' · ' : ''}{c.plats} plat{c.plats > 1 ? 's' : ''}</span>
              {cle === 'actives'
                ? <span className="muted"><b style={{ color: 'var(--noir)' }}>{c.commandes}</b> commande{c.commandes > 1 ? 's' : ''} ce mois</span>
                : <Note note={{ moyenne: c.note, nb: c.nb }} />}
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

export default function Decouvrir({ onCommander, onCuisiniere, onLivrer, estLivreur }) {
  const [plats, setPlats] = useState(null)
  const [erreur, setErreur] = useState('')
  const [filtre, setFiltre] = useState('')
  const [zone, setZoneEtat] = useState(zoneMemorisee)
  const [panneau, setPanneau] = useState(false)
  const [mode, setMode] = useState('tous')
  const [categorie, setCategorie] = useState(null)
  const [etiquettes, setEtiquettes] = useState([])
  const [tri, setTri] = useState('pertinence')
  const [config, setConfig] = useState({ livraison_actif: false })
  const zoneRef = useRef(null)

  useEffect(() => { chargerConfig().then(setConfig) }, [])

  useEffect(() => {
    setPlats(null)
    supabase.rpc('decouvrir', zone ? { p_lat: zone.lat, p_lng: zone.lng } : {}).then(({ data, error }) => {
      if (error) setErreur(messageErreur(error))
      setPlats(Array.isArray(data) ? data : [])
    })
  }, [zone?.lat, zone?.lng])

  // Le panneau de zone se ferme quand on touche ailleurs.
  useEffect(() => {
    if (!panneau) return
    const dehors = (e) => { if (zoneRef.current && !zoneRef.current.contains(e.target)) setPanneau(false) }
    document.addEventListener('pointerdown', dehors)
    return () => document.removeEventListener('pointerdown', dehors)
  }, [panneau])

  function setZone(z) {
    setZoneEtat(z)
    memoriserZone(z)
  }

  // Plats de la zone (distance), puis filtres et recherche.
  const dansZone = useMemo(() => (plats || []).filter((p) => !zone || zone.rayon === null || (p.distance_km !== null && p.distance_km <= zone.rayon)), [plats, zone])
  const visibles = useMemo(() => {
    const q = filtre.trim().toLowerCase()
    const liste = dansZone.filter((p) => {
      if (mode === 'livraison' && !p.cuisinieres?.livraison_acceptee) return false
      if (categorie && p.categorie !== categorie) return false
      if (etiquettes.some((e) => !(p.etiquettes || []).includes(e))) return false
      if (q && ![p.nom, p.ingredients, p.description, p.cuisinieres?.nom, p.cuisinieres?.ville].some((t) => (t || '').toLowerCase().includes(q))) return false
      return true
    })
    const parTri = {
      note: (a, b) => score(b.note, b.nb_avis) - score(a.note, a.nb_avis),
      prix: (a, b) => a.prix_cents - b.prix_cents,
      nouveaux: (a, b) => String(b.created_at).localeCompare(String(a.created_at)),
      pertinence: zone ? (a, b) => (a.distance_km ?? 999) - (b.distance_km ?? 999) || score(b.note, b.nb_avis) - score(a.note, a.nb_avis)
        : (a, b) => score(b.note, b.nb_avis) - score(a.note, a.nb_avis),
    }
    return [...liste].sort(parTri[tri])
  }, [dansZone, filtre, mode, categorie, etiquettes, tri, zone])

  const nbFiltres = (mode !== 'tous' ? 1 : 0) + (categorie ? 1 : 0) + etiquettes.length + (filtre.trim() ? 1 : 0)
  const toutEffacer = () => { setMode('tous'); setCategorie(null); setEtiquettes([]); setFiltre('') }
  const basculerEtiquette = (e) => setEtiquettes(etiquettes.includes(e) ? etiquettes.filter((x) => x !== e) : [...etiquettes, e])
  const zoneTexte = zone ? `${zone.label}${zone.rayon ? ` · ${zone.rayon} km` : ' · partout'}` : 'Choisir ma zone'

  return (
    <>
      <Installer />
      <ActiverNotifs texte="Pour savoir quand ta commande est prête." />

      <div className="decouvrir-tete">
        <div>
          <h1>Mange maison, demain.</h1>
          <p className="muted">Commande la veille, la cuisinière prépare pour toi.</p>
        </div>
        <div className="barre-recherche">
          <div className="zone" ref={zoneRef}>
            <button className={`zone-bouton ${zone ? 'choisie' : ''}`} onClick={() => setPanneau(!panneau)} aria-expanded={panneau}>
              <Icone d={PIN} /> <span>{zoneTexte}</span> <span aria-hidden="true">▾</span>
            </button>
            {panneau && <ChoixZone zone={zone} onChange={setZone} onFermer={() => setPanneau(false)} />}
          </div>
          <label className="recherche">
            <Icone d={LOUPE} />
            <input type="search" aria-label="Chercher" placeholder="Un plat, une cuisinière…" value={filtre} onChange={(e) => setFiltre(e.target.value)} />
          </label>
        </div>
      </div>

      <div className="filtres" aria-label="Filtres">
        <div className="segmente">
          {[['tous', 'Tous'], ['livraison', 'Livraison'], ['retrait', 'Retrait']].map(([k, t]) => (
            <button key={k} className={mode === k ? 'actif' : ''} disabled={k === 'livraison' && !config.livraison_actif}
              title={k === 'livraison' && !config.livraison_actif ? 'La livraison arrive bientôt' : undefined}
              onClick={() => setMode(k)}>{t}</button>
          ))}
        </div>
        <span className="separateur" aria-hidden="true" />
        {CATEGORIES.map(([k, t]) => (
          <button key={k} className={`puce ${categorie === k ? 'active' : ''}`} aria-pressed={categorie === k} onClick={() => setCategorie(categorie === k ? null : k)}>{t}</button>
        ))}
        <span className="separateur" aria-hidden="true" />
        {ETIQUETTES.map(([k, t]) => (
          <button key={k} className={`puce ${etiquettes.includes(k) ? 'active' : ''}`} aria-pressed={etiquettes.includes(k)} onClick={() => basculerEtiquette(k)}>{t}</button>
        ))}
      </div>

      {!zone && plats && plats.length > 0 && (
        <div className="astuce">
          <Icone d={PIN} /> <span>Trouve les plats près de chez toi.</span>
          <button className="lien" onClick={() => setPanneau(true)}>Choisir ma zone</button>
        </div>
      )}

      {plats && nbFiltres === 0 && <AideAuChoix plats={dansZone} onCommander={(p) => onCommander(p, mode)} onCuisiniere={onCuisiniere} />}

      <div className="resultats-tete">
        <span className="muted">
          {plats === null ? 'Chargement…' : `${visibles.length} plat${visibles.length > 1 ? 's' : ''}${zone && zone.rayon ? ` à moins de ${zone.rayon} km` : ''}`}
          {nbFiltres > 0 && <> · <button className="lien" onClick={toutEffacer}>Effacer les filtres</button></>}
        </span>
        <label className="tri">
          <span className="muted">Trier</span>
          <select value={tri} onChange={(e) => setTri(e.target.value)}>
            {TRIS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
      </div>

      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {plats && visibles.length === 0 && !erreur && (
        <div className="carte vide">
          {plats.length === 0 ? (
            <><b>Aucun plat pour l’instant.</b><p className="muted">Les premières cuisinières sont en cours de validation. Reviens bientôt !</p></>
          ) : dansZone.length === 0 && zone ? (
            <>
              <b>Pas encore de cuisinière à moins de {zone.rayon} km de {zone.label}.</b>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                {zone.rayon && zone.rayon < 20 && <button className="btn petit" onClick={() => setZone({ ...zone, rayon: 20 })}>Élargir à 20 km</button>}
                <button className="btn clair petit" onClick={() => setZone({ ...zone, rayon: null })}>Voir partout</button>
              </div>
            </>
          ) : (
            <><b>Aucun plat ne correspond.</b><p className="muted">Retire un filtre ou essaie un autre mot.</p><button className="btn clair petit" style={{ alignSelf: 'flex-start', marginTop: 6 }} onClick={toutEffacer}>Effacer les filtres</button></>
          )}
        </div>
      )}

      <div className="grille-plats compacte">
        {visibles.map((p) => (
          <article key={p.id} className="carte plat">
            <button className="vignette" onClick={() => onCommander(p, mode)} aria-label={`Voir ${p.nom}`}>
              <PhotoPlat url={photoUrl(p.photo_path, true)} grande={photoUrl(p.photo_path)} sizes="(min-width: 640px) 300px, 72px" nom={p.nom} />
              {p.distance_km !== null && p.distance_km !== undefined && <span className="distance">{distanceTexte(p.distance_km)}</span>}
            </button>
            <div className="infos">
              <div className="ligne-titre">
                <button className="titre" onClick={() => onCommander(p, mode)}>{p.nom}</button>
                <Note note={p.nb_avis ? { moyenne: Number(p.note), nb: p.nb_avis } : null} />
              </div>
              <div className="sous">
                <button className="lien-cuisiniere" onClick={() => onCuisiniere(p.cuisinieres?.slug)}>{p.cuisinieres?.nom}</button>
                {p.cuisinieres?.ville ? ` · ${p.cuisinieres.ville}` : ''}
              </div>
              <div className="etiquettes">
                {p.cuisinieres?.livraison_acceptee && config.livraison_actif && <span className="badge">Livraison</span>}
                {(p.etiquettes || []).slice(0, 3).map((e) => <span key={e} className="badge gris">{ETIQUETTE_NOM[e]}</span>)}
              </div>
              <div className="bas">
                <span className="prix">{euros(p.prix_cents)}</span>
                <button className="btn petit" onClick={() => onCommander(p, mode)}>Commander</button>
              </div>
            </div>
          </article>
        ))}
      </div>
      {onLivrer && <button className="lien" style={{ alignSelf: 'center', marginTop: 6 }} onClick={onLivrer}>{estLivreur ? 'Ouvrir mon appli livreur' : 'Tu veux livrer pour BeeCook ? Deviens livreur'}</button>}
    </>
  )
}
