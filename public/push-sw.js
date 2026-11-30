// Réception des notifications BeeCook quand l'appli est fermée (chargé par le service worker).
self.addEventListener('push', (event) => {
  let d = {}
  try {
    d = event.data ? event.data.json() : {}
  } catch (e) {
    d = {}
  }
  event.waitUntil(
    self.registration.showNotification(d.title || 'BeeCook', {
      body: d.body || '',
      icon: d.icon || 'icon-192.png',
      badge: 'favicon.png',
      tag: d.tag,
      renotify: true,
      data: { url: d.url },
    }),
  )
})

// Trois espaces sur le même site : l'appli, la page de lancement et l'appli livreur (installée à part).
// Une notification ouvre le bon espace, et réutilise sa fenêtre si elle est déjà ouverte.
function espace(chemin) {
  if (chemin.includes('/livreur/')) return 'livreur'
  if (chemin.includes('/lancement/')) return 'lancement'
  return 'appli'
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope
  const cible = espace(new URL(url, self.registration.scope).pathname)
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((liste) => {
      for (const c of liste) {
        if ('focus' in c && espace(new URL(c.url).pathname) === cible) {
          c.postMessage({ type: 'ouvrir', url })
          return c.focus()
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
