-- BeeCook, migration 10 : page Découvrir (position, filtres, meilleurs plats et cuisinières) et page publique de chaque cuisinière.

-- 0. Hygiène : les nouvelles fonctions ne sont plus exécutables par défaut par tout le monde.
alter default privileges in schema beecook revoke execute on functions from public;
revoke execute on function beecook._commande_avant_insert(), beecook._email_hook(), beecook._notif_commande(),
  beecook._notif_cuisiniere(), beecook._notif_message(), beecook._paiement_hook(), beecook._push_hook()
  from public, anon, authenticated;

-- 1. Plats : type de plat et étiquettes, pour les filtres
alter table beecook.plats
  add column categorie text not null default 'plat' check (categorie in ('entree', 'plat', 'dessert', 'boisson')),
  add column etiquettes text[] not null default '{}'
    check (etiquettes <@ array['viande', 'volaille', 'poisson', 'vegetarien', 'vegan', 'halal', 'epice', 'sans_gluten']::text[]);

-- 2. Cuisinières : lien public (slug), petite présentation
alter table beecook.cuisinieres
  add column slug text unique,
  add column bio text check (length(bio) <= 400);
grant update (bio) on beecook.cuisinieres to authenticated;

create function beecook._slug(p_nom text) returns text
language sql volatile set search_path = ''
as $$
  select coalesce(nullif(left(trim(both '-' from regexp_replace(
           translate(lower(coalesce(p_nom, '')), 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿ', 'aaaaaaceeeeiiiinooooouuuuyy'),
           '[^a-z0-9]+', '-', 'g')), 24), ''), 'cuisine')
         || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 4)
$$;

create function beecook._cuisiniere_slug() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.slug is null then new.slug := beecook._slug(new.nom); end if;
  return new;
end $$;
create trigger cuisiniere_slug before insert on beecook.cuisinieres
  for each row execute function beecook._cuisiniere_slug();
update beecook.cuisinieres set slug = beecook._slug(nom) where slug is null;
alter table beecook.cuisinieres alter column slug set not null;

-- 3. Position de la cuisine (privée). Les distances sont calculées sur une position arrondie (~1 km).
alter table beecook.adresses_cuisinieres add column lat double precision, add column lng double precision;

drop function beecook.enregistrer_adresse_cuisine(text, text, text, text, text, boolean);
create function beecook.enregistrer_adresse_cuisine(p_adresse text, p_code_postal text, p_ville text,
  p_complement text, p_telephone text, p_livraison boolean, p_lat double precision default null, p_lng double precision default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from beecook.cuisinieres where user_id = auth.uid()) then raise exception 'Réservé aux cuisinières'; end if;
  if length(trim(coalesce(p_adresse, ''))) not between 3 and 200 then raise exception 'Adresse incomplète'; end if;
  if trim(coalesce(p_code_postal, '')) !~ '^[0-9]{5}$' then raise exception 'Code postal à 5 chiffres'; end if;
  if length(trim(coalesce(p_ville, ''))) not between 1 and 80 then raise exception 'Ville manquante'; end if;
  if p_lat is not null and (p_lat not between 41 and 52 or p_lng not between -6 and 10) then
    p_lat := null; p_lng := null;  -- hors de France métropolitaine : position ignorée
  end if;
  insert into beecook.adresses_cuisinieres (user_id, adresse, code_postal, ville, complement, telephone, lat, lng, updated_at)
  values (auth.uid(), trim(p_adresse), trim(p_code_postal), trim(p_ville),
          nullif(left(trim(coalesce(p_complement, '')), 200), ''), beecook._telephone(p_telephone), p_lat, p_lng, now())
  on conflict (user_id) do update set adresse = excluded.adresse, code_postal = excluded.code_postal, ville = excluded.ville,
    complement = excluded.complement, telephone = excluded.telephone, lat = excluded.lat, lng = excluded.lng, updated_at = now();
  update beecook.cuisinieres set livraison_acceptee = coalesce(p_livraison, false) where user_id = auth.uid();
end $$;

