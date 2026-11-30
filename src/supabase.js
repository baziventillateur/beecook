import { createClient } from '@supabase/supabase-js'

// Clés lues depuis .env (jamais écrites dans le code).
const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase = url && anonKey ? createClient(url, anonKey) : null
