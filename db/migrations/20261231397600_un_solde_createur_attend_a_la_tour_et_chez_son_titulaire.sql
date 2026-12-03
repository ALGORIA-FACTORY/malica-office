-- Un solde créditeur qui attend se voit à la tour (a_traiter) et chez son titulaire (décision du CEO
-- du 25 novembre 2026 : « solde créditeur à la manière d'Anthropic »).
--
-- RÈGLE. Le surplus d'un second paiement (un second lien payé pour une même demande, un paiement
-- rejoué sous une autre référence) n'ouvre rien et ne fait naître AUCUNE facture : l'argent est gardé
-- (`facturation.paiements_en_double`, jamais réécrit), tracé (`paiement.trop_percu`) et devient le
-- SOLDE CRÉDITEUR du titulaire. Il ne s'impute qu'à l'ouverture de la période suivante
-- (`facturation.periode_ouvrir` : la période naît réglée par lui, une seule facture, un seul timbre),
-- ou il est rendu par la tour (`plateforme.solde_rembourser`, remboursement manuel, trace
-- nominative : `facturation.remboursements.saisi_par` et `audit.event_log` au nom de l'opérateur).
-- Tout cela existe depuis 20261231370000 et 20261231395200 ; cette migration ne change aucun
-- montant ni aucune imputation.
--
-- CE QUI MANQUAIT : tant que la période suivante n'est pas due, le solde attend, et personne ne le
-- voyait sans ouvrir la liste des soldes. Cette migration :
--   1. écrit UNE fois la liste des soldes à rendre (`facturation.soldes_a_rendre`) : une ligne par
--      licence ou par comptabilité qui détient de l'argent non imputé et non rendu ;
--   2. fait lire cette liste par `plateforme.soldes_crediteurs()` (même colonnes) ET par
--      `plateforme.a_traiter()` (nouvelle famille « solde_crediteur », porte
--      `plateforme.solde_rembourser`) : le solde est un objet à traiter, jamais un silence ;
--   3. donne au titulaire de quoi lire son solde : `public.mon_solde()`.
--
-- REJEU (R11) : `plateforme.soldes_crediteurs` est reprise de sa définition EN VIGUEUR
-- (20261231370000), `plateforme.a_traiter` de la sienne (20261231393200) ; les colonnes ne changent
-- pas. Un lot qui redéfinit `a_traiter` après celui-ci doit garder la famille « solde_crediteur ».
-- _Gardé par_ apps/api/src/facturation/un-solde-createur-attend.test.ts.

begin;

-- ---------------------------------------------------------------- 1. la liste, écrite une fois
create function facturation.soldes_a_rendre()
 returns table (licence_id uuid, cabinet_id uuid, societe_id uuid, solde numeric, devise text,
                doubles integer, depuis timestamptz)
 language sql
 stable
 security definer
 set search_path to ''
as $$
  select l.id, null::uuid, facturation.societe_facturee(l.id), s.solde, s.devise, s.doubles, s.depuis
    from facturation.licences l
    cross join lateral (select sum(x.reste) as solde, min(x.devise) as devise,
                               count(x.double_id)::integer as doubles, min(x.depuis) as depuis
                          from facturation.sources_de_solde(l.id, null) x) s
   where s.solde > 0
  union all
  select null::uuid, c.id, c.id, s.solde, s.devise, s.doubles, s.depuis
    from identity.organizations c
    cross join lateral (select sum(x.reste) as solde, min(x.devise) as devise,
                               count(x.double_id)::integer as doubles, min(x.depuis) as depuis
                          from facturation.sources_de_solde(null, c.id) x) s
   where c.id in (select d.payeur_tenant_id from facturation.paiements_en_double d
                   where d.payeur_tenant_id is not null)
     and s.solde > 0
$$;
revoke all on function facturation.soldes_a_rendre() from public, anon, authenticated;
comment on function facturation.soldes_a_rendre() is
  'L''argent reçu, ni imputé à une facture ni rendu : une ligne par licence ou par comptabilité. '
  'Lue par la liste des soldes de la tour et par a_traiter.';

-- ---------------------------------------------------------------- 2. la tour le voit
create or replace function plateforme.soldes_crediteurs()
 returns table (licence_id uuid, cabinet_id uuid, societe text, titulaire text, solde numeric,
                devise text, doubles integer, depuis timestamptz)
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
    select s.licence_id, s.cabinet_id, o.name::text, coalesce(pr.display_name, '')::text, s.solde,
           s.devise, s.doubles, s.depuis
      from facturation.soldes_a_rendre() s
      left join identity.organizations o on o.id = s.societe_id
      left join facturation.licences l on l.id = s.licence_id
      left join identity.profiles pr on pr.user_id = l.titulaire
     order by 5 desc;
end
$function$;
revoke all on function plateforme.soldes_crediteurs() from public, anon;
grant execute on function plateforme.soldes_crediteurs() to authenticated;

create or replace function plateforme.a_traiter()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
    select 'paiement_a_regulariser'::text, v.paiement_id, v.societe, v.montant::numeric,
           v.devise, v.depuis, v.cle, v.porte
      from facturation.paiements_a_regulariser_ouverts_v v
    union all
    -- Un solde créditeur qui attend : imputé à la période suivante à son ouverture, ou rendu.
    select 'solde_crediteur'::text, coalesce(s.licence_id, s.cabinet_id), s.societe_id, s.solde,
           s.devise, s.depuis, 'solde.en_attente'::text, 'plateforme.solde_rembourser'::text
      from facturation.soldes_a_rendre() s
     order by 6, 2;
end
$function$;
revoke all on function plateforme.a_traiter() from public, anon;
grant execute on function plateforme.a_traiter() to authenticated;

-- ---------------------------------------------------------------- 3. le titulaire le lit
-- Le solde créditeur de CELUI qui appelle, titulaire de ses licences : de l'argent reçu qui n'est
-- pas encore passé sur une facture et n'a pas été rendu. `null` quand il n'y en a pas.
create function public.mon_solde()
 returns jsonb
 language sql
 stable
 security definer
 set search_path to ''
as $$
  select jsonb_build_object('solde', s.solde, 'devise', s.devise, 'depuis', s.depuis)
    from (select sum(x.solde) as solde, min(x.devise) as devise, min(x.depuis) as depuis
            from facturation.soldes_a_rendre() x
            join facturation.licences l on l.id = x.licence_id
           where l.titulaire = auth.uid()) s
   where s.solde > 0
$$;
revoke all on function public.mon_solde() from public, anon;
grant execute on function public.mon_solde() to authenticated;
comment on function public.mon_solde() is
  'Le solde créditeur du titulaire qui appelle : s''impute à la période suivante, ou la tour le rend.';

commit;
