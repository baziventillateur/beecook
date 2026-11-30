import { useEffect, useState } from 'react'
import { supabase, dateFr, messageErreur } from './supabase.js'
import { Liste, Kpi, euroAdmin } from './AdminCommun.jsx'
import AdminLivraison from './AdminLivraison.jsx'
import AdminBoutique from './AdminBoutique.jsx'
import AdminColis from './AdminColis.jsx'
import AdminSuivi from './AdminSuivi.jsx'
import AdminAudience from './AdminAudience.jsx'
import { exclureAdmin } from './mesure.js'

export default function Admin() {
  const [partie, setPartie] = useState('suivi')
  // Les visites du compte admin ne sont pas comptées dans l'audience.
  useEffect(() => { exclureAdmin() }, [])
  return (
    <>
      <div className="segments" role="tablist">
        {[['suivi', 'Suivi'], ['ensemble', 'Vue d’ensemble'], ['audience', 'Audience'], ['livraison', 'Livraison'], ['colis', 'Colis'], ['boutique', 'Boutique']].map(([cle, texte]) => (
          <button key={cle} role="tab" aria-selected={partie === cle} className={partie === cle ? 'actif' : ''} onClick={() => setPartie(cle)}>{texte}</button>
        ))}
      </div>
      {partie === 'suivi' && <AdminSuivi />}
      {partie === 'ensemble' && <Ensemble />}
      {partie === 'audience' && <AdminAudience />}
      {partie === 'livraison' && <AdminLivraison />}
      {partie === 'colis' && <AdminColis />}
      {partie === 'boutique' && <AdminBoutique />}
    </>
  )
}

function Ensemble() {
  const [vue, setVue] = useState(null)
  const [erreur, setErreur] = useState('')

  async function charger() {
    const { data, error } = await supabase.rpc('admin_overview')
    if (error) return setErreur(messageErreur(error))
    setErreur('')
    setVue(data)
  }
  useEffect(() => { charger() }, [])

  async function statut(userId, s) {
    const { error } = await supabase.rpc('admin_set_statut', { p_user: userId, p_statut: s })
    if (error) return setErreur(messageErreur(error))
    charger()
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <h1>Administration</h1>
        <button className="btn clair petit" onClick={charger}>Actualiser</button>
      </div>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {!vue && !erreur && <p className="muted">Chargement…</p>}
      {vue && (
        <>
          <h2>Lancement</h2>
          <div className="kpis">
            <Kpi nom="Liste de lancement" valeur={vue.liste_attente} aide="Personnes inscrites via la page de lancement (profil choisi)." />
            <Kpi nom="Veulent manger" valeur={vue.profil_client} aide="Profil « manger » ou « les deux »." />
            <Kpi nom="Veulent cuisiner" valeur={vue.profil_cuisiniere} aide="Profil « cuisiner » ou « les deux »." />
            <Kpi nom="Venus par un ami" valeur={vue.parraines} aide="Inscrits avec le lien d’un proche." />
            <Kpi nom="−50 % gagnés" valeur={vue.recompenses} sombre aide="Personnes dont 3 proches se sont inscrits : leur premier plat sera à moitié prix (coût pour BeeCook)." />
            <a className="kpi" href="./lancement/" target="_blank" rel="noreferrer" style={{ textDecoration: 'none', color: 'inherit' }}>
              <div className="valeur">↗</div><div className="nom">Voir la page de lancement</div>
            </a>
          </div>
          <h2>Argent BeeCook {vue.paiement_actif ? <span className="badge">Mode test Stripe</span> : <span className="badge gris">Paiement coupé</span>}</h2>
          <div className="kpis">
            <Kpi nom="Encaissé" valeur={euroAdmin(vue.encaisse_cents)} sombre aide={`${vue.commandes_payees} commandes payées (hors annulées). Chez Stripe : filtre metadata app = beecook.`} />
            <Kpi nom="Versé aux cuisinières" valeur={euroAdmin(vue.verse_cents)} />
            <Kpi nom="À verser" valeur={euroAdmin(vue.a_verser_cents)} aide="Commandes remises dont le versement n’est pas encore parti (compte de versement manquant ou en échec)." />
            <Kpi nom="Réductions offertes" valeur={euroAdmin(vue.reductions_cents)} aide="Réductions de lancement prises en charge par BeeCook." />
            <Kpi nom="Remboursé" valeur={euroAdmin(vue.rembourse_cents)} />
          </div>
          <h2>Activité</h2>
          <div className="kpis">
            <Kpi nom="Inscrits" valeur={vue.inscrits} aide="Comptes qui ont ouvert BeeCook au moins une fois (les comptes covoitgo seuls ne comptent pas)." />
            <Kpi nom="En ligne" valeur={vue.en_ligne} sombre aide="Actifs dans les 5 dernières minutes." />
            <Kpi nom="À valider" valeur={vue.cuisinieres_a_valider} aide="Cuisinières qui ont signé la charte et attendent ta validation." />
            <Kpi nom="Cuisinières" valeur={vue.cuisinieres_validees} aide="Cuisinières validées." />
            <Kpi nom="Plats publiés" valeur={vue.plats_actifs} />
            <Kpi nom="Commandes" valeur={vue.commandes} aide={`Retrait : ${vue.commandes_retrait} · Livraison : ${vue.commandes_livraison}`} />
          </div>

          <div className="grille-admin">
          <Liste
            titre="Cuisinières à valider"
            elements={vue.a_valider}
            nb={8}
            vide="Personne en attente."
            rendu={(c) => (
              <div key={c.user_id} className="rang">
                <div style={{ minWidth: 0 }}>
                  <b>{c.nom}</b>{c.ville ? ` · ${c.ville}` : ''}
                  <div className="muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.email} · charte {dateFr(c.charte_signee_at)}</div>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button className="btn petit" onClick={() => statut(c.user_id, 'valide')}>Valider</button>
                  <button className="btn clair petit" onClick={() => statut(c.user_id, 'suspendu')}>Refuser</button>
                </div>
              </div>
            )}
          />

          <Liste
            titre="Derniers inscrits"
            elements={vue.derniers_inscrits}
            vide="Aucun inscrit pour l’instant."
            rendu={(u) => {
              const rate = !u.cuisiniere && !u.a_commande && !u.liste_attente
                && new Date(u.last_seen_at) - new Date(u.created_at) < 10 * 60 * 1000
                && Date.now() - new Date(u.created_at) > 24 * 3600 * 1000
              return (
                <div key={u.user_id} className="rang">
                  <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {u.email}
                    <div className="muted">inscrit {dateFr(u.created_at)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {u.en_ligne && <span className="badge vert"><span className="point-vert">●</span> En ligne</span>}
                    {u.profil && <span className="badge gris">{{ client: 'Mange', cuisiniere: 'Cuisine', les_deux: 'Les deux' }[u.profil]}</span>}
                    {u.filleuls > 0 && <span className="badge">{u.filleuls} ami{u.filleuls > 1 ? 's' : ''}</span>}
                    {u.recompense && <span className="badge vert">−50 %</span>}
                    {u.cuisiniere && <span className="badge">Cuisinière</span>}
                    {u.a_commande && <span className="badge gris">A commandé</span>}
                    {rate && <span className="badge rouge">Onboarding raté</span>}
                  </div>
                </div>
              )
            }}
          />
          </div>
        </>
      )}
    </>
  )
}
