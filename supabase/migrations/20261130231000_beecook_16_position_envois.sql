-- BeeCook 16 : la position du livreur est aussi diffusée par son appli (canal Realtime du suivi),
-- ce qui ne dépend pas des partitions de realtime.messages. Le serveur prépare le contenu de chaque
-- message (avec la même discrétion que suivi_direct) ; l'appli du livreur se contente de l'envoyer.
create or replace function beecook.livreur_position(p_lat double precision, p_lng double precision, p_precision integer default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_contenu jsonb;
  v_envois jsonb := '[]'::jsonb;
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
  if v_dernier > now() - interval '4 seconds' then return jsonb_build_object('actif', true, 'envois', '[]'::jsonb); end if;
  insert into beecook.positions_livreurs (livreur_id, lat, lng, precision_m, at)
  values (auth.uid(), p_lat, p_lng, p_precision, now())
  on conflict (livreur_id) do update set lat = excluded.lat, lng = excluded.lng, precision_m = excluded.precision_m, at = excluded.at;
  for r in select * from beecook._suivis_actifs(auth.uid()) loop
    v_contenu := beecook._position_vue(r.phase, r.dep_lat, r.dep_lng, p_lat, p_lng, now());
    perform beecook._direct(r.jeton, 'position', v_contenu);
    v_envois := v_envois || jsonb_build_object('canal', 'beecook-suivi-' || r.jeton, 'contenu', v_contenu);
  end loop;
  return jsonb_build_object('actif', true, 'envois', v_envois);
end $$;
