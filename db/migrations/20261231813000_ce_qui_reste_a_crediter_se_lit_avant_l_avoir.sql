-- Ce qui reste à créditer sur une facture, et ce qu'une période vaut encore, se lisent au même endroit.
--
-- Une facture se crédite jusqu'à son hors-taxe, moins les avoirs déjà émis, moins la valeur que la facture
-- suivante a déjà déduite quand une autre période a remplacé la sienne. Et la valeur non utilisée d'une
-- période part de son prix moins ce qu'un avoir a déjà crédité : la même somme ne se rend jamais deux fois.

begin;

-- Sous les droits de l'appelant : qui ne lit pas la facture n'en apprend rien.
create function facturation.credit_restant(p_facture uuid)
 returns numeric
 language sql
 stable
 set search_path to ''
as $function$
  select greatest(0, f.montant_ht::numeric
           - coalesce((select sum(-a.montant_ht::numeric)
                         from facturation.factures a where a.avoir_de = f.id), 0)
           - coalesce((select sum(s.deduction_ht::numeric)
                         from facturation.periodes_payees p
                         join facturation.periodes_payees s on s.remplace_id = p.id
                        where p.facture_id = f.id), 0))
    from facturation.factures f
   where f.id = p_facture and f.avoir_de is null
$function$;
revoke all on function facturation.credit_restant(uuid) from public, anon;
grant execute on function facturation.credit_restant(uuid) to authenticated;
comment on function facturation.credit_restant(uuid) is
  'Le hors-taxe qu''un avoir peut encore créditer sur une facture : son montant, moins les avoirs émis, moins la valeur déjà déduite sur la période qui a remplacé la sienne.';

create or replace function facturation.valeur_non_utilisee(p_periode uuid, p_jour date)
 returns table(vnu numeric, jours_restants integer, jours_du_cycle integer, prix_cycle_ht numeric)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  e         facturation.periodes_effectives_v;
  v_u       numeric;
  v_n       integer;
  v_r       integer;
  v_credite numeric;
begin
  select x.* into e from facturation.periodes_effectives_v x where x.id = p_periode;
  if e.id is null then
    raise exception 'refus.periode.introuvable' using errcode = 'no_data_found';
  end if;
  if p_jour < e.du or p_jour >= e.au_exclu then
    raise exception 'refus.periode.jour_hors_periode' using errcode = 'check_violation';
  end if;
  -- Ce qu'un avoir a déjà rendu ne vaut plus rien : seul le reste du prix se répartit sur les jours.
  select coalesce(sum(-a.montant_ht::numeric), 0) into v_credite
    from facturation.factures a where a.avoir_de = e.facture_id;
  -- Tout est rendu : rien à déduire, et aucune ligne qui le dirait à zéro.
  if v_credite >= e.prix_cycle_ht::numeric then
    return;
  end if;
  v_u := power(10::numeric, facturation.exposant_de_la_devise(e.devise));
  v_n := e.au_exclu - e.du;
  v_r := e.au_exclu - p_jour;
  vnu := floor((2 * ((e.prix_cycle_ht::numeric - v_credite) * v_u) * v_r + v_n) / (2 * v_n)) / v_u;
  jours_restants := v_r;
  jours_du_cycle := v_n;
  prix_cycle_ht := e.prix_cycle_ht::numeric;
  return next;
end $function$;

commit;
