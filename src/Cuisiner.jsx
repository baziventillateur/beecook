import { useEffect, useState } from 'react'
import { ChampInstructions } from './Instructions.jsx'
import { supabase, photoUrl, euros, messageErreur, heureCourte, chargerConfig, paiement } from './supabase.js'
import { envoyerPhoto, supprimerPhoto, photoPourIA } from './photos.js'
import { PhotoPlat } from './Assiette.jsx'
import ActiverNotifs from './ActiverNotifs.jsx'
import { Note, chargerNotes } from './Avis.jsx'
import Boutique from './Boutique.jsx'
import { IconeBoutique } from './Icones.jsx'
import { coordonneesAdresse } from './geo.js'
import { lienVitrine, Partager } from './Vitrine.jsx'
import { CATEGORIES, ETIQUETTES } from './categories.js'
import { telephoneValide, erreurTelephone } from './validation.js'

const CHARTE = [
  'Je déclare les allergènes présents dans chaque plat, et je les indique sur la fiche.',
  'Je cuisine dans une cuisine propre, et je me lave les mains avant chaque préparation.',
  'Je garde les plats au froid ou au chaud selon leur type, et je respecte l’heure de préparation annoncée.',
  'J’étiquette chaque contenant avec le nom du plat et la date de préparation.',
]

const DELAIS = [['1 hour', '1 h'], ['2 hours', '2 h'], ['3 hours', '3 h'], ['4 hours', '4 h'], ['6 hours', '6 h'], ['12 hours', '12 h']]
const LIMITES = ['12:00', '16:00', '18:00', '20:00', '22:00']

// « 02:00:00 » (format de la base) → « 2 hours » (valeur du formulaire).
function versDelai(intervalle) {
  const h = parseInt(String(intervalle || '2').split(':')[0], 10) || 2
  return h === 1 ? '1 hour' : `${h} hours`
}

function heures(intervalle) {
  const h = parseInt(String(intervalle || '').split(':')[0], 10)
  return Number.isFinite(h) ? `${h} h` : ''
}

export default function Cuisiner({ user, onProfilChange, retourBoutique }) {
  const [profil, setProfil] = useState(undefined)
  const [erreur, setErreur] = useState('')

  async function charger() {
    const { data, error } = await supabase.from('cuisinieres').select('*').eq('user_id', user.id).maybeSingle()
    if (error) setErreur(messageErreur(error))
    setProfil(data || null)
    onProfilChange?.(data || null)
  }
  useEffect(() => { charger() }, [user.id])

  if (profil === undefined) return <p className="muted">Chargement…</p>
  if (erreur) return <div className="bandeau alerte">{erreur}</div>
  if (!profil) return <Inscription user={user} onFait={charger} />
  return <Espace user={user} profil={profil} retourBoutique={retourBoutique} onProfil={charger} />
}

