# BeeCook (BKK)

Plateforme de plats faits maison : des cuisinières publient leurs plats, les clients commandent pour le lendemain, la livraison passe par un prestataire ou par des livreurs.

## Contenu actuel

- `maquettes/` : maquettes des écrans (accueil client, planning cuisinière, onboarding, charte d'hygiène, vérification, commande, messagerie, fournitures, admin). Ce sont des fichiers de design, pas encore l'application.

## À savoir

- Les fichiers `.dc.html` s'affichent dans l'éditeur de maquettes ; ouverts directement dans un navigateur, ils ne rendent pas correctement.
- Ne jamais commiter de clé ou de mot de passe. Les secrets vont dans un fichier `.env` local (voir `.env.example`), ignoré par Git.

## Lancer en local

```
cp .env.example .env
npm install
npm run dev
```

## En ligne

https://baziventillateur.github.io/beecook/ (mis à jour automatiquement à chaque envoi sur `main`).

## Base de données

Projet Supabase **covoitgo**, schéma séparé **`beecook`** (les comptes sont partagés avec covoitgo, les données non).
Les migrations sont dans `supabase/migrations/`.
