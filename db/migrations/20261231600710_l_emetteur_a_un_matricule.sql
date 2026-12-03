-- L'émetteur des factures Malica a un matricule fiscal (G-03, recette de la tour du 3 décembre 2026).
--
-- Le matricule de l'émetteur est une mention obligatoire de la facture. `plateforme.emetteur_designer`
-- acceptait une société sans matricule, et aucune porte d'émission ne relit l'émetteur : la facture
-- naissait, et son en-tête (`facturation.entete_de_facture`) l'imprimait sans matricule (preuve en
-- transaction annulée : /home/claude/qa/G/g03-preuve-emission.sql).
--
-- La règle tient à UN endroit, la désignation : une société sans matricule (absent ou blanc) n'est pas
-- désignée — `refus.facturation.emetteur_sans_matricule`. Le reste de la fonction est inchangé
-- (20261110090200, puis 20261231398197 pour le jour de la plateforme).
--
-- Gardé par apps/api/src/l-emetteur-a-un-matricule.test.ts.

begin;

create or replace function plateforme.emetteur_designer(p_organisation uuid, p_valide_des date, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  p_motif := nullif(btrim(coalesce(p_motif, '')), '');
  if p_motif is null then
    raise exception 'refus.motif.a_dire' using errcode = 'check_violation';
  end if;
  if p_valide_des is null or p_valide_des < (select plateforme.jour_de_la_plateforme()) then
    raise exception 'refus.facturation.emetteur_futur'
      using errcode = 'check_violation';
  end if;
  if not exists (select 1 from identity.organizations o
                  where o.id = p_organisation and o.archived_at is null) then
    raise exception 'refus.introuvable.organisation' using errcode = 'no_data_found';
  end if;
  if not exists (select 1 from identity.organizations o
                  where o.id = p_organisation and btrim(coalesce(o.legal_id, '')) <> '') then
    raise exception 'refus.facturation.emetteur_sans_matricule' using errcode = 'check_violation';
  end if;
  if exists (select 1 from facturation.emetteurs e
              where e.organisation_id = p_organisation and e.valide_des = p_valide_des) then
    raise exception 'refus.facturation.emetteur_deja'
      using errcode = 'check_violation';
  end if;

  insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
  values (p_organisation, p_valide_des, auth.uid())
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_organisation, auth.uid(), 'emetteur.designe', 'facturation', 'emetteurs', v_id,
          jsonb_build_object('valide_des', p_valide_des, 'motif', p_motif));

  return jsonb_build_object('emetteur_id', v_id, 'organisation_id', p_organisation,
                            'valide_des', p_valide_des);
end
$function$;

commit;
