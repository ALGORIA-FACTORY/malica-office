-- Ce qui n'est pas branché se refuse (audit de durcissement du 16 décembre 2026, pièges 3a,
-- 3b et 3c ; arbitrage du dirigeant le même jour).
--
-- 3a. La relecture de nuit se programmait par le seul réglage du dossier : la tour pouvait
--     la couper (plateforme.reglages_relecture_nuit.actif = false, l'état livré), une pièce
--     recevait quand même une relecture « pas avant » que la nuit ne jouerait jamais.
--     `app.relecture_de_nuit` rend désormais NULL tant que la tour la coupe.
--
-- 3b. `fabrique.recettes.portee = 'mutualisee'` s'inscrivait, mais aucune politique ne
--     partage une recette entre cabinets : elle restait privée sans le dire. Refusée tant
--     que le partage n'existe pas.
--
-- 3c. `plateforme.reglages_avoirs.double_validation = true` s'enregistrait, mais aucun écran
--     ne valide la demande d'avoir. Refusée tant que l'écran n'existe pas.
--
-- Les deux contraintes valent pour toute nouvelle écriture dès cette migration ; elles ne
-- se valident sur l'existant que s'il n'y a rien à refuser (sinon : un avis, et l'existant
-- reste à régulariser à la main).

begin;

CREATE OR REPLACE FUNCTION app.relecture_de_nuit(p_dossier uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pack uuid;
  v_nuit text;
  v_delai text;
  v_heures numeric;
  v_jour date;
begin
  -- La tour coupe la relecture de nuit pour toute la plateforme
  -- (plateforme.reglages_relecture_nuit.actif) : aucun dossier n'a alors de relecture à
  -- programmer, quel que soit son propre réglage. Sans réglage de la tour, rien non plus.
  if not coalesce((plateforme.relecture_nuit_en_vigueur()).actif, false) then
    return null;
  end if;

  -- Le jour du cabinet qui règle le dossier, dans son fuseau : le calendrier
  -- où il a daté ses réglages.
  v_jour := (now() at time zone app.fuseau_du_cabinet(
              coalesce(app.cabinet_du_parametrage(p_dossier), p_dossier)))::date;
  select j.id into v_pack
    from identity.organizations o
    join ref.jurisdiction_packs j on j.jurisdiction = o.jurisdiction
   where o.id = p_dossier
     and j.effective_from <= v_jour
     and (j.effective_to is null or j.effective_to >= v_jour)
   order by j.effective_from desc
   limit 1;
  if v_pack is null then
    raise exception 'refus.referentiel.pack_absent' using errcode = 'no_data_found';
  end if;

  select max(r.valeur) filter (where r.code = 'lecture.relecture_nuit'),
         max(r.valeur) filter (where r.code = 'lecture.relecture_delai_heures')
    into v_nuit, v_delai
    from app.reglage_comptable(p_dossier, v_pack, v_jour) r
   where r.code in ('lecture.relecture_nuit', 'lecture.relecture_delai_heures');

  if v_nuit is null or v_nuit = 'coupee' then
    return null;
  end if;
  if v_nuit <> 'active' or v_delai is null or v_delai !~ '^[0-9]+([.][0-9]+)?$' then
    raise exception 'refus.relecture.reglage_illisible' using errcode = '22023';
  end if;
  v_heures := v_delai::numeric;
  return v_heures;
end
$function$;

alter table fabrique.recettes
  add constraint recettes_portee_sans_partage check (portee <> 'mutualisee') not valid;
comment on constraint recettes_portee_sans_partage on fabrique.recettes is
  'Une recette mutualisée n''est partagée par aucune politique : refusée tant que le partage entre cabinets n''existe pas (audit du 16 décembre 2026, piège 3b).';

alter table plateforme.reglages_avoirs
  add constraint reglages_avoirs_double_validation_sans_ecran check (not double_validation) not valid;
comment on constraint reglages_avoirs_double_validation_sans_ecran on plateforme.reglages_avoirs is
  'La double validation d''un avoir n''a pas d''écran de validation : refusée tant qu''il n''existe pas (audit du 16 décembre 2026, piège 3c).';

do $$
begin
  if not exists (select 1 from fabrique.recettes where portee = 'mutualisee') then
    alter table fabrique.recettes validate constraint recettes_portee_sans_partage;
  else
    raise notice 'recettes_portee_sans_partage reste NOT VALID : des recettes mutualisées existent';
  end if;
  if not exists (select 1 from plateforme.reglages_avoirs where double_validation) then
    alter table plateforme.reglages_avoirs validate constraint reglages_avoirs_double_validation_sans_ecran;
  else
    raise notice 'reglages_avoirs_double_validation_sans_ecran reste NOT VALID : une double validation est enregistrée';
  end if;
end
$$;

commit;
