// BeeCook — e-mails envoyés avec Resend : bienvenue sur la liste de lancement, récompense -50 %,
// et le suivi d'un colis pour son destinataire ({ type: 'colis', colis_id }), une seule fois par colis.
// Appelée par la base avec { type, user_id } ; relit tout elle-même avec le rôle service.
// Chaque e-mail n'est envoyé qu'une fois par personne (table beecook.emails_envoyes),
// et seulement si beecook.reglages « emails_actifs » vaut « oui ».
import { createClient } from 'jsr:@supabase/supabase-js@2';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  db: { schema: 'beecook' },
});
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY');
const TYPES = ['bienvenue', 'recompense'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

async function reglages() {
  const { data } = await supabase.from('reglages').select('cle,valeur');
  return Object.fromEntries((data ?? []).map((r) => [r.cle, r.valeur])) as Record<string, string>;
}

function gabarit(o: { site: string; apercu: string; titre: string; corps: string; bouton: string; lien: string; note: string }) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#FFFBEF;font-family:Arial,Helvetica,sans-serif;color:#0A0A0E">
<div style="display:none;max-height:0;overflow:hidden">${esc(o.apercu)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFBEF"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #EFE6CF">
<tr><td style="background:#FFD84D;padding:16px 22px"><img src="${o.site}logo.png" alt="BeeCook" height="40" style="display:inline-block;vertical-align:middle;border:0"> <span style="font-size:20px;font-weight:bold;vertical-align:middle">BeeCook</span></td></tr>
<tr><td style="padding:22px">
<h1 style="margin:0 0 10px;font-size:20px;line-height:1.25">${o.titre}</h1>
${o.corps}
<p style="margin:18px 0 0"><a href="${o.lien}" style="display:inline-block;background:#0A0A0E;color:#FFD84D;text-decoration:none;font-weight:bold;padding:11px 18px;border-radius:10px">${esc(o.bouton)}</a></p>
</td></tr>
<tr><td style="padding:14px 22px;border-top:1px solid #EFE6CF;font-size:12px;line-height:1.6;color:#55555F">${o.note}<br>BeeCook · plats faits maison</td></tr>
</table></td></tr></table></body></html>`;
}

// Le destinataire d'un colis reçoit le lien de suivi et le code à donner au livreur.
async function emailColis(colisId: string) {
  if (!UUID.test(colisId)) return json({ ok: false }, 400);
  const r = await reglages();
  if (r.emails_actifs !== 'oui' || !RESEND_API_KEY) return json({ ok: true, skipped: 'inactif' });
  const { data: prise } = await supabase.from('colis').update({ email_dest_at: new Date().toISOString() })
    .eq('id', colisId).is('email_dest_at', null).neq('statut', 'attente_paiement')
    .select('dest_email, dest_nom, dep_nom, dep_ville, dest_ville, code_remise, suivi_jeton, retrait_at, taille');
  const c = prise?.[0];
  if (!c) return json({ ok: true, skipped: 'deja_envoye' });
  const site = (r.site_url || 'https://baziventillateur.github.io/beecook/').replace(/\/?$/, '/');
  const expediteur = String(c.dep_nom).split(' ')[0];
  const prenom = String(c.dest_nom).split(' ')[0];
  const quand = new Date(c.retrait_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const html = gabarit({
    site,
    apercu: `Code de remise : ${c.code_remise}. Suis ton colis en direct.`,
    titre: `${esc(expediteur)} t’envoie un colis`,
    corps: `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">Bonjour ${esc(prenom)}, un livreur BeeCook va t’apporter un colis de la part de ${esc(expediteur)} (${esc(c.dep_ville)} → ${esc(c.dest_ville)}). Il le récupère ${esc(quand)}.</p>
<div style="background:#0A0A0E;color:#ffffff;border-radius:12px;padding:16px;text-align:center">
<div style="font-size:13px;color:#CFCFD6">Ton code de remise</div>
<div style="font-size:34px;font-weight:bold;letter-spacing:8px;color:#FFD84D;margin:4px 0">${esc(c.code_remise)}</div>
<div style="font-size:13px;color:#CFCFD6">Donne ce code au livreur quand il te remet le colis. Ne le donne à personne d’autre.</div></div>`,
    bouton: 'Suivre mon colis', lien: `${site}?suivi=${c.suivi_jeton}`,
    note: `Tu reçois cet e-mail parce que ${esc(expediteur)} t’envoie un colis avec BeeCook. Une question ? Réponds simplement à cet e-mail.`,
  });
  const envoi = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: r.email_from || 'BeeCook <bonjour@beecook.fr>', to: [c.dest_email], reply_to: r.email_reply_to || undefined,
      subject: `${expediteur} t’envoie un colis : code ${c.code_remise}`, html, tags: [{ name: 'type', value: 'colis' }],
    }),
  });
  if (!envoi.ok) {
    await supabase.from('colis').update({ email_dest_at: null }).eq('id', colisId);
    console.error('resend colis', envoi.status, await envoi.text());
    return json({ ok: false, error: 'envoi' }, 502);
  }
  return json({ ok: true, sent: 'colis' });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: false }, 405);
  const body = await req.json().catch(() => null);
  const type = String(body?.type ?? '');
  const userId = String(body?.user_id ?? '');
  if (type === 'colis') return emailColis(String(body?.colis_id ?? ''));
  if (!TYPES.includes(type) || !UUID.test(userId)) return json({ ok: false }, 400);

  const r = await reglages();
  if (r.emails_actifs !== 'oui' || !RESEND_API_KEY) return json({ ok: true, skipped: 'inactif' });

  // Réservation : si l'e-mail a déjà été envoyé (ou est en cours), on s'arrête.
  const { error: dejaEnvoye } = await supabase.from('emails_envoyes').insert({ user_id: userId, type });
  if (dejaEnvoye) return json({ ok: true, skipped: 'deja_envoye' });

  const { data: u } = await supabase.from('utilisateurs').select('code_parrainage,profil,recompense_at').eq('user_id', userId).maybeSingle();
  const { data: compte } = await supabase.auth.admin.getUserById(userId);
  const email = compte?.user?.email;
  if (!u?.code_parrainage || !email) {
    await supabase.from('emails_envoyes').delete().eq('user_id', userId).eq('type', type);
    return json({ ok: false, error: 'utilisateur' }, 404);
  }
  const { count } = await supabase.from('utilisateurs').select('user_id', { count: 'exact', head: true })
    .eq('parrain_id', userId).not('liste_attente_at', 'is', null);
  const seuil = Number(r.parrainage_seuil || 3);
  const site = (r.site_url || 'https://baziventillateur.github.io/beecook/').replace(/\/?$/, '/');
  const lienLancement = `${site}lancement/`;
  const lienParrainage = `${lienLancement}?p=${u.code_parrainage}`;
  const cuisine = u.profil === 'cuisiniere' || u.profil === 'les_deux';
  const note = 'Tu reçois cet e-mail parce que tu t’es inscrit(e) sur la liste de lancement de BeeCook. Pour ne plus rien recevoir, réponds simplement « STOP ».';

  let sujet: string;
  let html: string;
  if (type === 'bienvenue') {
    sujet = 'Tu es sur la liste de lancement BeeCook';
    html = gabarit({
      site, note, apercu: 'On te prévient dès l’ouverture. Et ton premier plat peut être à -50 %.',
      titre: 'Bienvenue sur la liste de lancement !',
      corps: `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">Merci de ton inscription. On te prévient dès que BeeCook ouvre près de chez toi.</p>
${cuisine ? '<p style="margin:0 0 12px;font-size:15px;line-height:1.5">Côté cuisine : complète ton profil et ta charte d’hygiène dans l’appli, on le vérifie avant l’ouverture pour que tu sois prête le jour J.</p>' : ''}
<div style="background:#0A0A0E;color:#ffffff;border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5">
<b style="color:#FFD84D">Offre de lancement : -50 % sur ton premier plat</b><br>
Envoie ton lien à tes proches : dès que ${seuil} d’entre eux sont inscrits, ton premier plat est à moitié prix.<br>
<span style="color:#CFCFD6">Ton lien : ${esc(lienParrainage)}</span></div>`,
      bouton: 'Inviter mes proches', lien: lienLancement,
    });
  } else {
    sujet = 'Bravo, ton premier plat BeeCook sera à -50 %';
    html = gabarit({
      site, note, apercu: `${count ?? seuil} proches se sont inscrits avec ton lien.`,
      titre: 'Tu as gagné -50 % sur ton premier plat',
      corps: `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${count ?? seuil} de tes proches se sont inscrits avec ton lien. Merci !</p>
<p style="margin:0;font-size:15px;line-height:1.5">La réduction sera appliquée automatiquement à ta première commande après l’ouverture. On te prévient dès que c’est le moment.</p>`,
      bouton: 'Voir mon espace', lien: lienLancement,
    });
  }

  const envoi = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: r.email_from || 'BeeCook <bonjour@beecook.fr>',
      to: [email],
      reply_to: r.email_reply_to || undefined,
      subject: sujet,
      html,
      tags: [{ name: 'type', value: type }],
    }),
  });
  if (!envoi.ok) {
    // Échec : on libère la réservation pour pouvoir réessayer plus tard.
    await supabase.from('emails_envoyes').delete().eq('user_id', userId).eq('type', type);
    console.error('resend', envoi.status, await envoi.text());
    return json({ ok: false, error: 'envoi' }, 502);
  }
  return json({ ok: true, sent: type });
});
