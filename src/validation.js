// Vérifications communes des formulaires (le serveur revérifie de son côté).

// Téléphone français (06 12 34 56 78) ou international (+33…, 0033…).
export function telephoneValide(s) {
  const x = String(s || '').replace(/[\s.()-]/g, '')
  return /^0[1-9]\d{8}$/.test(x) || /^00[1-9]\d{7,14}$/.test(x) || /^\+[1-9]\d{7,14}$/.test(x)
}

// Le message n'apparaît qu'une fois le numéro assez long pour être jugé.
export function erreurTelephone(s) {
  return String(s || '').replace(/\D/g, '').length >= 10 && !telephoneValide(s) ? 'Numéro invalide : 06 12 34 56 78 ou +33 6 12 34 56 78' : ''
}
