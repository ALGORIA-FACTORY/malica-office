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
--  5. `app.avoirs_deduits` et `app.solde_de_la_piece` : ce qui reste dû se lit à UN endroit, l'avoir
--     rattaché et la retenue imprimée comptés. Un avoir se déduit d'une seule facture. Un
--     règlement au-dessus du reste demeure refusé (décision de Wissem Barouni, 25 décembre 2026).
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

create or replace function app.reglements_vivants(p_versions uuid[])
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

-- La dette éteinte est dans la devise du RÈGLEMENT. Un règlement en devise s'inscrit dans celle du
-- dossier : ses lignes, change compris, ne disent pas ce qu'il éteint ; son montant le dit.
create or replace function app.dette_eteinte(p_paiement uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select case when x.devise = p.devise then x.total
              else round(p.montant_mineur / power(10::numeric, d.exposant), d.exposant) end
    from public.paiements_v p
    join ref.devises d on d.code = p.devise
   cross join lateral (
     select e.devise, sum(l.debit) as total
       from public.ecritures_v e
       join public.ecriture_lignes_v l on l.ecriture_id = e.id
      where e.paiement_id = p.id and e.nature = 'reglement' and app.ecriture_vivante(e.id)
      group by e.devise) x
   where p.id = p_paiement
$$;

-- --- 2 bis. Ce qui reste dû : les avoirs rattachés, puis le solde ---------------------------------

create or replace function app.avoirs_deduits(p_piece uuid)
returns table (avoir_id uuid, montant_mineur bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with facture as (
    select f.id, f.document_kind, app.devise_de_la_piece(f.id) as devise
      from capture.pieces f
     where f.id = app.version_courante(p_piece) and app.piece_lisible(f.id)
       and not app.est_un_avoir(f.id)
  ),
  versions as (select v as id from app.versions_de_la_piece(p_piece) v),
  -- Les deux façons de lier : la comptabilité désigne la facture d'un avoir, ou une personne
  -- rattache les deux documents.
  candidats as (
    select app.version_courante(r.piece_id) as id
      from capture.avoirs_rattaches r where r.facture_piece_id in (select id from versions)
    union
    select app.version_courante(r.piece_liee_id)
      from capture.rattachements r where r.piece_id in (select id from versions)
    union
    select app.version_courante(r.piece_id)
      from capture.rattachements r where r.piece_liee_id in (select id from versions)
  ),
  avoirs as (
    select a.id, f.id as facture_id, f.devise
      from candidats c
      join capture.pieces a on a.id = c.id and a.archivee_le is null
      join facture f on f.id <> a.id
     where app.est_un_avoir(a.id)
       and app.devise_de_la_piece(a.id) = f.devise
       -- Un avoir de vente ne se déduit pas d'un achat ; un côté encore inconnu ne l'empêche pas.
       and coalesce(app.cote_dit(a.id), a.cote_declare, nullif(a.document_kind, 'avoir'), f.document_kind)
           = f.document_kind
  )
  select v.id, v.montant
    from (
      select a.id,
             -- Ce que l'avoir vaut encore : ce qui en a été remboursé ne se déduit plus.
             abs(capture.ttc_mineur(a.id))
               - coalesce((select sum(r.eteint_mineur)
                             from app.reglements_vivants(array(select app.versions_de_la_piece(a.id))) r
                            where r.devise = a.devise), 0)::bigint as montant
        from avoirs a
       -- Un avoir ne se déduit que d'UNE facture : celle que la comptabilité a désignée en
       -- dernier, à défaut la première à laquelle il est resté rattaché.
       where a.facture_id = coalesce(
         (select app.version_courante(r.facture_piece_id) from capture.avoirs_rattaches r
           where r.piece_id in (select app.versions_de_la_piece(a.id))
           order by r.decide_le desc, r.id desc limit 1),
         (select x.autre
            from (select app.version_courante(case when r.piece_id = b.id then r.piece_liee_id
                                                   else r.piece_id end) as autre,
                         r.created_at, r.rang
                    from capture.rattachements r
                    join lateral (select v as id from app.versions_de_la_piece(a.id) v) b
                      on b.id in (r.piece_id, r.piece_liee_id)
                   where r.fait = 'rattache') x
            join capture.pieces o on o.id = x.autre and o.archivee_le is null
             and o.document_kind in ('facture_achat', 'facture_vente')
           where not app.est_un_avoir(x.autre)
             and (select d.fait from capture.dernier_fait_de_la_paire(a.id, x.autre) d) = 'rattache'
           order by x.created_at, x.rang limit 1))
    ) v
   where v.montant > 0
$$;

comment on function app.avoirs_deduits(uuid) is
  'Les avoirs rattachés qui réduisent ce qui reste à payer d''une facture, dans sa devise.';

revoke all on function app.avoirs_deduits(uuid) from public, anon;
grant execute on function app.avoirs_deduits(uuid) to authenticated;

-- Le calcul, pour la règle d'un règlement : il ne dépend pas de qui règle.
create or replace function capture.solde_de_la_piece(p_piece uuid)
returns table (
  devise text,
  -- Le total de la facture, retenue comprise ; nul s'il n'est pas prouvé.
  total_mineur bigint,
  avoirs_mineur bigint,
  eteint_mineur bigint,
  -- La retenue imprimée qu'aucune écriture n'a encore constatée.
  retenue_mineur bigint,
  -- Payé au-delà du net alors que la facture imprime une retenue, et rien d'inscrit ne l'explique.
  retenue_a_verifier boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with piece as (
    select p.id, app.devise_de_la_piece(p.id) as devise,
           array(select app.versions_de_la_piece(p.id)) as versions
      from capture.pieces p
     where p.id = app.version_courante(p_piece)
  ),
  vivants as (
    select coalesce(x.dette_mineur, r.montant_mineur) as eteint,
           greatest(x.dette_mineur - r.montant_mineur, 0) as retenue,
           x.dette_mineur is null as a_inscrire
      from piece
      join capture.paiements r on r.piece_id = any (piece.versions) and r.devise = piece.devise
      join ref.devises d on d.code = r.devise
     cross join lateral (
       select round(app.dette_eteinte(r.id) * power(10::numeric, d.exposant))::bigint as dette_mineur) x
     where r.annule_paiement_id is null and r.moyen_code <> 'non_paye'
       and not exists (select 1 from capture.paiements a where a.annule_paiement_id = r.id)
  ),
  montants as (
    select piece.devise, capture.ttc_mineur(piece.id) as total,
           coalesce((select sum(a.montant_mineur) from app.avoirs_deduits(piece.id) a), 0)::bigint as avoirs,
           coalesce((select sum(v.eteint) from vivants v), 0)::bigint as eteint,
           greatest(coalesce(capture.retenue_lue_mineur(piece.id), 0)
                    - coalesce((select sum(v.retenue) from vivants v), 0), 0)::bigint as retenue,
           coalesce((select bool_or(v.a_inscrire) from vivants v), false) as a_inscrire
      from piece
  )
  select m.devise, m.total, m.avoirs, m.eteint, m.retenue,
         coalesce(m.retenue > 0 and m.a_inscrire and m.eteint > m.total - m.avoirs - m.retenue, false)
    from montants m
$$;

revoke all on function capture.solde_de_la_piece(uuid) from public, anon, authenticated;

-- Le même, pour les écrans : seulement d'une pièce que l'appelant lit.
create or replace function app.solde_de_la_piece(p_piece uuid)
returns table (
  devise text,
  -- Le total de la facture, retenue comprise ; nul s'il n'est pas prouvé.
  total_mineur bigint,
  avoirs_mineur bigint,
  eteint_mineur bigint,
  -- La retenue imprimée qu'aucune écriture n'a encore constatée.
  retenue_mineur bigint,
  -- Payé au-delà du net alors que la facture imprime une retenue, et rien d'inscrit ne l'explique.
  retenue_a_verifier boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.* from capture.solde_de_la_piece(p_piece) s where app.piece_lisible(p_piece)
$$;

comment on function app.solde_de_la_piece(uuid) is
  'Ce qui reste dû d''une pièce, dans sa devise : total, avoirs déduits, déjà réglé, retenue '
  'imprimée restant à constater. La règle d''un règlement et les écrans lisent celle-ci.';

revoke all on function app.solde_de_la_piece(uuid) from public, anon;
grant execute on function app.solde_de_la_piece(uuid) to authenticated;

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
  v_avoirs bigint;
  v_retenue bigint;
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

  -- Ce qui est dû, ce qui est DÉJÀ éteint et ce que les avoirs rattachés retranchent
  -- (`capture.solde_de_la_piece`, la source des écrans).
  select b.total_mineur, b.eteint_mineur, b.avoirs_mineur, b.retenue_mineur
    into v_ttc, v_paye, v_avoirs, v_retenue
    from capture.solde_de_la_piece(v_courante) b;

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
    new.montant_mineur := v_ttc - v_avoirs - v_paye - v_retenue;
    if new.montant_mineur <= 0 then
      raise exception 'refus.paiement.deja_solde' using errcode = 'check_violation';
    end if;
  end if;

  if new.montant_mineur <= 0 then
    raise exception 'refus.paiement.montant_positif' using errcode = 'check_violation';
  end if;

  -- Une correction qui n'augmente pas le règlement ne crée pas de dépassement : si le total a été
  -- relu plus bas depuis, la date ou le moyen se corrigent quand même.
  if v_ttc is not null and v_paye + new.montant_mineur > v_ttc - v_avoirs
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
