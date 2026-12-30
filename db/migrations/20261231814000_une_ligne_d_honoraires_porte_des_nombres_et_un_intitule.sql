-- Une ligne d'honoraires porte des nombres et un intitulé.
--
-- « NaN » est une valeur admise d'un `numeric`, et plus grande que toute autre : elle passait les
-- contrôles, puis rendait illisibles la liste des notes, celle des mandats et le chiffre du mois.
-- Une ligne chiffrée sans intitulé disparaissait à l'enregistrement, et la note partait trop basse.
-- Les deux se refusent désormais, par la porte et par la table ; une ligne ajoutée et laissée vide
-- s'ignore toujours.
--
-- DONNÉES : une ligne illisible d'un BROUILLON se retire (elle ne valait rien, les totaux se
-- refont) ; un mandat ouvert au montant illisible se clôt. Une note émise ne se touche pas (R7).

begin;

delete from collab.factures_honoraires_lignes l
 using collab.factures_honoraires f
 where f.id = l.facture_id and f.statut = 'brouillon'
   and (l.quantite = 'NaN' or l.prix_unitaire = 'NaN');

update collab.mandats_honoraires
   set valid_to = greatest(valid_from, plateforme.jour_de_la_plateforme())
 where valid_to is null and (forfait = 'NaN' or taux_horaire = 'NaN');

alter table collab.factures_honoraires_lignes
  add constraint factures_honoraires_lignes_nombres
  check (quantite <> 'NaN' and prix_unitaire <> 'NaN') not valid;
alter table collab.mandats_honoraires
  add constraint mandats_honoraires_nombres
  check (valid_to is not null or (coalesce(forfait, 0) <> 'NaN' and coalesce(taux_horaire, 0) <> 'NaN'));

do $$
begin
  if not exists (select 1 from collab.factures_honoraires_lignes
                  where quantite = 'NaN' or prix_unitaire = 'NaN') then
    alter table collab.factures_honoraires_lignes validate constraint factures_honoraires_lignes_nombres;
  end if;
end $$;

create or replace function app.honoraires_lignes_poser(p_facture uuid, p_tenant uuid, p_lignes jsonb)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  l record;
begin
  delete from collab.factures_honoraires_lignes where facture_id = p_facture;
  for l in
    select x.ordinality::int as ordre,
           btrim(coalesce(x.value ->> 'libelle', '')) as libelle,
           nullif(btrim(coalesce(x.value ->> 'quantite', '')), '') as quantite,
           nullif(btrim(coalesce(x.value ->> 'prix_unitaire', '')), '') as prix
      from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) with ordinality as x
     order by x.ordinality
  loop
    -- La ligne ajoutée et laissée vide : ni intitulé, ni prix.
    continue when l.libelle = '' and l.prix is null;
    if l.libelle = '' then
      raise exception '%', app.refus_avec_valeurs('refus.honoraires.ligne_sans_intitule', 'ligne', l.ordre::text)
        using errcode = '22023';
    end if;
    if l.quantite is null or l.prix is null
       or l.quantite::numeric = 'NaN' or l.prix::numeric = 'NaN' then
      raise exception '%', app.refus_avec_valeurs('refus.honoraires.ligne_nombres', 'ligne', l.ordre::text)
        using errcode = '22023';
    end if;
    insert into collab.factures_honoraires_lignes (tenant_id, facture_id, ordre, libelle, quantite, prix_unitaire)
    values (p_tenant, p_facture, l.ordre, l.libelle, l.quantite::numeric, l.prix::numeric);
  end loop;
  -- Sans ligne, les totaux se remettent à zéro tout de même.
  perform app.honoraires_totaux(p_facture);
end;
$$;

CREATE OR REPLACE FUNCTION public.honoraires_mandat_definir(p_cabinet uuid, p_client uuid, p_mode text, p_frequence text, p_jour integer, p_forfait numeric, p_taux_horaire numeric, p_delai integer, p_couverture text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
begin
  if p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;
  if not exists (
    select 1 from identity.engagements e
     where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_client and e.status = 'actif'
       and e.starts_on <= (select plateforme.jour_de_la_plateforme()) and (e.ends_on is null or e.ends_on >= (select plateforme.jour_de_la_plateforme()))
  ) then
    raise exception 'refus.mandat.hors_cabinet' using errcode = '22023';
  end if;
  -- Le client doit être dans le périmètre de la personne (E-11) : l'expert
  -- tient tous les clients de sa comptabilité, les autres ceux qui leur sont confiés.
  if not app.honoraires_au_perimetre(p_cabinet, p_client) then
    raise exception 'refus.geste.non_permis' using errcode = '42501';
  end if;

  if coalesce(p_forfait, 0) = 'NaN' or coalesce(p_taux_horaire, 0) = 'NaN' then
    raise exception 'refus.honoraires.mandat_nombres' using errcode = '22023';
  end if;

  update collab.mandats_honoraires
     set valid_to = (select plateforme.jour_de_la_plateforme())
   where tenant_id = p_cabinet and client_tenant_id = p_client and valid_to is null;

  insert into collab.mandats_honoraires
    (tenant_id, client_tenant_id, mode, frequence, jour_facturation, forfait, taux_horaire,
     delai_paiement_jours, couverture)
  values
    (p_cabinet, p_client, p_mode, p_frequence, p_jour,
     case when p_mode in ('forfait', 'mixte') then p_forfait end,
     case when p_mode in ('temps', 'mixte') then p_taux_horaire end,
     p_delai,
     coalesce((select array_agg(btrim(c)) from unnest(p_couverture) c where btrim(c) <> ''), '{}'))
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'honoraires.mandat_defini', 'collab', 'mandats_honoraires', v_id,
          jsonb_build_object('client', p_client, 'mode', p_mode, 'frequence', p_frequence,
                             'jour', p_jour, 'forfait', p_forfait, 'taux_horaire', p_taux_horaire,
                             'delai', p_delai, 'couverture', to_jsonb(p_couverture)));
  return jsonb_build_object('id', v_id);
end;
$function$;

commit;
