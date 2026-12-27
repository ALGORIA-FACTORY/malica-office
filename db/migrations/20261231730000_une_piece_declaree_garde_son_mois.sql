-- Une pièce déclarée garde son mois de TVA (27 décembre 2026).
--
-- Constat, par essai sur base fictive : dès que la déclaration de TVA d'un mois était faite,
-- `app.jour_d_imputation_tva` envoyait TOUTES les pièces de ce mois au jour de leur arrivée, y
-- compris celles arrivées avant la déclaration. Une facture d'octobre inscrite en novembre, puis
-- déclarée avec octobre, pesait donc aussi dans novembre.
--
-- Règle : l'arrivée se compare au jour de la déclaration (`fait_le`). Seule une pièce arrivée
-- après ce jour passe au mois de son arrivée. Le jour même compte comme « avant » : la base ne
-- garde que des jours, et reporter une pièce déjà déclarée la compterait deux fois.
--
-- `app.tva_declaree_le` devient la seule lecture de ce jour ; `app.mois_tva_declare` s'y appuie.
-- L'obligation se lit dans la juridiction de la société.

begin;

create or replace function app.tva_declaree_le(p_tenant uuid, p_jour date)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select min(e.fait_le)
    from schedule.echeances e
    join identity.organizations s on s.id = e.tenant_id
   where e.tenant_id = p_tenant
     and e.period = to_char(p_jour, 'YYYY-MM')
     and e.fait_le is not null
     and exists (select 1 from ref.fiscal_obligations o
                  where o.jurisdiction = s.jurisdiction and o.code = e.kind
                    and o.exige_assujettissement_tva)
$$;
comment on function app.tva_declaree_le(uuid, date) is
  'Le jour où la TVA du mois de `p_jour` a été déclarée ; nul : pas encore.';
revoke all on function app.tva_declaree_le(uuid, date) from public, anon;
grant execute on function app.tva_declaree_le(uuid, date) to authenticated;

create or replace function app.mois_tva_declare(p_tenant uuid, p_jour date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.tva_declaree_le(p_tenant, p_jour) is not null
$$;

CREATE OR REPLACE FUNCTION app.jour_d_imputation_tva(p_tenant uuid, p_piece uuid, p_jour date, p_arrivee date, p_regle text)
 RETURNS TABLE(exigibilite text, jour date, reserve text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $$
declare
  v_mois     date := date_trunc('month', p_jour)::date;
  v_versions uuid[];
  v_premier  date;
  v_dernier  date;
  v_eteint   bigint;
  v_exigible date := p_jour;
  v_reserve  text;
  v_actuel   date;
begin
  -- Les encaissements (ou décaissements) d'un mois ANTÉRIEUR à la facture :
  -- les seuls qui avancent l'exigibilité d'un service.
  if p_regle in ('exigibilite_calculee', 'date_facture_alerte') then
    -- Les règlements de toutes les versions de la pièce. Une pièce qu'aucune
    -- reprise ne touche est sa seule version : la chaîne (`app.versions_de_la_piece`,
    -- près d'une milliseconde) ne se lit que pour une pièce reprise. Dans une
    -- variable : un argument qui porte une sous-requête empêcherait
    -- PostgreSQL de déplier `app.reglements_vivants`.
    v_versions := case when exists (select 1 from capture.remplacements r
                                     where r.piece_id = p_piece or r.remplacee_par = p_piece)
                       then array(select app.versions_de_la_piece(p_piece))
                       else array[p_piece] end;
    select min(r.paye_le), max(r.paye_le), sum(r.eteint_mineur)
      into v_premier, v_dernier, v_eteint
      from app.reglements_vivants(v_versions) r
     where r.paye_le < v_mois;
    if v_premier is not null then
      if date_trunc('month', v_premier) = date_trunc('month', v_dernier)
         and v_eteint >= capture.ttc_mineur(app.version_courante(p_piece)) then
        v_exigible := v_premier;
      else
        v_reserve := 'encaissement_partiel';
      end if;
    end if;
  end if;

  -- Un mois déclaré ne se réécrit pas : une pièce arrivée APRÈS la déclaration passe au jour de
  -- son arrivée. Arrivée le jour même ou avant, elle y a sa place et la garde.
  v_actuel := case when p_arrivee > app.tva_declaree_le(p_tenant, p_jour)
                   then p_arrivee else p_jour end;

  exigibilite := 'livraison';
  jour := v_actuel;
  reserve := null;
  return next;

  exigibilite := 'encaissement';
  if p_regle = 'exigibilite_calculee' then
    jour := case when v_exigible = p_jour then v_actuel
                 when p_arrivee > app.tva_declaree_le(p_tenant, v_exigible) then p_arrivee
                 else v_exigible end;
    reserve := v_reserve;
  else
    jour := v_actuel;
    reserve := case when p_regle = 'date_facture_alerte' and v_premier is not null
                    then 'exigibilite_anterieure' end;
  end if;
  return next;

  -- Indécidable : la date de la facture ; une réserve seulement quand la
  -- nature changerait le mois (un encaissement antérieur existe).
  exigibilite := null;
  jour := v_actuel;
  reserve := case when v_premier is null then null
                  when p_regle = 'exigibilite_calculee' then 'nature_indecidable'
                  when p_regle = 'date_facture_alerte' then 'exigibilite_anterieure' end;
  return next;
end
$$;

commit;
