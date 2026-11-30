// BeeCook — temps d'arrivée d'une livraison ou d'un colis, avec la circulation.
// Appelée par l'écran de suivi avec { jeton } (le jeton secret du suivi : client, expéditeur ou destinataire).
// Part de la vraie position du livreur quand son appli l'envoie, sinon du point de retrait.
// Circulation : TomTom (même clé que CovoitGo, qui ne quitte jamais le serveur). Sans clé ou si TomTom
// ne répond pas : itinéraire IGN (gratuit, sans circulation). Le résultat est gardé 90 s avec la position
// réelle, 10 min sans : quel que soit le nombre d'écrans ouverts, les appels au fournisseur restent rares.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  db: { schema: 'beecook' },
});
const TOMTOM_API_KEY = Deno.env.get('TOMTOM_API_KEY');
const JETON = /^[0-9a-f]{32}$/;
const MARGE_RETRAIT = 3; // minutes sur place pour récupérer le plat ou le colis

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Point = { lat: number; lng: number };
const point = (p: any): Point | null => {
  const lat = Number(p?.lat), lng = Number(p?.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 41 && lat <= 52 && lng >= -6 && lng <= 10 ? { lat, lng } : null;
};
type Trajet = { legs: number[]; retard: number | null; source: string };

const TOMTOM_MODE: Record<string, string> = { voiture: 'car', scooter: 'motorcycle', velo: 'bicycle', pied: 'pedestrian' };

// Durée de chaque tronçon (minutes) avec la circulation du moment.
async function tomtom(points: Point[], vehicule: string): Promise<Trajet | null> {
  if (!TOMTOM_API_KEY) return null;
  const chemin = points.map((p) => `${p.lat},${p.lng}`).join(':');
  const url = new URL(`https://api.tomtom.com/routing/1/calculateRoute/${chemin}/json`);
  url.searchParams.set('key', TOMTOM_API_KEY);
  url.searchParams.set('traffic', 'true');
  url.searchParams.set('travelMode', TOMTOM_MODE[vehicule] ?? 'car');
  url.searchParams.set('routeRepresentation', 'summaryOnly');
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      console.error('TomTom', res.status);
      return null;
    }
    const route = (await res.json())?.routes?.[0];
    const legs = (route?.legs ?? []).map((l: any) => Number(l?.summary?.travelTimeInSeconds) / 60);
    if (!legs.length || legs.some((m: number) => !Number.isFinite(m) || m < 0)) return null;
    return { legs, retard: Math.round((Number(route?.summary?.trafficDelayInSeconds) || 0) / 60), source: 'tomtom' };
  } catch {
    return null;
  }
}

// Itinéraire IGN (gratuit, sans circulation), en secours.
async function ign(points: Point[], vehicule: string): Promise<Trajet | null> {
  const [a, ...reste] = points;
  const b = reste.pop()!;
  const url = new URL('https://data.geopf.fr/navigation/itineraire');
  url.searchParams.set('resource', 'bdtopo-osrm');
  url.searchParams.set('start', `${a.lng},${a.lat}`);
  url.searchParams.set('end', `${b.lng},${b.lat}`);
  if (reste.length) url.searchParams.set('intermediates', reste.map((p) => `${p.lng},${p.lat}`).join('|'));
  url.searchParams.set('profile', vehicule === 'pied' || vehicule === 'velo' ? 'pedestrian' : 'car');
  url.searchParams.set('optimization', 'fastest');
  url.searchParams.set('getSteps', 'false');
  url.searchParams.set('timeUnit', 'minute');
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const r = await res.json();
    const parMinute: Record<string, number> = { minute: 1, second: 1 / 60, hour: 60 };
    const f = parMinute[String(r.timeUnit ?? 'minute')] ?? 1;
    const vitesse = vehicule === 'velo' ? 1 / 3.5 : 1; // à vélo, environ 3,5 fois plus vite qu'à pied
    const portions = Array.isArray(r.portions) && r.portions.length === points.length - 1 ? r.portions : [r];
    const legs = portions.map((p: any) => Number(p.duration) * f * vitesse);
    if (legs.some((m: number) => !Number.isFinite(m) || m < 0)) return null;
    return { legs, retard: null, source: 'ign' };
  } catch {
    return null;
  }
}