export function Inscription({ user, onFait }) {
  const [etape, setEtape] = useState(1)
  const [nom, setNom] = useState('')
  const [ville, setVille] = useState('')
  const [coches, setCoches] = useState(CHARTE.map(() => false))
  const [signature, setSignature] = useState('')
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  async function signer() {
    setOccupe(true)
    setErreur('')
    const { error } = await supabase.from('cuisinieres').insert({
      user_id: user.id,
      nom: nom.trim(),
      ville: ville.trim() || null,
      charte_signee_at: new Date().toISOString(),
    })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    onFait()
  }

  return (
    <div className="page-etroite">
      <div className="etapes"><div className="fait" /><div className={etape === 2 ? 'fait' : ''} /></div>
      {etape === 1 ? (
        <>
          <div>
            <p className="muted">Étape 1 sur 2 · Ton profil</p>
            <h1>Deviens cuisinière BeeCook</h1>
          </div>
          <label className="champ"><span>Prénom ou nom affiché</span><input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Fatima" /></label>
          <label className="champ"><span>Ville ou arrondissement</span><input value={ville} onChange={(e) => setVille(e.target.value)} placeholder="Paris 20e" /></label>
          <p className="muted">Ton adresse exacte n’est jamais affichée : elle n’est donnée qu’aux clients qui ont commandé.</p>
          <div className="carte" style={{ display: 'flex', gap: 8, alignItems: 'center', boxShadow: 'none' }}>
            <span style={{ fontSize: 24 }}>🛍️</span>
            <span className="muted" style={{ color: 'var(--noir)' }}>
              <b>Une boutique t’attend aussi :</b> ton pack de démarrage (barquettes, sacs, étiquettes allergènes, sac isotherme…) et des emballages à la carte, livrés chez toi.
            </span>
          </div>
          <button className="btn large" disabled={nom.trim().length < 2} onClick={() => setEtape(2)}>Continuer</button>
        </>
      ) : (
        <>
          <div>
            <p className="muted">Étape 2 sur 2 · Charte d’hygiène</p>
            <h1>Ta charte, avant de publier</h1>
            <p className="muted">Lis chaque point, puis signe. La date de signature est enregistrée.</p>
          </div>
          <div className="charte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {CHARTE.map((texte, i) => (
              <label key={i}>
                <input type="checkbox" checked={coches[i]} onChange={(e) => setCoches(coches.map((c, j) => (j === i ? e.target.checked : c)))} />
                {texte}
              </label>
            ))}
          </div>
          <label className="champ"><span>Nom et prénom (signature)</span><input value={signature} onChange={(e) => setSignature(e.target.value)} /></label>
          {erreur && <div className="bandeau alerte">{erreur}</div>}
          <div className="ligne">
            <button className="btn clair" onClick={() => setEtape(1)}>Retour</button>
            <button className="btn" style={{ flex: 2 }} disabled={occupe || !coches.every(Boolean) || signature.trim().length < 3} onClick={signer}>
              {occupe ? 'Envoi…' : 'Signer et envoyer'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// Compte de versement (Stripe) : la cuisinière y reçoit l'argent de ses plats après chaque remise.
function CompteVersement() {
  const [etat, setEtat] = useState(null)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    chargerConfig().then((c) => {
      if (!c.paiement_actif) return setEtat({ cache: true })
      paiement('compte_etat').then((r) => setEtat(r?.ok ? r : { erreur: r?.message }))
    })
  }, [])

  async function ouvrir() {
    setOccupe(true)
    setErreur('')
    const r = await paiement('compte_ouvrir')
    if (r?.url) return window.location.assign(r.url)
    setOccupe(false)
    setErreur(r?.message || 'Impossible d’ouvrir le compte pour le moment.')
  }

  if (!etat || etat.cache) return null
  if (etat.actif) {
    return (
      <div className="bandeau info" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span><b>Versements actifs ✓</b> L’argent de chaque plat remis arrive sur ton compte.</span>
        {etat.rattrapes > 0 && <span className="badge vert">{etat.rattrapes} versé{etat.rattrapes > 1 ? 's' : ''}</span>}
      </div>
    )
  }
  return (
    <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <b>Ton compte de versement</b>
      <span className="muted">
        {etat.compte && etat.infos_envoyees
          ? 'Stripe vérifie tes informations. Ça prend en général quelques minutes.'
          : 'Pour recevoir l’argent de tes plats, renseigne ton identité et ton RIB sur la page sécurisée de Stripe (partenaire de paiement de BeeCook).'}
      </span>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <button className="btn petit" style={{ alignSelf: 'flex-start' }} disabled={occupe} onClick={ouvrir}>
        {occupe ? 'Ouverture…' : etat.compte ? 'Compléter mon compte' : 'Ouvrir mon compte de versement'}
      </button>
    </div>
  )
}

