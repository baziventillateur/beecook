import { useEffect, useState } from 'react'
import { supabase, dateFr, messageErreur, livraison, heureDe, heureCourte, euros } from './supabase.js'
import { Liste, Kpi, euroAdmin } from './AdminCommun.jsx'
import { useLienPrive } from './lienPrive.js'

const ETATS = {
  echec: ['Sans coursier', 'rouge'],
  proposee: ['Proposée aux livreurs', ''],
  acceptee: ['Livreur BeeCook', 'vert'],
  externe_demandee: ['Envoi à Stuart…', 'gris'],
  externe: ['Stuart', 'vert'],
  recuperee: ['En route', 'vert'],
}
const VEHICULES = { velo: 'vélo', scooter: 'scooter', voiture: 'voiture', pied: 'à pied' }

// Champ numérique enregistré à la sortie du champ (réglage admin).
export function Reglage({ nom, valeur, unite, cle, diviseur = 1, onChange }) {
  const texte = (x) => (diviseur === 100 ? (x / 100).toFixed(2) : String(x)).replace('.', ',')
  const [v, setV] = useState(texte(valeur))
  useEffect(() => { setV(texte(valeur)) }, [valeur, diviseur])
  return (
    <label className="champ">
      <span>{nom}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <input style={{ flex: 1, minWidth: 0 }} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)}
          onBlur={() => {
            const n = Math.round(parseFloat(v.replace(',', '.')) * diviseur)
            if (Number.isFinite(n) && n !== valeur) onChange(cle, String(n))
          }} />
        <span className="muted">{unite}</span>
      </div>
    </label>
  )
}

// Une pièce du dossier livreur (stockage privé, ouverte par lien temporaire).
function Piece({ titre, chemin }) {
  const url = useLienPrive(chemin)
  if (!chemin) return <div className="piece-admin manquante"><span>{titre}</span><em>manquante</em></div>
  return (
    <a className="piece-admin" href={url || undefined} target="_blank" rel="noreferrer">
      {chemin.endsWith('.pdf') ? <span className="pdf">PDF</span> : url ? <img src={url} alt="Document fourni par le livreur" /> : <span className="muted">…</span>}
      <em>{titre}</em>
    </a>
  )
}

const PIECES = { cni: 'Carte d’identité', passeport: 'Passeport', titre_sejour: 'Titre de séjour' }
const EQUIPEMENTS = { casque: 'casque', support_telephone: 'support téléphone', batterie: 'batterie', gilet: 'vêtement visible' }

