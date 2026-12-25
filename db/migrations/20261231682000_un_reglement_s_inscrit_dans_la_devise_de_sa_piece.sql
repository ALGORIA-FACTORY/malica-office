-- ======================================================================
--  Un règlement s'inscrit dans la devise de sa pièce (25 décembre 2026).
--
--  Corriger le règlement d'une facture en euros était refusé (« dépasse ce qui reste à payer »),
--  et un acompte y passait dix fois trop grand : l'écran lisait les décimales du paramétrage
--  (trois pour le dinar) au lieu de celles de la devise de la pièce (deux pour l'euro). La base
--  ne comparait jamais la devise d'un règlement à celle de la pièce, et additionnait les deux.
--
--  1. `app.devise_de_la_piece` : la devise dans laquelle le total de la pièce est compté.
--  2. `app.reglements_vivants` rend la devise de chaque règlement.
--  3. `capture.un_reglement_dit_vrai` : sans montant dit, la devise est celle de la pièce ; un
--     montant dans une autre devise se refuse ; un règlement vivant dans une autre devise se
--     corrige avant qu'un nouveau s'inscrive ; une correction qui n'augmente pas le règlement
--     passe même si le total a été relu plus bas ; deux virements de références différentes ne
--     sont pas un double. Corps repris de 20261230090000.
--  4. `public.paiement_corriger` reçoit la devise. Corps repris de 20261231674101 ; le paramètre
--     est facultatif : l'application d'avant continue de corriger.
--
--  Aucun règlement déjà inscrit n'est modifié (R7). R4 : devises et décimales viennent de
--  `ref.devises`.
-- ======================================================================

begin;

-- --- 1. La devise de la pièce -------------------------------------------------------------------

create or replace function app.devise_de_la_piece(p_piece uuid)
returns text
language sql
stable
set search_path = ''
as $$
  -- Celle que la dernière analyse de la dernière lecture a retenue : c'est l'unité du total
  -- (`capture.ttc_mineur`). À défaut, celle qu'une personne a dite, puis la lue, puis celle du
  -- dossier : l'ordre de `app.precision_de_lecture`.
  select coalesce(
           (select a.normalisation ->> 'devise' from capture.analyses a
             where a.extraction_id = x.id order by a.created_at desc limit 1),
           app.precision_dite(p.id, 'currency'),
           (select d.code from ref.devises d where d.code = upper(x.devise)),
           o.currency)
    from capture.pieces p
    join identity.organizations o on o.id = p.tenant_id
    left join lateral (
      select e.id, e.payload ->> 'currency' as devise
        from capture.extractions e
       where e.piece_id = p.id
       order by e.created_at desc
       limit 1
    ) x on true
   where p.id = p_piece
$$;

comment on function app.devise_de_la_piece(uuid) is
  'La devise dans laquelle le total de la pièce est compté : celle de sa dernière analyse, à '
  'défaut la dite, la lue, puis celle du dossier. Ses règlements s''inscrivent dans celle-là.';

revoke all on function app.devise_de_la_piece(uuid) from public, anon;
grant execute on function app.devise_de_la_piece(uuid) to authenticated;

-- --- 2. Les règlements vivants disent leur devise -------------------------------------------------

-- Le type rendu change : la fonction se recrée. Son seul autre appelant (`app.jour_d_imputation_tva`)
-- la nomme par ses colonnes, et ne change pas.
drop function if exists app.reglements_vivants(uuid[]);

create function app.reglements_vivants(p_versions uuid[])
returns table (paye_le date, eteint_mineur bigint, devise text)
language sql
stable
security invoker
as $$
  select p.paye_le,
         coalesce(round(app.dette_eteinte(p.id) * power(10, d.exposant))::bigint, p.montant_mineur),
         p.devise
    from capture.paiements p
    join ref.devises d on d.code = p.devise
   where p.piece_id = any (p_versions) and p.annule_paiement_id is null
     and p.moyen_code <> 'non_paye'
     and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)
$$;

revoke all on function app.reglements_vivants(uuid[]) from public, anon;
grant execute on function app.reglements_vivants(uuid[]) to authenticated;

-- --- 3. Un règlement dit vrai, dans la devise de la pièce ------------------------------------------

create or replace function capture.un_reglement_dit_vrai()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ttc  bigint;
  v_paye bigint;
  v_retenue_eteinte bigint;
  v_courante uuid;
  v_versions uuid[];
  v_devise text;
  v_autre_devise text;
  v_corrige capture.paiements;
