// Pictogrammes de l'appli livreur (traits simples, lisibles en petit comme en grand).
const TRACES = {
  personne: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" /></>,
  telephone: <><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M10.5 18.5h3" /></>,
  maison: <><path d="M3.5 11 12 4l8.5 7" /><path d="M5.5 9.5V20h13V9.5" /><path d="M10 20v-5h4v5" /></>,
  visage: <><ellipse cx="12" cy="12" rx="7" ry="8.5" /><circle cx="9.3" cy="10.5" r=".9" fill="currentColor" /><circle cx="14.7" cy="10.5" r=".9" fill="currentColor" /><path d="M9.5 15c1.4 1.2 3.6 1.2 5 0" /></>,
  appareil: <><path d="M3.5 8h3.5l2-3h6l2 3h3.5v11.5h-17z" /><circle cx="12" cy="13" r="3.6" /></>,
  dossier: <><path d="M3 6.5h6l2 2h10v10.5H3z" /><path d="M12 11.5v5M9.5 14 12 11.5 14.5 14" /></>,
  carte: <><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" /></>,
  velo: <><circle cx="5.5" cy="16.5" r="3.5" /><circle cx="18.5" cy="16.5" r="3.5" /><path d="M5.5 16.5 9 9h6l3.5 7.5M9 9 12 16.5h-1M14 6h2.5l1 3" /></>,
  scooter: <><circle cx="6" cy="17" r="2.6" /><circle cx="18" cy="17" r="2.6" /><path d="M8.6 17h6.8M3.5 13.5h7.5l1.5-5h3.5l2.5 8.5M15 5.5h2.5" /><path d="M4 9.5h5v4H4z" /></>,
  voiture: <><path d="M3.5 16.5v-4l2-5h13l2 5v4z" /><circle cx="7.5" cy="16.5" r="2" /><circle cx="16.5" cy="16.5" r="2" /><path d="M5.5 12.5h13" /></>,
  pied: <><circle cx="13" cy="4.5" r="2" /><path d="M10 21l2-6-2.5-2.5L11 8l3 2.5 3 1M12 15l3 6M11 8 7.5 10l-1 3.5" /></>,
  sac: <><path d="M4 8.5h16V20H4z" /><path d="M8 8.5V6a4 4 0 0 1 8 0v2.5" /><path d="M4 12.5h16" /></>,
  casque: <><path d="M4 15a8 8 0 0 1 16 0v2H4z" /><path d="M12 7v4M4 15h8" /></>,
  support: <><rect x="8" y="3" width="8" height="13" rx="1.8" /><path d="M6 9v4M18 9v4M12 16v5M9 21h6" /></>,
  batterie: <><rect x="3" y="7" width="16" height="10" rx="2" /><path d="M21 10.5v3M10.5 9l-2 3.5h4L10.5 15" /></>,
  gilet: <><path d="M8 3 5 6v15h5l2-6 2 6h5V6l-3-3-4 4z" /><path d="M5 12h14" /></>,
  piece: <><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><circle cx="8" cy="11" r="2.2" /><path d="M4.8 16.2c.7-1.6 1.9-2.4 3.2-2.4s2.5.8 3.2 2.4M14 10h5M14 13.5h4" /></>,
  passeport: <><rect x="5" y="2.5" width="14" height="19" rx="2" /><circle cx="12" cy="10" r="3.2" /><path d="M8.8 10h6.4M12 6.8c1 1 1.4 2 1.4 3.2s-.4 2.2-1.4 3.2M9 17h6" /></>,
  sejour: <><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M5.5 9h5M5.5 12h7M5.5 15h4" /><circle cx="16.5" cy="12" r="2.8" /><path d="M16.5 9.2v5.6" /></>,
  mallette: <><rect x="3" y="7.5" width="18" height="12" rx="2" /><path d="M9 7.5V5h6v2.5M3 12.5h18M11 12.5v2h2v-2" /></>,
  document: <><path d="M6 2.5h8.5L19 7v14.5H6z" /><path d="M14 2.5V7h5M9 12h7M9 15.5h7M9 9h3" /></>,
  banque: <><path d="M3 9.5 12 4l9 5.5M4.5 9.5h15M6 12v6M10 12v6M14 12v6M18 12v6M3.5 20.5h17" /></>,
  check: <path d="M5 12.5 10 17.5 19 7" />,
  croix: <path d="M6 6l12 12M18 6 6 18" />,
  retour: <path d="M15 5l-7 7 7 7" />,
  suivant: <path d="M9 5l7 7-7 7" />,
  cloche: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  euro: <><path d="M17.5 6.5A7 7 0 1 0 17.5 17.5" /><path d="M4.5 10.5h9M4.5 13.5h9" /></>,
  horloge: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  etoile: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z" />,
  soleil: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" /></>,
  lunettes: <><circle cx="7" cy="13" r="3.5" /><circle cx="17" cy="13" r="3.5" /><path d="M10.5 13h3M3.5 12 2 9M20.5 12 22 9" /><path d="M3 3l18 18" /></>,
  reflet: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 15l4-4M10 16l6-6" /></>,
  coins: <><path d="M3 8V4h4M17 4h4v4M21 16v4h-4M7 20H3v-4" /></>,
  plaque: <><rect x="2.5" y="7.5" width="19" height="9" rx="1.8" /><path d="M6 7.5v9M9 12h9" /></>,
  calendrier: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></>,
  main: <><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11.5V4a1.5 1.5 0 0 1 3 0v7.5M14 11.5V5.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6 7-2.6 0-4.2-1.4-5.4-3.6L4 14.5a1.5 1.5 0 0 1 2.6-1.5L8 15" /></>,
  colis: <><path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z" /><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9M7.8 5.2l8.5 4.5" /></>,
  plat: <><path d="M3 17.5h18M5 17.5a7 7 0 0 1 14 0" /><path d="M12 8.5V6.5M10 6.5h4" /></>,
  bouclier: <><path d="M12 3 5 6v5.5c0 4.3 3 8 7 9.5 4-1.5 7-5.2 7-9.5V6z" /><path d="M9 12l2 2 4-4" /></>,
}

export default function Icone({ nom, taille = 22, epaisseur = 1.8, ...reste }) {
  return (
    <svg viewBox="0 0 24 24" width={taille} height={taille} fill="none" stroke="currentColor" strokeWidth={epaisseur}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...reste}>
      {TRACES[nom] || TRACES.check}
    </svg>
  )
}

// Grand pictogramme en tête d'écran (pastille miel avec profondeur).
export function Pictogramme({ nom }) {
  return <div className="pictogramme"><Icone nom={nom} taille={34} epaisseur={1.7} /></div>
}
