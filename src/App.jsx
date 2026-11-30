import { useEffect, useState } from 'react'
import { supabase, configManquante, schemaNonExpose, paiement } from './supabase.js'
import Auth from './Auth.jsx'
import Decouvrir from './Decouvrir.jsx'
import Commander from './Commander.jsx'
import Commandes from './Commandes.jsx'
import Cuisiner from './Cuisiner.jsx'
import Admin from './Admin.jsx'
import Cloche from './Cloche.jsx'
import Vitrine from './Vitrine.jsx'
import { NotationsEnAttente } from './Avis.jsx'
import Reglages from './Reglages.jsx'
import LiensLegaux from './LiensLegaux.jsx'
import Colis, { SuiviPublic } from './Colis.jsx'
import { lireCache, ecrireCache, erreurReseau, useEnLigne, useFileActions } from './resilience.js'

// reglages et colis ne sont pas dans la barre : on y arrive par la roue des réglages (ou une notification).
const ONGLETS = ['decouvrir', 'commandes', 'cuisiner', 'admin', 'reglages', 'colis']

// Suivi d'un colis par son destinataire (?suivi=…), avec ou sans compte.
const JETON_SUIVI = new URLSearchParams(window.location.search).get('suivi')

// L'espace livreur est une appli à part (livreur/), installée séparément.
const APPLI_LIVREUR = './livreur/'

// Page publique d'une cuisinière (?c=<lien>) : gardée pendant la connexion pour l'ouvrir ensuite.
function vitrineDemandee() {
  const c = new URLSearchParams(window.location.search).get('c')
  try {
    if (c) sessionStorage.setItem('beecook-vitrine', c)
    return c || sessionStorage.getItem('beecook-vitrine')
  } catch {
    return c
  }
}
function oublierVitrine() {
  try { sessionStorage.removeItem('beecook-vitrine') } catch { /* stockage indisponible */ }
}
if (/[?&]onglet=livrer\b/.test(window.location.search)) window.location.replace(APPLI_LIVREUR)

// Onglet demandé par un lien de notification (?onglet=commandes).
function ongletDepuisUrl(url = window.location.href) {
  try {
    const o = new URL(url).searchParams.get('onglet')
    return ONGLETS.includes(o) ? o : null
  } catch {
    return null
  }
}

/* global __VERSION__ */

const ICONES = {
  decouvrir: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  commandes: <path d="M6 3h12l1 18H5zM9 7a3 3 0 0 0 6 0" />,
  cuisiner: <path d="M6 14a4 4 0 1 1 2-7.5A4 4 0 0 1 16 6.5 4 4 0 1 1 18 14v6H6zM6 17h12" />,
  admin: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
}

function Icone({ nom }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONES[nom]}
    </svg>
  )
}