// Adresse de la cuisine (privée) : sert au retrait par les clients et au passage des coursiers.
function AdresseCuisine({ profil, onProfil }) {
  const [adresse, setAdresse] = useState(undefined)
  const [edition, setEdition] = useState(false)
  const [f, setF] = useState({ adresse: '', code_postal: '', ville: '', complement: '', instructions: '', telephone: '', livraison: false })
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    supabase.from('adresses_cuisinieres').select('*').eq('user_id', profil.user_id).maybeSingle().then(({ data }) => {
      setAdresse(data || null)
      if (data) setF({ adresse: data.adresse, code_postal: data.code_postal, ville: data.ville, complement: data.complement || '', instructions: data.instructions || '', telephone: data.telephone, livraison: profil.livraison_acceptee })
      else setF((x) => ({ ...x, ville: profil.ville || '' }))
    })
  }, [profil.user_id])

  async function enregistrer() {
    setOccupe(true)
    setErreur('')
    // Position de la cuisine (service public de l'IGN) : sert aux distances, arrondie à ~1 km pour les clients.
    const pos = await coordonneesAdresse(f.adresse, f.code_postal, f.ville)
    const { error } = await supabase.rpc('enregistrer_adresse_cuisine', {
      p_adresse: f.adresse, p_code_postal: f.code_postal, p_ville: f.ville, p_complement: f.complement, p_telephone: f.telephone, p_livraison: f.livraison,
      p_lat: pos?.lat ?? null, p_lng: pos?.lng ?? null, p_instructions: f.instructions,
    })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    setAdresse({ ...f })
    setEdition(false)
    onProfil?.()
  }

  if (adresse === undefined) return null
  const champ = (cle) => (e) => setF({ ...f, [cle]: e.target.value })
  if (adresse && !edition) {
    return (
      <div className="carte" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <div style={{ minWidth: 0 }}>
          <b style={{ fontSize: 13 }}>📍 Retrait et livraison</b>
          <div className="muted">{adresse.adresse}, {adresse.code_postal} {adresse.ville}</div>
          {adresse.instructions && <div className="muted">🚪 {adresse.instructions}</div>}
          <div className="muted">{profil.livraison_acceptee ? '🛵 Livraison proposée aux clients' : 'Retrait seulement'}</div>
        </div>
        <button className="lien" onClick={() => setEdition(true)}>Modifier</button>
      </div>
    )
  }
  return (
    <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <b style={{ fontSize: 13 }}>📍 Ton adresse de retrait</b>
      <span className="muted">Jamais affichée publiquement : donnée au client une fois payé, et au livreur qui vient chercher le plat.</span>
      <label className="champ"><span>Adresse (numéro et rue)</span><input value={f.adresse} onChange={champ('adresse')} autoComplete="street-address" /></label>
      <div className="ligne">
        <label className="champ" style={{ flex: '0 0 34%' }}><span>Code postal</span><input value={f.code_postal} onChange={champ('code_postal')} inputMode="numeric" maxLength={5} /></label>
        <label className="champ"><span>Ville</span><input value={f.ville} onChange={champ('ville')} /></label>
      </div>
      <div className="ligne">
        <label className="champ"><span>Téléphone</span><input value={f.telephone} onChange={champ('telephone')} inputMode="tel" autoComplete="tel" placeholder="06…" maxLength={20} /></label>
        <label className="champ"><span>Étage, code (facultatif)</span><input value={f.complement} onChange={champ('complement')} /></label>
      </div>
      {erreurTelephone(f.telephone) && <p className="erreur-champ">{erreurTelephone(f.telephone)}</p>}
      <ChampInstructions valeur={f.instructions} onChange={(v) => setF({ ...f, instructions: v })}
        aide="Vu seulement par le client qui a payé et par le livreur qui vient chercher le plat." />
      <label className="interrupteur">
        <input type="checkbox" checked={f.livraison} onChange={(e) => setF({ ...f, livraison: e.target.checked })} />
        Je propose aussi la livraison (un livreur vient chercher le plat chez moi)
      </label>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        {adresse && <button className="btn clair petit" onClick={() => setEdition(false)}>Annuler</button>}
        <button className="btn petit" disabled={occupe || f.adresse.trim().length < 3 || !/^\d{5}$/.test(f.code_postal.trim()) || !f.ville.trim() || !telephoneValide(f.telephone)} onClick={enregistrer}>
          {occupe ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </div>
  )
}

