import { useEffect, useMemo, useState } from 'react'
import { supabase, messageErreur, paiement, euros } from './supabase.js'
import ChampAdresse from './ChampAdresse.jsx'
import SuiviAnime, { useSuiviColis, heureCourte } from './SuiviAnime.jsx'
import { useSuiviDirect } from './direct.js'
import { ChampInstructions } from './Instructions.jsx'
import { lireCache, ecrireCache, erreurReseau } from './resilience.js'

// Garde-fou : l'envoi en cours de saisie est gardé sur le téléphone (24 h) ; après un plantage, on reprend où on en était.
const CLE_BROUILLON = 'beecook-colis-brouillon'
import Icone from './IconesLivreur.jsx'

// Envoyer un colis : un livreur BeeCook le récupère et le livre (option rangée dans les réglages).
export const TAILLES = {
  petit: { nom: 'Petit', dims: '35 × 25 × 15 cm', poids: '3 kg max', exemple: 'Clés, documents, vêtements, petit carton', vehicules: ['velo', 'scooter', 'voiture'], echelle: 0.62 },
  moyen: { nom: 'Moyen', dims: '45 × 35 × 30 cm', poids: '10 kg max', exemple: 'Chaussures, sac, carton de courses', vehicules: ['velo', 'scooter', 'voiture'], echelle: 0.8 },
  grand: { nom: 'Grand', dims: '80 × 60 × 50 cm', poids: '25 kg max', exemple: 'Valise, carton de déménagement', vehicules: ['voiture'], echelle: 1 },
}
const ETAPES = ['Taille', 'Départ', 'Destinataire', 'Heure', 'Paiement']
const CLE_EXPEDITEUR = 'beecook-colis-expediteur'

const distanceKm = (a, b) => {
  const r = (x) => (x * Math.PI) / 180
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 1.3 * 10) / 10
}
const prixEstime = (t, taille, km) => Math.ceil((t[taille] + Math.max(0, km - t.km_inclus) * t.prix_km) / 10) * 10
const telephoneValide = (s) => {
  const x = String(s || '').replace(/[\s.()-]/g, '')
  return /^0[1-9]\d{8}$/.test(x) || /^00[1-9]\d{7,14}$/.test(x) || /^\+[1-9]\d{7,14}$/.test(x)
}
const emailValide = (s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(s || '').trim())

