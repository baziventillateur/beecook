// Types de plats et étiquettes : mêmes valeurs que dans la base (plats.categorie, plats.etiquettes).
export const CATEGORIES = [['entree', 'Entrées'], ['plat', 'Plats'], ['dessert', 'Desserts'], ['boisson', 'Boissons']]
export const CATEGORIE_UN = { entree: 'Entrée', plat: 'Plat', dessert: 'Dessert', boisson: 'Boisson' }
export const ETIQUETTES = [
  ['poisson', 'Poisson'], ['viande', 'Viande'], ['volaille', 'Volaille'], ['vegetarien', 'Végétarien'],
  ['vegan', 'Végan'], ['halal', 'Halal'], ['epice', 'Épicé'], ['sans_gluten', 'Sans gluten'],
]
export const ETIQUETTE_NOM = Object.fromEntries(ETIQUETTES)

// Note « juste » : un plat avec une seule note de 5 ne passe pas devant un plat noté 4,8 par 30 clients.
export function score(note, nb) {
  const C = 3
  const M = 4
  return (C * M + (Number(note) || 0) * (nb || 0)) / (C + (nb || 0))
}
