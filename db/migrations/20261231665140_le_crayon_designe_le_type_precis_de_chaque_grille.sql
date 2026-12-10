-- Le crayon désigne le type PRÉCIS : chaque grille qui a son écran se choisit.
--
-- Constat (dirigeant, 9 décembre 2026, 23 h 35 : « fais les 10 types qui n'ont pas de titre ») :
-- un chèque, un ticket TPE, une déclaration en douane (import ou export), un document de
-- dédouanement, une quittance de la recette des finances, un récépissé CNSS, une vignette et un
-- contrat d'acquisition d'immobilisation n'impriment pas de titre qui les distingue. Le moteur ne
-- devine pas (même titre « Déclaration en douane » pour les deux sens). Et le crayon ne proposait
-- que les 24 types de `ref.document_types` : « Justificatif de paiement » couvre chèque, virement,
-- traite… La personne ne pouvait pas dire « c'est un chèque ».
--
-- Désormais :
--   - `ref.grille_ecran.type_au_crayon` : le type de document sous lequel le crayon propose la
--     grille, donc son dossier (`ref.document_types.dossier`). Celui de la grille
--     (`ref.grilles.document_type`) ; pour les grilles qui n'en ont pas, celui de leur dossier
--     naturel ci-dessous. Nul pour la grille réservée (famille `non_reconnu`) ;
--   - la porte `capture_precision_persist` accepte le champ `grille` : la grille doit être proposée,
--     et le type de la pièce suit par la porte du type (mêmes refus) ;
--   - la vue de la pièce dit l'écran de la grille choisie (dépôt `capture`).
-- Additif : une colonne, une branche de la porte.

alter table ref.grille_ecran
  add column type_au_crayon text references ref.document_types(code);

comment on column ref.grille_ecran.type_au_crayon is
  'Le type de document sous lequel le crayon propose la grille (donc son dossier). Nul : la grille ne se choisit pas (grille réservée de la pièce non reconnue).';

update ref.grille_ecran e
   set type_au_crayon = g.document_type
  from ref.grilles g
 where g.code = e.grille_code
   and g.pack_version_id = e.pack_version_id
   and g.document_type is not null
   and e.famille <> 'non_reconnu';

-- Les grilles sans type de document : le dossier où la pièce se range naturellement.
update ref.grille_ecran e
   set type_au_crayon = v.type
  from (values
    ('arrete_taxation_office', 'document_fiscal_social'),
    ('attestation_exoneration_non_retenue', 'document_fiscal_social'),
    ('attestation_situation_fiscale', 'document_fiscal_social'),
    ('attestation_suspension_tva', 'document_fiscal_social'),
    ('avis_verification', 'document_fiscal_social'),
    ('notification_resultats_verification', 'document_fiscal_social'),
    ('quittance_paiement', 'document_fiscal_social'),
    ('echeancier_leasing', 'autre_document'),
    ('tableau_amortissement_emprunt', 'autre_document')
  ) as v(grille, type)
 where e.grille_code = v.grille
   and e.type_au_crayon is null;

do $$
declare v_manque text; v_non_propose text;
begin
  select string_agg(distinct grille_code, ', ') into v_manque
    from ref.grille_ecran
   where famille <> 'non_reconnu' and type_au_crayon is null;
  if v_manque is not null then
    raise exception 'grilles sans type au crayon : %', v_manque;
  end if;
  select string_agg(distinct e.type_au_crayon, ', ') into v_non_propose
    from ref.grille_ecran e
    join ref.document_types d on d.code = e.type_au_crayon
   where not (d.propose_a_la_capture or d.propose_en_correction);
  if v_non_propose is not null then
    raise exception 'types au crayon que la porte refuserait : %', v_non_propose;
  end if;
end $$;

-- La porte reprend la définition COURANTE, celle de `20261231665050` (« C'est juste » : le nom
-- lu, redit, s'inscrit), et n'y ajoute que la branche `grille`.
CREATE OR REPLACE FUNCTION public.capture_precision_persist(p_piece uuid, p_champ text, p_valeur text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_status text;
  v_avant  text;
  v_statut text;
  v_id uuid;
  v_date date;
  v_nom  text;
  v_lu   text;
  v_champ text := p_champ;
  v_type  text;
begin
  select tenant_id, status, document_kind, document_kind_statut
    into v_tenant, v_status, v_avant, v_statut
    from capture.pieces where id = p_piece;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if v_status not in ('capturee', 'lue', 'retournee') then
    raise exception 'refus.precision.engagee'
      using errcode = 'check_violation';
  end if;

  if p_champ = 'document_kind' then
    -- Ce qui se choisit à la photo se choisit aussi après, et derrière les
    -- deux portes, les types précis (planche 3).
    if not exists (select 1 from ref.document_types d
                    where d.code = p_valeur
                      and (d.propose_a_la_capture or d.propose_en_correction)) then
      raise exception '%', app.refus_avec_valeurs('refus.precision.type_non_propose', 'type', (p_valeur)::text) using errcode = 'check_violation';
    end if;
    -- Le sens (un type qui porte une écriture) est l'acte du cabinet quand il
    -- tient les livres : la PME ne le pose pas, et ne défait pas celui qu'une
    -- personne a établi.
    if app.livres_tenus_par_le_cabinet(v_tenant)
       and not app.prepare_le_dossier(v_tenant)
       and (exists (select 1 from ref.document_types d
                     where d.code = p_valeur and d.porte_ecriture)
            or (v_statut = 'confirme'
                and exists (select 1 from ref.document_types d
                             where d.code = v_avant and d.porte_ecriture))) then
      raise exception 'refus.sens.reserve_au_cabinet'
        using errcode = '42501', hint = 'sens.cabinet';
    end if;
  elsif p_champ = 'sens' then
    -- Le côté d'une pièce que son type ne fixe pas (un avoir, un bon de
    -- livraison : `dossier_si_vente`). Toucher « Ventes » puis « Avoir », c'est
    -- dire « un avoir sur vente » : le type seul le perdait, et la pièce
    -- retombait du côté lu (22 novembre 2026).
    if p_valeur not in ('facture_achat', 'facture_vente') then
      raise exception '%', app.refus_avec_valeurs('refus.precision.sens_inconnu', 'sens', (p_valeur)::text)
        using errcode = 'check_violation';
    end if;
    if not exists (select 1 from ref.document_types d
                    where d.code = v_avant and d.dossier_si_vente is not null) then
      raise exception 'refus.precision.sens_sans_objet' using errcode = 'check_violation';
    end if;
    -- Quand le cabinet tient les livres, le choix de la PME est une
    -- PROPOSITION : il s'inscrit « à confirmer », le comptable le valide ou le
    -- corrige, et rien ne bloque (décision du dirigeant, 22 novembre 2026).
    if app.livres_tenus_par_le_cabinet(v_tenant) and not app.prepare_le_dossier(v_tenant) then
      -- La PME ne défait pas le côté que le comptable a établi.
      if exists (select 1 from capture.precisions q
                  where q.piece_id = p_piece and q.champ = 'sens') then
        raise exception 'refus.sens.reserve_au_cabinet'
          using errcode = '42501', hint = 'sens.cabinet';
      end if;
      v_champ := 'sens_propose';
    end if;
  elsif p_champ = 'document_date' then
    -- Une date qui n'est pas une date lève ici, et non trois écrans plus loin.
    begin
      v_date := p_valeur::date;
    exception when others then
      raise exception '%', app.refus_avec_valeurs('refus.precision.date_illisible', 'date', (p_valeur)::text) using errcode = 'check_violation';
    end;
    -- Une facture dans un exercice qui n'a pas commencé disparaît de toutes
    -- les déclarations sans rien signaler. Le doigt qui ripe est courant.
    if v_date > current_date then
      raise exception '%', app.refus_avec_valeurs('refus.precision.date_a_venir', 'date', (p_valeur)::text)
        using errcode = 'check_violation';
    end if;
  elsif p_champ = 'issuer' then
    -- Le nom de l'émetteur, tel que la personne le lit sur sa pièce : le
    -- logo lu « MITEK » quand la facture imprime « MyTek ». Les blancs se
    -- resserrent ; un nom vide n'est pas un nom.
    v_nom := btrim(regexp_replace(coalesce(p_valeur, ''), '\s+', ' ', 'g'));
    if v_nom = '' then
      raise exception 'refus.precision.nom_vide' using errcode = 'check_violation';
    end if;
    -- Borne technique d'une saisie (pas une règle métier) : un nom de société
    -- tient sur une ligne de journal.
    if length(v_nom) > 200 then
      raise exception '%', app.refus_avec_valeurs('refus.precision.nom_trop_long', 'max', '200')
        using errcode = 'check_violation';
    end if;
    -- Ce qui était retenu avant : la dernière correction, sinon la lecture.
    v_lu := coalesce(app.emetteur_dit(p_piece),
                     (select x.payload ->> 'issuer' from capture.extractions x
                       where x.piece_id = p_piece order by x.created_at desc limit 1));
    -- Redire le nom LU, quand personne ne l'a encore dit, c'est « C'est juste » : la personne
    -- confirme la lecture, et cela s'inscrit (9 décembre 2026). Redire le nom déjà DIT par une
    -- personne n'écrit rien : la pièce ne change pas.
    if app.emetteur_dit(p_piece) is not distinct from v_nom then
      return jsonb_build_object('id', null, 'piece_id', p_piece, 'champ', p_champ,
                                'valeur', v_nom);
    end if;
  elsif p_champ = 'grille' then
    -- Le type PRÉCIS choisi au crayon (9 décembre 2026) : une grille que l'écran
    -- du dossier propose (`ref.grille_ecran.type_au_crayon`). Un chèque, une
    -- déclaration en douane, une vignette n'ont pas de titre qui les distingue :
    -- la personne les désigne. Le type de la pièce suit, par la même porte que
    -- le type (`document_kind`) : mêmes refus, même sens réservé au cabinet.
    select e.type_au_crayon into v_type
      from ref.grille_ecran e
      join identity.organizations o on o.id = v_tenant
      join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
                                    and jp.id = e.pack_version_id
     where e.grille_code = p_valeur
       and e.type_au_crayon is not null
       and e.valid_from <= current_date
       and (e.valid_to is null or e.valid_to >= current_date)
     order by jp.effective_from desc
     limit 1;
    if v_type is null then
      raise exception '%', app.refus_avec_valeurs('refus.precision.grille_non_proposee', 'grille', (p_valeur)::text) using errcode = 'check_violation';
    end if;
    if v_type is distinct from v_avant then
      perform public.capture_precision_persist(p_piece, 'document_kind', v_type);
    end if;
  elsif app.est_un_champ_de_lecture(p_champ) then
    -- Un montant ou un mot de la facture, tel que la personne le lit sur sa
    -- pièce : la base borne la saisie (devise, décimales), le moteur rejuge.
    v_nom := app.precision_de_lecture(p_piece, p_champ, p_valeur);
    v_lu := app.precision_avant(p_piece, p_champ);
    if app.precision_dite(p_piece, p_champ) is not distinct from v_nom then
      -- Redire la même valeur n'écrit rien : la pièce ne change pas.
      return jsonb_build_object('id', null, 'piece_id', p_piece, 'champ', p_champ,
                                'valeur', v_nom);
    end if;
  else
    raise exception '%', app.refus_avec_valeurs('refus.precision.champ', 'champ', (p_champ)::text) using errcode = 'check_violation';
  end if;

  insert into capture.precisions (tenant_id, piece_id, champ, valeur)
  values (v_tenant, p_piece, v_champ, coalesce(v_nom, p_valeur))
  returning id into v_id;

  -- La personne a tranché : la pièce porte le type, confirmé, et c'est ce que
  -- le verrou R2 attend avant toute écriture. Une date précisée ne touche pas
  -- au type.
  if p_champ = 'document_kind' then
    update capture.pieces
       set document_kind = p_valeur,
           document_kind_statut = 'confirme',
           updated_at = now()
     where id = p_piece;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.precisee', 'capture', 'precisions', v_id,
          jsonb_build_object('piece_id', p_piece, 'champ', v_champ,
                             'valeur', coalesce(v_nom, p_valeur))
          || case when p_champ = 'document_kind'
                  then jsonb_build_object('avant', v_avant)
                  when p_champ = 'issuer' or app.est_un_champ_de_lecture(p_champ)
                  then jsonb_build_object('avant', v_lu) else '{}'::jsonb end);

  return jsonb_build_object('id', v_id, 'piece_id', p_piece, 'champ', v_champ,
                            'valeur', coalesce(v_nom, p_valeur));
end
$function$
;

comment on function public.capture_precision_persist(uuid, text, text) is
  'Ce que la personne tranche ou corrige : le type de la pièce (parmi ceux que '
  'le référentiel propose au choix ou en correction), son type PRÉCIS (une grille '
  'que le crayon propose, `grille_ecran.type_au_crayon` ; le type suit), le côté d''un avoir, '
  'sa date, le nom de son émetteur ou une valeur lue. Une entrée NOUVELLE à côté de '
  'l''extraction, qui reste immuable (R7). Une pièce engagée ne se précise plus.';
