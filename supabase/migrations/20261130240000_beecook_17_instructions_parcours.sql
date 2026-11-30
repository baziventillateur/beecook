-- BeeCook 17 : instructions pour arriver, et parcours complet d'une commande (voir la seconde partie).
-- Instructions pour arriver (interphone, portail rouge, 2e étage à gauche…).
-- Écrites par la cuisinière (une fois, avec son adresse), le client (pour sa livraison) et l'expéditeur d'un colis.
-- Montrées seulement une fois la course payée : au livreur qui l'a acceptée, et au client qui vient chercher son plat.

alter table beecook.adresses_cuisinieres add column instructions text;
alter table beecook.livraisons add column instructions text;
alter table beecook.colis add column dep_instructions text, add column dest_instructions text;

create function beecook._instructions(p text) returns text
language sql immutable set search_path = ''
as $$ select nullif(left(trim(regexp_replace(coalesce(p, ''), '\n{3,}', E'\n\n', 'g')), 300), '') $$;

-- Adresse de la cuisinière : un paramètre de plus (facultatif, les anciens appels restent valables).
drop function beecook.enregistrer_adresse_cuisine(text, text, text, text, text, boolean, double precision, double precision);
create function beecook.enregistrer_adresse_cuisine(p_adresse text, p_code_postal text, p_ville text, p_complement text, p_telephone text,
  p_livraison boolean, p_lat double precision default null, p_lng double precision default null, p_instructions text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from beecook.cuisinieres where user_id = auth.uid()) then raise exception 'Réservé aux cuisinières'; end if;
  if length(trim(coalesce(p_adresse, ''))) not between 3 and 200 then raise exception 'Adresse incomplète'; end if;
  if trim(coalesce(p_code_postal, '')) !~ '^[0-9]{5}$' then raise exception 'Code postal à 5 chiffres'; end if;
  if length(trim(coalesce(p_ville, ''))) not between 1 and 80 then raise exception 'Ville manquante'; end if;
  if p_lat is not null and (p_lat not between 41 and 52 or p_lng not between -6 and 10) then
    p_lat := null; p_lng := null;
  end if;
  insert into beecook.adresses_cuisinieres (user_id, adresse, code_postal, ville, complement, telephone, lat, lng, instructions, updated_at)
  values (auth.uid(), trim(p_adresse), trim(p_code_postal), trim(p_ville),
          nullif(left(trim(coalesce(p_complement, '')), 200), ''), beecook._telephone(p_telephone), p_lat, p_lng,
          beecook._instructions(p_instructions), now())
  on conflict (user_id) do update set adresse = excluded.adresse, code_postal = excluded.code_postal, ville = excluded.ville,
    complement = excluded.complement, telephone = excluded.telephone, lat = excluded.lat, lng = excluded.lng,
    instructions = excluded.instructions, updated_at = now();
  update beecook.cuisinieres set livraison_acceptee = coalesce(p_livraison, false) where user_id = auth.uid();
end $$;
revoke execute on function beecook.enregistrer_adresse_cuisine(text, text, text, text, text, boolean, double precision, double precision, text) from public, anon;
grant execute on function beecook.enregistrer_adresse_cuisine(text, text, text, text, text, boolean, double precision, double precision, text) to authenticated;

-- Le client écrit (ou corrige) ses instructions de livraison, jusqu'à la remise.
create function beecook.livraison_instructions(p_commande uuid, p_texte text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update beecook.livraisons set instructions = beecook._instructions(p_texte), updated_at = now()
   where commande_id = p_commande and client_id = auth.uid() and statut not in ('livree', 'annulee', 'echec');
  if not found then raise exception 'Livraison introuvable ou déjà terminée'; end if;
end $$;
revoke execute on function beecook.livraison_instructions(uuid, text) from public, anon;
grant execute on function beecook.livraison_instructions(uuid, text) to authenticated;

-- Retrait chez la cuisinière : le client reçoit les instructions avec l'adresse (après paiement, comme avant).
create or replace function beecook.adresse_retrait(p_commande uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
  a beecook.adresses_cuisinieres%rowtype;
begin
  select * into c from beecook.commandes where id = p_commande and client_id = auth.uid();
  if not found then raise exception 'Commande introuvable'; end if;
  if c.mode <> 'retrait'
     or not (c.statut in ('payee', 'prete') or (c.statut = 'en_attente' and beecook._reglage('paiement_actif', 'non') <> 'oui')) then
    raise exception 'L''adresse est donnée une fois la commande payée';
  end if;
  select * into a from beecook.adresses_cuisinieres where user_id = c.cuisiniere_id;
  if not found then return null; end if;
  return jsonb_build_object('adresse', a.adresse, 'code_postal', a.code_postal, 'ville', a.ville, 'complement', a.complement,
    'instructions', a.instructions);
end $$;

-- Colis : l'expéditeur écrit les instructions des deux adresses à la création.
create or replace function beecook.colis_creer(p jsonb) returns jsonb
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
    dep_nom, dep_telephone, dep_adresse, dep_code_postal, dep_ville, dep_complement, dep_instructions, dep_lat, dep_lng,
    dest_nom, dest_telephone, dest_email, dest_adresse, dest_code_postal, dest_ville, dest_complement, dest_instructions, dest_lat, dest_lng,
    distance_km, prix_cents, retrait_at)
  values (auth.uid(), p->>'taille', beecook._colis_texte(p, 'contenu', 0, 140, 'Contenu trop long'),
    beecook._colis_texte(p, 'dep_nom', 2, 60, 'Indique ton nom'), beecook._telephone(p->>'dep_telephone'),
    beecook._colis_texte(p, 'dep_adresse', 3, 200, 'Adresse de départ manquante'), p->>'dep_code_postal',
    beecook._colis_texte(p, 'dep_ville', 1, 80, 'Ville de départ manquante'), beecook._colis_texte(p, 'dep_complement', 0, 120, 'Complément trop long'),
    beecook._instructions(p->>'dep_instructions'),
    (p->>'dep_lat')::double precision, (p->>'dep_lng')::double precision,
    beecook._colis_texte(p, 'dest_nom', 2, 60, 'Indique le nom du destinataire'), beecook._telephone(p->>'dest_telephone'),
    lower(trim(p->>'dest_email')),
    beecook._colis_texte(p, 'dest_adresse', 3, 200, 'Adresse d''arrivée manquante'), p->>'dest_code_postal',
    beecook._colis_texte(p, 'dest_ville', 1, 80, 'Ville d''arrivée manquante'), beecook._colis_texte(p, 'dest_complement', 0, 120, 'Complément trop long'),
    beecook._instructions(p->>'dest_instructions'),
    (p->>'dest_lat')::double precision, (p->>'dest_lng')::double precision,
    v_km, beecook._colis_prix(p->>'taille', v_km), v_retrait)
  returning * into c;
  return jsonb_build_object('id', c.id, 'prix_cents', c.prix_cents, 'distance_km', c.distance_km);
end $$;

-- Le client retrouve ses instructions dans le suivi (et peut les corriger).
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
    'instructions', case when l.client_id = auth.uid() then l.instructions end,
    'adresse', case when l.client_id = auth.uid() then l.adresse || ', ' || l.code_postal || ' ' || l.ville end
  )), '[]'::jsonb)
  from beecook.livraisons l
  left join beecook.livreurs v on v.user_id = l.livreur_id
  left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
  where (l.client_id = auth.uid() or l.cuisiniere_id = auth.uid()) and l.created_at > now() - interval '60 days'
