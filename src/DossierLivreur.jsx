import { useEffect, useMemo, useState } from 'react'
import { supabase, messageErreur, paiement } from './supabase.js'
import { chercherLieux } from './geo.js'
import { VEHICULES } from './Livrer.jsx'

// Dossier du livreur, en étapes du plus simple au plus long. Chaque étape est enregistrée :
// on peut s'arrêter et reprendre plus tard. Les pièces vont dans un stockage privé (lui + l'équipe BeeCook).
const BUCKET = 'beecook-livreurs'
export const ETAPES = [
  ['identite', 'Profil'],
  ['villes', 'Villes'],
  ['vehicule', 'Véhicule'],
  ['equipement', 'Matériel'],
  ['piece', 'Identité'],
  ['activite', 'Activité'],
  ['paiement', 'Paiement'],
]
export const MANQUE_ETAPE = { identite: 'identite', contact: 'identite', photo: 'identite', villes: 'villes', vehicule: 'vehicule', equipement: 'equipement', piece: 'piece', activite: 'activite' }

// Première étape à compléter (ou l'envoi si tout est là).
export function etapeAReprendre(manques) {
  for (const [cle] of ETAPES) if ((manques || []).some((m) => MANQUE_ETAPE[m] === cle)) return cle
  return 'envoi'
}

// Photo réduite dans le téléphone (1600 px, JPEG) ; un PDF est envoyé tel quel.
async function preparer(fichier) {
  if (fichier.type === 'application/pdf') {
    if (fichier.size > 8 * 1024 * 1024) throw new Error('PDF trop lourd (8 Mo maximum).')
    return { blob: fichier, ext: 'pdf', type: 'application/pdf' }
  }
  const image = await createImageBitmap(fichier, { imageOrientation: 'from-image' }).catch(() => null)
  if (!image) throw new Error('Image illisible : reprends la photo.')
  const ratio = Math.min(1, 1600 / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * ratio)
  canvas.height = Math.round(image.height * ratio)
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
  return { blob, ext: 'jpg', type: 'image/jpeg' }
}

