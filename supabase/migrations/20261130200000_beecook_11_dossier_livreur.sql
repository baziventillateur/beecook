-- BeeCook, migration 11 : dossier complet du livreur (premiers pas guidés, enregistrables à tout moment),
-- pièces dans un stockage privé, villes de travail, compte de versement Stripe, paiement automatique des courses.

-- 1. Dossier du livreur
alter table beecook.livreurs drop constraint livreurs_statut_check;
alter table beecook.livreurs add constraint livreurs_statut_check check (statut in ('incomplet', 'en_verification', 'valide', 'suspendu'));
alter table beecook.livreurs alter column statut set default 'incomplet';
alter table beecook.livreurs
  add column prenom text,
  add column nom_famille text,
  add column adresse text,
  add column code_postal text,
  add column villes jsonb not null default '[]'::jsonb,
  add column photo_path text,
  add column immatriculation text,
  add column vehicule_photo_path text,
  add column sac_isotherme boolean not null default false,
  add column sac_photo_path text,
  add column equipements text[] not null default '{}',
  add column piece_type text check (piece_type in ('cni', 'passeport', 'titre_sejour')),
  add column piece_recto_path text,
  add column piece_verso_path text,
  add column statut_juridique text check (statut_juridique in ('auto_entrepreneur', 'societe')),
  add column siret text,
  add column justificatif_path text,
  add column stripe_account_id text,
  add column versements_actifs boolean not null default false,
  add column soumis_at timestamptz,
  add column updated_at timestamptz not null default now();

alter table beecook.livraisons add column livreur_transfert_id text;

-- 2. Stockage privé des pièces : chaque livreur dans son dossier, lecture par lui et par l'admin seulement.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('beecook-livreurs', 'beecook-livreurs', false, 8388608, array['image/jpeg', 'image/webp', 'image/png', 'application/pdf'])
on conflict (id) do nothing;
create policy beecook_livreurs_select on storage.objects for select to authenticated
  using (bucket_id = 'beecook-livreurs' and ((storage.foldername(name))[1] = auth.uid()::text or beecook.is_admin()));