export default function App() {
  const [session, setSession] = useState(undefined)

  useEffect(() => {
    if (configManquante) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_evt, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (configManquante) {
    return (
      <main className="ecran-centre">
        <h1>Configuration manquante</h1>
        <p className="muted">Copie le fichier .env.example en .env, puis relance « npm run dev ».</p>
      </main>
    )
  }
  if (JETON_SUIVI) return <SuiviPublic jeton={JETON_SUIVI} />
  if (session === undefined) return <main className="ecran-centre"><p className="muted">Chargement…</p></main>
  if (!session) return <Visiteur />
  return <Espace user={session.user} />
}

// Sans compte : la page publique d'une cuisinière si on arrive par son lien, sinon la connexion.
function Visiteur() {
  const [slug] = useState(vitrineDemandee)
  const [connexion, setConnexion] = useState(!slug)
  if (connexion) {
    return slug
      ? <Auth intro={<><img src="./logo.png" alt="BeeCook" width="115" height="96" style={{ height: 48, alignSelf: 'flex-start' }} /><h1 style={{ marginTop: 14 }}>Connecte-toi pour commander</h1><p className="muted">Ton adresse e-mail suffit : on t’envoie un code. Tu reviens ensuite sur la page de la cuisinière.</p></>}
          bas={<button className="lien" style={{ marginTop: 'auto' }} onClick={() => setConnexion(false)}>‹ Revenir à la page de la cuisinière</button>} />
      : <Auth />
  }
  return (
    <div className="appli appli-seule">
      <header className="entete" style={{ position: 'sticky' }}>
        <div className="marque" style={{ display: 'flex' }}><img src="./logo.png" alt="" width="115" height="96" /><span>BeeCook</span></div>
        <button className="btn petit" onClick={() => setConnexion(true)}>Se connecter</button>
      </header>
      <main className="contenu" style={{ paddingBottom: 28, maxWidth: 1180, margin: '0 auto', width: '100%' }}>
        <Vitrine slug={slug} onCommander={() => setConnexion(true)} />
        <p className="muted" style={{ textAlign: 'center', marginTop: 10 }}>BeeCook : des plats faits maison, commandés la veille, près de chez toi.</p>
        <LiensLegaux />
      </main>
    </div>
  )
}

function Espace({ user }) {
  // Garde-fou : après un plantage ou une fermeture, on revient sur le même onglet (s'il date de moins de 6 h).
  const [onglet, setOnglet] = useState(() => ongletDepuisUrl() || (new URLSearchParams(window.location.search).get('paiement') ? 'commandes' : lireCache('beecook-onglet', 6) || 'decouvrir'))
  const cleProfil = `beecook-profil-${user.id}`
  const profilGarde = lireCache(cleProfil, 24 * 30) || {}
  const enLigne = useEnLigne()
  // Actions de la cuisinière faites sans réseau (remise au livreur, code du client) : renvoyées toutes seules.
  const [alerteFile, setAlerteFile] = useState('')
  const enAttente = useFileActions((a, r) => {
    if (r.error) setAlerteFile(`${a.libelle} : ${r.error.message}`)
    else if (r.data && r.data.ok === false) setAlerteFile(`${a.libelle} : ${r.data.bloque ? 'trop d’essais, contacte BeeCook.' : 'code incorrect, redemande-le au client.'}`)
  })
  const [retourPaiement, setRetourPaiement] = useState(null)
  const [retourBoutique, setRetourBoutique] = useState(null)
  const [estLivreur, setEstLivreur] = useState(!!profilGarde.livreur)
  const [plat, setPlat] = useState(null)
  const [modePrefere, setModePrefere] = useState('tous')
  const [vitrine, setVitrine] = useState(vitrineDemandee)
  const [admin, setAdmin] = useState(!!profilGarde.admin)
  const [estCuisiniere, setEstCuisiniere] = useState(!!profilGarde.cuisiniere)
  const [schemaFerme, setSchemaFerme] = useState(false)
  const [confirmation, setConfirmation] = useState(null)
  const [retourColis, setRetourColis] = useState('')
  const [nbColis, setNbColis] = useState(0)

  useEffect(() => {
    const signaler = () => supabase.rpc('touch').then(({ error }) => setSchemaFerme(schemaNonExpose(error)))
    signaler()
    // Sans réseau, on garde ce qu'on savait (on ne fait jamais disparaître l'espace cuisinière par erreur).
    const garder = (champ, valeur) => ecrireCache(cleProfil, { ...(lireCache(cleProfil, 24 * 30) || {}), [champ]: valeur })
    supabase.rpc('is_admin').then(({ data, error }) => { if (!erreurReseau(error)) { setAdmin(data === true); garder('admin', data === true) } })
    supabase.from('cuisinieres').select('user_id').eq('user_id', user.id).maybeSingle().then(({ data, error }) => { if (!erreurReseau(error)) { setEstCuisiniere(!!data); garder('cuisiniere', !!data) } })
    supabase.from('livreurs').select('user_id').eq('user_id', user.id).maybeSingle().then(({ data, error }) => { if (!erreurReseau(error)) { setEstLivreur(!!data); garder('livreur', !!data) } })
    const minuteur = setInterval(signaler, 2 * 60 * 1000)
    // Appui sur une notification alors que l'appli est déjà ouverte.
    const message = (e) => {
      if (e.data?.type !== 'ouvrir') return
      const o = ongletDepuisUrl(e.data.url)
      if (/\/livreur\//.test(e.data.url || '')) return
      if (o) aller(o)
    }
    navigator.serviceWorker?.addEventListener('message', message)
    // Retour de la page de paiement Stripe.
    const params = new URLSearchParams(window.location.search)
    const retour = params.get('paiement')
    const commande = params.get('commande')
    if (retour === 'ok' && commande) {
      setRetourPaiement('verification')
      paiement('confirmer', { commande_id: commande }).then((r) => setRetourPaiement(r?.payee ? 'payee' : 'attente'))
    } else if (retour === 'annule') {
      setRetourPaiement('annule')
    }
    // Retour du paiement d'une commande de la boutique.
    const boutique = params.get('boutique')
    const idBoutique = params.get('id')
    if (boutique === 'ok' && idBoutique) {
      setRetourBoutique('verification')
      paiement('boutique_confirmer', { boutique_id: idBoutique }).then((r) => setRetourBoutique(r?.payee ? 'payee' : 'attente'))
    } else if (boutique === 'annule') {
      setRetourBoutique('annule')
    }
    // Retour du paiement d'un envoi de colis.
    const colis = params.get('colis')
    const idColis = params.get('id')
    if (colis === 'ok' && idColis) {
      setRetourColis('Vérification du paiement…')
      paiement('colis_confirmer', { colis_id: idColis }).then((r) => setRetourColis(r?.payee
        ? 'Paiement reçu, merci ! On prévient les livreurs autour de toi. Le destinataire reçoit le suivi par e-mail.'
        : 'Paiement pas encore confirmé. Si tu as bien payé, actualise dans un instant.'))
    } else if (colis === 'annule') {
      setRetourColis('Paiement annulé : ton envoi est enregistré, tu peux le payer ou l’annuler ci-dessous.')
    }
    supabase.rpc('mes_colis').then(({ data }) => setNbColis((Array.isArray(data) ? data : []).filter((c) => ['proposee', 'acceptee', 'recuperee'].includes(c.statut)).length))
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname)
    return () => {
      clearInterval(minuteur)
      navigator.serviceWorker?.removeEventListener('message', message)
    }
  }, [user.id])

  function aller(o) {
    setPlat(null)
    setVitrine(null)
    oublierVitrine()
    setConfirmation(null)
    setRetourPaiement(null)
    setRetourBoutique(null)
    setRetourColis('')
    setOnglet(o)
    ecrireCache('beecook-onglet', o)
    window.scrollTo(0, 0)
  }

  const onglets = [['decouvrir', 'Découvrir'], ['commandes', 'Commandes'], ['cuisiner', 'Cuisiner']]
  if (admin) onglets.push(['admin', 'Admin'])

  return (
    <div className="appli">
      <header className="entete">
        <div className="marque">
          <img src="./logo.png" alt="" width="115" height="96" />
          <span>BeeCook</span>
          <span className="version">v{__VERSION__}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <Cloche user={user} onAller={(o) => (o === 'livrer' ? window.location.assign(APPLI_LIVREUR) : aller(ONGLETS.includes(o) ? o : 'commandes'))} />
          <button className={`btn clair petit bouton-reglages ${onglet === 'reglages' || onglet === 'colis' ? 'actif' : ''}`} onClick={() => aller('reglages')} aria-label="Réglages">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
            </svg>
          </button>
        </div>
      </header>

      <main className="contenu">
        {!enLigne && <div className="bandeau hors-ligne" role="status"><b>Pas de connexion.</b> Tu vois les dernières infos enregistrées (ton code de remise aussi). Tout reprend tout seul dès que le réseau revient.</div>}
        {enAttente.length > 0 && (
          <div className="bandeau info" role="status"><b>{enAttente.length} action{enAttente.length > 1 ? 's' : ''} en attente de réseau</b>, envoyée{enAttente.length > 1 ? 's' : ''} toute{enAttente.length > 1 ? 's' : ''} seule{enAttente.length > 1 ? 's' : ''} dès qu’il revient :
            {enAttente.map((a) => <div key={a.id}>· {a.libelle}</div>)}
          </div>
        )}
        {alerteFile && <button className="bandeau alerte" style={{ border: 0, textAlign: 'start', width: '100%' }} onClick={() => setAlerteFile('')}>{alerteFile}</button>}
        {schemaFerme && (
          <div className="bandeau alerte">
            <b>Réglage Supabase à faire :</b> ajoute le schéma « beecook » aux schémas exposés de l’API (projet covoitgo), sinon l’appli ne peut pas lire ses données.
          </div>
        )}
        {retourPaiement && onglet === 'commandes' && (
          <div className={`bandeau ${retourPaiement === 'annule' || retourPaiement === 'attente' ? 'alerte' : 'info'}`}>
            {retourPaiement === 'verification' && 'Vérification du paiement…'}
            {retourPaiement === 'payee' && <><b>Paiement reçu, merci !</b> La cuisinière est prévenue. L’adresse de retrait ou le suivi de livraison est dans ta commande.</>}
            {retourPaiement === 'attente' && 'Paiement pas encore confirmé. Si tu as bien payé, actualise dans un instant.'}
            {retourPaiement === 'annule' && 'Paiement annulé : ta commande reste en attente. Tu peux la payer ou l’annuler ci-dessous.'}
          </div>
        )}
        {confirmation && (
          <div className="bandeau info">
            <b>Commande enregistrée.</b> {confirmation === 'livraison' ? 'On cherche ton livreur : le suivi s’affiche dans ta commande.' : 'L’adresse de retrait est dans ta commande ; touche 💬 pour convenir de l’heure.'}
          </div>
        )}
        {onglet === 'decouvrir' && !plat && !vitrine && (
          <Decouvrir
            onCommander={(p, mode) => { setPlat(p); setModePrefere(mode || 'tous'); setConfirmation(null); window.scrollTo(0, 0) }}
            onCuisiniere={(slug) => { if (slug) { setVitrine(slug); window.scrollTo(0, 0) } }}
            estLivreur={estLivreur} onLivrer={() => window.location.assign(APPLI_LIVREUR)} />
        )}
        {onglet === 'decouvrir' && !plat && vitrine && (
          <Vitrine slug={vitrine} onCommander={(p) => { setPlat(p); setConfirmation(null); window.scrollTo(0, 0) }}
            onRetour={() => { setVitrine(null); oublierVitrine(); window.scrollTo(0, 0) }} />
        )}
        {onglet === 'decouvrir' && plat && (
          <Commander plat={plat} user={user} modeInitial={modePrefere} retourTexte={vitrine ? 'Retour à la cuisinière' : 'Retour aux plats'}
            onVoirCuisiniere={(slug) => { setPlat(null); setVitrine(slug) }} onRetour={() => setPlat(null)} onFait={(mode) => { setPlat(null); setVitrine(null); oublierVitrine(); setConfirmation(mode || 'retrait'); setOnglet('commandes') }} />
        )}
        {onglet === 'commandes' && <Commandes key={retourPaiement || "c"} user={user} estCuisiniere={estCuisiniere} />}
        {onglet === 'cuisiner' && <Cuisiner key={retourBoutique || 'c'} user={user} retourBoutique={retourBoutique} onProfilChange={(p) => setEstCuisiniere(!!p)} />}
        {onglet === 'admin' && admin && <Admin />}
        {onglet === 'reglages' && <Reglages user={user} nbColis={nbColis} estLivreur={estLivreur} onColis={() => aller('colis')} />}
        {onglet === 'colis' && <Colis retour={retourColis} onRetour={() => aller('reglages')} />}
      </main>
      <NotationsEnAttente actif={!plat} />

      <nav className="nav" aria-label="Navigation">
        <div className="nav-marque">
          <img src="./logo.png" alt="" width="115" height="96" />
          <span>BeeCook</span>
          <span className="version">v{__VERSION__}</span>
        </div>
        <div className="rangee">
          {onglets.map(([cle, texte]) => (
            <button key={cle} className={onglet === cle ? 'actif' : ''} aria-current={onglet === cle ? 'page' : undefined} onClick={() => aller(cle)}>
              <Icone nom={cle} />
              {texte}
            </button>
          ))}
        </div>
        <p className="nav-pied">Plats faits maison, commandés la veille, près de chez toi.</p>
      </nav>
    </div>
  )
}
