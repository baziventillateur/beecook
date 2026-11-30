import { useEffect, useState } from 'react'
import { supabase, dateFr, messageErreur, photoUrl, euros } from './supabase.js'
import { envoyerPhoto, supprimerPhoto } from './photos.js'
import { Liste, Kpi, euroAdmin } from './AdminCommun.jsx'
import { VisuelProduit } from './Boutique.jsx'

const CATEGORIES = [['pack', 'Pack'], ['emballage', 'Emballage'], ['hygiene', 'Hygiène'], ['accessoire', 'Accessoire']]
const STATUTS = {
  en_attente: ['Non payée', 'gris'],
  payee: ['À expédier', 'rouge'],
  expediee: ['Expédiée', ''],
  livree: ['Livrée', 'vert'],
  annulee: ['Annulée', 'gris'],
}

function FormProduit({ produit, onFin }) {
  const [f, setF] = useState({
    nom: produit?.nom || '',
    categorie: produit?.categorie || 'emballage',
    unite: produit?.unite || '',
    prix: produit ? String(produit.prix_cents / 100).replace('.', ',') : '',
    stock: produit?.stock ?? '',
    description: produit?.description || '',
    actif: produit?.actif ?? true,
    mis_en_avant: produit?.mis_en_avant ?? false,
    ordre: produit?.ordre ?? 100,
  })
  const [photo, setPhoto] = useState(null)
  const [apercu, setApercu] = useState(produit?.photo_path ? photoUrl(produit.photo_path, true) : null)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')
  const champ = (cle) => (e) => setF({ ...f, [cle]: e.target.value })
  const prixCents = Math.round(parseFloat(String(f.prix).replace(',', '.')) * 100)

  async function enregistrer() {
    setOccupe(true)
    setErreur('')
    try {
      const { data: { user } } = await supabase.auth.getUser()
      let photo_path = produit?.photo_path || null
      if (photo) photo_path = await envoyerPhoto(photo, user.id)
      const ligne = {
        nom: f.nom.trim(), categorie: f.categorie, unite: f.unite.trim() || null, prix_cents: prixCents,
        stock: String(f.stock).trim() === '' ? null : parseInt(f.stock, 10), description: f.description.trim() || null,
        actif: f.actif, mis_en_avant: f.mis_en_avant, ordre: parseInt(f.ordre, 10) || 100, photo_path, updated_at: new Date().toISOString(),
      }
      const { error } = produit
        ? await supabase.from('boutique_produits').update(ligne).eq('id', produit.id)
        : await supabase.from('boutique_produits').insert(ligne)
      if (error) throw error
      if (photo && produit?.photo_path) await supprimerPhoto(produit.photo_path)
      onFin()
    } catch (e) {
      setErreur(messageErreur(e))
      setOccupe(false)
    }
  }

  async function supprimer() {
    if (!window.confirm(`Supprimer « ${produit.nom} » ? (Pour le cacher seulement, décoche « En vente ».)`)) return
    const { error } = await supabase.from('boutique_produits').delete().eq('id', produit.id)
    if (error) return setErreur(messageErreur(error))
    await supprimerPhoto(produit.photo_path)
    onFin()
  }

  return (
    <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <b style={{ fontSize: 13 }}>{produit ? 'Modifier le produit' : 'Nouveau produit'}</b>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <div className="produit"><div className="visuel">{apercu ? <img src={apercu} alt="Aperçu de la photo du produit" /> : '📷'}</div></div>
        <label className="btn clair petit" style={{ cursor: 'pointer' }}>
          {apercu ? 'Changer la photo' : 'Ajouter une photo'}
          <input type="file" accept="image/*" hidden onChange={(e) => { const x = e.target.files?.[0]; if (x) { setPhoto(x); setApercu(URL.createObjectURL(x)) } }} />
        </label>
      </div>
      <label className="champ"><span>Nom</span><input value={f.nom} onChange={champ('nom')} maxLength={80} /></label>
      <div className="ligne">
        <label className="champ"><span>Catégorie</span>
          <select value={f.categorie} onChange={champ('categorie')}>{CATEGORIES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        </label>
        <label className="champ"><span>Unité</span><input value={f.unite} onChange={champ('unite')} placeholder="lot de 50" maxLength={40} /></label>
      </div>
      <div className="ligne">
        <label className="champ"><span>Prix (€)</span><input value={f.prix} onChange={champ('prix')} inputMode="decimal" /></label>
        <label className="champ"><span>Stock (vide = illimité)</span><input value={f.stock} onChange={champ('stock')} inputMode="numeric" /></label>
        <label className="champ" style={{ flex: '0 0 22%' }}><span>Ordre</span><input value={f.ordre} onChange={champ('ordre')} inputMode="numeric" /></label>
      </div>
      <label className="champ"><span>Description</span><textarea value={f.description} onChange={champ('description')} maxLength={600} /></label>
      <label className="interrupteur"><input type="checkbox" checked={f.actif} onChange={(e) => setF({ ...f, actif: e.target.checked })} /> En vente</label>
      <label className="interrupteur"><input type="checkbox" checked={f.mis_en_avant} onChange={(e) => setF({ ...f, mis_en_avant: e.target.checked })} /> Mis en avant (pack de démarrage, en haut de la boutique)</label>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button className="btn clair petit" onClick={() => onFin()}>Annuler</button>
        <button className="btn petit" disabled={occupe || f.nom.trim().length < 2 || !(prixCents >= 50)} onClick={enregistrer}>{occupe ? 'Enregistrement…' : 'Enregistrer'}</button>
        {produit && <button className="lien" style={{ marginLeft: 'auto' }} onClick={supprimer}>Supprimer</button>}
      </div>
    </div>
  )
}

function Expedition({ commande, onFait }) {
  const [suivi, setSuivi] = useState(commande.suivi || '')
  const [erreur, setErreur] = useState('')
  async function changer(statut) {
    const { error } = await supabase.rpc('admin_boutique_statut', { p_id: commande.id, p_statut: statut, p_suivi: suivi })
    if (error) return setErreur(messageErreur(error))
    onFait()
  }
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', width: '100%', flexWrap: 'wrap' }}>
      {commande.statut === 'payee' && (
        <>
          <input value={suivi} onChange={(e) => setSuivi(e.target.value)} placeholder="N° de suivi (facultatif)"
            style={{ flex: 1, minWidth: 120, border: '1.5px solid var(--noir)', borderRadius: 8, padding: '4px 7px' }} />
          <button className="btn petit" onClick={() => changer('expediee')}>Expédiée</button>
        </>
      )}
      {commande.statut === 'expediee' && <button className="btn clair petit" onClick={() => changer('livree')}>Livrée</button>}
      {erreur && <span className="muted" style={{ color: 'var(--rouge)' }}>{erreur}</span>}
    </div>
  )
}

