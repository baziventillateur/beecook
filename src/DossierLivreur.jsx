import { useEffect, useRef, useState } from 'react'
import { supabase, messageErreur, paiement } from './supabase.js'
import { chercherLieux } from './geo.js'
import { useLangue } from './langue.jsx'
import { useLienPrive, BUCKET_LIVREURS } from './lienPrive.js'
import Icone, { Pictogramme } from './IconesLivreur.jsx'
import SelfieDirect, { visageDansImage } from './SelfieDirect.jsx'

// Dossier du livreur : un écran = une seule chose à faire, du plus simple au plus long.
// Chaque écran est enregistré : le livreur peut s'arrêter et reprendre où il en était.
// Les pièces vont dans un stockage privé (lui + l'équipe BeeCook).
export const ETAPES = [
  { cle: 'toi', icone: 'personne', ecrans: ['nom', 'telephone', 'adresse', 'selfie'] },
  { cle: 'villes', icone: 'carte', ecrans: ['villes'] },
  { cle: 'vehicule', icone: 'scooter', ecrans: ['vehicule', 'plaque', 'photo_vehicule'] },
  { cle: 'sac', icone: 'sac', ecrans: ['sac', 'photo_sac', 'equipements'] },
  { cle: 'papiers', icone: 'piece', ecrans: ['piece_type', 'recto', 'verso'] },
  { cle: 'entreprise', icone: 'mallette', ecrans: ['statut', 'siret', 'kbis'] },
  { cle: 'paiement', icone: 'banque', ecrans: ['paiement'] },
]
const ETAPE_DE = Object.fromEntries(ETAPES.flatMap((e, i) => e.ecrans.map((x) => [x, i])))
const motorise = (v) => v.vehicule === 'scooter' || v.vehicule === 'voiture'
const UTILE = { plaque: motorise, photo_vehicule: motorise, verso: (v) => v.piece_type !== 'passeport' }
const FAIT = {
  nom: (v) => v.prenom && v.nom_famille,
  telephone: (v) => v.telephone,
  adresse: (v) => v.adresse && v.code_postal && v.ville,
  selfie: (v) => v.photo_path,
  villes: (v) => v.villes?.length > 0,
  vehicule: (v) => v.vehicule,
  plaque: (v) => v.immatriculation,
  photo_vehicule: (v) => v.vehicule_photo_path,
  sac: (v) => v.sac_isotherme,
  photo_sac: (v) => v.sac_photo_path,
  equipements: () => true,
  piece_type: (v) => v.piece_type,
  recto: (v) => v.piece_recto_path,
  verso: (v) => v.piece_verso_path,
  statut: (v) => v.statut_juridique,
  siret: (v) => v.siret,
  kbis: (v) => v.justificatif_path,
  paiement: () => true,
}
const utiles = (v, ecrans) => ecrans.filter((x) => !UTILE[x] || UTILE[x](v))
const tousLesEcrans = (v) => utiles(v, ETAPES.flatMap((e) => e.ecrans))

// Écran où reprendre le dossier (le premier pas encore fait).
export function ecranAReprendre(v) {
  if (!v) return 'bienvenue'
  return tousLesEcrans(v).find((x) => !FAIT[x](v)) || 'envoi'
}
export const etapeFaite = (v, i) => !!v && utiles(v, ETAPES[i].ecrans).every((x) => FAIT[x](v))
export function avancement(v) {
  if (!v) return 0
  const liste = tousLesEcrans(v)
  return liste.filter((x) => FAIT[x](v)).length / liste.length
}

const telephoneValide = (s) => {
  const x = String(s || '').replace(/[\s.()-]/g, '')
  return /^0[1-9]\d{8}$/.test(x) || /^00[1-9]\d{7,14}$/.test(x) || /^\+[1-9]\d{7,14}$/.test(x)
}
const formatSiret = (s) => s.replace(/\D/g, '').slice(0, 14).replace(/^(\d{3})(\d{0,3})(\d{0,3})(\d{0,5}).*/, (m, a, b, c, d) => [a, b, c, d].filter(Boolean).join(' '))
const formatPlaque = (s) => {
  const x = s.toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 12)
  const brut = x.replace(/[^A-Z0-9]/g, '')
  return /^[A-Z]{2}\d{3}[A-Z]{2}$/.test(brut) ? `${brut.slice(0, 2)}-${brut.slice(2, 5)}-${brut.slice(5)}` : x
}

// Photo réduite dans le téléphone (JPEG) ; un PDF est envoyé tel quel.
async function preparer(fichier, cote = 2000) {
  if (fichier.type === 'application/pdf') {
    if (fichier.size > 8 * 1024 * 1024) throw new Error('pdf_lourd')
    return { blob: fichier, ext: 'pdf', type: 'application/pdf' }
  }
  const image = await createImageBitmap(fichier, { imageOrientation: 'from-image' }).catch(() => null)
  if (!image) throw new Error('image_illisible')
  const ratio = Math.min(1, cote / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.width * ratio)
  canvas.height = Math.round(image.height * ratio)
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.86))
  return { blob, ext: 'jpg', type: 'image/jpeg' }
}

