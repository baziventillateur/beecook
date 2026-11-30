import { useEffect, useState } from 'react'
import { supabase, configManquante, messageErreur } from './supabase.js'
import { RACINE } from './chemins.js'
import Auth from './Auth.jsx'
import LiensLegaux from './LiensLegaux.jsx'
import { Inscription } from './Cuisiner.jsx'
import { pushPossible, pushActif, activerPush } from './push.js'

function lire(cle) {
  try { return localStorage.getItem(cle) } catch { return null }
}
function effacer(cle) {
  try { localStorage.removeItem(cle) } catch { /* stockage indisponible */ }
}

const estInstallee = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
const estIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent)

function lienParrainage(code) {
  return `${window.location.origin}${window.location.pathname}?p=${code}`
}

function Offre() {
  return (
    <div className="bandeau sombre" style={{ padding: '10px 12px' }}>
      <div style={{ color: 'var(--miel)', fontWeight: 800, fontSize: 13 }}>Offre de lancement · −50 % sur ton premier plat</div>
      <div style={{ marginTop: 3 }}>Inscris-toi, puis invite tes proches : dès que 3 d’entre eux sont inscrits avec ton lien, ton premier plat est à moitié prix.</div>
    </div>
  )
}

// Page d'accueil avant connexion : présentation, offre, e-mail.
function Accueil() {
  const intro = (
    <>
      <img src={`${RACINE}logo.png`} alt="BeeCook" width="115" height="96" style={{ height: 64, alignSelf: 'flex-start', filter: 'drop-shadow(0 6px 8px rgba(10,10,14,.3))' }} />
      <span className="badge" style={{ alignSelf: 'flex-start', marginTop: 10 }}>Bientôt près de chez toi</span>
      <h1 style={{ fontSize: 24 }}>BeeCook ouvre bientôt. Sois parmi les premiers.</h1>
      <p className="muted" style={{ fontSize: 13 }}>Des plats faits maison, préparés par des cuisinières de ton quartier.</p>
      <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
        <div>🍲 <b>Du vrai fait maison</b>, cuisiné le jour même.</div>
        <div>📅 <b>Tu commandes la veille</b> : la cuisinière prépare juste ce qu’il faut, sans gaspillage.</div>
        <div>✅ <b>Cuisinières vérifiées</b>, charte d’hygiène signée et allergènes indiqués.</div>
      </div>
      <Offre />
      {lire('beecook-parrain') && <p className="muted">Tu as été invité(e) par un proche : inscris-toi pour l’aider à gagner sa réduction.</p>}
    </>
  )
  const bas = (
    <p className="muted" style={{ marginTop: 'auto', fontSize: 11 }}>
      Offre valable une fois par personne, sur la première commande après l’ouverture. Ton e-mail sert uniquement à ton compte BeeCook et aux nouvelles de l’ouverture.
    </p>
  )
  return <Auth intro={intro} bouton="M’inscrire pour l’ouverture" bas={bas} />
}

function Etapes({ total, actuelle }) {
  return (
    <div className="etapes">
      {Array.from({ length: total }, (_, i) => <div key={i} className={i <= actuelle ? 'fait' : ''} />)}
    </div>
  )
}

