-- BeeCook, migration 4 : limites anti-gaspillage (portions par jour, heure limite la veille) et messagerie par commande.

-- 1. Limites par plat
alter table beecook.plats add column portions_max_jour integer check (portions_max_jour between 1 and 200);
alter table beecook.plats add column heure_limite time not null default '20:00';
comment on column beecook.plats.portions_max_jour is 'Portions maximum par jour (vide = sans limite).';
comment on column beecook.plats.heure_limite is 'Heure limite de commande, la veille du jour de retrait (heure de Paris).';

-- Portions encore disponibles pour un plat et un jour (null = sans limite).
create function beecook.portions_restantes(p_plat uuid, p_date date) returns integer
language sql stable security definer set search_path = ''
as $$
  select case when p.portions_max_jour is null then null
    else greatest(0, p.portions_max_jour - coalesce((
      select sum(c.quantite) from beecook.commandes c
      where c.plat_id = p.id and c.date_retrait = p_date and c.statut <> 'annulee'), 0))::integer end
  from beecook.plats p where p.id = p_plat and p.actif;
$$;
revoke execute on function beecook.portions_restantes(uuid, date) from public, anon;
grant execute on function beecook.portions_restantes(uuid, date) to authenticated;

-- Contrôle à la commande : heure limite la veille et portions disponibles.
create or replace function beecook._commande_avant_insert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plat beecook.plats%rowtype;
  v_deja integer;
  v_maintenant timestamp := now() at time zone 'Europe/Paris';
begin
  -- Le verrou sur le plat évite que deux commandes simultanées dépassent la limite.
  select p.* into v_plat from beecook.plats p
    join beecook.cuisinieres c on c.user_id = p.cuisiniere_id
    where p.id = new.plat_id and p.actif and c.statut = 'valide'
    for update of p;
  if not found then raise exception 'Ce plat n''est pas disponible'; end if;
  if new.date_retrait <= v_maintenant::date then
    raise exception 'Les commandes se font pour le lendemain ou plus tard';
  end if;
  if v_maintenant >= (new.date_retrait - 1) + v_plat.heure_limite then
    raise exception 'Trop tard pour ce jour : les commandes ferment la veille à %', to_char(v_plat.heure_limite, 'HH24"h"MI');
  end if;
  if v_plat.portions_max_jour is not null then
    select coalesce(sum(quantite), 0) into v_deja from beecook.commandes
      where plat_id = new.plat_id and date_retrait = new.date_retrait and statut <> 'annulee';
    if v_deja + new.quantite > v_plat.portions_max_jour then
      raise exception 'Plus assez de portions ce jour-là (il en reste %)', greatest(0, v_plat.portions_max_jour - v_deja);
    end if;
  end if;
  new.client_id := auth.uid();
  new.cuisiniere_id := v_plat.cuisiniere_id;
  new.total_cents := v_plat.prix_cents * new.quantite;
  new.statut := 'en_attente';
  return new;
end $$;

-- 2. Messagerie : une conversation par commande, entre le client et la cuisinière.
create table beecook.messages (
  id bigint generated always as identity primary key,
  commande_id uuid not null references beecook.commandes(id) on delete cascade,
  auteur_id uuid not null references auth.users(id) on delete cascade,
  corps text not null check (char_length(trim(corps)) between 1 and 1000),
  lu_at timestamptz,
  created_at timestamptz not null default now()
);
create index messages_commande_idx on beecook.messages (commande_id, created_at);
alter table beecook.messages enable row level security;

create function beecook.est_partie(p_commande uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from beecook.commandes where id = p_commande and auth.uid() in (client_id, cuisiniere_id)) $$;
revoke execute on function beecook.est_partie(uuid) from public, anon;
grant execute on function beecook.est_partie(uuid) to authenticated;

create policy messages_select on beecook.messages for select to authenticated
  using (beecook.est_partie(commande_id) or beecook.is_admin());
create policy messages_insert on beecook.messages for insert to authenticated
  with check (auteur_id = auth.uid() and beecook.est_partie(commande_id));
grant select, insert on beecook.messages to authenticated;
revoke update, delete on beecook.messages from authenticated;

create function beecook.messages_lus(p_commande uuid) returns void
language sql security definer set search_path = ''
as $$
  update beecook.messages set lu_at = now()
  where commande_id = p_commande and auteur_id <> auth.uid() and lu_at is null and beecook.est_partie(p_commande);
$$;
revoke execute on function beecook.messages_lus(uuid) from public, anon;
grant execute on function beecook.messages_lus(uuid) to authenticated;

-- Messages non lus par commande, pour les pastilles de la liste.
create function beecook.mes_non_lus() returns table (commande_id uuid, n bigint)
language sql stable security definer set search_path = ''
as $$
  select m.commande_id, count(*) from beecook.messages m
  join beecook.commandes c on c.id = m.commande_id
  where auth.uid() in (c.client_id, c.cuisiniere_id) and m.auteur_id <> auth.uid() and m.lu_at is null
  group by m.commande_id;
$$;
revoke execute on function beecook.mes_non_lus() from public, anon;
grant execute on function beecook.mes_non_lus() to authenticated;

-- Notification (et push) à l'autre personne pour chaque message.
create function beecook._notif_message() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
  v_plat text;
  v_dest uuid;
  v_titre text;
begin
  select * into c from beecook.commandes where id = new.commande_id;
  select nom into v_plat from beecook.plats where id = c.plat_id;
  if new.auteur_id = c.client_id then
    v_dest := c.cuisiniere_id; v_titre := 'Message d''un client';
  else
    v_dest := c.client_id; v_titre := 'Message de la cuisinière';
  end if;
  perform beecook.notifier(v_dest, v_titre, v_plat || ' : ' || left(new.corps, 120));
  return new;
end $$;
create trigger message_notification after insert on beecook.messages
  for each row execute function beecook._notif_message();
