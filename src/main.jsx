import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { compterVisite } from './mesure.js'

// Audience (sans cookie) : lien de suivi d'un colis, page publique d'une cuisinière, ou l'appli.
const params = new URLSearchParams(window.location.search)
compterVisite(params.get('suivi') ? 'suivi' : params.get('c') ? 'vitrine' : 'appli')

// Un lien de suivi porte un jeton privé : la page ne doit pas être indexée par les moteurs de recherche.
if (params.get('suivi')) {
  const robots = document.createElement('meta')
  robots.name = 'robots'
  robots.content = 'noindex'
  document.head.appendChild(robots)
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