// Le plus tôt possible : dans 30 min, arrondi au quart d'heure, entre 8 h et 20 h 30.
function auPlusTot() {
  const d = new Date(Date.now() + 30 * 60000)
  d.setSeconds(0, 0)
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15)
  if (d.getHours() < 8) d.setHours(8, 0)
  if (d.getHours() > 20 || (d.getHours() === 20 && d.getMinutes() > 30)) { d.setDate(d.getDate() + 1); d.setHours(9, 0) }
  return d
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const JOURS = [0, 1, 2].map((n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(0, 0, 0, 0); return d })
const CRENEAUX = Array.from({ length: 26 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

function Boite({ echelle, actif }) {
  const w = 34 + 30 * echelle
  return (
    <svg viewBox="0 0 80 64" className={`boite ${actif ? 'actif' : ''}`} aria-hidden="true">
      <g transform={`translate(40 ${58 - 26 * echelle}) scale(${echelle})`}>
        <path d={`M${-w / 2} 0 L0 -14 L${w / 2} 0 L0 14 Z`} className="boite-dessus" />
        <path d={`M${-w / 2} 0 L0 14 L0 44 L${-w / 2} 30 Z`} className="boite-gauche" />
        <path d={`M${w / 2} 0 L0 14 L0 44 L${w / 2} 30 Z`} className="boite-droite" />
        <path d={`M${-w / 4} -7 L${w / 4} 7`} className="boite-scotch" />
      </g>
    </svg>
  )
}

function NouvelEnvoi({ tarifs, onCree, onAnnuler }) {
  const memo = useMemo(() => { try { return JSON.parse(localStorage.getItem(CLE_EXPEDITEUR) || '{}') } catch { return {} } }, [])
  const b = useMemo(() => lireCache(CLE_BROUILLON, 24) || {}, [])
  const [etape, setEtape] = useState(b.etape || 0)
  const [taille, setTaille] = useState(b.taille || '')
  const [contenu, setContenu] = useState(b.contenu || '')
  const [interdit, setInterdit] = useState(!!b.interdit)
  const [depart, setDepart] = useState(b.depart || memo.depart || null)
  const [f, setF] = useState(b.f || { dep_nom: memo.nom || '', dep_telephone: memo.telephone || '', dep_complement: memo.complement || '', dep_instructions: memo.instructions || '', dest_nom: '', dest_telephone: '', dest_email: '', dest_complement: '', dest_instructions: '' })
  const [arrivee, setArrivee] = useState(b.arrivee || null)
  const [quand, setQuand] = useState(b.quand || 'vite')
  const [jour, setJour] = useState(b.jour || 0)
  const [heure, setHeure] = useState(b.heure || '')
  useEffect(() => {
    ecrireCache(CLE_BROUILLON, { etape: Math.min(etape, 3), taille, contenu, interdit, depart, f, arrivee, quand, jour, heure })
  }, [etape, taille, contenu, interdit, depart, f, arrivee, quand, jour, heure])
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const champ = (cle) => (e) => setF({ ...f, [cle]: e.target.value })

  const km = depart && arrivee ? distanceKm(depart, arrivee) : null
  const prix = km !== null && taille ? prixEstime(tarifs, taille, Math.max(0.5, km)) : null
  const tropLoin = km !== null && km > tarifs.distance_max
  const retrait = quand === 'vite' ? auPlusTot() : heure ? new Date(`${ymd(JOURS[jour])}T${heure}`) : null
  const creneauxDuJour = CRENEAUX.filter((h) => jour > 0 || new Date(`${ymd(JOURS[0])}T${h}`).getTime() > Date.now() + 30 * 60000)

  const pret = [
    taille && interdit,
    depart && f.dep_nom.trim().length >= 2 && telephoneValide(f.dep_telephone),
    arrivee && f.dest_nom.trim().length >= 2 && telephoneValide(f.dest_telephone) && emailValide(f.dest_email) && !tropLoin,
    !!retrait,
    true,
  ][etape]

  function aller(e) { setErreur(''); setEtape(e); window.scrollTo(0, 0) }

  async function payer() {
    setOccupe(true)
    setErreur('')
    try { localStorage.setItem(CLE_EXPEDITEUR, JSON.stringify({ depart, nom: f.dep_nom, telephone: f.dep_telephone, complement: f.dep_complement, instructions: f.dep_instructions })) } catch { /* stockage plein */ }
    const { data, error } = await supabase.rpc('colis_creer', { p: {
      taille, contenu, ...f,
      dep_adresse: depart.rue || depart.label, dep_code_postal: depart.codePostal, dep_ville: depart.ville, dep_lat: depart.lat, dep_lng: depart.lng,
      dest_adresse: arrivee.rue || arrivee.label, dest_code_postal: arrivee.codePostal, dest_ville: arrivee.ville, dest_lat: arrivee.lat, dest_lng: arrivee.lng,
      retrait_at: retrait.toISOString(),
    } })
    if (error) {
      setOccupe(false)
      return setErreur(erreurReseau(error) ? 'Pas de connexion : ton envoi est gardé. Réessaie dès que le réseau revient.' : messageErreur(error))
    }
    try { localStorage.removeItem(CLE_BROUILLON) } catch { /* stockage bloqué */ }
    const r = await paiement('colis_payer', { colis_id: data.id })
    if (r?.url) return window.location.assign(r.url)
    setOccupe(false)
    onCree(data.id, r?.message || 'Paiement indisponible pour le moment : ton envoi est enregistré, tu pourras le payer dans « Mes envois ».')
  }

  return (
    <div className="colis-envoi">
      <div className="colis-etapes" aria-label={`Étape ${etape + 1} sur ${ETAPES.length}`}>
        {ETAPES.map((e, i) => (
          <button key={e} className={i < etape ? 'faite' : i === etape ? 'actuelle' : ''} disabled={i > etape} onClick={() => aller(i)}>
            <span>{i < etape ? <Icone nom="check" taille={12} epaisseur={3} /> : i + 1}</span><em>{e}</em>
          </button>
        ))}
      </div>

      <div className="colis-ecran" key={etape}>
        {etape === 0 && (
          <>
            <h2>Quelle taille de colis ?</h2>
            <div className="colis-tailles">
              {Object.entries(TAILLES).map(([k, t]) => (
                <button key={k} className={`colis-taille ${taille === k ? 'actif' : ''}`} onClick={() => setTaille(k)} aria-pressed={taille === k}>
                  <Boite echelle={t.echelle} actif={taille === k} />
                  <div className="colis-taille-texte">
                    <b>{t.nom} <span className="prix-des">dès {euros(tarifs[k])}</span></b>
                    <span>{t.dims} · {t.poids}</span>
                    <small>{t.exemple}</small>
                  </div>
                  <div className="colis-vehicules" title={k === 'grand' ? 'Livré en voiture' : 'Vélo, scooter ou voiture'}>
                    {t.vehicules.map((v) => <Icone key={v} nom={v} taille={16} />)}
                  </div>
                </button>
              ))}
            </div>
            <label className="champ"><span>Que contient le colis ? (facultatif)</span>
              <input value={contenu} onChange={(e) => setContenu(e.target.value)} maxLength={140} placeholder="Ex. : des vêtements" />
            </label>
            <label className="case">
              <input type="checkbox" checked={interdit} onChange={(e) => setInterdit(e.target.checked)} />
              <span>Mon colis est bien fermé et ne contient ni argent, ni objet de valeur, ni produit dangereux, ni animal.</span>
            </label>
          </>
        )}

        {etape === 1 && (
          <>
            <h2>Où le livreur récupère le colis ?</h2>
            <ChampAdresse titre="Adresse de départ" value={depart} onChange={setDepart} />
            <label className="champ"><span>Étage, code, interphone (facultatif)</span><input value={f.dep_complement} onChange={champ('dep_complement')} maxLength={120} /></label>
            <ChampInstructions valeur={f.dep_instructions} onChange={(v) => setF({ ...f, dep_instructions: v })}
              aide="Le livreur les voit seulement après le paiement, quand il a accepté la course." />
            <div className="ligne">
              <label className="champ"><span>Ton nom</span><input value={f.dep_nom} onChange={champ('dep_nom')} autoComplete="name" /></label>
              <label className="champ"><span>Ton téléphone</span><input value={f.dep_telephone} onChange={champ('dep_telephone')} inputMode="tel" autoComplete="tel" placeholder="06…" /></label>
            </div>
          </>
        )}

        {etape === 2 && (
          <>
            <h2>À qui l’envoyer ?</h2>
            <div className="ligne">
              <label className="champ"><span>Nom du destinataire</span><input value={f.dest_nom} onChange={champ('dest_nom')} /></label>
              <label className="champ"><span>Son téléphone</span><input value={f.dest_telephone} onChange={champ('dest_telephone')} inputMode="tel" placeholder="06…" /></label>
            </div>
            <label className="champ"><span>Son e-mail (il reçoit le suivi et le code de remise)</span>
              <input value={f.dest_email} onChange={champ('dest_email')} inputMode="email" type="email" placeholder="nom@exemple.fr" />
            </label>
            <ChampAdresse titre="Adresse de livraison" value={arrivee} onChange={setArrivee} />
            <label className="champ"><span>Étage, code, interphone (facultatif)</span><input value={f.dest_complement} onChange={champ('dest_complement')} maxLength={120} /></label>
            <ChampInstructions valeur={f.dest_instructions} onChange={(v) => setF({ ...f, dest_instructions: v })} placeholder="Ex. : sonner chez Martin, boîte aux lettres verte, 3e étage" />
            {tropLoin && <div className="bandeau alerte">Trop loin : {String(tarifs.distance_max).replace('.', ',')} km maximum pour le moment.</div>}
          </>
        )}

        {etape === 3 && (
          <>
            <h2>Quand le récupérer ?</h2>
            <div className="segments" style={{ boxShadow: 'none' }}>
              <button className={quand === 'vite' ? 'actif' : ''} onClick={() => setQuand('vite')}>Dès que possible</button>
              <button className={quand === 'choix' ? 'actif' : ''} onClick={() => setQuand('choix')}>Choisir l’heure</button>
            </div>
            {quand === 'vite' && <p className="muted">Le livreur passe vers <b>{auPlusTot().toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}</b>.</p>}
            {quand === 'choix' && (
              <>
                <div className="puces">
                  {JOURS.map((d, i) => (
                    <button key={i} className={`puce ${jour === i ? 'active' : ''}`} onClick={() => { setJour(i); setHeure('') }}>
                      {i === 0 ? 'Aujourd’hui' : i === 1 ? 'Demain' : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' })}
                    </button>
                  ))}
                </div>
                <div className="colis-heures">
                  {creneauxDuJour.length === 0 && <p className="muted">Plus de créneau aujourd’hui : choisis demain.</p>}
                  {creneauxDuJour.map((h) => <button key={h} className={`puce ${heure === h ? 'active' : ''}`} onClick={() => setHeure(h)}>{h.replace(/^0/, '').replace(':', 'h')}</button>)}
                </div>
              </>
            )}
          </>
        )}

        {etape === 4 && (
          <>
            <h2>Vérifie et paie</h2>
            <SuiviAnime phase="attente" depart={depart.ville} arrivee={arrivee.ville} iconeDepart="colis"
              legende={`${TAILLES[taille].nom} colis · ${String(km).replace('.', ',')} km`} sousLegende={`Retrait ${retrait.toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}`} />
            <div className="carte colis-recap">
              <div><span>Départ</span><b>{depart.label}</b>{f.dep_complement && <small>{f.dep_complement}</small>}{f.dep_instructions && <small>🚪 {f.dep_instructions}</small>}</div>
              <div><span>Arrivée</span><b>{arrivee.label}</b>{f.dest_complement && <small>{f.dest_complement}</small>}{f.dest_instructions && <small>🚪 {f.dest_instructions}</small>}</div>
              <div><span>Destinataire</span><b>{f.dest_nom}</b><small>{f.dest_telephone} · {f.dest_email}</small></div>
              <div className="colis-total"><span>Total</span><b>{euros(prix)}</b></div>
              <small className="muted">{euros(tarifs[taille])} pour un {TAILLES[taille].nom.toLowerCase()} colis{km > tarifs.km_inclus ? ` + ${String(Math.round((km - tarifs.km_inclus) * 10) / 10).replace('.', ',')} km × ${euros(tarifs.prix_km)}` : ', distance comprise'}.</small>
            </div>
            <div className="encart">
              <b>Comment ça se passe</b>
              <span>Le destinataire reçoit par e-mail le suivi et un code à 4 chiffres. Il donne ce code au livreur à la remise : c’est la preuve que le colis est arrivé.</span>
            </div>
          </>
        )}
        {erreur && <div className="bandeau alerte">{erreur}</div>}
      </div>

      <div className="colis-actions">
        <button className="btn clair" onClick={() => (etape === 0 ? onAnnuler() : aller(etape - 1))}>{etape === 0 ? 'Annuler' : 'Retour'}</button>
        {etape < 4
          ? <button className="btn large" disabled={!pret} onClick={() => aller(etape + 1)}>{prix && etape >= 2 ? `Suivant · ${euros(prix)}` : 'Suivant'}</button>
          : <button className="btn miel large" disabled={occupe} onClick={payer}>{occupe ? 'Ouverture du paiement…' : `Payer ${euros(prix)}`}</button>}
      </div>
    </div>
  )
}

// Un envoi : le suivi animé, le code de remise, les actions.
export function CarteColis({ c, onRecharger }) {
  const actif = ['proposee', 'acceptee', 'recuperee'].includes(c.statut)
  const direct = useSuiviDirect(actif ? c.suivi_jeton : null, onRecharger)
  const suivi = useSuiviColis(c, direct)
  const [occupe, setOccupe] = useState(false)
  const [message, setMessage] = useState('')
  const lien = `${window.location.origin}${window.location.pathname}?suivi=${c.suivi_jeton}`

  async function partager() {
    const texte = `Suis ton colis BeeCook : ${lien}`
    try {
      if (navigator.share) await navigator.share({ title: 'Suivi du colis', text: texte, url: lien })
      else { await navigator.clipboard.writeText(lien); setMessage('Lien copié') }
    } catch { /* partage annulé */ }
  }
  async function annuler() {
    if (!window.confirm('Annuler cet envoi ? S’il est payé, tu seras remboursé.')) return
    setOccupe(true)
    const { error } = await supabase.rpc('colis_annuler', { p_id: c.id })
    setOccupe(false)
    if (error) return setMessage(messageErreur(error))
    onRecharger()
  }
  async function payer() {
    setOccupe(true)
    const r = await paiement('colis_payer', { colis_id: c.id })
    if (r?.url) return window.location.assign(r.url)
    setOccupe(false)
    if (r?.payee) return onRecharger()
    setMessage(r?.message || 'Paiement indisponible pour le moment.')
  }

  return (
    <div className="carte colis-carte">
      <div className="colis-carte-haut">
        <span className="colis-badge"><Icone nom="colis" taille={16} /> {TAILLES[c.taille]?.nom}</span>
        <b>{c.dep_ville} → {c.dest_ville}</b>
        <span className="montant">{euros(c.prix_cents)}</span>
      </div>
      <SuiviAnime {...suivi} />
      {actif && (
        <div className="colis-code">
          <div><span>Code de remise</span><b>{c.code_remise}</b></div>
          <small>{c.dest_nom.split(' ')[0]} l’a reçu par e-mail : il le donne au livreur à la remise.</small>
        </div>
      )}
      {message && <div className="bandeau info">{message}</div>}
      <div className="colis-carte-actions">
        {c.statut === 'attente_paiement' && <button className="btn miel petit" disabled={occupe} onClick={payer}>Payer</button>}
        {actif && <button className="btn clair petit" onClick={partager}>Partager le suivi</button>}
        {c.livreur_telephone && <a className="btn clair petit" href={`tel:${c.livreur_telephone}`}>Appeler {c.livreur_prenom}</a>}
        {(c.statut === 'attente_paiement' || c.statut === 'proposee') && <button className="lien" disabled={occupe} onClick={annuler}>Annuler</button>}
      </div>
    </div>
  )
}

export default function Colis({ retour, onRetour }) {
  const [tarifs, setTarifs] = useState(() => lireCache('beecook-colis-tarifs', 24 * 7))
  const [liste, setListe] = useState(() => lireCache('beecook-mes-colis'))
  const [nouveau, setNouveau] = useState(() => !!lireCache(CLE_BROUILLON, 24))
  const [info, setInfo] = useState(retour || '')
  const [toutes, setToutes] = useState(false)

  function charger() {
    supabase.rpc('mes_colis').then(({ data, error }) => {
      if (error) return
      const l = Array.isArray(data) ? data : []
      setListe(l)
      ecrireCache('beecook-mes-colis', l)
    })
  }
  useEffect(() => {
    supabase.rpc('colis_tarifs').then(({ data, error }) => { if (!error) { setTarifs(data || null); ecrireCache('beecook-colis-tarifs', data || null) } })
    charger()
    // Filet de sécurité : chaque envoi en cours se met à jour en direct et recharge la liste quand son état change.
    const minuteur = setInterval(charger, 60000)
    return () => clearInterval(minuteur)
  }, [])
  useEffect(() => { setInfo(retour || '') }, [retour])

  useEffect(() => {
    if (liste && liste.length === 0) setNouveau(true)
  }, [liste === null])

  const enCours = (liste || []).filter((c) => ['attente_paiement', 'proposee', 'acceptee', 'recuperee'].includes(c.statut))
  const passes = (liste || []).filter((c) => !enCours.includes(c))

  return (
    <div className="page-etroite colis">
      <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={onRetour}>‹ Réglages</button>
      <div className="entete-page">
        <div>
          <h1>Envoyer un colis</h1>
          <p className="muted">Un livreur BeeCook récupère ton colis et le livre près de chez toi, le jour même.</p>
        </div>
        {!nouveau && tarifs?.actif && <button className="btn petit" style={{ whiteSpace: 'nowrap' }} onClick={() => setNouveau(true)}>+ Nouvel envoi</button>}
      </div>
      {info && <div className={`bandeau ${info.startsWith('Paiement reçu') ? 'info' : 'alerte'}`}>{info}</div>}
      {tarifs && !tarifs.actif && <div className="bandeau alerte">L’envoi de colis n’est pas encore ouvert.</div>}
      {nouveau && tarifs?.actif && (
        <NouvelEnvoi tarifs={tarifs} onAnnuler={() => { try { localStorage.removeItem(CLE_BROUILLON) } catch { /* stockage bloqué */ } setNouveau(false) }}
          onCree={(id, message) => { setNouveau(false); setInfo(message); charger() }} />
      )}
      {!nouveau && (
        <>
          {liste === null && <p className="muted">Chargement…</p>}
          {enCours.length > 0 && <h2>Mes envois en cours</h2>}
          {enCours.map((c) => <CarteColis key={c.id} c={c} onRecharger={charger} />)}
          {passes.length > 0 && (
            <div className="carte">
              <h2 style={{ marginTop: 0 }}>Envois terminés <span className="muted">({passes.length})</span></h2>
              <div className="liste">
                {(toutes ? passes : passes.slice(0, 5)).map((c) => (
                  <div key={c.id} className="rang">
                    <span>{new Date(c.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} · {c.dep_ville} → {c.dest_ville}</span>
                    <span className={`badge ${c.statut === 'livree' ? 'vert' : 'rouge'}`}>{c.statut === 'livree' ? `Livré ${heureCourte(c.livree_at)}` : 'Annulé'}</span>
                  </div>
                ))}
              </div>
              {passes.length > 5 && <button className="lien" onClick={() => setToutes(!toutes)}>{toutes ? 'Réduire' : `Tout voir (${passes.length})`}</button>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// Page publique du destinataire (?suivi=…) : l'avancement, sans adresse ni téléphone.
export function SuiviPublic({ jeton }) {
  const [c, setC] = useState(() => lireCache(`beecook-suivi-${jeton}`) ?? undefined)
  const charger = () => supabase.rpc('colis_suivi', { p_jeton: jeton }).then(({ data, error }) => {
    if (error) return
    setC(data || null)
    ecrireCache(`beecook-suivi-${jeton}`, data || null)
  })
  useEffect(() => {
    charger()
    const minuteur = setInterval(charger, 60000)
    return () => clearInterval(minuteur)
  }, [jeton])
  const actif = c && ['proposee', 'acceptee', 'recuperee'].includes(c.statut)
  const direct = useSuiviDirect(actif ? jeton : null, charger)
  const suivi = useSuiviColis(c ? { ...c, dest_nom: c.dest_prenom || '' } : null, direct)
  return (
    <div className="appli appli-seule">
      <header className="entete" style={{ position: 'sticky' }}>
        <div className="marque" style={{ display: 'flex' }}><img src="./logo.png" alt="" width="115" height="96" /><span>BeeCook</span></div>
        <a className="btn clair petit" href="./">Ouvrir BeeCook</a>
      </header>
      <main className="contenu" style={{ paddingBottom: 28 }}>
        <div className="page-etroite">
          {c === undefined && <p className="muted">Chargement…</p>}
          {c === null && <div className="carte"><b>Suivi introuvable</b><p className="muted">Ce lien n’est plus valable. Demande un nouveau lien à l’expéditeur.</p></div>}
          {c && (
            <>
              <h1>{c.expediteur ? `${c.expediteur} t’envoie un colis` : 'Ton colis'}</h1>
              <div className="carte colis-carte">
                <SuiviAnime {...suivi} />
                {c.code_remise && (
                  <div className="colis-code">
                    <div><span>Ton code de remise</span><b>{c.code_remise}</b></div>
                    <small>Donne ce code au livreur quand il te remet le colis. Ne le donne à personne d’autre.</small>
                  </div>
                )}
              </div>
              <p className="muted" style={{ textAlign: 'center' }}>BeeCook · des plats faits maison et des livraisons entre voisins.</p>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