$$;

-- ============================================================================================
-- Parcours d'une commande, vérifié de bout en bout :
--  · livraison : proposée à plusieurs livreurs à la fois, les plus proches d'abord (vagues de 5, puis 10,
--    puis tous, toutes les 3 minutes) ; un seul peut l'accepter ; la cuisinière confirme la remise au
--    livreur ; le client donne son code au livreur, qui valide la livraison avec ;
--  · à emporter : le client donne son code à la cuisinière, qui valide la remise avec ;
--  · un numéro de commande court (N° 1001…) pour que cuisinière, livreur et client se reconnaissent ;
--  · un livreur ne peut être « actif » que s'il reçoit les notifications.
-- ============================================================================================

-- Numéro de commande.
create sequence beecook.commande_numero_seq start 1001;
alter table beecook.commandes add column numero integer;
update beecook.commandes o set numero = x.n
  from (select id, nextval('beecook.commande_numero_seq') as n from (select id from beecook.commandes order by created_at) s) x
 where x.id = o.id;
create function beecook._commande_numero() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.numero := nextval('beecook.commande_numero_seq');
  return new;
end $$;
create trigger commande_numero before insert on beecook.commandes for each row execute function beecook._commande_numero();

-- Code de remise du client (4 chiffres), secret : ni la cuisinière ni le livreur ne peuvent le lire.
create table beecook.remises (
  commande_id uuid primary key references beecook.commandes(id) on delete cascade,
  code text not null default lpad(floor(random() * 10000)::int::text, 4, '0'),
  essais integer not null default 0,
  valide_at timestamptz
);
alter table beecook.remises enable row level security;
revoke all on beecook.remises from anon, authenticated;
insert into beecook.remises (commande_id) select id from beecook.commandes on conflict do nothing;
create function beecook._remise_creer() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into beecook.remises (commande_id) values (new.id) on conflict do nothing;
  return new;
end $$;
create trigger commande_remise after insert on beecook.commandes for each row execute function beecook._remise_creer();

-- Le client voit ses codes (commandes payées et pas encore remises).
create function beecook.mes_codes() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(o.id, r.code), '{}'::jsonb)
    from beecook.commandes o join beecook.remises r on r.commande_id = o.id
   where o.client_id = auth.uid()
     and (o.statut in ('payee', 'prete') or (o.statut = 'en_attente' and beecook._reglage('paiement_actif', 'non') <> 'oui'))
$$;

