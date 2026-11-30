// Illustration affichée quand un plat n'a pas encore de photo.
export default function Assiette() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      <defs>
        <radialGradient id="assiette-fond" cx="40%" cy="35%" r="65%">
          <stop offset="0" stopColor="#FFF6DC" />
          <stop offset="1" stopColor="#E2B75E" />
        </radialGradient>
      </defs>
      <rect width="100" height="100" fill="#FFF1C2" />
      <ellipse cx="50" cy="66" rx="42" ry="12" fill="#0A0A0E" opacity=".18" />
      <ellipse cx="50" cy="58" rx="44" ry="22" fill="#FFFFFF" />
      <ellipse cx="50" cy="56" rx="37" ry="16" fill="#C9742E" />
      <path d="M20 54 Q50 24 80 54 Q50 64 20 54Z" fill="url(#assiette-fond)" />
      <circle cx="38" cy="50" r="5" fill="#A65A22" />
      <circle cx="58" cy="47" r="5" fill="#8E4A1C" />
      <ellipse cx="66" cy="54" rx="3.5" ry="2.2" fill="#F08A24" />
      <circle cx="72" cy="50" r="2.6" fill="#F2B84B" />
      <circle cx="28" cy="50" r="2.4" fill="#F2B84B" />
      <circle cx="62" cy="40" r="1.5" fill="#3E8E41" />
    </svg>
  )
}

// Miniature sur téléphone ; le navigateur prend la grande photo si la carte est large (grille sur ordinateur).
export function PhotoPlat({ url, grande, nom, sizes }) {
  if (!url) return <Assiette />
  if (grande && sizes) {
    return <img src={url} srcSet={`${url} 320w, ${grande} 1200w`} sizes={sizes} alt={nom} loading="lazy" decoding="async" />
  }
  return <img src={url} alt={nom} loading="lazy" decoding="async" />
}
