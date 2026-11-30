-- Schéma BeeCook dans le projet Supabase covoitgo (schéma séparé « beecook »).
-- Appliqué le 30/11/2026. Ne pas modifier : créer une nouvelle migration pour toute évolution.

create schema if not exists beecook;

create table beecook.cuisinieres (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nom text not null,
  ville text,
  statut text not null default 'en_verification' check (statut in ('en_verification','valide','suspendu')),
  charte_signee_at timestamptz,
  created_at timestamptz not null default now()
);

create table beecook.plats (
  id uuid primary key default gen_random_uuid(),
  cuisiniere_id uuid not null references beecook.cuisinieres(user_id) on delete cascade,
  nom text not null,
  description text,
  ingredients text,
  allergenes text,
  prix_cents integer not null check (prix_cents > 0),
  delai_preparation interval not null default interval '2 hours',
  photo_path text,
  actif boolean not null default false,
  created_at timestamptz not null default now()
);

create table beecook.commandes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references auth.users(id) on delete cascade,
  plat_id uuid not null references beecook.plats(id),
  cuisiniere_id uuid not null references beecook.cuisinieres(user_id),
  date_retrait date not null,
  mode text not null check (mode in ('retrait','livraison')),
  statut text not null default 'payee' check (statut in ('payee','prete','livree','annulee')),
  total_cents integer not null check (total_cents >= 0),
  created_at timestamptz not null default now()
);

alter table beecook.cuisinieres enable row level security;
alter table beecook.plats enable row level security;
alter table beecook.commandes enable row level security;

create policy cuisinieres_select_own on beecook.cuisinieres for select to authenticated using (user_id = auth.uid());
create policy cuisinieres_insert_own on beecook.cuisinieres for insert to authenticated with check (user_id = auth.uid());

create policy plats_select_actifs on beecook.plats for select to authenticated using (actif or cuisiniere_id = auth.uid());
create policy plats_write_own_valide on beecook.plats for all to authenticated
  using (cuisiniere_id = auth.uid())
  with check (
    cuisiniere_id = auth.uid()
    and exists (select 1 from beecook.cuisinieres c where c.user_id = auth.uid() and c.statut = 'valide')
  );

create policy commandes_select_parties on beecook.commandes for select to authenticated
  using (client_id = auth.uid() or cuisiniere_id = auth.uid());
create policy commandes_insert_client on beecook.commandes for insert to authenticated
  with check (client_id = auth.uid());

grant usage on schema beecook to authenticated;
grant select, insert, update, delete on all tables in schema beecook to authenticated;
alter default privileges in schema beecook grant select, insert, update, delete on tables to authenticated;
revoke all on all tables in schema beecook from anon;