function Explication({ onSuite }) {
  return (
    <>
      <h1>Bienvenue sur BeeCook !</h1>
      <p className="muted">Voici comment ça marche, en trois temps.</p>
      {[
        ['1', 'Les cuisinières publient leurs plats', 'Chacune propose ses spécialités, avec photo, ingrédients et allergènes.'],
        ['2', 'Tu commandes la veille', 'Elle cuisine seulement les portions commandées : rien ne se perd.'],
        ['3', 'Tu récupères ton plat', 'Chez la cuisinière, à l’heure convenue par message. La livraison arrive ensuite.'],
      ].map(([n, titre, texte]) => (
        <div key={n} className="carte" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <span style={{ width: 26, height: 26, borderRadius: 13, background: 'var(--miel)', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{n}</span>
          <div><b>{titre}</b><div className="muted">{texte}</div></div>
        </div>
      ))}
      <button className="btn large" onClick={onSuite}>Continuer</button>
    </>
  )
}

function ChoixProfil({ onChoisi }) {
  const [choix, setChoix] = useState(null)
  const [occupe, setOccupe] = useState(false)
  const [erreur, setErreur] = useState('')

  async function valider() {
    setOccupe(true)
    setErreur('')
    const { data, error } = await supabase.rpc('rejoindre_liste', { p_profil: choix, p_parrain: lire('beecook-parrain') })
    setOccupe(false)
    if (error) return setErreur(messageErreur(error))
    effacer('beecook-parrain')
    onChoisi(data)
  }

  const options = [
    ['client', '🍽️', 'Je veux manger', 'Commander des plats faits maison près de chez moi.'],
    ['cuisiniere', '👩‍🍳', 'Je veux cuisiner', 'Proposer mes plats et gagner un revenu.'],
    ['les_deux', '🤝', 'Les deux', 'Cuisiner certains jours, commander d’autres jours.'],
  ]
  return (
    <>
      <h1>Tu viens plutôt pour…</h1>
      <p className="muted">On te préviendra de l’ouverture avec ce qui t’intéresse.</p>
      {options.map(([v, icone, titre, texte]) => (
        <label key={v} className={`choix ${choix === v ? 'actif' : ''}`}>
          <input type="radio" name="profil" checked={choix === v} onChange={() => setChoix(v)} />
          <div><b>{icone} {titre}</b><div className="muted" style={{ color: 'inherit' }}>{texte}</div></div>
        </label>
      ))}
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      <button className="btn large" disabled={!choix || occupe} onClick={valider}>{occupe ? 'Inscription…' : 'Valider'}</button>
    </>
  )
}

function ProfilCuisiniere({ user, onSuite }) {
  const [existe, setExiste] = useState(null)
  useEffect(() => {
    supabase.from('cuisinieres').select('user_id').eq('user_id', user.id).maybeSingle().then(({ data }) => {
      if (data) onSuite()
      else setExiste(false)
    })
  }, [user.id])
  if (existe === null) return <p className="muted">Chargement…</p>
  return (
    <>
      <div className="bandeau info">Prépare déjà ton profil de cuisinière : on le vérifie avant l’ouverture, pour que tu sois prête le jour J.</div>
      <Inscription user={user} onFait={onSuite} />
      <button className="lien" style={{ alignSelf: 'center' }} onClick={onSuite}>Je le ferai plus tard</button>
    </>
  )
}

function Installation({ onSuite }) {
  const [invite, setInvite] = useState(() => window.__beecookInvite || null)
  const [fait, setFait] = useState(estInstallee())

  useEffect(() => {
    const capter = (e) => { e.preventDefault(); window.__beecookInvite = e; setInvite(e) }
    window.addEventListener('beforeinstallprompt', capter)
    return () => window.removeEventListener('beforeinstallprompt', capter)
  }, [])

  async function installer() {
    invite.prompt()
    const { outcome } = await invite.userChoice
    if (outcome === 'accepted') setFait(true)
    window.__beecookInvite = null
    setInvite(null)
  }

  return (
    <>
      <h1>Installe BeeCook sur ton téléphone</h1>
      <p className="muted">Une icône sur ton écran d’accueil, comme une appli : tu seras prêt(e) le jour de l’ouverture.</p>
      <div className="carte" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <img src={`${RACINE}icon-192.png`} alt="" style={{ width: 48, height: 48, borderRadius: 12, boxShadow: '0 4px 10px rgba(10,10,14,.18)' }} />
        <div style={{ fontSize: 12 }}>
          {fait && <b>C’est installé 👍</b>}
          {!fait && invite && <button className="btn" onClick={installer}>Installer l’appli</button>}
          {!fait && !invite && estIos() && <>Sur iPhone : touche <b>Partager</b> (le carré avec une flèche), puis <b>« Sur l’écran d’accueil »</b>.</>}
          {!fait && !invite && !estIos() && <>Ouvre le menu du navigateur (⋮), puis <b>« Installer l’application »</b> ou <b>« Ajouter à l’écran d’accueil »</b>.</>}
        </div>
      </div>
      <button className="btn large" onClick={onSuite}>Continuer</button>
    </>
  )
}

function Notifications({ onSuite }) {
  const [etat, setEtat] = useState('verif')
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    if (!pushPossible()) return setEtat('impossible')
    pushActif().then((oui) => setEtat(oui ? 'actif' : 'proposer'))
  }, [])

  async function activer() {
    setEtat('encours')
    setErreur('')
    try {
      await activerPush()
      setEtat('actif')
    } catch (e) {
      setErreur(e.message)
      setEtat('proposer')
    }
  }

  return (
    <>
      <h1>Sois prévenu(e) de l’ouverture</h1>
      <p className="muted">Une notification le jour J, puis quand ta commande est prête. Pas de spam.</p>
      <div className="carte" style={{ fontSize: 13 }}>
        {etat === 'actif' && <b>Notifications activées 🔔</b>}
        {etat === 'impossible' && <span>Ce navigateur ne gère pas les notifications. {estIos() ? 'Sur iPhone, installe d’abord l’appli (étape précédente), puis rouvre-la.' : ''}</span>}
        {(etat === 'proposer' || etat === 'encours') && (
          <button className="btn" disabled={etat === 'encours'} onClick={activer}>{etat === 'encours' ? 'Activation…' : 'Activer les notifications'}</button>
        )}
        {erreur && <div style={{ color: '#7c2d12', marginTop: 6, fontSize: 12 }}>{erreur}</div>}
      </div>
      <button className={`btn large ${etat === 'actif' ? '' : 'clair'}`} onClick={onSuite}>{etat === 'actif' ? 'Continuer' : 'Plus tard'}</button>
    </>
  )
}