async function envoyerPiece(fichier, userId, nom, cote) {
  const { blob, ext, type } = await preparer(fichier, cote)
  const chemin = `${userId}/${nom}-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET_LIVREURS).upload(chemin, blob, { contentType: type, upsert: false })
  if (error) throw new Error('envoi_impossible')
  return chemin
}

// Un document à donner : prendre en photo (conseillé) ou importer un fichier.
function ChampDocument({ chemin, userId, nom, pdf = false, illustration, conseils = [], onChemin }) {
  const { t } = useLangue()
  const url = useLienPrive(chemin)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const photo = useRef(null)
  const fichier = useRef(null)
  async function choisir(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setOccupe(true)
    setErreur('')
    try { await onChemin(await envoyerPiece(f, userId, nom)) } catch (x) { setErreur(t(`erreur_${x.message}`)) }
    setOccupe(false)
  }
  const estPdf = chemin?.endsWith('.pdf')
  return (
    <div className="document">
      {chemin ? (
        <div className="document-apercu">
          {estPdf ? <div className="document-pdf"><Icone nom="document" taille={40} /><b>PDF</b></div> : url ? <img src={url} alt={nom || t('document_recu')} /> : <div className="document-pdf" />}
          <span className="document-ok"><Icone nom="check" taille={18} epaisseur={3} /></span>
        </div>
      ) : (
        <div className="cadre-doc">
          <span className="coin c1" /><span className="coin c2" /><span className="coin c3" /><span className="coin c4" />
          <Icone nom={illustration} taille={64} epaisseur={1.4} />
        </div>
      )}
      {chemin && <p className="document-bravo"><Icone nom="check" taille={16} epaisseur={2.6} /> {t('document_recu')}</p>}
      {!chemin && conseils.length > 0 && (
        <ul className="conseils">
          {conseils.map(([icone, texte]) => <li key={texte}><Icone nom={icone} taille={18} /> {texte}</li>)}
        </ul>
      )}
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <div className="document-boutons">
        <button className={`btn ${chemin ? 'clair' : 'large'}`} disabled={occupe} onClick={() => photo.current.click()}>
          <Icone nom="appareil" taille={20} /> {occupe ? t('envoi_en_cours') : chemin ? t('reprendre_photo') : t('prendre_photo')}
        </button>
        <button className="btn clair" disabled={occupe} onClick={() => fichier.current.click()}>
          <Icone nom="dossier" taille={20} /> {t('importer_fichier')}
        </button>
      </div>
      <input ref={photo} type="file" hidden accept="image/*" capture="environment" onChange={choisir} />
      <input ref={fichier} type="file" hidden accept={pdf ? 'image/*,application/pdf' : 'image/*'} onChange={choisir} />
    </div>
  )
}

// Suivi : 7 étapes sur une piste, un scooter avance au fil des écrans.
function Parcours({ ecran, v, onPlusTard }) {
  const { t } = useLangue()
  const i = ETAPE_DE[ecran]
  const dansEtape = utiles(v, ETAPES[i].ecrans)
  const k = Math.max(0, dansEtape.indexOf(ecran))
  const position = Math.min(1, (i + k / dansEtape.length) / (ETAPES.length - 1))
  return (
    <div className="parcours">
      <div className="parcours-haut">
        <div>
          <span className="parcours-numero">{t('etape_sur', { n: i + 1, total: ETAPES.length })}</span>
          <b>{t(`etape_${ETAPES[i].cle}`)}</b>
        </div>
        <button className="lien" onClick={onPlusTard}>{t('finir_plus_tard')}</button>
      </div>
      <div className="parcours-piste" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(position * 100)}>
        <div className="parcours-rail"><div className="parcours-rempli" style={{ width: `${position * 100}%` }} /></div>
        {ETAPES.map((e, j) => (
          <span key={e.cle} className={`parcours-point ${j < i ? 'fait' : ''} ${j === i ? 'actuel' : ''}`} style={{ insetInlineStart: `${(j / (ETAPES.length - 1)) * 100}%` }}>
            <Icone nom={j < i ? 'check' : e.icone} taille={j === i ? 16 : 13} epaisseur={j < i ? 3 : 2} />
          </span>
        ))}
        <span className="parcours-curseur" style={{ insetInlineStart: `${position * 100}%` }}><Icone nom="scooter" taille={20} epaisseur={2} /></span>
      </div>
    </div>
  )
}

// Illustration d'accueil : un trajet qui se dessine, de la cuisinière au client.
export function Trajet() {
  return (
    <svg className="trajet-anime" viewBox="0 0 320 120" aria-hidden="true">
      <defs>
        <linearGradient id="tr-miel" x1="0" x2="1"><stop offset="0" stopColor="#FFD84D" /><stop offset="1" stopColor="#FF9F1C" /></linearGradient>
      </defs>
      <path className="trajet-route" d="M40 86 C 100 86, 110 30, 170 40 S 250 92, 284 46" fill="none" stroke="url(#tr-miel)" strokeWidth="5" strokeLinecap="round" />
      <g className="trajet-depart"><circle cx="40" cy="86" r="16" fill="#0A0A0E" /><path d="M32 86l8-7 8 7M34.5 84v8h11v-8" stroke="#FFD84D" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" /></g>
      <g className="trajet-arrivee"><path d="M284 22c-11 0-18 8-18 17 0 13 18 27 18 27s18-14 18-27c0-9-7-17-18-17z" fill="#FF9F1C" /><circle cx="284" cy="39" r="6" fill="#fff" /></g>
      <circle className="trajet-point" r="7" fill="#fff" stroke="#0A0A0E" strokeWidth="3" opacity="0">
        <set attributeName="opacity" to="1" begin="0.9s" fill="freeze" />
        <animateMotion dur="2.4s" begin="0.9s" fill="freeze" path="M40 86 C 100 86, 110 30, 170 40 S 250 92, 284 46" />
      </circle>
    </svg>
  )
}

function Bienvenue({ onCommencer }) {
  const { t } = useLangue()
  return (
    <div className="dossier-ecran bienvenue">
      <Trajet />
      <span className="places"><span className="places-point" />{t('places_limitees')}</span>
      <h1>{t('bienvenue_titre')}</h1>
      <p className="dossier-aide">{t('bienvenue_texte')}</p>
      <div className="a-preparer">
        <b>{t('a_preparer')}</b>
        <div className="a-preparer-grille">
          {[['piece', 'preparer_piece'], ['scooter', 'preparer_vehicule'], ['mallette', 'preparer_siret'], ['sac', 'preparer_sac']].map(([i, c]) => (
            <div key={c}><Icone nom={i} taille={26} /><span>{t(c)}</span></div>
          ))}
        </div>
      </div>
      <button className="btn large bouton-geant" onClick={onCommencer}>{t('commencer_maintenant')}</button>
      <p className="dossier-note"><Icone nom="horloge" taille={15} /> {t('bienvenue_duree')}</p>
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
          .map((c) => ({ code: c.code, nom: c.nom, km: km(c) }))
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
  const { t } = useLangue()
  const [texte, setTexte] = useState('')
  const [resultats, setResultats] = useState([])
  useEffect(() => {
    if (texte.trim().length < 2) return setResultats([])
    const minuteur = setTimeout(() => {
      fetch(`https://geo.api.gouv.fr/communes?nom=${encodeURIComponent(texte)}&fields=nom,code,codesPostaux&boost=population&limit=5`)
        .then((r) => r.json()).then(setResultats).catch(() => setResultats([]))
    }, 250)
    return () => clearTimeout(minuteur)
  }, [texte])
  return (
    <div className="champ">
      <span>{t('villes_ajouter')}</span>
      <input value={texte} onChange={(e) => setTexte(e.target.value)} placeholder={t('villes_ajouter_exemple')} />
      {resultats.length > 0 && (
        <div className="liste carte" style={{ padding: '2px 10px' }}>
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

// Choix en grosses cartes (véhicule, pièce, statut…).
function Choix({ options, valeur, onChoisir, colonnes = 2 }) {
  return (
    <div className={`choix-cartes c${colonnes}`} role="radiogroup">
      {options.map(([k, icone, titre, detail]) => (
        <button key={k} role="radio" aria-checked={valeur === k} className={`choix-carte ${valeur === k ? 'actif' : ''}`} onClick={() => onChoisir(k)}>
          <span className="choix-icone"><Icone nom={icone} taille={30} epaisseur={1.6} /></span>
          <span className="choix-texte"><b>{titre}</b>{detail && <small>{detail}</small>}</span>
          {valeur === k && <span className="choix-coche"><Icone nom="check" taille={14} epaisseur={3} /></span>}
        </button>
      ))}
    </div>
  )
}

export default function DossierLivreur({ livreur, compte, userId, onRecharger, onTermine, depart }) {
  const { t } = useLangue()
  const v = livreur || {}
  const [ecran, setEcran] = useState(depart || ecranAReprendre(livreur))
  const [sens, setSens] = useState('avant')
  const [f, setF] = useState(() => ({
    prenom: v.prenom || '', nom_famille: v.nom_famille || '', telephone: v.telephone || '', adresse: v.adresse || '',
    code_postal: v.code_postal || '', ville: v.ville || '', villes: v.villes || [], vehicule: v.vehicule || '',
    immatriculation: v.immatriculation || '', sac_isotherme: v.sac_isotherme ? true : null, equipements: v.equipements || [],
    piece_type: v.piece_type || '', statut_juridique: v.statut_juridique || '', siret: v.siret ? formatSiret(v.siret) : '',
  }))
  const [chemins, setChemins] = useState({
    photo_path: v.photo_path, vehicule_photo_path: v.vehicule_photo_path, sac_photo_path: v.sac_photo_path,
    piece_recto_path: v.piece_recto_path, piece_verso_path: v.piece_verso_path, justificatif_path: v.justificatif_path,
  })
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [stripe, setStripe] = useState(null)
  const [camera, setCamera] = useState(false)
  const [envoiSelfie, setEnvoiSelfie] = useState(false)
  const selfieAppareil = useRef(null)
  const selfieFichier = useRef(null)
  const selfieUrl = useLienPrive(chemins.photo_path)
  const communes = useCommunesProches(ecran === 'villes' ? f.code_postal : null, f.ville)
  const courant = { ...v, ...f, ...chemins }
  const liste = tousLesEcrans(courant)
  const champ = (cle) => (e) => setF({ ...f, [cle]: e.target.value })

  // Adresse : suggestions du service public de l'IGN.
  useEffect(() => {
    if (ecran !== 'adresse' || f.adresse.trim().length < 5) return setSuggestions([])
    const minuteur = setTimeout(() => chercherLieux(`${f.adresse} ${f.code_postal}`).then(setSuggestions).catch(() => setSuggestions([])), 350)
    return () => clearTimeout(minuteur)
  }, [f.adresse, ecran])

  // La ville où il habite est cochée d'office.
  useEffect(() => {
    if (ecran === 'villes' && communes?.length && f.villes.length === 0) setF((x) => ({ ...x, villes: [{ code: communes[0].code, nom: communes[0].nom }] }))
  }, [communes, ecran])

  useEffect(() => {
    if (ecran === 'paiement') paiement('livreur_compte_etat').then(setStripe)
  }, [ecran])

  function aller(e, s = 'avant') {
    setErreur('')
    setSens(s)
    setEcran(e)
    window.scrollTo(0, 0)
  }
  const indice = liste.indexOf(ecran)
  const suivant = liste[indice + 1] || 'envoi'
  const precedent = indice > 0 ? liste[indice - 1] : livreur ? null : 'bienvenue'

  // Une pièce vient d'être envoyée : on l'enregistre tout de suite dans le dossier.
  const enregistrerChemin = (cle) => async (chemin) => {
    const { error } = await supabase.rpc('livreur_dossier', { p: { [cle]: chemin } })
    if (error) throw new Error('envoi_impossible')
    setChemins((c) => ({ ...c, [cle]: chemin }))
    onRecharger()
  }

  async function selfieRecu(blob, verifier) {
    setCamera(false)
    setEnvoiSelfie(true)
    setErreur('')
    try {
      if (verifier && !(await visageDansImage(blob))) throw new Error('visage')
      await enregistrerChemin('photo_path')(await envoyerPiece(blob, userId, 'photo', 1280))
    } catch (x) {
      setErreur(t(`erreur_${x.message}`))
    }
    setEnvoiSelfie(false)
  }
  const choisirSelfie = (e) => {
    const fichier = e.target.files?.[0]
    e.target.value = ''
    if (fichier) selfieRecu(fichier, true)
  }

  const pret = {
    nom: f.prenom.trim() && f.nom_famille.trim(),
    telephone: telephoneValide(f.telephone),
    adresse: f.adresse.trim().length >= 3 && /^\d{5}$/.test(f.code_postal.trim()) && f.ville.trim(),
    selfie: chemins.photo_path,
    villes: f.villes.length > 0,
    vehicule: !!f.vehicule,
    plaque: f.immatriculation.replace(/[^A-Z0-9]/gi, '').length >= 5,
    photo_vehicule: chemins.vehicule_photo_path,
    sac: f.sac_isotherme === true,
    photo_sac: chemins.sac_photo_path,
    equipements: true,
    piece_type: !!f.piece_type,
    recto: chemins.piece_recto_path,
    verso: chemins.piece_verso_path,
    statut: !!f.statut_juridique,
    siret: /^\d{14}$/.test(f.siret.replace(/\s/g, '')),
    kbis: chemins.justificatif_path,
    paiement: true,
  }
  const patch = {
    nom: { prenom: f.prenom, nom_famille: f.nom_famille },
    telephone: { telephone: f.telephone },
    adresse: { adresse: f.adresse, code_postal: f.code_postal.trim(), ville: f.ville },
    villes: { villes: f.villes },
    vehicule: { vehicule: f.vehicule },
    plaque: { immatriculation: f.immatriculation },
    sac: { sac_isotherme: true },
    equipements: { equipements: f.equipements },
    piece_type: { piece_type: f.piece_type },
    statut: { statut_juridique: f.statut_juridique },
    siret: { siret: f.siret },
  }[ecran]

  async function continuer() {
    if (patch) {
      setOccupe(true)
      setErreur('')
      const { error } = await supabase.rpc('livreur_dossier', { p: patch })
      setOccupe(false)
      if (error) return setErreur(messageErreur(error))
      onRecharger()
    }
    aller(suivant)
  }

  if (ecran === 'bienvenue') return <Bienvenue onCommencer={() => aller('nom')} />

  const pieceNom = { cni: t('piece_cni'), passeport: t('piece_passeport'), titre_sejour: t('piece_sejour') }[f.piece_type] || t('piece_cni')
  const pieceIcone = { passeport: 'passeport', titre_sejour: 'sejour' }[f.piece_type] || 'piece'
  const conseilsPiece = [['coins', t('conseil_coins')], ['reflet', t('conseil_reflet')], ['soleil', t('conseil_lumiere')]]
  const dansParcours = ecran in ETAPE_DE

  return (
    <div className="dossier">
      {dansParcours && <Parcours ecran={ecran} v={courant} onPlusTard={() => onTermine()} />}

      <div className={`dossier-ecran ${sens}`} key={ecran}>
        {ecran === 'nom' && (
          <>
            <Pictogramme nom="personne" />
            <h1>{t('nom_titre')}</h1>
            <p className="dossier-aide">{t('nom_aide')}</p>
            <label className="champ grand"><span>{t('prenom')}</span><input value={f.prenom} onChange={champ('prenom')} autoComplete="given-name" /></label>
            <label className="champ grand"><span>{t('nom_famille')}</span><input value={f.nom_famille} onChange={champ('nom_famille')} autoComplete="family-name" /></label>
          </>
        )}

        {ecran === 'telephone' && (
          <>
            <Pictogramme nom="telephone" />
            <h1>{t('telephone_titre')}</h1>
            <p className="dossier-aide">{t('telephone_aide')}</p>
            <label className="champ grand"><span>{t('telephone')}</span>
              <input value={f.telephone} onChange={champ('telephone')} inputMode="tel" autoComplete="tel" placeholder="06 12 34 56 78" dir="ltr" />
            </label>
            {f.telephone.replace(/\D/g, '').length >= 10 && !telephoneValide(f.telephone) && <p className="dossier-erreur">{t('telephone_invalide')}</p>}
          </>
        )}

        {ecran === 'adresse' && (
          <>
            <Pictogramme nom="maison" />
            <h1>{t('adresse_titre')}</h1>
            <p className="dossier-aide">{t('adresse_aide')}</p>
            <label className="champ grand"><span>{t('adresse')}</span><input value={f.adresse} onChange={champ('adresse')} autoComplete="street-address" placeholder={t('adresse_exemple')} /></label>
            {suggestions.length > 0 && !suggestions.some((s) => s.label.startsWith(f.adresse)) && (
              <div className="liste carte" style={{ padding: '2px 10px' }}>
                {suggestions.slice(0, 3).map((s) => (
                  <button key={s.label} className="rang suggestion" onClick={() => { setF({ ...f, adresse: s.label.split(/ \d{5} /)[0], code_postal: s.codePostal || f.code_postal, ville: s.ville || f.ville }); setSuggestions([]) }}>
                    <Icone nom="carte" taille={16} /> {s.label}
                  </button>
                ))}
              </div>
            )}
            <div className="ligne">
              <label className="champ grand" style={{ flex: '0 0 38%' }}><span>{t('code_postal')}</span><input value={f.code_postal} onChange={champ('code_postal')} inputMode="numeric" maxLength={5} dir="ltr" /></label>
              <label className="champ grand"><span>{t('ville')}</span><input value={f.ville} onChange={champ('ville')} /></label>
            </div>
          </>
        )}

        {ecran === 'selfie' && (
          <>
            <h1>{t('selfie_ecran_titre')}</h1>
            <p className="dossier-aide">{t('selfie_ecran_aide')}</p>
            {chemins.photo_path ? (
              <div className="selfie-resultat">
                <div className="selfie-rond">{selfieUrl && <img src={selfieUrl} alt={t('selfie_ecran_titre')} />}<span className="document-ok"><Icone nom="check" taille={18} epaisseur={3} /></span></div>
                <p className="document-bravo"><Icone nom="check" taille={16} epaisseur={2.6} /> {t('selfie_ok')}</p>
              </div>
            ) : (
              <>
                <div className="selfie-exemple" aria-hidden="true">
                  <div className="selfie-exemple-ovale"><Icone nom="visage" taille={70} epaisseur={1.2} /></div>
                </div>
                <ul className="conseils">
                  <li><Icone nom="soleil" taille={18} /> {t('selfie_conseil_lumiere')}</li>
                  <li><Icone nom="lunettes" taille={18} /> {t('selfie_conseil_lunettes')}</li>
                  <li><Icone nom="visage" taille={18} /> {t('selfie_conseil_ovale')}</li>
                </ul>
              </>
            )}
            <button className={`btn ${chemins.photo_path ? 'clair' : 'large bouton-geant'}`} disabled={envoiSelfie} onClick={() => setCamera(true)}>
              <Icone nom="appareil" taille={22} /> {envoiSelfie ? t('envoi_en_cours') : chemins.photo_path ? t('refaire_selfie') : t('selfie_direct')}
            </button>
            {!chemins.photo_path && <button className="lien" style={{ alignSelf: 'center' }} disabled={envoiSelfie} onClick={() => selfieFichier.current.click()}>{t('importer_photo')}</button>}
            <input ref={selfieAppareil} type="file" hidden accept="image/*" capture="user" onChange={choisirSelfie} />
            <input ref={selfieFichier} type="file" hidden accept="image/*" onChange={choisirSelfie} />
            {camera && (
              <SelfieDirect
                onFermer={() => setCamera(false)}
                onPhoto={(blob) => selfieRecu(blob, false)}
                onSecours={(mode) => { setCamera(false); (mode === 'camera' ? selfieAppareil : selfieFichier).current.click() }} />
            )}
          </>
        )}

        {ecran === 'villes' && (
          <>
            <Pictogramme nom="carte" />
            <h1>{t('villes_titre')}</h1>
            <p className="dossier-aide">{t('villes_aide')}</p>
            {communes === null && <p className="dossier-aide">{t('villes_recherche', { ville: f.ville })}</p>}
            <div className="villes-grille">
              {[...(communes || []), ...f.villes.filter((x) => !(communes || []).some((c) => c.code === x.code || c.nom === x.nom))].map((c) => {
                const coche = f.villes.some((x) => x.code === c.code || x.nom === c.nom)
                return (
                  <label key={c.code} className={`ville ${coche ? 'cochee' : ''}`}>
                    <input type="checkbox" checked={coche}
                      onChange={() => setF({ ...f, villes: coche ? f.villes.filter((x) => x.code !== c.code && x.nom !== c.nom) : [...f.villes, { code: c.code, nom: c.nom }] })} />
                    <span>{c.nom}</span>
                    {c.km !== undefined && <em>{c.km === 0 ? t('chez_toi') : `${Math.round(c.km)} km`}</em>}
                  </label>
                )
              })}
            </div>
            <RechercheCommune onAjouter={(c) => !f.villes.some((x) => x.code === c.code) && setF({ ...f, villes: [...f.villes, c] })} />
            <p className="dossier-note"><Icone nom="check" taille={15} /> {t('villes_nombre', { n: f.villes.length })}</p>
          </>
        )}

        {ecran === 'vehicule' && (
          <>
            <h1>{t('vehicule_titre')}</h1>
            <p className="dossier-aide">{t('vehicule_aide')}</p>
            <Choix valeur={f.vehicule} onChoisir={(k) => setF({ ...f, vehicule: k })}
              options={[['velo', 'velo', t('velo')], ['scooter', 'scooter', t('scooter')], ['voiture', 'voiture', t('voiture')], ['pied', 'pied', t('a_pied')]]} />
          </>
        )}

        {ecran === 'plaque' && (
          <>
            <Pictogramme nom="plaque" />
            <h1>{t('plaque_titre')}</h1>
            <p className="dossier-aide">{t('plaque_aide')}</p>
            <label className="plaque-ue" dir="ltr">
              <span className="plaque-bande"><i>★</i>F</span>
              <input value={f.immatriculation} onChange={(e) => setF({ ...f, immatriculation: formatPlaque(e.target.value) })} placeholder="AB-123-CD" maxLength={12} autoCapitalize="characters" aria-label={t('plaque_titre')} />
            </label>
          </>
        )}

        {ecran === 'photo_vehicule' && (
          <>
            <h1>{t(f.vehicule === 'voiture' ? 'photo_voiture_titre' : 'photo_scooter_titre')}</h1>
            <p className="dossier-aide">{t('photo_vehicule_aide')}</p>
            <ChampDocument chemin={chemins.vehicule_photo_path} userId={userId} nom="vehicule" illustration={f.vehicule === 'voiture' ? 'voiture' : 'scooter'}
              conseils={[['plaque', t('conseil_plaque')], ['soleil', t('conseil_lumiere')]]} onChemin={enregistrerChemin('vehicule_photo_path')} />
          </>
        )}

        {ecran === 'sac' && (
          <>
            <Pictogramme nom="sac" />
            <h1>{t('sac_titre')}</h1>
            <p className="dossier-aide">{t('sac_aide')}</p>
            <Choix valeur={f.sac_isotherme === true ? 'oui' : f.sac_isotherme === false ? 'non' : ''} onChoisir={(k) => setF({ ...f, sac_isotherme: k === 'oui' })}
              options={[['oui', 'check', t('oui')], ['non', 'croix', t('non')]]} />
            {f.sac_isotherme === false && <div className="bandeau alerte">{t('sac_obligatoire')}</div>}
          </>
        )}

        {ecran === 'photo_sac' && (
          <>
            <h1>{t('photo_sac_titre')}</h1>
            <p className="dossier-aide">{t('photo_sac_aide')}</p>
            <ChampDocument chemin={chemins.sac_photo_path} userId={userId} nom="sac" illustration="sac"
              conseils={[['sac', t('conseil_sac_ouvert')], ['soleil', t('conseil_lumiere')]]} onChemin={enregistrerChemin('sac_photo_path')} />
          </>
        )}

        {ecran === 'equipements' && (
          <>
            <h1>{t('equipements_titre')}</h1>
            <p className="dossier-aide">{t('equipements_aide')}</p>
            <div className="choix-cartes c2">
              {[...(f.vehicule === 'scooter' || f.vehicule === 'velo' ? [['casque', 'casque', t('casque')]] : []), ['support_telephone', 'support', t('support_telephone')], ['batterie', 'batterie', t('batterie')], ['gilet', 'gilet', t('gilet')]].map(([k, icone, texte]) => {
                const actif = f.equipements.includes(k)
                return (
                  <button key={k} className={`choix-carte ${actif ? 'actif' : ''}`} aria-pressed={actif}
                    onClick={() => setF({ ...f, equipements: actif ? f.equipements.filter((x) => x !== k) : [...f.equipements, k] })}>
                    <span className="choix-icone"><Icone nom={icone} taille={26} epaisseur={1.6} /></span>
                    <span className="choix-texte"><b>{texte}</b></span>
                    {actif && <span className="choix-coche"><Icone nom="check" taille={14} epaisseur={3} /></span>}
                  </button>
                )
              })}
            </div>
          </>
        )}

        {ecran === 'piece_type' && (
          <>
            <h1>{t('piece_titre')}</h1>
            <p className="dossier-aide">{t('piece_aide')}</p>
            <Choix colonnes={1} valeur={f.piece_type} onChoisir={(k) => setF({ ...f, piece_type: k })}
              options={[['cni', 'piece', t('piece_cni')], ['passeport', 'passeport', t('piece_passeport')], ['titre_sejour', 'sejour', t('piece_sejour')]]} />
          </>
        )}

        {ecran === 'recto' && (
          <>
            <h1>{f.piece_type === 'passeport' ? t('passeport_photo_titre') : t('recto_titre', { piece: pieceNom })}</h1>
            <p className="dossier-aide">{f.piece_type === 'passeport' ? t('passeport_photo_aide') : t('recto_aide')}</p>
            <ChampDocument chemin={chemins.piece_recto_path} userId={userId} nom="piece-recto" pdf illustration={pieceIcone} conseils={conseilsPiece} onChemin={enregistrerChemin('piece_recto_path')} />
          </>
        )}

        {ecran === 'verso' && (
          <>
            <h1>{t('verso_titre', { piece: pieceNom })}</h1>
            <p className="dossier-aide">{t('verso_aide')}</p>
            <ChampDocument chemin={chemins.piece_verso_path} userId={userId} nom="piece-verso" pdf illustration={pieceIcone} conseils={conseilsPiece} onChemin={enregistrerChemin('piece_verso_path')} />
          </>
        )}

        {ecran === 'statut' && (
          <>
            <h1>{t('statut_titre')}</h1>
            <p className="dossier-aide">{t('statut_aide')}</p>
            <Choix colonnes={1} valeur={f.statut_juridique} onChoisir={(k) => setF({ ...f, statut_juridique: k })}
              options={[['auto_entrepreneur', 'personne', t('auto_entrepreneur'), t('auto_entrepreneur_detail')], ['societe', 'mallette', t('societe'), t('societe_detail')]]} />
            <div className="encart">
              <b>{t('pas_de_siret_titre')}</b>
              <span>{t('pas_de_siret_texte')}</span>
              <a href="https://autoentrepreneur.urssaf.fr" target="_blank" rel="noreferrer">autoentrepreneur.urssaf.fr</a>
            </div>
          </>
        )}

        {ecran === 'siret' && (
          <>
            <Pictogramme nom="mallette" />
            <h1>{t('siret_titre')}</h1>
            <p className="dossier-aide">{t('siret_aide')}</p>
            <label className="champ grand"><span>SIRET</span>
              <input className="siret" value={f.siret} onChange={(e) => setF({ ...f, siret: formatSiret(e.target.value) })} inputMode="numeric" placeholder="123 456 789 00012" dir="ltr" />
            </label>
            <p className="dossier-note">{t('siret_compteur', { n: f.siret.replace(/\D/g, '').length })}</p>
          </>
        )}

        {ecran === 'kbis' && (
          <>
            <h1>{t(f.statut_juridique === 'societe' ? 'kbis_titre_societe' : 'kbis_titre')}</h1>
            <p className="dossier-aide">{t(f.statut_juridique === 'societe' ? 'kbis_aide_societe' : 'kbis_aide')}</p>
            <ChampDocument chemin={chemins.justificatif_path} userId={userId} nom="justificatif" pdf illustration="document"
              conseils={[['document', t('conseil_page_entiere')], ['soleil', t('conseil_lumiere')]]} onChemin={enregistrerChemin('justificatif_path')} />
          </>
        )}

        {ecran === 'paiement' && (
          <>
            <Pictogramme nom="banque" />
            <h1>{t('paiement_titre')}</h1>
            <p className="dossier-aide">{t('paiement_aide')}</p>
            <div className="carte paiement-carte">
              {stripe === null && <span className="muted">{t('verification')}</span>}
              {stripe?.actif && <div className="bandeau info"><b>{t('paiement_actif')}</b></div>}
              {stripe && !stripe.actif && (
                <>
                  <ul className="conseils">
                    <li><Icone nom="bouclier" taille={18} /> {t('paiement_securise')}</li>
                    <li><Icone nom="horloge" taille={18} /> {t('paiement_duree')}</li>
                  </ul>
                  {stripe.compte && stripe.infos_envoyees && <p className="dossier-note">{t('paiement_verification')}</p>}
                  <button className="btn large" disabled={occupe} onClick={async () => {
                    setOccupe(true)
                    const r = await paiement('livreur_compte_ouvrir')
                    if (r?.url) return window.location.assign(r.url)
                    setOccupe(false)
                    setErreur(r?.message || t('erreur_envoi_impossible'))
                  }}><Icone nom="banque" taille={20} /> {occupe ? t('ouverture') : stripe.compte ? t('paiement_continuer') : t('paiement_ouvrir')}</button>
                </>
              )}
            </div>
            <p className="dossier-note">{t('paiement_plus_tard')}</p>
          </>
        )}

        {ecran === 'envoi' && (
          <Recapitulatif v={courant} compte={compte} statut={v.statut} occupe={occupe}
            onAller={(e) => aller(e)}
            onFermer={() => onTermine()}
            onEnvoyer={async () => {
              setOccupe(true)
              setErreur('')
              const { error } = await supabase.rpc('livreur_soumettre')
              setOccupe(false)
              if (error) return setErreur(messageErreur(error))
              aller('fini')
            }} />
        )}

        {ecran === 'fini' && (
          <div className="dossier-fini">
            <svg className="coche-animee" viewBox="0 0 80 80" aria-hidden="true">
              <circle cx="40" cy="40" r="34" fill="none" stroke="#FFD84D" strokeWidth="6" />
              <path d="M25 41 l10 10 l20 -22" fill="none" stroke="#0A0A0E" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h1>{t('fini_titre')}</h1>
            <p className="dossier-aide">{t('fini_texte')}</p>
            <button className="btn large bouton-geant" onClick={() => onTermine('envoye')}>{t('continuer')}</button>
          </div>
        )}

        {erreur && <div className="bandeau alerte">{erreur}</div>}
      </div>

      {dansParcours && (
        <div className="dossier-actions">
          {precedent && <button className="btn clair rond" onClick={() => aller(precedent, 'arriere')} aria-label={t('retour')}><Icone nom="retour" taille={22} /></button>}
          <button className="btn large" style={{ flex: 1 }} disabled={occupe || !pret[ecran]} onClick={continuer}>
            {occupe ? t('enregistrement') : ecran === 'equipements' && f.equipements.length === 0 ? t('passer') : t('suivant')}
          </button>
        </div>
      )}
    </div>
  )
}

function Recapitulatif({ v, compte, statut, occupe, onAller, onEnvoyer, onFermer }) {
  const { t } = useLangue()
  const lignes = ETAPES.slice(0, -1).map((e, i) => ({ ...e, i, ok: etapeFaite(v, i) }))
  const complet = lignes.every((l) => l.ok)
  const envoye = statut && statut !== 'incomplet'
  return (
    <>
      {envoye && <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={onFermer}>{t('retour')}</button>}
      <h1>{envoye ? t('mon_dossier') : complet ? t('recap_titre') : t('recap_titre_incomplet')}</h1>
      <p className="dossier-aide">{complet ? t('recap_aide') : t('recap_aide_incomplet')}</p>
      <div className="recap">
        {lignes.map((l) => (
          <button key={l.cle} className={`recap-ligne ${l.ok ? 'ok' : ''}`} onClick={() => onAller(l.ok ? utiles(v, l.ecrans)[0] : utiles(v, l.ecrans).find((x) => !FAIT[x](v)))}>
            <span className="recap-icone"><Icone nom={l.icone} taille={20} /></span>
            <span className="recap-nom">{t(`etape_${l.cle}`)}</span>
            {l.ok ? <span className="badge vert"><Icone nom="check" taille={12} epaisseur={3} /> {t('complet')}</span> : <span className="badge rouge">{t('a_faire')}</span>}
          </button>
        ))}
        <button className="recap-ligne ok" onClick={() => onAller('paiement')}>
          <span className="recap-icone"><Icone nom="banque" taille={20} /></span>
          <span className="recap-nom">{t('etape_paiement')}</span>
          {compte ? <span className="badge vert">{t('ouvert')}</span> : <span className="badge gris">{t('plus_tard')}</span>}
        </button>
      </div>
      {!envoye
        ? <button className="btn large bouton-geant" disabled={!complet || occupe} onClick={onEnvoyer}>{occupe ? t('envoi_en_cours') : t('envoyer_dossier')}</button>
        : <div className="bandeau info">{statut === 'valide' ? t('dossier_valide') : t('dossier_en_verification')}</div>}
    </>
  )
}
