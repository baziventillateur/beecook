import { useEffect, useState } from 'react'
import { supabase } from './supabase.js'
import { chercherLieux, adresseDuPoint, maPosition } from './geo.js'

// Champ d'adresse repris de CovoitGo (PlaceInput) : de vraies adresses proposées pendant la saisie
// (service public et gratuit de l'IGN), les adresses déjà utilisées et les favoris en tête,
// et un bouton pour prendre la position du téléphone. La valeur n'est retenue qu'une fois choisie dans la liste.
//  value : { label, rue, codePostal, ville, lat, lng } ou null
const MAX_RECENTES = 20

async function cle() {
  const { data } = await supabase.auth.getSession()
  return data.session ? `beecook-adresses-${data.session.user.id}` : 'beecook-adresses'
}
function trier(liste) {
  return [...liste].sort((a, b) => Number(b.fav) - Number(a.fav) || b.utilise - a.utilise)
}
async function lire() {
  try { return trier(JSON.parse(localStorage.getItem(await cle()) || '[]')) } catch { return [] }
}
async function ecrire(liste) {
  const triee = trier(liste)
  const gardee = [...triee.filter((p) => p.fav), ...triee.filter((p) => !p.fav).slice(0, MAX_RECENTES)]
  try { localStorage.setItem(await cle(), JSON.stringify(gardee)) } catch { /* stockage plein */ }
  return gardee
}
async function retenir(lieu) {
  const liste = await lire()
  const connue = liste.find((p) => p.label === lieu.label)
  return ecrire([{ ...lieu, fav: connue?.fav ?? false, utilise: Date.now() }, ...liste.filter((p) => p.label !== lieu.label)])
}
async function basculerFavori(label) {
  return ecrire((await lire()).map((p) => (p.label === label ? { ...p, fav: !p.fav } : p)))
}

export default function ChampAdresse({ titre, value, onChange, exiger = 'rue', textes = {} }) {
  const [texte, setTexte] = useState(value?.label ?? '')
  const [resultats, setResultats] = useState([])
  const [erreur, setErreur] = useState('')
  const [enregistrees, setEnregistrees] = useState([])
  const [ouvert, setOuvert] = useState(false)
  const [localisation, setLocalisation] = useState(false)
  const [toutes, setToutes] = useState(false)
  const x = {
    placeholder: 'Tape une adresse…', retenue: 'Adresse retenue', aide: 'Choisis une adresse dans la liste, ou touche la cible pour te localiser',
    numero: 'Ajoute le numéro de la rue', localiser: 'Me localiser', voirMoins: 'Voir moins', voirAutres: (n) => `Voir les ${n} autres`, ...textes,
  }

  useEffect(() => { lire().then(setEnregistrees) }, [])
  useEffect(() => { if (value?.label && value.label !== texte) setTexte(value.label) }, [value?.label])

  function choisir(lieu) {
    // Une adresse de livraison doit aller jusqu'au numéro de la rue.
    if (exiger === 'rue' && lieu.type && lieu.type !== 'housenumber') {
      setTexte(`${lieu.rue || lieu.label} `)
      setErreur(x.numero)
      setResultats([])
      return
    }
    const v = { label: lieu.label, rue: lieu.rue, codePostal: lieu.codePostal, ville: lieu.ville, lat: lieu.lat, lng: lieu.lng, type: lieu.type }
    onChange(v)
    setTexte(lieu.label)
    setResultats([])
    setOuvert(false)
    setErreur('')
    retenir(v).then(setEnregistrees)
  }

  // Recherche pendant la saisie (pas pour une adresse déjà choisie).
  useEffect(() => {
    if (value && texte === value.label) return setResultats([])
    if (texte.trim().length < 3) return setResultats([])
    const minuteur = setTimeout(() => {
      chercherLieux(texte).then((r) => { setResultats(r); setErreur('') }).catch((e) => setErreur(e.message))
    }, 300)
    return () => clearTimeout(minuteur)
  }, [texte])

  async function localiser() {
    setLocalisation(true)
    setErreur('')
    try {
      const pos = await maPosition()
      const lieu = await adresseDuPoint(pos.lat, pos.lng)
      if (lieu) choisir({ ...lieu, type: lieu.type || 'housenumber' })
      else setErreur('Adresse introuvable ici : tape-la.')
    } catch (e) {
      setErreur(e.message)
    }
    setLocalisation(false)
  }

  const aiguille = texte.trim().toLowerCase()
  const miennes = enregistrees.filter((p) => !aiguille || p.label.toLowerCase().includes(aiguille))
  const miennesVues = toutes ? miennes : miennes.slice(0, 4)
  const connues = new Set(miennes.map((p) => p.label))
  const autres = resultats.filter((r) => !connues.has(r.label))

  return (
    <div className="champ-adresse">
      <span className="champ-adresse-titre">{titre}</span>
      <div className="champ-adresse-ligne">
        <input
          value={texte}
          placeholder={x.placeholder}
          autoComplete="off"
          onFocus={() => setOuvert(true)}
          onBlur={() => window.setTimeout(() => setOuvert(false), 200)}
          onChange={(e) => { setOuvert(true); setTexte(e.target.value); if (value) onChange(null) }}
        />
        <button type="button" className="champ-adresse-cible" aria-label={`${x.localiser} : ${titre}`} onClick={localiser} disabled={localisation}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
          </svg>
        </button>
      </div>
      {!value && ouvert && miennes.length > 0 && (
        <ul className="suggestions enregistrees">
          {miennesVues.map((p) => (
            <li key={p.label}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choisir(p)}>
                <span aria-hidden="true">{p.fav ? '★' : '↺'}</span> {p.label}
              </button>
              <button type="button" className={`favori ${p.fav ? 'on' : ''}`} aria-label={p.fav ? 'Retirer des favoris' : 'Mettre en favori'}
                onMouseDown={(e) => e.preventDefault()} onClick={() => basculerFavori(p.label).then(setEnregistrees)}>{p.fav ? '★' : '☆'}</button>
            </li>
          ))}
          {miennes.length > 4 && (
            <li><button type="button" className="plus" onMouseDown={(e) => e.preventDefault()} onClick={() => setToutes(!toutes)}>{toutes ? x.voirMoins : x.voirAutres(miennes.length - 4)}</button></li>
          )}
        </ul>
      )}
      {!value && autres.length > 0 && (
        <ul className="suggestions">
          {autres.map((r) => (
            <li key={r.label}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choisir(r)}>{r.label}</button></li>
          ))}
        </ul>
      )}
      {value ? <small className="ok">✓ {x.retenue}</small> : !erreur && <small>{localisation ? '…' : x.aide}</small>}
      {erreur && <small className="erreur">{erreur}</small>}
    </div>
  )
}
