-- Un bien de faible valeur s'amortit en entier l'année de sa mise en service.
--
-- CIRPPIS art. 12 bis-I : l'amortissement d'un actif dont la valeur ne dépasse pas le seuil se déduit
-- en totalité du résultat de l'exercice de mise en service ; note commune DGI 22/2008 : à condition
-- qu'il soit inscrit à l'actif. Sans prorata, sans valeur résiduelle.
--
-- Le seuil est celui du réglage `immobilisation.seuil` du dossier, au jour de la mise en service :
-- son défaut est le paramètre fiscal, un cabinet peut choisir plus bas. La décision se prend une fois
-- et se garde sur le bien : un seuil qui change ensuite ne refait pas un plan déjà constaté.

begin;

-- Le seuil qui range ce bien parmi ceux de faible valeur ; nul : il s'amortit sur sa durée.
create or replace function app.seuil_de_faible_valeur(
  p_tenant uuid, p_pack uuid, p_jour date, p_valeur numeric, p_devise text)
returns numeric
language sql
stable security definer
set search_path = ''
as $$
  select r.valeur::numeric
    from app.reglages_resolus(p_tenant, p_pack, p_jour) r
    join ref.jurisdiction_packs j on j.id = p_pack
   where r.code = 'immobilisation.seuil' and j.currency = p_devise
     and p_valeur <= r.valeur::numeric
$$;
revoke all on function app.seuil_de_faible_valeur(uuid, uuid, date, numeric, text) from public, anon;

-- La même réponse pour l'écran, avant d'enregistrer : à qui lit ce dossier.
create or replace function public.immo_seuil_de_faible_valeur(
  p_tenant uuid, p_pack uuid, p_jour date, p_valeur numeric, p_devise text)
returns numeric
language sql
stable security definer
set search_path = ''
as $$
  select app.seuil_de_faible_valeur(p_tenant, p_pack, p_jour, p_valeur, p_devise)
   where p_tenant in (select app.member_orgs() union select app.engaged_orgs())
$$;
revoke all on function public.immo_seuil_de_faible_valeur(uuid, uuid, date, numeric, text)
  from public, anon;
grant execute on function public.immo_seuil_de_faible_valeur(uuid, uuid, date, numeric, text)
  to authenticated;

alter table immo.assets add column amorti_en_une_fois boolean not null default false;
comment on column immo.assets.amorti_en_une_fois is
  'Bien de faible valeur : doté en entier l''exercice de sa mise en service, sans prorata (CIRPPIS art. 12 bis-I). Décidé par la base au seuil du jour, tant que rien n''est constaté.';

create or replace function immo.bien_de_faible_valeur()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (exists (select 1 from public.immo_dotations_v d where d.asset_id = old.id)
          or exists (select 1 from public.immo_depreciations_v x where x.asset_id = old.id)
          or exists (select 1 from public.immo_cessions_v c where c.asset_id = old.id)) then
    return new;
  end if;
  new.amorti_en_une_fois := app.seuil_de_faible_valeur(
    new.tenant_id, new.pack_version_id, new.mise_en_service, new.valeur_brute, new.devise) is not null;
  if new.amorti_en_une_fois then
    new.valeur_residuelle := 0;
  end if;
  return new;
end
$$;
revoke all on function immo.bien_de_faible_valeur() from public, anon;
create trigger immo_assets_faible_valeur
  before insert or update of mise_en_service, valeur_brute, valeur_residuelle, devise on immo.assets
  for each row execute function immo.bien_de_faible_valeur();

-- Les biens déjà au registre dont rien n'est constaté : leur plan n'est qu'une prévision. Un bien
-- déjà doté garde le sien ; une valeur résiduelle saisie attend qu'une personne rouvre la fiche.
update immo.assets a
   set amorti_en_une_fois = true
 where a.status = 'en_service' and a.valeur_residuelle = 0
   and app.seuil_de_faible_valeur(a.tenant_id, a.pack_version_id, a.mise_en_service,
                                  a.valeur_brute, a.devise) is not null
   and not exists (select 1 from immo.dotations d where d.asset_id = a.id)
   and not exists (select 1 from immo.depreciations x where x.asset_id = a.id)
   and not exists (select 1 from immo.cessions c where c.asset_id = a.id);

create or replace view public.immo_assets_v with (security_invoker = true) as
select id, tenant_id, entity_id, vis, piece_id, category_id, label, mise_en_service, valeur_brute,
       valeur_residuelle, method, duree_annees, coefficient, devise, pack_version_id, status,
       created_at, updated_at, amorti_en_une_fois
  from immo.assets;