function DossierAdmin({ v, onStatut }) {
  const [ouvert, setOuvert] = useState(false)
  return (
    <div className="rang" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <div style={{ minWidth: 0 }}>
          <b>{v.nom || v.email}</b>{v.ville ? ` · ${v.ville}` : ''} · {VEHICULES[v.vehicule]}
          <div className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{v.email} · <a href={`tel:${v.telephone}`}>{v.telephone}</a>{v.soumis_at ? ` · envoyé ${dateFr(v.soumis_at)}` : ''}</div>
        </div>
        <button className="lien" onClick={() => setOuvert(!ouvert)}>{ouvert ? 'Fermer' : 'Voir le dossier'}</button>
      </div>
      {ouvert && (
        <div className="dossier-admin">
          <div className="pieces-admin">
            <Piece titre="Photo" chemin={v.photo_path} />
            <Piece titre={`${PIECES[v.piece_type] || 'Pièce'} recto`} chemin={v.piece_recto_path} />
            {v.piece_type !== 'passeport' && <Piece titre="Verso" chemin={v.piece_verso_path} />}
            {(v.vehicule === 'scooter' || v.vehicule === 'voiture') && <Piece titre={`Véhicule ${v.immatriculation || ''}`} chemin={v.vehicule_photo_path} />}
            <Piece titre="Sac isotherme" chemin={v.sac_photo_path} />
            <Piece titre={v.statut_juridique === 'societe' ? 'Kbis' : 'Avis INSEE / Kbis'} chemin={v.justificatif_path} />
          </div>
          <div className="muted">{v.prenom} {v.nom_famille} · {v.adresse}, {v.code_postal} {v.ville}</div>
          <div className="muted">Villes : {(v.villes || []).map((x) => x.nom).join(', ') || '—'}</div>
          <div className="muted">Équipement : {v.sac_isotherme ? 'sac isotherme' : 'pas de sac'}{(v.equipements || []).map((e) => `, ${EQUIPEMENTS[e] || e}`).join('')}</div>
          <div className="muted">
            {v.statut_juridique === 'societe' ? 'Société' : 'Auto-entrepreneur'} · SIRET {v.siret || '—'}
            {v.siret && <> · <a href={`https://annuaire-entreprises.data.gouv.fr/etablissement/${v.siret}`} target="_blank" rel="noreferrer">vérifier</a></>}
            {' · '}{v.versements_actifs ? 'compte de paiement actif' : v.compte ? 'compte de paiement en cours' : 'pas de compte de paiement'}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn petit" onClick={() => onStatut(v.user_id, 'valide')}>Valider</button>
            <button className="btn clair petit" onClick={() => onStatut(v.user_id, 'incomplet')}>À compléter</button>
            <button className="lien" onClick={() => onStatut(v.user_id, 'suspendu')}>Refuser</button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function AdminLivraison() {
  const [vue, setVue] = useState(null)
  const [stuart, setStuart] = useState(null)
  const [test, setTest] = useState(null)
  const [erreur, setErreur] = useState('')
  const [copie, setCopie] = useState(false)

  async function charger() {
    const { data, error } = await supabase.rpc('admin_logistique')
    if (error) return setErreur(messageErreur(error))
    setErreur('')
    setVue(data)
  }
  useEffect(() => {
    charger()
    livraison('etat').then(setStuart)
  }, [])

  async function regler(cle, valeur) {
    const { error } = await supabase.rpc('admin_reglage', { p_cle: cle, p_valeur: valeur })
    if (error) return setErreur(messageErreur(error))
    charger()
  }
  async function rpc(nom, params, confirmation) {
    if (confirmation && !window.confirm(confirmation)) return
    const { error } = await supabase.rpc(nom, params)
    if (error) return setErreur(messageErreur(error))
    charger()
  }
  async function tester() {
    setTest({ encours: true })
    setTest(await livraison('test'))
  }

  if (erreur && !vue) return <div className="bandeau alerte">{erreur}</div>
  if (!vue) return <p className="muted">Chargement…</p>
  const r = vue.reglages

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <h1>Livraison</h1>
        <button className="btn clair petit" onClick={charger}>Actualiser</button>
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}

      <div className="grille-2">
      <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <label className="interrupteur" style={{ fontSize: 13 }}>
          <input type="checkbox" checked={r.livraison_actif} onChange={(e) => regler('livraison_actif', e.target.checked ? 'oui' : 'non')} />
          {r.livraison_actif ? 'Livraison ouverte aux clients' : 'Livraison fermée (retrait seulement)'}
        </label>
        <p className="muted">
          Ordre : la course est proposée à tes <b>livreurs BeeCook</b> dès le paiement. Si personne ne l’a prise {r.livraison_bascule_minutes} min avant le passage, <b>Stuart</b> prend le relais automatiquement.
        </p>
        <div className="ligne">
          <Reglage nom="Prix si Stuart indisponible" valeur={r.livraison_forfait_cents} diviseur={100} unite="€" cle="livraison_forfait_cents" onChange={regler} />
          <Reglage nom="Bascule vers Stuart" valeur={r.livraison_bascule_minutes} unite="min avant" cle="livraison_bascule_minutes" onChange={regler} />
        </div>
        <div className="ligne">
          <Reglage nom="Trajet prévu" valeur={r.livraison_trajet_minutes} unite="min" cle="livraison_trajet_minutes" onChange={regler} />
          <label className="champ">
            <span>Stuart</span>
            <select value={r.stuart_env} onChange={(e) => regler('stuart_env', e.target.value)}>
              <option value="sandbox">Bac à sable (test)</option>
              <option value="production">Réel</option>
            </select>
          </label>
        </div>
      </div>

      <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <b style={{ fontSize: 13 }}>Prestataire externe : Stuart</b>
          {stuart && (stuart.configure ? <span className="badge vert">Clés présentes</span> : <span className="badge rouge">Clés à ajouter</span>)}
        </div>
        {stuart && !stuart.configure && (
          <p className="muted">Crée un compte sur le bac à sable Stuart, demande les clés API, puis ajoute-les dans Supabase (secrets STUART_CLIENT_ID et STUART_CLIENT_SECRET). En attendant, les clients paient le prix fixe ci-dessus et seuls tes livreurs BeeCook livrent.</p>
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn petit" disabled={test?.encours} onClick={tester}>{test?.encours ? 'Test…' : 'Tester la connexion'}</button>
          <button className="lien" onClick={() => { navigator.clipboard?.writeText(r.webhook_url); setCopie(true) }}>{copie ? 'Adresse copiée ✓' : 'Copier l’adresse webhook'}</button>
        </div>
        {test && !test.encours && (
          <div className={`bandeau ${test.ok ? 'info' : 'alerte'}`}>
            {test.ok ? <>Connexion OK ({test.env === 'production' ? 'réel' : 'bac à sable'}) · course d’essai Paris 4e → 11e : <b>{euros(test.prix_cents)}</b></> : test.message}
          </div>
        )}
      </div>
      </div>

      <div className="kpis">
        <Kpi nom="Livreurs validés" valeur={vue.livreurs_valides} />
        <Kpi nom="Disponibles" valeur={vue.livreurs_disponibles} sombre />
        <Kpi nom="Cuisinières qui livrent" valeur={vue.cuisinieres_livraison} />
        <Kpi nom="En cours" valeur={vue.livraisons_en_cours} />
        <Kpi nom="Livrées" valeur={vue.livraisons_faites} aide={`Dont ${vue.livraisons_internes} par tes livreurs BeeCook.`} />
        <Kpi nom="À régler aux livreurs" valeur={euroAdmin(vue.a_regler_livreurs_cents)} aide="Courses livrées par tes livreurs BeeCook, pas encore marquées réglées." />
        <Kpi nom="Payé par les clients" valeur={euroAdmin(vue.payes_livraison_cents)} aide="Frais de livraison des commandes livrées." />
        <Kpi nom="Coût Stuart" valeur={euroAdmin(vue.cout_externe_cents)} aide="Prix TTC facturés par Stuart pour les courses commandées." />
      </div>

      <div className="grille-admin">
      <Liste
        large
        titre="Livraisons à suivre"
        elements={vue.livraisons}
        nb={8}
        vide="Aucune livraison en cours."
        rendu={(l) => {
          const [texte, couleur] = ETATS[l.statut] || [l.statut, 'gris']
          return (
            <div key={l.commande_id} className="rang" style={{ flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <b>{dateFr(l.date_livraison)} vers {heureCourte(String(l.heure).slice(0, 5))}</b> · {l.quantite} × {l.plat}
                <div className="muted">
                  {l.cuisiniere} → {l.code_postal} {l.ville} · passage {heureDe(l.retrait_at)} · {euros(l.prix_cents)}
                  {l.coursier_nom ? ` · ${l.coursier_nom}` : ''}
                </div>
                {l.erreur && <div className="muted" style={{ color: 'var(--rouge)' }}>{l.erreur}</div>}
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <span className={`badge ${couleur}`}>{texte}</span>
                {l.suivi_url && <a className="lien" href={l.suivi_url} target="_blank" rel="noreferrer">Suivi</a>}
                {['echec', 'proposee', 'acceptee'].includes(l.statut) && (
                  <button className="lien" onClick={() => rpc('admin_livraison', { p_commande: l.commande_id, p_action: 'externe' }, 'Confier cette course à Stuart maintenant ?')}>Envoyer à Stuart</button>
                )}
                <button className="lien" onClick={() => rpc('admin_livraison', { p_commande: l.commande_id, p_action: 'livree' }, 'Marquer cette commande comme livrée ? La cuisinière sera payée.')}>Livrée</button>
                <button className="lien" onClick={() => rpc('admin_livraison', { p_commande: l.commande_id, p_action: 'annuler' }, 'Annuler et rembourser cette commande ?')}>Annuler</button>
              </div>
            </div>
          )
        }}
      />

      <Liste
        titre="Dossiers livreurs à vérifier"
        elements={vue.livreurs_a_valider}
        nb={8}
        vide={vue.livreurs_incomplets ? `Aucun dossier envoyé. ${vue.livreurs_incomplets} livreur(s) remplissent encore le leur.` : 'Aucun dossier en attente.'}
        rendu={(v) => <DossierAdmin key={v.user_id} v={v} onStatut={(id, st) => rpc('admin_set_statut_livreur', { p_user: id, p_statut: st })} />}
      />

      <Liste
        titre="Livreurs BeeCook"
        elements={vue.livreurs}
        vide="Aucun livreur validé. Partage le lien d’inscription ci-dessous."
        rendu={(v) => (
          <div key={v.user_id} className="rang">
            <div style={{ minWidth: 0 }}>
              <b>{v.nom}</b>{v.ville ? ` · ${v.ville}` : ''} · {VEHICULES[v.vehicule]}
              <div className="muted">{v.livrees} livrée{v.livrees > 1 ? 's' : ''} · {euros(v.a_regler_cents)} à régler · <a href={`tel:${v.telephone}`}>{v.telephone}</a></div>
            </div>
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {v.statut === 'suspendu'
                ? <button className="lien" onClick={() => rpc('admin_set_statut_livreur', { p_user: v.user_id, p_statut: 'valide' })}>Réactiver</button>
                : <>
                  {v.disponible ? <span className="badge vert">Dispo</span> : <span className="badge gris">Indispo</span>}
                  <button className="lien" onClick={() => rpc('admin_set_statut_livreur', { p_user: v.user_id, p_statut: 'suspendu' }, `Suspendre ${v.nom} ?`)}>Suspendre</button>
                </>}
            </div>
          </div>
        )}
      />
      </div>
      <p className="muted">
        Appli livreur (à partager aux livreurs) : <a href="./livreur/" target="_blank" rel="noreferrer">{new URL('./livreur/', window.location.href).href}</a>
      </p>
    </>
  )
}