// Page publique de la cuisinière : un lien à partager (réseaux, WhatsApp…) qui montre ses plats et ses avis.
function PagePublique({ profil, onProfil }) {
  const [bio, setBio] = useState(profil.bio || '')
  const [edition, setEdition] = useState(false)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const lien = lienVitrine(profil.slug)

  async function enregistrer() {
    setOccupe(true)
    setErreur('')
    const { error } = await supabase.from('cuisinieres').update({ bio: bio.trim() || null }).eq('user_id', profil.user_id)
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    setEdition(false)
    onProfil?.()
  }

  return (
    <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <b style={{ fontSize: 13 }}>Ma page à partager</b>
        {profil.statut === 'valide' ? <Partager slug={profil.slug} nom={profil.nom} /> : <span className="badge gris">Après validation</span>}
      </div>
      <a className="muted" href={lien} target="_blank" rel="noreferrer" style={{ wordBreak: 'break-all' }}>{lien}</a>
      {edition ? (
        <>
          <label className="champ">
            <span>Ma présentation (visible sur ma page)</span>
            <textarea value={bio} maxLength={400} onChange={(e) => setBio(e.target.value)} placeholder="Cuisinière depuis 20 ans, spécialités algéroises, tout est fait maison avec des produits frais." />
          </label>
          {erreur && <div className="bandeau alerte">{erreur}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn clair petit" onClick={() => { setEdition(false); setBio(profil.bio || '') }}>Annuler</button>
            <button className="btn petit" disabled={occupe} onClick={enregistrer}>{occupe ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>
        </>
      ) : (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
          <span className="muted">{profil.bio || 'Ajoute une courte présentation : tes spécialités, ta façon de cuisiner.'}</span>
          <button className="lien" onClick={() => setEdition(true)}>{profil.bio ? 'Modifier' : 'Ajouter'}</button>
        </div>
      )}
    </div>
  )
}

function Espace({ user, profil, retourBoutique, onProfil }) {
  const [vue, setVue] = useState(retourBoutique ? 'boutique' : 'plats')
  const [plats, setPlats] = useState(null)
  const [ajout, setAjout] = useState(false)
  const [edition, setEdition] = useState(null)
  const [notes, setNotes] = useState({})
  const [erreur, setErreur] = useState('')
  const valide = profil.statut === 'valide'

  async function charger() {
    const { data, error } = await supabase.from('plats').select('*').eq('cuisiniere_id', user.id).order('created_at', { ascending: false })
    if (error) setErreur(messageErreur(error))
    setPlats(data || [])
    chargerNotes((data || []).map((p) => p.id)).then(setNotes)
  }
  useEffect(() => { charger() }, [])

  async function basculer(p) {
    setErreur('')
    const { error } = await supabase.from('plats').update({ actif: !p.actif }).eq('id', p.id)
    if (error) return setErreur(messageErreur(error))
    charger()
  }

  async function supprimer(p) {
    if (!window.confirm(`Supprimer « ${p.nom} » ?`)) return
    const { error } = await supabase.from('plats').delete().eq('id', p.id)
    if (error) return setErreur(messageErreur(error))
    await supprimerPhoto(p.photo_path)
    charger()
  }

  if (ajout || edition) {
    return <FormPlat user={user} plat={edition} onFin={() => { setAjout(false); setEdition(null); charger() }} />
  }
  if (vue === 'boutique') {
    return <Boutique user={user} profil={profil} retour={retourBoutique} onRetour={() => setVue('plats')} />
  }

  return (
    <>
      <div className="entete-page">
        <div>
          <p className="muted">Bonjour {profil.nom}</p>
          <h1>Mes plats</h1>
        </div>
        <button className="btn" onClick={() => setAjout(true)}>+ Ajouter un plat</button>
      </div>
      {profil.statut === 'en_verification' && (
        <div className="bandeau info">
          <b>Profil en cours de vérification.</b> Tu peux déjà préparer tes fiches de plats ; tu pourras les publier dès que BeeCook t’aura validée.
        </div>
      )}
      {profil.statut === 'suspendu' && <div className="bandeau alerte">Ton profil est suspendu. Contacte l’équipe BeeCook.</div>}
      <ActiverNotifs texte="Pour être prévenue de chaque nouvelle commande." />
      {profil.statut === 'valide' && <CompteVersement />}
      <div className="grille-2">
        <button className="carte produit" onClick={() => setVue('boutique')}
          style={{ textAlign: 'left', cursor: 'pointer', background: 'linear-gradient(135deg, #fff 30%, #fff1c2)' }}>
          <span className="visuel"><IconeBoutique /></span>
          <span style={{ flex: 1 }}>
            <b style={{ fontSize: 13 }}>Boutique BeeCook</b>
            <span className="muted" style={{ display: 'block' }}>Ton pack de démarrage et des emballages à la carte, livrés chez toi.</span>
          </span>
          <span className="badge">Voir</span>
        </button>
        <AdresseCuisine profil={profil} onProfil={onProfil} />
        <PagePublique profil={profil} onProfil={onProfil} />
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {plats === null && <p className="muted">Chargement…</p>}
      {plats?.length === 0 && (
        <div className="carte">
          <b>Aucun plat pour l’instant.</b>
          <p className="muted">Commence par ton plat signature : une photo suffit, l’IA t’aide à remplir la fiche.</p>
        </div>
      )}
      <div className="grille-plats">
      {plats?.map((p) => (
        <div key={p.id} className="carte plat">
          <div className="vignette"><PhotoPlat url={photoUrl(p.photo_path, true)} grande={photoUrl(p.photo_path)} sizes="(min-width: 640px) 320px, 78px" nom={p.nom} /></div>
          <div className="infos">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' }}>
              <div className="titre">{p.nom}</div>
              {notes[p.id] && <Note note={notes[p.id]} />}
            </div>
            <div className="sous">{euros(p.prix_cents)} · préparation {heures(p.delai_preparation)}</div>
            <div className="muted">
              {p.portions_max_jour ? `${p.portions_max_jour} portions/jour` : 'Sans limite de portions'} · commandes jusqu’à {heureCourte(p.heure_limite)} la veille
            </div>
            <div>{p.actif ? <span className="badge vert">Publié</span> : <span className="badge gris">Brouillon</span>}</div>
            <div className="bas">
              <button className="btn petit" disabled={!valide && !p.actif} onClick={() => basculer(p)}>{p.actif ? 'Retirer' : 'Publier'}</button>
              <span style={{ display: 'flex', gap: 10 }}>
                <button className="lien" onClick={() => setEdition(p)}>Modifier</button>
                <button className="lien" onClick={() => supprimer(p)}>Supprimer</button>
              </span>
            </div>
          </div>
        </div>
      ))}
      </div>
    </>
  )
}

function FormPlat({ user, plat, onFin }) {
  const [photo, setPhoto] = useState(null)
  const [apercu, setApercu] = useState(plat?.photo_path ? photoUrl(plat.photo_path, true) : null)
  const [nom, setNom] = useState(plat?.nom || '')
  const [ingredients, setIngredients] = useState(plat?.ingredients || '')
  const [allergenes, setAllergenes] = useState(plat?.allergenes || '')
  const [prix, setPrix] = useState(plat ? String(plat.prix_cents / 100).replace('.', ',') : '')
  const [delai, setDelai] = useState(plat ? versDelai(plat.delai_preparation) : '2 hours')
  const [portions, setPortions] = useState(plat?.portions_max_jour ? String(plat.portions_max_jour) : '')
  const [limite, setLimite] = useState(plat?.heure_limite ? String(plat.heure_limite).slice(0, 5) : '20:00')
  const [description, setDescription] = useState(plat?.description || '')
  const [categorie, setCategorie] = useState(plat?.categorie || 'plat')
  const [etiquettes, setEtiquettes] = useState(plat?.etiquettes || [])
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const [ia, setIa] = useState(null) // { etat: 'encours' | 'fait', confiance }
  const [allergenesVerifies, setAllergenesVerifies] = useState(false)

  const prixCents = Math.round(parseFloat(String(prix).replace(',', '.')) * 100)
  const portionsNb = portions.trim() ? parseInt(portions, 10) : null
  const portionsOk = portionsNb === null || (portionsNb >= 1 && portionsNb <= 200)
  // Quand l'IA a proposé la fiche, la cuisinière doit confirmer elle-même les allergènes.
  const pret = nom.trim().length >= 2 && prixCents > 0 && portionsOk && (ia?.etat !== 'fait' || allergenesVerifies)

  async function remplirAvecIA() {
    if (!photo) return
    setIa({ etat: 'encours' })
    setErreur('')
    try {
      const corps = await photoPourIA(photo)
      const { data, error } = await supabase.functions.invoke('beecook-ia', { body: corps })
      if (error) {
        let msg = 'L’IA est indisponible pour le moment.'
        try { msg = (await error.context.json()).erreur || msg } catch { /* réponse illisible */ }
        throw new Error(msg)
      }
      if (data.nom) setNom(data.nom)
      if (data.description) setDescription(data.description)
      if (data.ingredients) setIngredients(data.ingredients)
      setAllergenes(data.allergenes || '')
      if (data.categorie) setCategorie(data.categorie)
      if (Array.isArray(data.etiquettes)) setEtiquettes((avant) => [...new Set([...avant.filter((e) => e === 'halal'), ...data.etiquettes])])
      if (data.delai_heures) setDelai(data.delai_heures === 1 ? '1 hour' : `${data.delai_heures} hours`)
      if (data.prix_euros && !prix) setPrix(String(data.prix_euros))
      setAllergenesVerifies(false)
      setIa({ etat: 'fait', confiance: data.confiance })
    } catch (e) {
      setIa(null)
      setErreur(e.message)
    }
  }

  function choisir(e) {
    const f = e.target.files?.[0]
    if (!f) return
    setPhoto(f)
    setApercu(URL.createObjectURL(f))
  }

  async function enregistrer() {
    setOccupe(true)
    setErreur('')
    try {
      const champs = {
        nom: nom.trim(),
        ingredients: ingredients.trim() || null,
        allergenes: allergenes.trim() || null,
        description: description.trim() || null,
        prix_cents: prixCents,
        delai_preparation: delai,
        portions_max_jour: portionsNb,
        heure_limite: limite,
        categorie,
        etiquettes,
      }
      if (photo) champs.photo_path = await envoyerPhoto(photo, user.id)
      const { error } = plat
        ? await supabase.from('plats').update(champs).eq('id', plat.id)
        : await supabase.from('plats').insert({ ...champs, cuisiniere_id: user.id, actif: false })
      if (error) throw error
      // Nouvelle photo : l'ancienne est supprimée pour ne pas encombrer le stockage.
      if (photo && plat?.photo_path) await supprimerPhoto(plat.photo_path)
      onFin()
    } catch (e) {
      setErreur(messageErreur(e))
      setOccupe(false)
    }
  }

  return (
    <div className="page-etroite">
      <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={onFin}>‹ Retour</button>
      <h1>{plat ? 'Modifier le plat' : 'Décris ton plat'}</h1>
      <label className="carte" style={{ display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer', borderStyle: 'dashed', borderColor: 'var(--noir)' }}>
        <div className="plat"><div className="vignette" style={{ width: 64, height: 64 }}>
          {apercu ? <img src={apercu} alt="Aperçu de la photo du plat" /> : <div style={{ width: '100%', height: '100%', background: 'var(--miel)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 800 }}>+</div>}
        </div></div>
        <div>
          <b>{apercu ? 'Changer la photo' : 'Ajoute une photo'}</b>
          <div className="muted">Lumière du jour, plat au centre. Elle sera allégée automatiquement.</div>
        </div>
        <input type="file" accept="image/*" onChange={choisir} style={{ display: 'none' }} />
      </label>
      {photo && (
        <button className="btn miel" disabled={ia?.etat === 'encours'} onClick={remplirAvecIA}>
          {ia?.etat === 'encours' ? 'Analyse de la photo…' : '✨ Remplir la fiche avec l’IA'}
        </button>
      )}
      {ia?.etat === 'fait' && (
        <div className="bandeau info">
          <b>Fiche proposée par l’IA</b> (confiance {ia.confiance}). Relis chaque champ et corrige ce qui ne va pas : c’est toi qui connais ta recette.
        </div>
      )}
      <label className="champ"><span>Nom du plat</span><input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Couscous poulet" /></label>
      <div className="champ">
        <span>Type de plat</span>
        <div className="segments" style={{ boxShadow: 'none' }}>
          {CATEGORIES.map(([k, t]) => (
            <button key={k} type="button" className={categorie === k ? 'actif' : ''} aria-pressed={categorie === k} onClick={() => setCategorie(k)}>{t.replace(/s$/, '')}</button>
          ))}
        </div>
      </div>
      <div className="champ">
        <span>Étiquettes (pour les filtres des clients)</span>
        <div className="puces">
          {ETIQUETTES.map(([k, t]) => (
            <button key={k} type="button" className={`puce ${etiquettes.includes(k) ? 'active' : ''}`} aria-pressed={etiquettes.includes(k)}
              onClick={() => setEtiquettes(etiquettes.includes(k) ? etiquettes.filter((x) => x !== k) : [...etiquettes, k])}>{t}</button>
          ))}
        </div>
      </div>
      <label className="champ"><span>Ingrédients</span><textarea value={ingredients} onChange={(e) => setIngredients(e.target.value)} placeholder="Semoule, poulet, carottes, pois chiches…" /></label>
      <div className="ligne">
        <label className="champ"><span>Allergènes</span><input value={allergenes} onChange={(e) => setAllergenes(e.target.value)} placeholder="Gluten" /></label>
        <label className="champ"><span>Prix par portion (€)</span><input inputMode="decimal" value={prix} onChange={(e) => setPrix(e.target.value)} placeholder="9" /></label>
      </div>
      <div className="ligne">
        <label className="champ">
          <span>Préparation</span>
          <select value={delai} onChange={(e) => setDelai(e.target.value)}>
            {DELAIS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </label>
        <label className="champ">
          <span>Portions max / jour</span>
          <input inputMode="numeric" value={portions} onChange={(e) => setPortions(e.target.value.replace(/\D/g, ''))} placeholder="Sans limite" />
        </label>
      </div>
      <label className="champ">
        <span>Commandes acceptées jusqu’à (la veille)</span>
        <select value={limite} onChange={(e) => setLimite(e.target.value)}>
          {LIMITES.map((h) => <option key={h} value={h}>{heureCourte(h)} la veille</option>)}
        </select>
      </label>
      <p className="muted">Anti-gaspillage : tu cuisines seulement ce qui a été commandé, dans la limite de portions que tu fixes.</p>
      <label className="champ"><span>Petit mot (facultatif)</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="La recette de ma mère, servie avec sa sauce." /></label>
      {ia?.etat === 'fait' && (
        <label className="choix" style={{ fontSize: 12 }}>
          <input type="checkbox" checked={allergenesVerifies} onChange={(e) => setAllergenesVerifies(e.target.checked)} />
          <div><b>J’ai vérifié les allergènes de mon plat.</b> L’IA ne fait que des suggestions à partir de la photo.</div>
        </label>
      )}
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <button className="btn large" disabled={!pret || occupe} onClick={enregistrer}>{occupe ? 'Enregistrement…' : 'Enregistrer le plat'}</button>
    </div>
  )
}