async function trajet(points: Point[], vehicule: string) {
  return (await tomtom(points, vehicule)) ?? (await ign(points, vehicule));
}

// Coordonnées de l'adresse du client (une seule fois par livraison).
async function geocoder(adresse: string): Promise<Point | null> {
  try {
    const url = new URL('https://data.geopf.fr/geocodage/search');
    url.searchParams.set('q', adresse);
    url.searchParams.set('limit', '1');
    url.searchParams.set('index', 'address');
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const f = (await res.json())?.features?.[0];
    if (!f || Number(f.properties?.score) < 0.4) return null;
    const [lng, lat] = f.geometry?.coordinates ?? [];
    return point({ lat, lng });
  } catch {
    return null;
  }
}

const sortie = (t: any) => ({
  phase: t.phase, minutes: t.minutes, retrait_min: t.retrait_min, retard_min: t.retard_min,
  gps: t.gps, source: t.source, calcule_at: t.calcule_at,
});

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, raison: 'methode' }, 405);
  const body = await req.json().catch(() => null);
  const jeton = typeof body?.jeton === 'string' ? body.jeton : '';
  if (!JETON.test(jeton)) return json({ ok: false, raison: 'jeton' }, 400);

  const { data: e, error } = await supabase.rpc('_trajet_entrees', { p_jeton: jeton });
  if (error) {
    console.error('entrees', error.message);
    return json({ ok: false, raison: 'base' }, 500);
  }
  if (!e) return json({ ok: false, raison: 'introuvable' }, 404);
  if (!e.actif) return json({ ok: false, raison: 'termine' });

  const pos = point(e.pos);
  const gps = !!pos;
  const cache = e.cache;
  if (cache && cache.phase === e.phase && cache.gps === gps) {
    const age = (Date.now() - new Date(cache.calcule_at).getTime()) / 1000;
    if (age < (gps ? 90 : 600)) return json({ ok: true, trajet: sortie(cache), cache: true });
  }

  const dep = point(e.dep);
  let dest = point(e.dest);
  if (!dest && e.commande_id && e.adresse_client) {
    dest = await geocoder(e.adresse_client);
    if (dest) await supabase.from('livraisons').update({ dest_lat: dest.lat, dest_lng: dest.lng }).eq('commande_id', e.commande_id);
  }
  if (!dep || !dest) return json({ ok: false, raison: 'adresse' });

  let minutes: number | null = null, retrait: number | null = null, retard: number | null = null, source = '';
  if (e.phase === 'approche' && pos) {
    const r = await trajet([pos, dep, dest], e.vehicule);
    if (r && r.legs.length === 2) {
      retrait = Math.round(r.legs[0]);
      minutes = Math.round(r.legs[0] + MARGE_RETRAIT + r.legs[1]);
      retard = r.retard; source = r.source;
    }
  } else {
    const r = await trajet([e.phase === 'route' && pos ? pos : dep, dest], e.vehicule);
    if (r) {
      minutes = Math.round(r.legs.reduce((s, m) => s + m, 0));
      retard = r.retard; source = r.source;
    }
  }
  if (minutes == null) return json({ ok: false, raison: 'fournisseur' });

  const ligne = {
    jeton, phase: e.phase, minutes: Math.max(1, minutes), retrait_min: retrait, retard_min: retard,
    gps, source, calcule_at: new Date().toISOString(),
  };
  const { error: err } = await supabase.from('trajets').upsert(ligne);
  if (err) console.error('trajets', err.message);
  return json({ ok: true, trajet: sortie(ligne) });
});
