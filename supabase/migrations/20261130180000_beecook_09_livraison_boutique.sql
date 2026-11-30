-- BeeCook, migration 9 :
--  1. Livraison : les livreurs BeeCook d'abord ; si personne n'a pris la course à temps, Stuart (prestataire externe).
--     Adresses privées (cuisinière et client), prix de livraison calculé côté serveur, suivi, alertes admin.
--  2. La cuisinière note le client ; « plus tard » renvoie un rappel 1 h après (client comme cuisinière).
--  3. Boutique des cuisinières : pack de démarrage et emballages à la carte, gérée depuis l'admin.
--  4. Tâches planifiées chaque minute (pg_cron).

create extension if not exists pg_cron with schema pg_catalog;

-- 0. Protection : à l'inscription, la cuisinière ne renseigne que son profil (pas de champ Stripe ni de statut).
revoke insert on beecook.cuisinieres from authenticated;
grant insert (user_id, nom, ville, charte_signee_at) on beecook.cuisinieres to authenticated;

insert into beecook.reglages (cle, valeur) values
  ('livraison_actif', 'non'),
  ('livraison_forfait_cents', '590'),
  ('livraison_bascule_minutes', '120'),
  ('livraison_trajet_minutes', '30'),
  ('stuart_env', 'sandbox'),
  ('livraison_function_url', 'https://zleuirwirooslgtuefyi.supabase.co/functions/v1/beecook-livraison'),
  ('livraison_webhook_cle', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  ('boutique_port_cents', '0')
on conflict (cle) do nothing;

create or replace function beecook.config_publique() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'paiement_actif', beecook._reglage('paiement_actif', 'non') = 'oui',
    'frais_service_cents', beecook._reglage('frais_service_cents', '0')::int,
    'reduction_pct', beecook._reglage('reduction_pct', '50')::int,
    'livraison_actif', beecook._reglage('livraison_actif', 'non') = 'oui',
    'livraison_forfait_cents', beecook._reglage('livraison_forfait_cents', '590')::int,
    'boutique_port_cents', beecook._reglage('boutique_port_cents', '0')::int
  )
$$;

-- Numéro français ou international → format international (+33…).
create function beecook._telephone(p text) returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v text := regexp_replace(coalesce(p, ''), '[\s.()-]', '', 'g');
begin
  if v ~ '^0[1-9][0-9]{8}$' then v := '+33' || substr(v, 2);
  elsif v ~ '^00[1-9][0-9]{7,14}$' then v := '+' || substr(v, 3);
  end if;
  if v !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Numéro de téléphone invalide'; end if;
  return v;
end $$;

create function beecook._euros(p_cents integer) returns text
language sql immutable set search_path = ''
as $$ select replace(to_char(p_cents / 100.0, 'FM9990.00'), '.', ',') || ' €' $$;