// Partage du lien personnel et avancement vers la récompense.
function Parrainage({ infos, onActualiser }) {
  const [copie, setCopie] = useState(false)
  const lien = lienParrainage(infos.code)
  const texte = `Je me suis inscrit(e) sur BeeCook : des plats faits maison par des cuisinières près de chez nous. Inscris-toi pour l’ouverture avec mon lien : ${lien}`
  const n = Math.min(infos.filleuls || 0, infos.seuil)

  async function partager() {
    try { await navigator.share({ title: 'BeeCook ouvre bientôt', text: texte }) } catch { /* partage annulé */ }
  }
  async function copier() {
    try {
      await navigator.clipboard.writeText(lien)
      setCopie(true)
      setTimeout(() => setCopie(false), 2000)
    } catch { /* presse-papiers indisponible */ }
  }

  return (
    <>
      {infos.recompense_at ? (
        <div className="bandeau info" style={{ fontSize: 13 }}><b>Bravo, tu as gagné −50 % sur ton premier plat !</b> Il sera appliqué à ta première commande après l’ouverture.</div>
      ) : (
        <Offre />
      )}
      <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <b>Tes proches inscrits</b>
          <button className="lien" onClick={onActualiser}>Actualiser</button>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {Array.from({ length: infos.seuil }, (_, i) => (
            <div key={i} style={{ flex: 1, height: 30, borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, background: i < n ? 'var(--miel)' : 'var(--creme)', border: '1.5px solid var(--noir)' }}>
              {i < n ? '✓' : i + 1}
            </div>
          ))}
        </div>
        <div className="muted">{n} sur {infos.seuil}{infos.filleuls > infos.seuil ? ` (et ${infos.filleuls - infos.seuil} de plus, merci !)` : ''}</div>
      </div>
      <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <b>Envoie ton lien à 3 proches</b>
        <div className="muted" style={{ wordBreak: 'break-all' }}>{lien}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {navigator.share && <button className="btn petit" onClick={partager}>Partager</button>}
          <a className="btn petit miel" style={{ textDecoration: 'none' }} href={`https://wa.me/?text=${encodeURIComponent(texte)}`} target="_blank" rel="noreferrer">WhatsApp</a>
          <a className="btn petit clair" style={{ textDecoration: 'none' }} href={`sms:?&body=${encodeURIComponent(texte)}`}>SMS</a>
          <a className="btn petit clair" style={{ textDecoration: 'none' }} href={`mailto:?subject=${encodeURIComponent('BeeCook ouvre bientôt')}&body=${encodeURIComponent(texte)}`}>E-mail</a>
          <button className="btn petit clair" onClick={copier}>{copie ? 'Copié ✓' : 'Copier le lien'}</button>
        </div>
      </div>
    </>
  )
}