create policy beecook_livreurs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'beecook-livreurs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy beecook_livreurs_update on storage.objects for update to authenticated
  using (bucket_id = 'beecook-livreurs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy beecook_livreurs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'beecook-livreurs' and (storage.foldername(name))[1] = auth.uid()::text);

-- 3. Enregistrement étape par étape (seuls les champs connus sont pris ; les fichiers doivent être dans son dossier).
create function beecook.livreur_dossier(p jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  u text := auth.uid()::text;
  v beecook.livreurs%rowtype;
  k text;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  -- Les fichiers doivent appartenir au livreur (dossier à son nom).
  foreach k in array array['photo_path', 'vehicule_photo_path', 'sac_photo_path', 'piece_recto_path', 'piece_verso_path', 'justificatif_path'] loop
    if p ? k and p->>k is not null and split_part(p->>k, '/', 1) <> u then raise exception 'Fichier invalide'; end if;
  end loop;
  if p ? 'telephone' and nullif(trim(p->>'telephone'), '') is not null then perform beecook._telephone(p->>'telephone'); end if;
  if p ? 'code_postal' and nullif(trim(p->>'code_postal'), '') is not null and trim(p->>'code_postal') !~ '^[0-9]{5}$' then raise exception 'Code postal à 5 chiffres'; end if;
  if p ? 'siret' and nullif(regexp_replace(coalesce(p->>'siret', ''), '\s', '', 'g'), '') is not null
     and regexp_replace(p->>'siret', '\s', '', 'g') !~ '^[0-9]{14}$' then raise exception 'Le SIRET compte 14 chiffres'; end if;
  if p ? 'vehicule' and p->>'vehicule' not in ('pied', 'velo', 'scooter', 'voiture') then raise exception 'Moyen de transport inconnu'; end if;
  if p ? 'villes' and (jsonb_typeof(p->'villes') <> 'array' or jsonb_array_length(p->'villes') > 40) then raise exception 'Villes invalides'; end if;

  insert into beecook.livreurs (user_id, nom, telephone) values (auth.uid(), '', '')
  on conflict (user_id) do nothing;
  select * into v from beecook.livreurs where user_id = auth.uid() for update;

  update beecook.livreurs set
    prenom = case when p ? 'prenom' then nullif(left(trim(p->>'prenom'), 40), '') else prenom end,
    nom_famille = case when p ? 'nom_famille' then nullif(left(trim(p->>'nom_famille'), 40), '') else nom_famille end,
    telephone = case when p ? 'telephone' and nullif(trim(p->>'telephone'), '') is not null then beecook._telephone(p->>'telephone') else telephone end,
    adresse = case when p ? 'adresse' then nullif(left(trim(p->>'adresse'), 200), '') else adresse end,
    code_postal = case when p ? 'code_postal' then nullif(trim(p->>'code_postal'), '') else code_postal end,
    ville = case when p ? 'ville' then nullif(left(trim(p->>'ville'), 80), '') else ville end,
    villes = case when p ? 'villes' then p->'villes' else villes end,
    photo_path = case when p ? 'photo_path' then p->>'photo_path' else photo_path end,
    vehicule = case when p ? 'vehicule' then p->>'vehicule' else vehicule end,
    immatriculation = case when p ? 'immatriculation' then nullif(upper(left(trim(p->>'immatriculation'), 12)), '') else immatriculation end,
    vehicule_photo_path = case when p ? 'vehicule_photo_path' then p->>'vehicule_photo_path' else vehicule_photo_path end,
    sac_isotherme = case when p ? 'sac_isotherme' then coalesce((p->>'sac_isotherme')::boolean, false) else sac_isotherme end,
    sac_photo_path = case when p ? 'sac_photo_path' then p->>'sac_photo_path' else sac_photo_path end,
    equipements = case when p ? 'equipements' then array(select jsonb_array_elements_text(p->'equipements')
                        intersect select unnest(array['casque', 'support_telephone', 'batterie', 'gilet'])) else equipements end,
    piece_type = case when p ? 'piece_type' then nullif(p->>'piece_type', '') else piece_type end,
    piece_recto_path = case when p ? 'piece_recto_path' then p->>'piece_recto_path' else piece_recto_path end,
    piece_verso_path = case when p ? 'piece_verso_path' then p->>'piece_verso_path' else piece_verso_path end,
    statut_juridique = case when p ? 'statut_juridique' then nullif(p->>'statut_juridique', '') else statut_juridique end,
    siret = case when p ? 'siret' then nullif(regexp_replace(coalesce(p->>'siret', ''), '\s', '', 'g'), '') else siret end,
    justificatif_path = case when p ? 'justificatif_path' then p->>'justificatif_path' else justificatif_path end,
    updated_at = now()
  where user_id = auth.uid();

  update beecook.livreurs set nom = trim(coalesce(prenom, '') || ' ' || coalesce(nom_famille, ''))
  where user_id = auth.uid() and (prenom is not null or nom_famille is not null);
end $$;

-- Ce qui manque encore au dossier (liste vide = complet).
create function beecook._livreur_manques(v beecook.livreurs) returns text[]
language sql stable set search_path = ''
as $$
  select array_remove(array[
    case when v.prenom is null or v.nom_famille is null then 'identite' end,
    case when coalesce(v.telephone, '') = '' or v.adresse is null or v.code_postal is null or v.ville is null then 'contact' end,
    case when v.photo_path is null then 'photo' end,
    case when jsonb_array_length(v.villes) = 0 then 'villes' end,
    case when v.vehicule in ('scooter', 'voiture') and (v.immatriculation is null or v.vehicule_photo_path is null) then 'vehicule' end,
    case when not v.sac_isotherme or v.sac_photo_path is null then 'equipement' end,
    case when v.piece_type is null or v.piece_recto_path is null or (v.piece_type <> 'passeport' and v.piece_verso_path is null) then 'piece' end,
    case when v.statut_juridique is null or v.siret is null or v.justificatif_path is null then 'activite' end
  ], null)
$$;

-- Envoi du dossier : vérification par BeeCook.
create function beecook.livreur_soumettre() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
  manques text[];
begin
  select * into v from beecook.livreurs where user_id = auth.uid() for update;
  if not found then raise exception 'Commence par ton profil'; end if;
  manques := beecook._livreur_manques(v);
  if array_length(manques, 1) > 0 then raise exception 'Dossier incomplet : %', array_to_string(manques, ', '); end if;
  if v.statut <> 'incomplet' then return; end if;
  update beecook.livreurs set statut = 'en_verification', soumis_at = now(), updated_at = now() where user_id = auth.uid();
  perform beecook._notifier_admins('Dossier livreur à vérifier', v.nom || coalesce(' · ' || v.ville, ''));
end $$;

-- L'ancienne inscription rapide crée maintenant un dossier « incomplet » (sans alerte admin avant l'envoi).
create or replace function beecook.livreur_enregistrer(p_nom text, p_telephone text, p_ville text, p_vehicule text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if length(trim(coalesce(p_nom, ''))) not between 2 and 60 then raise exception 'Indique ton prénom et ton nom'; end if;
  if coalesce(p_vehicule, '') not in ('pied', 'velo', 'scooter', 'voiture') then raise exception 'Choisis ton moyen de transport'; end if;
  insert into beecook.livreurs (user_id, nom, telephone, ville, vehicule)
  values (auth.uid(), trim(p_nom), beecook._telephone(p_telephone), nullif(left(trim(coalesce(p_ville, '')), 80), ''), p_vehicule)
  on conflict (user_id) do update set nom = excluded.nom, telephone = excluded.telephone, ville = excluded.ville, vehicule = excluded.vehicule, updated_at = now();
end $$;

-- Données du livreur : le dossier complet (pour lui) et ce qui manque.
create or replace function beecook.livreur_courses() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
begin
  select * into v from beecook.livreurs where user_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object(
    'livreur', to_jsonb(v) - 'stripe_account_id',
    'manques', to_jsonb(beecook._livreur_manques(v)),
    'compte', v.stripe_account_id is not null,
    'proposees', case when v.statut = 'valide' then coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select l.commande_id, l.date_livraison, l.heure, l.retrait_at, l.prix_cents, l.code_postal, l.ville,
               a.code_postal as cp_retrait, a.ville as ville_retrait, o.quantite, p.nom as plat
        from beecook.livraisons l
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
        where l.statut = 'proposee' and l.bascule_at > now() and l.cuisiniere_id <> auth.uid() and l.client_id <> auth.uid()
        limit 50) x), '[]'::jsonb) else '[]'::jsonb end,
    'miennes', coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select l.commande_id, l.statut, l.date_livraison, l.heure, l.retrait_at, l.remuneration_cents,
               l.prenom, l.telephone, l.adresse, l.code_postal, l.ville, l.complement,
               c.nom as cuisiniere, a.adresse as adresse_retrait, a.code_postal as cp_retrait, a.ville as ville_retrait,
               a.complement as complement_retrait, a.telephone as tel_cuisiniere,
               o.statut as commande_statut, o.quantite, p.nom as plat
        from beecook.livraisons l
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        join beecook.cuisinieres c on c.user_id = l.cuisiniere_id
        left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
        where l.livreur_id = auth.uid() and l.statut in ('acceptee', 'recuperee')) x), '[]'::jsonb),
    'faites', coalesce((select jsonb_agg(x order by x.livree_at desc) from (
        select l.commande_id, l.date_livraison, l.livree_at, l.remuneration_cents, l.ville, p.nom as plat,
               l.livreur_paye_at is not null as paye
        from beecook.livraisons l
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        where l.livreur_id = auth.uid() and l.statut = 'livree'
        order by l.livree_at desc limit 30) x), '[]'::jsonb),
    'gains_cents', (select coalesce(sum(remuneration_cents), 0) from beecook.livraisons where livreur_id = auth.uid() and statut = 'livree')
  );
