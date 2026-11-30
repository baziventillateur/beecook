-- BeeCook, migration 18 : mesure d'audience sans cookie, limite anti-spam sur les messages, purge des vieilles données.

-- 1. Mesure d'audience : des compteurs par jour, sans aucun identifiant de personne.
create table beecook.visites (
  jour date not null default (now() at time zone 'Europe/Paris')::date,
  page text not null check (page in ('appli', 'lancement', 'livreur', 'vitrine', 'suivi')),
  source text not null check (char_length(source) between 1 and 60),
  appareil text not null check (appareil in ('mobile', 'ordinateur')),
  installe boolean not null default false,
  nb integer not null default 0,
  primary key (jour, page, source, appareil, installe)
);
comment on table beecook.visites is 'Audience : nombre de visites par jour, page, site d''origine et type d''appareil. Aucune donnée personnelle.';
alter table beecook.visites enable row level security;
revoke all on beecook.visites from public, anon, authenticated;

-- Compte une visite. Appelable sans compte ; les valeurs sont nettoyées ici, jamais crues telles quelles.
create function beecook.visite(p_page text, p_source text default null, p_appareil text default null, p_installe boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_page text := lower(coalesce(p_page, ''));
  v_source text := lower(regexp_replace(coalesce(nullif(trim(p_source), ''), 'direct'), '[^a-zA-Z0-9._-]', '', 'g'));
  v_appareil text := case when p_appareil = 'ordinateur' then 'ordinateur' else 'mobile' end;
begin
  if v_page not in ('appli', 'lancement', 'livreur', 'vitrine', 'suivi') then return; end if;
  v_source := left(regexp_replace(v_source, '^www\.', ''), 60);
  if v_source = '' then v_source := 'direct'; end if;
  insert into beecook.visites as v (page, source, appareil, installe, nb)
  values (v_page, v_source, v_appareil, coalesce(p_installe, false), 1)
  on conflict (jour, page, source, appareil, installe) do update set nb = least(v.nb + 1, 1000000);
end
$$;
revoke execute on function beecook.visite(text, text, text, boolean) from public;
grant execute on function beecook.visite(text, text, text, boolean) to anon, authenticated;

-- Tableau de bord audience (admin) : visites par jour, pages, sources, appareils, et inscriptions en regard.
create function beecook.admin_audience(p_jours integer default 30) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_jours integer := least(greatest(coalesce(p_jours, 30), 7), 400);
  v_debut date := (now() at time zone 'Europe/Paris')::date - (v_jours - 1);
begin
  if not beecook.is_admin() then raise exception 'Réservé à l''administrateur'; end if;
  return jsonb_build_object(
    'jours', v_jours,
    'total', (select coalesce(sum(nb), 0) from beecook.visites where jour >= v_debut),
    'aujourdhui', (select coalesce(sum(nb), 0) from beecook.visites where jour = (now() at time zone 'Europe/Paris')::date),
    'par_jour', (select coalesce(jsonb_agg(jsonb_build_object('jour', d.jour, 'visites', coalesce(v.nb, 0), 'inscrits', coalesce(i.nb, 0)) order by d.jour), '[]'::jsonb)
                 from (select g::date as jour from generate_series(v_debut::timestamp, (now() at time zone 'Europe/Paris')::date::timestamp, interval '1 day') g) d
                 left join (select jour, sum(nb) nb from beecook.visites where jour >= v_debut group by jour) v on v.jour = d.jour
                 left join (select (created_at at time zone 'Europe/Paris')::date jour, count(*) nb from beecook.utilisateurs
                            where created_at >= v_debut group by 1) i on i.jour = d.jour),
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('nom', page, 'visites', n) order by n desc), '[]'::jsonb)
              from (select page, sum(nb) n from beecook.visites where jour >= v_debut group by page) x),
    'sources', (select coalesce(jsonb_agg(jsonb_build_object('nom', source, 'visites', n) order by n desc), '[]'::jsonb)
                from (select source, sum(nb) n from beecook.visites where jour >= v_debut group by source order by 2 desc limit 30) x),
    'mobile', (select coalesce(sum(nb), 0) from beecook.visites where jour >= v_debut and appareil = 'mobile'),
    'installe', (select coalesce(sum(nb), 0) from beecook.visites where jour >= v_debut and installe),
    'inscrits', (select count(*) from beecook.utilisateurs where created_at >= v_debut)
  );
end
$$;
revoke execute on function beecook.admin_audience(integer) from public, anon;
grant execute on function beecook.admin_audience(integer) to authenticated;

-- 2. Anti-spam : pas plus de 30 messages en 10 minutes par personne.
create function beecook._messages_limite() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from beecook.messages
       where auteur_id = new.auteur_id and created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'Trop de messages d''un coup : attends quelques minutes avant d''en envoyer d''autres';
  end if;
  return new;
end
$$;
revoke execute on function beecook._messages_limite() from public, anon, authenticated;
create trigger messages_limite before insert on beecook.messages
  for each row execute function beecook._messages_limite();
create index if not exists messages_auteur_date on beecook.messages (auteur_id, created_at desc);

-- 3. Durées de conservation annoncées dans la politique de confidentialité.
create function beecook._purge_mensuelle() returns void
language sql security definer set search_path = ''
as $$
  delete from beecook.messages where created_at < now() - interval '1 year';
  delete from beecook.visites where jour < (now() at time zone 'Europe/Paris')::date - interval '25 months';
$$;
revoke execute on function beecook._purge_mensuelle() from public, anon, authenticated;
select cron.schedule('beecook-purge', '17 3 1 * *', 'select beecook._purge_mensuelle()');
