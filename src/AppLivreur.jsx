import { useEffect, useState } from 'react'
import { supabase, configManquante } from './supabase.js'
import Cloche from './Cloche.jsx'
import Installer from './Installer.jsx'
import LiensLegaux from './LiensLegaux.jsx'
import ActiverNotifs from './ActiverNotifs.jsx'
import { useCourses, CourseProposee, CourseEnCours, ListeFaites, ColisPropose, ColisEnCours, VerificationCourse } from './Livrer.jsx'
import DossierLivreur, { ecranAReprendre, avancement } from './DossierLivreur.jsx'
import AccueilLivreur from './AccueilLivreur.jsx'
import { FournisseurLangue, useLangue, ChoixLangue } from './langue.jsx'
import Icone from './IconesLivreur.jsx'
import { usePartagePosition, usePositionActif } from './direct.js'
import { pushPossible, pushActif, activerPush } from './push.js'
import { useEnLigne, useFileActions } from './resilience.js'

/* global __VERSION__ */

// Appli livreur BeeCook : installée à part (livreur/), mêmes comptes et même base que l'appli principale.
// Elle s'affiche dans la langue du téléphone (français, anglais, arabe, espagnol, portugais).
export default function AppLivreur() {
  return (
    <FournisseurLangue>
      <Racine />
    </FournisseurLangue>
  )
}