end $$;

-- Les nouvelles courses sont annoncées aux livreurs qui travaillent dans la ville (ou sans ville choisie).
create or replace function beecook._proposer_course(p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
  v_ville_cuisine text;
begin
  select * into l from beecook.livraisons where commande_id = p_commande;
  if not found or l.statut <> 'proposee' then return; end if;
  if l.bascule_at <= now() then
    update beecook.livraisons set statut = 'externe_demandee', updated_at = now() where commande_id = p_commande;
    perform beecook._livraison_appel('creer', p_commande);
    return;
  end if;
  select ville into v_ville_cuisine from beecook.adresses_cuisinieres where user_id = l.cuisiniere_id;
  perform beecook.notifier(v.user_id, 'Nouvelle course BeeCook',
    to_char(l.date_livraison, 'DD/MM') || ' vers ' || to_char(l.heure, 'HH24"h"MI') || ' · ' || l.ville || ' · ' || beecook._euros(l.prix_cents),
    'livrer')
  from beecook.livreurs v
  where v.statut = 'valide' and v.disponible and v.user_id <> l.cuisiniere_id and v.user_id <> l.client_id
    and (jsonb_array_length(v.villes) = 0 or exists (
      select 1 from jsonb_array_elements(v.villes) z
      where lower(z->>'nom') in (lower(l.ville), lower(coalesce(v_ville_cuisine, '')))));
end $$;

-- Admin : les dossiers à vérifier, avec les pièces (chemins privés, ouverts par lien temporaire dans l'admin).
create or replace function beecook.admin_logistique() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'reglages', jsonb_build_object(
      'livraison_actif', beecook._reglage('livraison_actif', 'non') = 'oui',
      'livraison_forfait_cents', beecook._reglage('livraison_forfait_cents', '590')::int,
      'livraison_bascule_minutes', beecook._reglage('livraison_bascule_minutes', '120')::int,
      'livraison_trajet_minutes', beecook._reglage('livraison_trajet_minutes', '30')::int,
      'stuart_env', beecook._reglage('stuart_env', 'sandbox'),
      'boutique_port_cents', beecook._reglage('boutique_port_cents', '0')::int,
      'webhook_url', beecook._reglage('livraison_function_url', '') || '?cle=' || beecook._reglage('livraison_webhook_cle', '')
    ),
    'livreurs_valides', (select count(*) from beecook.livreurs where statut = 'valide'),
    'livreurs_disponibles', (select count(*) from beecook.livreurs where statut = 'valide' and disponible),
    'livreurs_incomplets', (select count(*) from beecook.livreurs where statut = 'incomplet'),
    'cuisinieres_livraison', (select count(*) from beecook.cuisinieres where livraison_acceptee and statut = 'valide'),
    'livraisons_en_cours', (select count(*) from beecook.livraisons where statut in ('proposee', 'acceptee', 'externe_demandee', 'externe', 'recuperee')),
    'livraisons_faites', (select count(*) from beecook.livraisons where statut = 'livree'),
    'livraisons_internes', (select count(*) from beecook.livraisons where statut = 'livree' and prestataire = 'interne'),
    'payes_livraison_cents', (select coalesce(sum(prix_cents), 0) from beecook.livraisons where statut = 'livree'),
    'a_regler_livreurs_cents', (select coalesce(sum(remuneration_cents), 0) from beecook.livraisons where statut = 'livree' and prestataire = 'interne' and livreur_paye_at is null),
    'cout_externe_cents', (select coalesce(sum(cout_externe_cents), 0) from beecook.livraisons where prestataire = 'stuart' and statut in ('externe', 'recuperee', 'livree')),
    'livreurs_a_valider', coalesce((select jsonb_agg(x order by x.soumis_at) from (
        select v.user_id, v.nom, v.prenom, v.nom_famille, v.ville, v.adresse, v.code_postal, v.villes, v.vehicule, v.immatriculation,
               v.telephone, v.created_at, v.soumis_at, v.sac_isotherme, v.equipements, v.piece_type, v.statut_juridique, v.siret,
               v.photo_path, v.vehicule_photo_path, v.sac_photo_path, v.piece_recto_path, v.piece_verso_path, v.justificatif_path,
               v.stripe_account_id is not null as compte, v.versements_actifs, u.email
        from beecook.livreurs v join auth.users u on u.id = v.user_id where v.statut = 'en_verification' limit 100) x), '[]'::jsonb),
    'livreurs', coalesce((select jsonb_agg(x order by x.disponible desc, x.nom) from (
        select v.user_id, v.nom, v.ville, v.vehicule, v.telephone, v.disponible, v.statut, v.versements_actifs,
               (select count(*) from beecook.livraisons l where l.livreur_id = v.user_id and l.statut = 'livree') as livrees,
               (select coalesce(sum(remuneration_cents), 0) from beecook.livraisons l where l.livreur_id = v.user_id and l.statut = 'livree' and l.livreur_paye_at is null) as a_regler_cents
        from beecook.livreurs v where v.statut in ('valide', 'suspendu') limit 200) x), '[]'::jsonb),
    'livraisons', coalesce((select jsonb_agg(x order by x.ordre, x.retrait_at) from (
        select l.commande_id, l.statut, l.prestataire, l.date_livraison, l.heure, l.retrait_at, l.ville, l.code_postal,
               l.erreur, l.coursier_nom, l.prix_cents, l.cout_externe_cents, l.suivi_url, p.nom as plat, o.quantite,
               cu.nom as cuisiniere, case when l.statut = 'echec' then 0 else 1 end as ordre
        from beecook.livraisons l
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        join beecook.cuisinieres cu on cu.user_id = l.cuisiniere_id
        where l.statut in ('echec', 'proposee', 'acceptee', 'externe_demandee', 'externe', 'recuperee')
        limit 100) x), '[]'::jsonb),
    'boutique_ca_cents', (select coalesce(sum(total_cents), 0) from beecook.boutique_commandes where paye_at is not null and statut <> 'annulee'),
    'boutique_a_expedier', (select count(*) from beecook.boutique_commandes where statut = 'payee'),
    'boutique_commandes', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select b.id, b.statut, b.total_cents, b.nom, b.telephone, b.adresse, b.code_postal, b.ville, b.complement,
               b.suivi, b.created_at, b.paye_at,
               (select string_agg(l.quantite || ' × ' || l.nom, ', ') from beecook.boutique_lignes l where l.commande_id = b.id) as contenu
        from beecook.boutique_commandes b
        where b.statut <> 'en_attente' or b.created_at > now() - interval '2 days'
        order by b.created_at desc limit 100) x), '[]'::jsonb)
  );
end $$;

-- Refus d'un dossier : il redevient modifiable (statut « incomplet ») avec un message au livreur.
create or replace function beecook.admin_set_statut_livreur(p_user uuid, p_statut text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  if p_statut not in ('valide', 'suspendu', 'en_verification', 'incomplet') then raise exception 'Statut inconnu'; end if;
  update beecook.livreurs set statut = p_statut, updated_at = now(),
    disponible = case when p_statut = 'valide' then disponible else false end where user_id = p_user;
  if p_statut = 'valide' then
    perform beecook.notifier(p_user, 'Profil livreur validé', 'Bienvenue ! Passe-toi « disponible » pour recevoir les courses.', 'livrer');
  elsif p_statut = 'incomplet' then
    perform beecook.notifier(p_user, 'Dossier à compléter', 'Il manque ou faut refaire une pièce : ouvre ton dossier dans l’appli livreur.', 'livrer');
  end if;
end $$;

revoke execute on function beecook.livreur_dossier(jsonb), beecook.livreur_soumettre() from public, anon;
grant execute on function beecook.livreur_dossier(jsonb), beecook.livreur_soumettre() to authenticated;
revoke execute on function beecook._livreur_manques(beecook.livreurs) from public, anon, authenticated;
