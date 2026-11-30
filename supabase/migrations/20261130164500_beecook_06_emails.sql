-- BeeCook, migration 6 : e-mails (Resend) de bienvenue sur la liste de lancement et de récompense.
-- Désactivés tant que « emails_actifs » ne vaut pas « oui » (domaine beecook.fr à vérifier chez Resend).

insert into beecook.reglages (cle, valeur) values
  ('email_function_url', 'https://zleuirwirooslgtuefyi.supabase.co/functions/v1/beecook-email'),
  ('emails_actifs', 'non'),
  ('email_from', 'BeeCook <bonjour@beecook.fr>'),
  ('email_reply_to', 'contact@beecook.fr'),
  ('site_url', 'https://baziventillateur.github.io/beecook/')
on conflict (cle) do nothing;

-- Chaque e-mail n'est envoyé qu'une fois par personne.
create table beecook.emails_envoyes (
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, type)
);
alter table beecook.emails_envoyes enable row level security;

create function beecook._email_hook() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_type text;
  v_url text;
begin
  if old.liste_attente_at is null and new.liste_attente_at is not null then v_type := 'bienvenue';
  elsif old.recompense_at is null and new.recompense_at is not null then v_type := 'recompense';
  else return new;
  end if;
  if coalesce((select valeur from beecook.reglages where cle = 'emails_actifs'), 'non') <> 'oui' then return new; end if;
  select valeur into v_url from beecook.reglages where cle = 'email_function_url';
  if v_url is null then return new; end if;
  begin
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('type', v_type, 'user_id', new.user_id),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  exception when others then null;
  end;
  return new;
end $$;
create trigger utilisateur_emails after update on beecook.utilisateurs
  for each row execute function beecook._email_hook();
