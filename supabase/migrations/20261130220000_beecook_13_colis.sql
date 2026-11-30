-- BeeCook 13 : envoi de colis (option rangée dans les réglages), suivi animé, suivi public du destinataire.
-- Les colis passent d'abord par les livreurs BeeCook (le véhicule doit convenir à la taille), payés à la commande.
-- Un code à 4 chiffres, envoyé au destinataire, confirme la remise.

insert into beecook.reglages (cle, valeur) values
  ('colis_actif', 'oui'),
  ('colis_prix_petit', '690'), ('colis_prix_moyen', '990'), ('colis_prix_grand', '1490'),
  ('colis_prix_km', '90'), ('colis_km_inclus', '2'), ('colis_distance_max', '30')
on conflict (cle) do nothing;

create table beecook.colis (
  id uuid primary key default gen_random_uuid(),
  expediteur_id uuid not null references auth.users(id) on delete cascade,
  taille text not null check (taille in ('petit', 'moyen', 'grand')),
  contenu text check (char_length(contenu) <= 140),
  dep_nom text not null, dep_telephone text not null, dep_adresse text not null, dep_code_postal text not null,
  dep_ville text not null, dep_complement text, dep_lat double precision not null, dep_lng double precision not null,
  dest_nom text not null, dest_telephone text not null, dest_email text not null, dest_adresse text not null,
  dest_code_postal text not null, dest_ville text not null, dest_complement text,
  dest_lat double precision not null, dest_lng double precision not null,
  distance_km numeric(6, 1) not null,
  prix_cents integer not null check (prix_cents > 0),
  retrait_at timestamptz not null,
  statut text not null default 'attente_paiement'
    check (statut in ('attente_paiement', 'proposee', 'acceptee', 'recuperee', 'livree', 'annulee')),
  livreur_id uuid references auth.users(id) on delete set null,
  remuneration_cents integer,
  code_remise text not null default lpad(floor(random() * 10000)::int::text, 4, '0'),
  essais_code integer not null default 0,
  suivi_jeton text not null unique default replace(gen_random_uuid()::text, '-', ''),
  checkout_session_id text,
  payment_intent_id text,
  paye_at timestamptz,
  acceptee_at timestamptz,
  recuperee_at timestamptz,
  livree_at timestamptz,
  annulee_at timestamptz,
  annulation_motif text,
  remboursement_statut text,
  rembourse_at timestamptz,
  livreur_paye_at timestamptz,
  livreur_transfert_id text,
  email_dest_at timestamptz,
  alerte_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index colis_statut_idx on beecook.colis (statut, retrait_at);
create index colis_expediteur_idx on beecook.colis (expediteur_id, created_at desc);
create index colis_livreur_idx on beecook.colis (livreur_id);
alter table beecook.colis enable row level security;
revoke all on beecook.colis from anon, authenticated;

-- Le véhicule doit convenir : petit (tout, à pied jusqu'à 2 km), moyen (vélo, scooter, voiture), grand (voiture).
create function beecook._colis_vehicule_ok(p_taille text, p_vehicule text, p_km numeric) returns boolean
language sql immutable set search_path = ''
as $$
  select case p_taille
    when 'petit' then p_vehicule in ('velo', 'scooter', 'voiture') or (p_vehicule = 'pied' and p_km <= 2)
    when 'moyen' then p_vehicule in ('velo', 'scooter', 'voiture')
    when 'grand' then p_vehicule = 'voiture'
    else false end
$$;

-- Distance par la route, estimée (vol d'oiseau × 1,3).
create function beecook._colis_km(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision) returns numeric
language sql immutable set search_path = ''
as $$ select round((beecook._distance_km(lat1, lng1, lat2, lng2) * 1.3)::numeric, 1) $$;

-- Prix : forfait selon la taille + un prix par km au-delà des km inclus, arrondi aux 10 centimes supérieurs.
create function beecook._colis_prix(p_taille text, p_km numeric) returns integer
language sql stable set search_path = ''
as $$
  select (ceil((beecook._reglage('colis_prix_' || p_taille, '990')::int
          + greatest(0, p_km - beecook._reglage('colis_km_inclus', '2')::numeric) * beecook._reglage('colis_prix_km', '90')::int) / 10.0) * 10)::int
$$;

create function beecook.colis_tarifs() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'actif', beecook._reglage('colis_actif', 'non') = 'oui',
    'petit', beecook._reglage('colis_prix_petit', '690')::int,
    'moyen', beecook._reglage('colis_prix_moyen', '990')::int,
    'grand', beecook._reglage('colis_prix_grand', '1490')::int,
    'prix_km', beecook._reglage('colis_prix_km', '90')::int,
    'km_inclus', beecook._reglage('colis_km_inclus', '2')::numeric,
    'distance_max', beecook._reglage('colis_distance_max', '30')::numeric)
$$;

create function beecook._colis_texte(p jsonb, p_cle text, p_min int, p_max int, p_nom text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := trim(coalesce(p->>p_cle, ''));
begin
  if char_length(v) < p_min or char_length(v) > p_max then raise exception '%', p_nom; end if;
  return nullif(v, '');
end $$;

-- Création d'un envoi (en attente de paiement). Le prix est calculé ici, pas dans l'appli.
create function beecook.colis_creer(p jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_km numeric;
  v_retrait timestamptz;
  v_heure time;
  c beecook.colis%rowtype;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if beecook._reglage('colis_actif', 'non') <> 'oui' then raise exception 'L''envoi de colis n''est pas encore ouvert'; end if;
  if coalesce(p->>'taille', '') not in ('petit', 'moyen', 'grand') then raise exception 'Choisis la taille du colis'; end if;
  if (select count(*) from beecook.colis where expediteur_id = auth.uid() and statut = 'attente_paiement' and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Trop d''envois en attente de paiement : paie ou annule les précédents';
  end if;
  if coalesce(p->>'dep_code_postal', '') !~ '^[0-9]{5}$' or coalesce(p->>'dest_code_postal', '') !~ '^[0-9]{5}$' then
    raise exception 'Choisis les adresses dans la liste proposée';
  end if;
  if coalesce(p->>'dest_email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(p->>'dest_email') > 120 then
    raise exception 'Adresse e-mail du destinataire invalide';
  end if;
  if coalesce((p->>'dep_lat')::double precision, 0) not between 41 and 51.5 or coalesce((p->>'dep_lng')::double precision, 99) not between -5.5 and 10
     or coalesce((p->>'dest_lat')::double precision, 0) not between 41 and 51.5 or coalesce((p->>'dest_lng')::double precision, 99) not between -5.5 and 10 then
    raise exception 'Adresse hors de France';
  end if;
  v_km := greatest(0.5, beecook._colis_km((p->>'dep_lat')::double precision, (p->>'dep_lng')::double precision,
                                         (p->>'dest_lat')::double precision, (p->>'dest_lng')::double precision));
  if v_km > beecook._reglage('colis_distance_max', '30')::numeric then
    raise exception 'Trop loin : % km maximum pour le moment', beecook._reglage('colis_distance_max', '30');
  end if;
  v_retrait := (p->>'retrait_at')::timestamptz;
  if v_retrait is null then raise exception 'Choisis l''heure de retrait'; end if;
  v_heure := (v_retrait at time zone 'Europe/Paris')::time;
  if v_retrait < now() + interval '20 minutes' or v_retrait > now() + interval '7 days' then raise exception 'Choisis une heure de retrait plus tard'; end if;
  if v_heure < time '08:00' or v_heure > time '20:30' then raise exception 'Les colis sont récupérés entre 8 h et 20 h 30'; end if;

  insert into beecook.colis (expediteur_id, taille, contenu,
    dep_nom, dep_telephone, dep_adresse, dep_code_postal, dep_ville, dep_complement, dep_lat, dep_lng,
    dest_nom, dest_telephone, dest_email, dest_adresse, dest_code_postal, dest_ville, dest_complement, dest_lat, dest_lng,
    distance_km, prix_cents, retrait_at)
  values (auth.uid(), p->>'taille', beecook._colis_texte(p, 'contenu', 0, 140, 'Contenu trop long'),
    beecook._colis_texte(p, 'dep_nom', 2, 60, 'Indique ton nom'), beecook._telephone(p->>'dep_telephone'),
    beecook._colis_texte(p, 'dep_adresse', 3, 200, 'Adresse de départ manquante'), p->>'dep_code_postal',
    beecook._colis_texte(p, 'dep_ville', 1, 80, 'Ville de départ manquante'), beecook._colis_texte(p, 'dep_complement', 0, 120, 'Complément trop long'),
    (p->>'dep_lat')::double precision, (p->>'dep_lng')::double precision,
    beecook._colis_texte(p, 'dest_nom', 2, 60, 'Indique le nom du destinataire'), beecook._telephone(p->>'dest_telephone'),
    lower(trim(p->>'dest_email')),
    beecook._colis_texte(p, 'dest_adresse', 3, 200, 'Adresse d''arrivée manquante'), p->>'dest_code_postal',
    beecook._colis_texte(p, 'dest_ville', 1, 80, 'Ville d''arrivée manquante'), beecook._colis_texte(p, 'dest_complement', 0, 120, 'Complément trop long'),
    (p->>'dest_lat')::double precision, (p->>'dest_lng')::double precision,
    v_km, beecook._colis_prix(p->>'taille', v_km), v_retrait)
  returning * into c;
  return jsonb_build_object('id', c.id, 'prix_cents', c.prix_cents, 'distance_km', c.distance_km);
end $$;

-- Les envois de l'expéditeur, avec le livreur une fois trouvé.
create function beecook.mes_colis() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
    select c.id, c.statut, c.taille, c.contenu, c.distance_km, c.prix_cents, c.retrait_at, c.created_at, c.paye_at,
           c.acceptee_at, c.recuperee_at, c.livree_at, c.annulee_at, c.annulation_motif, c.remboursement_statut,
           c.dep_adresse, c.dep_code_postal, c.dep_ville, c.dest_nom, c.dest_telephone, c.dest_email,
           c.dest_adresse, c.dest_code_postal, c.dest_ville, c.code_remise, c.suivi_jeton,
           case when c.statut in ('acceptee', 'recuperee', 'livree') then split_part(v.nom, ' ', 1) end as livreur_prenom,
           case when c.statut in ('acceptee', 'recuperee', 'livree') then v.vehicule end as livreur_vehicule,
           case when c.statut in ('acceptee', 'recuperee') then v.telephone end as livreur_telephone
    from beecook.colis c left join beecook.livreurs v on v.user_id = c.livreur_id
    where c.expediteur_id = auth.uid() and (c.statut <> 'attente_paiement' or c.created_at > now() - interval '2 days')
    order by c.created_at desc limit 50) x
$$;

-- Suivi public (lien envoyé au destinataire) : ni adresse ni téléphone, seulement l'avancement.
create function beecook.colis_suivi(p_jeton text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('statut', c.statut, 'taille', c.taille, 'distance_km', c.distance_km,
    'dep_ville', c.dep_ville, 'dest_ville', c.dest_ville, 'dest_prenom', split_part(c.dest_nom, ' ', 1),
    'expediteur', split_part(c.dep_nom, ' ', 1), 'retrait_at', c.retrait_at, 'paye_at', c.paye_at,
    'acceptee_at', c.acceptee_at, 'recuperee_at', c.recuperee_at, 'livree_at', c.livree_at, 'annulee_at', c.annulee_at,
    'code_remise', case when c.statut in ('proposee', 'acceptee', 'recuperee') then c.code_remise end,
    'livreur_prenom', case when c.statut in ('acceptee', 'recuperee', 'livree') then split_part(v.nom, ' ', 1) end,
    'livreur_vehicule', case when c.statut in ('acceptee', 'recuperee', 'livree') then v.vehicule end)
  from beecook.colis c left join beecook.livreurs v on v.user_id = c.livreur_id
  where c.suivi_jeton = p_jeton and c.statut <> 'attente_paiement' and char_length(coalesce(p_jeton, '')) = 32
$$;

create function beecook.colis_annuler(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update beecook.colis set statut = 'annulee', annulee_at = now(), annulation_motif = 'expediteur', updated_at = now()
   where id = p_id and expediteur_id = auth.uid() and statut in ('attente_paiement', 'proposee');
  if not found then raise exception 'Cet envoi ne peut plus être annulé : un livreur s''en occupe. Écris à contact@beecook.fr'; end if;
end $$;

-- Annonce de la course aux livreurs BeeCook dont le véhicule convient, dans leurs villes.
create function beecook._proposer_colis(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.colis%rowtype;
begin
  select * into c from beecook.colis where id = p_id;
  if not found or c.statut <> 'proposee' then return; end if;
  perform beecook.notifier(v.user_id, 'Nouveau colis à livrer',
    initcap(c.taille) || ' colis · ' || c.dep_ville || ' → ' || c.dest_ville || ' · ' || to_char(c.retrait_at at time zone 'Europe/Paris', 'DD/MM HH24"h"MI') || ' · ' || beecook._euros(c.prix_cents),
    'livrer')
  from beecook.livreurs v
  where v.statut = 'valide' and v.disponible and v.user_id <> c.expediteur_id
    and beecook._colis_vehicule_ok(c.taille, v.vehicule, c.distance_km)
    and (jsonb_array_length(v.villes) = 0 or exists (
      select 1 from jsonb_array_elements(v.villes) z where lower(z->>'nom') in (lower(c.dep_ville), lower(c.dest_ville))));
end $$;

-- Ce qui suit chaque changement d'état : annonces, notifications, e-mail du destinataire, versement, remboursement.
create function beecook._colis_apres_maj() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_qui text;
begin
  if new.statut is not distinct from old.statut then return new; end if;
  if new.statut = 'proposee' and old.statut = 'attente_paiement' then
    perform beecook.notifier(new.expediteur_id, 'Paiement reçu',
      'On cherche un livreur pour ton colis vers ' || new.dest_ville || '. Code de remise : ' || new.code_remise, 'colis');
    perform beecook._proposer_colis(new.id);
    if beecook._reglage('emails_actifs', 'non') = 'oui' then
      begin
        perform net.http_post(url := beecook._reglage('email_function_url', ''),
          body := jsonb_build_object('type', 'colis', 'colis_id', new.id), headers := '{"Content-Type": "application/json"}'::jsonb);
      exception when others then null;
      end;
    end if;
  elsif new.statut = 'acceptee' then
    select split_part(nom, ' ', 1) into v_qui from beecook.livreurs where user_id = new.livreur_id;
    perform beecook.notifier(new.expediteur_id, 'Livreur trouvé',
      coalesce(v_qui, 'Un livreur BeeCook') || ' récupère ton colis vers ' || to_char(new.retrait_at at time zone 'Europe/Paris', 'HH24"h"MI') || '.', 'colis');
  elsif new.statut = 'recuperee' then
    perform beecook.notifier(new.expediteur_id, 'Colis en route', 'Ton colis a été récupéré et part vers ' || new.dest_ville || '.', 'colis');
  elsif new.statut = 'livree' then
    perform beecook.notifier(new.expediteur_id, 'Colis livré', 'Ton colis a bien été remis à ' || split_part(new.dest_nom, ' ', 1) || '.', 'colis');
    begin
      perform net.http_post(url := beecook._reglage('paiement_function_url', ''),
        body := jsonb_build_object('action', 'verser_colis', 'colis_id', new.id), headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when others then null;
    end;
  elsif new.statut = 'annulee' and new.paye_at is not null then
    begin
      perform net.http_post(url := beecook._reglage('paiement_function_url', ''),
        body := jsonb_build_object('action', 'rembourser_colis', 'colis_id', new.id), headers := '{"Content-Type": "application/json"}'::jsonb);
    exception when others then null;
    end;
    if new.livreur_id is not null and old.statut in ('acceptee', 'recuperee') then
      perform beecook.notifier(new.livreur_id, 'Colis annulé', 'La course ' || new.dep_ville || ' → ' || new.dest_ville || ' est annulée.', 'livrer');
    end if;
  end if;
  return new;
end $$;
create trigger colis_apres_maj after update of statut on beecook.colis
  for each row execute function beecook._colis_apres_maj();

-- Espace livreur : colis proposés (véhicule adapté), colis en cours, colis livrés.
create function beecook.livreur_colis() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
begin
  select * into v from beecook.livreurs where user_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object(
    'proposes', case when v.statut = 'valide' then coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select c.id, c.taille, c.distance_km, c.retrait_at, c.prix_cents, c.dep_code_postal, c.dep_ville, c.dest_code_postal, c.dest_ville
        from beecook.colis c
        where c.statut = 'proposee' and c.expediteur_id <> auth.uid() and c.retrait_at > now() - interval '1 hour'
          and beecook._colis_vehicule_ok(c.taille, v.vehicule, c.distance_km)
        limit 50) x), '[]'::jsonb) else '[]'::jsonb end,
    'miens', coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select c.id, c.statut, c.taille, c.contenu, c.distance_km, c.retrait_at, c.remuneration_cents,
               c.dep_nom, c.dep_telephone, c.dep_adresse, c.dep_code_postal, c.dep_ville, c.dep_complement,
               c.dest_nom, c.dest_telephone, c.dest_adresse, c.dest_code_postal, c.dest_ville, c.dest_complement
        from beecook.colis c where c.livreur_id = auth.uid() and c.statut in ('acceptee', 'recuperee')) x), '[]'::jsonb),
    'faits', coalesce((select jsonb_agg(x order by x.livree_at desc) from (
        select c.id, c.taille, c.livree_at, c.remuneration_cents, c.dest_ville, c.livreur_paye_at is not null as paye
        from beecook.colis c where c.livreur_id = auth.uid() and c.statut = 'livree' order by c.livree_at desc limit 30) x), '[]'::jsonb),
    'gains_cents', (select coalesce(sum(remuneration_cents), 0) from beecook.colis where livreur_id = auth.uid() and statut = 'livree')
  );
end $$;

create function beecook.livreur_colis_accepter(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
begin
  select * into v from beecook.livreurs where user_id = auth.uid() and statut = 'valide';
  if not found then raise exception 'Ton profil de livreur doit d''abord être validé'; end if;
  update beecook.colis set statut = 'acceptee', livreur_id = auth.uid(), remuneration_cents = prix_cents, acceptee_at = now(), updated_at = now()
   where id = p_id and statut = 'proposee' and expediteur_id <> auth.uid()
     and beecook._colis_vehicule_ok(taille, v.vehicule, distance_km);
  if not found then raise exception 'Colis déjà pris ou pas adapté à ton véhicule'; end if;
end $$;

create function beecook.livreur_colis_desister(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.colis%rowtype;
begin
  update beecook.colis set statut = 'proposee', livreur_id = null, remuneration_cents = null, acceptee_at = null, updated_at = now()
   where id = p_id and livreur_id = auth.uid() and statut = 'acceptee'
   returning * into c;
  if not found then raise exception 'Impossible de te désister de ce colis'; end if;
  perform beecook.notifier(c.expediteur_id, 'Changement de livreur', 'On cherche un autre livreur pour ton colis vers ' || c.dest_ville || '.', 'colis');
  perform beecook._proposer_colis(p_id);
end $$;

-- Étapes du livreur : récupéré, puis livré avec le code du destinataire (5 essais).
create function beecook.livreur_colis_etape(p_id uuid, p_etape text, p_code text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.colis%rowtype;
begin
  select * into c from beecook.colis where id = p_id and livreur_id = auth.uid() for update;
  if not found then raise exception 'Colis introuvable'; end if;
  if p_etape = 'recuperee' then
    if c.statut <> 'acceptee' then raise exception 'Étape impossible'; end if;
    update beecook.colis set statut = 'recuperee', recuperee_at = now(), updated_at = now() where id = p_id;
  elsif p_etape = 'livree' then
    if c.statut <> 'recuperee' then raise exception 'Marque d''abord le colis comme récupéré'; end if;
    if c.essais_code >= 5 then raise exception 'Trop d''essais : appelle l''équipe BeeCook (contact@beecook.fr)'; end if;
    if coalesce(trim(p_code), '') <> c.code_remise then
      update beecook.colis set essais_code = essais_code + 1 where id = p_id;
      raise exception 'Code incorrect : demande au destinataire le code reçu par e-mail';
    end if;
    update beecook.colis set statut = 'livree', livree_at = now(), updated_at = now() where id = p_id;
  else
    raise exception 'Étape inconnue';
  end if;
end $$;

create function beecook.livreur_colis_probleme(p_id uuid, p_texte text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.colis%rowtype;
begin
  select * into c from beecook.colis where id = p_id and livreur_id = auth.uid();
  if not found then raise exception 'Colis introuvable'; end if;
  perform beecook._notifier_admins('Problème sur un colis',
    c.dep_ville || ' → ' || c.dest_ville || ' : ' || left(coalesce(nullif(trim(p_texte), ''), 'sans précision'), 200));
end $$;

-- Admin : suivi des colis et actions.
create function beecook.admin_colis() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'reglages', (select jsonb_object_agg(cle, valeur) from beecook.reglages where cle like 'colis\_%'),
    'en_cours', (select count(*) from beecook.colis where statut in ('proposee', 'acceptee', 'recuperee')),
    'livres', (select count(*) from beecook.colis where statut = 'livree'),
    'ca_cents', (select coalesce(sum(prix_cents), 0) from beecook.colis where paye_at is not null and statut <> 'annulee'),
    'a_regler_cents', (select coalesce(sum(remuneration_cents), 0) from beecook.colis where statut = 'livree' and livreur_paye_at is null),
    'liste', coalesce((select jsonb_agg(x order by x.ordre, x.retrait_at) from (
        select c.id, c.statut, c.taille, c.distance_km, c.prix_cents, c.retrait_at, c.created_at, c.dep_nom, c.dep_ville,
               c.dest_nom, c.dest_ville, c.dest_telephone, c.remboursement_statut, c.livreur_paye_at,
               v.nom as livreur, v.telephone as livreur_telephone,
               case c.statut when 'proposee' then 0 when 'acceptee' then 1 when 'recuperee' then 1 else 2 end as ordre
        from beecook.colis c left join beecook.livreurs v on v.user_id = c.livreur_id
        where c.statut in ('proposee', 'acceptee', 'recuperee') or (c.statut <> 'attente_paiement' and c.updated_at > now() - interval '7 days')
        limit 100) x), '[]'::jsonb)
  );
end $$;

create function beecook.admin_colis_action(p_id uuid, p_action text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  if p_action = 'annuler' then
    update beecook.colis set statut = 'annulee', annulee_at = now(), annulation_motif = 'equipe', updated_at = now()
     where id = p_id and statut in ('attente_paiement', 'proposee', 'acceptee', 'recuperee');
    if found then
      perform beecook.notifier(expediteur_id, 'Envoi annulé', 'L''équipe BeeCook a annulé ton envoi vers ' || dest_ville || '. Tu es remboursé.', 'colis')
      from beecook.colis where id = p_id and paye_at is not null;
    end if;
  elsif p_action = 'livree' then
    update beecook.colis set statut = 'livree', livree_at = now(), updated_at = now() where id = p_id and statut in ('acceptee', 'recuperee');
  elsif p_action = 'liberer' then
    update beecook.colis set statut = 'proposee', livreur_id = null, remuneration_cents = null, acceptee_at = null, updated_at = now()
     where id = p_id and statut = 'acceptee';
    perform beecook._proposer_colis(p_id);
  elsif p_action = 'relancer' then
    perform beecook._proposer_colis(p_id);
  else
    raise exception 'Action inconnue';
  end if;
end $$;

create or replace function beecook.admin_reglage(p_cle text, p_valeur text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  if p_cle in ('livraison_actif', 'colis_actif') and p_valeur in ('oui', 'non') then null;
  elsif p_cle = 'stuart_env' and p_valeur in ('sandbox', 'production') then null;
  elsif p_cle in ('livraison_forfait_cents', 'boutique_port_cents', 'colis_prix_petit', 'colis_prix_moyen', 'colis_prix_grand', 'colis_prix_km')
        and p_valeur ~ '^[0-9]{1,5}$' and p_valeur::int <= 5000 then null;
  elsif p_cle in ('livraison_bascule_minutes', 'livraison_trajet_minutes') and p_valeur ~ '^[0-9]{1,4}$' and p_valeur::int between 5 and 1440 then null;
  elsif p_cle in ('colis_km_inclus', 'colis_distance_max') and p_valeur ~ '^[0-9]{1,3}$' and p_valeur::int between 0 and 200 then null;
  else raise exception 'Valeur refusée pour %', p_cle;
  end if;
  update beecook.reglages set valeur = p_valeur where cle = p_cle;
end $$;

-- Suivi des repas livrés : heures des étapes, véhicule du livreur et ville de la cuisinière (pour le suivi animé).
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
    'adresse', case when l.client_id = auth.uid() then l.adresse || ', ' || l.code_postal || ' ' || l.ville end
  )), '[]'::jsonb)
  from beecook.livraisons l
  left join beecook.livreurs v on v.user_id = l.livreur_id
  left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
  where (l.client_id = auth.uid() or l.cuisiniere_id = auth.uid()) and l.created_at > now() - interval '60 days'
$$;

-- Tâches de chaque minute : alerte si personne n'a pris un colis, annulation remboursée si l'heure est largement passée.
create or replace function beecook._colis_taches() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  for r in select id, expediteur_id, dep_ville, dest_ville, retrait_at from beecook.colis
           where statut = 'proposee' and alerte_at is null and retrait_at < now() + interval '15 minutes' limit 20 loop
    update beecook.colis set alerte_at = now() where id = r.id;
    perform beecook._notifier_admins('Colis sans livreur', r.dep_ville || ' → ' || r.dest_ville || ' · retrait ' || to_char(r.retrait_at at time zone 'Europe/Paris', 'DD/MM HH24"h"MI'));
    perform beecook.notifier(r.expediteur_id, 'On cherche encore un livreur', 'Pas encore de livreur pour ton colis : l''équipe BeeCook s''en occupe.', 'colis');
  end loop;
  for r in select id, expediteur_id from beecook.colis where statut = 'proposee' and retrait_at < now() - interval '90 minutes' limit 20 loop
    update beecook.colis set statut = 'annulee', annulee_at = now(), annulation_motif = 'sans_livreur', updated_at = now() where id = r.id and statut = 'proposee';
    perform beecook.notifier(r.expediteur_id, 'Envoi annulé et remboursé', 'Aucun livreur n''a pu prendre ton colis à temps. Tu es remboursé intégralement.', 'colis');
  end loop;
  delete from beecook.colis where statut = 'attente_paiement' and created_at < now() - interval '3 days';
end $$;
select cron.schedule('beecook-colis', '* * * * *', 'select beecook._colis_taches()');

-- Droits
revoke execute on function beecook._colis_vehicule_ok(text, text, numeric), beecook._colis_km(double precision, double precision, double precision, double precision),
  beecook._colis_prix(text, numeric), beecook._colis_texte(jsonb, text, int, int, text), beecook._proposer_colis(uuid),
  beecook._colis_apres_maj(), beecook._colis_taches() from public, anon, authenticated;
revoke execute on function beecook.colis_tarifs(), beecook.colis_creer(jsonb), beecook.mes_colis(), beecook.colis_annuler(uuid),
  beecook.livreur_colis(), beecook.livreur_colis_accepter(uuid), beecook.livreur_colis_desister(uuid),
  beecook.livreur_colis_etape(uuid, text, text), beecook.livreur_colis_probleme(uuid, text),
  beecook.admin_colis(), beecook.admin_colis_action(uuid, text), beecook.colis_suivi(text) from public;
grant execute on function beecook.colis_tarifs(), beecook.colis_creer(jsonb), beecook.mes_colis(), beecook.colis_annuler(uuid),
  beecook.livreur_colis(), beecook.livreur_colis_accepter(uuid), beecook.livreur_colis_desister(uuid),
  beecook.livreur_colis_etape(uuid, text, text), beecook.livreur_colis_probleme(uuid, text),
  beecook.admin_colis(), beecook.admin_colis_action(uuid, text) to authenticated;
grant execute on function beecook.colis_suivi(text) to anon, authenticated;