begin
  -- Une annulation n'est pas un règlement : elle a ses propres gardes, et elle
  -- reste sur la pièce du règlement qu'elle annule.
  if new.annule_paiement_id is not null then
    return new;
  end if;

  -- La pièce appartient au dossier inscrit : la politique d'insertion vérifie
  -- le dossier, pas la pièce, et cette fonction lit (et éteint) au-delà de la
  -- RLS de l'appelant (revue Codex de #101).
  if not exists (select 1 from capture.pieces x
                  where x.id = new.piece_id and x.tenant_id = new.tenant_id) then
    raise exception 'piece introuvable ou non autorisee' using errcode = '42501';
  end if;

  v_courante := app.version_courante(new.piece_id);
  select array_agg(v) into v_versions from app.versions_de_la_piece(new.piece_id) v;

  -- Un règlement nouveau ne s'inscrit pas sur une version gelée : c'est la
  -- même facture, il va à sa version courante — avec son établissement et son
  -- côté. La file hors ligne peut porter un identifiant d'avant la reprise ;
  -- la refuser ferait perdre un règlement réel (« rien ne bloque »).
  if new.piece_id <> v_courante then
    select c.id, c.entity_id, c.vis into new.piece_id, new.entity_id, new.vis
      from capture.pieces c where c.id = v_courante;
  end if;

  -- Une seule inscription à la fois par pièce — toutes versions : deux appuis
  -- simultanés, sur l'ancienne et la nouvelle photo, ne passent pas tous deux
  -- la règle du dépassement.
  perform pg_advisory_xact_lock(hashtextextended(v_courante::text, 0));

  -- Les montants d'un règlement se comparent au total : même devise, mêmes décimales.
  v_devise := app.devise_de_la_piece(v_courante);

  if new.moyen_code = 'non_paye' then
    if exists (select 1 from capture.paiements p
                where p.piece_id = any (v_versions) and p.annule_paiement_id is null
                  and p.moyen_code <> 'non_paye'
                  and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)) then
      raise exception 'refus.paiement.deja_regle' using errcode = 'check_violation';
    end if;
    if exists (select 1 from capture.paiements p
                where p.piece_id = any (v_versions) and p.annule_paiement_id is null
                  and p.moyen_code = 'non_paye'
                  and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)) then
      raise exception 'refus.paiement.deja_non_paye' using errcode = 'check_violation';
    end if;
    new.montant_mineur := null;
    new.devise := v_devise;
    new.paye_le := null;
    return new;
  end if;

  -- Sans montant, la base le calcule : il est dans la devise de la pièce, quoi qu'en dise
  -- l'appelant. Avec un montant, la devise qu'il annonce dit ses décimales : une autre se refuse.
  if new.montant_mineur is null then
    new.devise := v_devise;
  elsif new.devise is distinct from v_devise then
    raise exception '%', app.refus_avec_valeurs('refus.paiement.autre_devise', 'devise', v_devise)
      using errcode = 'check_violation';
  end if;

  -- Le règlement que celui-ci remplace : `paiement_corriger` l'annule dans la même transaction,
  -- donc au même instant (`created_at` = now()).
  select p.* into v_corrige
    from capture.paiements a
    join ref.paiement_motifs_annulation m on m.id = a.annulation_motif_id and m.remplace
    join capture.paiements p on p.id = a.annule_paiement_id
   where a.piece_id = any (v_versions) and a.created_at = now()
   limit 1;

  -- Un règlement vivant dans une autre devise ne s'additionne pas : le reste dû est inconnu tant
  -- qu'il n'est pas corrigé. Sa correction, elle, passe toujours.
  if v_corrige.id is null then
    select p.devise into v_autre_devise
      from capture.paiements p
     where p.piece_id = any (v_versions) and p.annule_paiement_id is null
       and p.moyen_code <> 'non_paye' and p.devise <> v_devise
       and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)
     limit 1;
    if v_autre_devise is not null then
      raise exception '%', app.refus_avec_valeurs('refus.paiement.reglement_en_autre_devise', 'devise', v_autre_devise)
        using errcode = 'check_violation';
    end if;
  end if;

  v_ttc := capture.ttc_mineur(v_courante);
  -- Ce qui est DÉJÀ éteint, dans la devise de la pièce (`app.reglements_vivants`).
  select coalesce(sum(r.eteint_mineur), 0) into v_paye
    from app.reglements_vivants(v_versions) r where r.devise = v_devise;

  if new.montant_mineur is null then
    if v_ttc is null then
      raise exception 'refus.paiement.montant_requis' using errcode = 'check_violation';
    end if;
    -- Le solde paie le NET : la retenue que la facture imprime et déduit
    -- reste au comptable, qui la qualifie au règlement. Ce qu'un règlement
    -- déjà qualifié en a éteint (sa dette éteinte au-delà de son montant) ne
    -- se retranche plus ; un acompte non qualifié laisse la retenue entière
    -- (revue Codex de #416 : 100,000 puis le solde rendait 377,000 au lieu de
    -- 362,720).
    select coalesce(sum(greatest(
             round(app.dette_eteinte(p.id) * power(10, d.exposant))::bigint - p.montant_mineur, 0)), 0)
      into v_retenue_eteinte
      from capture.paiements p
      join ref.devises d on d.code = p.devise
     where p.piece_id = any (v_versions) and p.annule_paiement_id is null
       and p.moyen_code <> 'non_paye' and p.montant_mineur is not null
       and app.dette_eteinte(p.id) is not null
       and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id);
    new.montant_mineur := v_ttc - v_paye
      - greatest(coalesce(capture.retenue_lue_mineur(v_courante), 0) - v_retenue_eteinte, 0);
    if new.montant_mineur <= 0 then
      raise exception 'refus.paiement.deja_solde' using errcode = 'check_violation';
    end if;
  end if;

  if new.montant_mineur <= 0 then
    raise exception 'refus.paiement.montant_positif' using errcode = 'check_violation';
  end if;

  -- Une correction qui n'augmente pas le règlement ne crée pas de dépassement : si le total a été
  -- relu plus bas depuis, la date ou le moyen se corrigent quand même.
  if v_ttc is not null and v_paye + new.montant_mineur > v_ttc
     and not coalesce(v_corrige.devise = v_devise
                      and new.montant_mineur <= v_corrige.montant_mineur, false) then
    raise exception 'refus.paiement.depasse_le_total' using errcode = 'check_violation';
  end if;

  if new.paye_le is null then
    new.paye_le := current_date;
  end if;
  if new.paye_le > current_date + 1 then
    raise exception 'refus.paiement.date_future' using errcode = 'check_violation';
  end if;

  if exists (select 1 from capture.paiements p
              where p.piece_id = any (v_versions) and p.annule_paiement_id is null
                and p.moyen_code = new.moyen_code
                and p.montant_mineur = new.montant_mineur
                and p.paye_le is not distinct from new.paye_le
                -- Deux virements du même montant se distinguent par leur référence.
                and nullif(btrim(p.reference), '') is not distinct from nullif(btrim(new.reference), '')
                and p.created_at > now() - interval '10 seconds'
                and not exists (select 1 from capture.paiements a where a.annule_paiement_id = p.id)) then
    raise exception 'refus.paiement.en_double' using errcode = 'check_violation';
  end if;

  return new;
