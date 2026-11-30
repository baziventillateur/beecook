import { useEffect, useRef, useState } from 'react'
import Auth from './Auth.jsx'
import { useLangue, ChoixLangue } from './langue.jsx'
import Icone from './IconesLivreur.jsx'
import LiensLegaux from './LiensLegaux.jsx'

// Page d'accueil de l'appli livreur : ce qu'on y fait, en mots simples, et l'inscription.
const ROUTE = 'M62 268 C 62 206, 132 214, 150 166 S 236 118, 238 72'

// La scène du haut : une course arrive, le scooter va de la cuisinière au client, la course est payée.
function Scene() {
  const { t, euros } = useLangue()
  return (
    <div className="scene" aria-hidden="true">
      <div className="scene-ecran">
        <svg viewBox="0 0 300 340" className="scene-carte">
          <rect width="300" height="340" rx="22" fill="#15151c" />
          <g stroke="#22222b" strokeWidth="14" strokeLinecap="round" fill="none">
            <path d="M-10 110 H310M-10 220 H310M90 -10 V350M200 -10 V350M-10 300 L120 160 L310 40" />
          </g>
          <g stroke="#2c2c37" strokeWidth="2" strokeDasharray="6 8" fill="none"><path d="M-10 110 H310M-10 220 H310M90 -10 V350M200 -10 V350" /></g>
          <rect x="214" y="236" width="70" height="52" rx="10" fill="#1d2a1f" />
          <path className="scene-route-fond" d={ROUTE} fill="none" stroke="#3a3a46" strokeWidth="7" strokeLinecap="round" />
          <path className="scene-route" d={ROUTE} fill="none" stroke="url(#scene-miel)" strokeWidth="7" strokeLinecap="round" />
          <defs>
            <linearGradient id="scene-miel" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#FFD84D" /><stop offset="1" stopColor="#FF9F1C" /></linearGradient>
          </defs>
          <g transform="translate(62 268)">
            <circle r="20" fill="#0A0A0E" stroke="#FFD84D" strokeWidth="2.5" />
            <path d="M-9 3 0-6 9 3M-6 1v8h12V1" fill="none" stroke="#FFD84D" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </g>
          <g transform="translate(238 72)">
            <path d="M0-26c-11 0-19 8-19 18 0 13 19 28 19 28s19-15 19-28c0-10-8-18-19-18z" fill="#FF9F1C" />
            <circle cy="-8" r="6.5" fill="#fff" />
          </g>
          <g>
            <circle r="17" fill="#FFD84D" stroke="#0A0A0E" strokeWidth="3" />
            <g transform="translate(-10 -10) scale(0.84)" fill="none" stroke="#0A0A0E" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="6" cy="17" r="2.6" /><circle cx="18" cy="17" r="2.6" /><path d="M8.6 17h6.8M3.5 13.5h7.5l1.5-5h3.5l2.5 8.5M15 5.5h2.5" />
            </g>
            <animateMotion dur="8s" repeatCount="indefinite" path={ROUTE} keyPoints="0;0;1;1" keyTimes="0;0.22;0.72;1" calcMode="linear" />
          </g>
        </svg>
        <div className="scene-notif">
          <span className="scene-cloche"><Icone nom="cloche" taille={16} /></span>
          <div>
            <b>{t('scene_nouvelle')}</b>
            <span>Argenteuil → Bezons</span>
          </div>
          <strong>{euros(590)}</strong>
          <span className="scene-accepter">{t('scene_accepter')}</span>
        </div>
        <div className="scene-paye"><Icone nom="check" taille={16} epaisseur={3} /> {t('scene_paye')} · {euros(590)}</div>
      </div>
    </div>
  )
}

