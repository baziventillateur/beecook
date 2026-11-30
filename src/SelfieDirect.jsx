import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLangue } from './langue.jsx'
import Icone from './IconesLivreur.jsx'

// Selfie en direct, comme les applis officielles : caméra de face, ovale où placer son visage,
// détection du visage (face-api, modèle léger servi par BeeCook) et photo prise toute seule quand tout est bon.
// Si la détection ne se charge pas, la photo reste possible avec le bouton.
const MODELES = new URL('modeles', new URL('./', window.location.href)).href
const OVALE = { cx: 0.5, cy: 0.46, rx: 0.34, ry: 0.32 } // en fraction de la largeur / hauteur de l'image affichée
const TENUE_MS = 1100 // visage bien placé pendant ce temps → photo

let detecteurPromesse = null
export function chargerDetecteur() {
  if (!detecteurPromesse) {
    detecteurPromesse = (async () => {
      const faceapi = await import('@vladmandic/face-api')
      await faceapi.tf.ready().catch(() => {})
      await faceapi.nets.tinyFaceDetector.loadFromUri(MODELES)
      const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.45 })
      return (source) => faceapi.detectAllFaces(source, options)
    })().catch((e) => { detecteurPromesse = null; throw e })
  }
  return detecteurPromesse
}

// Vérifie qu'une photo importée montre bien un visage (si la détection est disponible).
export async function visageDansImage(blob) {
  try {
    const detecter = await Promise.race([chargerDetecteur(), new Promise((_, r) => setTimeout(() => r(new Error('lent')), 8000))])
    const img = await createImageBitmap(blob)
    const c = document.createElement('canvas')
    const ratio = Math.min(1, 640 / Math.max(img.width, img.height))
    c.width = Math.round(img.width * ratio)
    c.height = Math.round(img.height * ratio)
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
    const visages = await detecter(c)
    return visages.length > 0
  } catch {
    return true // détection indisponible : on laisse l'équipe vérifier
  }
}

