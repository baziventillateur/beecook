import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Icone from './IconesLivreur.jsx'

// Suivi animé d'une livraison (repas ou colis), dans l'esprit du suivi de trajet de CovoitGo :
// pas de GPS, le véhicule avance selon l'étape validée par le livreur et le temps écoulé depuis.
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

// Composant affiché : la scène, la phrase d'état, puis les étapes avec leurs heures.
export default function SuiviAnime({ titre, phase, progres = 0, vehicule, depart, arrivee, iconeDepart = 'maison', legende, sousLegende, etapes, actuelle, annule, enfants }) {
  return (
    <div className={`suivi ${annule ? 'annule' : ''}`}>
      {titre && <div className="suivi-titre">{titre}</div>}
      {!annule && (phase === 'cuisine-seule'
        ? <SceneCuisine actuelle={actuelle} />
        : <Scene phase={phase} progres={progres} vehicule={vehicule} depart={depart} arrivee={arrivee} iconeDepart={iconeDepart} />)}
      <div className="suivi-legende" aria-live="polite">
        {(phase === 'recherche' || phase === 'cuisine' || (phase === 'cuisine-seule' && actuelle < 3)) && !annule && <span className="suivi-rond" />}
        <div><b>{legende}</b>{sousLegende && <span>{sousLegende}</span>}</div>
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
                  {e.detail && <span>{e.detail}</span>}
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

// Colis : étapes et position du véhicule à partir de l'envoi.
export function useSuiviColis(c) {
  const maintenant = useMaintenant()
  if (!c) return null
  const qui = c.livreur_prenom ? `${c.livreur_prenom}${c.livreur_vehicule ? ` · ${NOMS_VEHICULES[c.livreur_vehicule] || ''}` : ''}` : null
  const etapes = [
    { titre: 'Envoi payé', heure: c.paye_at },
    { titre: 'Livreur trouvé', detail: c.acceptee_at ? qui : 'On prévient les livreurs autour de toi', heure: c.acceptee_at },
    { titre: 'Colis récupéré', detail: c.recuperee_at ? null : `Retrait prévu vers ${heureCourte(c.retrait_at)}`, heure: c.recuperee_at },
    { titre: 'Colis livré', heure: c.livree_at },
  ]
  const base = { etapes, depart: c.dep_ville, arrivee: c.dest_ville, iconeDepart: 'colis', vehicule: c.livreur_vehicule }
  if (c.statut === 'annulee') return { ...base, phase: 'annule', annule: true, actuelle: 0, legende: 'Envoi annulé', sousLegende: c.remboursement_statut === 'rembourse' ? 'Tu as été remboursé.' : c.paye_at ? 'Le remboursement est en cours.' : null }
  if (c.statut === 'attente_paiement') return { ...base, phase: 'attente', actuelle: 0, legende: 'En attente de paiement', sousLegende: 'Paie pour que les livreurs soient prévenus.' }
  if (c.statut === 'proposee') return { ...base, phase: 'recherche', actuelle: 1, legende: 'On cherche un livreur', sousLegende: `Retrait prévu vers ${heureCourte(c.retrait_at)}` }
  if (c.statut === 'acceptee') {
    const reste = (new Date(c.retrait_at).getTime() - maintenant) / 60000
    return { ...base, phase: 'approche', progres: borne(1 - reste / 40, 0.15, 0.92), actuelle: 2,
      legende: `${c.livreur_prenom || 'Ton livreur'} arrive pour récupérer le colis`, sousLegende: `Retrait prévu vers ${heureCourte(c.retrait_at)}` }
  }
  if (c.statut === 'recuperee') {
    const duree = Math.max(12, Number(c.distance_km || 5) * (c.livreur_vehicule === 'voiture' ? 3 : 3.6))
    const depuis = (maintenant - new Date(c.recuperee_at).getTime()) / 60000
    const arrivee = new Date(new Date(c.recuperee_at).getTime() + duree * 60000).toISOString()
    return { ...base, phase: 'route', progres: borne(depuis / duree, 0.04, 0.94), actuelle: 3,
      legende: `Ton colis est en route vers ${c.dest_ville}`, sousLegende: `Arrivée estimée vers ${heureCourte(arrivee)}` }
  }
  return { ...base, phase: 'arrive', progres: 1, actuelle: 4, legende: 'Colis livré', sousLegende: c.livree_at ? `Remis à ${heureCourte(c.livree_at)}` : null }
}

// Repas commandé : livraison (route) ou retrait chez la cuisinière (cuisine).
export function useSuiviRepas(c, l) {
  const maintenant = useMaintenant()
  if (!c) return null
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
  const etapes = [
    { titre: 'Commande confirmée', heure: c.paye_at },
    { titre: 'En cuisine', detail: pret ? 'Plat prêt ✓' : 'Ta cuisinière prépare ton plat' },
    { titre: 'Livreur trouvé', detail: l?.coursier_nom ? `${l.coursier_nom.split(' ')[0]}${l.vehicule ? ` · ${NOMS_VEHICULES[l.vehicule]}` : ''}` : 'On prévient les livreurs' },
    { titre: 'En route vers toi', heure: l?.recuperee_at },
    { titre: 'Livré', heure: l?.livree_at },
  ]
  const cible = l?.heure && c.date_retrait ? new Date(`${c.date_retrait}T${String(l.heure).slice(0, 5)}`) : null
  const base = { etapes, depart: l?.ville_depart || 'Cuisinière', arrivee: l?.ville || 'Chez toi', iconeDepart: 'plat', vehicule: l?.vehicule || 'scooter' }
  if (c.statut === 'annulee') return { ...base, phase: 'annule', annule: true, actuelle: 0, legende: 'Commande annulée' }
  if (c.statut === 'livree' || s === 'livree') return { ...base, phase: 'arrive', progres: 1, actuelle: 5, legende: 'Livré · bon appétit !', sousLegende: l?.livree_at ? `Arrivé à ${heureCourte(l.livree_at)}` : null }
  if (s === 'recuperee') {
    const debut = new Date(l.recuperee_at).getTime()
    const fin = cible && cible.getTime() > debut + 5 * 60000 ? cible.getTime() : debut + 25 * 60000
    return { ...base, phase: 'route', progres: borne((maintenant - debut) / (fin - debut), 0.04, 0.94), actuelle: 3,
      legende: 'Ton plat est en route', sousLegende: `Arrivée vers ${heureCourte(new Date(fin).toISOString())}` }
  }
  if (s === 'acceptee' || s === 'externe' || s === 'externe_demandee') {
    const reste = l.retrait_at ? (new Date(l.retrait_at).getTime() - maintenant) / 60000 : 30
    return { ...base, phase: 'approche', progres: borne(1 - reste / 40, 0.15, 0.92), actuelle: 3, pret,
      legende: `${l.coursier_nom ? l.coursier_nom.split(' ')[0] : 'Ton livreur'} va chercher ton plat`, sousLegende: cible ? `Livraison prévue vers ${heureCourte(cible.toISOString())}` : null }
  }
  return { ...base, phase: c.statut === 'en_attente' ? 'attente' : 'cuisine', actuelle: c.statut === 'en_attente' ? 0 : pret ? 2 : 1,
    legende: c.statut === 'en_attente' ? 'En attente de paiement' : pret ? 'Plat prêt · on cherche ton livreur' : 'Ton plat est en cuisine',
    sousLegende: cible ? `Livraison prévue vers ${heureCourte(cible.toISOString())}` : null }
}