export default function AccueilLivreur() {
  const { t } = useLangue()
  const inscription = useRef(null)
  const bouton = useRef(null)
  const [collant, setCollant] = useState(false)

  // Les éléments apparaissent quand on arrive dessus ; le bouton du bas reste visible tant que l'inscription n'est pas à l'écran.
  useEffect(() => {
    const vus = new IntersectionObserver((entrees) => entrees.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('visible'); vus.unobserve(e.target) }
    }), { threshold: 0.2 })
    document.querySelectorAll('.revele').forEach((el) => vus.observe(el))
    const etat = { haut: true, bas: false }
    const suivi = new IntersectionObserver((entrees) => {
      entrees.forEach((e) => { etat[e.target === bouton.current ? 'haut' : 'bas'] = e.isIntersecting })
      setCollant(!etat.haut && !etat.bas)
    })
    if (bouton.current) suivi.observe(bouton.current)
    if (inscription.current) suivi.observe(inscription.current)
    return () => { vus.disconnect(); suivi.disconnect() }
  }, [])

  function commencer() {
    inscription.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setTimeout(() => inscription.current?.querySelector('input')?.focus({ preventScroll: true }), 600)
  }

  const etapes = [
    ['telephone', 'al_etape1_titre', 'al_etape1_texte'],
    ['bouclier', 'al_etape2_titre', 'al_etape2_texte'],
    ['cloche', 'al_etape3_titre', 'al_etape3_texte'],
    ['euro', 'al_etape4_titre', 'al_etape4_texte'],
  ]
  const atouts = [
    ['etoile', 'al_atout1_titre', 'al_atout1_texte'],
    ['main', 'al_atout2_titre', 'al_atout2_texte'],
    ['euro', 'al_atout3_titre', 'al_atout3_texte'],
  ]
  const besoins = [
    ['piece', 'al_besoin1'], ['mallette', 'al_besoin2'], ['sac', 'al_besoin3'], ['scooter', 'al_besoin4'], ['telephone', 'al_besoin5'],
  ]

  return (
    <main className="al">
      <section className="al-hero">
        <header className="al-entete">
          <div className="nav-marque" style={{ display: 'flex' }}>
            <img src="../logo.png" alt="" width="115" height="96" />
            <span>BeeCook</span>
            <span className="badge">{t('livreur')}</span>
          </div>
          <div className="al-entete-droite">
            <ChoixLangue sombre court />
            <button className="btn clair petit" onClick={commencer}>{t('se_connecter')}</button>
          </div>
        </header>
        <div className="al-hero-contenu">
          <div className="al-hero-texte">
            <span className="places sombre"><span className="places-point" />{t('places_limitees_ville')}</span>
            <h1>{t('al_titre')}</h1>
            <p>{t('al_sous_titre')}</p>
            <button ref={bouton} className="btn miel bouton-geant" onClick={commencer}>{t('commencer_maintenant')}</button>
            <ul className="al-garanties">
              <li><Icone nom="check" taille={16} epaisseur={2.6} /> {t('al_gratuit')}</li>
              <li><Icone nom="horloge" taille={16} /> {t('al_dix_minutes')}</li>
            </ul>
          </div>
          <Scene />
        </div>
      </section>

      <section className="al-section">
        <h2>{t('al_comment')}</h2>
        <ol className="al-etapes">
          {etapes.map(([icone, titre, texte], i) => (
            <li key={titre} className="revele" style={{ transitionDelay: `${i * 120}ms` }}>
              <span className="al-etape-icone"><Icone nom={icone} taille={28} /><em>{i + 1}</em></span>
              <div><b>{t(titre)}</b><span>{t(texte)}</span></div>
            </li>
          ))}
        </ol>
      </section>

      <section className="al-section al-pourquoi">
        <h2>{t('al_pourquoi')}</h2>
        <div className="al-atouts">
          {atouts.map(([icone, titre, texte], i) => (
            <div key={titre} className="al-atout revele" style={{ transitionDelay: `${i * 120}ms` }}>
              <span className="al-atout-icone"><Icone nom={icone} taille={26} /></span>
              <b>{t(titre)}</b>
              <span>{t(texte)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="al-section">
        <h2>{t('al_besoin')}</h2>
        <ul className="al-besoins revele">
          {besoins.map(([icone, texte]) => <li key={texte}><span><Icone nom={icone} taille={22} /></span>{t(texte)}</li>)}
        </ul>
        <p className="al-note">{t('al_pas_siret')}</p>
      </section>

      <section className="al-section" id="inscription">
        <div className="al-inscription" ref={inscription}>
          <span className="places"><span className="places-point" />{t('places_limitees_ville')}</span>
          <h2>{t('al_inscription_titre')}</h2>
          <p className="muted">{t('al_inscription_texte')}</p>
          <Auth
            sansCadre
            intro={<></>}
            bouton={t('auth_recevoir_code')}
            textes={{
              email: t('auth_email'), aide: t('auth_aide'), envoi: t('auth_envoi'), code: t('auth_code'),
              codeEnvoye: (email) => <>{t('auth_code_envoye')} <b dir="ltr">{email}</b>. {t('auth_indesirables')}</>,
              connecter: t('auth_connecter'), verification: t('auth_verification'), changer: t('auth_changer'), incorrect: t('auth_incorrect'),
              accepte: <>{t('legal_avant')} <a href="../conditions/" target="_blank" rel="noopener">{t('legal_conditions')}</a> {t('legal_et')}{' '}
                <a href="../confidentialite/" target="_blank" rel="noopener">{t('legal_confidentialite')}</a> {t('legal_fr')}</>,
            }}
            bas={<p className="muted">{t('al_meme_compte')}</p>}
          />
        </div>
      </section>

      <footer className="al-pied">
        <a href="../">{t('al_lien_beecook')}</a>
        <LiensLegaux textes={{ conditions: t('legal_conditions'), confidentialite: t('legal_confidentialite'), mentions: t('legal_mentions') }} />
      </footer>

      <div className={`al-collant ${collant ? 'visible' : ''}`}>
        <button className="btn miel large" onClick={commencer} tabIndex={collant ? 0 : -1}>{t('commencer_maintenant')}</button>
      </div>
    </main>
  )
}
