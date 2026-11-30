import { useEffect, useState } from 'react'
import { supabase, configManquante, euros, dateFr } from './supabase.js'
import Auth from './Auth.jsx'
import Cloche from './Cloche.jsx'
import Installer from './Installer.jsx'
import ActiverNotifs from './ActiverNotifs.jsx'
import { useCourses, CourseProposee, CourseEnCours, ListeFaites } from './Livrer.jsx'
import DossierLivreur, { ETAPES, MANQUE_ETAPE, etapeAReprendre } from './DossierLivreur.jsx'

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

// Retour de la page Stripe (compte de paiement) : on rouvre le dossier à l'étape paiement.
const RETOUR_STRIPE = new URLSearchParams(window.location.search).get('versement')
if (RETOUR_STRIPE) window.history.replaceState(null, '', window.location.pathname)

function Cadre({ children }) {
  return (
    <div className="appli appli-seule cadre-dossier">
      <header className="entete">
        <div className="marque" style={{ display: 'flex' }}><img src="../logo.png" alt="" /><span>BeeCook</span><span className="badge">Livreur</span></div>
        <button className="btn clair petit" onClick={() => supabase.auth.signOut()}>Déconnexion</button>
      </header>
      <main className="contenu" style={{ paddingBottom: 28 }}>
        <div className="page-etroite">{children}</div>
      </main>
    </div>
  )
}

function Espace({ user }) {
  const { donnees, charger, agir, occupe, erreur } = useCourses()
  const [onglet, setOnglet] = useState('courses')
  // dossier : étape ouverte du dossier ; pause : dossier enregistré pour plus tard ; premiersPas : installation et notifications.
  const [dossier, setDossier] = useState(RETOUR_STRIPE ? 'paiement' : null)
  const [pause, setPause] = useState(false)
  const [premiersPas, setPremiersPas] = useState(false)

  useEffect(() => {
    const message = (e) => { if (e.data?.type === 'ouvrir') { charger(); setOnglet('encours') } }
    navigator.serviceWorker?.addEventListener('message', message)
    return () => navigator.serviceWorker?.removeEventListener('message', message)
  }, [])

  function aller(o) {
    setOnglet(o)
    window.scrollTo(0, 0)
  }

  // À la première ouverture, un dossier pas encore envoyé s'ouvre tout de suite.
  useEffect(() => {
    if (donnees !== undefined && (!donnees || donnees.livreur.statut === 'incomplet') && !pause && !dossier) setDossier('reprendre')
  }, [donnees === undefined])

  if (donnees === undefined) return <main className="ecran-centre"><p className="muted">Chargement…</p></main>

  const incomplet = !donnees || donnees.livreur.statut === 'incomplet'

  // Juste après l'envoi : installer l'appli et activer les notifications.
  if (premiersPas) {
    return (
      <Cadre>
        <div className="dossier-etape">
          <h1>Dernière chose</h1>
          <p className="muted" style={{ fontSize: 13 }}>Installe l’appli livreur et active les notifications : dès que ton profil est validé, tu es prévenu de chaque course près de chez toi.</p>
          <Installer toujours />
          <ActiverNotifs texte="Pour recevoir les nouvelles courses près de chez toi." toujours />
          <button className="btn large" onClick={() => { setPremiersPas(false); window.scrollTo(0, 0) }}>C’est noté</button>
        </div>
      </Cadre>
    )
  }

  // Dossier ouvert (à remplir ou à modifier) : il reste ouvert jusqu'à ce que le livreur le ferme.
  if (dossier || (incomplet && !pause)) {
    return (
      <Cadre>
        <DossierLivreur
          key={dossier || 'reprendre'}
          livreur={donnees?.livreur} manques={donnees?.manques} compte={donnees?.compte} userId={user.id}
          depart={dossier && dossier !== 'reprendre' ? dossier : undefined}
          onRecharger={charger}
          onTermine={async (raison) => {
            const { data } = await supabase.rpc('livreur_courses')
            if (raison === 'envoye') setPremiersPas(true)
            else if (!data || data.livreur.statut === 'incomplet') setPause(true)
            setDossier(null)
            charger()
            window.scrollTo(0, 0)
          }} />
      </Cadre>
    )
  }

  // Dossier mis de côté : il reprend où il en était.
  if (incomplet) {
    const faites = ETAPES.length - 1 - new Set((donnees?.manques || []).map((m) => MANQUE_ETAPE[m])).size
    return (
      <Cadre>
        <div className="dossier-etape">
          <h1>Ton dossier est enregistré</h1>
          <p className="muted" style={{ fontSize: 13 }}>Reprends quand tu veux, là où tu t’es arrêté. Tant qu’il n’est pas envoyé, tu ne peux pas encore accepter de courses.</p>
          {donnees && <div className="dossier-progression"><div className="barre"><div style={{ width: `${Math.max(8, (Math.max(0, faites) / (ETAPES.length - 1)) * 100)}%` }} /></div></div>}
          <button className="btn large" onClick={() => { setPause(false); setDossier('reprendre') }}>Reprendre mon dossier</button>
        </div>
      </Cadre>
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
          <div className="bandeau info"><b>Profil en vérification ✓</b> L’équipe BeeCook revient vers toi au plus vite. Tu pourras ensuite accepter des courses.</div>
        )}
        {donnees.manques.length > 0 && v.statut !== 'incomplet' && (
          <button className="bandeau alerte" style={{ border: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => setDossier(etapeAReprendre(donnees.manques))}>
            <b>Complète ton dossier</b> · il manque encore {donnees.manques.length} élément{donnees.manques.length > 1 ? 's' : ''}. Touche pour continuer.
          </button>
        )}
        {!donnees.compte && v.statut === 'valide' && (
          <button className="bandeau alerte" style={{ border: 0, textAlign: 'left', cursor: 'pointer' }} onClick={() => setDossier('paiement')}>
            <b>Ouvre ton compte de paiement</b> pour recevoir l’argent de tes courses.
          </button>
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
            <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <b>{v.nom}</b>
              <span className="muted">{v.telephone} · {v.ville}</span>
              <span className="muted">Villes : {(v.villes || []).map((x) => x.nom).join(', ') || 'à choisir'}</span>
              <span className="muted">{{ velo: 'Vélo', scooter: 'Scooter', voiture: 'Voiture', pied: 'À pied' }[v.vehicule]}{v.immatriculation ? ` · ${v.immatriculation}` : ''}</span>
              <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                <button className="btn petit" onClick={() => setDossier('envoi')}>Voir mon dossier</button>
                <button className="btn clair petit" onClick={() => setDossier('villes')}>Mes villes</button>
                <button className="btn clair petit" onClick={() => setDossier('paiement')}>{donnees.compte ? 'Compte de paiement' : 'Ouvrir mon compte de paiement'}</button>
              </div>
            </div>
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
