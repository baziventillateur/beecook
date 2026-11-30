-- BeeCook, migration 7 : avis clients après remise, et suivi des appels à l'IA (limite par cuisinière).

-- 1. Avis : un par commande remise, laissé par le client.
create table beecook.avis (
  id bigint generated always as identity primary key,
  commande_id uuid not null unique references beecook.commandes(id) on delete cascade,
  client_id uuid not null references auth.users(id) on delete cascade,
  cuisiniere_id uuid not null references beecook.cuisinieres(user_id) on delete cascade,
  plat_id uuid not null references beecook.plats(id) on delete cascade,
  note integer not null check (note between 1 and 5),
  commentaire text check (commentaire is null or char_length(commentaire) <= 500),
  created_at timestamptz not null default now()
);
create index avis_plat_idx on beecook.avis (plat_id, created_at desc);
alter table beecook.avis enable row level security;
-- Les avis sont publics pour les comptes connectés (comme sur toute plateforme d'avis).
create policy avis_select on beecook.avis for select to authenticated using (true);
grant select on beecook.avis to authenticated;
revoke insert, update, delete on beecook.avis from authenticated;

create function beecook.donner_avis(p_commande uuid, p_note integer, p_commentaire text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
begin
  select * into c from beecook.commandes where id = p_commande;
  if not found or c.client_id <> auth.uid() then raise exception 'Commande introuvable'; end if;
  if c.statut <> 'livree' then raise exception 'Tu pourras donner ton avis une fois le plat remis'; end if;
  if p_note not between 1 and 5 then raise exception 'Note de 1 à 5'; end if;
  insert into beecook.avis (commande_id, client_id, cuisiniere_id, plat_id, note, commentaire)
  values (c.id, c.client_id, c.cuisiniere_id, c.plat_id, p_note, nullif(left(trim(coalesce(p_commentaire, '')), 500), ''));
  perform beecook.notifier(c.cuisiniere_id, 'Nouvel avis ' || repeat('★', p_note),
    coalesce(nullif(left(trim(coalesce(p_commentaire, '')), 120), ''), 'Un client a noté ton plat.'), 'cuisiner');
exception when unique_violation then
  raise exception 'Tu as déjà donné ton avis sur cette commande';
end $$;
revoke execute on function beecook.donner_avis(uuid, integer, text) from public, anon;
grant execute on function beecook.donner_avis(uuid, integer, text) to authenticated;

-- Note moyenne et nombre d'avis par plat.
create function beecook.notes_plats(p_plats uuid[]) returns table (plat_id uuid, moyenne numeric, nb bigint)
language sql stable security invoker set search_path = ''
as $$
  select a.plat_id, round(avg(a.note), 1), count(*) from beecook.avis a
  where a.plat_id = any(p_plats) group by a.plat_id;
$$;
revoke execute on function beecook.notes_plats(uuid[]) from public, anon;
grant execute on function beecook.notes_plats(uuid[]) to authenticated;

-- 2. Appels à l'IA (fiche de plat par photo) : sert à limiter le nombre d'analyses par jour.
create table beecook.ia_appels (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  usage text not null,
  created_at timestamptz not null default now()
);
create index ia_appels_user_idx on beecook.ia_appels (user_id, created_at desc);
alter table beecook.ia_appels enable row level security;
insert into beecook.reglages (cle, valeur) values ('ia_limite_jour', '20') on conflict (cle) do nothing;