export default function AdminBoutique() {
  const [produits, setProduits] = useState(null)
  const [vue, setVue] = useState(null)
  const [edition, setEdition] = useState(null) // null | 'nouveau' | produit
  const [erreur, setErreur] = useState('')

  function charger() {
    supabase.from('boutique_produits').select('*').order('mis_en_avant', { ascending: false }).order('ordre').order('nom')
      .then(({ data, error }) => { if (error) setErreur(messageErreur(error)); setProduits(data || []) })
    supabase.rpc('admin_logistique').then(({ data, error }) => { if (error) setErreur(messageErreur(error)); else setVue(data) })
  }
  useEffect(() => { charger() }, [])

  async function port(valeur) {
    const n = Math.round(parseFloat(String(valeur).replace(',', '.')) * 100)
    if (!Number.isFinite(n) || n === vue.reglages.boutique_port_cents) return
    const { error } = await supabase.rpc('admin_reglage', { p_cle: 'boutique_port_cents', p_valeur: String(n) })
    if (error) return setErreur(messageErreur(error))
    charger()
  }

  if (edition) return <FormProduit produit={edition === 'nouveau' ? null : edition} onFin={() => { setEdition(null); charger() }} />

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <h1>Boutique</h1>
        <button className="btn petit" onClick={() => setEdition('nouveau')}>+ Produit</button>
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {vue && (
        <div className="kpis">
          <Kpi nom="Chiffre boutique" valeur={euroAdmin(vue.boutique_ca_cents)} sombre aide="Commandes payées (hors annulées). Chez Stripe : metadata type = boutique." />
          <Kpi nom="À expédier" valeur={vue.boutique_a_expedier} />
          <Kpi nom="Produits en vente" valeur={produits ? produits.filter((p) => p.actif).length : '–'} />
        </div>
      )}

      <div className="grille-admin">
      {produits && (
        <Liste
          titre="Produits"
          elements={produits}
          nb={5}
          vide="Aucun produit. Ajoute ton pack de démarrage."
          rendu={(p) => (
            <div key={p.id} className="rang">
              <div className="produit" style={{ minWidth: 0 }}>
                <VisuelProduit produit={p} />
                <div style={{ minWidth: 0 }}>
                  <b>{p.nom}</b>
                  <div className="muted">{euros(p.prix_cents)} · {p.unite || '—'}{p.stock !== null ? ` · stock ${p.stock}` : ''}</div>
                  <div>
                    {!p.actif && <span className="badge gris">Caché</span>} {p.mis_en_avant && <span className="badge">Mis en avant</span>}
                  </div>
                </div>
              </div>
              <button className="lien" onClick={() => setEdition(p)}>Modifier</button>
            </div>
          )}
        />
      )}

      {vue && (
        <Liste
          titre="Commandes des cuisinières"
          elements={vue.boutique_commandes}
          nb={5}
          vide="Aucune commande pour l’instant."
          rendu={(c) => {
            const [texte, couleur] = STATUTS[c.statut] || [c.statut, 'gris']
            return (
              <div key={c.id} className="rang" style={{ flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0 }}>
                  <b>{c.nom}</b> · {euros(c.total_cents)} · {dateFr(c.created_at)}
                  <div className="muted">{c.contenu}</div>
                  <div className="muted">{c.adresse}, {c.code_postal} {c.ville}{c.complement ? ` · ${c.complement}` : ''} · <a href={`tel:${c.telephone}`}>{c.telephone}</a></div>
                  {c.suivi && <div className="muted">Suivi : {c.suivi}</div>}
                </div>
                <span className={`badge ${couleur}`}>{texte}</span>
                <Expedition commande={c} onFait={charger} />
              </div>
            )
          }}
        />
      )}
      </div>

      {vue && (
        <div className="carte" style={{ maxWidth: 360 }}>
          <label className="champ">
            <span>Frais de port par commande (€, 0 = offerts)</span>
            <input defaultValue={(vue.reglages.boutique_port_cents / 100).toFixed(2).replace('.', ',')} inputMode="decimal" onBlur={(e) => port(e.target.value)} />
          </label>
        </div>
      )}
    </>
  )
}
