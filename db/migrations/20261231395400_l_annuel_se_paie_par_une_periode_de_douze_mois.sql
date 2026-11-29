-- L'annuel se paie par une période de douze mois (lot P1, jalon J4).
--
-- Règle de l'annuel : 12 mois depuis la souscription, payés en une fois, au prix et au taux du jour de
-- souscription ; une montée pendant l'année relance 12 mois (la déduction est la valeur non utilisée
-- de l'année en cours) ; passer à l'annuel au milieu d'une période est une montée (décision D5) : la
-- période repart ce jour-là pour 12 mois. C'est `devis_de_periode` qui chiffre, `periode_ouvrir` qui
-- écrit : l'engagement naît avec sa période, lié à sa facture.
--
--   - `annuel_souscrire` ne crée plus d'engagement sans paiement : il demande à payer l'année ;
--   - `forfait_changer` n'écrit plus `annuel_monter` (les écarts de l'année ne se facturent plus à part) ;
--   - `paiement_montee_preparer` rend la demande de paiement ouverte, sans rien chiffrer lui-même.

begin;

create or replace function public.annuel_souscrire(p_tenant uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_etat    jsonb := public.mon_annuel(p_tenant);
  v_licence uuid;
  v_devis   jsonb;
  v_res     jsonb;
  v_jour    date := plateforme.jour_de_la_plateforme();
  v_offre   text;
begin
  -- T8 : la licence du titulaire, sans hasard ; titulaire de plusieurs, il dit laquelle (21000).
  v_licence := facturation.ma_licence(p_tenant);
  if v_licence is null
     or not facturation.titulaire_de(v_licence)
     or not exists (select 1 from facturation.licence_organisations lo
                     where lo.licence_id = v_licence
                       and app.has_org_role(lo.tenant_id, array['dirigeant'])) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if v_etat -> 'en_cours' <> 'null'::jsonb then
    raise exception '%', app.refus_avec_valeurs('refus.annuel.ferme', 'motif', 'deja_engage') using errcode = 'check_violation';
  end if;
  if v_etat ->> 'ferme' is not null then
    raise exception '%', app.refus_avec_valeurs('refus.annuel.ferme', 'motif', (v_etat ->> 'ferme')::text) using errcode = 'check_violation';
  end if;
  if not plateforme.facturation_auto_ouverte('pme') then
    raise exception 'refus.forfait.perimetre_coupe' using errcode = 'check_violation';
  end if;

  select c.offre_code into v_offre from facturation.forfait_courant_v c where c.licence_id = v_licence;
  v_devis := facturation.devis_de_periode(v_licence, 'annuel', v_jour,
                                          jsonb_build_object('annuel', true, 'offre', v_offre));
  if v_devis ? 'rien' then
    raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
  end if;
  v_res := facturation.montee_demandee_ouvrir(
    v_licence, p_tenant, v_devis,
    'Abonnement annuel ' || initcap(v_offre) || ' — du ' || to_char(v_jour, 'DD/MM/YYYY')
      || ' au ' || to_char((v_devis -> 'periode' ->> 'au_exclu')::date - 1, 'DD/MM/YYYY'),
    auth.uid(), null, 0);
  return jsonb_build_object('paiement', v_res -> 'paiement' ->> 'paiement_id', 'du', v_jour);
end $$;

-- Le jour de la plateforme, lu sans lever d'erreur : celui de l'émetteur en vigueur ; sans émetteur,
-- aucun fuseau n'existe et la session donne son propre jour (les refus nommés parlent alors avant
-- toute date). Un défaut de paramètre ne peut pas l'appeler : il s'évalue sous l'appelant.
create or replace function plateforme.jour_de_la_plateforme()
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (now() at time zone plateforme.fuseau_de_la_plateforme())::date;
exception when no_data_found then
  return current_date;
end $$;
revoke all on function plateforme.jour_de_la_plateforme() from public, anon, authenticated;
grant execute on function plateforme.jour_de_la_plateforme() to malica_api, authenticated;

create or replace function public.forfait_changer(p_offre text, p_tenant uuid default null, p_le date default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_emp     record;
  v_courant record;
  v_cible   record;
  v_motif   text;
  p_le      date := coalesce($3, plateforme.jour_de_la_plateforme());
begin
  -- Un engagement à l'année ferme la DESCENTE ; la montée reste ouverte : elle relance l'année
  -- (`devis_de_periode`), elle ne s'écrit plus à part.
  if exists (select 1 from facturation.engagements_annuels e
              where e.licence_id = v_licence and e.au >= p_le)
     and (ref.offre_a(p_offre, p_le)).rang
         <= (select (ref.offre_a(f.offre_code, p_le)).rang
               from facturation.forfait_courant_v f where f.licence_id = v_licence) then
    raise exception '%', app.refus_avec_valeurs('refus.forfait.empeche', 'motif', 'engagement_annuel', 'chiffres', '{}') using errcode = 'check_violation';
  end if;

  select e.code, e.chiffres into v_emp
    from facturation.empechement_de_forfait(v_licence, p_offre, p_le) e;

  if v_emp.code is not null then
    raise exception '%', app.refus_avec_valeurs('refus.forfait.empeche', 'motif', (v_emp.code)::text, 'chiffres', (v_emp.chiffres)::text)
      using errcode = 'check_violation';
  end if;

  select f.id, f.offre_code, f.canal, f.effet_du into v_courant
    from facturation.forfait_courant_v f where f.licence_id = v_licence;

  select o.rang into v_cible
    from ref.offres o
   where o.code = p_offre and o.effective_from <= p_le
   order by o.effective_from desc limit 1;

  select case when v_cible.rang > o.rang then 'montee' else 'descente' end into v_motif
    from ref.offres o
   where o.code = v_courant.offre_code and o.effective_from <= p_le
   order by o.effective_from desc limit 1;

  update facturation.forfait_historique
     set effet_au = p_le
   where licence_id = v_licence and effet_au is null;

  insert into facturation.forfait_historique
    (licence_id, offre_code, offre_depuis, canal, effet_du, motif, decide_par)
  values
    (v_licence, p_offre, p_le, v_courant.canal, p_le, v_motif, auth.uid());

  return true;
end $$;

create or replace function public.paiement_montee_preparer(p_tenant uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_licence uuid;
  v_id      uuid;
begin
  -- T8 : la licence du titulaire, sans hasard ; titulaire de plusieurs, il dit laquelle.
  v_licence := facturation.ma_licence(p_tenant);
  -- La porte, nommée (`schema.test.ts`) : dirigeant d'une société de la licence, ET son propriétaire principal.
  if v_licence is null
     or not exists (select 1 from facturation.licence_organisations lo
                     where lo.licence_id = v_licence
                       and app.has_org_role(lo.tenant_id, array['dirigeant']))
     or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  -- Ce qui est dû est une demande à payer ; la facture naîtra au paiement.
  perform facturation.facturer_sur_le_champ(v_licence, null);
  select d.paiement_id into v_id from facturation.demande_due_ouverte(v_licence) d;
  if v_id is null then
    return null;   -- rien à payer maintenant.
  end if;
  return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id);
end $$;

commit;
