-- Le comptable règle un doute de lecture depuis la revue (14 décembre 2026, maquette validée).
--
-- Constat : la revue d'une pièce montre « À vérifier · n », mais le comptable ne pouvait ni
-- confirmer ni corriger la valeur douteuse : la porte du crayon (`capture_precision_persist`)
-- n'admet que les membres de la société. Il devait retourner la pièce au client pour une date à
-- demi effacée qu'il lisait très bien.
--
-- Règle : sur une pièce qu'il prépare, le comptable « Confirme » la valeur lue (la même valeur,
-- inscrite à son nom) ou la « Corrige ». C'est une précision (R7), datée, auditée « par le
-- cabinet » ; le moteur rejuge la pièce, l'écran répète. Les bornes sont celles du crayon de la
-- PME, écrites une fois.
--
-- Ce que ce fichier pose :
--   1. `app.jour_de_precision` : une date de pièce saisie, lisible et pas à venir.
--   2. `app.emetteur_avant` : le nom d'émetteur retenu avant une précision.
--   3. `capture_precision_persist` reprise À L'IDENTIQUE de 20261231668050, sauf ces deux appels.
--   4. La porte `public.piece_lecture_par_le_cabinet`.

begin;

-- --- 1. La date d'une pièce, telle qu'une personne la saisit ------------------------------------

create or replace function app.jour_de_precision(p_valeur text)
returns date
language plpgsql
stable
set search_path = ''
as $$
declare
  v_date date;
begin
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
  return v_date;
end
$$;
revoke all on function app.jour_de_precision(text) from public, anon;
grant execute on function app.jour_de_precision(text) to authenticated;

-- --- 2. Le nom d'émetteur retenu : la dernière précision, sinon la lecture ----------------------

-- Invoker, comme `app.emetteur_dit` : appelée seule, elle ne lit que ce que la RLS montre à
-- l'appelant ; les deux portes du crayon, elles-mêmes definer, l'appellent après leurs contrôles.
create or replace function app.emetteur_avant(p_piece uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(app.emetteur_dit(p_piece),
                  (select x.payload ->> 'issuer' from capture.extractions x
                    where x.piece_id = p_piece order by x.created_at desc limit 1))
$$;
revoke all on function app.emetteur_avant(uuid) from public, anon;
grant execute on function app.emetteur_avant(uuid) to authenticated;

-- --- 3. La porte du crayon, inchangée hors des deux appels --------------------------------------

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
    v_date := app.jour_de_precision(p_valeur);
  elsif p_champ = 'issuer' then
    -- Le nom de l'émetteur, tel que la personne le lit sur sa pièce : le
    -- logo lu « MITEK » quand la facture imprime « MyTek ». Les blancs se
    -- resserrent ; un nom vide n'est pas un nom.
    v_nom := app.nom_de_partie_saisi(p_valeur);
    -- Ce qui était retenu avant : la dernière correction, sinon la lecture.
    v_lu := app.emetteur_avant(p_piece);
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

-- --- 4. La porte du comptable -------------------------------------------------------------------

/*
 * Confirme ou corrige un champ lu d'une pièce que le comptable prépare : la date, l'émetteur, un
 * montant du pied, un droit, une ligne. La même valeur que la lecture, c'est « Confirmer » ; une
 * autre, « Corriger ». Redire la valeur déjà dite n'écrit rien. Une pièce engagée (écriture
 * inscrite) ne se précise plus.
 */
create or replace function public.piece_lecture_par_le_cabinet(
  p_piece uuid, p_champ text, p_valeur text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_vis    app.vis_t;
  v_status text;
  v_nom    text;
  v_lu     text;
  v_id     uuid;
begin
  select tenant_id, vis, status into v_tenant, v_vis, v_status
    from capture.pieces where id = p_piece for update;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.prepare_le_dossier(v_tenant) then
    raise exception 'refus.supervision.reservee'
      using errcode = '42501', hint = 'supervision.role';
  end if;
  if v_vis <> 'partage'::app.vis_t then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;
  if v_status not in ('capturee', 'lue', 'retournee') then
    raise exception 'refus.precision.engagee' using errcode = 'check_violation';
  end if;

  if p_champ = 'document_date' then
    v_nom := app.jour_de_precision(p_valeur)::text;
    v_lu := (select q.valeur from capture.precisions q
              where q.piece_id = p_piece and q.champ = 'document_date'
              order by q.decided_at desc limit 1);
    if v_lu is not distinct from v_nom then
      return jsonb_build_object('id', null, 'piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom);
    end if;
    v_lu := coalesce(v_lu, (select x.payload ->> 'document_date' from capture.extractions x
                             where x.piece_id = p_piece order by x.created_at desc limit 1));
  elsif p_champ = 'issuer' then
    v_nom := app.nom_de_partie_saisi(p_valeur);
    if app.emetteur_dit(p_piece) is not distinct from v_nom then
      return jsonb_build_object('id', null, 'piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom);
    end if;
    v_lu := app.emetteur_avant(p_piece);
  elsif app.est_un_champ_de_lecture(p_champ) then
    v_nom := app.precision_de_lecture(p_piece, p_champ, p_valeur);
    if app.precision_dite(p_piece, p_champ) is not distinct from v_nom then
      return jsonb_build_object('id', null, 'piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom);
    end if;
    v_lu := app.precision_avant(p_piece, p_champ);
  else
    raise exception '%', app.refus_avec_valeurs('refus.precision.champ', 'champ', (p_champ)::text) using errcode = 'check_violation';
  end if;

  insert into capture.precisions (tenant_id, piece_id, champ, valeur)
  values (v_tenant, p_piece, p_champ, v_nom)
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.precisee', 'capture', 'precisions', v_id,
          jsonb_build_object('piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom,
                             'avant', v_lu, 'par_le_cabinet', true));

  return jsonb_build_object('id', v_id, 'piece_id', p_piece, 'champ', p_champ, 'valeur', v_nom);
end
$$;

comment on function public.piece_lecture_par_le_cabinet(uuid, text, text) is
  'Le comptable qui prépare le dossier confirme ou corrige un champ lu (date, émetteur, montant, '
  'ligne) : une précision à son nom, auditée par_le_cabinet. Mêmes bornes que le crayon de la PME.';

revoke all on function public.piece_lecture_par_le_cabinet(uuid, text, text) from public, anon;
grant execute on function public.piece_lecture_par_le_cabinet(uuid, text, text) to authenticated;

commit;
