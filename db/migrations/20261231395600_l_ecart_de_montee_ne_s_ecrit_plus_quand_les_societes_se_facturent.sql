-- L'écart de montée ne s'écrit plus quand les sociétés se facturent par période (lot P1, jalon J5).
--
-- Sous la règle simple, une montée n'a plus d'« écart du titulaire » : la période repart, le client paie
-- un cycle plein moins la valeur non utilisée (`devis_de_periode`). Le déclencheur du forfait ne note
-- donc plus cet écart (qui alimentait la facture « complément » et la franchise de la comptabilité) tant
-- que le périmètre des sociétés est ouvert. Périmètre coupé : le chemin historique de la franchise de la
-- comptabilité (lot P4) garde son écart, inchangé.

begin;

create or replace function facturation.forfait_dit_ce_qui_reste_du()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_avant    facturation.forfait_historique;
  v_gardee   facturation.forfait_historique;
  v_prix     numeric := (ref.offre_a(new.offre_code, new.offre_depuis)).prix_mensuel_ht;
  v_prix_av  numeric;
  v_prix_g   numeric;
  v_echeance date;
begin
  select h.* into v_avant
    from facturation.forfait_historique h
   where h.licence_id = new.licence_id and h.effet_au = new.effet_du
   order by h.rang desc
   limit 1;
  if v_avant.id is null then
    return new;
  end if;
  v_prix_av := (ref.offre_a(v_avant.offre_code, v_avant.offre_depuis)).prix_mensuel_ht;

  if v_avant.garde_jusqu_au > new.effet_du then
    select h.* into v_gardee
      from facturation.forfait_historique h where h.id = v_avant.garde_forfait_id;
    v_prix_g := (ref.offre_a(v_gardee.offre_code, v_gardee.offre_depuis)).prix_mensuel_ht;
  end if;

  if new.motif = 'montee' and not plateforme.facturation_auto_ouverte('pme') then
    new.ecart_titulaire_ht :=
      facturation.ecart_de_montee(new.licence_id, new.offre_code, new.offre_depuis, new.effet_du, v_avant);
  end if;

  if v_gardee.id is not null and v_prix_g >= v_prix then
    new.garde_forfait_id := v_avant.garde_forfait_id;
    new.garde_jusqu_au   := v_avant.garde_jusqu_au;
  elsif v_prix_av > v_prix and coalesce(v_avant.ecart_titulaire_ht, 0) > 0 then
    v_echeance := facturation.echeance_suivante(new.licence_id, new.effet_du);
    if v_echeance > new.effet_du
       and v_avant.effet_du >= (v_echeance - interval '1 month')::date then
      new.garde_forfait_id := v_avant.id;
      new.garde_jusqu_au   := v_echeance;
    end if;
  end if;
  return new;
end $$;

commit;
