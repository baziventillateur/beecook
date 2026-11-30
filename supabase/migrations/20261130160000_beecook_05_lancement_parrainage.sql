-- BeeCook, migration 5 : liste de lancement, profil, parrainage et récompense de lancement.

alter table beecook.utilisateurs
  add column profil text check (profil in ('client', 'cuisiniere', 'les_deux')),
  add column code_parrainage text unique,
  add column parrain_id uuid references auth.users(id) on delete set null,
  add column liste_attente_at timestamptz,
  add column onboarding_fini_at timestamptz,
  add column recompense_at timestamptz;

-- Seuil de filleuls inscrits pour gagner la récompense (modifiable sans toucher au code).
insert into beecook.reglages (cle, valeur) values ('parrainage_seuil', '3') on conflict (cle) do nothing;

-- Les colonnes sensibles (récompense, parrain) ne doivent pas être modifiables par l'utilisateur :
-- tout passe désormais par des fonctions serveur.
revoke insert, update on beecook.utilisateurs from authenticated;
drop policy if exists utilisateurs_insert_self on beecook.utilisateurs;
drop policy if exists utilisateurs_update_self on beecook.utilisateurs;

create or replace function beecook.touch() returns void
language sql security definer set search_path = ''
as $$
  insert into beecook.utilisateurs (user_id) values (auth.uid())
  on conflict (user_id) do update set last_seen_at = now();
$$;
revoke execute on function beecook.touch() from public, anon;
grant execute on function beecook.touch() to authenticated;

-- Code court sans caractères ambigus (pas de 0/O, 1/I).
create function beecook._nouveau_code() returns text
language plpgsql volatile set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v text;
begin
  loop
    v := '';
    for i in 1..6 loop
      v := v || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from beecook.utilisateurs where code_parrainage = v);
  end loop;
  return v;
end $$;
revoke execute on function beecook._nouveau_code() from public, anon, authenticated;

create function beecook.mon_parrainage() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'code', u.code_parrainage,
    'profil', u.profil,
    'liste_attente_at', u.liste_attente_at,
    'onboarding_fini_at', u.onboarding_fini_at,
    'recompense_at', u.recompense_at,
    'filleuls', (select count(*) from beecook.utilisateurs f where f.parrain_id = u.user_id and f.liste_attente_at is not null),
    'seuil', coalesce((select valeur::int from beecook.reglages where cle = 'parrainage_seuil'), 3)
  )
  from beecook.utilisateurs u where u.user_id = auth.uid();
$$;
revoke execute on function beecook.mon_parrainage() from public, anon;
grant execute on function beecook.mon_parrainage() to authenticated;

-- Inscription sur la liste de lancement (ou mise à jour du profil). Le parrain n'est retenu
-- qu'à la toute première inscription, et jamais soi-même.
create function beecook.rejoindre_liste(p_profil text, p_parrain text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  u beecook.utilisateurs%rowtype;
  v_parrain uuid;
  v_seuil int := coalesce((select valeur::int from beecook.reglages where cle = 'parrainage_seuil'), 3);
  v_n int;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if p_profil not in ('client', 'cuisiniere', 'les_deux') then raise exception 'Profil inconnu'; end if;

  insert into beecook.utilisateurs (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select * into u from beecook.utilisateurs where user_id = auth.uid() for update;

  update beecook.utilisateurs set
    profil = p_profil,
    code_parrainage = coalesce(code_parrainage, beecook._nouveau_code()),
    last_seen_at = now()
  where user_id = auth.uid();

  if u.liste_attente_at is null then
    if p_parrain is not null and u.parrain_id is null then
      select user_id into v_parrain from beecook.utilisateurs
        where code_parrainage = upper(trim(p_parrain)) and user_id <> auth.uid();
    end if;
    update beecook.utilisateurs set liste_attente_at = now(), parrain_id = coalesce(parrain_id, v_parrain)
      where user_id = auth.uid();

    if v_parrain is not null then
      select count(*) into v_n from beecook.utilisateurs where parrain_id = v_parrain and liste_attente_at is not null;
      perform beecook.notifier(v_parrain, 'Un ami s''est inscrit', v_n || ' sur ' || v_seuil || ' pour ta réduction de lancement.', 'decouvrir');
      if v_n >= v_seuil then
        update beecook.utilisateurs set recompense_at = now() where user_id = v_parrain and recompense_at is null;
        if found then
          perform beecook.notifier(v_parrain, 'Bravo, tu as gagné -50 %', 'Ton premier plat sera à moitié prix à l''ouverture de BeeCook.', 'decouvrir');
        end if;
      end if;
    end if;
  end if;

  return beecook.mon_parrainage();
end $$;
revoke execute on function beecook.rejoindre_liste(text, text) from public, anon;
grant execute on function beecook.rejoindre_liste(text, text) to authenticated;

create function beecook.onboarding_fini() returns void
language sql security definer set search_path = ''
as $$ update beecook.utilisateurs set onboarding_fini_at = coalesce(onboarding_fini_at, now()) where user_id = auth.uid() $$;
revoke execute on function beecook.onboarding_fini() from public, anon;
grant execute on function beecook.onboarding_fini() to authenticated;

-- Tableau de bord admin : indicateurs de lancement en plus.
create or replace function beecook.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'inscrits', (select count(*) from beecook.utilisateurs),
    'en_ligne', (select count(*) from beecook.utilisateurs where last_seen_at > now() - interval '5 minutes'),
    'liste_attente', (select count(*) from beecook.utilisateurs where liste_attente_at is not null),
    'profil_client', (select count(*) from beecook.utilisateurs where profil in ('client', 'les_deux')),
    'profil_cuisiniere', (select count(*) from beecook.utilisateurs where profil in ('cuisiniere', 'les_deux')),
    'parraines', (select count(*) from beecook.utilisateurs where parrain_id is not null),
    'recompenses', (select count(*) from beecook.utilisateurs where recompense_at is not null),
    'cuisinieres_a_valider', (select count(*) from beecook.cuisinieres where statut = 'en_verification'),
    'cuisinieres_validees', (select count(*) from beecook.cuisinieres where statut = 'valide'),
    'plats_actifs', (select count(*) from beecook.plats where actif),
    'commandes', (select count(*) from beecook.commandes),
    'commandes_retrait', (select count(*) from beecook.commandes where mode = 'retrait'),
    'commandes_livraison', (select count(*) from beecook.commandes where mode = 'livraison'),
    'a_valider', coalesce((select jsonb_agg(x order by x.created_at) from (
        select c.user_id, c.nom, c.ville, c.charte_signee_at, c.created_at, u.email
        from beecook.cuisinieres c join auth.users u on u.id = c.user_id
        where c.statut = 'en_verification' limit 100) x), '[]'::jsonb),
    'derniers_inscrits', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select b.user_id, u.email, b.created_at, b.last_seen_at, b.profil,
               b.liste_attente_at is not null as liste_attente,
               b.recompense_at is not null as recompense,
               (select count(*) from beecook.utilisateurs f where f.parrain_id = b.user_id and f.liste_attente_at is not null) as filleuls,
               (b.last_seen_at > now() - interval '5 minutes') as en_ligne,
               exists (select 1 from beecook.cuisinieres c where c.user_id = b.user_id) as cuisiniere,
               exists (select 1 from beecook.commandes o where o.client_id = b.user_id) as a_commande
        from beecook.utilisateurs b join auth.users u on u.id = b.user_id
        order by b.created_at desc limit 100) x), '[]'::jsonb)
  );
end $$;
