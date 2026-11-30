import { useEffect, useState } from 'react'
import { supabase, messageErreur, euros } from './supabase.js'
import { Liste, Kpi, euroAdmin } from './AdminCommun.jsx'
import { Reglage } from './AdminLivraison.jsx'

// Admin : envoi de colis (tarifs, colis à suivre, actions).
const STATUTS = {
  proposee: ['Cherche un livreur', 'rouge'], acceptee: ['Livreur trouvé', ''], recuperee: ['En route', ''],
  livree: ['Livré', 'vert'], annulee: ['Annulé', 'gris'],
}
const TAILLES = { petit: 'Petit', moyen: 'Moyen', grand: 'Grand' }
const quand = (iso) => new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function AdminColis() {
  const [vue, setVue] = useState(null)
  const [erreur, setErreur] = useState('')
  const [occupe, setOccupe] = useState(null)

  async function charger() {
    const { data, error } = await supabase.rpc('admin_colis')
    if (error) return setErreur(messageErreur(error))
    setErreur('')
    setVue(data)
  }
  useEffect(() => { charger() }, [])

  async function reglage(cle, valeur) {
    const { error } = await supabase.rpc('admin_reglage', { p_cle: cle, p_valeur: valeur })
    if (error) return setErreur(messageErreur(error))
    charger()
  }
  async function action(id, a) {
    const textes = { annuler: 'Annuler cet envoi ? Le client est remboursé.', livree: 'Marquer ce colis comme livré ?', liberer: 'Retirer le livreur et reproposer la course ?' }
    if (textes[a] && !window.confirm(textes[a])) return
    setOccupe(id)
    const { error } = await supabase.rpc('admin_colis_action', { p_id: id, p_action: a })
    setOccupe(null)
    if (error) return setErreur(messageErreur(error))
    charger()
  }

  const r = vue?.reglages || {}
  const enCours = (vue?.liste || []).filter((c) => ['proposee', 'acceptee', 'recuperee'].includes(c.statut))
  const termines = (vue?.liste || []).filter((c) => !enCours.includes(c))

  return (
    <>
      <div className="entete-page">
        <h1>Envoi de colis</h1>
        <button className="btn clair petit" onClick={charger}>Actualiser</button>
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {!vue && !erreur && <p className="muted">Chargement…</p>}
      {vue && (
        <div className="grille-admin">
          <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label className="choix" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={r.colis_actif === 'oui'} onChange={(e) => reglage('colis_actif', e.target.checked ? 'oui' : 'non')} />
              <div><b>Envoi de colis ouvert</b><div className="muted">Visible dans les réglages de l’appli (« Plus de services »).</div></div>
            </label>
            <div className="ligne">
              <Reglage nom="Petit colis" cle="colis_prix_petit" valeur={Number(r.colis_prix_petit)} diviseur={100} unite="€" onChange={reglage} />
              <Reglage nom="Colis moyen" cle="colis_prix_moyen" valeur={Number(r.colis_prix_moyen)} diviseur={100} unite="€" onChange={reglage} />
              <Reglage nom="Grand colis" cle="colis_prix_grand" valeur={Number(r.colis_prix_grand)} diviseur={100} unite="€" onChange={reglage} />
            </div>
            <div className="ligne">
              <Reglage nom="Prix par km" cle="colis_prix_km" valeur={Number(r.colis_prix_km)} diviseur={100} unite="€" onChange={reglage} />
              <Reglage nom="Km compris" cle="colis_km_inclus" valeur={Number(r.colis_km_inclus)} unite="km" onChange={reglage} />
              <Reglage nom="Distance max" cle="colis_distance_max" valeur={Number(r.colis_distance_max)} unite="km" onChange={reglage} />
            </div>
            <p className="muted">Le livreur BeeCook reçoit tout le prix de la course. Grand colis : livreurs en voiture seulement.</p>
          </div>
          <div className="kpis" style={{ alignContent: 'start' }}>
            <Kpi nom="En cours" valeur={vue.en_cours} sombre />
            <Kpi nom="Livrés" valeur={vue.livres} />
            <Kpi nom="Payé par les clients" valeur={euroAdmin(vue.ca_cents)} />
            <Kpi nom="À régler aux livreurs" valeur={euroAdmin(vue.a_regler_cents)} aide="Colis livrés dont le livreur n’a pas encore de compte de paiement actif." />
          </div>
          <Liste titre="Colis à suivre" elements={enCours} nb={8} large vide="Aucun colis en cours."
            rendu={(c) => (
              <div key={c.id} className="rang" style={{ flexWrap: 'wrap', gap: 6 }}>
                <div style={{ minWidth: 0 }}>
                  <b>{TAILLES[c.taille]} · {c.dep_ville} → {c.dest_ville}</b> · {euros(c.prix_cents)}
                  <div className="muted">Retrait {quand(c.retrait_at)} · {c.dep_nom} → {c.dest_nom} (<a href={`tel:${c.dest_telephone}`}>{c.dest_telephone}</a>)</div>
                  {c.livreur && <div className="muted">Livreur : {c.livreur} · <a href={`tel:${c.livreur_telephone}`}>{c.livreur_telephone}</a></div>}
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className={`badge ${STATUTS[c.statut]?.[1] || ''}`}>{STATUTS[c.statut]?.[0]}</span>
                  {c.statut === 'proposee' && <button className="lien" disabled={occupe === c.id} onClick={() => action(c.id, 'relancer')}>Relancer</button>}
                  {c.statut === 'acceptee' && <button className="lien" disabled={occupe === c.id} onClick={() => action(c.id, 'liberer')}>Retirer le livreur</button>}
                  {c.statut !== 'proposee' && <button className="lien" disabled={occupe === c.id} onClick={() => action(c.id, 'livree')}>Livré</button>}
                  <button className="lien" disabled={occupe === c.id} onClick={() => action(c.id, 'annuler')}>Annuler</button>
                </div>
              </div>
            )} />
          <Liste titre="Derniers colis (7 jours)" elements={termines} nb={5} large vide="Rien pour l’instant."
            rendu={(c) => (
              <div key={c.id} className="rang">
                <span>{TAILLES[c.taille]} · {c.dep_ville} → {c.dest_ville} · {euros(c.prix_cents)}</span>
                <span className={`badge ${STATUTS[c.statut]?.[1] || ''}`}>{STATUTS[c.statut]?.[0]}{c.statut === 'annulee' && c.remboursement_statut === 'rembourse' ? ' · remboursé' : ''}</span>
              </div>
            )} />
        </div>
      )}
    </>
  )
}