create function beecook._distance_km(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision
language sql immutable set search_path = ''
as $$
  select 6371 * 2 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
         + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- 4. Découvrir : tous les plats publiés, avec distance, notes et activité (le tri et les filtres se font dans l'appli).
create function beecook.decouvrir(p_lat double precision default null, p_lng double precision default null) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'nom', p.nom, 'description', p.description, 'ingredients', p.ingredients, 'allergenes', p.allergenes,
    'prix_cents', p.prix_cents, 'photo_path', p.photo_path, 'portions_max_jour', p.portions_max_jour,
    'heure_limite', p.heure_limite, 'delai_preparation', p.delai_preparation, 'cuisiniere_id', p.cuisiniere_id,
    'categorie', p.categorie, 'etiquettes', p.etiquettes, 'created_at', p.created_at,
    'cuisinieres', jsonb_build_object('nom', c.nom, 'ville', c.ville, 'slug', c.slug, 'livraison_acceptee', c.livraison_acceptee),
    'note', n.moyenne, 'nb_avis', coalesce(n.nb, 0),
    'commandes_30j', coalesce(o.nb, 0),
    'distance_km', case when p_lat is null or a.lat is null then null
      else round(beecook._distance_km(p_lat, p_lng, round(a.lat::numeric, 2)::float8, round(a.lng::numeric, 2)::float8)::numeric, 1) end
  ) order by p.created_at desc), '[]'::jsonb)
  from beecook.plats p
  join beecook.cuisinieres c on c.user_id = p.cuisiniere_id and c.statut = 'valide'
  left join beecook.adresses_cuisinieres a on a.user_id = c.user_id
  left join lateral (select round(avg(v.note), 1) as moyenne, count(*) as nb from beecook.avis v where v.plat_id = p.id) n on true
  left join lateral (select count(*) as nb from beecook.commandes x
                     where x.plat_id = p.id and x.statut = 'livree' and x.date_retrait > current_date - 30) o on true
  where p.actif
$$;

-- 5. Page publique d'une cuisinière (visible sans compte, par son lien).
create function beecook.vitrine(p_slug text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'cuisiniere', jsonb_build_object(
      'id', c.user_id, 'nom', c.nom, 'ville', c.ville, 'bio', c.bio, 'slug', c.slug,
      'livraison_acceptee', c.livraison_acceptee, 'depuis', c.created_at,
      'note', (select round(avg(v.note), 1) from beecook.avis v where v.cuisiniere_id = c.user_id),
      'nb_avis', (select count(*) from beecook.avis v where v.cuisiniere_id = c.user_id),
      'commandes', (select count(*) from beecook.commandes x where x.cuisiniere_id = c.user_id and x.statut = 'livree')
    ),
    'plats', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'nom', p.nom, 'description', p.description, 'ingredients', p.ingredients, 'allergenes', p.allergenes,
        'prix_cents', p.prix_cents, 'photo_path', p.photo_path, 'portions_max_jour', p.portions_max_jour,
        'heure_limite', p.heure_limite, 'delai_preparation', p.delai_preparation, 'cuisiniere_id', p.cuisiniere_id,
        'categorie', p.categorie, 'etiquettes', p.etiquettes,
        'cuisinieres', jsonb_build_object('nom', c.nom, 'ville', c.ville, 'slug', c.slug, 'livraison_acceptee', c.livraison_acceptee),
        'note', (select round(avg(v.note), 1) from beecook.avis v where v.plat_id = p.id),
        'nb_avis', (select count(*) from beecook.avis v where v.plat_id = p.id)
      ) order by p.created_at desc) from beecook.plats p where p.cuisiniere_id = c.user_id and p.actif), '[]'::jsonb),
    'avis', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select v.note, v.commentaire, v.created_at, p.nom as plat
        from beecook.avis v join beecook.plats p on p.id = v.plat_id
        where v.cuisiniere_id = c.user_id order by v.created_at desc limit 20) x), '[]'::jsonb)
  )
  from beecook.cuisinieres c
  where c.slug = lower(trim(p_slug)) and c.statut = 'valide'
$$;

-- Droits : la page publique est lisible sans compte ; le reste demande d'être connecté.
grant usage on schema beecook to anon;
revoke execute on function beecook._slug(text), beecook._cuisiniere_slug(), beecook._distance_km(double precision, double precision, double precision, double precision)
  from public, anon, authenticated;
revoke execute on function beecook.decouvrir(double precision, double precision),
  beecook.enregistrer_adresse_cuisine(text, text, text, text, text, boolean, double precision, double precision) from public, anon;
grant execute on function beecook.decouvrir(double precision, double precision),
  beecook.enregistrer_adresse_cuisine(text, text, text, text, text, boolean, double precision, double precision) to authenticated;
revoke execute on function beecook.vitrine(text) from public;
grant execute on function beecook.vitrine(text) to anon, authenticated;