end
$function$;

-- --- 4. Corriger dit la devise ---------------------------------------------------------------------

drop function if exists public.paiement_corriger(uuid, uuid, text, bigint, date, text);

create or replace function public.paiement_corriger(p_paiement uuid, p_motif uuid, p_moyen text, p_montant bigint, p_paye_le date, p_reference text, p_devise text default null)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_ancien  capture.paiements;
  v_preuve  uuid;
  v_nouveau uuid;
begin
  select * into v_ancien from capture.paiements where id = p_paiement;
  if v_ancien.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  if v_ancien.moyen_code = 'non_paye' then
    raise exception 'refus.paiement.non_paye_ne_se_corrige_pas' using errcode = 'check_violation';
  end if;
  if not coalesce((select m.remplace from ref.paiement_motifs_annulation m where m.id = p_motif), false) then
    raise exception 'refus.paiement.motif_qui_retire' using errcode = 'check_violation';
  end if;
  select v.justificatif_piece_id into v_preuve from public.paiements_v v where v.id = p_paiement;

  -- L'ancien d'abord : le total réglé est jugé sans lui, et rien n'existe
  -- entre les deux écritures pour un autre lecteur.
  perform public.paiement_annuler(p_paiement, p_motif);

  insert into capture.paiements
    (tenant_id, entity_id, vis, piece_id, moyen_code, pack_version_id,
     montant_mineur, devise, paye_le, reference)
  values
    (v_ancien.tenant_id, v_ancien.entity_id, v_ancien.vis, v_ancien.piece_id, p_moyen,
     v_ancien.pack_version_id, p_montant,
     -- Sans devise dite (application d'avant), celle de l'ancien ; la règle la compare à la pièce.
     coalesce(upper(nullif(btrim(p_devise), '')), v_ancien.devise), p_paye_le, nullif(trim(p_reference), ''))
  returning id into v_nouveau;

  if v_preuve is not null then
    insert into capture.paiement_justificatifs (tenant_id, paiement_id, piece_id, fait)
    values (v_ancien.tenant_id, p_paiement, null, 'detache'),
           (v_ancien.tenant_id, v_nouveau, v_preuve, 'rattache');
  end if;

  return v_nouveau;
end
$function$;

alter function public.paiement_corriger(uuid, uuid, text, bigint, date, text, text) owner to portier;
revoke all on function public.paiement_corriger(uuid, uuid, text, bigint, date, text, text) from public, anon;
grant execute on function public.paiement_corriger(uuid, uuid, text, bigint, date, text, text) to authenticated;

commit;