function Racine() {
  const { t } = useLangue()
  const [session, setSession] = useState(undefined)
  useEffect(() => {
    if (configManquante) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_evt, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  if (configManquante) return <main className="ecran-centre"><h1>Configuration manquante</h1></main>
  if (session === undefined) return <main className="ecran-centre"><p className="muted">{t('chargement')}</p></main>
  if (!session) return <AccueilLivreur />
  return <Espace user={session.user} />
}

const ONGLETS = [
  ['courses', 'onglet_courses', 'calendrier'],
  ['encours', 'onglet_encours', 'scooter'],
  ['gains', 'onglet_gains', 'euro'],
  ['profil', 'onglet_profil', 'personne'],
]

// Retour de la page Stripe (compte de paiement) : on rouvre le dossier à l'écran paiement.
const RETOUR_STRIPE = new URLSearchParams(window.location.search).get('versement')
if (RETOUR_STRIPE) window.history.replaceState(null, '', window.location.pathname)

function Deconnexion() {
  const { t } = useLangue()
  return <button className="btn clair petit" onClick={() => supabase.auth.signOut()}>{t('deconnexion')}</button>
}

function Cadre({ children }) {
  const { t } = useLangue()
  return (
    <div className="appli appli-seule cadre-dossier">
      <header className="entete">
        <div className="marque" style={{ display: 'flex' }}><img src="../logo.png" alt="" width="115" height="96" /><span>BeeCook</span><span className="badge">{t('livreur')}</span></div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <ChoixLangue />
          <Deconnexion />
        </div>
      </header>
      <main className="contenu" style={{ paddingBottom: 28 }}>
        <div className="page-etroite">{children}</div>
      </main>
    </div>
  )
}

function Espace({ user }) {
  const { t, euros, date } = useLangue()
  const { donnees, charger, agir, accepter, horsLigne, occupe, erreur, info, setInfo } = useCourses(user.id)
  const enLigne = useEnLigne()
  const [verif, setVerif] = useState(null)
  const [bravo, setBravo] = useState(null)
  const [alerte, setAlerte] = useState('')
  // Garde-fou : après un plantage ou une fermeture, on revient sur le même onglet (et sur « En cours » s'il y a une course).
  const [onglet, setOnglet] = useState(() => {
    try { return sessionStorage.getItem('beecook-livreur-onglet') || null } catch { return null }
  })
  // Actions faites sans réseau, renvoyées toutes seules : on montre le résultat quand il arrive.
  const enAttente = useFileActions((a, r) => {
    if (a.params?.p_etape === 'livree') {
      if (r.data?.ok) livre(r.data.gain_cents ?? 0)
      else if (r.data && !r.data.ok) setAlerte(r.data.bloque ? t('code_bloque') : t('code_faux_plus_tard'))
      else if (r.error) setAlerte(r.error.message)
    } else if (r.error) setAlerte(r.error.message)
    setInfo('')
    charger()
  })
  // dossier : écran ouvert du dossier ; pause : dossier mis de côté ; premiersPas : installation et notifications.
  const [dossier, setDossier] = useState(RETOUR_STRIPE ? 'paiement' : null)
  const [pause, setPause] = useState(false)
  const [premiersPas, setPremiersPas] = useState(false)
  // Pendant une course (repas ou colis), la position est partagée avec le client ; sinon, rien n'est envoyé.
  const enCoursNb = donnees ? donnees.miennes.filter((c) => ['acceptee', 'recuperee'].includes(c.statut)).length + (donnees.colis?.miens?.length || 0) : 0
  const partage = usePartagePosition(enCoursNb > 0)
  // Actif sans course : position approximative envoyée de temps en temps, pour recevoir d'abord les courses proches.
  usePositionActif(!!donnees?.livreur?.disponible && donnees?.livreur?.statut === 'valide' && enCoursNb === 0)

  // Accepter : écran « on vérifie », puis « c'est pour toi » ou « trop tard ».
  async function prendre(nom, params) {
    setVerif({ etat: 'verif' })
    const r = await accepter(nom, params)
    setVerif(r)
  }
  function finVerif() {
    const ok = verif?.etat === 'ok'
    setVerif(null)
    if (ok) { charger(); aller('encours') }
  }
  // Livraison terminée : on le félicite et il revient sur « disponible ».
  function livre(gain) {
    setBravo(gain)
    charger()
    aller('courses')
    setTimeout(() => setBravo(null), 7000)
  }

  useEffect(() => {
    const message = (e) => { if (e.data?.type === 'ouvrir') { charger(); setOnglet('encours') } }
    navigator.serviceWorker?.addEventListener('message', message)
    return () => navigator.serviceWorker?.removeEventListener('message', message)
  }, [])

  // À la première ouverture, un dossier pas encore envoyé s'ouvre tout de suite.
  useEffect(() => {
    if (donnees !== undefined && (!donnees || donnees.livreur.statut === 'incomplet') && !pause && !dossier) setDossier('reprendre')
  }, [donnees === undefined])

  function aller(o) {
    setOnglet(o)
    try { sessionStorage.setItem('beecook-livreur-onglet', o) } catch { /* stockage bloqué */ }
    window.scrollTo(0, 0)
  }
  // Première ouverture (ou retour après un plantage) : directement sur la course en cours s'il y en a une.
  useEffect(() => {
    if (onglet === null && donnees !== undefined) setOnglet(enCoursNb > 0 ? 'encours' : 'courses')
  }, [donnees === undefined, onglet])

  const textesInstaller = { deja: t('installee'), ailleurs: t('installer_ailleurs'), titre: t('installer_titre'), android: t('installer_android'), ios: t('installer_ios'), bouton: t('installer') }
  const textesNotifs = { actives: t('notifs_actives'), impossible: t('notifs_impossible'), titre: t('notifs_titre'), bouton: t('activer') }

  if (donnees === undefined) {
    return (
      <main className="ecran-centre">
        {horsLigne || !enLigne
          ? <div className="carte" style={{ maxWidth: 340, textAlign: 'center' }}><b>{t('hors_ligne_titre')}</b><p className="muted">{t('hors_ligne_premier')}</p></div>
          : <p className="muted">{erreur || t('chargement')}</p>}
      </main>
    )
  }

  const incomplet = !donnees || donnees.livreur.statut === 'incomplet'

  // Juste après l'envoi : installer l'appli et activer les notifications.
  if (premiersPas) {
    return (
      <Cadre>
        <div className="dossier-ecran">
          <h1>{t('premiers_pas_titre')}</h1>
          <p className="dossier-aide">{t('premiers_pas_texte')}</p>
          <Installer toujours textes={textesInstaller} />
          <ActiverNotifs texte={t('notifs_texte')} toujours textes={textesNotifs} />
          <button className="btn large bouton-geant" onClick={() => { setPremiersPas(false); window.scrollTo(0, 0) }}>{t('c_est_note')}</button>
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
          livreur={donnees?.livreur} compte={donnees?.compte} userId={user.id}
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
    const fait = Math.round(avancement(donnees?.livreur) * 100)
    return (
      <Cadre>
        <div className="dossier-ecran">
          <h1>{t('pause_titre')}</h1>
          <p className="dossier-aide">{t('pause_texte')}</p>
          <div className="pause-progression">
            <div className="parcours-rail"><div className="parcours-rempli" style={{ width: `${Math.max(6, fait)}%` }} /></div>
            <b>{fait} %</b>
          </div>
          <button className="btn large bouton-geant" onClick={() => { setPause(false); setDossier('reprendre') }}>{t('reprendre_dossier')}</button>
        </div>
      </Cadre>
    )
  }

  const v = donnees.livreur
  const colis = donnees.colis || { proposes: [], miens: [], faits: [], gains_cents: 0 }
  const enCours = [...donnees.miennes, ...colis.miens]
  // Repas et colis livrés, dans la même liste (du plus récent au plus ancien).
  const faites = [...donnees.faites, ...colis.faits.map((k) => ({
    commande_id: k.id, date_livraison: String(k.livree_at).slice(0, 10), livree_at: k.livree_at,
    remuneration_cents: k.remuneration_cents, ville: k.dest_ville, plat: t(`colis_${k.taille}`), paye: k.paye,
  }))].sort((a, b) => String(b.livree_at).localeCompare(String(a.livree_at)))
  const vehicules = { velo: t('velo'), scooter: t('scooter'), voiture: t('voiture'), pied: t('a_pied') }

  return (
    <div className="appli">
      <header className="entete">
        <div className="marque">
          <img src="../logo.png" alt="" width="115" height="96" />
          <span>BeeCook</span>
          <span className="badge">{t('livreur')}</span>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <ChoixLangue />
          <Cloche user={user} textes={{ titre: t('notifications'), vide: t('notifications_vide'), reduire: t('reduire'), tout: t('tout_voir') }}
            onAller={(o) => { if (o === 'livrer') aller('encours'); else window.location.assign(`../?onglet=${o}`) }} />
        </div>
      </header>

      <main className="contenu">
        {(horsLigne || !enLigne) && <div className="bandeau hors-ligne" role="status"><b>{t('hors_ligne_titre')}</b> {t('hors_ligne')}</div>}
        {enAttente.length > 0 && (
          <div className="bandeau info" role="status">
            <b>{t('actions_attente', { n: enAttente.length })}</b>
            {enAttente.map((a) => <div key={a.id} className="muted">· {a.libelle}</div>)}
          </div>
        )}
        {info === 'attente' && enAttente.length === 0 && <div className="bandeau info">{t('action_gardee')}</div>}
        {alerte && <button className="bandeau alerte" style={{ border: 0, textAlign: 'start', width: '100%' }} onClick={() => setAlerte('')}>{alerte}</button>}
        {erreur && <div className="bandeau alerte">{erreur}</div>}
        {v.statut === 'en_verification' && (
          <div className="bandeau info"><b>{t('verification_titre')}</b> {t('verification_texte')}</div>
        )}
        {donnees.manques.length > 0 && v.statut !== 'incomplet' && (
          <button className="bandeau alerte" style={{ border: 0, textAlign: 'start', cursor: 'pointer' }} onClick={() => setDossier(ecranAReprendre(v))}>
            <b>{t('completer_titre')}</b> {t('completer_texte')}
          </button>
        )}
        {!donnees.compte && v.statut === 'valide' && (
          <button className="bandeau alerte" style={{ border: 0, textAlign: 'start', cursor: 'pointer' }} onClick={() => setDossier('paiement')}>
            <b>{t('ouvrir_compte_titre')}</b> {t('ouvrir_compte_texte')}
          </button>
        )}
        {v.statut === 'suspendu' && <div className="bandeau alerte">{t('suspendu')}</div>}

        {onglet === 'courses' && (
          <>
            <div className="entete-page">
              <div>
                <p className="muted">{t('bonjour', { prenom: v.prenom || v.nom.split(' ')[0] })}</p>
                <h1>{t('courses_proposees')}</h1>
              </div>
            </div>
            {bravo != null && (
              <div className="bravo" role="status"><Icone nom="check" taille={20} epaisseur={3} /><div><b>{t('bravo_titre')}</b><span>{t('bravo_texte', { gain: euros(bravo) })}</span></div></div>
            )}
            {v.statut === 'valide' && <InterrupteurActif v={v} push={donnees.push} onChange={charger} />}
            {enCoursNb > 0 && partage.etat !== 'actif' && <PartagePosition partage={partage} />}
            {enCours.length > 0 && (
              <button className="bandeau sombre" style={{ border: 0, textAlign: 'start', cursor: 'pointer' }} onClick={() => aller('encours')}>
                <b style={{ color: 'var(--miel)' }}>{t('courses_en_cours_nb', { n: enCours.length })}</b> · {t('voir_adresses')}
              </button>
            )}
            {v.statut === 'valide' && v.disponible && donnees.proposees.length === 0 && colis.proposes.length === 0 && (
              <div className="carte vide-course"><Icone nom="cloche" taille={28} /><b>{t('pas_de_course')}</b><p className="muted">{t('pas_de_course_texte')}</p></div>
            )}
            {v.statut === 'en_verification' && (
              <div className="carte vide-course"><Icone nom="bouclier" taille={28} /><b>{t('attente_validation')}</b><p className="muted">{t('attente_validation_texte')}</p></div>
            )}
            <div className="grille-2">
              {donnees.proposees.map((c) => (
                <CourseProposee key={c.commande_id} c={c} occupe={occupe} vehicule={v.vehicule}
                  onAccepter={() => prendre('livreur_accepter', { p_commande: c.commande_id })} />
              ))}
              {colis.proposes.map((c) => (
                <ColisPropose key={c.id} c={c} occupe={occupe}
                  onAccepter={() => prendre('livreur_colis_accepter', { p_id: c.id })} />
              ))}
            </div>
            <VerificationCourse etat={verif?.etat} message={verif?.message} onFermer={finVerif} />
          </>
        )}

        {onglet === 'encours' && (
          <>
            <h1>{t('onglet_encours')}</h1>
            {enCoursNb > 0 && <PartagePosition partage={partage} />}
            {enCours.length === 0 && <div className="carte vide-course"><Icone nom="scooter" taille={28} /><b>{t('aucune_en_cours')}</b><p className="muted">{t('aucune_en_cours_texte')}</p></div>}
            <div className="grille-2">
              {donnees.miennes.map((c) => <CourseEnCours key={c.commande_id} c={c} occupe={occupe} agir={agir} onLivre={livre} />)}
              {colis.miens.map((c) => <ColisEnCours key={c.id} c={c} occupe={occupe} agir={agir} onRecharger={charger} onLivre={livre} />)}
            </div>
          </>
        )}

        {onglet === 'gains' && (
          <>
            <h1>{t('mes_gains')}</h1>
            <div className="kpis">
              <div className="kpi sombre"><div className="valeur">{euros(donnees.gains_cents + colis.gains_cents)}</div><div className="nom">{t('total_livre')}</div></div>
              <div className="kpi"><div className="valeur">{faites.length}</div><div className="nom">{t('courses_livrees')}</div></div>
            </div>
            <p className="muted">{t('gains_texte')}</p>
            <ListeFaites faites={faites} />
          </>
        )}

        {onglet === 'profil' && (
          <div className="page-etroite">
            <h1>{t('mon_profil')}</h1>
            <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <b>{v.nom}</b>
              <span className="muted" dir="auto">{v.telephone} · {v.ville}</span>
              <span className="muted">{t('mes_villes')} : {(v.villes || []).map((x) => x.nom).join(', ') || '—'}</span>
              <span className="muted">{vehicules[v.vehicule] || '—'}{v.immatriculation ? ` · ${v.immatriculation}` : ''}</span>
              <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                <button className="btn petit" onClick={() => setDossier('envoi')}>{t('voir_dossier')}</button>
                <button className="btn clair petit" onClick={() => setDossier('villes')}>{t('mes_villes')}</button>
                <button className="btn clair petit" onClick={() => setDossier('paiement')}>{donnees.compte ? t('compte_paiement') : t('paiement_ouvrir')}</button>
              </div>
            </div>
            <ActiverNotifs texte={t('notifs_texte')} textes={textesNotifs} />
            <Installer textes={textesInstaller} />
            <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span className="muted">{t('langue')}</span>
              <ChoixLangue />
            </div>
            <div className="carte" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span className="muted">{t('commander_plat')}</span>
              <a className="btn clair petit" href="../">{t('ouvrir_beecook')}</a>
            </div>
            <Deconnexion />
            <p className="muted">{t('version', { v: __VERSION__ })} · {date(new Date().toISOString())}</p>
            <LiensLegaux textes={{ conditions: t('legal_conditions'), confidentialite: t('legal_confidentialite'), mentions: t('legal_mentions') }} />
          </div>
        )}
      </main>

      <nav className="nav" aria-label={t('navigation')}>
        <div className="nav-marque">
          <img src="../logo.png" alt="" width="115" height="96" />
          <span>BeeCook</span>
          <span className="badge">{t('livreur')}</span>
        </div>
        <div className="rangee">
          {ONGLETS.map(([cle, texte, icone]) => (
            <button key={cle} className={onglet === cle ? 'actif' : ''} aria-current={onglet === cle ? 'page' : undefined} onClick={() => aller(cle)}>
              <Icone nom={icone} taille={22} epaisseur={2} />
              {t(texte)}{cle === 'encours' && enCours.length > 0 ? ` (${enCours.length})` : ''}
            </button>
          ))}
        </div>
        <p className="nav-pied">{t('nav_pied')}</p>
      </nav>
    </div>
  )
}


// Bandeau du partage de position pendant une course.
function PartagePosition({ partage }) {
  const { t, heure } = useLangue()
  const { etat, derniere, autoriser } = partage
  if (etat === 'off') return null
  const ok = etat === 'actif'
  const titre = ok ? t('pos_actif') : etat === 'refuse' ? t('pos_refuse') : etat === 'indispo' ? t('pos_indispo') : t('pos_demande')
  const aide = ok ? t('pos_actif_aide') : etat === 'refuse' ? t('pos_refuse_aide') : etat === 'indispo' ? t('pos_indispo_aide') : t('pos_demande_aide')
  return (
    <div className={`partage-pos ${ok ? '' : 'attention'}`} role="status">
      <span className="point" />
      <div>
        <b>{titre}</b>
        <span>{aide}{ok && derniere ? ` · ${t('pos_maj', { heure: heure(derniere.toISOString()) })}` : ''}</span>
      </div>
      {(etat === 'demande' || etat === 'indispo') && <button className="btn petit" onClick={autoriser}>{t('pos_autoriser')}</button>}
    </div>
  )
}

// Le gros bouton : actif (il reçoit les courses) ou en pause. Pour être actif, les notifications sont obligatoires.
function InterrupteurActif({ v, push, onChange }) {
  const { t } = useLangue()
  const [occupe, setOccupe] = useState(false)
  const [message, setMessage] = useState('')
  async function changer(actif) {
    setOccupe(true)
    setMessage('')
    try {
      if (actif) {
        if (!pushPossible()) throw new Error(t('push_installer'))
        if (!push || !(await pushActif())) await activerPush()
      }
      const { error } = await supabase.rpc('livreur_disponible', { p_disponible: actif })
      if (error) throw new Error(error.message)
      await onChange()
    } catch (e) {
      setMessage(e.message || t('push_obligatoire'))
    }
    setOccupe(false)
  }
  return (
    <div className={`interrupteur-actif ${v.disponible ? 'on' : ''}`}>
      <span className="point-actif" />
      <div className="interrupteur-texte">
        <b>{v.disponible ? t('actif_titre') : t('pause_titre')}</b>
        <span>{v.disponible ? t('actif_texte') : t('pause_texte')}</span>
      </div>
      {v.disponible
        ? <button className="btn clair petit" disabled={occupe} onClick={() => changer(false)}>{t('passer_pause')}</button>
        : <button className="btn vert large" disabled={occupe} onClick={() => changer(true)}>{occupe ? '…' : t('passer_actif')}</button>}
      {!v.disponible && <small className="interrupteur-note"><Icone nom="cloche" taille={13} /> {t('push_obligatoire')}</small>}
      {message && <div className="bandeau alerte" style={{ width: '100%' }}>{message}</div>}
    </div>
  )
}
