-- BeeCook, migration 8 : paiement par carte (Stripe de PaceApp, mode test, paiements marqués app=beecook),
-- versement à la cuisinière après la remise, remboursement à l'annulation, réduction de lancement.

-- 1. Montants et suivi Stripe sur chaque commande
alter table beecook.commandes
  add column sous_total_cents integer,
  add column frais_cents integer not null default 0,
  add column reduction_cents integer not null default 0,
  add column part_cuisiniere_cents integer,
  add column checkout_session_id text,
  add column payment_intent_id text,
  add column paye_at timestamptz,
  add column versement_statut text check (versement_statut in ('en_cours', 'verse', 'sans_compte', 'echec')),
  add column transfert_id text,
  add column verse_at timestamptz,
  add column remboursement_statut text check (remboursement_statut in ('en_cours', 'rembourse', 'echec')),
  add column rembourse_at timestamptz;
update beecook.commandes set sous_total_cents = total_cents, part_cuisiniere_cents = total_cents where sous_total_cents is null;

-- Compte de versement de la cuisinière (Stripe Connect), modifiable seulement côté serveur.
alter table beecook.cuisinieres
  add column stripe_account_id text,
  add column versements_actifs boolean not null default false;

insert into beecook.reglages (cle, valeur) values
  ('paiement_actif', 'non'),
  ('frais_service_cents', '0'),
  ('commission_pct', '0'),
  ('reduction_pct', '50'),
  ('paiement_function_url', 'https://zleuirwirooslgtuefyi.supabase.co/functions/v1/beecook-paiement')
on conflict (cle) do nothing;

create function beecook._reglage(p_cle text, p_defaut text) returns text
language sql stable security definer set search_path = ''
as $$ select coalesce((select valeur from beecook.reglages where cle = p_cle), p_defaut) $$;
revoke execute on function beecook._reglage(text, text) from public, anon, authenticated;

-- Réglages utiles à l'appli (rien de secret).
create function beecook.config_publique() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'paiement_actif', beecook._reglage('paiement_actif', 'non') = 'oui',
    'frais_service_cents', beecook._reglage('frais_service_cents', '0')::int,
    'reduction_pct', beecook._reglage('reduction_pct', '50')::int
  )
$$;
revoke execute on function beecook.config_publique() from public, anon;
grant execute on function beecook.config_publique() to authenticated;

-- Une commande non payée depuis plus de 30 minutes ne bloque plus de portions.
create function beecook._compte_portions(p_plat uuid, p_date date) returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(quantite), 0)::int from beecook.commandes
  where plat_id = p_plat and date_retrait = p_date and statut <> 'annulee'
    and not (statut = 'en_attente' and beecook._reglage('paiement_actif', 'non') = 'oui' and created_at < now() - interval '30 minutes')
$$;
revoke execute on function beecook._compte_portions(uuid, date) from public, anon, authenticated;

create or replace function beecook.portions_restantes(p_plat uuid, p_date date) returns integer
language sql stable security definer set search_path = ''
as $$
  select case when p.portions_max_jour is null then null
    else greatest(0, p.portions_max_jour - beecook._compte_portions(p.id, p_date)) end
  from beecook.plats p where p.id = p_plat and p.actif;
$$;

-- 2. Calcul des montants à la commande (le navigateur ne fixe rien).
create or replace function beecook._commande_avant_insert() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plat beecook.plats%rowtype;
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

  new.client_id := auth.uid();
  new.cuisiniere_id := v_plat.cuisiniere_id;
  new.statut := 'en_attente';
  new.sous_total_cents := v_plat.prix_cents * new.quantite;
  new.frais_cents := case when v_paiement then beecook._reglage('frais_service_cents', '0')::int else 0 end;
  new.reduction_cents := 0;
  -- Réduction de lancement : sur une portion, à la première commande qui en profite (prise en charge par BeeCook).
  if v_paiement
     and exists (select 1 from beecook.utilisateurs u where u.user_id = auth.uid() and u.recompense_at is not null)
     and not exists (select 1 from beecook.commandes o where o.client_id = auth.uid() and o.reduction_cents > 0 and o.statut <> 'annulee') then
    new.reduction_cents := round(v_plat.prix_cents * beecook._reglage('reduction_pct', '50')::numeric / 100);
  end if;
  new.part_cuisiniere_cents := new.sous_total_cents - round(new.sous_total_cents * v_commission / 100);
  new.total_cents := new.sous_total_cents + new.frais_cents - new.reduction_cents;
  new.checkout_session_id := null; new.payment_intent_id := null; new.paye_at := null;
  new.versement_statut := null; new.transfert_id := null; new.verse_at := null;
  new.remboursement_statut := null; new.rembourse_at := null;
  return new;
end $$;

-- 3. Changements de statut : la cuisinière ne prépare qu'une commande payée (quand le paiement est actif) ;
--    le client peut annuler une commande payée jusqu'à l'heure limite de la veille (remboursement automatique).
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
      or (p_statut = 'livree' and c.statut = 'prete')
      or (p_statut = 'annulee' and c.statut in ('en_attente', 'payee', 'prete'))
    ) then raise exception 'Changement impossible depuis « % »', c.statut; end if;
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

-- 4. Notifications : la cuisinière est prévenue quand la commande est payée (si le paiement est actif).
create or replace function beecook._notif_commande() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_plat text;
  v_quand text;
  v_rembourse text := '';
