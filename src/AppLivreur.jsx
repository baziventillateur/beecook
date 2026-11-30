import { useEffect, useState } from 'react'
import { supabase, configManquante, euros, dateFr } from './supabase.js'
import Auth from './Auth.jsx'
import Cloche from './Cloche.jsx'
import Installer from './Installer.jsx'
import ActiverNotifs from './ActiverNotifs.jsx'
import { useCourses, ProfilLivreur, CourseProposee, CourseEnCours, ListeFaites } from './Livrer.jsx'

/* global __VERSION__ */

// Appli livreur BeeCook : installée à part (livreur/), mêmes comptes et même base que l'appli principale.
export default function AppLivreur() {
  const [session, setSession] = useState(undefined)
  useEffect(() => {
    if (configManquante) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_evt, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  if (configManquante) return <main className="ecran-centre"><h1>Configuration manquante</h1></main>
  if (session === undefined) return <main className="ecran-centre"><p className="muted">Chargement…</p></main>
  if (!session) return <Accueil />
  return <Espace user={session.user} />
}

// Page d'accueil publique : ce que fait un livreur BeeCook, et la connexion.
function Accueil() {
  return (
    <div className="accueil-livreur">
      <header className="al-entete">
        <div className="nav-marque" style={{ display: 'flex' }}>
          <img src="../logo.png" alt="" />
          <span>BeeCook</span>
          <span className="badge">Livreur</span>
        </div>
        <a className="btn miel petit" href="#connexion">Me connecter</a>
      </header>
      <section className="al-hero">
        <div className="al-texte">
          <h1>Livre des plats faits maison, près de chez toi.</h1>
          <p>Des cuisinières de ton quartier préparent des plats commandés la veille. Tu les livres quand ça t’arrange : à vélo, en scooter, en voiture ou à pied.</p>
          <ul className="al-atouts">
            <li><b>Tu passes en premier.</b> Chaque course est proposée aux livreurs BeeCook avant tout coursier extérieur.</li>
            <li><b>Tu choisis tes courses.</b> Jour, heure, quartier, montant : tu acceptes seulement ce qui t’arrange.</li>
            <li><b>Le prix de la livraison te revient.</b> Le montant affiché sur la course, c’est ce que tu gagnes.</li>
          </ul>
        </div>
        <div className="al-connexion carte" id="connexion">
          <Auth
            sansCadre
            intro={<><h2 style={{ marginTop: 0 }}>Créer mon compte livreur</h2><p className="muted">Ton adresse e-mail suffit : on t’envoie un code de connexion.</p></>}
            bouton="Recevoir mon code"
            bas={<p className="muted">Déjà client ou cuisinière BeeCook ? Utilise la même adresse.</p>}
          />
        </div>
      </section>
      <section className="al-etapes">
        <h2>Comment ça marche</h2>
        <ol>
          <li><b>Inscris-toi</b><span>Ton nom, ton téléphone, ton secteur et ton moyen de transport.</span></li>
          <li><b>BeeCook valide ton profil</b><span>On t’appelle pour faire connaissance, en général sous 48 h.</span></li>
          <li><b>Passe disponible</b><span>Tu reçois une notification à chaque nouvelle course près de chez toi.</span></li>
          <li><b>Livre et c’est payé</b><span>Récupère le plat chez la cuisinière, remets-le au client, c’est noté.</span></li>
        </ol>
      </section>
      <footer className="al-pied">
        <a href="../">Commander des plats faits maison sur BeeCook</a>
      </footer>
    </div>
  )
}

const ONGLETS = [
  ['courses', 'Courses', <path key="i" d="M4 7h16M4 12h16M4 17h10" />],
  ['encours', 'En cours', <path key="i" d="M5 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0M15 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0M9 17h6M3 13h8l2-5h4l2 5M13 8V5h3" />],
  ['gains', 'Gains', <path key="i" d="M12 3v18M17 7.5C17 5.6 14.8 4 12 4S7 5.6 7 7.5 9.2 11 12 11s5 1.6 5 3.5S14.8 18 12 18s-5-1.6-5-3.5" />],
  ['profil', 'Profil', <path key="i" d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6" />],
]

function Espace({ user }) {
  const { donnees, charger, agir, occupe, erreur } = useCourses()
  const [onglet, setOnglet] = useState('courses')
  const [accueil, setAccueil] = useState(null) // étapes après l'inscription : installer, notifications

  useEffect(() => {
    const message = (e) => { if (e.data?.type === 'ouvrir') { charger(); setOnglet('encours') } }
    navigator.serviceWorker?.addEventListener('message', message)
    return () => navigator.serviceWorker?.removeEventListener('message', message)
  }, [])

  function aller(o) {
    setOnglet(o)
    window.scrollTo(0, 0)
  }

  if (donnees === undefined) return <main className="ecran-centre"><p className="muted">Chargement…</p></main>

  // Pas encore livreur : inscription, puis installation et notifications (premiers pas).
  if (!donnees || accueil) {
    return (
      <div className="appli appli-seule">
        <main className="contenu" style={{ paddingBottom: 28 }}>
          <div className="page-etroite">
            <div className="nav-marque" style={{ display: 'flex' }}><img src="../logo.png" alt="" /><span>BeeCook</span><span className="badge">Livreur</span></div>
            <div className="etapes">{['profil', 'installer', 'notifications'].map((e, i) => <div key={e} className={i <= ['profil', 'installer', 'notifications'].indexOf(accueil || 'profil') ? 'fait' : ''} />)}</div>
            {!accueil && (
              <>
                <h1>Ton profil de livreur</h1>
                <p className="muted">Quelques infos pour que BeeCook valide ton profil et que les cuisinières sachent qui vient.</p>
                <ProfilLivreur onFait={() => { setAccueil('installer'); charger() }} />
              </>
            )}
            {accueil === 'installer' && (
              <>
                <h1>Installe l’appli livreur</h1>
                <p className="muted">Elle s’ouvre comme une vraie appli, depuis ton écran d’accueil, et reste séparée de l’appli BeeCook pour commander.</p>
                <Installer toujours />
                <button className="btn large" onClick={() => setAccueil('notifications')}>Continuer</button>
              </>
            )}
            {accueil === 'notifications' && (
              <>
                <h1>Active les notifications</h1>
                <p className="muted">Sans elles, tu ne sauras pas qu’une course t’attend. Une notification par nouvelle course, pas de publicité.</p>
                <ActiverNotifs texte="Pour recevoir les nouvelles courses près de chez toi." toujours />
                <button className="btn large" onClick={() => setAccueil(null)}>Terminer</button>
              </>
            )}
          </div>
        </main>
      </div>
    )
  }

  const v = donnees.livreur
  const enCours = donnees.miennes

  return (
    <div className="appli">
      <header className="entete">
        <div className="marque">
          <img src="../logo.png" alt="" />
          <span>BeeCook</span>
          <span className="badge">Livreur</span>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <Cloche user={user} onAller={(o) => { if (o === 'livrer') aller('encours'); else window.location.assign(`../?onglet=${o}`) }} />
          <button className="btn clair petit" onClick={() => supabase.auth.signOut()}>Déconnexion</button>
        </div>
      </header>

      <main className="contenu">
        {erreur && <div className="bandeau alerte">{erreur}</div>}
        {v.statut === 'en_verification' && (
          <div className="bandeau info"><b>Candidature reçue ✓</b> L’équipe BeeCook valide ton profil rapidement. Tu pourras ensuite accepter des courses.</div>
        )}
        {v.statut === 'suspendu' && <div className="bandeau alerte">Ton profil de livreur est suspendu. Contacte l’équipe BeeCook.</div>}

        {onglet === 'courses' && (
          <>
            <div className="entete-page">
              <div>
                <p className="muted">Bonjour {v.nom.split(' ')[0]}</p>
                <h1>Courses proposées</h1>
              </div>
              {v.statut === 'valide' && (
                <label className={`dispo ${v.disponible ? 'on' : ''}`}>
                  <input type="checkbox" checked={v.disponible} disabled={occupe === 'livreur_disponible'}
                    onChange={(e) => agir('livreur_disponible', { p_disponible: e.target.checked })} />
                  {v.disponible ? 'Disponible' : 'Indisponible'}
                </label>
              )}
            </div>
            {v.statut === 'valide' && !v.disponible && <p className="muted">Passe « Disponible » pour être prévenu(e) des nouvelles courses.</p>}
            {enCours.length > 0 && (
              <button className="bandeau sombre" style={{ border: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => aller('encours')}>
                <b style={{ color: 'var(--miel)' }}>{enCours.length} course{enCours.length > 1 ? 's' : ''} en cours</b> · touche pour voir les adresses
              </button>
            )}
            {v.statut === 'valide' && donnees.proposees.length === 0 && (
              <div className="carte"><b>Pas de course pour l’instant.</b><p className="muted">Reste disponible : une notification arrive à chaque nouvelle course.</p></div>
            )}
            <div className="grille-2">
              {donnees.proposees.map((c) => (
                <CourseProposee key={c.commande_id} c={c} occupe={occupe}
                  onAccepter={async () => { if (await agir('livreur_accepter', { p_commande: c.commande_id })) aller('encours') }} />
              ))}
            </div>
          </>
        )}

        {onglet === 'encours' && (
          <>
            <h1>En cours</h1>
            {enCours.length === 0 && <div className="carte"><b>Aucune course en cours.</b><p className="muted">Accepte une course dans l’onglet « Courses ».</p></div>}
            <div className="grille-2">
              {enCours.map((c) => <CourseEnCours key={c.commande_id} c={c} occupe={occupe} agir={agir} />)}
            </div>
          </>
        )}

        {onglet === 'gains' && (
          <>
            <h1>Mes gains</h1>
            <div className="kpis">
              <div className="kpi sombre"><div className="valeur">{euros(donnees.gains_cents)}</div><div className="nom">Total des courses livrées</div></div>
              <div className="kpi"><div className="valeur">{donnees.faites.length}</div><div className="nom">Courses livrées</div></div>
            </div>
            <p className="muted">Les gains sont réglés par BeeCook. Pour toute question, écris à contact@beecook.fr.</p>
            <ListeFaites faites={donnees.faites} />
          </>
        )}

        {onglet === 'profil' && (
          <div className="page-etroite">
            <h1>Mon profil</h1>
            <ProfilLivreur livreur={v} onFait={charger} />
            <ActiverNotifs texte="Pour recevoir les nouvelles courses près de chez toi." />
            <Installer />
            <div className="carte" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span className="muted">Envie de commander un plat ? C’est dans l’appli BeeCook, avec le même compte.</span>
              <a className="btn clair petit" href="../">Ouvrir BeeCook</a>
            </div>
            <p className="muted">Appli livreur v{__VERSION__} · {dateFr(new Date().toISOString())}</p>
          </div>
        )}
      </main>

      <nav className="nav" aria-label="Navigation">
        <div className="nav-marque">
          <img src="../logo.png" alt="" />
          <span>BeeCook</span>
          <span className="badge">Livreur</span>
        </div>
        <div className="rangee">
          {ONGLETS.map(([cle, texte, icone]) => (
            <button key={cle} className={onglet === cle ? 'actif' : ''} aria-current={onglet === cle ? 'page' : undefined} onClick={() => aller(cle)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icone}</svg>
              {texte}{cle === 'encours' && enCours.length > 0 ? ` (${enCours.length})` : ''}
            </button>
          ))}
        </div>
        <p className="nav-pied">Les courses te sont proposées avant tout coursier extérieur.</p>
      </nav>
    </div>
  )
}