create function beecook._notifier_admins(p_titre text, p_corps text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform beecook.notifier(a.user_id, p_titre, p_corps, 'admin') from beecook.admins a;
end $$;

-- 1. Adresse privée de la cuisinière (retrait et passage du coursier) et option « livraison acceptée »
alter table beecook.cuisinieres add column livraison_acceptee boolean not null default false;

create table beecook.adresses_cuisinieres (
  user_id uuid primary key references beecook.cuisinieres(user_id) on delete cascade,
  adresse text not null,
  code_postal text not null check (code_postal ~ '^[0-9]{5}$'),
  ville text not null,
  complement text,
  telephone text not null,
  updated_at timestamptz not null default now()
);
alter table beecook.adresses_cuisinieres enable row level security;
create policy adresses_cuisinieres_select on beecook.adresses_cuisinieres for select to authenticated
  using (user_id = auth.uid() or beecook.is_admin());
revoke all on beecook.adresses_cuisinieres from authenticated, anon;
grant select on beecook.adresses_cuisinieres to authenticated;

create function beecook.enregistrer_adresse_cuisine(p_adresse text, p_code_postal text, p_ville text,
  p_complement text, p_telephone text, p_livraison boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from beecook.cuisinieres where user_id = auth.uid()) then raise exception 'Réservé aux cuisinières'; end if;
  if length(trim(coalesce(p_adresse, ''))) not between 3 and 200 then raise exception 'Adresse incomplète'; end if;
  if trim(coalesce(p_code_postal, '')) !~ '^[0-9]{5}$' then raise exception 'Code postal à 5 chiffres'; end if;
  if length(trim(coalesce(p_ville, ''))) not between 1 and 80 then raise exception 'Ville manquante'; end if;
  insert into beecook.adresses_cuisinieres (user_id, adresse, code_postal, ville, complement, telephone, updated_at)
  values (auth.uid(), trim(p_adresse), trim(p_code_postal), trim(p_ville),
          nullif(left(trim(coalesce(p_complement, '')), 200), ''), beecook._telephone(p_telephone), now())
  on conflict (user_id) do update set adresse = excluded.adresse, code_postal = excluded.code_postal, ville = excluded.ville,
    complement = excluded.complement, telephone = excluded.telephone, updated_at = now();
  update beecook.cuisinieres set livraison_acceptee = coalesce(p_livraison, false) where user_id = auth.uid();
end $$;

-- Adresse de retrait : donnée au client seulement une fois la commande payée (ou acceptée si le paiement est coupé).
create function beecook.adresse_retrait(p_commande uuid) returns jsonb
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
  return jsonb_build_object('adresse', a.adresse, 'code_postal', a.code_postal, 'ville', a.ville, 'complement', a.complement);
end $$;

-- 2. Prix de livraison (devis) : créé par la fonction de livraison, jamais par le navigateur.
create table beecook.livraison_devis (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references auth.users(id) on delete cascade,
  plat_id uuid not null references beecook.plats(id) on delete cascade,
  date_livraison date not null,
  heure time not null,
  prenom text not null,
  telephone text not null,
  adresse text not null,
  code_postal text not null,
  ville text not null,
  complement text,
  prix_cents integer not null check (prix_cents >= 0),
  source text not null check (source in ('stuart', 'forfait')),
  expire_at timestamptz not null default now() + interval '30 minutes',
  utilise_at timestamptz,
  created_at timestamptz not null default now()
);
alter table beecook.livraison_devis enable row level security;
revoke all on beecook.livraison_devis from authenticated, anon;

alter table beecook.commandes
  add column livraison_cents integer not null default 0,
  add column devis_id uuid references beecook.livraison_devis(id) on delete set null;

-- 3. Les livraisons (privées : lues par des fonctions qui ne montrent à chacun que ce qui le concerne)
create table beecook.livraisons (
  commande_id uuid primary key references beecook.commandes(id) on delete cascade,
  client_id uuid not null references auth.users(id) on delete cascade,
  cuisiniere_id uuid not null references beecook.cuisinieres(user_id) on delete cascade,
  date_livraison date not null,
  heure time not null,
  retrait_at timestamptz not null,
  bascule_at timestamptz not null,
  prenom text not null,
  telephone text not null,
  adresse text not null,
  code_postal text not null,
  ville text not null,
  complement text,
  prix_cents integer not null,
  statut text not null default 'attente_paiement' check (statut in
    ('attente_paiement', 'proposee', 'acceptee', 'externe_demandee', 'externe', 'recuperee', 'livree', 'annulee', 'echec')),
  prestataire text check (prestataire in ('interne', 'stuart')),
  livreur_id uuid references auth.users(id) on delete set null,
  remuneration_cents integer,
  livreur_paye_at timestamptz,
  externe_id text,
  externe_statut text,
  suivi_url text,
  eta_at timestamptz,
  coursier_nom text,
  coursier_tel text,
  cout_externe_cents integer,
  tentatives integer not null default 0,
  erreur text,
  synchro_at timestamptz,
  recuperee_at timestamptz,
  livree_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index livraisons_statut_idx on beecook.livraisons (statut, bascule_at);
create index livraisons_livreur_idx on beecook.livraisons (livreur_id);
alter table beecook.livraisons enable row level security;
revoke all on beecook.livraisons from authenticated, anon;

-- Livreurs BeeCook (prioritaires)
create table beecook.livreurs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nom text not null,
  telephone text not null,
  ville text,
  vehicule text not null default 'velo' check (vehicule in ('pied', 'velo', 'scooter', 'voiture')),
  statut text not null default 'en_verification' check (statut in ('en_verification', 'valide', 'suspendu')),
  disponible boolean not null default false,
  created_at timestamptz not null default now()
);
alter table beecook.livreurs enable row level security;
create policy livreurs_select on beecook.livreurs for select to authenticated using (user_id = auth.uid() or beecook.is_admin());
revoke all on beecook.livreurs from authenticated, anon;
grant select on beecook.livreurs to authenticated;

-- Appel de la fonction de livraison par la base (sans attendre la réponse).
create function beecook._livraison_appel(p_action text, p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_action = 'creer' then
    update beecook.livraisons set tentatives = tentatives + 1 where commande_id = p_commande;
  end if;
  perform net.http_post(
    url := beecook._reglage('livraison_function_url', ''),
    body := jsonb_build_object('action', p_action, 'commande_id', p_commande),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
exception when others then null;
end $$;

-- Aucun coursier : l'admin et la cuisinière sont prévenus.
create function beecook._alerte_livraison(p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
begin
  select * into l from beecook.livraisons where commande_id = p_commande;
  if not found then return; end if;
  perform beecook._notifier_admins('Livraison à traiter',
    to_char(l.date_livraison, 'DD/MM') || ' ' || to_char(l.heure, 'HH24"h"MI') || ' · ' || l.ville || ' : ' || coalesce(l.erreur, 'aucun coursier'));
  perform beecook.notifier(l.cuisiniere_id, 'Livraison en attente',
    'Pas encore de coursier pour la commande du ' || to_char(l.date_livraison, 'DD/MM') || ' : l''équipe BeeCook s''en occupe.');
end $$;

-- La course est proposée aux livreurs BeeCook disponibles ; passé le délai, elle part chez le prestataire externe.
create function beecook._proposer_course(p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
begin
  select * into l from beecook.livraisons where commande_id = p_commande;
  if not found or l.statut <> 'proposee' then return; end if;
  if l.bascule_at <= now() then
    update beecook.livraisons set statut = 'externe_demandee', updated_at = now() where commande_id = p_commande;
    perform beecook._livraison_appel('creer', p_commande);
    return;
  end if;
  perform beecook.notifier(v.user_id, 'Nouvelle course BeeCook',
    to_char(l.date_livraison, 'DD/MM') || ' vers ' || to_char(l.heure, 'HH24"h"MI') || ' · ' || l.ville || ' · ' || beecook._euros(l.prix_cents),
    'livrer')
  from beecook.livreurs v where v.statut = 'valide' and v.disponible and v.user_id <> l.cuisiniere_id and v.user_id <> l.client_id;
end $$;

-- 4. Commande : calcul des montants, livraison comprise (le navigateur ne fixe aucun montant).
create or replace function beecook._commande_avant_insert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plat beecook.plats%rowtype;
  v_devis beecook.livraison_devis%rowtype;
  v_deja integer;
  v_maintenant timestamp := now() at time zone 'Europe/Paris';
  v_paiement boolean := beecook._reglage('paiement_actif', 'non') = 'oui';
  v_commission numeric := beecook._reglage('commission_pct', '0')::numeric;
begin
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
    v_deja := beecook._compte_portions(new.plat_id, new.date_retrait);
    if v_deja + new.quantite > v_plat.portions_max_jour then
      raise exception 'Plus assez de portions ce jour-là (il en reste %)', greatest(0, v_plat.portions_max_jour - v_deja);
    end if;
  end if;

  new.livraison_cents := 0;
  if new.mode = 'livraison' then
    if beecook._reglage('livraison_actif', 'non') <> 'oui' then raise exception 'La livraison n''est pas encore ouverte'; end if;
    if not exists (select 1 from beecook.cuisinieres c join beecook.adresses_cuisinieres a on a.user_id = c.user_id
                   where c.user_id = v_plat.cuisiniere_id and c.livraison_acceptee) then
      raise exception 'Cette cuisinière ne propose pas la livraison';
    end if;
    select * into v_devis from beecook.livraison_devis
      where id = new.devis_id and client_id = auth.uid() and plat_id = new.plat_id and date_livraison = new.date_retrait
        and utilise_at is null and expire_at > now()
      for update;
    if not found then raise exception 'Prix de livraison expiré : recalcule-le'; end if;
    update beecook.livraison_devis set utilise_at = now() where id = v_devis.id;
    new.livraison_cents := v_devis.prix_cents;
  else
    new.devis_id := null;
  end if;

  new.client_id := auth.uid();
  new.cuisiniere_id := v_plat.cuisiniere_id;
  new.statut := 'en_attente';
  new.sous_total_cents := v_plat.prix_cents * new.quantite;
  new.frais_cents := case when v_paiement then beecook._reglage('frais_service_cents', '0')::int else 0 end;
  new.reduction_cents := 0;
  if v_paiement
     and exists (select 1 from beecook.utilisateurs u where u.user_id = auth.uid() and u.recompense_at is not null)
     and not exists (select 1 from beecook.commandes o where o.client_id = auth.uid() and o.reduction_cents > 0 and o.statut <> 'annulee') then
    new.reduction_cents := round(v_plat.prix_cents * beecook._reglage('reduction_pct', '50')::numeric / 100);
  end if;
  new.part_cuisiniere_cents := new.sous_total_cents - round(new.sous_total_cents * v_commission / 100);
  new.total_cents := new.sous_total_cents + new.frais_cents + new.livraison_cents - new.reduction_cents;
  new.checkout_session_id := null; new.payment_intent_id := null; new.paye_at := null;
  new.versement_statut := null; new.transfert_id := null; new.verse_at := null;
  new.remboursement_statut := null; new.rembourse_at := null;
  return new;
end $$;

create function beecook._livraison_apres_insert() returns trigger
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
    prenom, telephone, adresse, code_postal, ville, complement, prix_cents, statut)
  values (new.id, new.client_id, new.cuisiniere_id, d.date_livraison, d.heure, v_retrait,
    v_retrait - make_interval(mins => beecook._reglage('livraison_bascule_minutes', '120')::int),
    d.prenom, d.telephone, d.adresse, d.code_postal, d.ville, d.complement, new.livraison_cents,
    case when v_paiement then 'attente_paiement' else 'proposee' end);
  if not v_paiement then perform beecook._proposer_course(new.id); end if;
  return new;
end $$;
create trigger commande_livraison_creation after insert on beecook.commandes
  for each row execute function beecook._livraison_apres_insert();

-- Suivi de la livraison selon la commande : payée → proposée aux livreurs ; annulée → course annulée.
create function beecook._livraison_suivi_commande() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
begin
  if new.mode <> 'livraison' or new.statut is not distinct from old.statut then return new; end if;
  select * into l from beecook.livraisons where commande_id = new.id for update;
  if not found then return new; end if;
  if new.statut = 'payee' and l.statut = 'attente_paiement' then
    update beecook.livraisons set statut = 'proposee', updated_at = now() where commande_id = new.id;
    perform beecook._proposer_course(new.id);
  elsif new.statut = 'prete' and l.livreur_id is not null and l.statut = 'acceptee' then
    perform beecook.notifier(l.livreur_id, 'Plat prêt',
      'La commande est prête à récupérer (passage prévu ' || to_char(l.retrait_at at time zone 'Europe/Paris', 'HH24"h"MI') || ').', 'livrer');
  elsif new.statut = 'annulee' and l.statut not in ('livree', 'annulee') then
    update beecook.livraisons set statut = 'annulee', updated_at = now() where commande_id = new.id;
    if l.externe_id is not null or l.statut = 'externe_demandee' then perform beecook._livraison_appel('annuler', new.id); end if;
    if l.livreur_id is not null then
      perform beecook.notifier(l.livreur_id, 'Course annulée', 'La commande du ' || to_char(l.date_livraison, 'DD/MM') || ' a été annulée.', 'livrer');
    end if;
  end if;
  return new;
end $$;
create trigger commande_livraison after update of statut on beecook.commandes
  for each row execute function beecook._livraison_suivi_commande();

-- Statuts : en livraison, c'est le coursier (ou Stuart) qui marque la commande livrée, pas la cuisinière.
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
    if not (
      (p_statut = 'prete' and (c.statut = 'payee' or (c.statut = 'en_attente' and not v_paiement)))
      or (p_statut = 'livree' and c.statut = 'prete' and c.mode = 'retrait')
      or (p_statut = 'annulee' and c.statut in ('en_attente', 'payee', 'prete')
          and not exists (select 1 from beecook.livraisons l where l.commande_id = c.id and l.statut = 'recuperee'))
    ) then
      if p_statut = 'livree' and c.mode = 'livraison' then raise exception 'Le coursier marquera la commande livrée'; end if;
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

create or replace function beecook._notif_commande() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plat text;
  v_quand text;
  v_mode text;
  v_rembourse text := '';
begin
  select nom into v_plat from beecook.plats where id = new.plat_id;
  v_quand := to_char(new.date_retrait, 'DD/MM');
  v_mode := case when new.mode = 'livraison' then ' (livraison)' else '' end;
  if tg_op = 'INSERT' then
    if beecook._reglage('paiement_actif', 'non') <> 'oui' then
      perform beecook.notifier(new.cuisiniere_id, 'Nouvelle commande', new.quantite || ' × ' || v_plat || ' pour le ' || v_quand || v_mode);
    end if;
  elsif new.statut is distinct from old.statut then
    if new.paye_at is not null then v_rembourse := ' Tu seras remboursé(e) sous quelques jours.'; end if;
    if new.statut = 'payee' then
      perform beecook.notifier(new.cuisiniere_id, 'Nouvelle commande payée', new.quantite || ' × ' || v_plat || ' pour le ' || v_quand || v_mode);
    elsif new.statut = 'prete' then
      if new.mode = 'livraison' then
        perform beecook.notifier(new.client_id, 'Ton plat est prêt', v_plat || ' part bientôt en livraison.');
      else
        perform beecook.notifier(new.client_id, 'Ta commande est prête', v_plat || ' t''attend (' || v_quand || ').');
      end if;
    elsif new.statut = 'livree' then
      perform beecook.notifier(new.client_id, case when new.mode = 'livraison' then 'Commande livrée' else 'Commande remise' end,
        'Bon appétit ! Touche ici pour noter ' || v_plat || '.');
      if new.mode = 'livraison' then
        perform beecook.notifier(new.cuisiniere_id, 'Commande livrée', v_plat || ' est bien arrivé. Tu peux noter le client.');
      end if;
    elsif new.statut = 'annulee' then
      if auth.uid() = new.client_id then
        if old.statut <> 'en_attente' or beecook._reglage('paiement_actif', 'non') <> 'oui' then
          perform beecook.notifier(new.cuisiniere_id, 'Commande annulée par le client', new.quantite || ' × ' || v_plat || ' du ' || v_quand);
        end if;
      elsif auth.uid() = new.cuisiniere_id then
        perform beecook.notifier(new.client_id, 'Commande annulée', 'La cuisinière a annulé ' || v_plat || ' du ' || v_quand || '.' || v_rembourse);
      else
        perform beecook.notifier(new.client_id, 'Commande annulée', 'BeeCook a dû annuler ' || v_plat || ' du ' || v_quand || '.' || v_rembourse);
        perform beecook.notifier(new.cuisiniere_id, 'Commande annulée', 'BeeCook a annulé ' || new.quantite || ' × ' || v_plat || ' du ' || v_quand || '.');
      end if;
    end if;
  end if;
  return new;
end $$;

-- Suivi des livraisons pour le client et la cuisinière (l'adresse du client n'est montrée qu'au client).
create function beecook.livraisons_suivi() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'commande_id', l.commande_id, 'statut', l.statut, 'prestataire', l.prestataire, 'heure', l.heure,
    'retrait_at', l.retrait_at, 'suivi_url', l.suivi_url, 'eta_at', l.eta_at, 'coursier_nom', l.coursier_nom,
    'coursier_tel', case when l.statut in ('acceptee', 'externe', 'recuperee') then l.coursier_tel end,
    'prix_cents', l.prix_cents,
    'adresse', case when l.client_id = auth.uid() then l.adresse || ', ' || l.code_postal || ' ' || l.ville end
  )), '[]'::jsonb)
  from beecook.livraisons l
  where (l.client_id = auth.uid() or l.cuisiniere_id = auth.uid()) and l.created_at > now() - interval '60 days'
$$;

-- 5. Espace livreur
create function beecook.livreur_enregistrer(p_nom text, p_telephone text, p_ville text, p_vehicule text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_nouveau boolean := not exists (select 1 from beecook.livreurs where user_id = auth.uid());
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if length(trim(coalesce(p_nom, ''))) not between 2 and 60 then raise exception 'Indique ton prénom et ton nom'; end if;
  if coalesce(p_vehicule, '') not in ('pied', 'velo', 'scooter', 'voiture') then raise exception 'Choisis ton moyen de transport'; end if;
  insert into beecook.livreurs (user_id, nom, telephone, ville, vehicule)
  values (auth.uid(), trim(p_nom), beecook._telephone(p_telephone), nullif(left(trim(coalesce(p_ville, '')), 80), ''), p_vehicule)
  on conflict (user_id) do update set nom = excluded.nom, telephone = excluded.telephone, ville = excluded.ville, vehicule = excluded.vehicule;
  if v_nouveau then
    perform beecook._notifier_admins('Nouveau livreur à valider', trim(p_nom) || coalesce(' · ' || nullif(trim(coalesce(p_ville, '')), ''), ''));
  end if;
end $$;

create function beecook.livreur_disponible(p_disponible boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update beecook.livreurs set disponible = coalesce(p_disponible, false) where user_id = auth.uid() and statut = 'valide';
  if not found then raise exception 'Ton profil de livreur doit d''abord être validé'; end if;
end $$;

create function beecook.livreur_courses() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
begin
  select * into v from beecook.livreurs where user_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object(
    'livreur', jsonb_build_object('nom', v.nom, 'telephone', v.telephone, 'ville', v.ville, 'vehicule', v.vehicule, 'statut', v.statut, 'disponible', v.disponible),
    'proposees', case when v.statut = 'valide' then coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select l.commande_id, l.date_livraison, l.heure, l.retrait_at, l.prix_cents, l.code_postal, l.ville,
               a.code_postal as cp_retrait, a.ville as ville_retrait, o.quantite, p.nom as plat
        from beecook.livraisons l
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
        where l.statut = 'proposee' and l.bascule_at > now() and l.cuisiniere_id <> auth.uid() and l.client_id <> auth.uid()
        limit 50) x), '[]'::jsonb) else '[]'::jsonb end,
    'miennes', coalesce((select jsonb_agg(x order by x.retrait_at) from (
        select l.commande_id, l.statut, l.date_livraison, l.heure, l.retrait_at, l.remuneration_cents,
               l.prenom, l.telephone, l.adresse, l.code_postal, l.ville, l.complement,
               c.nom as cuisiniere, a.adresse as adresse_retrait, a.code_postal as cp_retrait, a.ville as ville_retrait,
               a.complement as complement_retrait, a.telephone as tel_cuisiniere,
               o.statut as commande_statut, o.quantite, p.nom as plat
        from beecook.livraisons l
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        join beecook.cuisinieres c on c.user_id = l.cuisiniere_id
        left join beecook.adresses_cuisinieres a on a.user_id = l.cuisiniere_id
        where l.livreur_id = auth.uid() and l.statut in ('acceptee', 'recuperee')) x), '[]'::jsonb),
    'faites', coalesce((select jsonb_agg(x order by x.livree_at desc) from (
        select l.commande_id, l.date_livraison, l.livree_at, l.remuneration_cents, l.ville, p.nom as plat
        from beecook.livraisons l
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        where l.livreur_id = auth.uid() and l.statut = 'livree'
        order by l.livree_at desc limit 30) x), '[]'::jsonb),
    'gains_cents', (select coalesce(sum(remuneration_cents), 0) from beecook.livraisons where livreur_id = auth.uid() and statut = 'livree')
  );
end $$;

create function beecook.livreur_accepter(p_commande uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v beecook.livreurs%rowtype;
  l beecook.livraisons%rowtype;
begin
  select * into v from beecook.livreurs where user_id = auth.uid() and statut = 'valide';
  if not found then raise exception 'Ton profil de livreur doit d''abord être validé'; end if;
  update beecook.livraisons
     set statut = 'acceptee', prestataire = 'interne', livreur_id = auth.uid(), remuneration_cents = prix_cents,
         coursier_nom = v.nom, coursier_tel = v.telephone, updated_at = now()
   where commande_id = p_commande and statut = 'proposee' and bascule_at > now()
     and cuisiniere_id <> auth.uid() and client_id <> auth.uid()
   returning * into l;
  if not found then raise exception 'Course déjà prise ou plus disponible'; end if;
  perform beecook.notifier(l.cuisiniere_id, 'Livreur trouvé',
    v.nom || ' (livreur BeeCook) passera vers ' || to_char(l.retrait_at at time zone 'Europe/Paris', 'HH24"h"MI') || ' le ' || to_char(l.date_livraison, 'DD/MM') || '.');
  perform beecook.notifier(l.client_id, 'Livreur trouvé',
    v.nom || ' (livreur BeeCook) te livrera vers ' || to_char(l.heure, 'HH24"h"MI') || ' le ' || to_char(l.date_livraison, 'DD/MM') || '.');
end $$;

create function beecook.livreur_desister(p_commande uuid) returns void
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
    'On cherche un autre coursier pour la commande du ' || to_char(l.date_livraison, 'DD/MM') || '.');
  perform beecook._proposer_course(p_commande);
end $$;

create function beecook.livreur_etape(p_commande uuid, p_etape text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
begin
  if p_etape = 'recuperee' then
    update beecook.livraisons set statut = 'recuperee', recuperee_at = now(), updated_at = now()
     where commande_id = p_commande and livreur_id = auth.uid() and statut = 'acceptee'
     returning * into l;
    if not found then raise exception 'Étape impossible'; end if;
    perform beecook.notifier(l.client_id, 'Ton plat est en route', coalesce(l.coursier_nom, 'Ton livreur') || ' arrive vers ' || to_char(l.heure, 'HH24"h"MI') || '.');
  elsif p_etape = 'livree' then
    update beecook.livraisons set statut = 'livree', livree_at = now(), updated_at = now()
     where commande_id = p_commande and livreur_id = auth.uid() and statut = 'recuperee'
     returning * into l;
    if not found then raise exception 'Marque d''abord la commande comme récupérée'; end if;
    update beecook.commandes set statut = 'livree' where id = p_commande and statut in ('en_attente', 'payee', 'prete');
  else
    raise exception 'Étape inconnue';
  end if;
end $$;

-- 6. Note du client par la cuisinière
create table beecook.avis_clients (
  id bigint generated always as identity primary key,
  commande_id uuid not null unique references beecook.commandes(id) on delete cascade,
  cuisiniere_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references auth.users(id) on delete cascade,
  note integer not null check (note between 1 and 5),
  commentaire text,
  created_at timestamptz not null default now()
);
alter table beecook.avis_clients enable row level security;
create policy avis_clients_select on beecook.avis_clients for select to authenticated
  using (cuisiniere_id = auth.uid() or beecook.is_admin());
revoke all on beecook.avis_clients from authenticated, anon;
grant select on beecook.avis_clients to authenticated;

create function beecook.noter_client(p_commande uuid, p_note integer, p_commentaire text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
begin
  select * into c from beecook.commandes where id = p_commande;
  if not found or c.cuisiniere_id <> auth.uid() then raise exception 'Commande introuvable'; end if;
  if c.statut <> 'livree' then raise exception 'Tu pourras noter le client une fois la commande remise'; end if;
  if p_note not between 1 and 5 then raise exception 'Note de 1 à 5'; end if;
  insert into beecook.avis_clients (commande_id, cuisiniere_id, client_id, note, commentaire)
  values (c.id, c.cuisiniere_id, c.client_id, p_note, nullif(left(trim(coalesce(p_commentaire, '')), 500), ''));
exception when unique_violation then
  raise exception 'Tu as déjà noté ce client';
end $$;

-- Note moyenne d'un client : visible des cuisinières qui l'ont eu comme client (et de l'admin).
create function beecook.notes_clients(p_clients uuid[]) returns table (client_id uuid, moyenne numeric, nb bigint)
language sql stable security definer set search_path = ''
as $$
  select a.client_id, round(avg(a.note), 1), count(*)
  from beecook.avis_clients a
  where a.client_id = any(p_clients)
    and (beecook.is_admin() or exists (select 1 from beecook.commandes o where o.client_id = a.client_id and o.cuisiniere_id = auth.uid()))
  group by a.client_id
$$;

-- 7. « Plus tard » : rappel 1 h après (5 fois au plus)
create table beecook.rappels (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  commande_id uuid not null references beecook.commandes(id) on delete cascade,
  type text not null check (type in ('noter_plat', 'noter_client')),
  du_at timestamptz not null,
  envoye_at timestamptz,
  nb integer not null default 1,
  unique (user_id, commande_id, type)
);
alter table beecook.rappels enable row level security;
revoke all on beecook.rappels from authenticated, anon;

create function beecook.noter_plus_tard(p_commande uuid, p_type text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c beecook.commandes%rowtype;
begin
  select * into c from beecook.commandes where id = p_commande and statut = 'livree';
  if not found or not ((p_type = 'noter_plat' and c.client_id = auth.uid()) or (p_type = 'noter_client' and c.cuisiniere_id = auth.uid())) then
    raise exception 'Commande introuvable';
  end if;
  insert into beecook.rappels (user_id, commande_id, type, du_at) values (auth.uid(), p_commande, p_type, now() + interval '1 hour')
  on conflict (user_id, commande_id, type) do update
    set du_at = now() + interval '1 hour', envoye_at = null, nb = beecook.rappels.nb + 1
    where beecook.rappels.nb < 5;
end $$;

-- Notes à donner maintenant : plats reçus (client) ; clients livrés ou rappelés (cuisinière).
create function beecook.notations_en_attente() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x.quand desc), '[]'::jsonb) from (
    select o.id as commande_id, 'noter_plat' as type, p.nom as plat, cu.nom as qui, o.date_retrait as quand
    from beecook.commandes o
    join beecook.plats p on p.id = o.plat_id
    join beecook.cuisinieres cu on cu.user_id = o.cuisiniere_id
    where o.client_id = auth.uid() and o.statut = 'livree' and o.date_retrait >= current_date - 7
      and not exists (select 1 from beecook.avis a where a.commande_id = o.id)
      and not exists (select 1 from beecook.rappels r where r.commande_id = o.id and r.user_id = auth.uid()
                      and r.type = 'noter_plat' and (r.envoye_at is null or r.nb >= 5))
    union all
    select o.id, 'noter_client', p.nom, null, o.date_retrait
    from beecook.commandes o
    join beecook.plats p on p.id = o.plat_id
    where o.cuisiniere_id = auth.uid() and o.statut = 'livree' and o.date_retrait >= current_date - 7
      and not exists (select 1 from beecook.avis_clients a where a.commande_id = o.id)
      and (
        (o.mode = 'livraison' and not exists (select 1 from beecook.rappels r where r.commande_id = o.id and r.user_id = auth.uid() and r.type = 'noter_client'))
        or exists (select 1 from beecook.rappels r where r.commande_id = o.id and r.user_id = auth.uid()
                   and r.type = 'noter_client' and r.envoye_at is not null and r.nb < 5)
      )
  ) x
$$;

-- 8. Boutique des cuisinières
create table beecook.boutique_produits (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (length(nom) between 2 and 80),
  description text check (length(description) <= 600),
  categorie text not null default 'emballage' check (categorie in ('pack', 'emballage', 'hygiene', 'accessoire')),
  unite text check (length(unite) <= 40),
  prix_cents integer not null check (prix_cents between 50 and 100000),
  photo_path text,
  stock integer check (stock >= 0),
  actif boolean not null default true,
  mis_en_avant boolean not null default false,
  ordre integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table beecook.boutique_produits enable row level security;
create policy boutique_produits_select on beecook.boutique_produits for select to authenticated using (actif or beecook.is_admin());
create policy boutique_produits_insert on beecook.boutique_produits for insert to authenticated with check (beecook.is_admin());
create policy boutique_produits_update on beecook.boutique_produits for update to authenticated using (beecook.is_admin()) with check (beecook.is_admin());
create policy boutique_produits_delete on beecook.boutique_produits for delete to authenticated using (beecook.is_admin());
revoke all on beecook.boutique_produits from anon;
grant select, insert, update, delete on beecook.boutique_produits to authenticated;

create table beecook.boutique_commandes (
  id uuid primary key default gen_random_uuid(),
  cuisiniere_id uuid not null references auth.users(id) on delete cascade,
  statut text not null default 'en_attente' check (statut in ('en_attente', 'payee', 'expediee', 'livree', 'annulee')),
  sous_total_cents integer not null default 0,
  port_cents integer not null default 0,
  total_cents integer not null default 0,
  nom text not null,
  telephone text not null,
  adresse text not null,
  code_postal text not null,
  ville text not null,
  complement text,
  checkout_session_id text,
  payment_intent_id text,
  paye_at timestamptz,
  suivi text,
  expediee_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table beecook.boutique_commandes enable row level security;
create policy boutique_commandes_select on beecook.boutique_commandes for select to authenticated
  using (cuisiniere_id = auth.uid() or beecook.is_admin());
revoke all on beecook.boutique_commandes from authenticated, anon;
grant select on beecook.boutique_commandes to authenticated;

create table beecook.boutique_lignes (
  id bigint generated always as identity primary key,
  commande_id uuid not null references beecook.boutique_commandes(id) on delete cascade,
  produit_id uuid references beecook.boutique_produits(id) on delete set null,
  nom text not null,
  prix_cents integer not null,
  quantite integer not null check (quantite between 1 and 50)
);
alter table beecook.boutique_lignes enable row level security;
create policy boutique_lignes_select on beecook.boutique_lignes for select to authenticated
  using (beecook.is_admin() or exists (select 1 from beecook.boutique_commandes b where b.id = commande_id and b.cuisiniere_id = auth.uid()));
revoke all on beecook.boutique_lignes from authenticated, anon;
grant select on beecook.boutique_lignes to authenticated;

-- Le panier est recalculé à partir des prix de la base.
create function beecook.boutique_commander(p_lignes jsonb, p_nom text, p_telephone text, p_adresse text,
  p_code_postal text, p_ville text, p_complement text default null) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_total integer := 0;
  v_n integer := 0;
  v_port integer := beecook._reglage('boutique_port_cents', '0')::int;
  r record;
begin
  if not exists (select 1 from beecook.cuisinieres where user_id = auth.uid()) then
    raise exception 'La boutique est réservée aux cuisinières BeeCook';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then raise exception 'Panier vide'; end if;
  if length(trim(coalesce(p_nom, ''))) not between 2 and 80 then raise exception 'Nom manquant'; end if;
  if length(trim(coalesce(p_adresse, ''))) not between 3 and 200 then raise exception 'Adresse incomplète'; end if;
  if trim(coalesce(p_code_postal, '')) !~ '^[0-9]{5}$' then raise exception 'Code postal à 5 chiffres'; end if;
  if length(trim(coalesce(p_ville, ''))) not between 1 and 80 then raise exception 'Ville manquante'; end if;

  insert into beecook.boutique_commandes (cuisiniere_id, nom, telephone, adresse, code_postal, ville, complement)
  values (auth.uid(), trim(p_nom), beecook._telephone(p_telephone), trim(p_adresse), trim(p_code_postal), trim(p_ville),
          nullif(left(trim(coalesce(p_complement, '')), 200), ''))
  returning id into v_id;

  for r in
    select p.id, p.nom, p.prix_cents, p.stock, (l->>'quantite')::int as q
    from jsonb_array_elements(p_lignes) l
    join beecook.boutique_produits p on p.id = (l->>'produit_id')::uuid and p.actif
  loop
    if r.q is null or r.q not between 1 and 50 then raise exception 'Quantité invalide'; end if;
    if r.stock is not null and r.stock < r.q then raise exception 'Plus assez de stock pour « % » (reste %)', r.nom, r.stock; end if;
    insert into beecook.boutique_lignes (commande_id, produit_id, nom, prix_cents, quantite) values (v_id, r.id, r.nom, r.prix_cents, r.q);
    v_total := v_total + r.prix_cents * r.q;
    v_n := v_n + 1;
  end loop;
  if v_n <> jsonb_array_length(p_lignes) then raise exception 'Un produit du panier n''est plus disponible'; end if;
  update beecook.boutique_commandes set sous_total_cents = v_total, port_cents = v_port, total_cents = v_total + v_port where id = v_id;
  return v_id;
end $$;

create function beecook._boutique_statut() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.statut is not distinct from old.statut then return new; end if;
  if new.statut = 'payee' then
    update beecook.boutique_produits p set stock = greatest(0, p.stock - l.quantite), updated_at = now()
      from beecook.boutique_lignes l where l.commande_id = new.id and l.produit_id = p.id and p.stock is not null;
    perform beecook._notifier_admins('Commande boutique', new.nom || ' · ' || beecook._euros(new.total_cents) || ' · ' || new.ville);
    perform beecook.notifier(new.cuisiniere_id, 'Commande boutique payée', 'Merci ! On prépare ton colis.', 'cuisiner');
  elsif new.statut = 'expediee' then
    perform beecook.notifier(new.cuisiniere_id, 'Colis expédié', coalesce('Suivi : ' || new.suivi, 'Ton colis BeeCook est en route.'), 'cuisiner');
  end if;
  return new;
end $$;
create trigger boutique_commande_statut after update of statut on beecook.boutique_commandes
  for each row execute function beecook._boutique_statut();

-- 9. Admin : livraison et boutique
create function beecook.admin_logistique() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'reglages', jsonb_build_object(
      'livraison_actif', beecook._reglage('livraison_actif', 'non') = 'oui',
      'livraison_forfait_cents', beecook._reglage('livraison_forfait_cents', '590')::int,
      'livraison_bascule_minutes', beecook._reglage('livraison_bascule_minutes', '120')::int,
      'livraison_trajet_minutes', beecook._reglage('livraison_trajet_minutes', '30')::int,
      'stuart_env', beecook._reglage('stuart_env', 'sandbox'),
      'boutique_port_cents', beecook._reglage('boutique_port_cents', '0')::int,
      'webhook_url', beecook._reglage('livraison_function_url', '') || '?cle=' || beecook._reglage('livraison_webhook_cle', '')
    ),
    'livreurs_valides', (select count(*) from beecook.livreurs where statut = 'valide'),
    'livreurs_disponibles', (select count(*) from beecook.livreurs where statut = 'valide' and disponible),
    'cuisinieres_livraison', (select count(*) from beecook.cuisinieres where livraison_acceptee and statut = 'valide'),
    'livraisons_en_cours', (select count(*) from beecook.livraisons where statut in ('proposee', 'acceptee', 'externe_demandee', 'externe', 'recuperee')),
    'livraisons_faites', (select count(*) from beecook.livraisons where statut = 'livree'),
    'livraisons_internes', (select count(*) from beecook.livraisons where statut = 'livree' and prestataire = 'interne'),
    'payes_livraison_cents', (select coalesce(sum(prix_cents), 0) from beecook.livraisons where statut = 'livree'),
    'a_regler_livreurs_cents', (select coalesce(sum(remuneration_cents), 0) from beecook.livraisons where statut = 'livree' and prestataire = 'interne' and livreur_paye_at is null),
    'cout_externe_cents', (select coalesce(sum(cout_externe_cents), 0) from beecook.livraisons where prestataire = 'stuart' and statut in ('externe', 'recuperee', 'livree')),
    'livreurs_a_valider', coalesce((select jsonb_agg(x order by x.created_at) from (
        select v.user_id, v.nom, v.ville, v.vehicule, v.telephone, v.created_at, u.email
        from beecook.livreurs v join auth.users u on u.id = v.user_id where v.statut = 'en_verification' limit 100) x), '[]'::jsonb),
    'livreurs', coalesce((select jsonb_agg(x order by x.disponible desc, x.nom) from (
        select v.user_id, v.nom, v.ville, v.vehicule, v.telephone, v.disponible, v.statut,
               (select count(*) from beecook.livraisons l where l.livreur_id = v.user_id and l.statut = 'livree') as livrees,
               (select coalesce(sum(remuneration_cents), 0) from beecook.livraisons l where l.livreur_id = v.user_id and l.statut = 'livree' and l.livreur_paye_at is null) as a_regler_cents
        from beecook.livreurs v where v.statut in ('valide', 'suspendu') limit 200) x), '[]'::jsonb),
    'livraisons', coalesce((select jsonb_agg(x order by x.ordre, x.retrait_at) from (
        select l.commande_id, l.statut, l.prestataire, l.date_livraison, l.heure, l.retrait_at, l.ville, l.code_postal,
               l.erreur, l.coursier_nom, l.prix_cents, l.cout_externe_cents, l.suivi_url, p.nom as plat, o.quantite,
               cu.nom as cuisiniere, case when l.statut = 'echec' then 0 else 1 end as ordre
        from beecook.livraisons l
        join beecook.commandes o on o.id = l.commande_id
        join beecook.plats p on p.id = o.plat_id
        join beecook.cuisinieres cu on cu.user_id = l.cuisiniere_id
        where l.statut in ('echec', 'proposee', 'acceptee', 'externe_demandee', 'externe', 'recuperee')
        limit 100) x), '[]'::jsonb),
    'boutique_ca_cents', (select coalesce(sum(total_cents), 0) from beecook.boutique_commandes where paye_at is not null and statut <> 'annulee'),
    'boutique_a_expedier', (select count(*) from beecook.boutique_commandes where statut = 'payee'),
    'boutique_commandes', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select b.id, b.statut, b.total_cents, b.nom, b.telephone, b.adresse, b.code_postal, b.ville, b.complement,
               b.suivi, b.created_at, b.paye_at,
               (select string_agg(l.quantite || ' × ' || l.nom, ', ') from beecook.boutique_lignes l where l.commande_id = b.id) as contenu
        from beecook.boutique_commandes b
        where b.statut <> 'en_attente' or b.created_at > now() - interval '2 days'
        order by b.created_at desc limit 100) x), '[]'::jsonb)
  );
end $$;

create function beecook.admin_reglage(p_cle text, p_valeur text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  if p_cle = 'livraison_actif' and p_valeur in ('oui', 'non') then null;
  elsif p_cle = 'stuart_env' and p_valeur in ('sandbox', 'production') then null;
  elsif p_cle in ('livraison_forfait_cents', 'boutique_port_cents') and p_valeur ~ '^[0-9]{1,5}$' and p_valeur::int <= 5000 then null;
  elsif p_cle in ('livraison_bascule_minutes', 'livraison_trajet_minutes') and p_valeur ~ '^[0-9]{1,4}$' and p_valeur::int between 5 and 1440 then null;
  else raise exception 'Valeur refusée pour %', p_cle;
  end if;
  update beecook.reglages set valeur = p_valeur where cle = p_cle;
end $$;

create function beecook.admin_set_statut_livreur(p_user uuid, p_statut text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  if p_statut not in ('valide', 'suspendu', 'en_verification') then raise exception 'Statut inconnu'; end if;
  update beecook.livreurs set statut = p_statut, disponible = case when p_statut = 'valide' then disponible else false end where user_id = p_user;
  if p_statut = 'valide' then
    perform beecook.notifier(p_user, 'Profil livreur validé', 'Bienvenue ! Passe-toi « disponible » pour recevoir les courses.', 'livrer');
  end if;
end $$;

create function beecook.admin_livraison(p_commande uuid, p_action text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l beecook.livraisons%rowtype;
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  select * into l from beecook.livraisons where commande_id = p_commande for update;
  if not found then raise exception 'Livraison introuvable'; end if;
  if p_action = 'externe' then
    if l.statut not in ('echec', 'proposee', 'acceptee', 'externe_demandee') then raise exception 'Course déjà en cours chez le prestataire'; end if;
    if l.livreur_id is not null then
      perform beecook.notifier(l.livreur_id, 'Course réattribuée', 'BeeCook a confié la course du ' || to_char(l.date_livraison, 'DD/MM') || ' à un coursier partenaire.', 'livrer');
    end if;
    update beecook.livraisons set statut = 'externe_demandee', prestataire = null, livreur_id = null, remuneration_cents = null,
      coursier_nom = null, coursier_tel = null, externe_id = null, erreur = null, tentatives = 0, updated_at = now()
     where commande_id = p_commande;
    perform beecook._livraison_appel('creer', p_commande);
  elsif p_action = 'livree' then
    update beecook.livraisons set statut = 'livree', livree_at = now(), updated_at = now() where commande_id = p_commande;
    update beecook.commandes set statut = 'livree' where id = p_commande and statut in ('en_attente', 'payee', 'prete');
  elsif p_action = 'annuler' then
    update beecook.commandes set statut = 'annulee' where id = p_commande and statut not in ('livree', 'annulee');
  elsif p_action = 'livreur_paye' then
    update beecook.livraisons set livreur_paye_at = now() where commande_id = p_commande and statut = 'livree' and prestataire = 'interne';
  else
    raise exception 'Action inconnue';
  end if;
end $$;

create function beecook.admin_boutique_statut(p_id uuid, p_statut text, p_suivi text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  update beecook.boutique_commandes
     set statut = p_statut, suivi = coalesce(nullif(trim(coalesce(p_suivi, '')), ''), suivi),
         expediee_at = case when p_statut = 'expediee' then now() else expediee_at end, updated_at = now()
   where id = p_id and (
     (p_statut = 'expediee' and statut = 'payee')
     or (p_statut = 'livree' and statut in ('payee', 'expediee'))
     or (p_statut = 'annulee' and statut = 'en_attente'));
  if not found then raise exception 'Changement impossible'; end if;
end $$;

-- 10. Tâches de chaque minute : bascule vers le prestataire, relances, suivi, rappels.
create function beecook._taches_minute() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  -- Pas de livreur BeeCook à temps : le prestataire externe prend le relais.
  for r in select commande_id from beecook.livraisons where statut = 'proposee' and bascule_at <= now() limit 20 loop
    update beecook.livraisons set statut = 'externe_demandee', updated_at = now() where commande_id = r.commande_id and statut = 'proposee';
    perform beecook._livraison_appel('creer', r.commande_id);
  end loop;
  -- Demande restée sans réponse : nouvel essai, puis alerte.
  for r in select commande_id, tentatives from beecook.livraisons
           where statut = 'externe_demandee' and externe_id is null and updated_at < now() - interval '4 minutes' limit 10 loop
    if r.tentatives >= 3 then
      update beecook.livraisons set statut = 'echec', erreur = coalesce(erreur, 'Le prestataire n''a pas répondu'), updated_at = now()
       where commande_id = r.commande_id;
      perform beecook._alerte_livraison(r.commande_id);
    else
      update beecook.livraisons set updated_at = now() where commande_id = r.commande_id;
      perform beecook._livraison_appel('creer', r.commande_id);
    end if;
  end loop;
  -- Suivi des courses externes (en plus des webhooks du prestataire).
  for r in select commande_id from beecook.livraisons
           where statut in ('externe', 'recuperee') and prestataire = 'stuart' and coalesce(synchro_at, updated_at) < now() - interval '3 minutes'
           limit 20 loop
    update beecook.livraisons set synchro_at = now() where commande_id = r.commande_id;
    perform beecook._livraison_appel('synchro', r.commande_id);
  end loop;
  -- Rappels « noter plus tard ».
  for r in select rp.id, rp.user_id, rp.type, p.nom as plat
           from beecook.rappels rp join beecook.commandes o on o.id = rp.commande_id join beecook.plats p on p.id = o.plat_id
           where rp.envoye_at is null and rp.du_at <= now() limit 100 loop
    update beecook.rappels set envoye_at = now() where id = r.id;
    if r.type = 'noter_plat' then
      perform beecook.notifier(r.user_id, 'Alors, c''était bon ?', 'Donne une note à ' || r.plat || ' : ça aide la cuisinière.');
    else
      perform beecook.notifier(r.user_id, 'Note ton client', 'Comment s''est passée la commande ' || r.plat || ' ?');
    end if;
  end loop;
  delete from beecook.livraison_devis where utilise_at is null and created_at < now() - interval '2 days';
end $$;

select cron.schedule('beecook-taches', '* * * * *', 'select beecook._taches_minute()');

-- 11. Droits des fonctions
revoke execute on function beecook._telephone(text), beecook._euros(integer), beecook._notifier_admins(text, text),
  beecook._livraison_appel(text, uuid), beecook._alerte_livraison(uuid), beecook._proposer_course(uuid),
  beecook._taches_minute() from public, anon, authenticated;
grant execute on function beecook._alerte_livraison(uuid) to service_role;
revoke execute on function beecook.enregistrer_adresse_cuisine(text, text, text, text, text, boolean), beecook.adresse_retrait(uuid),
  beecook.livraisons_suivi(), beecook.livreur_enregistrer(text, text, text, text), beecook.livreur_disponible(boolean),
  beecook.livreur_courses(), beecook.livreur_accepter(uuid), beecook.livreur_desister(uuid), beecook.livreur_etape(uuid, text),
  beecook.noter_client(uuid, integer, text), beecook.notes_clients(uuid[]), beecook.noter_plus_tard(uuid, text),
  beecook.notations_en_attente(), beecook.boutique_commander(jsonb, text, text, text, text, text, text),
  beecook.admin_logistique(), beecook.admin_reglage(text, text), beecook.admin_set_statut_livreur(uuid, text),
  beecook.admin_livraison(uuid, text), beecook.admin_boutique_statut(uuid, text, text) from public, anon;
grant execute on function beecook.enregistrer_adresse_cuisine(text, text, text, text, text, boolean), beecook.adresse_retrait(uuid),
  beecook.livraisons_suivi(), beecook.livreur_enregistrer(text, text, text, text), beecook.livreur_disponible(boolean),
  beecook.livreur_courses(), beecook.livreur_accepter(uuid), beecook.livreur_desister(uuid), beecook.livreur_etape(uuid, text),
  beecook.noter_client(uuid, integer, text), beecook.notes_clients(uuid[]), beecook.noter_plus_tard(uuid, text),
  beecook.notations_en_attente(), beecook.boutique_commander(jsonb, text, text, text, text, text, text),
  beecook.admin_logistique(), beecook.admin_reglage(text, text), beecook.admin_set_statut_livreur(uuid, text),
  beecook.admin_livraison(uuid, text), beecook.admin_boutique_statut(uuid, text, text) to authenticated;
revoke execute on function beecook._livraison_apres_insert(), beecook._livraison_suivi_commande(), beecook._boutique_statut()
  from public, anon, authenticated;

-- 12. Produits de test de la boutique (modifiables dans l'admin)
insert into beecook.boutique_produits (nom, description, categorie, unite, prix_cents, mis_en_avant, ordre) values
  ('Pack de démarrage BeeCook', 'Tout pour tes 50 premières portions : 50 barquettes kraft 750 ml avec couvercles, 50 sacs kraft, 50 kits couverts en bois, 100 étiquettes allergènes, 1 sac isotherme et 1 tablier BeeCook.', 'pack', 'le pack', 4900, true, 1),
  ('Barquettes kraft 750 ml + couvercles', 'Compostables, passent au micro-ondes. Idéales pour plats en sauce.', 'emballage', 'lot de 50', 1490, false, 10),
  ('Bols carton 500 ml + couvercles', 'Pour soupes, salades et desserts.', 'emballage', 'lot de 50', 1290, false, 11),
  ('Boîtes 3 compartiments', 'Plat, accompagnement et dessert dans une seule boîte.', 'emballage', 'lot de 50', 1790, false, 12),
  ('Sacs kraft à poignées', 'Solides, pour remettre une ou deux portions.', 'emballage', 'lot de 100', 990, false, 13),
  ('Kits couverts en bois', 'Fourchette, couteau et serviette dans un sachet.', 'emballage', 'lot de 100', 850, false, 14),
  ('Étiquettes allergènes et date', 'À coller sur chaque contenant : nom du plat, date, allergènes.', 'hygiene', 'rouleau de 250', 790, false, 20),
  ('Gants et charlottes', '100 paires de gants nitrile et 100 charlottes.', 'hygiene', 'kit', 950, false, 21),
  ('Sac isotherme', 'Garde au chaud ou au froid pendant le retrait.', 'accessoire', 'à l''unité', 1200, false, 30),
  ('Tablier BeeCook', 'Tablier noir brodé de l''abeille BeeCook.', 'accessoire', 'à l''unité', 1500, false, 31);
