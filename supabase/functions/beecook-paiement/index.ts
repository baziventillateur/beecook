// Paiements BeeCook (Stripe de PaceApp, comme CovoitGo). Tout est marqué metadata[app]=beecook chez Stripe,
// avec le groupe de virement « beecook-<commande> », pour isoler BeeCook des autres applis du même compte.
// Tant que le passage en réel n'est pas décidé, seule une clé de TEST est acceptée.
//  - { action: 'etat' }                     : mode de la clé (test / réel refusé / absente) — sans connexion
//  - { action: 'payer', commande_id }       : le client règle sa commande (page de paiement Stripe)
//  - { action: 'confirmer', commande_id }   : relit le paiement chez Stripe et marque la commande payée
//  - { action: 'compte_etat' }              : état du compte de versement de la cuisinière (relu chez Stripe)
//  - { action: 'compte_ouvrir' }            : crée le compte de versement et renvoie le lien Stripe (identité, RIB)
//  - { action: 'verser', commande_id }      : appelée par la base à la remise : virement à la cuisinière
//  - { action: 'rembourser', commande_id }  : appelée par la base à l'annulation d'une commande payée
//  - { action: 'livreur_compte_etat' | 'livreur_compte_ouvrir' } : compte de versement du livreur (Stripe Connect)
//  - le versement 'verser' paie aussi le livreur BeeCook de la course (prix de la livraison), une seule fois
//  - { action: 'boutique_payer', boutique_id }     : la cuisinière règle sa commande de fournitures (boutique BeeCook)
//  - { action: 'boutique_confirmer', boutique_id } : relit ce paiement chez Stripe et marque la commande payée
//  - { action: 'colis_payer' | 'colis_confirmer', colis_id } : envoi d'un colis (paiement, puis la course est proposée aux livreurs)
//  - { action: 'verser_colis' | 'rembourser_colis', colis_id } : appelées par la base (colis livré / annulé après paiement)
import { createClient } from 'jsr:@supabase/supabase-js@2';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  db: { schema: 'beecook' },
});
const KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const USABLE = KEY.startsWith('sk_test_');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const euros = (c: number) => (c / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

async function stripe(method: 'GET' | 'POST', path: string, params?: Record<string, string>, idempotency?: string) {
  const headers: Record<string, string> = { Authorization: `Bearer ${KEY}` };
  if (method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
  if (idempotency) headers['Idempotency-Key'] = idempotency;
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method, headers, body: method === 'POST' ? new URLSearchParams(params ?? {}) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Stripe', path.split('/')[0], res.status, data?.error?.code ?? data?.error?.type ?? '');
    throw new Error(data?.error?.message ?? 'Stripe indisponible');
  }
  return data;
}

async function siteUrl() {
  const { data } = await supabase.from('reglages').select('valeur').eq('cle', 'site_url').maybeSingle();
  return (data?.valeur || 'https://baziventillateur.github.io/beecook/').replace(/\/?$/, '/');
}

async function notifier(userId: string, titre: string, corps: string, onglet: string) {
  await supabase.from('notifications').insert({ user_id: userId, titre, corps, onglet });
}

// Virement de la part de la cuisinière, une seule fois par commande.
async function verser(commandeId: string) {
  const { data: c } = await supabase.from('commandes')
    .select('id, statut, paye_at, payment_intent_id, part_cuisiniere_cents, total_cents, cuisiniere_id, versement_statut')
    .eq('id', commandeId).maybeSingle();
  if (!c || c.statut !== 'livree' || !c.paye_at || c.versement_statut === 'verse' || c.versement_statut === 'en_cours') {
    return { ok: true, verse: false };
  }
  const { data: cu } = await supabase.from('cuisinieres').select('stripe_account_id, versements_actifs').eq('user_id', c.cuisiniere_id).maybeSingle();
  if (!cu?.stripe_account_id || !cu.versements_actifs) {
    if (c.versement_statut !== 'sans_compte') {
      await supabase.from('commandes').update({ versement_statut: 'sans_compte' }).eq('id', c.id);
      await notifier(c.cuisiniere_id, 'Ouvre ton compte de versement',
        `${euros(c.part_cuisiniere_cents)} t’attendent : ouvre ton compte de versement dans l’onglet Cuisiner.`, 'cuisiner');
    }
    return { ok: true, verse: false, raison: 'sans_compte' };
  }
  // Réservation : évite deux virements simultanés pour la même commande.
  const { data: prise } = await supabase.from('commandes').update({ versement_statut: 'en_cours' })
    .eq('id', c.id).or('versement_statut.is.null,versement_statut.eq.sans_compte,versement_statut.eq.echec').select('id');
  if (!prise?.length) return { ok: true, verse: false };
  try {
    const params: Record<string, string> = {
      amount: String(c.part_cuisiniere_cents), currency: 'eur', destination: cu.stripe_account_id,
      transfer_group: `beecook-${c.id}`, description: 'Versement BeeCook',
      'metadata[app]': 'beecook', 'metadata[commande_id]': c.id,
    };
    // Rattaché au paiement du client quand c'est possible (la réduction de lancement est payée par BeeCook).
    if (c.payment_intent_id && c.part_cuisiniere_cents <= c.total_cents) {
      const pi = await stripe('GET', `payment_intents/${c.payment_intent_id}`);
      if (pi.latest_charge) params.source_transaction = String(pi.latest_charge);
    }
    const t = await stripe('POST', 'transfers', params, `beecook-versement-${c.id}`);
    await supabase.from('commandes').update({ versement_statut: 'verse', transfert_id: t.id, verse_at: new Date().toISOString() }).eq('id', c.id);
    await notifier(c.cuisiniere_id, 'Versement envoyé', `${euros(c.part_cuisiniere_cents)} sont en route vers ton compte.`, 'commandes');
    return { ok: true, verse: true };
  } catch (e) {
    await supabase.from('commandes').update({ versement_statut: 'echec' }).eq('id', c.id);
    console.error('versement', String(e));
    return { ok: false, verse: false };
  }
}

// Paiement du livreur BeeCook après la livraison : le prix de la livraison, une seule fois par course.
async function verserLivreur(commandeId: string) {
  const { data: l } = await supabase.from('livraisons')
    .select('commande_id, statut, prestataire, livreur_id, remuneration_cents, livreur_paye_at, livreur_transfert_id')
    .eq('commande_id', commandeId).maybeSingle();
  if (!l || l.statut !== 'livree' || l.prestataire !== 'interne' || !l.livreur_id || l.livreur_paye_at || !l.remuneration_cents) {
    return { ok: true, verse: false };
  }
  const { data: c } = await supabase.from('commandes').select('paye_at, payment_intent_id, total_cents, part_cuisiniere_cents').eq('id', commandeId).maybeSingle();
  if (!c?.paye_at) return { ok: true, verse: false };
  const { data: v } = await supabase.from('livreurs').select('stripe_account_id, versements_actifs').eq('user_id', l.livreur_id).maybeSingle();
  if (!v?.stripe_account_id || !v.versements_actifs) {
    await notifier(l.livreur_id, 'Ouvre ton compte de versement',
      `${euros(l.remuneration_cents)} t’attendent : termine ton compte de versement dans ton dossier.`, 'livrer');
    return { ok: true, verse: false, raison: 'sans_compte' };
  }
  try {
    const params: Record<string, string> = {
      amount: String(l.remuneration_cents), currency: 'eur', destination: v.stripe_account_id,
      transfer_group: `beecook-${commandeId}`, description: 'Course BeeCook',
      'metadata[app]': 'beecook', 'metadata[commande_id]': commandeId, 'metadata[type]': 'livreur',
    };
    // Rattaché au paiement du client si le montant le permet (sinon pris sur le solde BeeCook, ex. réduction de lancement).
    if (c.payment_intent_id && (c.part_cuisiniere_cents ?? 0) + l.remuneration_cents <= c.total_cents) {
      const pi = await stripe('GET', `payment_intents/${c.payment_intent_id}`);
      if (pi.latest_charge) params.source_transaction = String(pi.latest_charge);
    }
    const t = await stripe('POST', 'transfers', params, `beecook-livreur-${commandeId}`);
    await supabase.from('livraisons').update({ livreur_paye_at: new Date().toISOString(), livreur_transfert_id: t.id })
      .eq('commande_id', commandeId).is('livreur_paye_at', null);
    await notifier(l.livreur_id, 'Course payée', `${euros(l.remuneration_cents)} sont en route vers ton compte.`, 'livrer');
    return { ok: true, verse: true };
  } catch (e) {
    console.error('versement livreur', String(e));
    return { ok: false, verse: false };
  }
}

async function rembourser(commandeId: string) {
  const { data: prise } = await supabase.from('commandes').update({ remboursement_statut: 'en_cours' })
    .eq('id', commandeId).eq('statut', 'annulee').not('paye_at', 'is', null)
    .or('remboursement_statut.is.null,remboursement_statut.eq.echec')
    .select('id, payment_intent_id, total_cents, client_id');
  const c = prise?.[0];
  if (!c?.payment_intent_id) return { ok: true, rembourse: false };
  try {
    await stripe('POST', 'refunds', {
      payment_intent: c.payment_intent_id, 'metadata[app]': 'beecook', 'metadata[commande_id]': c.id,
    }, `beecook-remboursement-${c.id}`);
    await supabase.from('commandes').update({ remboursement_statut: 'rembourse', rembourse_at: new Date().toISOString() }).eq('id', c.id);
    await notifier(c.client_id, 'Remboursement effectué', `${euros(c.total_cents)} vont être recrédités sur ta carte.`, 'commandes');
    return { ok: true, rembourse: true };
  } catch (e) {
    await supabase.from('commandes').update({ remboursement_statut: 'echec' }).eq('id', c.id);
    console.error('remboursement', String(e));
    return { ok: false, rembourse: false };
  }
}

// Paiement du livreur pour un colis livré : le prix de la course, une seule fois.
async function verserColis(colisId: string) {
  const { data: c } = await supabase.from('colis')
    .select('id, statut, livreur_id, remuneration_cents, livreur_paye_at, paye_at, payment_intent_id, prix_cents')
    .eq('id', colisId).maybeSingle();
  if (!c || c.statut !== 'livree' || !c.livreur_id || c.livreur_paye_at || !c.remuneration_cents || !c.paye_at) return { ok: true, verse: false };
  const { data: v } = await supabase.from('livreurs').select('stripe_account_id, versements_actifs').eq('user_id', c.livreur_id).maybeSingle();
  if (!v?.stripe_account_id || !v.versements_actifs) {
    await notifier(c.livreur_id, 'Ouvre ton compte de versement',
      `${euros(c.remuneration_cents)} t’attendent : termine ton compte de versement dans ton dossier.`, 'livrer');
    return { ok: true, verse: false, raison: 'sans_compte' };
  }
  try {
    const params: Record<string, string> = {
      amount: String(c.remuneration_cents), currency: 'eur', destination: v.stripe_account_id,
      transfer_group: `beecook-colis-${c.id}`, description: 'Colis BeeCook',
      'metadata[app]': 'beecook', 'metadata[colis_id]': c.id, 'metadata[type]': 'livreur_colis',
    };
    if (c.payment_intent_id && c.remuneration_cents <= c.prix_cents) {
      const pi = await stripe('GET', `payment_intents/${c.payment_intent_id}`);
      if (pi.latest_charge) params.source_transaction = String(pi.latest_charge);
    }
    const t = await stripe('POST', 'transfers', params, `beecook-livreur-colis-${c.id}`);
    await supabase.from('colis').update({ livreur_paye_at: new Date().toISOString(), livreur_transfert_id: t.id })
      .eq('id', c.id).is('livreur_paye_at', null);
    await notifier(c.livreur_id, 'Colis payé', `${euros(c.remuneration_cents)} sont en route vers ton compte.`, 'livrer');
    return { ok: true, verse: true };
  } catch (e) {
    console.error('versement colis', String(e));
    return { ok: false, verse: false };
  }
}

async function rembourserColis(colisId: string) {
  const { data: prise } = await supabase.from('colis').update({ remboursement_statut: 'en_cours' })
    .eq('id', colisId).eq('statut', 'annulee').not('paye_at', 'is', null)
    .or('remboursement_statut.is.null,remboursement_statut.eq.echec')
    .select('id, payment_intent_id, prix_cents, expediteur_id');
  const c = prise?.[0];
  if (!c?.payment_intent_id) return { ok: true, rembourse: false };
  try {
    await stripe('POST', 'refunds', {
      payment_intent: c.payment_intent_id, 'metadata[app]': 'beecook', 'metadata[colis_id]': c.id,
    }, `beecook-remboursement-colis-${c.id}`);
    await supabase.from('colis').update({ remboursement_statut: 'rembourse', rembourse_at: new Date().toISOString() }).eq('id', c.id);
    await notifier(c.expediteur_id, 'Remboursement effectué', `${euros(c.prix_cents)} vont être recrédités sur ta carte.`, 'colis');
    return { ok: true, rembourse: true };
  } catch (e) {
    await supabase.from('colis').update({ remboursement_statut: 'echec' }).eq('id', c.id);
    console.error('remboursement colis', String(e));
    return { ok: false, rembourse: false };
  }
}

const TAILLES: Record<string, string> = { petit: 'petit colis', moyen: 'colis moyen', grand: 'grand colis' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false }, 405);
  const body = await req.json().catch(() => null);
  const action = String(body?.action ?? '');
  const commandeId = String(body?.commande_id ?? '');

  if (action === 'etat') return json({ ok: true, mode: USABLE ? 'test' : KEY ? 'reel_refuse' : 'absent' });
  if (!USABLE) return json({ ok: false, message: KEY ? 'Paiement réel pas encore activé.' : 'Paiement pas encore configuré.' });

  try {
    // Actions appelées par la base : elles relisent tout et ne font rien si l'état ne s'y prête pas.
    if (action === 'verser' || action === 'rembourser') {
      if (!UUID.test(commandeId)) return json({ ok: false }, 400);
      if (action === 'verser') {
        const cuisiniere = await verser(commandeId);
        const livreur = await verserLivreur(commandeId);
        return json({ ok: cuisiniere.ok && livreur.ok, cuisiniere, livreur });
      }
      return json(await rembourser(commandeId));
    }

    if (action === 'verser_colis' || action === 'rembourser_colis') {
      const colisId = String(body?.colis_id ?? '');
      if (!UUID.test(colisId)) return json({ ok: false }, 400);
      return json(action === 'verser_colis' ? await verserColis(colisId) : await rembourserColis(colisId));
    }

    const jeton = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth } = await supabase.auth.getUser(jeton);
    const user = auth?.user;
    if (!user) return json({ ok: false, message: 'Connexion requise' }, 401);
    const site = await siteUrl();

    if (action === 'payer' || action === 'confirmer') {
      if (!UUID.test(commandeId)) return json({ ok: false }, 400);
      const { data: c } = await supabase.from('commandes')
        .select('id, client_id, statut, total_cents, quantite, date_retrait, mode, checkout_session_id, plats(nom)')
        .eq('id', commandeId).eq('client_id', user.id).maybeSingle();
      if (!c) return json({ ok: false, message: 'Commande introuvable' }, 404);
      if (c.statut !== 'en_attente') return json({ ok: true, payee: c.statut !== 'annulee' });

      // Un paiement déjà commencé est relu chez Stripe avant tout (évite de payer deux fois).
      if (c.checkout_session_id) {
        const s = await stripe('GET', `checkout/sessions/${c.checkout_session_id}`);
        if (s.payment_status === 'paid' && s.metadata?.commande_id === c.id && Number(s.amount_total) === c.total_cents) {
          await supabase.from('commandes').update({ statut: 'payee', paye_at: new Date().toISOString(), payment_intent_id: String(s.payment_intent ?? '') })
            .eq('id', c.id).eq('statut', 'en_attente');
          return json({ ok: true, payee: true });
        }
        if (action === 'payer' && s.status === 'open' && s.url) return json({ ok: true, url: s.url });
      }
      if (action === 'confirmer') return json({ ok: true, payee: false });
      if (c.total_cents < 50) return json({ ok: false, message: 'Montant trop faible pour un paiement par carte.' });

      const nom = `${c.quantite} × ${(c.plats as { nom?: string } | null)?.nom ?? 'Plat'} · ${String(c.date_retrait).split('-').reverse().slice(0, 2).join('/')}${c.mode === 'livraison' ? ' · livraison comprise' : ''}`;
      const s = await stripe('POST', 'checkout/sessions', {
        mode: 'payment', locale: 'fr', client_reference_id: c.id, customer_email: user.email ?? '',
        success_url: `${site}?paiement=ok&commande=${c.id}`, cancel_url: `${site}?paiement=annule&commande=${c.id}`,
        expires_at: String(Math.floor(Date.now() / 1000) + 30 * 60),
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'eur',
        'line_items[0][price_data][unit_amount]': String(c.total_cents),
        'line_items[0][price_data][product_data][name]': `BeeCook — ${nom}`.slice(0, 120),
        'payment_intent_data[statement_descriptor_suffix]': 'BEECOOK',
        'payment_intent_data[transfer_group]': `beecook-${c.id}`,
        'payment_intent_data[metadata][app]': 'beecook',
        'payment_intent_data[metadata][commande_id]': c.id,
        'metadata[app]': 'beecook', 'metadata[commande_id]': c.id,
      });
      await supabase.from('commandes').update({ checkout_session_id: s.id }).eq('id', c.id);
      return json({ ok: true, url: s.url });
    }

    if (action === 'boutique_payer' || action === 'boutique_confirmer') {
      const boutiqueId = String(body?.boutique_id ?? '');
      if (!UUID.test(boutiqueId)) return json({ ok: false }, 400);
      const { data: b } = await supabase.from('boutique_commandes')
        .select('id, cuisiniere_id, statut, total_cents, port_cents, checkout_session_id, boutique_lignes(nom, prix_cents, quantite)')
        .eq('id', boutiqueId).eq('cuisiniere_id', user.id).maybeSingle();
      if (!b) return json({ ok: false, message: 'Commande introuvable' }, 404);
      if (b.statut !== 'en_attente') return json({ ok: true, payee: b.statut !== 'annulee' });

      if (b.checkout_session_id) {
        const s = await stripe('GET', `checkout/sessions/${b.checkout_session_id}`);
        if (s.payment_status === 'paid' && s.metadata?.boutique_id === b.id && Number(s.amount_total) === b.total_cents) {
          await supabase.from('boutique_commandes').update({
            statut: 'payee', paye_at: new Date().toISOString(), payment_intent_id: String(s.payment_intent ?? ''), updated_at: new Date().toISOString(),
          }).eq('id', b.id).eq('statut', 'en_attente');
          return json({ ok: true, payee: true });
        }
        if (action === 'boutique_payer' && s.status === 'open' && s.url) return json({ ok: true, url: s.url });
      }
      if (action === 'boutique_confirmer') return json({ ok: true, payee: false });
      if (b.total_cents < 50) return json({ ok: false, message: 'Montant trop faible pour un paiement par carte.' });

      // Le détail des articles apparaît sur la page de paiement ; les prix viennent de la base.
      const params: Record<string, string> = {
        mode: 'payment', locale: 'fr', client_reference_id: b.id, customer_email: user.email ?? '',
        success_url: `${site}?boutique=ok&id=${b.id}&onglet=cuisiner`, cancel_url: `${site}?boutique=annule&id=${b.id}&onglet=cuisiner`,
        expires_at: String(Math.floor(Date.now() / 1000) + 30 * 60),
        'payment_intent_data[statement_descriptor_suffix]': 'BEECOOK',
        'payment_intent_data[metadata][app]': 'beecook',
        'payment_intent_data[metadata][type]': 'boutique',
        'payment_intent_data[metadata][boutique_id]': b.id,
        'metadata[app]': 'beecook', 'metadata[type]': 'boutique', 'metadata[boutique_id]': b.id,
      };
      const lignes = (b.boutique_lignes ?? []) as { nom: string; prix_cents: number; quantite: number }[];
      if (b.port_cents > 0) lignes.push({ nom: 'Livraison du colis', prix_cents: b.port_cents, quantite: 1 });
      lignes.forEach((l, i) => {
        params[`line_items[${i}][quantity]`] = String(l.quantite);
        params[`line_items[${i}][price_data][currency]`] = 'eur';
        params[`line_items[${i}][price_data][unit_amount]`] = String(l.prix_cents);
        params[`line_items[${i}][price_data][product_data][name]`] = `BeeCook — ${l.nom}`.slice(0, 120);
      });
      const s = await stripe('POST', 'checkout/sessions', params);
      if (Number(s.amount_total) !== b.total_cents) return json({ ok: false, message: 'Montant incohérent, réessaie.' });
      await supabase.from('boutique_commandes').update({ checkout_session_id: s.id }).eq('id', b.id);
      return json({ ok: true, url: s.url });
    }

    if (action === 'colis_payer' || action === 'colis_confirmer') {
      const colisId = String(body?.colis_id ?? '');
      if (!UUID.test(colisId)) return json({ ok: false }, 400);
      const { data: c } = await supabase.from('colis')
        .select('id, expediteur_id, statut, prix_cents, taille, dep_ville, dest_ville, checkout_session_id')
        .eq('id', colisId).eq('expediteur_id', user.id).maybeSingle();
      if (!c) return json({ ok: false, message: 'Envoi introuvable' }, 404);
      if (c.statut !== 'attente_paiement') return json({ ok: true, payee: c.statut !== 'annulee' });

      if (c.checkout_session_id) {
        const s = await stripe('GET', `checkout/sessions/${c.checkout_session_id}`);
        if (s.payment_status === 'paid' && s.metadata?.colis_id === c.id && Number(s.amount_total) === c.prix_cents) {
          await supabase.from('colis').update({
            statut: 'proposee', paye_at: new Date().toISOString(), payment_intent_id: String(s.payment_intent ?? ''), updated_at: new Date().toISOString(),
          }).eq('id', c.id).eq('statut', 'attente_paiement');
          return json({ ok: true, payee: true });
        }
        if (action === 'colis_payer' && s.status === 'open' && s.url) return json({ ok: true, url: s.url });
      }
      if (action === 'colis_confirmer') return json({ ok: true, payee: false });

      const s = await stripe('POST', 'checkout/sessions', {
        mode: 'payment', locale: 'fr', client_reference_id: c.id, customer_email: user.email ?? '',
        success_url: `${site}?colis=ok&id=${c.id}&onglet=colis`, cancel_url: `${site}?colis=annule&id=${c.id}&onglet=colis`,
        expires_at: String(Math.floor(Date.now() / 1000) + 30 * 60),
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'eur',
        'line_items[0][price_data][unit_amount]': String(c.prix_cents),
        'line_items[0][price_data][product_data][name]': `BeeCook — Livraison d’un ${TAILLES[c.taille] ?? 'colis'} · ${c.dep_ville} → ${c.dest_ville}`.slice(0, 120),
        'payment_intent_data[statement_descriptor_suffix]': 'BEECOOK',
        'payment_intent_data[transfer_group]': `beecook-colis-${c.id}`,
        'payment_intent_data[metadata][app]': 'beecook',
        'payment_intent_data[metadata][type]': 'colis',
        'payment_intent_data[metadata][colis_id]': c.id,
        'metadata[app]': 'beecook', 'metadata[type]': 'colis', 'metadata[colis_id]': c.id,
      });
      await supabase.from('colis').update({ checkout_session_id: s.id }).eq('id', c.id);
      return json({ ok: true, url: s.url });
    }

    if (action === 'livreur_compte_etat' || action === 'livreur_compte_ouvrir') {
      const { data: v } = await supabase.from('livreurs').select('user_id, stripe_account_id, statut_juridique').eq('user_id', user.id).maybeSingle();
      if (!v) return json({ ok: false, message: 'Commence par ton profil de livreur' }, 403);
      let compte = v.stripe_account_id as string | null;
      const appliLivreur = `${site}livreur/`;
      if (action === 'livreur_compte_ouvrir') {
        if (!compte) {
          const a = await stripe('POST', 'accounts', {
            type: 'express', country: 'FR', email: user.email ?? '',
            ...(v.statut_juridique === 'societe' ? { business_type: 'company' } : { business_type: 'individual' }),
            'capabilities[transfers][requested]': 'true',
            'business_profile[product_description]': 'Livreur indépendant sur BeeCook (livraison de plats faits maison)',
            'business_profile[url]': site,
            'settings[payouts][schedule][interval]': 'daily',
            'metadata[app]': 'beecook', 'metadata[user_id]': user.id, 'metadata[role]': 'livreur',
          }, `beecook-livreur-compte-${user.id}`);
          compte = a.id as string;
          await supabase.from('livreurs').update({ stripe_account_id: compte }).eq('user_id', user.id);
        }
        const lien = await stripe('POST', 'account_links', {
          account: compte, type: 'account_onboarding',
          refresh_url: `${appliLivreur}?versement=reprendre`, return_url: `${appliLivreur}?versement=retour`,
        });
        return json({ ok: true, url: lien.url });
      }
      if (!compte) return json({ ok: true, compte: false, actif: false });
      const a = await stripe('GET', `accounts/${compte}`);
      const actif = !!a.payouts_enabled && a.capabilities?.transfers === 'active';
      await supabase.from('livreurs').update({ versements_actifs: actif }).eq('user_id', user.id);
      // Compte prêt : les courses livrées pas encore payées partent maintenant.
      let rattrapes = 0;
      if (actif) {
        const { data: enAttente } = await supabase.from('livraisons').select('commande_id').eq('livreur_id', user.id)
          .eq('statut', 'livree').eq('prestataire', 'interne').is('livreur_paye_at', null).limit(20);
        for (const x of enAttente ?? []) if ((await verserLivreur(x.commande_id)).verse) rattrapes++;
        const { data: colisEnAttente } = await supabase.from('colis').select('id').eq('livreur_id', user.id)
          .eq('statut', 'livree').is('livreur_paye_at', null).limit(20);
        for (const x of colisEnAttente ?? []) if ((await verserColis(x.id)).verse) rattrapes++;
      }
      return json({ ok: true, compte: true, actif, infos_envoyees: !!a.details_submitted, rattrapes });
    }

    if (action === 'compte_etat' || action === 'compte_ouvrir') {
      const { data: cu } = await supabase.from('cuisinieres').select('user_id, stripe_account_id, statut').eq('user_id', user.id).maybeSingle();
      if (!cu) return json({ ok: false, message: 'Réservé aux cuisinières' }, 403);
      let compte = cu.stripe_account_id as string | null;

      if (action === 'compte_ouvrir') {
        if (!compte) {
          const a = await stripe('POST', 'accounts', {
            type: 'express', country: 'FR', email: user.email ?? '', business_type: 'individual',
            'capabilities[transfers][requested]': 'true',
            'business_profile[product_description]': 'Cuisinière sur BeeCook (plats faits maison vendus entre particuliers)',
            'business_profile[url]': site,
            'settings[payouts][schedule][interval]': 'daily',
            'metadata[app]': 'beecook', 'metadata[user_id]': user.id,
          }, `beecook-compte-${user.id}`);
          compte = a.id as string;
          await supabase.from('cuisinieres').update({ stripe_account_id: compte }).eq('user_id', user.id);
        }
        const lien = await stripe('POST', 'account_links', {
          account: compte, type: 'account_onboarding',
          refresh_url: `${site}?versement=reprendre&onglet=cuisiner`, return_url: `${site}?versement=retour&onglet=cuisiner`,
        });
        return json({ ok: true, url: lien.url });
      }

      if (!compte) return json({ ok: true, compte: false, actif: false });
      const a = await stripe('GET', `accounts/${compte}`);
      const actif = !!a.payouts_enabled && a.capabilities?.transfers === 'active';
      await supabase.from('cuisinieres').update({ versements_actifs: actif }).eq('user_id', user.id);
      // Compte prêt : les versements en attente partent maintenant.
      let rattrapes = 0;
      if (actif) {
        const { data: enAttente } = await supabase.from('commandes').select('id').eq('cuisiniere_id', user.id)
          .eq('statut', 'livree').not('paye_at', 'is', null).in('versement_statut', ['sans_compte', 'echec']).limit(20);
        for (const x of enAttente ?? []) if ((await verser(x.id)).verse) rattrapes++;
      }
      return json({ ok: true, compte: true, actif, infos_envoyees: !!a.details_submitted, rattrapes });
    }

    return json({ ok: false, message: 'Action inconnue' }, 400);
  } catch (e) {
    return json({ ok: false, message: (e as Error).message });
  }
});
