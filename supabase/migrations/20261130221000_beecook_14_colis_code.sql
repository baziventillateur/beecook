-- BeeCook 14 : un mauvais code de remise compte bien comme un essai (la fonction répond au lieu de lever une erreur,
-- sinon le compteur d'essais était annulé avec l'erreur).
drop function beecook.livreur_colis_etape(uuid, text, text);
create function beecook.livreur_colis_etape(p_id uuid, p_etape text, p_code text default null) returns jsonb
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
    if c.essais_code >= 5 then
      return jsonb_build_object('ok', false, 'bloque', true, 'message', 'Trop d''essais : appelle l''équipe BeeCook (contact@beecook.fr)');
    end if;
    if coalesce(trim(p_code), '') <> c.code_remise then
      update beecook.colis set essais_code = essais_code + 1 where id = p_id;
      if c.essais_code + 1 >= 5 then
        perform beecook._notifier_admins('Code de remise bloqué', c.dep_ville || ' → ' || c.dest_ville || ' : 5 mauvais codes.');
      end if;
      return jsonb_build_object('ok', false, 'essais_restants', 4 - c.essais_code, 'message', 'Code incorrect : demande au destinataire le code reçu par e-mail');
    end if;
    update beecook.colis set statut = 'livree', livree_at = now(), updated_at = now() where id = p_id;
  else
    raise exception 'Étape inconnue';
  end if;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function beecook.livreur_colis_etape(uuid, text, text) from public;
grant execute on function beecook.livreur_colis_etape(uuid, text, text) to authenticated;
