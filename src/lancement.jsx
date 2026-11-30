import React from 'react'
import { createRoot } from 'react-dom/client'
import Lancement from './Lancement.jsx'
import './index.css'
import { compterVisite } from './mesure.js'

compterVisite('lancement')

// L'invitation à installer arrive dès le chargement : on la garde pour l'étape « Installer ».
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  window.__beecookInvite = e
})

// Même service worker que l'appli (cache des photos, notifications push), un dossier au-dessus.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {})
}

// Lien de parrainage (?p=CODE) : gardé jusqu'à l'inscription.
try {
  const code = new URLSearchParams(window.location.search).get('p')
  if (code && /^[A-Za-z0-9]{4,12}$/.test(code)) localStorage.setItem('beecook-parrain', code.toUpperCase())
} catch {
  /* stockage indisponible */
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Lancement />
  </React.StrictMode>
)
