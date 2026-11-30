import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icone from './IconesLivreur.jsx'
import { distanceKm } from './direct.js'

// Suivi animé d'une livraison (repas ou colis), dans l'esprit du suivi de trajet de CovoitGo.
// Avec la position réelle du livreur (son appli ouverte), le véhicule avance selon la distance restante et
// l'heure d'arrivée vient du calcul avec la circulation ; sinon, estimation selon l'étape et le temps écoulé.
const ROUTE = 'M58 86 C 112 86, 122 42, 172 50 S 246 84, 292 44'
const APPROCHE = 'M14 104 C 26 100, 40 94, 58 86'
const VEHICULES = { velo: 'velo', scooter: 'scooter', voiture: 'voiture', pied: 'pied' }

function useMaintenant(ms = 15000) {
  const [t, setT] = useState(Date.now())
  useEffect(() => {
    const m = setInterval(() => setT(Date.now()), ms)
    return () => clearInterval(m)
  }, [ms])
  return t
}

const borne = (x, a, b) => Math.max(a, Math.min(b, x))
export const heureCourte = (iso) => (iso ? new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h') : '')

// Une scène : la route, le départ, l'arrivée et le véhicule placé sur la route.
function Scene({ phase, progres, vehicule, depart, arrivee, iconeDepart }) {
  const route = useRef(null)
  const approche = useRef(null)
  const [point, setPoint] = useState({ x: 58, y: 86 })
  const [longueur, setLongueur] = useState(300)

  useLayoutEffect(() => {
    const r = route.current
    if (!r) return
    setLongueur(r.getTotalLength())
    if (phase === 'approche' && approche.current) {
      const a = approche.current
      const p = a.getPointAtLength(a.getTotalLength() * borne(progres, 0, 1))
      setPoint({ x: p.x, y: p.y })
    } else {
      const k = phase === 'route' ? borne(progres, 0, 1) : phase === 'arrive' ? 1 : 0
      const p = r.getPointAtLength(r.getTotalLength() * k)
      setPoint({ x: p.x, y: p.y })
    }
  }, [phase, progres])

  const fait = phase === 'route' ? borne(progres, 0, 1) : phase === 'arrive' ? 1 : 0
  const bouge = phase === 'approche' || (phase === 'route' && progres < 1)
  const avecVehicule = ['approche', 'route', 'arrive'].includes(phase)

  return (
    <svg className={`suivi-scene ${phase}`} viewBox="0 0 320 124" role="img" aria-hidden="true">
      <defs>
        <linearGradient id="suivi-miel" x1="0" x2="1"><stop offset="0" stopColor="#FFD84D" /><stop offset="1" stopColor="#FF9F1C" /></linearGradient>
      </defs>
      <g className="suivi-ville">
        <rect x="96" y="8" width="38" height="22" rx="5" /><rect x="140" y="88" width="46" height="24" rx="5" />
        <rect x="214" y="92" width="30" height="20" rx="5" /><rect x="22" y="20" width="44" height="26" rx="5" /><rect x="250" y="8" width="28" height="18" rx="5" />
      </g>
      <path ref={approche} d={APPROCHE} className="suivi-approche" fill="none" />
      <path d={ROUTE} className="suivi-route-fond" fill="none" />
      <path ref={route} d={ROUTE} className="suivi-route-faite" fill="none" stroke="url(#suivi-miel)"
        style={{ strokeDasharray: longueur, strokeDashoffset: longueur * (1 - fait) }} />
      <path d={ROUTE} className="suivi-route-pointilles" fill="none" />

      <g transform="translate(58 86)" className={`suivi-depart ${phase === 'recherche' || phase === 'cuisine' ? 'actif' : ''}`}>
        {phase === 'recherche' && <><circle r="18" className="suivi-onde" /><circle r="18" className="suivi-onde o2" /></>}
        <circle r="15" className="suivi-pastille" />
        <Icone nom={iconeDepart} taille={18} epaisseur={2} x={-9} y={-9} />
        {phase === 'cuisine' && <g className="suivi-vapeur"><path d="M-5 -20 q-3 -5 0 -9" /><path d="M0 -21 q-3 -5 0 -10" /><path d="M5 -20 q-3 -5 0 -9" /></g>}
      </g>
      <g transform="translate(292 44)" className={`suivi-arrivee ${phase === 'arrive' ? 'atteinte' : ''}`}>
        {phase === 'arrive' && <circle r="20" className="suivi-onde verte" />}
        <path d="M0 -24c-10 0-17 7-17 16 0 12 17 25 17 25s17-13 17-25c0-9-7-16-17-16z" className="suivi-epingle" />
        {phase === 'arrive'
          ? <path d="M-6 -9 l4 4 l8 -9" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          : <circle cy="-8" r="6" fill="#fff" />}
      </g>
      <text x="58" y="116" textAnchor="middle" className="suivi-etiquette">{depart}</text>
      <text x="292" y="80" textAnchor="middle" className="suivi-etiquette">{arrivee}</text>

      {avecVehicule && (
        <g className="suivi-vehicule-pos" style={{ transform: `translate(${point.x}px, ${point.y}px)` }}>
          <g className={bouge ? 'suivi-vehicule bouge' : 'suivi-vehicule'}>
            <ellipse cx="0" cy="17" rx="13" ry="3" className="suivi-ombre" />
            <circle r="16" className="suivi-vehicule-fond" />
            <Icone nom={VEHICULES[vehicule] || 'scooter'} taille={20} epaisseur={2.2} x={-10} y={-10} />
          </g>
        </g>
      )}
      {phase === 'arrive' && (
        <g className="suivi-confettis" transform="translate(292 30)">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <circle key={i} r="2.4" style={{ '--a': `${i * 45}deg` }} />)}
        </g>
      )}
    </svg>
  )
}

