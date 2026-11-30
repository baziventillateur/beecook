// Livraison BeeCook : les livreurs BeeCook d'abord (tout se passe en base), puis Stuart si personne n'a pris
// la course à temps. Les clés Stuart sont des secrets Supabase (STUART_CLIENT_ID, STUART_CLIENT_SECRET),
// jamais dans le code. Environnement (sandbox / production) : réglage « stuart_env » modifiable dans l'admin.
//  - { action: 'etat' }                       : prestataire configuré ? (sans connexion)
//  - { action: 'devis', plat_id, date, heure, prenom, telephone, adresse, code_postal, ville, complement }
//                                             : prix de la livraison (client connecté), valable 30 minutes
//  - { action: 'creer', commande_id }         : appelée par la base à la bascule : crée la course chez Stuart
//  - { action: 'synchro', commande_id }       : relit la course chez Stuart
//  - { action: 'annuler', commande_id }       : appelée par la base quand la commande est annulée
//  - { action: 'test' }                       : admin : jeton + prix d'essai chez Stuart
//  - POST ?cle=… (webhook Stuart)             : relit la course concernée chez Stuart (le contenu reçu n'est jamais cru tel quel)
import { createClient } from 'jsr:@supabase/supabase-js@2';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  db: { schema: 'beecook' },
});
const CLIENT_ID = Deno.env.get('STUART_CLIENT_ID') ?? '';
const CLIENT_SECRET = Deno.env.get('STUART_CLIENT_SECRET') ?? '';
const CONFIGURE = !!(CLIENT_ID && CLIENT_SECRET);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CRENEAUX = ['11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const maintenant = () => new Date().toISOString();
const cents = (x: unknown) => (x === null || x === undefined || x === '' ? null : Math.round(Number(x) * 100));
const heureFr = (iso: string) =>
  new Date(iso).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).replace(':', 'h');

class ErreurStuart extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function reglage(cle: string, defaut: string) {
  const { data } = await supabase.from('reglages').select('valeur').eq('cle', cle).maybeSingle();
  return (data?.valeur as string | undefined) ?? defaut;
}
async function ecrireReglage(cle: string, valeur: string) {
  await supabase.from('reglages').upsert({ cle, valeur });
}
async function baseStuart() {
  return (await reglage('stuart_env', 'sandbox')) === 'production' ? 'https://api.stuart.com' : 'https://api.sandbox.stuart.com';
}

