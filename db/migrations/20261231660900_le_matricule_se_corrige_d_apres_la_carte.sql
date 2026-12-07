-- Le matricule fiscal se corrige d'après la carte d'identification fiscale, sur un geste
-- confirmé, et jamais en silence (« Régime d'imposition », 7 décembre 2026).
--
-- CE QUI MANQUAIT. Le matricule inscrit à l'inscription ne se change plus
-- (`organisation_definir`, 20261227100000 : `refus.organisation.matricule_fige`). Une faute de
-- frappe à l'inscription restait donc pour toujours, même quand la carte lue sur l'écran
-- « Régime d'imposition » montre le bon matricule. Le cabinet seul pouvait le changer
-- (`cabinet_modifier_dossier`, 20261208093000), tant qu'aucune pièce n'était reçue.
--
-- CE QUE POSE CETTE MIGRATION.
--
--   1. `app.matricule_fige_par_les_pieces(p_org)` : la société a-t-elle déjà reçu une pièce,
--      la carte d'identification fiscale mise à part ? La carte lue est rangée dans la
--      bibliothèque comme une pièce (`pme.fiche`) ; elle prouve le matricule, elle ne le
--      porte pas en écriture : la compter figerait le matricule au moment même où elle le
--      corrige. Lue au-dessus des politiques : un dirigeant ne voit pas les pièces privées
--      de ses collaborateurs, et elles figent quand même.
--   2. `public.organisation_corriger_matricule(p_org, p_matricule, p_piece)` : la porte.
--      - le dirigeant de la société (ou l'expert d'une comptabilité, pour la sienne — les
--        rôles de `organisation_definir`) corrige tant que la société n'a reçu aucune pièce ;
--        après, `refus.organisation.matricule_par_le_cabinet` : la correction passe par sa
--        comptabilité ;
--      - l'expert d'une comptabilité qui tient le mandat actif de la société passe par la
--        règle du cabinet, telle quelle : `cabinet_modifier_dossier` (figé dès la première
--        pièce, doublon refusé, avant/après journalisés) ;
--      - le format se vérifie par `identifiant_verifier` ; la lettre de contrôle par la règle
--        du pack (`app.lettre_de_controle_du_matricule`) : `bloque` refuse
--        (`refus.identifiant.lettre_de_controle`), `avertit` passe et le dit
--        (`avertissement = 'lettre'`) ;
--      - le doublon est refusé par le déclencheur `identity.un_matricule_une_societe` ;
--      - `p_piece`, la carte qui fonde la correction, doit être une pièce de la société
--        (`refus.organisation.carte_inconnue`) ; elle entre au journal avec l'avant et l'après.
--      Un matricule déjà inscrit à l'identique ne change rien et n'écrit rien.
--      La porte appartient au portier (R6) : elle écrit sous les politiques de son appelant.
--
-- REJEU (R11) : `create or replace`, aucune donnée de référence écrite, rien n'est daté.

begin;

create or replace function app.matricule_fige_par_les_pieces(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from capture.pieces p
     where p.tenant_id = p_org
       and p.document_kind is distinct from 'carte_identification_fiscale'
  )
$$;

comment on function app.matricule_fige_par_les_pieces(uuid) is
  'Vrai si la société a reçu une pièce autre que sa carte d''identification fiscale : son dirigeant ne corrige plus le matricule.';

revoke all on function app.matricule_fige_par_les_pieces(uuid) from public, anon, authenticated;
grant execute on function app.matricule_fige_par_les_pieces(uuid) to portier;

-- Une pièce de cette société ? Lue au-dessus des politiques, comme la règle ci-dessus : la carte
-- d'un dirigeant reste `personnel`, et l'expert qui corrige ne la voit pas.
create or replace function app.piece_de_l_organisation(p_org uuid, p_piece uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from capture.pieces p where p.id = p_piece and p.tenant_id = p_org)
$$;

revoke all on function app.piece_de_l_organisation(uuid, uuid) from public, anon, authenticated;
grant execute on function app.piece_de_l_organisation(uuid, uuid) to portier;

-- La porte lit la lettre de contrôle du pack (révoquée à `public` à sa création).
grant execute on function app.lettre_de_controle_du_matricule(text, text) to portier;

create or replace function public.organisation_corriger_matricule(
  p_org uuid, p_matricule text, p_piece uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mf      text := upper(nullif(btrim(coalesce(p_matricule, '')), ''));
  v_org     record;
  v_cabinet uuid;
  v_refus   text;
  v_lettre  record;
  v_avert   text;
begin
  select o.id, o.name, o.legal_id, o.jurisdiction, o.adresse into v_org
    from identity.organizations o
   where o.id = p_org and o.archived_at is null;
  if v_org.id is null then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  if not app.has_org_role(p_org, array['dirigeant', 'expert']) then
    select e.cabinet_org_id into v_cabinet
      from identity.engagements e
     where e.pme_org_id = p_org and e.status = 'actif'
       and app.has_org_role(e.cabinet_org_id, array['expert'])
     order by e.cabinet_org_id
     limit 1;
    if v_cabinet is null then
      raise exception 'refus.introuvable.organisation' using errcode = '42501';
    end if;
  end if;

  if v_mf is null then
    raise exception 'refus.dossier.matricule_requis' using errcode = '22023';
  end if;
  v_refus := public.identifiant_verifier(v_org.jurisdiction, 'matricule_fiscal', v_mf);
  if v_refus is not null then
    raise exception '%', v_refus using errcode = '22023';
  end if;
  select * into v_lettre from app.lettre_de_controle_du_matricule(v_org.jurisdiction, v_mf);
  if v_lettre.attendue is not null and v_lettre.attendue is distinct from v_lettre.lue then
    if v_lettre.effet = 'bloque' then
      raise exception 'refus.identifiant.lettre_de_controle' using errcode = '22023';
    end if;
    v_avert := 'lettre';
  end if;
  if p_piece is not null and not app.piece_de_l_organisation(p_org, p_piece) then
    raise exception 'refus.organisation.carte_inconnue' using errcode = '22023';
  end if;

  -- Le même matricule : rien ne change, rien ne s'écrit.
  if v_mf = upper(btrim(coalesce(v_org.legal_id, ''))) then
    return jsonb_build_object('id', p_org, 'legalId', v_mf, 'avant', v_org.legal_id,
                              'change', false, 'avertissement', v_avert);
  end if;

  if v_cabinet is null then
    if app.matricule_fige_par_les_pieces(p_org) then
      raise exception 'refus.organisation.matricule_par_le_cabinet' using errcode = '22023';
    end if;
    update identity.organizations set legal_id = v_mf where id = p_org;
  else
    -- La règle du cabinet, telle quelle : figé dès la première pièce, doublon refusé.
    perform public.cabinet_modifier_dossier(v_cabinet, p_org, v_org.name, v_mf, v_org.adresse);
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_org, auth.uid(), 'organisation.matricule_corrige', 'identity', 'organizations', p_org,
          jsonb_build_object('avant', v_org.legal_id, 'apres', v_mf, 'piece_id', p_piece,
                             'cabinet', v_cabinet, 'avertissement', v_avert));

  return jsonb_build_object('id', p_org, 'legalId', v_mf, 'avant', v_org.legal_id,
                            'change', true, 'avertissement', v_avert);
end
$$;

comment on function public.organisation_corriger_matricule(uuid, text, uuid) is
  'Corrige le matricule fiscal d''après la carte lue : le dirigeant tant qu''aucune pièce n''est reçue, l''expert mandaté par la règle du cabinet. Journalisé avec la carte.';

alter function public.organisation_corriger_matricule(uuid, text, uuid) owner to portier;
revoke all on function public.organisation_corriger_matricule(uuid, text, uuid) from public, anon;
grant execute on function public.organisation_corriger_matricule(uuid, text, uuid) to authenticated;

commit;
