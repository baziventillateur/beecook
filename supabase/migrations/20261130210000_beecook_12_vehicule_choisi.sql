-- BeeCook 12 : le moyen de transport n'est plus « vélo » par défaut.
-- Le livreur doit le choisir dans son dossier, sinon l'étape Véhicule reste à faire.
alter table beecook.livreurs alter column vehicule drop default, alter column vehicule drop not null;

create or replace function beecook._livreur_manques(v beecook.livreurs) returns text[]
language sql stable set search_path = ''
as $$
  select array_remove(array[
    case when v.prenom is null or v.nom_famille is null then 'identite' end,
    case when coalesce(v.telephone, '') = '' or v.adresse is null or v.code_postal is null or v.ville is null then 'contact' end,
    case when v.photo_path is null then 'photo' end,
    case when jsonb_array_length(v.villes) = 0 then 'villes' end,
    case when v.vehicule is null or (v.vehicule in ('scooter', 'voiture') and (v.immatriculation is null or v.vehicule_photo_path is null)) then 'vehicule' end,
    case when not v.sac_isotherme or v.sac_photo_path is null then 'equipement' end,
    case when v.piece_type is null or v.piece_recto_path is null or (v.piece_type <> 'passeport' and v.piece_verso_path is null) then 'piece' end,
    case when v.statut_juridique is null or v.siret is null or v.justificatif_path is null then 'activite' end
  ], null)
$$;
