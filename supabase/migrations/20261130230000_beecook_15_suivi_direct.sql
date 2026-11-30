-- BeeCook 15 : suivi en direct.
-- Position réelle du livreur pendant ses courses, poussée en direct (Realtime) sur un canal secret par
-- livraison ou par colis ; temps d'arrivée calculé avec la circulation par la fonction beecook-trajet.
-- Discrétion : pendant l'approche (le livreur va chez la cuisinière ou l'expéditeur), on ne donne que la
-- distance restante, jamais le point ; après le retrait, le point n'apparaît qu'à plus de 400 m du départ.

-- Un jeton secret par livraison (le colis a déjà le sien) : il nomme le canal de suivi en direct.
alter table beecook.livraisons
  add column suivi_jeton text not null default replace(gen_random_uuid()::text, '-', ''),
  add column dest_lat double precision,
  add column dest_lng double precision;
create unique index livraisons_suivi_jeton_idx on beecook.livraisons (suivi_jeton);

-- Dernière position du livreur, gardée seulement pendant ses courses.
create table beecook.positions_livreurs (
  livreur_id uuid primary key references auth.users(id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  precision_m integer,
  at timestamptz not null default now()
);
alter table beecook.positions_livreurs enable row level security;
revoke all on beecook.positions_livreurs from anon, authenticated;

-- Temps de trajet calculé (avec la circulation quand c'est possible), par suivi.
create table beecook.trajets (
  jeton text primary key,
  phase text not null,
  minutes integer,          -- minutes restantes jusqu'à l'arrivée, comptées depuis calcule_at
  retrait_min integer,      -- minutes restantes jusqu'au retrait (approche, avec la position réelle)
  retard_min integer,       -- retard dû à la circulation
  gps boolean not null default false,
  source text,
  calcule_at timestamptz not null default now()
);
alter table beecook.trajets enable row level security;
revoke all on beecook.trajets from anon, authenticated;
grant select, insert, update, delete on beecook.trajets to service_role;

-- Message sur le canal de suivi (jamais bloquant).
create function beecook._direct(p_jeton text, p_evenement text, p_contenu jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_jeton is null then return; end if;
  perform realtime.send(p_contenu, p_evenement, 'beecook-suivi-' || p_jeton, false);
exception when others then null;
end $$;

-- Ce qu'un suivi peut voir de la position du livreur (voir l'en-tête).
create function beecook._position_vue(p_phase text, p_dep_lat double precision, p_dep_lng double precision,
  p_lat double precision, p_lng double precision, p_at timestamptz) returns jsonb
language sql stable set search_path = ''
as $$
  select case
    when p_lat is null then null
    when p_phase = 'route' and (p_dep_lat is null or beecook._distance_km(p_lat, p_lng, p_dep_lat, p_dep_lng) > 0.4)
      then jsonb_build_object('lat', round(p_lat::numeric, 5), 'lng', round(p_lng::numeric, 5), 'at', p_at)
    when p_phase = 'approche' and p_dep_lat is not null
      then jsonb_build_object('km_retrait', round(beecook._distance_km(p_lat, p_lng, p_dep_lat, p_dep_lng)::numeric, 1), 'at', p_at)
    else jsonb_build_object('at', p_at)
  end
$$;

-- Courses en cours d'un livreur : jeton, phase et point de retrait.
create function beecook._suivis_actifs(p_livreur uuid)
returns table (jeton text, phase text, dep_lat double precision, dep_lng double precision)
language sql stable security definer set search_path = ''
as $$
  select l.suivi_jeton, case l.statut when 'recuperee' then 'route' else 'approche' end, a.lat, a.lng
    from beecook.livraisons l left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
   where l.livreur_id = p_livreur and l.prestataire = 'interne' and l.statut in ('acceptee', 'recuperee')
  union all
  select c.suivi_jeton, case c.statut when 'recuperee' then 'route' else 'approche' end, c.dep_lat, c.dep_lng
    from beecook.colis c
   where c.livreur_id = p_livreur and c.statut in ('acceptee', 'recuperee')
$$;

-- Le livreur envoie sa position (toutes les 10 à 15 s pendant une course). Hors course, rien n'est gardé.
create function beecook.livreur_position(p_lat double precision, p_lng double precision, p_precision integer default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  n int := 0;
  v_dernier timestamptz;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if p_lat is null or p_lng is null or p_lat not between 41 and 51.5 or p_lng not between -5.5 and 10 then
    return jsonb_build_object('actif', false, 'raison', 'hors_zone');
  end if;
  if not exists (select 1 from beecook._suivis_actifs(auth.uid())) then
    delete from beecook.positions_livreurs where livreur_id = auth.uid();
    return jsonb_build_object('actif', false);
  end if;
  select at into v_dernier from beecook.positions_livreurs where livreur_id = auth.uid();
  if v_dernier > now() - interval '4 seconds' then return jsonb_build_object('actif', true, 'suivis', 0); end if;
  insert into beecook.positions_livreurs (livreur_id, lat, lng, precision_m, at)
  values (auth.uid(), p_lat, p_lng, p_precision, now())
  on conflict (livreur_id) do update set lat = excluded.lat, lng = excluded.lng, precision_m = excluded.precision_m, at = excluded.at;
  for r in select * from beecook._suivis_actifs(auth.uid()) loop
    perform beecook._direct(r.jeton, 'position', beecook._position_vue(r.phase, r.dep_lat, r.dep_lng, p_lat, p_lng, now()));
    n := n + 1;
  end loop;
  return jsonb_build_object('actif', true, 'suivis', n);
end $$;

-- Le livreur arrête de partager (fin de service, appli fermée proprement).
create function beecook.livreur_position_stop() returns void
language sql security definer set search_path = ''
as $$ delete from beecook.positions_livreurs where livreur_id = auth.uid() $$;

-- Ce que voit un suivi (client, expéditeur ou destinataire) à partir du jeton secret.
create function beecook.suivi_direct(p_jeton text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c beecook.colis%rowtype;
  l beecook.livraisons%rowtype;
  o beecook.commandes%rowtype;
  a beecook.adresses_cuisinieres%rowtype;
  p beecook.positions_livreurs%rowtype;
  t beecook.trajets%rowtype;
  v_phase text;
  v_vehicule text;
begin
  if p_jeton is null or p_jeton !~ '^[0-9a-f]{32}$' then return null; end if;
  select * into t from beecook.trajets where jeton = p_jeton;
  select * into c from beecook.colis where suivi_jeton = p_jeton and statut <> 'attente_paiement';
  if found then
    v_phase := case c.statut when 'recuperee' then 'route' when 'acceptee' then 'approche' when 'proposee' then 'attente' else 'fini' end;
    if v_phase in ('approche', 'route') then
      select * into p from beecook.positions_livreurs where livreur_id = c.livreur_id and at > now() - interval '3 minutes';
      select vehicule into v_vehicule from beecook.livreurs where user_id = c.livreur_id;
    end if;
    return jsonb_build_object('type', 'colis', 'statut', c.statut, 'phase', v_phase, 'vehicule', v_vehicule,
      'retrait_at', c.retrait_at, 'recuperee_at', c.recuperee_at, 'livree_at', c.livree_at,
      'dep', jsonb_build_object('lat', round(c.dep_lat::numeric, 2), 'lng', round(c.dep_lng::numeric, 2)),
      'dest', jsonb_build_object('lat', round(c.dest_lat::numeric, 3), 'lng', round(c.dest_lng::numeric, 3)),
      'pos', beecook._position_vue(v_phase, c.dep_lat, c.dep_lng, p.lat, p.lng, p.at),
      'trajet', case when t.phase = v_phase then jsonb_build_object('minutes', t.minutes, 'retrait_min', t.retrait_min,
        'retard_min', t.retard_min, 'gps', t.gps, 'calcule_at', t.calcule_at) end);
  end if;

  select * into l from beecook.livraisons where suivi_jeton = p_jeton;
  if not found then return null; end if;
  select * into o from beecook.commandes where id = l.commande_id;
  select * into a from beecook.adresses_cuisinieres where user_id = l.cuisiniere_id;
  v_phase := case
    when l.statut = 'recuperee' then 'route'
    when l.statut in ('acceptee', 'externe', 'externe_demandee') then 'approche'
    when l.statut = 'proposee' then 'attente'
    else 'fini' end;
  if v_phase in ('approche', 'route') and l.prestataire = 'interne' then
    select * into p from beecook.positions_livreurs where livreur_id = l.livreur_id and at > now() - interval '3 minutes';
    select vehicule into v_vehicule from beecook.livreurs where user_id = l.livreur_id;
  end if;
  return jsonb_build_object('type', 'repas', 'statut', l.statut, 'commande', o.statut, 'phase', v_phase, 'vehicule', v_vehicule,
    'retrait_at', l.retrait_at, 'recuperee_at', l.recuperee_at, 'livree_at', l.livree_at, 'eta_at', l.eta_at,
    'dep', case when a.lat is not null then jsonb_build_object('lat', round(a.lat::numeric, 2), 'lng', round(a.lng::numeric, 2)) end,
    'dest', case when l.dest_lat is not null then jsonb_build_object('lat', round(l.dest_lat::numeric, 3), 'lng', round(l.dest_lng::numeric, 3)) end,
    'pos', beecook._position_vue(v_phase, a.lat, a.lng, p.lat, p.lng, p.at),
    'trajet', case when t.phase = v_phase then jsonb_build_object('minutes', t.minutes, 'retrait_min', t.retrait_min,
      'retard_min', t.retard_min, 'gps', t.gps, 'calcule_at', t.calcule_at) end);
end $$;

-- Pour la fonction beecook-trajet (rôle service seulement) : points exacts, phase, véhicule, dernier calcul.
create function beecook._trajet_entrees(p_jeton text) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c beecook.colis%rowtype;
  l beecook.livraisons%rowtype;
  a beecook.adresses_cuisinieres%rowtype;
  p beecook.positions_livreurs%rowtype;
  t beecook.trajets%rowtype;
  v_phase text;
  v_vehicule text;
begin
  select * into t from beecook.trajets where jeton = p_jeton;
  select * into c from beecook.colis where suivi_jeton = p_jeton;
  if found then
    v_phase := case c.statut when 'recuperee' then 'route' when 'acceptee' then 'approche' when 'proposee' then 'attente' else 'fini' end;
    if v_phase = 'fini' then return jsonb_build_object('actif', false); end if;
    select * into p from beecook.positions_livreurs where livreur_id = c.livreur_id and at > now() - interval '3 minutes';
    select vehicule into v_vehicule from beecook.livreurs where user_id = c.livreur_id;
    return jsonb_build_object('actif', true, 'phase', v_phase, 'vehicule', coalesce(v_vehicule, case c.taille when 'grand' then 'voiture' else 'scooter' end),
      'dep', jsonb_build_object('lat', c.dep_lat, 'lng', c.dep_lng), 'dest', jsonb_build_object('lat', c.dest_lat, 'lng', c.dest_lng),
      'pos', case when p.livreur_id is not null then jsonb_build_object('lat', p.lat, 'lng', p.lng, 'at', p.at) end,
      'cache', case when t.jeton is not null then to_jsonb(t) end);
  end if;
  select * into l from beecook.livraisons where suivi_jeton = p_jeton;
  if not found then return null; end if;
  v_phase := case
    when l.statut = 'recuperee' then 'route'
    when l.statut in ('acceptee', 'externe', 'externe_demandee') then 'approche'
    when l.statut = 'proposee' then 'attente'
    else 'fini' end;
  if v_phase = 'fini' then return jsonb_build_object('actif', false); end if;
  select * into a from beecook.adresses_cuisinieres where user_id = l.cuisiniere_id;
  if l.prestataire = 'interne' then
    select * into p from beecook.positions_livreurs where livreur_id = l.livreur_id and at > now() - interval '3 minutes';
    select vehicule into v_vehicule from beecook.livreurs where user_id = l.livreur_id;
  end if;
  return jsonb_build_object('actif', true, 'phase', v_phase, 'vehicule', coalesce(v_vehicule, 'scooter'), 'commande_id', l.commande_id,
    'dep', case when a.lat is not null then jsonb_build_object('lat', a.lat, 'lng', a.lng) end,
    'dest', case when l.dest_lat is not null then jsonb_build_object('lat', l.dest_lat, 'lng', l.dest_lng) end,
    'adresse_client', concat_ws(' ', l.adresse, l.code_postal, l.ville),
    'pos', case when p.livreur_id is not null then jsonb_build_object('lat', p.lat, 'lng', p.lng, 'at', p.at) end,
    'cache', case when t.jeton is not null then to_jsonb(t) end);
end $$;

-- Chaque changement d'état est poussé sur le canal : l'appli relit seulement ce suivi.
create function beecook._direct_livraison() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.statut is distinct from old.statut then
    perform beecook._direct(new.suivi_jeton, 'statut', jsonb_build_object('statut', new.statut));
  end if;
  return new;
end $$;
create trigger livraisons_direct after update of statut on beecook.livraisons for each row execute function beecook._direct_livraison();

create function beecook._direct_commande() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.statut is distinct from old.statut then
    perform beecook._direct(l.suivi_jeton, 'statut', jsonb_build_object('commande', new.statut))
       from beecook.livraisons l where l.commande_id = new.id;
  end if;
  return new;
end $$;
create trigger commandes_direct after update of statut on beecook.commandes for each row execute function beecook._direct_commande();

create function beecook._direct_colis() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.statut is distinct from old.statut then
    perform beecook._direct(new.suivi_jeton, 'statut', jsonb_build_object('statut', new.statut));
  end if;
  return new;
end $$;
create trigger colis_direct after update of statut on beecook.colis for each row execute function beecook._direct_colis();

-- Le client reçoit le jeton de suivi de ses livraisons (la cuisinière, non).
create or replace function beecook.livraisons_suivi() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'commande_id', l.commande_id, 'statut', l.statut, 'prestataire', l.prestataire, 'heure', l.heure,
    'retrait_at', l.retrait_at, 'suivi_url', l.suivi_url, 'eta_at', l.eta_at, 'coursier_nom', l.coursier_nom,
    'coursier_tel', case when l.statut in ('acceptee', 'externe', 'recuperee') then l.coursier_tel end,
    'prix_cents', l.prix_cents, 'recuperee_at', l.recuperee_at, 'livree_at', l.livree_at, 'updated_at', l.updated_at,
    'vehicule', case when l.prestataire = 'interne' then v.vehicule end,
    'ville_depart', a.ville, 'ville', l.ville,
    'suivi_jeton', case when l.client_id = auth.uid() then l.suivi_jeton end,
    'adresse', case when l.client_id = auth.uid() then l.adresse || ', ' || l.code_postal || ' ' || l.ville end
  )), '[]'::jsonb)
  from beecook.livraisons l
  left join beecook.livreurs v on v.user_id = l.livreur_id
  left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
  where (l.client_id = auth.uid() or l.cuisiniere_id = auth.uid()) and l.created_at > now() - interval '60 days'
$$;

-- Nettoyage : une position ne survit pas à la course, ni à 15 minutes sans nouvelle.
create function beecook._positions_nettoyage() returns void
language sql security definer set search_path = ''
as $$
  delete from beecook.positions_livreurs p
   where p.at < now() - interval '15 minutes' or not exists (select 1 from beecook._suivis_actifs(p.livreur_id));
  delete from beecook.trajets where calcule_at < now() - interval '1 day';
$$;
select cron.schedule('beecook-positions', '*/2 * * * *', 'select beecook._positions_nettoyage()');

revoke execute on function beecook._direct(text, text, jsonb), beecook._suivis_actifs(uuid),
  beecook._position_vue(text, double precision, double precision, double precision, double precision, timestamptz),
  beecook._trajet_entrees(text), beecook._direct_livraison(), beecook._direct_commande(), beecook._direct_colis(),
  beecook._positions_nettoyage() from public, anon, authenticated;
grant execute on function beecook._trajet_entrees(text) to service_role;
revoke execute on function beecook.livreur_position(double precision, double precision, integer), beecook.livreur_position_stop(),
  beecook.suivi_direct(text) from public;
grant execute on function beecook.livreur_position(double precision, double precision, integer), beecook.livreur_position_stop() to authenticated;
grant execute on function beecook.suivi_direct(text) to anon, authenticated;
