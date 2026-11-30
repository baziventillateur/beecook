-- BeeCook, migration 2 (appliquée le 30/11/2026 sur le projet covoitgo, schéma « beecook »).
-- Administrateur, validation des cuisinières, prix calculé côté serveur, suivi des inscrits, photos.

-- 1. Administrateurs BeeCook (séparés de ceux de covoitgo)
create table beecook.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table beecook.admins enable row level security;
create policy admins_select_self on beecook.admins for select to authenticated using (user_id = auth.uid());
insert into beecook.admins (user_id)
  select id from auth.users where email = 'baziventillateur@gmail.com'
  on conflict do nothing;

create function beecook.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from beecook.admins where user_id = auth.uid()) $$;
revoke execute on function beecook.is_admin() from public, anon;
grant execute on function beecook.is_admin() to authenticated;

-- 2. Utilisateurs BeeCook (inscrits BeeCook distincts des comptes covoitgo, état « en ligne »)
create table beecook.utilisateurs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
alter table beecook.utilisateurs enable row level security;
create policy utilisateurs_select_self on beecook.utilisateurs for select to authenticated using (user_id = auth.uid());
create policy utilisateurs_insert_self on beecook.utilisateurs for insert to authenticated with check (user_id = auth.uid());
create policy utilisateurs_update_self on beecook.utilisateurs for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create function beecook.touch() returns void
language sql security invoker set search_path = ''
as $$
  insert into beecook.utilisateurs (user_id) values (auth.uid())
  on conflict (user_id) do update set last_seen_at = now();
$$;
revoke execute on function beecook.touch() from public, anon;
grant execute on function beecook.touch() to authenticated;

-- 3. Cuisinières : profil public une fois validée ; le statut ne change que par l'admin
drop policy cuisinieres_select_own on beecook.cuisinieres;
drop policy cuisinieres_insert_own on beecook.cuisinieres;
create policy cuisinieres_select on beecook.cuisinieres for select to authenticated
  using (user_id = auth.uid() or statut = 'valide' or beecook.is_admin());
create policy cuisinieres_insert_own on beecook.cuisinieres for insert to authenticated
  with check (user_id = auth.uid() and statut = 'en_verification');
create policy cuisinieres_update_own on beecook.cuisinieres for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke update, delete on beecook.cuisinieres from authenticated;
grant update (nom, ville, charte_signee_at) on beecook.cuisinieres to authenticated;

create function beecook.admin_set_statut(p_user uuid, p_statut text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  if p_statut not in ('en_verification','valide','suspendu') then raise exception 'Statut inconnu'; end if;
  update beecook.cuisinieres set statut = p_statut where user_id = p_user;
  if p_statut <> 'valide' then
    update beecook.plats set actif = false where cuisiniere_id = p_user;
  end if;
end $$;
revoke execute on function beecook.admin_set_statut(uuid, text) from public, anon;
grant execute on function beecook.admin_set_statut(uuid, text) to authenticated;

-- 4. Plats : brouillon possible avant validation, publication réservée aux cuisinières validées
drop policy plats_select_actifs on beecook.plats;
drop policy plats_write_own_valide on beecook.plats;
create policy plats_select on beecook.plats for select to authenticated using (
  cuisiniere_id = auth.uid()
  or beecook.is_admin()
  or (actif and exists (select 1 from beecook.cuisinieres c where c.user_id = plats.cuisiniere_id and c.statut = 'valide'))
);
create policy plats_insert_own on beecook.plats for insert to authenticated with check (
  cuisiniere_id = auth.uid()
  and (not actif or exists (select 1 from beecook.cuisinieres c where c.user_id = auth.uid() and c.statut = 'valide'))
);
create policy plats_update_own on beecook.plats for update to authenticated
  using (cuisiniere_id = auth.uid())
  with check (
    cuisiniere_id = auth.uid()
    and (not actif or exists (select 1 from beecook.cuisinieres c where c.user_id = auth.uid() and c.statut = 'valide'))
  );
create policy plats_delete_own on beecook.plats for delete to authenticated using (cuisiniere_id = auth.uid());

-- 5. Commandes : prix, cuisinière et date contrôlés côté serveur
alter table beecook.commandes drop constraint commandes_statut_check;
alter table beecook.commandes add constraint commandes_statut_check
  check (statut in ('en_attente','payee','prete','livree','annulee'));
alter table beecook.commandes alter column statut set default 'en_attente';
alter table beecook.commandes add column quantite integer not null default 1 check (quantite between 1 and 20);

create function beecook._commande_avant_insert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plat beecook.plats%rowtype;
begin
  select p.* into v_plat from beecook.plats p
    join beecook.cuisinieres c on c.user_id = p.cuisiniere_id
    where p.id = new.plat_id and p.actif and c.statut = 'valide';
  if not found then raise exception 'Ce plat n''est pas disponible'; end if;
  if new.date_retrait <= (now() at time zone 'Europe/Paris')::date then
    raise exception 'Les commandes se font pour le lendemain ou plus tard';
  end if;
  new.client_id := auth.uid();
  new.cuisiniere_id := v_plat.cuisiniere_id;
  new.total_cents := v_plat.prix_cents * new.quantite;
  new.statut := 'en_attente';
  return new;
end $$;
create trigger commande_avant_insert before insert on beecook.commandes
  for each row execute function beecook._commande_avant_insert();

drop policy commandes_select_parties on beecook.commandes;
create policy commandes_select on beecook.commandes for select to authenticated
  using (client_id = auth.uid() or cuisiniere_id = auth.uid() or beecook.is_admin());
revoke update, delete on beecook.commandes from authenticated;

-- 6. Tableau de bord admin
create function beecook.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'inscrits', (select count(*) from beecook.utilisateurs),
    'en_ligne', (select count(*) from beecook.utilisateurs where last_seen_at > now() - interval '5 minutes'),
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
        select b.user_id, u.email, b.created_at, b.last_seen_at,
               (b.last_seen_at > now() - interval '5 minutes') as en_ligne,
               exists (select 1 from beecook.cuisinieres c where c.user_id = b.user_id) as cuisiniere,
               exists (select 1 from beecook.commandes o where o.client_id = b.user_id) as a_commande
        from beecook.utilisateurs b join auth.users u on u.id = b.user_id
        order by b.created_at desc limit 100) x), '[]'::jsonb)
  );
end $$;
revoke execute on function beecook.admin_overview() from public, anon;
grant execute on function beecook.admin_overview() to authenticated;

grant select, insert, update on beecook.utilisateurs to authenticated;
grant select on beecook.admins to authenticated;

-- 7. Photos des plats : dossier par cuisinière, lecture publique, fichiers limités à 2 Mo
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('beecook-plats', 'beecook-plats', true, 2097152, array['image/webp','image/jpeg'])
on conflict (id) do nothing;

create policy beecook_plats_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'beecook-plats' and (storage.foldername(name))[1] = auth.uid()::text);
create policy beecook_plats_update_own on storage.objects for update to authenticated
  using (bucket_id = 'beecook-plats' and (storage.foldername(name))[1] = auth.uid()::text);
create policy beecook_plats_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'beecook-plats' and (storage.foldername(name))[1] = auth.uid()::text);