async function envoyerPiece(fichier, userId, nom) {
  const { blob, ext, type } = await preparer(fichier)
  const chemin = `${userId}/${nom}-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(chemin, blob, { contentType: type, upsert: false })
  if (error) throw new Error('Envoi impossible : vérifie ta connexion et réessaie.')
  return chemin
}

export function useLienPrive(chemin) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    setUrl(null)
    if (!chemin) return
    supabase.storage.from(BUCKET).createSignedUrl(chemin, 600).then(({ data }) => setUrl(data?.signedUrl || null))
  }, [chemin])
  return url
}

// Prise de photo (ou choix d'un fichier), avec aperçu.
function ChampPhoto({ titre, aide, chemin, userId, nom, capture = 'environment', pdf = false, onChemin }) {
  const url = useLienPrive(chemin)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  async function choisir(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setOccupe(true)
    setErreur('')
    try { onChemin(await envoyerPiece(f, userId, nom)) } catch (x) { setErreur(x.message) }
    setOccupe(false)
  }
  const estPdf = chemin?.endsWith('.pdf')
  return (
    <div className={`champ-photo ${chemin ? 'rempli' : ''}`}>
      <div className="champ-photo-apercu">
        {chemin ? (estPdf ? <span className="pdf">PDF</span> : url ? <img src={url} alt="" /> : <span className="muted">…</span>) : <IconeAppareil />}
        {chemin && <span className="coche" aria-label="Ajoutée">✓</span>}
      </div>
      <div className="champ-photo-texte">
        <b>{titre}</b>
        {aide && <span className="muted">{aide}</span>}
        {erreur && <span className="muted" style={{ color: 'var(--rouge)' }}>{erreur}</span>}
        <label className={`btn petit ${chemin ? 'clair' : ''}`} style={{ alignSelf: 'flex-start', cursor: 'pointer' }}>
          {occupe ? 'Envoi…' : chemin ? 'Reprendre' : capture === 'user' ? 'Prendre un selfie' : 'Prendre la photo'}
          <input type="file" hidden accept={pdf ? 'image/*,application/pdf' : 'image/*'} capture={pdf ? undefined : capture} onChange={choisir} disabled={occupe} />
        </label>
      </div>
    </div>
  )
}

function IconeAppareil() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
    </svg>
  )
}

// Illustration d'accueil : un trajet qui se dessine, de la cuisinière au client.
function Trajet() {
  return (
    <svg className="trajet-anime" viewBox="0 0 320 120" aria-hidden="true">
      <defs>
        <linearGradient id="tr-miel" x1="0" x2="1"><stop offset="0" stopColor="#FFD84D" /><stop offset="1" stopColor="#FF9F1C" /></linearGradient>
      </defs>
      <path className="trajet-route" d="M40 86 C 100 86, 110 30, 170 40 S 250 92, 284 46" fill="none" stroke="url(#tr-miel)" strokeWidth="5" strokeLinecap="round" />
      <g className="trajet-depart"><circle cx="40" cy="86" r="14" fill="#0A0A0E" /><path d="M33 86h14M36 82h8" stroke="#FFD84D" strokeWidth="2.5" strokeLinecap="round" /></g>
      <g className="trajet-arrivee"><path d="M284 22c-11 0-18 8-18 17 0 13 18 27 18 27s18-14 18-27c0-9-7-17-18-17z" fill="#FF9F1C" /><circle cx="284" cy="39" r="6" fill="#fff" /></g>
      <circle className="trajet-point" r="7" fill="#fff" stroke="#0A0A0E" strokeWidth="3" opacity="0">
        <set attributeName="opacity" to="1" begin="0.9s" fill="freeze" />
        <animateMotion dur="2.4s" begin="0.9s" fill="freeze" path="M40 86 C 100 86, 110 30, 170 40 S 250 92, 284 46" />
      </circle>
    </svg>
  )
}

function Bienvenue({ onCommencer }) {
  return (
    <div className="dossier-etape">
      <Trajet />
      <h1>Bienvenue chez les livreurs BeeCook</h1>
      <p className="muted" style={{ fontSize: 13 }}>Ton dossier se fait en 7 étapes, environ 10 minutes. Tout est enregistré au fur et à mesure : tu peux t’arrêter et reprendre quand tu veux.</p>
      <div className="carte dossier-preparer">
        <b>Prépare :</b>
        <ul>
          <li>ta pièce d’identité ou ton titre de séjour ;</li>
          <li>ton véhicule et sa plaque, ton sac isotherme ;</li>
          <li>ton numéro SIRET et ton Kbis (ou ton avis de situation INSEE) ;</li>
          <li>ton RIB, pour être payé après chaque course.</li>
        </ul>
      </div>
      <button className="btn large" onClick={onCommencer}>Commencer</button>
    </div>
  )
}

// Villes proches (API Géo officielle) : la sienne cochée, les autres à cocher.
function useCommunesProches(codePostal, ville) {
  const [communes, setCommunes] = useState(null)
  useEffect(() => {
    if (!/^\d{5}$/.test(codePostal || '')) return setCommunes([])
    let annule = false
    ;(async () => {
      try {
        const r = await fetch(`https://geo.api.gouv.fr/communes?codePostal=${codePostal}&fields=nom,code,centre,codeRegion&format=json`)
        const liste = await r.json()
        const chez = liste.find((c) => c.nom.toLowerCase() === (ville || '').toLowerCase()) || liste[0]
        if (!chez?.centre) return !annule && setCommunes([])
        const r2 = await fetch(`https://geo.api.gouv.fr/communes?codeRegion=${chez.codeRegion}&fields=nom,code,centre,population&format=json`)
        const toutes = await r2.json()
        const [lng0, lat0] = chez.centre.coordinates
        const km = (c) => {
          const [lng, lat] = c.centre.coordinates
          const x = (lng - lng0) * Math.cos(((lat + lat0) / 2) * Math.PI / 180)
          return Math.sqrt(x * x + (lat - lat0) ** 2) * 111.2
        }
        const proches = toutes.filter((c) => c.centre && c.code !== chez.code)
          .map((c) => ({ code: c.code, nom: c.nom, km: km(c), population: c.population || 0 }))
          .filter((c) => c.km <= 12 || (c.nom === 'Paris' && c.km <= 25))
          .sort((a, b) => a.km - b.km).slice(0, 24)
        if (!annule) setCommunes([{ code: chez.code, nom: chez.nom, km: 0 }, ...proches])
      } catch {
        if (!annule) setCommunes([])
      }
    })()
    return () => { annule = true }
  }, [codePostal, ville])
  return communes
}