-- Vérifie le code donné par le client. Ne lève pas d'erreur : un essai raté doit rester compté.
create function beecook._verifier_code(p_commande uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r beecook.remises%rowtype;
begin
  select * into r from beecook.remises where commande_id = p_commande for update;
  if not found then return jsonb_build_object('ok', false, 'message', 'Code introuvable : contacte BeeCook'); end if;
  if r.essais >= 5 then return jsonb_build_object('ok', false, 'bloque', true); end if;
  if coalesce(trim(p_code), '') <> r.code then
    update beecook.remises set essais = essais + 1 where commande_id = p_commande;
    if r.essais + 1 >= 5 then
      perform beecook._notifier_admins('Code de remise bloqué',
        'Commande N° ' || coalesce((select numero::text from beecook.commandes where id = p_commande), '?') || ' : 5 codes faux.');
      return jsonb_build_object('ok', false, 'bloque', true);
    end if;
    return jsonb_build_object('ok', false, 'essais_restants', 5 - (r.essais + 1));
  end if;
  update beecook.remises set valide_at = now() where commande_id = p_commande;
  return jsonb_build_object('ok', true);
end $$;

-- À emporter : la cuisinière valide la remise avec le code du client.
create function beecook.commande_remettre(p_id uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
  v jsonb;
begin
  select * into c from beecook.commandes where id = p_id for update;
  if not found or c.cuisiniere_id is distinct from auth.uid() then raise exception 'Commande introuvable'; end if;
  if c.mode <> 'retrait' then raise exception 'En livraison, c''est le livreur qui valide avec le code du client'; end if;
  if not (c.statut in ('payee', 'prete') or (c.statut = 'en_attente' and beecook._reglage('paiement_actif', 'non') <> 'oui')) then
    raise exception 'Commande déjà remise ou annulée';
  end if;
  v := beecook._verifier_code(p_id, p_code);
  if (v->>'ok')::boolean then update beecook.commandes set statut = 'livree' where id = p_id; end if;
  return v;
end $$;

-- La cuisinière ne peut plus marquer « remise » sans le code du client.
create or replace function beecook.commande_statut(p_id uuid, p_statut text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
  v_limite time;
  v_paiement boolean := beecook._reglage('paiement_actif', 'non') = 'oui';
begin
  select * into c from beecook.commandes where id = p_id for update;
  if not found then raise exception 'Commande introuvable'; end if;

  if auth.uid() = c.cuisiniere_id then
    if p_statut = 'livree' then
      if c.mode = 'livraison' then raise exception 'Le livreur valide la livraison avec le code du client'; end if;
      raise exception 'Demande son code au client pour valider la remise';
    end if;
    if not (
      (p_statut = 'prete' and (c.statut = 'payee' or (c.statut = 'en_attente' and not v_paiement)))
      or (p_statut = 'annulee' and c.statut in ('en_attente', 'payee', 'prete')
          and not exists (select 1 from beecook.livraisons l where l.commande_id = c.id and l.statut = 'recuperee'))
    ) then
      raise exception 'Changement impossible depuis « % »', c.statut;
    end if;
  elsif auth.uid() = c.client_id then
    select heure_limite into v_limite from beecook.plats where id = c.plat_id;
    if not (p_statut = 'annulee' and (
      c.statut = 'en_attente'
      or (c.statut = 'payee' and (now() at time zone 'Europe/Paris') < (c.date_retrait - 1) + v_limite)
    )) then
      raise exception 'Annulation impossible : la cuisinière prépare déjà ta commande. Écris-lui par message.';
    end if;
  else
    raise exception 'Commande d''un autre compte';
  end if;

  update beecook.commandes set statut = p_statut where id = p_id;
end $$;

-- Livraison : la cuisinière confirme qu'elle a remis la commande au livreur BeeCook.
create function beecook.commande_remise_livreur(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
  v_num integer;
begin
  select numero into v_num from beecook.commandes where id = p_id and cuisiniere_id = auth.uid();
  if not found then raise exception 'Commande introuvable'; end if;
  update beecook.livraisons set statut = 'recuperee', recuperee_at = now(), updated_at = now()
   where commande_id = p_id and statut = 'acceptee' and prestataire = 'interne'
   returning * into l;
  if not found then raise exception 'Pas de livreur BeeCook à qui remettre la commande pour le moment'; end if;
  perform beecook.notifier(l.livreur_id, 'Commande N° ' || v_num || ' remise',
    'La cuisinière a confirmé la remise. Direction le client !', 'livrer');
  perform beecook.notifier(l.client_id, 'Ton plat est en route',
    coalesce(split_part(l.coursier_nom, ' ', 1), 'Ton livreur') || ' arrive vers ' || to_char(l.heure, 'HH24"h"MI') || '.');
end $$;

-- Livreur : récupéré (si la cuisinière ne l'a pas déjà confirmé), puis livré avec le code du client.
drop function beecook.livreur_etape(uuid, text);
create function beecook.livreur_etape(p_commande uuid, p_etape text, p_code text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
  v jsonb;
begin
  if p_etape = 'recuperee' then
    update beecook.livraisons set statut = 'recuperee', recuperee_at = now(), updated_at = now()
     where commande_id = p_commande and livreur_id = auth.uid() and statut = 'acceptee'
     returning * into l;
    if not found then raise exception 'Étape impossible'; end if;
    perform beecook.notifier(l.client_id, 'Ton plat est en route', coalesce(split_part(l.coursier_nom, ' ', 1), 'Ton livreur') || ' arrive vers ' || to_char(l.heure, 'HH24"h"MI') || '.');
    return jsonb_build_object('ok', true);
  elsif p_etape = 'livree' then
    select * into l from beecook.livraisons where commande_id = p_commande and livreur_id = auth.uid() for update;
    if not found or l.statut <> 'recuperee' then raise exception 'Marque d''abord la commande comme récupérée'; end if;
    v := beecook._verifier_code(p_commande, p_code);
    if not (v->>'ok')::boolean then return v; end if;
    update beecook.livraisons set statut = 'livree', livree_at = now(), updated_at = now() where commande_id = p_commande;
    update beecook.commandes set statut = 'livree' where id = p_commande and statut in ('en_attente', 'payee', 'prete');
    return jsonb_build_object('ok', true, 'gain_cents', l.remuneration_cents);
  end if;
  raise exception 'Étape inconnue';
end $$;

-- Coordonnées du client (calculées avec le devis) : distance de la course dès la proposition.
alter table beecook.livraison_devis add column dest_lat double precision, add column dest_lng double precision;
create or replace function beecook._livraison_apres_insert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  d beecook.livraison_devis%rowtype;
  v_retrait timestamptz;
  v_paiement boolean := beecook._reglage('paiement_actif', 'non') = 'oui';
begin
  if new.mode <> 'livraison' then return new; end if;
  select * into d from beecook.livraison_devis where id = new.devis_id;
  v_retrait := ((d.date_livraison + d.heure) - make_interval(mins => beecook._reglage('livraison_trajet_minutes', '30')::int))
               at time zone 'Europe/Paris';
  insert into beecook.livraisons (commande_id, client_id, cuisiniere_id, date_livraison, heure, retrait_at, bascule_at,
    prenom, telephone, adresse, code_postal, ville, complement, dest_lat, dest_lng, prix_cents, statut)
  values (new.id, new.client_id, new.cuisiniere_id, d.date_livraison, d.heure, v_retrait,
    v_retrait - make_interval(mins => beecook._reglage('livraison_bascule_minutes', '120')::int),
    d.prenom, d.telephone, d.adresse, d.code_postal, d.ville, d.complement, d.dest_lat, d.dest_lng, new.livraison_cents,
    case when v_paiement then 'attente_paiement' else 'proposee' end);
  if not v_paiement then perform beecook._proposer_course(new.id); end if;
  return new;
end $$;

-- Position approximative du livreur « actif » (~100 m), pour proposer les courses aux plus proches.
alter table beecook.livreurs add column pos_lat double precision, add column pos_lng double precision, add column pos_at timestamptz;
create function beecook.livreur_ici(p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_lat is null or p_lng is null or p_lat not between 41 and 51.5 or p_lng not between -5.5 and 10 then return; end if;
  update beecook.livreurs set pos_lat = round(p_lat::numeric, 3), pos_lng = round(p_lng::numeric, 3), pos_at = now()
   where user_id = auth.uid() and statut = 'valide' and disponible;
end $$;

-- Actif ou en pause. Pour être actif, il faut recevoir les notifications.
create or replace function beecook.livreur_disponible(p_disponible boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_disponible, false) and not exists (select 1 from beecook.push_abonnements where user_id = auth.uid()) then
    raise exception 'Active d''abord les notifications : sans elles, tu ne recevrais pas les courses';
  end if;
  update beecook.livreurs
     set disponible = coalesce(p_disponible, false),
         pos_lat = case when coalesce(p_disponible, false) then pos_lat end,
         pos_lng = case when coalesce(p_disponible, false) then pos_lng end,
         pos_at = case when coalesce(p_disponible, false) then pos_at end
   where user_id = auth.uid() and statut = 'valide';
  if not found then raise exception 'Ton profil de livreur doit d''abord être validé'; end if;
end $$;

-- Propositions envoyées : à qui, dans quelle vague, à quelle distance.
create table beecook.propositions (
  type text not null check (type in ('repas', 'colis')),
  objet_id uuid not null,
  livreur_id uuid not null references auth.users(id) on delete cascade,
  vague integer not null,
  km_retrait numeric(6, 1),
  envoyee_at timestamptz not null default now(),
  primary key (type, objet_id, livreur_id)
);
create index propositions_livreur_idx on beecook.propositions (livreur_id, type);
alter table beecook.propositions enable row level security;
revoke all on beecook.propositions from anon, authenticated;

create function beecook._fmt_km(x numeric) returns text
language sql immutable set search_path = ''
as $$ select replace(trim(to_char(x, 'FM999990.0')), '.', ',') $$;

-- Repas : une vague de propositions (5 livreurs, puis 10, puis tous), les plus proches de la cuisinière d'abord.
create or replace function beecook._proposer_course(p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
  a beecook.adresses_cuisinieres%rowtype;
  v_vague integer;
  v_km numeric;
  r record;
begin
  select * into l from beecook.livraisons where commande_id = p_commande;
  if not found or l.statut <> 'proposee' then return; end if;
  if l.bascule_at <= now() then
    update beecook.livraisons set statut = 'externe_demandee', updated_at = now() where commande_id = p_commande;
    perform beecook._livraison_appel('creer', p_commande);
    return;
  end if;
  select * into a from beecook.adresses_cuisinieres where user_id = l.cuisiniere_id;
  select coalesce(max(vague), 0) + 1 into v_vague from beecook.propositions where type = 'repas' and objet_id = p_commande;
  if a.lat is not null and l.dest_lat is not null then
    v_km := round((beecook._distance_km(a.lat, a.lng, l.dest_lat, l.dest_lng) * 1.3)::numeric, 1);
  end if;
  for r in
    select v.user_id,
           case when v.pos_at > now() - interval '30 minutes' and a.lat is not null
                then round((beecook._distance_km(v.pos_lat, v.pos_lng, a.lat, a.lng) * 1.3)::numeric, 1) end as km
      from beecook.livreurs v
     where v.statut = 'valide' and v.disponible and v.user_id <> l.cuisiniere_id and v.user_id <> l.client_id
       and not exists (select 1 from beecook.propositions p where p.type = 'repas' and p.objet_id = p_commande and p.livreur_id = v.user_id)
       and ((v.pos_at > now() - interval '30 minutes' and a.lat is not null and beecook._distance_km(v.pos_lat, v.pos_lng, a.lat, a.lng) <= 15)
            or jsonb_array_length(coalesce(v.villes, '[]'::jsonb)) = 0
            or exists (select 1 from jsonb_array_elements(v.villes) z where lower(z->>'nom') in (lower(l.ville), lower(coalesce(a.ville, '')))))
     order by 2 nulls last, v.pos_at desc nulls last
     limit case v_vague when 1 then 5 when 2 then 10 else 1000 end
  loop
    insert into beecook.propositions (type, objet_id, livreur_id, vague, km_retrait) values ('repas', p_commande, r.user_id, v_vague, r.km);
    perform beecook.notifier(r.user_id, 'Nouvelle course · ' || beecook._euros(l.prix_cents),
      coalesce(a.ville, 'Cuisinière') || ' → ' || l.ville
        || coalesce(' · ' || beecook._fmt_km(v_km) || ' km', '')
        || coalesce(' · à ' || beecook._fmt_km(r.km) || ' km de toi', '')
        || ' · retrait ' || to_char(l.retrait_at at time zone 'Europe/Paris', 'HH24"h"MI'),
      'livrer');
  end loop;
end $$;

-- Colis : même principe, avec le véhicule adapté à la taille.
create or replace function beecook._proposer_colis(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.colis%rowtype;
  v_vague integer;
  r record;
begin
  select * into c from beecook.colis where id = p_id;
  if not found or c.statut <> 'proposee' then return; end if;
  select coalesce(max(vague), 0) + 1 into v_vague from beecook.propositions where type = 'colis' and objet_id = p_id;
  for r in
    select v.user_id,
           case when v.pos_at > now() - interval '30 minutes'
                then round((beecook._distance_km(v.pos_lat, v.pos_lng, c.dep_lat, c.dep_lng) * 1.3)::numeric, 1) end as km
      from beecook.livreurs v
     where v.statut = 'valide' and v.disponible and v.user_id <> c.expediteur_id
       and beecook._colis_vehicule_ok(c.taille, v.vehicule, c.distance_km)
       and not exists (select 1 from beecook.propositions p where p.type = 'colis' and p.objet_id = p_id and p.livreur_id = v.user_id)
       and ((v.pos_at > now() - interval '30 minutes' and beecook._distance_km(v.pos_lat, v.pos_lng, c.dep_lat, c.dep_lng) <= 15)
            or jsonb_array_length(coalesce(v.villes, '[]'::jsonb)) = 0
            or exists (select 1 from jsonb_array_elements(v.villes) z where lower(z->>'nom') in (lower(c.dep_ville), lower(c.dest_ville))))
     order by 2 nulls last, v.pos_at desc nulls last
     limit case v_vague when 1 then 5 when 2 then 10 else 1000 end
  loop
    insert into beecook.propositions (type, objet_id, livreur_id, vague, km_retrait) values ('colis', p_id, r.user_id, v_vague, r.km);
    perform beecook.notifier(r.user_id, 'Nouveau colis · ' || beecook._euros(c.prix_cents),
      initcap(c.taille) || ' colis · ' || c.dep_ville || ' → ' || c.dest_ville || ' · ' || beecook._fmt_km(c.distance_km) || ' km'
        || coalesce(' · à ' || beecook._fmt_km(r.km) || ' km de toi', '')
        || ' · ' || to_char(c.retrait_at at time zone 'Europe/Paris', 'DD/MM HH24"h"MI'),
      'livrer');
  end loop;
end $$;

-- Toutes les minutes : nouvelle vague 3 minutes après la précédente, tant que personne n'a accepté.
create function beecook._vagues() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  for r in select l.commande_id from beecook.livraisons l
            where l.statut = 'proposee' and l.bascule_at > now()
              and coalesce((select max(p.envoyee_at) from beecook.propositions p where p.type = 'repas' and p.objet_id = l.commande_id),
                           '-infinity'::timestamptz) < now() - interval '3 minutes'
            limit 30 loop
    perform beecook._proposer_course(r.commande_id);
  end loop;
  for r in select c.id from beecook.colis c
            where c.statut = 'proposee'
              and coalesce((select max(p.envoyee_at) from beecook.propositions p where p.type = 'colis' and p.objet_id = c.id),
                           '-infinity'::timestamptz) < now() - interval '3 minutes'
            limit 30 loop
    perform beecook._proposer_colis(r.id);
  end loop;
  delete from beecook.propositions where envoyee_at < now() - interval '7 days';
end $$;
select cron.schedule('beecook-vagues', '* * * * *', 'select beecook._vagues()');

-- Accepter : un seul livreur gagne (mise à jour atomique), et seulement s'il a reçu la proposition.
create or replace function beecook.livreur_accepter(p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
  l beecook.livraisons%rowtype;
  v_num integer;
begin
  select * into v from beecook.livreurs where user_id = auth.uid() and statut = 'valide';
  if not found then raise exception 'Ton profil de livreur doit d''abord être validé'; end if;
  update beecook.livraisons
     set statut = 'acceptee', prestataire = 'interne', livreur_id = auth.uid(), remuneration_cents = prix_cents,
         coursier_nom = v.nom, coursier_tel = v.telephone, updated_at = now()
   where commande_id = p_commande and statut = 'proposee' and bascule_at > now()
     and cuisiniere_id <> auth.uid() and client_id <> auth.uid()
     and exists (select 1 from beecook.propositions p where p.type = 'repas' and p.objet_id = p_commande and p.livreur_id = auth.uid())
   returning * into l;
  if not found then raise exception 'Course déjà prise ou plus disponible'; end if;
  select numero into v_num from beecook.commandes where id = p_commande;
  perform beecook.notifier(l.cuisiniere_id, 'Livreur trouvé · N° ' || v_num,
    split_part(v.nom, ' ', 1) || ' (livreur BeeCook) passera vers ' || to_char(l.retrait_at at time zone 'Europe/Paris', 'HH24"h"MI')
      || ' le ' || to_char(l.date_livraison, 'DD/MM') || '. Il te donnera le numéro ' || v_num || '.');
  perform beecook.notifier(l.client_id, 'Livreur trouvé',
    split_part(v.nom, ' ', 1) || ' (livreur BeeCook) te livrera vers ' || to_char(l.heure, 'HH24"h"MI') || ' le ' || to_char(l.date_livraison, 'DD/MM')
      || '. Garde ton code de remise : tu le donneras au livreur.');
end $$;

create or replace function beecook.livreur_desister(p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
begin
  update beecook.livraisons
     set statut = 'proposee', livreur_id = null, prestataire = null, remuneration_cents = null,
         coursier_nom = null, coursier_tel = null, updated_at = now()
   where commande_id = p_commande and livreur_id = auth.uid() and statut = 'acceptee'
   returning * into l;
  if not found then raise exception 'Impossible de te désister de cette course'; end if;
  perform beecook.notifier(l.cuisiniere_id, 'Changement de livreur',
    'On cherche un autre livreur pour la commande du ' || to_char(l.date_livraison, 'DD/MM') || '.');
  -- On repart d'une première vague (sans reproposer à celui qui s'est désisté).
  delete from beecook.propositions where type = 'repas' and objet_id = p_commande and livreur_id <> auth.uid();
  perform beecook._proposer_course(p_commande);
end $$;

create or replace function beecook.livreur_colis_accepter(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
begin
  select * into v from beecook.livreurs where user_id = auth.uid() and statut = 'valide';
  if not found then raise exception 'Ton profil de livreur doit d''abord être validé'; end if;
  update beecook.colis set statut = 'acceptee', livreur_id = auth.uid(), remuneration_cents = prix_cents, acceptee_at = now(), updated_at = now()
   where id = p_id and statut = 'proposee' and expediteur_id <> auth.uid()
     and beecook._colis_vehicule_ok(taille, v.vehicule, distance_km)
     and exists (select 1 from beecook.propositions p where p.type = 'colis' and p.objet_id = p_id and p.livreur_id = auth.uid());
  if not found then raise exception 'Colis déjà pris ou plus disponible'; end if;
end $$;

-- Ce que voit le livreur : seulement les courses qu'on lui a proposées, avec gain, distances et numéro.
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
    'push', exists (select 1 from beecook.push_abonnements where user_id = auth.uid()),
    'proposees', case when v.statut = 'valide' then coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select l.commande_id, l.date_livraison, l.heure, l.retrait_at, l.prix_cents, l.code_postal, l.ville,
               a.code_postal as cp_retrait, a.ville as ville_retrait, o.quantite, p.nom as plat, o.numero,
               case when a.lat is not null and l.dest_lat is not null
                    then round((beecook._distance_km(a.lat, a.lng, l.dest_lat, l.dest_lng) * 1.3)::numeric, 1) end as km_course,
               case when v.pos_at > now() - interval '30 minutes' and a.lat is not null
                    then round((beecook._distance_km(v.pos_lat, v.pos_lng, a.lat, a.lng) * 1.3)::numeric, 1) else pr.km_retrait end as km_retrait
        from beecook.livraisons l
        join beecook.propositions pr on pr.type = 'repas' and pr.objet_id = l.commande_id and pr.livreur_id = auth.uid()
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
        where l.statut = 'proposee' and l.bascule_at > now() and l.cuisiniere_id <> auth.uid() and l.client_id <> auth.uid()
        limit 50) x), '[]'::jsonb) else '[]'::jsonb end,
    'miennes', coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select l.commande_id, l.statut, l.date_livraison, l.heure, l.retrait_at, l.remuneration_cents, l.recuperee_at,
               l.prenom, l.telephone, l.adresse, l.code_postal, l.ville, l.complement, l.instructions,
               c.nom as cuisiniere, a.adresse as adresse_retrait, a.code_postal as cp_retrait, a.ville as ville_retrait,
               a.complement as complement_retrait, a.instructions as instructions_retrait, a.telephone as tel_cuisiniere,
               o.statut as commande_statut, o.quantite, p.nom as plat, o.numero,
               case when a.lat is not null and l.dest_lat is not null
                    then round((beecook._distance_km(a.lat, a.lng, l.dest_lat, l.dest_lng) * 1.3)::numeric, 1) end as km_course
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

create or replace function beecook.livreur_colis() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
begin
  select * into v from beecook.livreurs where user_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object(
    'proposes', case when v.statut = 'valide' then coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select c.id, c.taille, c.distance_km, c.retrait_at, c.prix_cents, c.dep_code_postal, c.dep_ville, c.dest_code_postal, c.dest_ville,
               case when v.pos_at > now() - interval '30 minutes'
                    then round((beecook._distance_km(v.pos_lat, v.pos_lng, c.dep_lat, c.dep_lng) * 1.3)::numeric, 1) else pr.km_retrait end as km_retrait
        from beecook.colis c
        join beecook.propositions pr on pr.type = 'colis' and pr.objet_id = c.id and pr.livreur_id = auth.uid()
        where c.statut = 'proposee' and c.expediteur_id <> auth.uid() and c.retrait_at > now() - interval '1 hour'
          and beecook._colis_vehicule_ok(c.taille, v.vehicule, c.distance_km)
        limit 50) x), '[]'::jsonb) else '[]'::jsonb end,
    'miens', coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select c.id, c.statut, c.taille, c.contenu, c.distance_km, c.retrait_at, c.remuneration_cents,
               c.dep_nom, c.dep_telephone, c.dep_adresse, c.dep_code_postal, c.dep_ville, c.dep_complement, c.dep_instructions,
               c.dest_nom, c.dest_telephone, c.dest_adresse, c.dest_code_postal, c.dest_ville, c.dest_complement, c.dest_instructions
        from beecook.colis c where c.livreur_id = auth.uid() and c.statut in ('acceptee', 'recuperee')) x), '[]'::jsonb),
    'faits', coalesce((select jsonb_agg(x order by x.livree_at desc) from (
        select c.id, c.taille, c.livree_at, c.remuneration_cents, c.dest_ville, c.livreur_paye_at is not null as paye
        from beecook.colis c where c.livreur_id = auth.uid() and c.statut = 'livree' order by c.livree_at desc limit 30) x), '[]'::jsonb),
    'gains_cents', (select coalesce(sum(remuneration_cents), 0) from beecook.colis where livreur_id = auth.uid() and statut = 'livree')
  );
end $$;

revoke execute on function beecook._commande_numero(), beecook._remise_creer(), beecook._verifier_code(uuid, text), beecook._vagues(),
  beecook._fmt_km(numeric) from public, anon, authenticated;
revoke execute on function beecook.mes_codes(), beecook.commande_remettre(uuid, text), beecook.commande_remise_livreur(uuid),
  beecook.livreur_etape(uuid, text, text), beecook.livreur_ici(double precision, double precision) from public, anon;
grant execute on function beecook.mes_codes(), beecook.commande_remettre(uuid, text), beecook.commande_remise_livreur(uuid),
  beecook.livreur_etape(uuid, text, text), beecook.livreur_ici(double precision, double precision) to authenticated;

-- ============================================================================================
-- Garde-fous réseau : une action renvoyée deux fois (réponse perdue, appli fermée, réseau revenu)
-- ne fait rien de plus et répond « ok ». L'appli peut donc toujours renvoyer sans risque.
-- ============================================================================================
create or replace function beecook.livreur_accepter(p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
  l beecook.livraisons%rowtype;
  v_num integer;
begin
  select * into v from beecook.livreurs where user_id = auth.uid() and statut = 'valide';
  if not found then raise exception 'Ton profil de livreur doit d''abord être validé'; end if;
  if exists (select 1 from beecook.livraisons where commande_id = p_commande and livreur_id = auth.uid() and statut in ('acceptee', 'recuperee', 'livree')) then
    return; -- déjà à lui : la première réponse s'est perdue
  end if;
  update beecook.livraisons
     set statut = 'acceptee', prestataire = 'interne', livreur_id = auth.uid(), remuneration_cents = prix_cents,
         coursier_nom = v.nom, coursier_tel = v.telephone, updated_at = now()
   where commande_id = p_commande and statut = 'proposee' and bascule_at > now()
     and cuisiniere_id <> auth.uid() and client_id <> auth.uid()
     and exists (select 1 from beecook.propositions p where p.type = 'repas' and p.objet_id = p_commande and p.livreur_id = auth.uid())
   returning * into l;
  if not found then raise exception 'Course déjà prise ou plus disponible'; end if;
  select numero into v_num from beecook.commandes where id = p_commande;
  perform beecook.notifier(l.cuisiniere_id, 'Livreur trouvé · N° ' || v_num,
    split_part(v.nom, ' ', 1) || ' (livreur BeeCook) passera vers ' || to_char(l.retrait_at at time zone 'Europe/Paris', 'HH24"h"MI')
      || ' le ' || to_char(l.date_livraison, 'DD/MM') || '. Il te donnera le numéro ' || v_num || '.');
  perform beecook.notifier(l.client_id, 'Livreur trouvé',
    split_part(v.nom, ' ', 1) || ' (livreur BeeCook) te livrera vers ' || to_char(l.heure, 'HH24"h"MI') || ' le ' || to_char(l.date_livraison, 'DD/MM')
      || '. Garde ton code de remise : tu le donneras au livreur.');
end $$;

create or replace function beecook.livreur_colis_accepter(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
begin
  select * into v from beecook.livreurs where user_id = auth.uid() and statut = 'valide';
  if not found then raise exception 'Ton profil de livreur doit d''abord être validé'; end if;
  if exists (select 1 from beecook.colis where id = p_id and livreur_id = auth.uid() and statut in ('acceptee', 'recuperee', 'livree')) then return; end if;
  update beecook.colis set statut = 'acceptee', livreur_id = auth.uid(), remuneration_cents = prix_cents, acceptee_at = now(), updated_at = now()
   where id = p_id and statut = 'proposee' and expediteur_id <> auth.uid()
     and beecook._colis_vehicule_ok(taille, v.vehicule, distance_km)
     and exists (select 1 from beecook.propositions p where p.type = 'colis' and p.objet_id = p_id and p.livreur_id = auth.uid());
  if not found then raise exception 'Colis déjà pris ou plus disponible'; end if;
end $$;

create or replace function beecook.livreur_etape(p_commande uuid, p_etape text, p_code text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
  v jsonb;
begin
  select * into l from beecook.livraisons where commande_id = p_commande and livreur_id = auth.uid() for update;
  if not found then raise exception 'Course introuvable'; end if;
  if p_etape = 'recuperee' then
    if l.statut in ('recuperee', 'livree') then return jsonb_build_object('ok', true, 'deja', true); end if;
    if l.statut <> 'acceptee' then raise exception 'Étape impossible'; end if;
    update beecook.livraisons set statut = 'recuperee', recuperee_at = now(), updated_at = now() where commande_id = p_commande;
    perform beecook.notifier(l.client_id, 'Ton plat est en route', coalesce(split_part(l.coursier_nom, ' ', 1), 'Ton livreur') || ' arrive vers ' || to_char(l.heure, 'HH24"h"MI') || '.');
    return jsonb_build_object('ok', true);
  elsif p_etape = 'livree' then
    if l.statut = 'livree' then return jsonb_build_object('ok', true, 'deja', true, 'gain_cents', l.remuneration_cents); end if;
    if l.statut <> 'recuperee' then raise exception 'Marque d''abord la commande comme récupérée'; end if;
    v := beecook._verifier_code(p_commande, p_code);
    if not (v->>'ok')::boolean then return v; end if;
    update beecook.livraisons set statut = 'livree', livree_at = now(), updated_at = now() where commande_id = p_commande;
    update beecook.commandes set statut = 'livree' where id = p_commande and statut in ('en_attente', 'payee', 'prete');
    return jsonb_build_object('ok', true, 'gain_cents', l.remuneration_cents);
  end if;
  raise exception 'Étape inconnue';
end $$;

create or replace function beecook.livreur_colis_etape(p_id uuid, p_etape text, p_code text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.colis%rowtype;
begin
  select * into c from beecook.colis where id = p_id and livreur_id = auth.uid() for update;
  if not found then raise exception 'Colis introuvable'; end if;
  if p_etape = 'recuperee' then
    if c.statut in ('recuperee', 'livree') then return jsonb_build_object('ok', true, 'deja', true); end if;
    if c.statut <> 'acceptee' then raise exception 'Étape impossible'; end if;
    update beecook.colis set statut = 'recuperee', recuperee_at = now(), updated_at = now() where id = p_id;
  elsif p_etape = 'livree' then
    if c.statut = 'livree' then return jsonb_build_object('ok', true, 'deja', true); end if;
    if c.statut <> 'recuperee' then raise exception 'Marque d''abord le colis comme récupéré'; end if;
    if c.essais_code >= 5 then
      return jsonb_build_object('ok', false, 'bloque', true, 'message', 'Trop d''essais : appelle l''équipe BeeCook (contact@beecook.fr)');
    end if;
    if coalesce(trim(p_code), '') <> c.code_remise then
      update beecook.colis set essais_code = essais_code + 1 where id = p_id;
      if c.essais_code + 1 >= 5 then
        perform beecook._notifier_admins('Code de remise bloqué', c.dep_ville || ' → ' || c.dest_ville || ' : 5 mauvais codes.');
        return jsonb_build_object('ok', false, 'bloque', true);
      end if;
      return jsonb_build_object('ok', false, 'essais_restants', 4 - c.essais_code, 'message', 'Code incorrect : demande au destinataire le code reçu par e-mail');
    end if;
    update beecook.colis set statut = 'livree', livree_at = now(), updated_at = now() where id = p_id;
  else
    raise exception 'Étape inconnue';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function beecook.commande_remise_livreur(p_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
  v_num integer;
begin
  select numero into v_num from beecook.commandes where id = p_id and cuisiniere_id = auth.uid();
  if not found then raise exception 'Commande introuvable'; end if;
  if exists (select 1 from beecook.livraisons where commande_id = p_id and statut in ('recuperee', 'livree')) then return; end if;
  update beecook.livraisons set statut = 'recuperee', recuperee_at = now(), updated_at = now()
   where commande_id = p_id and statut = 'acceptee' and prestataire = 'interne'
   returning * into l;
  if not found then raise exception 'Pas de livreur BeeCook à qui remettre la commande pour le moment'; end if;
  perform beecook.notifier(l.livreur_id, 'Commande N° ' || v_num || ' remise',
    'La cuisinière a confirmé la remise. Direction le client !', 'livrer');
  perform beecook.notifier(l.client_id, 'Ton plat est en route',
    coalesce(split_part(l.coursier_nom, ' ', 1), 'Ton livreur') || ' arrive vers ' || to_char(l.heure, 'HH24"h"MI') || '.');
end $$;

create or replace function beecook.commande_remettre(p_id uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
  v jsonb;
begin
  select * into c from beecook.commandes where id = p_id for update;
  if not found or c.cuisiniere_id is distinct from auth.uid() then raise exception 'Commande introuvable'; end if;
  if c.mode <> 'retrait' then raise exception 'En livraison, c''est le livreur qui valide avec le code du client'; end if;
  if c.statut = 'livree' then return jsonb_build_object('ok', true, 'deja', true); end if;
  if not (c.statut in ('payee', 'prete') or (c.statut = 'en_attente' and beecook._reglage('paiement_actif', 'non') <> 'oui')) then
    raise exception 'Commande déjà remise ou annulée';
  end if;
  v := beecook._verifier_code(p_id, p_code);
  if (v->>'ok')::boolean then update beecook.commandes set statut = 'livree' where id = p_id; end if;
  return v;
end $$;

-- ============================================================================================
-- Assistance (admin) : voir tous les parcours en cours et agir à la place de chacun.
-- Chaque action est notée dans un journal (qui, quoi, quand).
-- ============================================================================================
create table beecook.admin_journal (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_id uuid,
  type text not null,
  objet_id uuid not null,
  action text not null,
  detail text
);
create index admin_journal_objet_idx on beecook.admin_journal (type, objet_id, at desc);
alter table beecook.admin_journal enable row level security;
revoke all on beecook.admin_journal from anon, authenticated;

create function beecook.admin_suivi() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'repas', coalesce((select jsonb_agg(x) from (
      select o.id, o.numero, o.mode, o.statut, o.date_retrait, o.quantite, o.total_cents, o.paye_at, o.created_at,
             o.remboursement_statut, o.versement_statut, p.nom as plat,
             cu.nom as cuisiniere, ac.telephone as tel_cuisiniere, ac.ville as ville_cuisiniere,
             coalesce(l.prenom, split_part(cl.email::text, '@', 1)) as client, l.telephone as tel_client, cl.email::text as email_client,
             l.statut as livraison, l.prestataire, l.coursier_nom, l.coursier_tel, l.heure, l.retrait_at, l.recuperee_at, l.livree_at,
             l.adresse, l.code_postal, l.ville, l.erreur, l.suivi_url, l.instructions,
             r.code, r.essais, r.valide_at,
             (select count(*) from beecook.propositions pr where pr.type = 'repas' and pr.objet_id = o.id) as proposes,
             case
               when l.statut = 'echec' then 'Livraison en échec'
               when r.essais >= 5 and r.valide_at is null then 'Code bloqué (5 essais)'
               when l.statut = 'proposee' and l.retrait_at < now() + interval '30 minutes' then 'Pas encore de livreur'
               when o.statut in ('payee', 'prete') and o.date_retrait < (now() at time zone 'Europe/Paris')::date then 'En retard'
               when o.statut = 'annulee' and o.paye_at is not null and coalesce(o.remboursement_statut, '') = 'echec' then 'Remboursement à relancer'
             end as alerte,
             (select jsonb_agg(jsonb_build_object('at', j.at, 'action', j.action, 'detail', j.detail) order by j.at desc)
                from beecook.admin_journal j where j.type = 'repas' and j.objet_id = o.id) as journal
        from beecook.commandes o
        join beecook.plats p on p.id = o.plat_id
        join beecook.cuisinieres cu on cu.user_id = o.cuisiniere_id
        left join beecook.adresses_cuisinieres ac on ac.user_id = o.cuisiniere_id
        left join beecook.livraisons l on l.commande_id = o.id
        left join beecook.remises r on r.commande_id = o.id
        left join auth.users cl on cl.id = o.client_id
       where o.statut in ('en_attente', 'payee', 'prete') or o.created_at > now() - interval '3 days'
       order by o.created_at desc
       limit 300) x), '[]'::jsonb),
    'colis', coalesce((select jsonb_agg(x) from (
      select c.id, c.statut, c.taille, c.contenu, c.prix_cents, c.distance_km, c.retrait_at, c.created_at, c.paye_at, c.acceptee_at,
             c.recuperee_at, c.livree_at, c.annulee_at, c.annulation_motif, c.remboursement_statut,
             c.dep_nom, c.dep_telephone, c.dep_adresse, c.dep_code_postal, c.dep_ville, c.dep_instructions,
             c.dest_nom, c.dest_telephone, c.dest_email, c.dest_adresse, c.dest_code_postal, c.dest_ville, c.dest_instructions,
             c.code_remise as code, c.essais_code as essais, c.email_dest_at, c.suivi_jeton,
             v.nom as livreur, v.telephone as tel_livreur,
             (select count(*) from beecook.propositions pr where pr.type = 'colis' and pr.objet_id = c.id) as proposes,
             case
               when c.essais_code >= 5 and c.statut = 'recuperee' then 'Code bloqué (5 essais)'
               when c.statut = 'proposee' and c.retrait_at < now() + interval '30 minutes' then 'Pas encore de livreur'
               when c.statut in ('acceptee', 'recuperee') and c.retrait_at < now() - interval '3 hours' then 'En retard'
               when c.statut = 'annulee' and c.paye_at is not null and coalesce(c.remboursement_statut, '') = 'echec' then 'Remboursement à relancer'
             end as alerte,
             (select jsonb_agg(jsonb_build_object('at', j.at, 'action', j.action, 'detail', j.detail) order by j.at desc)
                from beecook.admin_journal j where j.type = 'colis' and j.objet_id = c.id) as journal
        from beecook.colis c left join beecook.livreurs v on v.user_id = c.livreur_id
       where c.statut in ('attente_paiement', 'proposee', 'acceptee', 'recuperee') or c.created_at > now() - interval '3 days'
       order by c.created_at desc
       limit 300) x), '[]'::jsonb)
  );
end $$;

-- Une action de l'admin à la place de quelqu'un. Renvoie { ok, message }.
create function beecook.admin_agir(p_type text, p_id uuid, p_action text, p_valeur text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  o beecook.commandes%rowtype;
  l beecook.livraisons%rowtype;
  c beecook.colis%rowtype;
  r beecook.remises%rowtype;
  v jsonb;
  v_detail text;
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;

  if p_type = 'repas' then
    select * into o from beecook.commandes where id = p_id for update;
    if not found then raise exception 'Commande introuvable'; end if;
    select * into l from beecook.livraisons where commande_id = p_id for update;
    select * into r from beecook.remises where commande_id = p_id;

    if p_action = 'prete' then
      if o.statut not in ('en_attente', 'payee') then raise exception 'La commande n''est plus en préparation'; end if;
      update beecook.commandes set statut = 'prete' where id = p_id;
    elsif p_action = 'remis_livreur' then
      if l.commande_id is null or l.statut <> 'acceptee' then raise exception 'Aucun livreur BeeCook en attente du plat'; end if;
      update beecook.livraisons set statut = 'recuperee', recuperee_at = now(), updated_at = now() where commande_id = p_id;
      perform beecook.notifier(l.livreur_id, 'Commande N° ' || o.numero || ' remise', 'BeeCook a confirmé la remise. Direction le client !', 'livrer');
      perform beecook.notifier(o.client_id, 'Ton plat est en route', coalesce(split_part(l.coursier_nom, ' ', 1), 'Ton livreur') || ' arrive bientôt.');
    elsif p_action in ('livree', 'valider_code') then
      if o.statut in ('livree', 'annulee') then raise exception 'Commande déjà %', case o.statut when 'livree' then 'remise' else 'annulée' end; end if;
      if p_action = 'valider_code' then
        update beecook.remises set essais = 0 where commande_id = p_id and essais >= 5;
        v := beecook._verifier_code(p_id, p_valeur);
        if not (v->>'ok')::boolean then
          insert into beecook.admin_journal (admin_id, type, objet_id, action, detail) values (auth.uid(), 'repas', p_id, p_action, 'code faux : ' || coalesce(p_valeur, ''));
          return jsonb_build_object('ok', false, 'message', 'Code incorrect');
        end if;
      else
        update beecook.remises set valide_at = coalesce(valide_at, now()) where commande_id = p_id;
      end if;
      if l.commande_id is not null and l.statut not in ('livree', 'annulee') then
        update beecook.livraisons set statut = 'livree', livree_at = now(), recuperee_at = coalesce(recuperee_at, now()), updated_at = now() where commande_id = p_id;
      end if;
      update beecook.commandes set statut = 'livree' where id = p_id;
    elsif p_action = 'debloquer_code' then
      update beecook.remises set essais = 0 where commande_id = p_id;
    elsif p_action = 'renvoyer_code' then
      if r.code is null then raise exception 'Pas de code pour cette commande'; end if;
      perform beecook.notifier(o.client_id, 'Ton code de remise : ' || r.code,
        'Commande N° ' || o.numero || ' : donne ce code ' || case when o.mode = 'livraison' then 'au livreur' else 'à la cuisinière' end || ' quand tu reçois ton plat.');
    elsif p_action = 'liberer' then
      if l.commande_id is null or l.statut <> 'acceptee' then raise exception 'Aucun livreur à retirer'; end if;
      update beecook.livraisons set statut = 'proposee', livreur_id = null, prestataire = null, remuneration_cents = null,
        coursier_nom = null, coursier_tel = null, updated_at = now() where commande_id = p_id;
      perform beecook.notifier(l.livreur_id, 'Course retirée', 'BeeCook a confié la commande N° ' || o.numero || ' à un autre livreur.', 'livrer');
      delete from beecook.propositions where type = 'repas' and objet_id = p_id;
      perform beecook._proposer_course(p_id);
    elsif p_action = 'relancer' then
      if l.commande_id is null or l.statut <> 'proposee' then raise exception 'La course n''est pas en recherche de livreur'; end if;
      delete from beecook.propositions where type = 'repas' and objet_id = p_id;
      perform beecook._proposer_course(p_id);
    elsif p_action = 'externe' then
      perform beecook.admin_livraison(p_id, 'externe');
    elsif p_action = 'annuler' then
      if o.statut in ('livree', 'annulee') then raise exception 'Commande déjà terminée'; end if;
      update beecook.commandes set statut = 'annulee' where id = p_id;
    elsif p_action = 'retablir' then
      if o.statut <> 'annulee' then raise exception 'La commande n''est pas annulée'; end if;
      if o.paye_at is not null and coalesce(o.remboursement_statut, '') <> 'echec' then
        raise exception 'Le client est déjà (ou va être) remboursé : il doit repasser commande';
      end if;
      update beecook.commandes set statut = case when o.paye_at is not null then 'payee' else 'en_attente' end, remboursement_statut = null where id = p_id;
      if l.commande_id is not null then
        update beecook.livraisons set statut = 'proposee', livreur_id = null, prestataire = null, remuneration_cents = null,
          coursier_nom = null, coursier_tel = null, externe_id = null, erreur = null, updated_at = now(),
          bascule_at = greatest(bascule_at, now() + interval '15 minutes')
         where commande_id = p_id;
        delete from beecook.propositions where type = 'repas' and objet_id = p_id;
        perform beecook._proposer_course(p_id);
      end if;
      perform beecook.notifier(o.client_id, 'Commande rétablie', 'BeeCook a rétabli ta commande N° ' || o.numero || '.');
      perform beecook.notifier(o.cuisiniere_id, 'Commande rétablie', 'BeeCook a rétabli la commande N° ' || o.numero || '.');
    else
      raise exception 'Action inconnue';
    end if;

  elsif p_type = 'colis' then
    select * into c from beecook.colis where id = p_id for update;
    if not found then raise exception 'Colis introuvable'; end if;
    if p_action = 'recuperee' then
      if c.statut <> 'acceptee' then raise exception 'Le colis n''attend pas son livreur'; end if;
      update beecook.colis set statut = 'recuperee', recuperee_at = now(), updated_at = now() where id = p_id;
    elsif p_action in ('livree', 'valider_code') then
      if c.statut not in ('acceptee', 'recuperee') then raise exception 'Le colis n''est pas en cours de livraison'; end if;
      if p_action = 'valider_code' and coalesce(trim(p_valeur), '') <> c.code_remise then
        insert into beecook.admin_journal (admin_id, type, objet_id, action, detail) values (auth.uid(), 'colis', p_id, p_action, 'code faux : ' || coalesce(p_valeur, ''));
        return jsonb_build_object('ok', false, 'message', 'Code incorrect');
      end if;
      update beecook.colis set statut = 'livree', livree_at = now(), recuperee_at = coalesce(recuperee_at, now()), updated_at = now() where id = p_id;
    elsif p_action = 'debloquer_code' then
      update beecook.colis set essais_code = 0 where id = p_id;
    elsif p_action = 'renvoyer_code' then
      perform beecook.notifier(c.expediteur_id, 'Code de remise : ' || c.code_remise,
        'Colis vers ' || c.dest_ville || ' : ' || split_part(c.dest_nom, ' ', 1) || ' donne ce code au livreur à la remise.', 'colis');
    elsif p_action = 'renvoyer_email' then
      if c.statut not in ('proposee', 'acceptee', 'recuperee') then raise exception 'Le colis n''est plus en cours'; end if;
      update beecook.colis set email_dest_at = null where id = p_id;
      begin
        perform net.http_post(url := beecook._reglage('email_function_url', ''),
          body := jsonb_build_object('type', 'colis', 'colis_id', p_id), headers := '{"Content-Type": "application/json"}'::jsonb);
      exception when others then null;
      end;
    elsif p_action in ('annuler', 'liberer') then
      perform beecook.admin_colis_action(p_id, p_action);
      if p_action = 'liberer' then
        delete from beecook.propositions where type = 'colis' and objet_id = p_id;
        perform beecook._proposer_colis(p_id);
      end if;
    elsif p_action = 'relancer' then
      if c.statut <> 'proposee' then raise exception 'Le colis n''est pas en recherche de livreur'; end if;
      delete from beecook.propositions where type = 'colis' and objet_id = p_id;
      perform beecook._proposer_colis(p_id);
    elsif p_action = 'retablir' then
      if c.statut <> 'annulee' then raise exception 'L''envoi n''est pas annulé'; end if;
      if c.paye_at is not null and coalesce(c.remboursement_statut, '') <> 'echec' then
        raise exception 'L''expéditeur est déjà (ou va être) remboursé : il doit refaire l''envoi';
      end if;
      update beecook.colis set statut = case when c.paye_at is not null then 'proposee' else 'attente_paiement' end,
        annulee_at = null, annulation_motif = null, remboursement_statut = null, livreur_id = null, acceptee_at = null,
        alerte_at = null, retrait_at = greatest(retrait_at, now() + interval '30 minutes'), updated_at = now()
       where id = p_id;
      delete from beecook.propositions where type = 'colis' and objet_id = p_id;
      perform beecook._proposer_colis(p_id);
      perform beecook.notifier(c.expediteur_id, 'Envoi rétabli', 'BeeCook a rétabli ton envoi vers ' || c.dest_ville || '.', 'colis');
    else
      raise exception 'Action inconnue';
    end if;
  else
    raise exception 'Type inconnu';
  end if;

  v_detail := case when p_action = 'valider_code' then 'code saisi par BeeCook' when p_valeur is not null then p_valeur end;
  insert into beecook.admin_journal (admin_id, type, objet_id, action, detail) values (auth.uid(), p_type, p_id, p_action, v_detail);
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function beecook.admin_suivi(), beecook.admin_agir(text, uuid, text, text) from public, anon;
grant execute on function beecook.admin_suivi(), beecook.admin_agir(text, uuid, text, text) to authenticated;
