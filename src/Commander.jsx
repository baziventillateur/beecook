import { useEffect, useState } from 'react'
import { ChampInstructions } from './Instructions.jsx'
import { supabase, photoUrl, euros, dateFr, messageErreur, premierJourPossible, heureCourte, chargerConfig, paiement, livraison, CRENEAUX } from './supabase.js'
import { PhotoPlat } from './Assiette.jsx'
import { DerniersAvis } from './Avis.jsx'
import { telephoneValide, erreurTelephone } from './validation.js'

const VIDE = { prenom: '', telephone: '', adresse: '', code_postal: '', ville: '', complement: '', instructions: '' }

// L'adresse de livraison reste sur le téléphone du client pour la prochaine fois.
function adresseMemorisee() {
  try { return { ...VIDE, ...JSON.parse(localStorage.getItem('beecook-adresse') || '{}') } } catch { return { ...VIDE } }
}

export default function Commander({ plat, user, onRetour, onFait, modeInitial, retourTexte = 'Retour aux plats', onVoirCuisiniere }) {
  const premier = premierJourPossible(plat.heure_limite)
  const [date, setDate] = useState(premier)
  const [quantite, setQuantite] = useState(1)
  const [mode, setMode] = useState(modeInitial === 'livraison' ? 'livraison' : 'retrait')
  const [restantes, setRestantes] = useState(null)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const [config, setConfig] = useState({ paiement_actif: false, frais_service_cents: 0, livraison_actif: false })
  const [adr, setAdr] = useState(adresseMemorisee)
  const [heure, setHeure] = useState('12:30')
  const [devis, setDevis] = useState(null)

  useEffect(() => { chargerConfig().then(setConfig) }, [])

  useEffect(() => {
    setRestantes(null)
    if (!plat.portions_max_jour || !date) return
    supabase.rpc('portions_restantes', { p_plat: plat.id, p_date: date }).then(({ data }) => {
      setRestantes(typeof data === 'number' ? data : null)
      if (typeof data === 'number') setQuantite((q) => Math.max(1, Math.min(q, data)))
    })
  }, [date, plat.id, plat.portions_max_jour])

  const livrable = config.livraison_actif && plat.cuisinieres?.livraison_acceptee
  // Les instructions ne changent pas le prix : les modifier ne demande pas de recalculer la livraison.
  const { instructions: _instructions, ...adrPrix } = adr
  const cleDevis = JSON.stringify([date, heure, adrPrix])
  const devisOk = devis && devis.cle === cleDevis
  const fraisLivraison = mode === 'livraison' && devisOk ? devis.prix_cents : 0
  const maxQ = restantes === null ? 10 : Math.min(10, restantes)
  const complet = restantes === 0
  const total = plat.prix_cents * quantite + (config.paiement_actif ? config.frais_service_cents : 0) + fraisLivraison
  const adresseComplete = adr.prenom.trim() && telephoneValide(adr.telephone) && adr.adresse.trim().length >= 3 && /^\d{5}$/.test(adr.code_postal.trim()) && adr.ville.trim()

  const champ = (cle) => (e) => setAdr({ ...adr, [cle]: e.target.value })

  async function calculer() {
    setOccupe(true)
    setErreur('')
    const r = await livraison('devis', { plat_id: plat.id, date, heure, ...adrPrix })
    setOccupe(false)
    if (!r?.ok) return setErreur(r?.message || 'Impossible de calculer la livraison.')
    try { localStorage.setItem('beecook-adresse', JSON.stringify(adr)) } catch { /* stockage indisponible */ }
    setDevis({ ...r, cle: cleDevis })
  }

  async function confirmer() {
    setOccupe(true)
    setErreur('')
    // Le prix, la livraison, la réduction, l'heure limite et les portions sont calculés par la base.
    const { data, error } = await supabase.from('commandes').insert({
      plat_id: plat.id,
      cuisiniere_id: plat.cuisiniere_id,
      client_id: user.id,
      date_retrait: date,
      mode,
      quantite,
      total_cents: 0,
      devis_id: mode === 'livraison' ? devis.devis_id : null,
    }).select('id').single()
    if (error) {
      setOccupe(false)
      if (/expiré/.test(error.message || '')) setDevis(null)
      return setErreur(messageErreur(error))
    }
    if (mode === 'livraison') {
      try { localStorage.setItem('beecook-adresse', JSON.stringify(adr)) } catch { /* stockage indisponible */ }
      if (adr.instructions.trim()) await supabase.rpc('livraison_instructions', { p_commande: data.id, p_texte: adr.instructions })
    }
    if (!config.paiement_actif) {
      setOccupe(false)
      return onFait(mode)
    }
    // Paiement par carte sur la page sécurisée de Stripe.
    const r = await paiement('payer', { commande_id: data.id })
    if (r?.url) return window.location.assign(r.url)
    setOccupe(false)
    setErreur(r?.message || 'Paiement indisponible : ta commande est enregistrée, tu pourras la payer depuis l’onglet Commandes.')
  }

  return (
    <>
      <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={onRetour}>‹ {retourTexte}</button>
      <div className="fiche-commande">
      <div className="fiche-gauche">
      <div className="photo-grande"><PhotoPlat url={photoUrl(plat.photo_path)} nom={plat.nom} /></div>
      <div>
        <h1>{plat.nom}</h1>
        <p className="muted">
          {plat.cuisinieres?.slug && onVoirCuisiniere
            ? <button className="lien-cuisiniere" onClick={() => onVoirCuisiniere(plat.cuisinieres.slug)}>{plat.cuisinieres?.nom}</button>
            : plat.cuisinieres?.nom}
          {plat.cuisinieres?.ville ? ` · ${plat.cuisinieres.ville}` : ''}
        </p>
      </div>
      {plat.description && <p style={{ margin: 0, fontSize: 13 }}>{plat.description}</p>}
      <div className="carte" style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 3 }}>
        {plat.ingredients && <div><b>Ingrédients :</b> {plat.ingredients}</div>}
        <div><b>Allergènes :</b> {plat.allergenes || 'aucun déclaré'}</div>
        <div className="muted">Commandes jusqu’à {heureCourte(plat.heure_limite)} la veille.</div>
      </div>
      <DerniersAvis platId={plat.id} />
      </div>

      <div className="fiche-droite">
      <h2 style={{ marginTop: 0 }}>Ta commande</h2>
      <div className="ligne">
        <label className="champ">
          <span>Pour le</span>
          <input type="date" min={premier} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="champ">
          <span>Portions</span>
          <select value={quantite} disabled={complet} onChange={(e) => setQuantite(Number(e.target.value))}>
            {Array.from({ length: Math.max(1, maxQ) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      {restantes !== null && (
        complet
          ? <div className="bandeau alerte">Complet ce jour-là. Choisis une autre date.</div>
          : <p className="muted">Il reste {restantes} portion{restantes > 1 ? 's' : ''} pour ce jour.</p>
      )}

      <h2>Comment tu récupères ton plat ?</h2>
      <label className={`choix ${mode === 'retrait' ? 'actif' : ''}`}>
        <input type="radio" name="mode" checked={mode === 'retrait'} onChange={() => setMode('retrait')} />
        <div>
          <b>Retrait chez la cuisinière · sans frais</b>
          <div className="muted" style={{ color: 'inherit' }}>L’adresse s’affiche dans tes commandes une fois payé.</div>
        </div>
      </label>
      {livrable ? (
        <label className={`choix ${mode === 'livraison' ? 'actif' : ''}`}>
          <input type="radio" name="mode" checked={mode === 'livraison'} onChange={() => setMode('livraison')} />
          <div>
            <b>Livraison à domicile</b>
            <div className="muted" style={{ color: 'inherit' }}>Par un livreur BeeCook, ou un coursier partenaire.</div>
          </div>
        </label>
      ) : (
        <label className="choix off">
          <input type="radio" name="mode" disabled />
          <div>
            <b>Livraison</b> <span className="badge gris">{config.livraison_actif ? 'Pas chez cette cuisinière' : 'Bientôt'}</span>
            <div className="muted">{config.livraison_actif ? 'Cette cuisinière propose seulement le retrait.' : 'La livraison arrive prochainement.'}</div>
          </div>
        </label>
      )}

      {mode === 'livraison' && livrable && (
        <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="ligne">
            <label className="champ"><span>Prénom</span><input value={adr.prenom} onChange={champ('prenom')} autoComplete="given-name" /></label>
            <label className="champ"><span>Téléphone</span><input value={adr.telephone} onChange={champ('telephone')} inputMode="tel" autoComplete="tel" placeholder="06…" maxLength={20} /></label>
          </div>
          {erreurTelephone(adr.telephone) && <p className="erreur-champ">{erreurTelephone(adr.telephone)}</p>}
          <label className="champ"><span>Adresse (numéro et rue)</span><input value={adr.adresse} onChange={champ('adresse')} autoComplete="street-address" /></label>
          <div className="ligne">
            <label className="champ" style={{ flex: '0 0 34%' }}><span>Code postal</span><input value={adr.code_postal} onChange={champ('code_postal')} inputMode="numeric" maxLength={5} autoComplete="postal-code" /></label>
            <label className="champ"><span>Ville</span><input value={adr.ville} onChange={champ('ville')} autoComplete="address-level2" /></label>
          </div>
          <label className="champ"><span>Étage, code, interphone (facultatif)</span><input value={adr.complement} onChange={champ('complement')} /></label>
          <ChampInstructions valeur={adr.instructions} onChange={(v) => setAdr({ ...adr, instructions: v })}
            aide="Le livreur les voit seulement après le paiement. Tu peux les changer jusqu’à la livraison." />
          <label className="champ">
            <span>Heure de livraison souhaitée</span>
            <select value={heure} onChange={(e) => setHeure(e.target.value)}>
              {CRENEAUX.map((h) => <option key={h} value={h}>vers {heureCourte(h)}</option>)}
            </select>
          </label>
          {devisOk
            ? <div className="muted">Livraison : <b>{euros(devis.prix_cents)}</b>{devis.source === 'forfait' ? ' (forfait)' : ''} · prix garanti 30 min.</div>
            : <button className="btn clair petit" style={{ alignSelf: 'flex-start' }} disabled={occupe || !adresseComplete} onClick={calculer}>{occupe ? 'Calcul…' : 'Calculer la livraison'}</button>}
        </div>
      )}

      <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 13 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>{quantite} × {euros(plat.prix_cents)} · {dateFr(date)}</span><span>{euros(plat.prix_cents * quantite)}</span>
        </div>
        {config.paiement_actif && config.frais_service_cents > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between' }} className="muted"><span>Frais de service</span><span>{euros(config.frais_service_cents)}</span></div>
        )}
        {mode === 'livraison' && (
          <div style={{ display: 'flex', justifyContent: 'space-between' }} className="muted"><span>Livraison vers {heureCourte(heure)}</span><span>{devisOk ? euros(devis.prix_cents) : 'à calculer'}</span></div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--bord)', paddingTop: 4, marginTop: 2 }}>
          <b>Total</b><span className="prix">{euros(total)}</span>
        </div>
        {config.paiement_actif && <div className="muted">Si tu as gagné la réduction de lancement, elle est déduite sur la page de paiement.</div>}
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <button className="btn large" disabled={occupe || complet || !date || date < premier || (mode === 'livraison' && !devisOk)} onClick={confirmer}>
        {occupe ? 'Un instant…' : config.paiement_actif ? 'Payer et confirmer' : 'Confirmer la commande'}
      </button>
      <p className="muted">
        {config.paiement_actif
          ? 'Paiement sécurisé par Stripe. La cuisinière est payée après la remise du plat ; en cas d’annulation, tu es remboursé(e).'
          : 'Le paiement en ligne n’est pas encore activé : ta commande est enregistrée « en attente ».'}
      </p>
      </div>
      </div>
    </>
  )
}