function RechercheCommune({ onAjouter }) {
  const [texte, setTexte] = useState('')
  const [resultats, setResultats] = useState([])
  useEffect(() => {
    if (texte.trim().length < 2) return setResultats([])
    const t = setTimeout(() => {
      fetch(`https://geo.api.gouv.fr/communes?nom=${encodeURIComponent(texte)}&fields=nom,code,codesPostaux&boost=population&limit=5`)
        .then((r) => r.json()).then(setResultats).catch(() => setResultats([]))
    }, 250)
    return () => clearTimeout(t)
  }, [texte])
  return (
    <div className="champ">
      <span>Ajouter une autre ville</span>
      <input value={texte} onChange={(e) => setTexte(e.target.value)} placeholder="Nom de la ville" />
      {resultats.length > 0 && (
        <div className="liste">
          {resultats.map((c) => (
            <button key={c.code} className="rang suggestion" onClick={() => { onAjouter({ code: c.code, nom: c.nom }); setTexte('') }}>
              {c.nom} <span className="muted">{c.codesPostaux?.[0]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function DossierLivreur({ livreur, manques, compte, userId, onRecharger, onTermine, depart }) {
  const v = livreur || {}
  const [etape, setEtape] = useState(depart || (livreur ? etapeAReprendre(manques) : 'bienvenue'))
  const [f, setF] = useState(() => ({
    prenom: v.prenom || '', nom_famille: v.nom_famille || '', telephone: v.telephone || '', adresse: v.adresse || '',
    code_postal: v.code_postal || '', ville: v.ville || '', villes: v.villes || [], vehicule: v.vehicule || '',
    immatriculation: v.immatriculation || '', sac_isotherme: !!v.sac_isotherme, equipements: v.equipements || [],
    piece_type: v.piece_type || 'cni', statut_juridique: v.statut_juridique || 'auto_entrepreneur', siret: v.siret || '',
  }))
  const [chemins, setChemins] = useState({
    photo_path: v.photo_path, vehicule_photo_path: v.vehicule_photo_path, sac_photo_path: v.sac_photo_path,
    piece_recto_path: v.piece_recto_path, piece_verso_path: v.piece_verso_path, justificatif_path: v.justificatif_path,
  })
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [stripe, setStripe] = useState(null)
  const communes = useCommunesProches(etape === 'villes' ? f.code_postal : null, f.ville)

  const champ = (cle) => (e) => setF({ ...f, [cle]: e.target.value })
  const indice = ETAPES.findIndex(([k]) => k === etape)
  const deuxRoues = f.vehicule === 'scooter' || f.vehicule === 'velo'

  // Adresse : suggestions du service public de l'IGN.
  useEffect(() => {
    if (etape !== 'identite' || f.adresse.trim().length < 5) return setSuggestions([])
    const t = setTimeout(() => chercherLieux(`${f.adresse} ${f.code_postal}`).then(setSuggestions).catch(() => setSuggestions([])), 350)
    return () => clearTimeout(t)
  }, [f.adresse, etape])

  // La ville de résidence est cochée d'office.
  useEffect(() => {
    if (etape === 'villes' && communes?.length && f.villes.length === 0) setF((x) => ({ ...x, villes: [{ code: communes[0].code, nom: communes[0].nom }] }))
  }, [communes, etape])

  useEffect(() => {
    if (etape === 'paiement') paiement('livreur_compte_etat').then(setStripe)
  }, [etape])

  async function enregistrer(patch, ensuite) {
    setOccupe(true)
    setErreur('')
    const { error } = await supabase.rpc('livreur_dossier', { p: patch })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    await onRecharger()
    if (ensuite) aller(ensuite)
  }
  function aller(e) {
    setErreur('')
    setEtape(e)
    window.scrollTo(0, 0)
  }
  const suivante = ETAPES[indice + 1]?.[0] || 'envoi'
  const photo = (cle) => async (chemin) => {
    setChemins((c) => ({ ...c, [cle]: chemin }))
    await supabase.rpc('livreur_dossier', { p: { [cle]: chemin } })
    onRecharger()
  }

  const valide = {
    identite: f.prenom.trim() && f.nom_famille.trim() && f.telephone.trim().length >= 10 && f.adresse.trim().length >= 3 && /^\d{5}$/.test(f.code_postal.trim()) && f.ville.trim() && chemins.photo_path,
    villes: f.villes.length > 0,
    vehicule: !!f.vehicule && (!(f.vehicule === 'scooter' || f.vehicule === 'voiture') || (f.immatriculation.trim().length >= 5 && chemins.vehicule_photo_path)),
    equipement: f.sac_isotherme && chemins.sac_photo_path,
    piece: chemins.piece_recto_path && (f.piece_type === 'passeport' || chemins.piece_verso_path),
    activite: /^\d{14}$/.test(f.siret.replace(/\s/g, '')) && chemins.justificatif_path,
  }

  if (etape === 'bienvenue') return <Bienvenue onCommencer={() => aller('identite')} />

  return (
    <div className="dossier">
      {etape !== 'envoi' && etape !== 'fini' && (
        <div className="dossier-progression" aria-label={`Étape ${indice + 1} sur ${ETAPES.length}`}>
          <div className="barre"><div style={{ width: `${((indice + 1) / ETAPES.length) * 100}%` }} /></div>
          <div className="pastilles">
            {ETAPES.map(([k, t], i) => (
              <button key={k} className={`${i === indice ? 'actuelle' : ''} ${i < indice ? 'faite' : ''}`} onClick={() => aller(k)}>
                <span>{i + 1}</span><em>{t}</em>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="dossier-etape" key={etape}>
        {etape === 'identite' && (
          <>
            <h1>Faisons connaissance</h1>
            <p className="muted">Ton nom et ta photo permettent à la cuisinière et au client de te reconnaître.</p>
            <ChampPhoto titre="Ta photo" aide="Un selfie de face, bien éclairé, sans lunettes de soleil." capture="user"
              chemin={chemins.photo_path} userId={userId} nom="photo" onChemin={photo('photo_path')} />
            <div className="ligne">
              <label className="champ"><span>Prénom</span><input value={f.prenom} onChange={champ('prenom')} autoComplete="given-name" /></label>
              <label className="champ"><span>Nom</span><input value={f.nom_famille} onChange={champ('nom_famille')} autoComplete="family-name" /></label>
            </div>
            <label className="champ"><span>Téléphone</span><input value={f.telephone} onChange={champ('telephone')} inputMode="tel" autoComplete="tel" placeholder="06…" /></label>
            <label className="champ"><span>Adresse</span><input value={f.adresse} onChange={champ('adresse')} autoComplete="street-address" placeholder="12 rue des Lilas" /></label>
            {suggestions.length > 0 && !suggestions.some((s) => s.label.startsWith(f.adresse)) && (
              <div className="liste carte" style={{ padding: '2px 10px' }}>
                {suggestions.slice(0, 3).map((s) => (
                  <button key={s.label} className="rang suggestion" onClick={() => { setF({ ...f, adresse: s.label.split(/ \d{5} /)[0], code_postal: s.codePostal || f.code_postal, ville: s.ville || f.ville }); setSuggestions([]) }}>{s.label}</button>
                ))}
              </div>
            )}
            <div className="ligne">
              <label className="champ" style={{ flex: '0 0 34%' }}><span>Code postal</span><input value={f.code_postal} onChange={champ('code_postal')} inputMode="numeric" maxLength={5} /></label>
              <label className="champ"><span>Ville</span><input value={f.ville} onChange={champ('ville')} /></label>
            </div>
          </>
        )}

        {etape === 'villes' && (
          <>
            <h1>Où veux-tu livrer ?</h1>
            <p className="muted">Coche les villes où tu acceptes de travailler. Tu recevras seulement les courses de ces villes.</p>
            {communes === null && <p className="muted">Recherche des villes autour de {f.ville}…</p>}
            {communes && communes.length === 0 && <p className="muted">Ajoute tes villes avec la recherche ci-dessous.</p>}
            <div className="villes-grille">
              {[...(communes || []), ...f.villes.filter((x) => !(communes || []).some((c) => c.code === x.code || c.nom === x.nom))].map((c) => {
                const coche = f.villes.some((x) => x.code === c.code || x.nom === c.nom)
                return (
                  <label key={c.code} className={`ville ${coche ? 'cochee' : ''}`}>
                    <input type="checkbox" checked={coche}
                      onChange={() => setF({ ...f, villes: coche ? f.villes.filter((x) => x.code !== c.code && x.nom !== c.nom) : [...f.villes, { code: c.code, nom: c.nom }] })} />
                    <span>{c.nom}</span>
                    {c.km !== undefined && <em>{c.km === 0 ? 'chez toi' : `${Math.round(c.km)} km`}</em>}
                  </label>
                )
              })}
            </div>
            <RechercheCommune onAjouter={(c) => !f.villes.some((x) => x.code === c.code) && setF({ ...f, villes: [...f.villes, c] })} />
            <p className="muted">{f.villes.length} ville{f.villes.length > 1 ? 's' : ''} choisie{f.villes.length > 1 ? 's' : ''}.</p>
          </>
        )}

        {etape === 'vehicule' && (
          <>
            <h1>Ton moyen de transport</h1>
            <div className="segments" style={{ boxShadow: 'none' }}>
              {VEHICULES.map(([k, t]) => <button key={k} className={f.vehicule === k ? 'actif' : ''} onClick={() => setF({ ...f, vehicule: k })}>{t}</button>)}
            </div>
            {(f.vehicule === 'scooter' || f.vehicule === 'voiture') ? (
              <>
                <label className="champ"><span>Immatriculation</span><input value={f.immatriculation} onChange={(e) => setF({ ...f, immatriculation: e.target.value.toUpperCase() })} placeholder="AB-123-CD" maxLength={12} style={{ letterSpacing: 1.5, fontWeight: 700 }} /></label>
                <ChampPhoto titre={f.vehicule === 'scooter' ? 'Photo de ton scooter' : 'Photo de ta voiture'} aide="Prends-le de trois quarts arrière : la plaque doit être lisible."
                  chemin={chemins.vehicule_photo_path} userId={userId} nom="vehicule" onChemin={photo('vehicule_photo_path')} />
              </>
            ) : f.vehicule ? <p className="muted">Pas de plaque à renseigner.{f.vehicule === 'velo' ? ' Pense à un antivol solide.' : ''}</p>
              : <p className="muted">Choisis comment tu te déplaces pour livrer.</p>}
          </>
        )}

        {etape === 'equipement' && (
          <>
            <h1>Ton équipement</h1>
            <p className="muted">Les plats voyagent au chaud et au propre : le sac isotherme est obligatoire.</p>
            <label className={`choix ${f.sac_isotherme ? 'actif' : ''}`}>
              <input type="checkbox" checked={f.sac_isotherme} onChange={(e) => setF({ ...f, sac_isotherme: e.target.checked })} />
              <div><b>J’ai un sac isotherme</b><div className="muted" style={{ color: 'inherit' }}>Propre, fermé, assez grand pour 2 ou 3 barquettes.</div></div>
            </label>
            {f.sac_isotherme && (
              <ChampPhoto titre="Photo de ton sac isotherme" aide="Ouvert, pour qu’on voie l’intérieur." chemin={chemins.sac_photo_path} userId={userId} nom="sac" onChemin={photo('sac_photo_path')} />
            )}
            <div className="champ">
              <span>J’ai aussi</span>
              <div className="puces">
                {[...(deuxRoues ? [['casque', 'Casque']] : []), ['support_telephone', 'Support téléphone'], ['batterie', 'Batterie externe'], ['gilet', 'Vêtement visible la nuit']].map(([k, t]) => (
                  <button key={k} className={`puce ${f.equipements.includes(k) ? 'active' : ''}`} aria-pressed={f.equipements.includes(k)}
                    onClick={() => setF({ ...f, equipements: f.equipements.includes(k) ? f.equipements.filter((x) => x !== k) : [...f.equipements, k] })}>{t}</button>
                ))}
              </div>
            </div>
          </>
        )}

        {etape === 'piece' && (
          <>
            <h1>Ta pièce d’identité</h1>
            <p className="muted">Pour vérifier ton identité. Elle reste privée : seule l’équipe BeeCook peut la voir.</p>
            <div className="segments" style={{ boxShadow: 'none' }}>
              {[['cni', 'Carte d’identité'], ['passeport', 'Passeport'], ['titre_sejour', 'Titre de séjour']].map(([k, t]) => (
                <button key={k} className={f.piece_type === k ? 'actif' : ''} onClick={() => { setF({ ...f, piece_type: k }); supabase.rpc('livreur_dossier', { p: { piece_type: k } }) }}>{t}</button>
              ))}
            </div>
            <ChampPhoto titre={f.piece_type === 'passeport' ? 'Page avec ta photo' : 'Recto'} aide="Posée à plat, sans reflet, les 4 coins visibles."
              chemin={chemins.piece_recto_path} userId={userId} nom="piece-recto" onChemin={photo('piece_recto_path')} />
            {f.piece_type !== 'passeport' && (
              <ChampPhoto titre="Verso" aide="Même chose, de l’autre côté." chemin={chemins.piece_verso_path} userId={userId} nom="piece-verso" onChemin={photo('piece_verso_path')} />
            )}
          </>
        )}

        {etape === 'activite' && (
          <>
            <h1>Ton activité</h1>
            <p className="muted">Les livreurs BeeCook sont indépendants : chaque course est payée à ton entreprise.</p>
            <div className="segments" style={{ boxShadow: 'none' }}>
              {[['auto_entrepreneur', 'Auto-entrepreneur'], ['societe', 'Société']].map(([k, t]) => (
                <button key={k} className={f.statut_juridique === k ? 'actif' : ''} onClick={() => setF({ ...f, statut_juridique: k })}>{t}</button>
              ))}
            </div>
            <label className="champ">
              <span>Numéro SIRET (14 chiffres)</span>
              <input value={f.siret} onChange={(e) => setF({ ...f, siret: e.target.value.replace(/[^\d ]/g, '') })} inputMode="numeric" maxLength={17} placeholder="123 456 789 00012" />
            </label>
            <ChampPhoto titre={f.statut_juridique === 'societe' ? 'Extrait Kbis de moins de 3 mois' : 'Avis de situation INSEE ou Kbis'} aide="Photo ou PDF." pdf
              chemin={chemins.justificatif_path} userId={userId} nom="justificatif" onChemin={photo('justificatif_path')} />
            {f.statut_juridique === 'auto_entrepreneur' && (
              <p className="muted">Pas encore de SIRET ? La création d’une micro-entreprise est gratuite sur <a href="https://autoentrepreneur.urssaf.fr" target="_blank" rel="noreferrer">autoentrepreneur.urssaf.fr</a>. Tu pourras finir ton dossier ensuite.</p>
            )}
          </>
        )}

        {etape === 'paiement' && (
          <>
            <h1>Ton compte de paiement</h1>
            <p className="muted">Chaque course livrée est versée sur ton compte bancaire. Stripe, le partenaire de paiement de BeeCook, te demande ton RIB et vérifie ton identité sur sa page sécurisée.</p>
            <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {stripe === null && <span className="muted">Vérification…</span>}
              {stripe?.actif && <div className="bandeau info"><b>Compte actif ✓</b> Tes courses seront versées automatiquement.</div>}
              {stripe && !stripe.actif && (
                <>
                  <span className="muted">{stripe.compte && stripe.infos_envoyees ? 'Stripe vérifie tes informations, en général en quelques minutes.' : 'Ça prend 3 minutes : identité, adresse, RIB.'}</span>
                  <button className="btn" disabled={occupe} onClick={async () => {
                    setOccupe(true)
                    const r = await paiement('livreur_compte_ouvrir')
                    if (r?.url) return window.location.assign(r.url)
                    setOccupe(false)
                    setErreur(r?.message || 'Ouverture impossible pour le moment.')
                  }}>{occupe ? 'Ouverture…' : stripe.compte ? 'Continuer sur Stripe' : 'Ouvrir mon compte de paiement'}</button>
                </>
              )}
            </div>
            <p className="muted">Tu peux le faire plus tard : il te faudra ce compte pour recevoir l’argent de tes courses.</p>
          </>
        )}

        {etape === 'envoi' && v.statut && v.statut !== 'incomplet' && (
          <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={() => onTermine()}>← Retour</button>
        )}
        {etape === 'envoi' && (
          <Recapitulatif manques={manques} compte={compte} statut={v.statut} occupe={occupe}
            onAller={aller}
            onEnvoyer={async () => {
              setOccupe(true)
              setErreur('')
              const { error } = await supabase.rpc('livreur_soumettre')
              setOccupe(false)
              if (error) return setErreur(messageErreur(error))
              aller('fini')
            }} />
        )}

        {etape === 'fini' && (
          <div className="dossier-fini">
            <svg className="coche-animee" viewBox="0 0 80 80" aria-hidden="true">
              <circle cx="40" cy="40" r="34" fill="none" stroke="#FFD84D" strokeWidth="6" />
              <path d="M25 41 l10 10 l20 -22" fill="none" stroke="#0A0A0E" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h1>Dossier envoyé !</h1>
            <p className="muted" style={{ fontSize: 13 }}>Ton profil est en vérification. L’équipe BeeCook revient vers toi au plus vite, en général sous 48 h.</p>
            <button className="btn large" onClick={() => onTermine('envoye')}>Continuer</button>
          </div>
        )}

        {erreur && <div className="bandeau alerte">{erreur}</div>}

        {ETAPES.some(([k]) => k === etape) && (
          <div className="dossier-actions">
            {indice > 0 && <button className="btn clair" onClick={() => aller(ETAPES[indice - 1][0])}>Retour</button>}
            {etape === 'paiement' ? (
              <button className="btn" style={{ flex: 1 }} onClick={() => aller('envoi')}>Continuer</button>
            ) : (
              <button className="btn" style={{ flex: 1 }} disabled={occupe || !valide[etape]} onClick={() => {
                const patch = {
                  identite: { prenom: f.prenom, nom_famille: f.nom_famille, telephone: f.telephone, adresse: f.adresse, code_postal: f.code_postal, ville: f.ville },
                  villes: { villes: f.villes },
                  vehicule: { vehicule: f.vehicule, immatriculation: f.vehicule === 'scooter' || f.vehicule === 'voiture' ? f.immatriculation : '' },
                  equipement: { sac_isotherme: f.sac_isotherme, equipements: f.equipements },
                  piece: { piece_type: f.piece_type },
                  activite: { statut_juridique: f.statut_juridique, siret: f.siret },
                }[etape]
                enregistrer(patch, suivante)
              }}>{occupe ? 'Enregistrement…' : 'Enregistrer et continuer'}</button>
            )}
          </div>
        )}
        {ETAPES.some(([k]) => k === etape) && (
          <button className="lien" style={{ alignSelf: 'center' }} onClick={() => onTermine()}>{v.statut && v.statut !== 'incomplet' ? 'Fermer' : 'Finir plus tard'}</button>
        )}
      </div>
    </div>
  )
}

function Recapitulatif({ manques, compte, statut, occupe, onAller, onEnvoyer }) {
  const lignes = useMemo(() => ETAPES.filter(([k]) => k !== 'paiement').map(([k, t]) => [k, t, !(manques || []).some((m) => MANQUE_ETAPE[m] === k)]), [manques])
  const complet = lignes.every(([, , ok]) => ok)
  return (
    <>
      <h1>{statut === 'incomplet' ? 'Dernière vérification' : 'Ton dossier'}</h1>
      <div className="carte">
        <div className="liste">
          {lignes.map(([k, t, ok]) => (
            <button key={k} className="rang suggestion" onClick={() => onAller(k)}>
              <span>{t}</span>
              {ok ? <span className="badge vert">Complet</span> : <span className="badge rouge">À compléter</span>}
            </button>
          ))}
          <button className="rang suggestion" onClick={() => onAller('paiement')}>
            <span>Compte de paiement</span>
            {compte ? <span className="badge vert">Ouvert</span> : <span className="badge gris">Plus tard</span>}
          </button>
        </div>
      </div>
      {statut === 'incomplet'
        ? <button className="btn large" disabled={!complet || occupe} onClick={onEnvoyer}>{occupe ? 'Envoi…' : 'Envoyer mon dossier'}</button>
        : <div className="bandeau info">{statut === 'valide' ? 'Profil validé ✓ Tu peux mettre à jour une étape à tout moment.' : 'Dossier envoyé : l’équipe BeeCook le vérifie. Tu peux encore modifier une étape.'}</div>}
      {!complet && <p className="muted">Touche une étape « À compléter » pour la terminer.</p>}
    </>
  )
}
