// Les fichiers de public/ (logo, icônes) sont à la racine de l'appli ; la page de lancement est un dossier plus bas.
export const RACINE = /\/(lancement|livreur)\/?/.test(location.pathname) ? '../' : './'