// Retrait chez la cuisinière : la marmite chauffe, puis la cloche sonne quand c'est prêt.
function SceneCuisine({ actuelle }) {
  const etat = actuelle >= 4 ? 'fini' : actuelle >= 3 ? 'pret' : 'cuisine'
  return (
    <svg className={`suivi-scene cuisine-${etat}`} viewBox="0 0 320 110" aria-hidden="true">
      <defs>
        <linearGradient id="suivi-marmite" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#2b2b34" /><stop offset="1" stopColor="#0A0A0E" /></linearGradient>
      </defs>
      <ellipse cx="160" cy="96" rx="70" ry="7" className="suivi-ombre" />
      {etat === 'cuisine' && (
        <>
          <g className="suivi-flammes"><path d="M132 92 q4 -12 8 0 z" /><path d="M152 92 q5 -15 10 0 z" /><path d="M176 92 q4 -12 8 0 z" /></g>
          <rect x="118" y="46" width="84" height="40" rx="12" fill="url(#suivi-marmite)" />
          <rect x="108" y="52" width="12" height="7" rx="3.5" fill="#0A0A0E" /><rect x="200" y="52" width="12" height="7" rx="3.5" fill="#0A0A0E" />
          <g className="suivi-couvercle"><rect x="114" y="38" width="92" height="9" rx="4.5" fill="#FFD84D" /><rect x="152" y="31" width="16" height="8" rx="4" fill="#FF9F1C" /></g>
          <g className="suivi-vapeur grande"><path d="M140 26 q-6 -9 0 -17" /><path d="M160 22 q-6 -9 0 -17" /><path d="M180 26 q-6 -9 0 -17" /></g>
        </>
      )}
      {etat === 'pret' && (
        <g className="suivi-cloche">
          <path d="M160 18 a32 32 0 0 1 32 32 v18 h-64 v-18 a32 32 0 0 1 32 -32z" fill="#FFD84D" stroke="#0A0A0E" strokeWidth="3" />
          <rect x="120" y="68" width="80" height="9" rx="4.5" fill="#0A0A0E" />
          <circle cx="160" cy="14" r="5" fill="#FF9F1C" />
          <g className="suivi-etincelles"><path d="M112 30 l-10 -6M208 30 l10 -6M112 56 h-12M208 56 h12" /></g>
        </g>
      )}
      {etat === 'fini' && (
        <g className="suivi-fini">
          <circle cx="160" cy="52" r="34" fill="#16a34a" />
          <path d="M144 53 l11 11 l21 -23" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  )
}

// Une valeur qui change (heure, minutes, phrase) glisse en place ; le reste de l'écran ne bouge pas.
export function Valeur({ children, className = '' }) {
  return <span key={String(children)} className={`valeur-anim ${className}`}>{children}</span>
}

const CarteDirect = lazy(() => import('./CarteDirect.jsx'))

// Composant affiché : la scène (ou la vraie carte), la phrase d'état, puis les étapes avec leurs heures.
export default function SuiviAnime({ titre, phase, progres = 0, vehicule, depart, arrivee, iconeDepart = 'maison', legende, sousLegende,
  etapes, actuelle, annule, enfants, badges, eta, carte }) {
  const [surCarte, setSurCarte] = useState(false)
  const carteDispo = !!carte?.pos?.lat && !!carte?.dest && phase === 'route'
  const montrerCarte = surCarte && carteDispo
  return (
    <div className={`suivi ${annule ? 'annule' : ''}`}>
      {titre && <div className="suivi-titre">{titre}</div>}
      {!annule && (phase === 'cuisine-seule'
        ? <SceneCuisine actuelle={actuelle} />
        : montrerCarte
          ? <Suspense fallback={<div className="carte-direct" />}><CarteDirect pos={carte.pos} dep={carte.dep} dest={carte.dest} /></Suspense>
          : <Scene phase={phase} progres={progres} vehicule={vehicule} depart={depart} arrivee={arrivee} iconeDepart={iconeDepart} />)}
      {!annule && (badges?.length > 0 || carteDispo) && (
        <div className="suivi-badges">
          {badges?.map((b) => <span key={b.ton} className={`suivi-badge ${b.ton}`}><i /><Valeur>{b.texte}</Valeur></span>)}
          {carteDispo && (
            <button type="button" className="suivi-bascule" onClick={() => setSurCarte(!surCarte)}>
              <Icone nom={surCarte ? 'scooter' : 'carte'} taille={14} /> {surCarte ? 'Vue animée' : 'Voir sur la carte'}
            </button>
          )}
        </div>
      )}
      <div className="suivi-legende" aria-live="polite">
        {(phase === 'recherche' || phase === 'cuisine' || (phase === 'cuisine-seule' && actuelle < 3)) && !annule && <span className="suivi-rond" />}
        <div><b><Valeur>{legende}</Valeur></b>{sousLegende && <span><Valeur>{sousLegende}</Valeur></span>}</div>
        {eta && !annule && (
          <div className="suivi-eta" title={`Arrivée vers ${eta.heure}`}>
            <b><Valeur>{eta.minutes}</Valeur></b><small>min</small>
          </div>
        )}
      </div>
      {enfants}
      {etapes && !annule && (
        <ol className="suivi-etapes">
          {etapes.map((e, i) => {
            const etat = i < actuelle ? 'faite' : i === actuelle ? 'actuelle' : 'a-venir'
            return (
              <li key={e.titre} className={etat}>
                <span className="suivi-puce">{etat === 'faite' ? <Icone nom="check" taille={12} epaisseur={3.2} /> : <i />}</span>
                <div>
                  <b>{e.titre}</b>
                  {e.detail && <span><Valeur>{e.detail}</Valeur></span>}
                </div>
                {e.heure && <time>{heureCourte(e.heure)}</time>}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

const NOMS_VEHICULES = { velo: 'à vélo', scooter: 'en scooter', voiture: 'en voiture', pied: 'à pied' }
const MARGE_RETRAIT = 3
const plus = (iso, minutes) => new Date(new Date(iso).getTime() + minutes * 60000)
const km = (x) => `${String(Math.round(x * 10) / 10).replace('.', ',')} km`

// Le statut le plus avancé entre la liste (rechargée de temps en temps) et le direct (relu toutes les 10 à 30 s).
const RANG_COLIS = { attente_paiement: 0, proposee: 1, acceptee: 2, recuperee: 3, livree: 4, annulee: 5 }
const RANG_LIVRAISON = { attente_paiement: 0, proposee: 1, externe_demandee: 2, externe: 2, acceptee: 2, recuperee: 3, livree: 4, echec: 5, annulee: 5 }
const RANG_COMMANDE = { en_attente: 0, payee: 1, prete: 2, livree: 3, annulee: 4 }
const lePlusAvance = (rangs, a, b) => (b && (rangs[b] ?? -1) > (rangs[a] ?? -1) ? b : a)

// Ce que le direct ajoute : progression réelle, heure d'arrivée (avec la circulation), badges.
function enDirect(direct, phase, { retrait_at, recuperee_at, dureeEstimee }, kmMax) {
  const maintenant = Date.now()
  const d = direct?.d
  const t = direct?.trajet && d && direct.trajet.phase === d.phase ? direct.trajet : null
  const pos = direct?.pos
  const r = { progres: null, arrivee: null, retrait: null, kmRetrait: null }
  if (phase === 'approche') {
    if (pos?.km_retrait != null) {
      kmMax.current = Math.max(kmMax.current, Number(pos.km_retrait), 0.8)
      r.kmRetrait = Number(pos.km_retrait)
      r.progres = borne(1 - r.kmRetrait / kmMax.current, 0.08, 0.95)
    }
    if (t?.gps) {
      r.arrivee = plus(t.calcule_at, t.minutes)
      if (t.retrait_min != null) r.retrait = plus(t.calcule_at, t.retrait_min)
    } else if (t) {
      const debut = Math.max(retrait_at ? new Date(retrait_at).getTime() : maintenant, maintenant)
      r.arrivee = new Date(debut + (MARGE_RETRAIT + t.minutes) * 60000)
    }
  } else if (phase === 'route') {
    if (pos?.lat != null && d?.dest && d?.dep) {
      const total = distanceKm(d.dep, d.dest), reste = distanceKm(pos, d.dest)
      if (total > 0.3) r.progres = borne(1 - reste / total, 0.06, 0.97)
    } else if (pos) {
      r.progres = 0.05 // encore tout près du départ
    }
    if (t?.gps) r.arrivee = plus(t.calcule_at, t.minutes)
    else if (recuperee_at) r.arrivee = plus(recuperee_at, t ? t.minutes : dureeEstimee)
    if (r.progres == null && recuperee_at && r.arrivee) {
      const debut = new Date(recuperee_at).getTime()
      r.progres = borne((maintenant - debut) / Math.max(60000, r.arrivee.getTime() - debut), 0.04, 0.94)
    }
  } else if (phase === 'attente' && t && retrait_at) {
    r.arrivee = plus(retrait_at, MARGE_RETRAIT + t.minutes)
  }
  if (r.arrivee && r.arrivee.getTime() < maintenant + 60000 && phase === 'route') r.arrivee = new Date(maintenant + 60000)

  const badges = []
  if (phase === 'approche' || phase === 'route') {
    badges.push(direct?.enDirect ? { ton: 'direct', texte: 'En direct' } : { ton: 'estime', texte: 'Estimation' })
  }
  if (t?.source === 'tomtom' && t.retard_min != null && phase !== 'attente') {
    badges.push(t.retard_min < 3 ? { ton: 'fluide', texte: 'Trafic fluide' } : { ton: t.retard_min >= 12 ? 'charge' : 'lent', texte: `Trafic +${t.retard_min} min` })
  }
  const eta = r.arrivee && (phase === 'route' || phase === 'approche')
    ? { minutes: Math.max(1, Math.round((r.arrivee.getTime() - maintenant) / 60000)), heure: heureCourte(r.arrivee.toISOString()) }
    : null
  const carte = d ? { pos, dep: d.dep, dest: d.dest } : null
  return { ...r, badges, eta, carte }
}

// Colis : étapes et position du véhicule à partir de l'envoi, affinées par le direct.
export function useSuiviColis(c0, direct) {
  useMaintenant()
  const kmMax = useRef(0)
  if (!c0) return null
  const d = direct?.d?.type === 'colis' ? direct.d : null
  const statut = lePlusAvance(RANG_COLIS, c0.statut, d?.statut)
  const c = { ...c0, statut, recuperee_at: c0.recuperee_at || d?.recuperee_at, livree_at: c0.livree_at || d?.livree_at }
  const vehicule = c.livreur_vehicule || d?.vehicule
  const qui = c.livreur_prenom ? `${c.livreur_prenom}${vehicule ? ` · ${NOMS_VEHICULES[vehicule] || ''}` : ''}` : null
  const duree = Math.max(12, Number(c.distance_km || 5) * (vehicule === 'voiture' ? 3 : 3.6))
  const phaseDirecte = { acceptee: 'approche', recuperee: 'route', proposee: 'attente' }[statut]
  const x = enDirect(direct, phaseDirecte, { retrait_at: c.retrait_at, recuperee_at: c.recuperee_at, dureeEstimee: duree }, kmMax)
  const heureRetrait = heureCourte(x.retrait ? x.retrait.toISOString() : c.retrait_at)
  const etapes = [
    { titre: 'Envoi payé', heure: c.paye_at },
    { titre: 'Livreur trouvé', detail: c.acceptee_at || statut !== 'proposee' ? qui : 'On prévient les livreurs autour de toi', heure: c.acceptee_at },
    { titre: 'Colis récupéré', detail: c.recuperee_at ? null : `Retrait ${x.retrait ? '' : 'prévu '}vers ${heureRetrait}`, heure: c.recuperee_at },
    { titre: 'Colis livré', detail: x.arrivee && statut !== 'livree' ? `Vers ${heureCourte(x.arrivee.toISOString())}` : null, heure: c.livree_at },
  ]
  const base = { etapes, depart: c.dep_ville, arrivee: c.dest_ville, iconeDepart: 'colis', vehicule }

  if (statut === 'annulee') return { ...base, phase: 'annule', annule: true, actuelle: 0, legende: 'Envoi annulé', sousLegende: c.remboursement_statut === 'rembourse' ? 'Tu as été remboursé.' : c.paye_at ? 'Le remboursement est en cours.' : null }
  if (statut === 'attente_paiement') return { ...base, phase: 'attente', actuelle: 0, legende: 'En attente de paiement', sousLegende: 'Paie pour que les livreurs soient prévenus.' }
  if (statut === 'proposee') {
    return { ...base, phase: 'recherche', actuelle: 1, legende: 'On cherche un livreur',
      sousLegende: `Retrait prévu vers ${heureCourte(c.retrait_at)}${x.arrivee ? ` · livraison vers ${heureCourte(x.arrivee.toISOString())}` : ''}` }
  }
  if (statut === 'acceptee') {
    const reste = (new Date(c.retrait_at).getTime() - Date.now()) / 60000
    const retrait = x.retrait ? `Retrait vers ${heureCourte(x.retrait.toISOString())}` : `Retrait prévu vers ${heureCourte(c.retrait_at)}`
    return { ...base, phase: 'approche', progres: x.progres ?? borne(1 - reste / 40, 0.15, 0.92), actuelle: 2, badges: x.badges, eta: x.eta, carte: x.carte,
      legende: `${c.livreur_prenom || 'Ton livreur'} arrive pour récupérer le colis`,
      sousLegende: x.kmRetrait != null ? `À ${km(x.kmRetrait)} du point de retrait · ${retrait.toLowerCase()}` : retrait }
  }
  if (statut === 'recuperee') {
    return { ...base, phase: 'route', progres: x.progres ?? 0.05, actuelle: 3, badges: x.badges, eta: x.eta, carte: x.carte,
      legende: `Ton colis est en route vers ${c.dest_ville}`,
      sousLegende: x.arrivee ? `Arrivée vers ${heureCourte(x.arrivee.toISOString())}` : null }
  }
  return { ...base, phase: 'arrive', progres: 1, actuelle: 4, legende: 'Colis livré', sousLegende: c.livree_at ? `Remis à ${heureCourte(c.livree_at)}` : null }
}

// Repas commandé : livraison (route) ou retrait chez la cuisinière (cuisine), affiné par le direct.
export function useSuiviRepas(c0, l0, direct) {
  useMaintenant()
  const kmMax = useRef(0)
  if (!c0) return null
  const d = direct?.d?.type === 'repas' ? direct.d : null
  const c = { ...c0, statut: lePlusAvance(RANG_COMMANDE, c0.statut, d?.commande) }
  const l = l0 ? { ...l0, statut: lePlusAvance(RANG_LIVRAISON, l0.statut, d?.statut), recuperee_at: l0.recuperee_at || d?.recuperee_at, livree_at: l0.livree_at || d?.livree_at } : null
  const pret = c.statut === 'prete' || c.statut === 'livree'
  if (c.mode !== 'livraison') {
    const etapes = [
      { titre: 'Commande confirmée', heure: c.paye_at },
      { titre: 'En cuisine', detail: pret ? null : 'Ta cuisinière prépare ton plat' },
      { titre: 'Prêt à récupérer', detail: pret && c.statut !== 'livree' ? 'Passe le chercher à l’heure convenue' : null },
      { titre: 'Récupéré' },
    ]
    const actuelle = c.statut === 'livree' ? 4 : pret ? 3 : c.statut === 'en_attente' ? 0 : 1
    return { etapes, actuelle, phase: 'cuisine-seule', legende: c.statut === 'livree' ? 'Bon appétit !' : pret ? 'Ton plat est prêt' : c.statut === 'en_attente' ? 'En attente de paiement' : 'Ton plat est en cuisine' }
  }
  const s = l?.statut
  const vehicule = l?.vehicule || d?.vehicule || 'scooter'
  const etapes = [
    { titre: 'Commande confirmée', heure: c.paye_at },
    { titre: 'En cuisine', detail: pret ? 'Plat prêt ✓' : 'Ta cuisinière prépare ton plat' },
    { titre: 'Livreur trouvé', detail: l?.coursier_nom ? `${l.coursier_nom.split(' ')[0]}${vehicule ? ` · ${NOMS_VEHICULES[vehicule]}` : ''}` : 'On prévient les livreurs' },
    { titre: 'En route vers toi', heure: l?.recuperee_at },
    { titre: 'Livré', heure: l?.livree_at },
  ]
  const cible = l?.heure && c.date_retrait ? new Date(`${c.date_retrait}T${String(l.heure).slice(0, 5)}`) : null
  const base = { etapes, depart: l?.ville_depart || 'Cuisinière', arrivee: l?.ville || 'Chez toi', iconeDepart: 'plat', vehicule }
  if (c.statut === 'annulee') return { ...base, phase: 'annule', annule: true, actuelle: 0, legende: 'Commande annulée' }
  if (c.statut === 'livree' || s === 'livree') return { ...base, phase: 'arrive', progres: 1, actuelle: 5, legende: 'Livré · bon appétit !', sousLegende: l?.livree_at ? `Arrivé à ${heureCourte(l.livree_at)}` : null }

  const phaseDirecte = s === 'recuperee' ? 'route' : ['acceptee', 'externe', 'externe_demandee'].includes(s) ? 'approche' : 'attente'
  const debutRoute = l?.recuperee_at ? new Date(l.recuperee_at).getTime() : Date.now()
  const dureeEstimee = cible && cible.getTime() > debutRoute + 5 * 60000 ? (cible.getTime() - debutRoute) / 60000 : 25
  const x = enDirect(direct, phaseDirecte, { retrait_at: l?.retrait_at, recuperee_at: l?.recuperee_at, dureeEstimee }, kmMax)

  if (s === 'recuperee') {
    return { ...base, phase: 'route', progres: x.progres ?? 0.05, actuelle: 3, badges: x.badges, eta: x.eta, carte: x.carte,
      legende: 'Ton plat est en route', sousLegende: x.arrivee ? `Arrivée vers ${heureCourte(x.arrivee.toISOString())}` : null }
  }
  if (phaseDirecte === 'approche') {
    const reste = l.retrait_at ? (new Date(l.retrait_at).getTime() - Date.now()) / 60000 : 30
    const prevue = x.arrivee || cible
    return { ...base, phase: 'approche', progres: x.progres ?? borne(1 - reste / 40, 0.15, 0.92), actuelle: 3, pret, badges: x.badges, eta: x.eta, carte: x.carte,
      legende: `${l.coursier_nom ? l.coursier_nom.split(' ')[0] : 'Ton livreur'} va chercher ton plat`,
      sousLegende: x.kmRetrait != null
        ? `À ${km(x.kmRetrait)} de ta cuisinière${prevue ? ` · livraison vers ${heureCourte(prevue.toISOString())}` : ''}`
        : prevue ? `Livraison prévue vers ${heureCourte(prevue.toISOString())}` : null }
  }
  const prevue = x.arrivee || cible
  return { ...base, phase: c.statut === 'en_attente' ? 'attente' : 'cuisine', actuelle: c.statut === 'en_attente' ? 0 : pret ? 2 : 1,
    legende: c.statut === 'en_attente' ? 'En attente de paiement' : pret ? 'Plat prêt · on cherche ton livreur' : 'Ton plat est en cuisine',
    sousLegende: prevue ? `Livraison prévue vers ${heureCourte(prevue.toISOString())}` : null }
}
