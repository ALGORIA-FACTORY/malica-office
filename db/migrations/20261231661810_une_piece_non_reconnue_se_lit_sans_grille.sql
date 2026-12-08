-- Une pièce dont le type n'est pas reconnu s'inscrit « lue sans grille » (pilote du 8 décembre
-- 2026).
--
-- CE QUI CASSAIT. Une pièce qu'aucun titre ni aucune déclaration ne désignait se lisait, en
-- silence, par la grille « facture » : 17 pièces du dossier juridique du dirigeant ont reçu ses
-- champs (une date de naissance en date d'opération, un identifiant unique en registre de
-- commerce).
--
-- CE QUE POSE CETTE MIGRATION. La porte `capture_champs_lus_inscrire` accepte une grille NULLE
-- quand l'inscription n'est que la ligne de tentative (aucun champ, aucune valeur) : la lecture
-- la plus récente dit alors « lue sans grille », et l'écran que le type n'est pas reconnu. La
-- table le permettait déjà (`champs_lus_tentative_ou_champ`) ; seule la porte l'interdisait.
-- Rien d'autre ne change : une grille nommée se vérifie comme avant, champ par champ.
--
-- Le propriétaire (portier) et les droits de la fonction sont gardés par `create or replace`.

begin;

CREATE OR REPLACE FUNCTION public.capture_champs_lus_inscrire(p_piece uuid, p_pack uuid, p_jour date, p_grille text, p_issue text, p_champs jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_grille uuid;
  v_n integer;
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  select p.tenant_id into v_tenant from capture.pieces p where p.id = p_piece;
  if v_tenant is null or not app.piece_modifiable(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  -- La saisie : une issue connue, un jour, le pack du dossier, une liste non
  -- vide d'objets. Hors tentative, un statut ; une valeur, toujours citée (R2) ;
  -- un rang entier positif ; un avertissement du référentiel, sur un champ.
  if p_issue is null or p_issue not in ('prouvee', 'signalee', 'ambigue', 'aucune')
     or p_jour is null
     or p_champs is null or jsonb_typeof(p_champs) <> 'array'
     or jsonb_array_length(p_champs) = 0
     or not exists (select 1 from ref.jurisdiction_packs j
                      join identity.organizations o on o.id = v_tenant
                     where j.id = p_pack and j.jurisdiction = o.jurisdiction)
     or exists (
       select 1 from jsonb_array_elements(p_champs) e
        where jsonb_typeof(e) <> 'object'
           or (e ->> 'champ' is null
               and (e ->> 'valeur' is not null or e ->> 'statut' is not null
                    or e ->> 'rang' is not null or e ->> 'instance' is not null
                    or e ->> 'avertissement' is not null))
           or (e ->> 'champ' is not null and e ->> 'statut' is null)
           or (e ->> 'valeur' is not null
               and (jsonb_typeof(e -> 'citations') is distinct from 'array'
                    or jsonb_array_length(e -> 'citations') = 0))
           or (e ->> 'rang' is not null and coalesce(e ->> 'rang' !~ '^[1-9][0-9]{0,3}$', true))
           or (e ->> 'avertissement' is not null
               and not exists (select 1 from ref.avertissements_de_lecture a
                                where a.code = e ->> 'avertissement')))
     -- Sans grille, rien que la tentative : une pièce lue sans grille n'a aucun champ.
     or (p_grille is null
         and exists (select 1 from jsonb_array_elements(p_champs) e where e ->> 'champ' is not null))
  then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;

  if p_grille is not null then
    select g.id into v_grille
      from ref.grilles g
     where g.pack_version_id = p_pack and g.code = p_grille
       and g.valid_from <= p_jour and (g.valid_to is null or g.valid_to >= p_jour)
     order by g.valid_from desc
     limit 1;
    if v_grille is null
       or exists (select 1 from jsonb_array_elements(p_champs) e
                   where e ->> 'champ' is not null
                     and not exists (select 1 from ref.grille_champs gc
                                      where gc.grille_id = v_grille and gc.code = e ->> 'champ'))
    then
      raise exception 'refus.lecture.champ_inconnu' using errcode = '22023';
    end if;
  end if;

  insert into capture.champs_lus
    (tenant_id, piece_id, lecture_id, grille_id, grille_code, grille_champ_id, champ_code,
     rang, instance, valeur, statut, citations, issue, avertissement)
  select v_tenant, p_piece, x.lecture, v_grille, p_grille, gc.id, gc.code,
         (e ->> 'rang')::smallint, e ->> 'instance', e ->> 'valeur', e ->> 'statut',
         coalesce(e -> 'citations', '[]'::jsonb), p_issue, e ->> 'avertissement'
    from jsonb_array_elements(p_champs) e
   cross join (select gen_random_uuid() as lecture) x
    left join ref.grille_champs gc on gc.grille_id = v_grille and gc.code = e ->> 'champ';
  get diagnostics v_n = row_count;
  return v_n;
end
$function$;

commit;