// Jeton OAuth (valable environ un mois), gardé en base pour ne pas en redemander à chaque appel.
async function jeton(forcer = false) {
  const base = await baseStuart();
  if (!forcer) {
    const { data } = await supabase.from('reglages').select('cle, valeur').in('cle', ['stuart_jeton', 'stuart_jeton_exp', 'stuart_jeton_base']);
    const r = Object.fromEntries((data ?? []).map((x) => [x.cle, x.valeur]));
    if (r.stuart_jeton && r.stuart_jeton_base === base && Number(r.stuart_jeton_exp) > Date.now() + 5 * 60 * 1000) return r.stuart_jeton as string;
  }
  const res = await fetch(`${base}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'client_credentials', scope: 'api' }),
    signal: AbortSignal.timeout(15000),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.access_token) throw new ErreurStuart(res.status || 500, 'Connexion à Stuart refusée : vérifie les clés (sandbox ou production).');
  await ecrireReglage('stuart_jeton', String(d.access_token));
  await ecrireReglage('stuart_jeton_exp', String(Date.now() + (Number(d.expires_in) || 3600) * 1000));
  await ecrireReglage('stuart_jeton_base', base);
  return String(d.access_token);
}

async function stuart(method: 'GET' | 'POST', chemin: string, corps?: unknown) {
  const base = await baseStuart();
  const appel = async (t: string) => fetch(`${base}${chemin}`, {
    method,
    headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
    body: corps ? JSON.stringify(corps) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  let res = await appel(await jeton());
  if (res.status === 401) res = await appel(await jeton(true));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Stuart', chemin.split('/').slice(0, 3).join('/'), res.status, data?.error ?? '');
    throw new ErreurStuart(res.status, String(data?.message ?? data?.error ?? 'Stuart indisponible'));
  }
  return data;
}

function adresseTexte(a: { adresse: string; code_postal: string; ville: string }) {
  return `${a.adresse}, ${a.code_postal} ${a.ville}, France`;
}

function telephone(v: string) {
  let t = String(v ?? '').replace(/[\s.()-]/g, '');
  if (/^0[1-9]\d{8}$/.test(t)) t = '+33' + t.slice(1);
  else if (/^00[1-9]\d{7,14}$/.test(t)) t = '+' + t.slice(2);
  return /^\+[1-9]\d{7,14}$/.test(t) ? t : null;
}

async function notifier(userId: string, titre: string, corps: string, onglet = 'commandes') {
  await supabase.from('notifications').insert({ user_id: userId, titre, corps, onglet });
}

// ---- Prix de la livraison ----
// Coordonnées de l'adresse du client (IGN, gratuit) : distance de la course montrée aux livreurs dès la proposition.
async function coordonnees(adresse: string, codePostal: string, ville: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const url = new URL('https://data.geopf.fr/geocodage/search');
    url.searchParams.set('q', `${adresse} ${codePostal} ${ville}`);
    url.searchParams.set('limit', '1');
    url.searchParams.set('index', 'address');
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const f = (await res.json())?.features?.[0];
    if (!f || Number(f.properties?.score) < 0.4) return null;
    const [lng, lat] = f.geometry?.coordinates ?? [];
    return Number(lat) >= 41 && Number(lat) <= 52 && Number(lng) >= -6 && Number(lng) <= 10 ? { lat: Number(lat), lng: Number(lng) } : null;
  } catch {
    return null;
  }
}

async function devis(userId: string, b: Record<string, unknown>) {
  if ((await reglage('livraison_actif', 'non')) !== 'oui') return { ok: false, message: 'La livraison n’est pas encore ouverte.' };
  const platId = String(b.plat_id ?? '');
  const date = String(b.date ?? '');
  const heure = String(b.heure ?? '');
  const prenom = String(b.prenom ?? '').trim();
  const adresse = String(b.adresse ?? '').trim();
  const codePostal = String(b.code_postal ?? '').trim();
  const ville = String(b.ville ?? '').trim();
  const complement = String(b.complement ?? '').trim().slice(0, 200) || null;
  const tel = telephone(String(b.telephone ?? ''));
  if (!UUID.test(platId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: 'Demande incomplète.' };
  if (!CRENEAUX.includes(heure)) return { ok: false, message: 'Choisis une heure de livraison proposée.' };
  if (prenom.length < 1 || prenom.length > 40) return { ok: false, message: 'Indique ton prénom pour le coursier.' };
  if (!tel) return { ok: false, message: 'Numéro de téléphone invalide.' };
  if (adresse.length < 3 || adresse.length > 200) return { ok: false, message: 'Adresse incomplète.' };
  if (!/^\d{5}$/.test(codePostal)) return { ok: false, message: 'Code postal à 5 chiffres.' };
  if (ville.length < 1 || ville.length > 80) return { ok: false, message: 'Ville manquante.' };

  const { data: plat } = await supabase.from('plats').select('id, actif, cuisiniere_id, cuisinieres(statut, livraison_acceptee)')
    .eq('id', platId).maybeSingle();
  const cu = plat?.cuisinieres as { statut?: string; livraison_acceptee?: boolean } | null;
  if (!plat?.actif || cu?.statut !== 'valide') return { ok: false, message: 'Ce plat n’est plus disponible.' };
  if (!cu?.livraison_acceptee) return { ok: false, message: 'Cette cuisinière ne propose pas la livraison.' };
  const { data: depart } = await supabase.from('adresses_cuisinieres').select('adresse, code_postal, ville').eq('user_id', plat.cuisiniere_id).maybeSingle();
  if (!depart) return { ok: false, message: 'Cette cuisinière ne propose pas la livraison.' };

  let prix = Number(await reglage('livraison_forfait_cents', '590'));
  let source = 'forfait';
  if (CONFIGURE) {
    try {
      const p = await stuart('POST', '/v2/jobs/pricing', {
        job: {
          pickups: [{ address: adresseTexte(depart) }],
          dropoffs: [{ address: adresseTexte({ adresse, code_postal: codePostal, ville }), package_type: 'small' }],
        },
      });
      const c = cents(p.amount_with_tax ?? p.amount);
      if (c && c > 0) { prix = c; source = 'stuart'; }
    } catch (e) {
      // Adresse refusée (hors zone, introuvable) : on le dit. Panne de Stuart : on garde le forfait.
      if (e instanceof ErreurStuart && e.status >= 400 && e.status < 500 && e.status !== 401) {
        return { ok: false, message: 'Adresse non desservie par le coursier : vérifie-la (numéro, rue, code postal).' };
      }
    }
  }

  const point = await coordonnees(adresse, codePostal, ville);
  const { data: d, error } = await supabase.from('livraison_devis').insert({
    client_id: userId, plat_id: platId, date_livraison: date, heure, prenom, telephone: tel,
    adresse, code_postal: codePostal, ville, complement, prix_cents: prix, source,
    dest_lat: point?.lat ?? null, dest_lng: point?.lng ?? null,
  }).select('id, prix_cents, source, expire_at').single();
  if (error) return { ok: false, message: 'Impossible de calculer la livraison pour le moment.' };
  return { ok: true, devis_id: d.id, prix_cents: d.prix_cents, source: d.source, expire_at: d.expire_at };
}

// ---- Course chez Stuart ----
async function echec(commandeId: string, message: string) {
  await supabase.from('livraisons').update({ statut: 'echec', erreur: message.slice(0, 300), updated_at: maintenant() })
    .eq('commande_id', commandeId).in('statut', ['externe_demandee', 'externe', 'recuperee']);
  await supabase.rpc('_alerte_livraison', { p_commande: commandeId });
}

async function creer(commandeId: string) {
  const { data: l } = await supabase.from('livraisons').select('*').eq('commande_id', commandeId).maybeSingle();
  if (!l || l.statut !== 'externe_demandee' || l.externe_id) return { ok: true, cree: false };
  if (!CONFIGURE) {
    await echec(commandeId, 'Prestataire externe pas encore configuré (clés Stuart absentes)');
    return { ok: false, cree: false };
  }
  const [{ data: cu }, { data: depart }, { data: c }] = await Promise.all([
    supabase.from('cuisinieres').select('nom').eq('user_id', l.cuisiniere_id).maybeSingle(),
    supabase.from('adresses_cuisinieres').select('*').eq('user_id', l.cuisiniere_id).maybeSingle(),
    supabase.from('commandes').select('quantite, statut, plats(nom)').eq('id', commandeId).maybeSingle(),
  ]);
  if (!depart || !c || c.statut === 'annulee') {
    if (!depart) await echec(commandeId, 'Adresse de la cuisinière manquante');
    return { ok: false, cree: false };
  }
  const plat = (c.plats as { nom?: string } | null)?.nom ?? 'Plat';
  const job: Record<string, unknown> = {
    pickups: [{
      address: adresseTexte(depart),
      comment: `BeeCook · ${c.quantite} × ${plat}${depart.complement ? ` · ${depart.complement}` : ''}${depart.instructions ? ` · ${depart.instructions}` : ''}`.slice(0, 250),
      contact: { firstname: cu?.nom ?? 'Cuisinière', lastname: 'BeeCook', company: 'BeeCook', phone: depart.telephone },
    }],
    dropoffs: [{
      package_type: 'small',
      package_description: `${c.quantite} × ${plat}`.slice(0, 100),
      client_reference: commandeId,
      address: adresseTexte(l),
      comment: [l.complement, l.instructions].filter(Boolean).join(' · ').slice(0, 250),
      contact: { firstname: l.prenom, lastname: 'Client BeeCook', phone: l.telephone },
    }],
  };
  // Course programmée à l'heure de passage prévue (sinon : dès que possible).
  if (new Date(l.retrait_at).getTime() > Date.now() + 20 * 60 * 1000) job.pickup_at = new Date(l.retrait_at).toISOString();

  let j: Record<string, any>;
  try {
    j = await stuart('POST', '/v2/jobs', { job });
  } catch (e) {
    // Refus de Stuart (adresse, zone, compte) : alerte. Panne passagère : nouvel essai par la base.
    if (e instanceof ErreurStuart && e.status >= 400 && e.status < 500) await echec(commandeId, `Stuart : ${e.message}`);
    return { ok: false, cree: false };
  }
  const d = (j.deliveries ?? [])[0] ?? {};
  const { data: maj } = await supabase.from('livraisons').update({
    statut: 'externe', prestataire: 'stuart', externe_id: String(j.id), externe_statut: String(j.status ?? ''),
    suivi_url: d.tracking_url ?? null, cout_externe_cents: cents(j.pricing?.price_tax_included), erreur: null,
    updated_at: maintenant(), synchro_at: maintenant(),
  }).eq('commande_id', commandeId).eq('statut', 'externe_demandee').select('commande_id');
  if (!maj?.length) {
    // Commande annulée entre-temps : on annule tout de suite la course.
    await stuart('POST', `/v2/jobs/${j.id}/cancel`, { public_reason_key: 'customer_cancellation_requested', comment: 'Commande annulée' }).catch(() => {});
    return { ok: true, cree: false };
  }
  await notifier(l.client_id, 'Coursier réservé', `Un coursier partenaire te livrera vers ${String(l.heure).slice(0, 5).replace(':', 'h')}. Suivi dans tes commandes.`);
  await notifier(l.cuisiniere_id, 'Coursier réservé', `Un coursier passera vers ${heureFr(l.retrait_at)} pour ${c.quantite} × ${plat}.`);
  return { ok: true, cree: true };
}

async function synchro(commandeId: string) {
  const { data: l } = await supabase.from('livraisons').select('*').eq('commande_id', commandeId).maybeSingle();
  if (!l?.externe_id || ['livree', 'annulee', 'echec'].includes(l.statut) || !CONFIGURE) return { ok: true };
  const j = await stuart('GET', `/v2/jobs/${l.externe_id}`);
  const d = (j.deliveries ?? []).find((x: any) => x.client_reference === commandeId) ?? (j.deliveries ?? [])[0] ?? {};
  const ds = String(d.status ?? '');
  const js = String(j.status ?? '');
  let statut = 'externe';
  if (ds === 'delivered') statut = 'livree';
  else if (['canceled', 'cancelled', 'expired', 'crashed'].includes(ds) || ['canceled', 'cancelled', 'expired'].includes(js)) statut = 'echec';
  else if (['delivering', 'almost_delivering', 'waiting_at_dropoff'].includes(ds)) statut = 'recuperee';
  const coursier = d.driver ?? j.driver ?? null;
  const eta = typeof d.eta?.dropoff === 'string' ? d.eta.dropoff : typeof d.eta === 'string' ? d.eta : null;
  const maj: Record<string, unknown> = {
    externe_statut: ds || js,
    suivi_url: d.tracking_url ?? l.suivi_url,
    coursier_nom: coursier?.display_name ?? coursier?.firstname ?? l.coursier_nom,
    coursier_tel: coursier?.phone ?? l.coursier_tel,
    eta_at: eta ?? l.eta_at,
    cout_externe_cents: cents(j.pricing?.price_tax_included) ?? l.cout_externe_cents,
    synchro_at: maintenant(),
  };
  const change = statut !== l.statut;
  if (change) {
    maj.statut = statut;
    maj.updated_at = maintenant();
    if (statut === 'recuperee') maj.recuperee_at = maintenant();
    if (statut === 'livree') maj.livree_at = maintenant();
    if (statut === 'echec') maj.erreur = `Course Stuart ${ds || js}`;
  }
  const { data: fait } = await supabase.from('livraisons').update(maj).eq('commande_id', commandeId).eq('statut', l.statut).select('commande_id');
  if (!change || !fait?.length) return { ok: true };
  if (statut === 'recuperee') {
    await notifier(l.client_id, 'Ton plat est en route', `${maj.coursier_nom ? `${maj.coursier_nom} arrive` : 'Le coursier arrive'} bientôt. Suivi dans tes commandes.`);
  } else if (statut === 'livree') {
    await supabase.from('commandes').update({ statut: 'livree' }).eq('id', commandeId).in('statut', ['en_attente', 'payee', 'prete']);
  } else if (statut === 'echec') {
    await supabase.rpc('_alerte_livraison', { p_commande: commandeId });
  }
  return { ok: true, statut };
}

async function annuler(commandeId: string) {
  const { data: l } = await supabase.from('livraisons').select('externe_id, externe_statut, statut').eq('commande_id', commandeId).maybeSingle();
  const { data: c } = await supabase.from('commandes').select('statut').eq('id', commandeId).maybeSingle();
  if (!l?.externe_id || c?.statut !== 'annulee' || l.externe_statut === 'canceled' || !CONFIGURE) return { ok: true };
  try {
    await stuart('POST', `/v2/jobs/${l.externe_id}/cancel`, { public_reason_key: 'customer_cancellation_requested', comment: 'Commande annulée sur BeeCook' });
    await supabase.from('livraisons').update({ externe_statut: 'canceled', updated_at: maintenant() }).eq('commande_id', commandeId);
  } catch (e) {
    console.error('annulation', String(e));
  }
  return { ok: true };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false }, 405);
  const url = new URL(req.url);
  const body = await req.json().catch(() => null);

  try {
    // Webhook Stuart : on ne croit pas le contenu, on relit la course chez Stuart.
    const cle = url.searchParams.get('cle');
    if (cle !== null) {
      if (cle.length < 20 || cle !== (await reglage('livraison_webhook_cle', ''))) return json({ ok: false }, 401);
      const ref = body?.details?.package?.reference ?? body?.data?.clientReference ?? body?.data?.client_reference
        ?? body?.data?.deliveries?.[0]?.client_reference ?? null;
      let commandeId = typeof ref === 'string' && UUID.test(ref) ? ref : null;
      if (!commandeId) {
        const jobId = body?.data?.job?.id ?? body?.data?.id ?? body?.details?.job?.id ?? null;
        if (jobId) {
          const { data } = await supabase.from('livraisons').select('commande_id').eq('externe_id', String(jobId)).maybeSingle();
          commandeId = data?.commande_id ?? null;
        }
      }
      if (commandeId) await synchro(commandeId).catch((e) => console.error('webhook', String(e)));
      return json({ ok: true });
    }

    const action = String(body?.action ?? '');
    const commandeId = String(body?.commande_id ?? '');

    if (action === 'etat') return json({ ok: true, configure: CONFIGURE, env: await reglage('stuart_env', 'sandbox') });

    // Actions appelées par la base : elles relisent tout et ne font rien si l'état ne s'y prête pas.
    if (action === 'creer' || action === 'synchro' || action === 'annuler') {
      if (!UUID.test(commandeId)) return json({ ok: false }, 400);
      if (action === 'creer') return json(await creer(commandeId));
      if (action === 'synchro') return json(await synchro(commandeId));
      return json(await annuler(commandeId));
    }

    const jetonUtilisateur = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await supabase.auth.getUser(jetonUtilisateur);
    const user = auth?.user;
    if (!user) return json({ ok: false, message: 'Connexion requise' }, 401);

    if (action === 'devis') return json(await devis(user.id, body ?? {}));

    if (action === 'test') {
      const { data: admin } = await supabase.from('admins').select('user_id').eq('user_id', user.id).maybeSingle();
      if (!admin) return json({ ok: false, message: 'Réservé à l’administrateur' }, 403);
      const env = await reglage('stuart_env', 'sandbox');
      if (!CONFIGURE) return json({ ok: false, configure: false, env, message: 'Clés Stuart absentes : ajoute STUART_CLIENT_ID et STUART_CLIENT_SECRET dans les secrets Supabase.' });
      try {
        await jeton(true);
        const p = await stuart('POST', '/v2/jobs/pricing', {
          job: {
            pickups: [{ address: '12 rue de Rivoli, 75004 Paris, France' }],
            dropoffs: [{ address: '50 rue de la Roquette, 75011 Paris, France', package_type: 'small' }],
          },
        });
        return json({ ok: true, configure: true, env, prix_cents: cents(p.amount_with_tax ?? p.amount), devise: p.currency ?? 'EUR' });
      } catch (e) {
        return json({ ok: false, configure: true, env, message: (e as Error).message });
      }
    }

    return json({ ok: false, message: 'Action inconnue' }, 400);
  } catch (e) {
    console.error('livraison', String(e));
    return json({ ok: false, message: 'Livraison indisponible pour le moment.' });
  }
});
