import { useEffect, useState } from 'react'
import { supabase, messageErreur } from './supabase.js'
import { Liste, Kpi } from './AdminCommun.jsx'

// Audience : visites comptées sans cookie (table visites) et inscriptions, sur 7, 30 ou 90 jours.
const PAGES = { appli: 'Appli', lancement: 'Page de lancement', livreur: 'Appli livreur', vitrine: 'Page d’une cuisinière', suivi: 'Suivi d’un colis' }
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)} %` : '–')

export default function AdminAudience() {
  const [jours, setJours] = useState(30)
  const [vue, setVue] = useState(null)
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    let fini = false
    supabase.rpc('admin_audience', { p_jours: jours }).then(({ data, error }) => {
      if (fini) return
      if (error) return setErreur(messageErreur(error))
      setErreur('')
      setVue(data)
    })
    return () => { fini = true }
  }, [jours])

  const max = Math.max(1, ...(vue?.par_jour || []).map((j) => j.visites))
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8 }}>
        <h1>Audience</h1>
        <div className="segments petits" role="tablist" aria-label="Période">
          {[7, 30, 90].map((n) => (
            <button key={n} role="tab" aria-selected={jours === n} className={jours === n ? 'actif' : ''} onClick={() => setJours(n)}>{n} j</button>
          ))}
        </div>
      </div>
      <p className="muted" style={{ fontSize: 11 }}>Visites comptées sans cookie, une par page ouverte dans un onglet. Tes propres visites ne sont pas comptées.</p>
      {erreur && <div className="bandeau alerte">{erreur}</div>}
      {!vue && !erreur && <p className="muted">Chargement…</p>}
      {vue && (
        <>
          <div className="kpis">
            <Kpi nom={`Visites (${vue.jours} j)`} valeur={vue.total} />
            <Kpi nom="Aujourd’hui" valeur={vue.aujourdhui} />
            <Kpi nom={`Inscrits (${vue.jours} j)`} valeur={vue.inscrits} aide="Nouveaux comptes BeeCook sur la période." />
            <Kpi nom="Visites → inscription" valeur={pct(vue.inscrits, vue.total)} aide="Inscrits divisés par visites : une idée de la conversion." />
            <Kpi nom="Sur mobile" valeur={pct(vue.mobile, vue.total)} />
            <Kpi nom="Depuis l’appli installée" valeur={pct(vue.installe, vue.total)} />
          </div>

          <div className="carte audience-graphe">
            <div className="audience-legende"><span><i className="pastille-visites" /> Visites</span><span><i className="pastille-inscrits" /> Inscriptions</span></div>
            <div className="audience-barres" role="img" aria-label={`Visites par jour sur ${vue.jours} jours, maximum ${max}`}>
              {vue.par_jour.map((j) => (
                <div key={j.jour} className="audience-jour" title={`${new Date(j.jour).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} : ${j.visites} visite${j.visites > 1 ? 's' : ''}, ${j.inscrits} inscription${j.inscrits > 1 ? 's' : ''}`}>
                  <div className="audience-visites" style={{ height: `${(j.visites / max) * 100}%` }} />
                  {j.inscrits > 0 && <div className="audience-inscrits" style={{ bottom: `${Math.min(100, (j.inscrits / max) * 100)}%` }} />}
                </div>
              ))}
            </div>
          </div>

          <div className="grille-admin">
            <Liste titre="Pages" elements={vue.pages} nb={5} vide="Pas encore de visite."
              rendu={(p) => <div key={p.nom} className="rang"><span>{PAGES[p.nom] || p.nom}</span><b>{p.visites}</b></div>} />
            <Liste titre="D’où viennent les visiteurs" elements={vue.sources} nb={8} vide="Pas encore de visite."
              rendu={(s) => <div key={s.nom} className="rang"><span>{s.nom === 'direct' ? 'Accès direct ou lien partagé' : s.nom}</span><b>{s.visites}</b></div>} />
          </div>
        </>
      )}
    </>
  )
}
