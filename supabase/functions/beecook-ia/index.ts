// BeeCook — IA : propose la fiche d'un plat (nom, description, ingrédients, allergènes, type, étiquettes, préparation, prix)
// à partir d'une photo. Réservée aux cuisinières connectées, limitée à N analyses par jour.
// La cuisinière relit et valide toujours ; les allergènes ne sont que des suggestions.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  db: { schema: 'beecook' },
});
const CLE = Deno.env.get('ANTHROPIC_API_KEY');
const MODELE = 'claude-haiku-5-5';
const DELAIS = [1, 2, 3, 4, 6, 12];
const CATEGORIES = ['entree', 'plat', 'dessert', 'boisson'];
const ETIQUETTES = ['viande', 'volaille', 'poisson', 'vegetarien', 'vegan', 'epice', 'sans_gluten'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const CONSIGNE = `Tu aides une cuisinière à décrire un plat fait maison, à partir de la photo qu'elle vient de prendre.
Réponds uniquement avec un objet JSON, sans texte autour, de cette forme :
{"nom": "...", "description": "...", "ingredients": "...", "allergenes": "...", "categorie": "plat", "etiquettes": ["volaille"], "delai_heures": 2, "prix_euros": 9, "confiance": "haute"}
Règles :
- nom : le nom courant du plat en français, court (ex. « Couscous poulet », « Tajine d'agneau aux pruneaux »).
- description : une ou deux phrases simples et appétissantes, sans exagération ni promesse de santé.
- ingredients : les ingrédients principaux probables, séparés par des virgules.
- allergenes : parmi les 14 allergènes réglementaires (gluten, crustacés, œufs, poissons, arachides, soja, lait, fruits à coque, céleri, moutarde, sésame, sulfites, lupin, mollusques), ceux probablement présents, séparés par des virgules ; chaîne vide si aucun n'est probable.
- categorie : « entree », « plat », « dessert » ou « boisson ».
- etiquettes : liste (éventuellement vide) parmi « viande », « volaille », « poisson », « vegetarien », « vegan », « epice », « sans_gluten » ; seulement ce qui est clairement visible ou très probable. Ne mets jamais « halal » : seule la cuisinière peut l'indiquer.
- delai_heures : le temps de préparation total estimé avant le service, parmi 1, 2, 3, 4, 6 ou 12.
- prix_euros : un prix réaliste par portion pour un plat fait maison vendu entre particuliers en France (nombre entier).
- confiance : « haute », « moyenne » ou « faible », selon ce que la photo permet de voir.
Si la photo ne montre pas un plat ou de la nourriture, réponds {"erreur": "Je ne vois pas de plat sur cette photo."}.`;

function lireJson(texte: string) {
  const debut = texte.indexOf('{');
  const fin = texte.lastIndexOf('}');
  if (debut < 0 || fin <= debut) return null;
  try { return JSON.parse(texte.slice(debut, fin + 1)); } catch { return null; }
}

const court = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ erreur: 'Méthode non permise' }, 405);
  if (!CLE) return json({ erreur: 'L’IA n’est pas encore configurée.' }, 503);

  const jeton = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: auth } = await supabase.auth.getUser(jeton);
  const user = auth?.user;
  if (!user) return json({ erreur: 'Connexion requise' }, 401);

  const { data: cuisiniere } = await supabase.from('cuisinieres').select('user_id').eq('user_id', user.id).maybeSingle();
  if (!cuisiniere) return json({ erreur: 'Réservé aux cuisinières' }, 403);

  const { data: reglage } = await supabase.from('reglages').select('valeur').eq('cle', 'ia_limite_jour').maybeSingle();
  const limite = Number(reglage?.valeur ?? 20);
  const { count } = await supabase.from('ia_appels').select('id', { count: 'exact', head: true })
    .eq('user_id', user.id).gte('created_at', new Date(Date.now() - 24 * 3600 * 1000).toISOString());
  if ((count ?? 0) >= limite) return json({ erreur: `Limite de ${limite} analyses par jour atteinte. Réessaie demain.` }, 429);

  const body = await req.json().catch(() => null);
  const image = String(body?.image ?? '');
  const type = String(body?.media_type ?? '');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(type) || image.length < 100 || image.length > 3_000_000) {
    return json({ erreur: 'Photo invalide ou trop lourde.' }, 400);
  }

  await supabase.from('ia_appels').insert({ user_id: user.id, usage: 'fiche_plat' });

  const reponse = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': CLE, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODELE,
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: type, data: image } },
          { type: 'text', text: CONSIGNE },
        ],
      }],
    }),
  });
  if (!reponse.ok) {
    console.error('anthropic', reponse.status, (await reponse.text()).slice(0, 500));
    return json({ erreur: 'L’IA est momentanément indisponible.' }, 502);
  }
  const sortie = await reponse.json();
  const texte = (sortie?.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('\n');
  const r = lireJson(texte);
  if (!r) return json({ erreur: 'Analyse illisible, réessaie avec une autre photo.' }, 502);
  if (r.erreur) return json({ erreur: court(r.erreur, 200) }, 422);

  const delai = DELAIS.includes(Number(r.delai_heures)) ? Number(r.delai_heures) : 2;
  const prix = Math.round(Number(r.prix_euros));
  return json({
    nom: court(r.nom, 80),
    description: court(r.description, 300),
    ingredients: court(r.ingredients, 300),
    allergenes: court(r.allergenes, 200),
    categorie: CATEGORIES.includes(r.categorie) ? r.categorie : 'plat',
    etiquettes: Array.isArray(r.etiquettes) ? [...new Set(r.etiquettes.filter((e: unknown) => ETIQUETTES.includes(String(e))))] : [],
    delai_heures: delai,
    prix_euros: Number.isFinite(prix) && prix > 0 && prix < 100 ? prix : null,
    confiance: ['haute', 'moyenne', 'faible'].includes(r.confiance) ? r.confiance : 'moyenne',
  });
});