function Parcours({ user }) {
  const [infos, setInfos] = useState(undefined)
  const [etape, setEtape] = useState(null)
  const [erreur, setErreur] = useState('')

  async function charger() {
    const { data, error } = await supabase.rpc('mon_parrainage')
    if (error) return setErreur(messageErreur(error))
    setInfos(data)
    return data
  }

  useEffect(() => {
    supabase.rpc('touch')
    charger().then((d) => {
      if (d === undefined) return
      if (d?.onboarding_fini_at) setEtape('fin')
      else if (d?.liste_attente_at) setEtape('installer')
      else setEtape('explication')
    })
  }, [user.id])

  const cuisine = infos?.profil === 'cuisiniere' || infos?.profil === 'les_deux'
  const ordre = ['explication', 'profil', ...(cuisine ? ['cuisiniere'] : []), 'installer', 'notifications', 'partage']
  const suivante = () => setEtape(ordre[ordre.indexOf(etape) + 1] || 'partage')

  async function terminer() {
    await supabase.rpc('onboarding_fini')
    await charger()
    setEtape('fin')
  }

  if (erreur) return <div className="bandeau alerte">{erreur}</div>
  if (infos === undefined || !etape) return <p className="muted">Chargement…</p>

  return (
    <>
      {etape !== 'fin' && <Etapes total={ordre.length} actuelle={ordre.indexOf(etape)} />}
      {etape === 'explication' && <Explication onSuite={suivante} />}
      {etape === 'profil' && <ChoixProfil onChoisi={(d) => { setInfos(d); setEtape(d.profil === 'client' ? 'installer' : 'cuisiniere') }} />}
      {etape === 'cuisiniere' && <ProfilCuisiniere user={user} onSuite={suivante} />}
      {etape === 'installer' && <Installation onSuite={suivante} />}
      {etape === 'notifications' && <Notifications onSuite={suivante} />}
      {etape === 'partage' && infos?.code && (
        <>
          <h1>Dernière étape : invite 3 proches</h1>
          <p className="muted">Ils reçoivent ton lien, s’inscrivent pour l’ouverture, et toi tu gagnes −50 % sur ton premier plat.</p>
          <Parrainage infos={infos} onActualiser={charger} />
          <button className="btn large" onClick={terminer}>Terminer</button>
        </>
      )}
      {etape === 'fin' && infos?.code && (
        <>
          <div className="bandeau info" style={{ fontSize: 13 }}>
            <b>Tu es sur la liste de lancement ✓</b>
            <div>On te prévient dès l’ouverture de BeeCook près de chez toi.</div>
          </div>
          <Parrainage infos={infos} onActualiser={charger} />
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
            <button className="lien" onClick={() => setEtape('installer')}>Installer l’appli / notifications</button>
            <button className="lien" onClick={() => setEtape('profil')}>Changer de profil</button>
          </div>
          <LiensLegaux />
        </>
      )}
    </>
  )
}

export default function Lancement() {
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

  return (
    <div className="appli">
      <header className="entete">
        <div className="marque"><img src={`${RACINE}logo.png`} alt="" width="115" height="96" /><span>BeeCook</span></div>
        <button className="btn clair petit" onClick={() => supabase.auth.signOut()}>Déconnexion</button>
      </header>
      <main className="contenu" style={{ paddingBottom: 28 }}>
        <Parcours user={session.user} />
      </main>
    </div>
  )
}
