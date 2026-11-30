import { supabase, BUCKET } from './supabase.js'

// Chaque photo est réduite dans le téléphone avant l'envoi : une version 1200 px pour la fiche,
// une miniature 320 px pour les listes. Moins de données envoyées et téléchargées.
const GRANDE = 1200
const MINI = 320

async function charger(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      /* repli ci-dessous */
    }
  }
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Image illisible'))
    img.src = URL.createObjectURL(file)
  })
}

function reduire(source, max) {
  const ratio = Math.min(1, max / Math.max(source.width, source.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(source.width * ratio)
  canvas.height = Math.round(source.height * ratio)
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      // Certains navigateurs ne savent pas produire du WebP : on passe alors en JPEG.
      if (blob && blob.type === 'image/webp') return resolve(blob)
      canvas.toBlob((jpeg) => resolve(jpeg), 'image/jpeg', 0.8)
    }, 'image/webp', 0.8)
  })
}

// Version JPEG légère (1024 px) de la photo, en base64, pour l'analyse par l'IA.
export async function photoPourIA(file) {
  const source = await charger(file)
  const ratio = Math.min(1, 1024 / Math.max(source.width, source.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(source.width * ratio)
  canvas.height = Math.round(source.height * ratio)
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height)
  const dataUrl = canvas.toDataURL('image/jpeg', 0.8)
  return { media_type: 'image/jpeg', image: dataUrl.split(',')[1] }
}

// Renvoie le chemin de la grande photo (la miniature porte le même nom suivi de « -mini »).
export async function envoyerPhoto(file, userId) {
  const source = await charger(file)
  const [grande, mini] = await Promise.all([reduire(source, GRANDE), reduire(source, MINI)])
  const ext = grande.type === 'image/webp' ? 'webp' : 'jpg'
  const id = crypto.randomUUID()
  const chemin = `${userId}/${id}.${ext}`
  const cheminMini = `${userId}/${id}-mini.${ext}`
  // Nom unique à chaque photo : le cache peut la garder un an sans risque d'afficher une vieille version.
  const options = { cacheControl: '31536000', contentType: grande.type, upsert: false }
  const r1 = await supabase.storage.from(BUCKET).upload(chemin, grande, options)
  if (r1.error) throw r1.error
  const r2 = await supabase.storage.from(BUCKET).upload(cheminMini, mini, { ...options, contentType: mini.type })
  if (r2.error) throw r2.error
  return chemin
}

export async function supprimerPhoto(chemin) {
  if (!chemin) return
  await supabase.storage.from(BUCKET).remove([chemin, chemin.replace(/\.(webp|jpg)$/, '-mini.$1')])
}
