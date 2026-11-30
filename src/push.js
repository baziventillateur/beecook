import { supabase } from './supabase.js'

// Notifications sur le téléphone, même appli fermée (Web Push). Même principe que covoitgo.
export const pushPossible = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function enregistrement() {
  if (!pushPossible()) return null
  return (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.ready)
}

export async function pushActif() {
  if (!pushPossible() || Notification.permission !== 'granted') return false
  const reg = await navigator.serviceWorker.getRegistration()
  return !!(await reg?.pushManager.getSubscription())
}

function enOctets(base64url) {
  const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

export async function activerPush() {
  const reg = await enregistrement()
  if (!reg) throw new Error('Ce navigateur ne gère pas les notifications. Sur iPhone, ajoute d’abord l’appli à l’écran d’accueil.')
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('Notifications refusées : autorise-les dans les réglages du navigateur.')
  }
  const { data, error } = await supabase.functions.invoke('beecook-push', { body: { init: true } })
  if (error || !data?.public_key) throw new Error('Notifications indisponibles pour le moment.')
  const abo = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: enOctets(data.public_key) })
  const j = abo.toJSON()
  const r = await supabase.rpc('push_enregistrer', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth })
  if (r.error) throw new Error(r.error.message)
}
