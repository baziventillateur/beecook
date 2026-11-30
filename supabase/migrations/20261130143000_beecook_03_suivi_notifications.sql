-- BeeCook, migration 3 : suivi des commandes, notifications (cloche + push).

-- Réglages privés (clés de notification, adresse de la fonction d'envoi) : illisibles par l'appli.
create table beecook.reglages (
  cle text primary key,
  valeur text not null
);
alter table beecook.reglages enable row level security;
insert into beecook.reglages (cle, valeur)
values ('push_function_url', 'https://zleuirwirooslgtuefyi.supabase.co/functions/v1/beecook-push');

-- Les fonctions serveur (rôle service) doivent pouvoir lire et écrire le schéma BeeCook.
grant usage on schema beecook to service_role;
grant all on all tables in schema beecook to service_role;
grant all on all sequences in schema beecook to service_role;
alter default privileges in schema beecook grant all on tables to service_role;
alter default privileges in schema beecook grant all on sequences to service_role;

-- Notifications
create table beecook.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  titre text not null,
  corps text not null default '',
  onglet text not null default 'commandes',
  lu_at timestamptz,
  pushed_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on beecook.notifications (user_id, created_at desc);
alter table beecook.notifications enable row level security;
create policy notifications_select_own on beecook.notifications for select to authenticated using (user_id = auth.uid());
grant select on beecook.notifications to authenticated;
revoke insert, update, delete on beecook.notifications from authenticated;

create function beecook.notifier(p_user uuid, p_titre text, p_corps text, p_onglet text default 'commandes')
returns void language sql security definer set search_path = ''
as $$ insert into beecook.notifications (user_id, titre, corps, onglet) values (p_user, p_titre, p_corps, p_onglet) $$;
revoke execute on function beecook.notifier(uuid, text, text, text) from public, anon, authenticated;

create function beecook.notifications_lues() returns void
language sql security definer set search_path = ''
as $$ update beecook.notifications set lu_at = now() where user_id = auth.uid() and lu_at is null $$;
revoke execute on function beecook.notifications_lues() from public, anon;
grant execute on function beecook.notifications_lues() to authenticated;

-- Abonnements push (un par téléphone ou navigateur)
create table beecook.push_abonnements (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table beecook.push_abonnements enable row level security;
revoke all on beecook.push_abonnements from authenticated;

create function beecook.push_enregistrer(p_endpoint text, p_p256dh text, p_auth text) returns void
language sql security definer set search_path = ''
as $$
  insert into beecook.push_abonnements (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth;
$$;
create function beecook.push_retirer(p_endpoint text) returns void
language sql security definer set search_path = ''
as $$ delete from beecook.push_abonnements where endpoint = p_endpoint and user_id = auth.uid() $$;
revoke execute on function beecook.push_enregistrer(text, text, text) from public, anon;
revoke execute on function beecook.push_retirer(text) from public, anon;
grant execute on function beecook.push_enregistrer(text, text, text) to authenticated;
grant execute on function beecook.push_retirer(text) to authenticated;

-- Envoi push : la base appelle la fonction d'envoi avec le numéro de la notification.
create function beecook._push_hook() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
begin
  select valeur into v_url from beecook.reglages where cle = 'push_function_url';
  if v_url is null or not exists (select 1 from beecook.push_abonnements where user_id = new.user_id) then return new; end if;
  begin
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('notification_id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  exception when others then null;
  end;
  return new;
end $$;
create trigger notification_push after insert on beecook.notifications
  for each row execute function beecook._push_hook();

-- Suivi des commandes
create function beecook.commande_statut(p_id uuid, p_statut text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
begin
  select * into c from beecook.commandes where id = p_id for update;
  if not found then raise exception 'Commande introuvable'; end if;

  if auth.uid() = c.cuisiniere_id then
    if not (
      (p_statut = 'prete' and c.statut in ('en_attente', 'payee'))
      or (p_statut = 'livree' and c.statut = 'prete')
      or (p_statut = 'annulee' and c.statut in ('en_attente', 'payee', 'prete'))
    ) then raise exception 'Changement impossible depuis « % »', c.statut; end if;
  elsif auth.uid() = c.client_id then
    if not (p_statut = 'annulee' and c.statut = 'en_attente') then
      raise exception 'Tu ne peux annuler qu''une commande encore en attente';
    end if;
  else
    raise exception 'Commande d''un autre compte';
  end if;

  update beecook.commandes set statut = p_statut where id = p_id;
end $$;
revoke execute on function beecook.commande_statut(uuid, text) from public, anon;
grant execute on function beecook.commande_statut(uuid, text) to authenticated;

-- Déclencheurs de notifications
create function beecook._notif_commande() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plat text;
  v_quand text;
begin
  select nom into v_plat from beecook.plats where id = new.plat_id;
  v_quand := to_char(new.date_retrait, 'DD/MM');
  if tg_op = 'INSERT' then
    perform beecook.notifier(new.cuisiniere_id, 'Nouvelle commande', new.quantite || ' × ' || v_plat || ' pour le ' || v_quand);
  elsif new.statut is distinct from old.statut then
    if new.statut = 'prete' then
      perform beecook.notifier(new.client_id, 'Ta commande est prête', v_plat || ' t''attend (' || v_quand || ').');
    elsif new.statut = 'livree' then
      perform beecook.notifier(new.client_id, 'Commande remise', 'Bon appétit ! ' || v_plat);
    elsif new.statut = 'annulee' then
      if auth.uid() = new.client_id then
        perform beecook.notifier(new.cuisiniere_id, 'Commande annulée par le client', new.quantite || ' × ' || v_plat || ' du ' || v_quand);
      else
        perform beecook.notifier(new.client_id, 'Commande annulée', 'La cuisinière a annulé ' || v_plat || ' du ' || v_quand || '.');
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger commande_notifications after insert or update of statut on beecook.commandes
  for each row execute function beecook._notif_commande();

create function beecook._notif_cuisiniere() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  a record;
begin
  if tg_op = 'INSERT' then
    for a in select user_id from beecook.admins loop
      perform beecook.notifier(a.user_id, 'Cuisinière à valider', new.nom || coalesce(' · ' || new.ville, '') || ' a signé la charte.', 'admin');
    end loop;
  elsif new.statut is distinct from old.statut then
    if new.statut = 'valide' then
      perform beecook.notifier(new.user_id, 'Profil validé', 'Bienvenue ! Tu peux maintenant publier tes plats.', 'cuisiner');
    elsif new.statut = 'suspendu' then
      perform beecook.notifier(new.user_id, 'Profil non validé', 'L''équipe BeeCook va te contacter.', 'cuisiner');
    end if;
  end if;
  return new;
end $$;
create trigger cuisiniere_notifications after insert or update of statut on beecook.cuisinieres
  for each row execute function beecook._notif_cuisiniere();
