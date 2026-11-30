import { useEffect, useState } from 'react'
import { supabase, photoUrl, euros, dateFr, messageErreur, chargerConfig, paiement } from './supabase.js'
import { IconeCategorie } from './Icones.jsx'
const STATUTS = {
  en_attente: ['Non payée', 'gris'],
  payee: ['Payée · en préparation', ''],
  expediee: ['Expédiée', 'vert'],
  livree: ['Livrée', 'vert'],
  annulee: ['Annulée', 'rouge'],
}

export function VisuelProduit({ produit }) {
  const url = photoUrl(produit.photo_path, true)
  return <div className="visuel">{url ? <img src={url} alt={produit.nom} loading="lazy" decoding="async" /> : <IconeCategorie categorie={produit.categorie} />}</div>
}

function Quantite({ valeur, max, onChange }) {
  return (
    <div className="quantite">
      <button type="button" aria-label="Moins" disabled={valeur === 0} onClick={() => onChange(valeur - 1)}>−</button>
      <span>{valeur}</span>
      <button type="button" aria-label="Plus" disabled={valeur >= max} onClick={() => onChange(valeur + 1)}>+</button>
    </div>
  )
}

// Boutique des cuisinières : pack de démarrage, emballages et accessoires (produits gérés dans l'admin).
export default function Boutique({ user, profil, retour, onRetour }) {
  const [produits, setProduits] = useState(null)
  const [panier, setPanier] = useState({})
  const [commandes, setCommandes] = useState([])
  const [toutes, setToutes] = useState(false)
  const [etape, setEtape] = useState('choix')
  const [f, setF] = useState({ nom: profil.nom, telephone: '', adresse: '', code_postal: '', ville: profil.ville || '', complement: '' })
  const [config, setConfig] = useState({ paiement_actif: false, boutique_port_cents: 0 })
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  function charger() {
    supabase.from('boutique_produits').select('*').eq('actif', true).order('mis_en_avant', { ascending: false }).order('ordre').order('nom')
      .then(({ data, error }) => { if (error) setErreur(messageErreur(error)); setProduits(data || []) })
    supabase.from('boutique_commandes').select('id, statut, total_cents, created_at, suivi, boutique_lignes(nom, quantite)')
      .eq('cuisiniere_id', user.id).order('created_at', { ascending: false }).limit(30)
      .then(({ data }) => setCommandes(data || []))
  }
  useEffect(() => {
    charger()
    chargerConfig().then(setConfig)
    // L'adresse de la cuisine sert d'adresse de livraison par défaut.
    supabase.from('adresses_cuisinieres').select('*').eq('user_id', user.id).maybeSingle().then(({ data }) => {
      if (data) setF((x) => ({ ...x, telephone: data.telephone, adresse: data.adresse, code_postal: data.code_postal, ville: data.ville, complement: data.complement || '' }))
    })
  }, [user.id])

  const lignes = (produits || []).filter((p) => panier[p.id] > 0)
  const sousTotal = lignes.reduce((t, p) => t + p.prix_cents * panier[p.id], 0)
  const total = sousTotal + (lignes.length ? config.boutique_port_cents : 0)
  const nb = lignes.reduce((t, p) => t + panier[p.id], 0)
  const maxDe = (p) => Math.min(50, p.stock ?? 50)
  const champ = (cle) => (e) => setF({ ...f, [cle]: e.target.value })
  const adresseOk = f.nom.trim().length >= 2 && f.telephone.trim().length >= 10 && f.adresse.trim().length >= 3 && /^\d{5}$/.test(f.code_postal.trim()) && f.ville.trim()

  async function payer() {
    setOccupe(true)
    setErreur('')
    const { data: id, error } = await supabase.rpc('boutique_commander', {
      p_lignes: lignes.map((p) => ({ produit_id: p.id, quantite: panier[p.id] })),
      p_nom: f.nom, p_telephone: f.telephone, p_adresse: f.adresse, p_code_postal: f.code_postal, p_ville: f.ville, p_complement: f.complement,
    })
    if (error) { setOccupe(false); return setErreur(messageErreur(error)) }
    const r = await paiement('boutique_payer', { boutique_id: id })
    if (r?.url) return window.location.assign(r.url)
    setOccupe(false)
    setErreur(r?.message || 'Paiement indisponible pour le moment : ta commande est enregistrée.')
    charger()
  }

  async function reprendre(c) {
    setOccupe(true)
    const r = await paiement('boutique_payer', { boutique_id: c.id })
    if (r?.url) return window.location.assign(r.url)
    setOccupe(false)
    if (r?.payee) return charger()
    setErreur(r?.message || 'Paiement indisponible pour le moment.')
  }

  const pack = (produits || []).find((p) => p.mis_en_avant)
  const autres = (produits || []).filter((p) => p !== pack)
  const visiblesCommandes = toutes ? commandes : commandes.slice(0, 3)

  return (
    <>
      <button className="lien" style={{ alignSelf: 'flex-start' }} onClick={etape === 'adresse' ? () => setEtape('choix') : onRetour}>‹ {etape === 'adresse' ? 'Retour au panier' : 'Mes plats'}</button>
      <div>
        <h1>Boutique BeeCook</h1>
        <p className="muted">Tout pour bien démarrer et emballer tes plats, livré chez toi.</p>
      </div>
      {retour === 'payee' && <div className="bandeau info"><b>Paiement reçu, merci !</b> On prépare ton colis, tu seras prévenue à l’expédition.</div>}
      {retour === 'attente' && <div className="bandeau alerte">Paiement pas encore confirmé. Si tu as bien payé, actualise dans un instant.</div>}
      {retour === 'annule' && <div className="bandeau alerte">Paiement annulé : ta commande reste en attente ci-dessous.</div>}
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {produits === null && <p className="muted">Chargement…</p>}

      {etape === 'choix' && produits && (
        <>
          {pack && (
            <div className="pack">
              <div className="produit" style={{ flex: '0 0 auto' }}><VisuelProduit produit={pack} /></div>
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="badge" style={{ alignSelf: 'flex-start' }}>Recommandé pour démarrer</span>
                <div style={{ fontFamily: 'var(--titre)', fontWeight: 800, fontSize: 18, letterSpacing: '-0.01em' }}>{pack.nom}</div>
                {pack.description && <div style={{ fontSize: 12, color: '#e4e4ea', lineHeight: 1.45, maxWidth: 620 }}>{pack.description}</div>}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                <div style={{ color: 'var(--miel)', fontFamily: 'var(--titre)', fontWeight: 800, fontSize: 20 }}>{euros(pack.prix_cents)} <span style={{ color: '#cfcfd6', fontFamily: 'Inter, system-ui, sans-serif', fontWeight: 600, fontSize: 11 }}>{pack.unite}</span></div>
                {panier[pack.id] > 0
                  ? <div style={{ background: '#fff', color: 'var(--noir)', borderRadius: 10, padding: '3px 6px' }}><Quantite valeur={panier[pack.id]} max={maxDe(pack)} onChange={(n) => setPanier({ ...panier, [pack.id]: n })} /></div>
                  : <button className="btn miel petit" disabled={pack.stock === 0} onClick={() => setPanier({ ...panier, [pack.id]: 1 })}>{pack.stock === 0 ? 'Épuisé' : 'Ajouter au panier'}</button>}
              </div>
            </div>
          )}
          <h2>À la carte</h2>
          <div className="carte grille-produits dans-carte">
            {autres.map((p) => (
              <div key={p.id} className="carte-produit">
                <div className="produit" style={{ minWidth: 0 }}>
                  <VisuelProduit produit={p} />
                  <div style={{ minWidth: 0 }}>
                    <div className="nom">{p.nom}</div>
                    <div className="muted"><b style={{ color: 'var(--noir)' }}>{euros(p.prix_cents)}</b>{p.unite ? ` · ${p.unite}` : ''}{p.stock === 0 ? ' · épuisé' : ''}</div>
                    {p.description && <div className="desc">{p.description}</div>}
                  </div>
                </div>
                <Quantite valeur={panier[p.id] || 0} max={maxDe(p)} onChange={(n) => setPanier({ ...panier, [p.id]: n })} />
              </div>
            ))}
            {autres.length === 0 && <p className="muted">Bientôt de nouveaux produits.</p>}
          </div>
        </>
      )}

      {etape === 'adresse' && (
        <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b style={{ fontSize: 13 }}>Livraison du colis</b>
          <div className="ligne">
            <label className="champ"><span>Nom</span><input value={f.nom} onChange={champ('nom')} /></label>
            <label className="champ"><span>Téléphone</span><input value={f.telephone} onChange={champ('telephone')} inputMode="tel" /></label>
          </div>
          <label className="champ"><span>Adresse</span><input value={f.adresse} onChange={champ('adresse')} /></label>
          <div className="ligne">
            <label className="champ" style={{ flex: '0 0 34%' }}><span>Code postal</span><input value={f.code_postal} onChange={champ('code_postal')} inputMode="numeric" maxLength={5} /></label>
            <label className="champ"><span>Ville</span><input value={f.ville} onChange={champ('ville')} /></label>
          </div>
          <label className="champ"><span>Étage, code (facultatif)</span><input value={f.complement} onChange={champ('complement')} /></label>
        </div>
      )}

      {lignes.length > 0 && (
        <div className="carte barre-panier">
          {etape === 'adresse' && lignes.map((p) => (
            <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{panier[p.id]} × {p.nom}</span><span>{euros(p.prix_cents * panier[p.id])}</span></div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between' }} className="muted">
            <span>Livraison du colis</span><span>{config.boutique_port_cents ? euros(config.boutique_port_cents) : 'offerte'}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span><b>{nb} article{nb > 1 ? 's' : ''}</b> · <span className="prix">{euros(total)}</span></span>
            {etape === 'choix'
              ? <button className="btn petit" onClick={() => { setEtape('adresse'); window.scrollTo(0, 0) }}>Commander</button>
              : <button className="btn petit" disabled={occupe || !adresseOk || !config.paiement_actif} onClick={payer}>{occupe ? 'Un instant…' : 'Payer'}</button>}
          </div>
          {etape === 'adresse' && !config.paiement_actif && <div className="muted">Le paiement en ligne n’est pas encore ouvert.</div>}
        </div>
      )}

      {commandes.length > 0 && etape === 'choix' && (
        <div className="carte">
          <h2 style={{ marginTop: 0 }}>Mes commandes boutique</h2>
          <div className="liste">
            {visiblesCommandes.map((c) => {
              const [texte, couleur] = STATUTS[c.statut] || [c.statut, 'gris']
              return (
                <div key={c.id} className="rang">
                  <div style={{ minWidth: 0 }}>
                    <b>{euros(c.total_cents)}</b> · {dateFr(c.created_at)}
                    <div className="muted">{(c.boutique_lignes || []).map((l) => `${l.quantite} × ${l.nom}`).join(', ')}</div>
                    {c.suivi && <div className="muted">Suivi : {c.suivi}</div>}
                  </div>
                  {c.statut === 'en_attente'
                    ? <button className="btn petit" disabled={occupe} onClick={() => reprendre(c)}>Payer</button>
                    : <span className={`badge ${couleur}`}>{texte}</span>}
                </div>
              )
            })}
          </div>
          {commandes.length > 3 && <button className="lien" onClick={() => setToutes(!toutes)}>{toutes ? 'Réduire' : `Tout voir (${commandes.length})`}</button>}
        </div>
      )}
    </>
  )
}
