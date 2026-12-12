-- Le client d'une vente se corrige au crayon, sans jamais toucher l'émetteur.
--
-- Constat (pilote du 12 décembre 2026, facture de vente) : sur une vente, la fiche nomme le CLIENT
-- que la lecture a lu (`dossier.client`), et aucune porte ne le corrigeait. La ligne « Émetteur »
-- n'avait pas de crayon, et corriger l'émetteur aurait écrit le nom du client à la place de celui
-- de la société.
--
-- Désormais :
--   - `app.nom_de_partie_saisi` : la saisie d'un nom de partie (blancs resserrés, nom non vide,
--     borne de 200), une seule fois pour l'émetteur et le client ;
--   - `app.champ_client_lu` : le champ lu qui nomme le client (`ref.grille_parties`, nature
--     `nom`, rôle `client`) dans la dernière lecture. La fiche le lit par elle (`capture.ts`) ;
--   - `app.client_dit` : le dernier nom de client donné par une personne ;
--   - la porte `capture_precision_persist` accepte le champ `client`, audité comme `issuer`.
-- Additif : trois fonctions, une branche de la porte. La porte reprend la définition COURANTE,
-- celle de `20261231665140`.

create or replace function app.nom_de_partie_saisi(p_valeur text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_nom text := btrim(regexp_replace(coalesce(p_valeur, ''), '\s+', ' ', 'g'));
begin
  if v_nom = '' then
    raise exception 'refus.precision.nom_vide' using errcode = 'check_violation';
  end if;
  -- Borne technique d'une saisie (pas une règle métier) : un nom de société
  -- tient sur une ligne de journal.
  if length(v_nom) > 200 then
    raise exception '%', app.refus_avec_valeurs('refus.precision.nom_trop_long', 'max', '200')
      using errcode = 'check_violation';
  end if;
  return v_nom;
end
$$;
revoke all on function app.nom_de_partie_saisi(text) from public, anon;
grant execute on function app.nom_de_partie_saisi(text) to authenticated;

comment on function app.nom_de_partie_saisi(text) is
  'Un nom de partie saisi à la main (émetteur, client) : blancs resserrés, refusé vide ou '
  'au-delà de 200 caractères.';

create or replace function app.champ_client_lu(p_piece uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.id
    from capture.champs_lus l
    join capture.pieces p on p.id = l.piece_id
    join identity.organizations o on o.id = p.tenant_id
    join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
    join ref.grille_parties gp
      on gp.pack_version_id = jp.id and gp.grille_code = l.grille_code
     and gp.champ_code = l.champ_code and gp.nature = 'nom'
     and gp.valid_from <= current_date and (gp.valid_to is null or gp.valid_to >= current_date)
    join ref.grille_champs gc on gc.id = l.grille_champ_id and gc.role = 'client'
   where l.piece_id = p_piece and l.rang is null and nullif(btrim(l.valeur), '') is not null
     and l.lecture_id = (select x.lecture_id from capture.champs_lus x
                          where x.piece_id = p_piece
                          order by x.created_at desc, x.lecture_id limit 1)
   limit 1
$$;
revoke all on function app.champ_client_lu(uuid) from public, anon;
grant execute on function app.champ_client_lu(uuid) to authenticated;

comment on function app.champ_client_lu(uuid) is
  'Le champ lu (`capture.champs_lus.id`) qui nomme le client dans la dernière lecture de la '
  'pièce, ou NULL. Ne rend qu''un identifiant : qui le lit passe par le droit de lecture de '
  '`capture.champs_lus`.';

create or replace function app.client_dit(p_piece uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select q.valeur from capture.precisions q
   where q.piece_id = p_piece and q.champ = 'client'
   order by q.decided_at desc
   limit 1
$$;
revoke all on function app.client_dit(uuid) from public, anon;
grant execute on function app.client_dit(uuid) to authenticated;

comment on function app.client_dit(uuid) is
  'Le dernier nom de client donné par une personne (précision `client`), ou NULL. La lecture '
  'n''est jamais modifiée, et l''émetteur non plus.';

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
    v_nom := app.nom_de_partie_saisi(p_valeur);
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
  elsif p_champ = 'client' then
    -- Le nom du CLIENT d'une vente, tel que la personne le lit sur sa pièce (12 décembre
    -- 2026) : sur une vente, l'émetteur est la société elle-même, et le nom que la fiche
    -- montre est celui du client. Il ne s'écrit JAMAIS dans `issuer` : c'est une précision
    -- à part, les mêmes bornes que le nom de l'émetteur, la même règle de « C'est juste ».
    v_nom := app.nom_de_partie_saisi(p_valeur);
    v_lu := coalesce(app.client_dit(p_piece),
                     (select l.valeur from capture.champs_lus l
                       where l.id = app.champ_client_lu(p_piece)));
    if app.client_dit(p_piece) is not distinct from v_nom then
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
                  when p_champ in ('issuer', 'client') or app.est_un_champ_de_lecture(p_champ)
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
  'sa date, le nom de son émetteur, le nom du client d''une vente ou une valeur lue. Une entrée NOUVELLE à côté de '
  'l''extraction, qui reste immuable (R7). Une pièce engagée ne se précise plus.';
