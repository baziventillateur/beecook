// Pictogrammes de la boutique (dessinés, avec un léger relief), à la place des émojis qui changent selon l'appareil.
const TRAIT = { fill: 'none', stroke: '#0A0A0E', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }

export function IconeCategorie({ categorie }) {
  if (categorie === 'pack') {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect x="5" y="13" width="22" height="15" rx="2.5" fill="#fff" {...TRAIT} />
        <rect x="3.5" y="9" width="25" height="5" rx="1.8" fill="#FF9F1C" {...TRAIT} />
        <path d="M16 9v19" {...TRAIT} />
        <path d="M16 9c-2-4-7-5-7-1.5S14 9 16 9c2 0 7-1.5 7-1.5S18 5 16 9z" fill="#FFF1C2" {...TRAIT} />
      </svg>
    )
  }
  if (categorie === 'hygiene') {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M10 29v-8.5c-2-1.5-4.2-4-4.2-6.2 0-1.3 1.5-1.8 2.4-.8L10 16V6.5a1.8 1.8 0 0 1 3.6 0V14V4.8a1.8 1.8 0 0 1 3.6 0V14V5.8a1.8 1.8 0 0 1 3.6 0V15V8.8a1.8 1.8 0 0 1 3.6 0V21c0 3-1.5 5-3 6v2" fill="#fff" {...TRAIT} />
        <path d="M10 24h13" {...TRAIT} />
      </svg>
    )
  }
  if (categorie === 'accessoire') {
    return (
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <path d="M11 4c0 3 2 5 5 5s5-2 5-5" {...TRAIT} />
        <path d="M10 9h12l1 6 3 13H6l3-13z" fill="#fff" {...TRAIT} />
        <path d="M9.5 15h13" {...TRAIT} />
        <rect x="12.5" y="18" width="7" height="5" rx="1" fill="#FFD84D" {...TRAIT} />
      </svg>
    )
  }
  // Emballages
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M4.5 12h23l-2.4 14.2a2 2 0 0 1-2 1.8H8.9a2 2 0 0 1-2-1.8z" fill="#E9C48A" {...TRAIT} />
      <path d="M3.5 8.5h25V12h-25z" fill="#fff" {...TRAIT} />
      <path d="M10 17h12" {...TRAIT} strokeOpacity=".5" />
    </svg>
  )
}

export function IconeBoutique() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M6 10h20l-1.5 17a2 2 0 0 1-2 1.8H9.5a2 2 0 0 1-2-1.8z" fill="#FFD84D" {...TRAIT} />
      <path d="M11.5 13V8.5a4.5 4.5 0 0 1 9 0V13" {...TRAIT} />
    </svg>
  )
}
