-- « C'est juste » : la personne confirme ce que la lecture a lu, et cela s'inscrit.
--
-- ================================================================== POURQUOI
--
-- Décision du dirigeant (9 décembre 2026) : une case « À vérifier » se règle d'un seul geste,
-- le crayon. Valeur gardée : « C'est juste ». Valeur changée : « Enregistrer la correction ».
-- Une confirmation est une PRÉCISION comme une autre (même table, même porte, même journal,
-- R7) dont la valeur est celle que la lecture avait lue : pas de table de plus, pas de doublon.
--
-- Deux changements :
--
--   1. la porte `capture_precision_persist` inscrit le nom de l'émetteur redit tel qu'il a été
--      lu, quand personne ne l'a encore dit. Elle l'ignorait (« la pièce ne change pas »), et la
--      case restait « À vérifier » sans recours. Les montants et les mots de la facture
--      s'inscrivaient déjà : leur garde compare à la dernière valeur DITE, pas à la lecture ;
--   2. `app.precision_confirme_la_lecture` dit si une précision redit la valeur lue : l'écran
--      l'affiche « Confirmé par vous », et non « Corrigé ».
--
-- _Gardé par_ apps/api/src/c-est-juste-confirme-la-lecture.test.ts.

begin;

-- --- 1. La porte : le nom lu, redit, s'inscrit ----------------------------------------------------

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
$function$;

-- --- 2. Une précision qui redit la lecture ----------------------------------------------------------

create or replace function app.precision_confirme_la_lecture(p_precision uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  -- La valeur lue au même chemin, dans la lecture que la précision accompagne. Un montant se
  -- compare en nombre (« 237.5 » et « 237.500 » sont la même valeur) ; un mot, tel quel.
  select case
           when q.valeur ~ '^-?[0-9]+(\.[0-9]+)?$' and lu ~ '^-?[0-9]+(\.[0-9]+)?$'
             then q.valeur::numeric = lu::numeric
           else q.valeur = lu
         end
    from capture.precisions q
    cross join lateral (
      select x.payload #>> app.chemin_de_lecture(q.champ) as lu
        from capture.extractions x
       where x.piece_id = q.piece_id
       order by x.created_at desc
       limit 1) l
   where q.id = p_precision
     and lu is not null
$$;
revoke all on function app.precision_confirme_la_lecture(uuid) from public, anon;
grant execute on function app.precision_confirme_la_lecture(uuid) to authenticated;

comment on function app.precision_confirme_la_lecture(uuid) is
  'Vrai quand une précision redit la valeur que la lecture avait lue (« C''est juste ») : une '
  'confirmation, pas une correction. Nul quand rien n''avait été lu à ce chemin.';

commit;