CREATE OR REPLACE FUNCTION app.plan_d_amortissement_au(p_asset uuid, p_au date, p_sans_depreciation boolean DEFAULT false)
 RETURNS TABLE(exercice smallint, mois smallint, dotation numeric, cumul numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  c_precis constant numeric := 1::numeric(120, 60);
  a record;
  d record;
  v_evenements cursor for
    select x.at, x.mouvement::numeric as mouvement
      from public.immo_depreciations_v x
     where x.asset_id = p_asset and not p_sans_depreciation
     order by x.at, x.created_at, x.id;
  v_reste_un boolean;
  v_apres integer;
  v_debut integer;
  v_fin integer;
  v_au integer;
  v_annee integer;
  v_exercices integer;
  v_entiere boolean;
  v_cumul numeric := 0;
  v_cumul_rendu numeric := 0;
  v_depreciee numeric := 0;
  -- Le plan en cours : celui d'origine, puis celui que chaque dépréciation ouvre.
  s_debut integer;
  s_origine boolean := true;
  s_base numeric;
  s_dote numeric := 0;
  v_de integer;
  v_jusque integer;
  v_fin_exercice integer;
  v_due numeric;
  v_part numeric;
  v_taux numeric;
  v_mois integer;
  v_dotation numeric;
begin
  select x.valeur_brute::numeric as brute, x.valeur_residuelle::numeric as residuelle,
         x.duree_annees::integer as duree, x.coefficient::numeric as coefficient,
         x.method = 'degressif' as degressif, x.mise_en_service, x.amorti_en_une_fois, x.amorti_en_une_fois, v.exposant::integer as exposant
    into a
    from immo.assets x
    join ref.devises v on v.code = x.devise
   where x.id = p_asset;
  if not found or p_au < a.mise_en_service then
    return;
  end if;

  -- Un bien de faible valeur : tout, l'année de sa mise en service, sans prorata.
  if a.amorti_en_une_fois then
    exercice := extract(year from a.mise_en_service);
    mois := 12;
    dotation := a.brute - a.residuelle;
    cumul := dotation;
    return next;
    return;
  end if;

  -- Un bien de faible valeur : tout, l'année de sa mise en service, sans prorata.
  if a.amorti_en_une_fois then
    exercice := extract(year from a.mise_en_service);
    mois := 12;
    dotation := a.brute - a.residuelle;
    cumul := dotation;
    return next;
    return;
  end if;

  v_debut := extract(year from a.mise_en_service)::integer * 12
             + extract(month from a.mise_en_service)::integer - 1;
  v_fin := v_debut + a.duree * 12;
  v_au := extract(year from p_au)::integer * 12 + extract(month from p_au)::integer;
  v_entiere := v_debut % 12 = 0;
  v_exercices := a.duree + case when v_entiere then 0 else 1 end;
  s_debut := v_debut;
  s_base := a.brute - a.residuelle;

  open v_evenements;
  fetch v_evenements into d;
  v_reste_un := found;

  for v_rang in 0 .. v_exercices - 1 loop
    v_annee := v_debut / 12 + v_rang;
    exit when v_annee * 12 >= v_au;
    v_fin_exercice := least(v_fin, (v_annee + 1) * 12);
    v_de := greatest(v_debut, v_annee * 12);
    v_mois := 0;
    v_dotation := 0;
    loop
      -- La dotation du plan en cours jusqu'à la fin de l'exercice, avant tout prorata.
      if v_de >= v_fin_exercice then
        v_due := 0;
      elsif v_fin_exercice = v_fin then
        v_due := s_base - s_dote;
      else
        if s_origine then
          v_taux := app.a_quarante_chiffres(c_precis / a.duree);
          if a.degressif then
            v_taux := greatest(
              app.a_quarante_chiffres(v_taux * a.coefficient),
              app.a_quarante_chiffres(
                c_precis / greatest(1, v_exercices - v_rang - case when v_entiere then 0 else 1 end)));
          end if;
          v_due := app.a_quarante_chiffres(
                     app.a_quarante_chiffres(
                       (case when a.degressif then s_base - s_dote else s_base end) * v_taux)
                     * app.a_quarante_chiffres(c_precis * (v_fin_exercice - v_de) / 12));
        elsif a.degressif then
          v_due := (s_base - s_dote) * (v_fin_exercice - v_de) * c_precis;
          v_due := greatest(v_due * a.coefficient / (v_fin - s_debut), v_due / (v_fin - v_de));
        else
          v_due := s_base * (v_fin_exercice - v_de) * c_precis / (v_fin - s_debut);
        end if;
        v_due := least(app.arrondi_au_pair(v_due, a.exposant), s_base - s_dote);
      end if;
      v_due := greatest(v_due, 0);

      -- Cette part court jusqu'à la fin du mois de la prochaine dépréciation, ou de l'exercice.
      v_apres := null;
      if v_reste_un then
        v_apres := greatest(extract(year from d.at)::integer * 12 + extract(month from d.at)::integer,
                            v_debut);
        if v_apres > v_fin_exercice then v_apres := null; end if;
      end if;
      v_jusque := coalesce(v_apres, v_fin_exercice);

      if v_jusque > v_de then
        v_part := case when v_jusque = v_fin_exercice then v_due
                       else app.arrondi_au_pair(
                              v_due * (v_jusque - v_de) * c_precis / (v_fin_exercice - v_de),
                              a.exposant) end;
        v_cumul := v_cumul + v_part;
        s_dote := s_dote + v_part;
        -- La date demandée coupe la part : le mois entamé compte.
        if v_au > v_de then
          v_mois := v_mois + least(v_au, v_jusque) - v_de;
          v_dotation := v_dotation
            + case when v_au >= v_jusque then v_part
                   else app.arrondi_au_pair(
                          v_part * (v_au - v_de) * c_precis / (v_jusque - v_de), a.exposant) end;
        end if;
      end if;
      exit when v_apres is null;

      v_depreciee := v_depreciee + d.mouvement;
      s_origine := false;
      s_debut := v_jusque;
      s_base := greatest(a.brute - v_cumul - v_depreciee - a.residuelle, 0);
      s_dote := 0;
      v_de := v_jusque;
      fetch v_evenements into d;
      v_reste_un := found;
    end loop;

    v_cumul_rendu := v_cumul_rendu + v_dotation;
    exercice := v_annee;
    mois := v_mois;
    dotation := v_dotation;
    cumul := v_cumul_rendu;
    return next;
    exit when s_base <= s_dote and not v_reste_un;
  end loop;
  close v_evenements;
end
$function$;

commit;