export default function SelfieDirect({ onPhoto, onFermer, onSecours }) {
  const { t } = useLangue()
  const video = useRef(null)
  const cadre = useRef(null)
  const flux = useRef(null)
  const bonDepuis = useRef(0)
  const fini = useRef(false)
  const [etat, setEtat] = useState('demarrage') // demarrage | direct | refus | apercu
  const [guide, setGuide] = useState('placer')
  const [detection, setDetection] = useState('chargement') // chargement | active | manuelle
  const [tenue, setTenue] = useState(0)
  const [photo, setPhoto] = useState(null)
  const [manuelAussi, setManuelAussi] = useState(false)

  // Caméra de face.
  useEffect(() => {
    let annule = false
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('indisponible')
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } } })
        if (annule) return s.getTracks().forEach((p) => p.stop())
        flux.current = s
        video.current.srcObject = s
        await video.current.play().catch(() => {})
        setEtat('direct')
      } catch {
        if (!annule) setEtat('refus')
      }
    })()
    return () => { annule = true; flux.current?.getTracks().forEach((p) => p.stop()) }
  }, [])

  // Détection du visage (chargée à part, en arrière-plan).
  useEffect(() => {
    if (etat !== 'direct') return
    let actif = true
    let detecter = null
    const limite = setTimeout(() => { if (!detecter && actif) setDetection('manuelle') }, 9000)
    const aide = setTimeout(() => { if (actif) setManuelAussi(true) }, 20000)
    chargerDetecteur().then((d) => { detecter = d; if (actif) { setDetection('active'); boucle() } }).catch(() => actif && setDetection('manuelle'))

    async function boucle() {
      while (actif && !fini.current) {
        const v = video.current
        if (v && v.readyState >= 2 && v.videoWidth) {
          try {
            const visages = await detecter(v)
            if (!actif) return
            evaluer(v, visages)
          } catch { /* image suivante */ }
        }
        await new Promise((r) => setTimeout(r, 160))
      }
    }
    return () => { actif = false; clearTimeout(limite); clearTimeout(aide) }
  }, [etat])

  // Position du visage par rapport à l'ovale, en pixels affichés (vidéo en « cover » et en miroir).
  function evaluer(v, visages) {
    const W = cadre.current?.clientWidth || 1
    const H = cadre.current?.clientHeight || 1
    const s = Math.max(W / v.videoWidth, H / v.videoHeight)
    const ox = (W - v.videoWidth * s) / 2
    const oy = (H - v.videoHeight * s) / 2
    let g = 'placer'
    // Le visage le plus net ; un deuxième visage net et assez grand = deux personnes sur la photo.
    const tries = [...visages].sort((a, b) => b.score - a.score)
    const principal = tries[0]?.score >= 0.6 ? tries[0] : null
    const autres = principal ? tries.slice(1).filter((x) => x.score >= 0.75 && x.box.height >= principal.box.height * 0.5) : []
    if (autres.length) g = 'seul'
    else if (principal) {
      const b = principal.box
      const cx = W - (ox + (b.x + b.width / 2) * s)
      const cy = oy + (b.y + b.height / 2) * s
      const hauteur = (b.height * s) / (2 * OVALE.ry * H)
      const dx = (cx - OVALE.cx * W) / (OVALE.rx * W)
      const dy = (cy - (OVALE.cy + 0.06) * H) / (OVALE.ry * H)
      if (hauteur < 0.48) g = 'approcher'
      else if (hauteur > 0.95) g = 'reculer'
      else if (dx * dx + dy * dy > 0.14) g = 'centrer'
      else g = 'parfait'
    }
    setGuide(g)
    const maintenant = performance.now()
    if (g === 'parfait') {
      if (!bonDepuis.current) bonDepuis.current = maintenant
      const p = Math.min(1, (maintenant - bonDepuis.current) / TENUE_MS)
      setTenue(p)
      if (p >= 1) prendre()
    } else {
      bonDepuis.current = 0
      setTenue(0)
    }
  }

  // Photo : la partie visible de l'image, dans le vrai sens (pas en miroir).
  function prendre() {
    const v = video.current
    if (!v || fini.current) return
    fini.current = true
    const W = cadre.current.clientWidth
    const H = cadre.current.clientHeight
    const s = Math.max(W / v.videoWidth, H / v.videoHeight)
    const sw = W / s
    const sh = H / s
    const sx = (v.videoWidth - sw) / 2
    const sy = (v.videoHeight - sh) / 2
    const r = Math.min(1, 1280 / sh)
    const c = document.createElement('canvas')
    c.width = Math.round(sw * r)
    c.height = Math.round(sh * r)
    c.getContext('2d').drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height)
    c.toBlob((blob) => {
      setPhoto({ blob, url: URL.createObjectURL(blob) })
      setEtat('apercu')
    }, 'image/jpeg', 0.9)
  }

  function recommencer() {
    if (photo?.url) URL.revokeObjectURL(photo.url)
    setPhoto(null)
    fini.current = false
    bonDepuis.current = 0
    setTenue(0)
    setGuide('placer')
    setEtat('direct')
  }

  const couleur = etat === 'apercu' || guide === 'parfait' ? 'bon' : guide === 'placer' ? 'neutre' : 'ajuster'
  const manuel = detection === 'manuelle' || manuelAussi

  // Affichée par-dessus toute la page (hors des écrans animés du dossier).
  return createPortal(
    <div className="selfie" role="dialog" aria-modal="true" aria-label={t('selfie_titre')}>
      <div className="selfie-haut">
        <button className="selfie-fermer" onClick={onFermer} aria-label={t('fermer')}><Icone nom="croix" /></button>
        <b>{t('selfie_titre')}</b>
        <span style={{ width: 40 }} />
      </div>

      <div className="selfie-cadre" ref={cadre}>
        <video ref={video} playsInline muted autoPlay className={etat === 'apercu' ? 'cache' : ''} />
        {photo && <img src={photo.url} alt={t('selfie_ecran_titre')} className="selfie-photo" />}
        <svg className={`selfie-masque ${couleur}`} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <mask id="selfie-trou">
              <rect width="100" height="100" fill="#fff" />
              <ellipse cx={OVALE.cx * 100} cy={OVALE.cy * 100} rx={OVALE.rx * 100} ry={OVALE.ry * 100} fill="#000" />
            </mask>
          </defs>
          <rect width="100" height="100" fill="rgba(10,10,14,.62)" mask="url(#selfie-trou)" />
          <ellipse className="selfie-contour" cx={OVALE.cx * 100} cy={OVALE.cy * 100} rx={OVALE.rx * 100} ry={OVALE.ry * 100} fill="none" vectorEffect="non-scaling-stroke" />
        </svg>
        {etat === 'demarrage' && <div className="selfie-info">{t('selfie_ouverture')}</div>}
        {etat === 'refus' && (
          <div className="selfie-refus">
            <Icone nom="appareil" taille={40} />
            <b>{t('selfie_refus_titre')}</b>
            <p>{t('selfie_refus_texte')}</p>
            <button className="btn miel large" onClick={() => onSecours('camera')}><Icone nom="appareil" taille={18} /> {t('ouvrir_appareil')}</button>
            <button className="btn clair" onClick={() => onSecours('fichier')}><Icone nom="dossier" taille={18} /> {t('importer_photo')}</button>
          </div>
        )}
      </div>

      <div className="selfie-bas">
        {etat === 'direct' && (
          <>
            <div className={`selfie-guide ${couleur}`} aria-live="polite" style={{ '--tenue': tenue }}>
              <span className="selfie-jauge" aria-hidden="true" />
              <Icone nom={guide === 'parfait' ? 'check' : guide === 'approcher' || guide === 'reculer' ? 'visage' : 'carte'} taille={18} />
              {detection === 'chargement' ? t('selfie_preparation') : manuel && detection === 'manuelle' ? t('selfie_manuel') : t(`selfie_${guide}`)}
            </div>
            {manuel
              ? <button className="selfie-declencheur" onClick={prendre} aria-label={t('prendre_photo')}><span /></button>
              : <p className="selfie-astuce">{t('selfie_auto')}</p>}
          </>
        )}
        {etat === 'apercu' && (
          <>
            <div className="selfie-guide bon"><Icone nom="check" taille={18} /> {t('selfie_verifie')}</div>
            <div className="selfie-choix">
              <button className="btn clair" onClick={recommencer}>{t('recommencer')}</button>
              <button className="btn miel large" onClick={() => onPhoto(photo.blob)}>{t('utiliser_photo')}</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