begin
  select nom into v_plat from beecook.plats where id = new.plat_id;
  v_quand := to_char(new.date_retrait, 'DD/MM');
  if tg_op = 'INSERT' then
    if beecook._reglage('paiement_actif', 'non') <> 'oui' then
      perform beecook.notifier(new.cuisiniere_id, 'Nouvelle commande', new.quantite || ' × ' || v_plat || ' pour le ' || v_quand);
    end if;
  elsif new.statut is distinct from old.statut then
    if new.paye_at is not null then v_rembourse := ' Tu seras remboursé(e) sous quelques jours.'; end if;
    if new.statut = 'payee' then
      perform beecook.notifier(new.cuisiniere_id, 'Nouvelle commande payée', new.quantite || ' × ' || v_plat || ' pour le ' || v_quand);
    elsif new.statut = 'prete' then
      perform beecook.notifier(new.client_id, 'Ta commande est prête', v_plat || ' t''attend (' || v_quand || ').');
    elsif new.statut = 'livree' then
      perform beecook.notifier(new.client_id, 'Commande remise', 'Bon appétit ! ' || v_plat);
    elsif new.statut = 'annulee' then
      if auth.uid() = new.client_id then
        if old.statut <> 'en_attente' or beecook._reglage('paiement_actif', 'non') <> 'oui' then
          perform beecook.notifier(new.cuisiniere_id, 'Commande annulée par le client', new.quantite || ' × ' || v_plat || ' du ' || v_quand);
        end if;
      else
        perform beecook.notifier(new.client_id, 'Commande annulée', 'La cuisinière a annulé ' || v_plat || ' du ' || v_quand || '.' || v_rembourse);
      end if;
    end if;
  end if;
  return new;
end $$;

-- 5. Versement à la remise, remboursement à l'annulation : la base appelle la fonction de paiement.
create function beecook._paiement_hook() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_action text;
begin
  if new.statut is not distinct from old.statut or new.paye_at is null then return new; end if;
  if new.statut = 'livree' then v_action := 'verser';
  elsif new.statut = 'annulee' then v_action := 'rembourser';
  else return new;
  end if;
  begin
    perform net.http_post(
      url := beecook._reglage('paiement_function_url', ''),
      body := jsonb_build_object('action', v_action, 'commande_id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  exception when others then null;
  end;
  return new;
end $$;
create trigger commande_paiement after update of statut on beecook.commandes
  for each row execute function beecook._paiement_hook();

-- 6. Tableau de bord admin : chiffres BeeCook isolés (paiements marqués app=beecook chez Stripe).
create or replace function beecook.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'inscrits', (select count(*) from beecook.utilisateurs),
    'en_ligne', (select count(*) from beecook.utilisateurs where last_seen_at > now() - interval '5 minutes'),
    'liste_attente', (select count(*) from beecook.utilisateurs where liste_attente_at is not null),
    'profil_client', (select count(*) from beecook.utilisateurs where profil in ('client', 'les_deux')),
    'profil_cuisiniere', (select count(*) from beecook.utilisateurs where profil in ('cuisiniere', 'les_deux')),
    'parraines', (select count(*) from beecook.utilisateurs where parrain_id is not null),
    'recompenses', (select count(*) from beecook.utilisateurs where recompense_at is not null),
    'cuisinieres_a_valider', (select count(*) from beecook.cuisinieres where statut = 'en_verification'),
    'cuisinieres_validees', (select count(*) from beecook.cuisinieres where statut = 'valide'),
    'plats_actifs', (select count(*) from beecook.plats where actif),
    'commandes', (select count(*) from beecook.commandes),
    'commandes_retrait', (select count(*) from beecook.commandes where mode = 'retrait'),
    'commandes_livraison', (select count(*) from beecook.commandes where mode = 'livraison'),
    'paiement_actif', beecook._reglage('paiement_actif', 'non') = 'oui',
    'commandes_payees', (select count(*) from beecook.commandes where paye_at is not null and statut <> 'annulee'),
    'encaisse_cents', (select coalesce(sum(total_cents), 0) from beecook.commandes where paye_at is not null and statut <> 'annulee'),
    'verse_cents', (select coalesce(sum(part_cuisiniere_cents), 0) from beecook.commandes where versement_statut = 'verse'),
    'a_verser_cents', (select coalesce(sum(part_cuisiniere_cents), 0) from beecook.commandes where statut = 'livree' and paye_at is not null and versement_statut is distinct from 'verse'),
    'reductions_cents', (select coalesce(sum(reduction_cents), 0) from beecook.commandes where paye_at is not null and statut <> 'annulee'),
    'rembourse_cents', (select coalesce(sum(total_cents), 0) from beecook.commandes where remboursement_statut = 'rembourse'),
    'a_valider', coalesce((select jsonb_agg(x order by x.created_at) from (
        select c.user_id, c.nom, c.ville, c.charte_signee_at, c.created_at, u.email
        from beecook.cuisinieres c join auth.users u on u.id = c.user_id
        where c.statut = 'en_verification' limit 100) x), '[]'::jsonb),
    'derniers_inscrits', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select b.user_id, u.email, b.created_at, b.last_seen_at, b.profil,
               b.liste_attente_at is not null as liste_attente,
               b.recompense_at is not null as recompense,
               (select count(*) from beecook.utilisateurs f where f.parrain_id = b.user_id and f.liste_attente_at is not null) as filleuls,
               (b.last_seen_at > now() - interval '5 minutes') as en_ligne,
               exists (select 1 from beecook.cuisinieres c where c.user_id = b.user_id) as cuisiniere,
               exists (select 1 from beecook.commandes o where o.client_id = b.user_id) as a_commande
        from beecook.utilisateurs b join auth.users u on u.id = b.user_id
        order by b.created_at desc limit 100) x), '[]'::jsonb)
  );
end $$;
