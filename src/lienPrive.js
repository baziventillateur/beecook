import { useEffect, useState } from 'react'
import { supabase } from './supabase.js'

// Pièces du dossier livreur : stockage privé, ouvertes par un lien temporaire (10 min).
export const BUCKET_LIVREURS = 'beecook-livreurs'

export function useLienPrive(chemin) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    setUrl(null)
    if (!chemin) return
    supabase.storage.from(BUCKET_LIVREURS).createSignedUrl(chemin, 600).then(({ data }) => setUrl(data?.signedUrl || null))
  }, [chemin])
  return url
}
