import React from 'react'
import { createRoot } from 'react-dom/client'
import AppLivreur from './AppLivreur.jsx'
import './index.css'
import { compterVisite } from './mesure.js'

compterVisite('livreur')

// L'invitation à installer arrive dès le chargement : on la garde pour l'étape « Installer ».
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  window.__beecookInvite = e
})

// Même service worker que l'appli (fichier un dossier au-dessus), mais limité au dossier livreur/ :
// l'appli livreur s'installe et reçoit ses notifications à part.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('../sw.js', { scope: './' }).catch(() => {})
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppLivreur />
  </React.StrictMode>
)
