-- Un montant se lit avec son droit, aussi quand une fonction le rend.
--
-- Une fonction `security definer` ne passe par aucune politique de lecture : elle porte la règle
-- elle-même.
--   - Les pièces à prendre dans la TVA et celles hors du calcul : à qui lit la pièce, ou voit toute
--     la société.
--   - Le crédit de TVA reporté et les factures à réévaluer : à qui voit toute la société.
--   - L'en-tête d'une facture d'abonnement : à qui lit la facture.
-- La comptabilité mandatée garde ses accès.
--
-- Le cours de change se saisit par qui supervise le dossier. Quand la société a son comptable et pas
-- de comptabilité mandatée, c'est lui.

begin;

do $droits$
declare
  c_societe constant text := '(select app.orgs_avec_droit(''societe.tout_voir''))';
  v_porte text;
  v_avant text;
  v_apres text;
  v_corps text;
begin
  for v_porte, v_avant, v_apres in values
    ('app.tva_hors_du_calcul(uuid,text,uuid[],uuid[])',
     '   where p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs())',
     '   where p_tenant in ' || c_societe || ' or p_tenant in (select app.engaged_orgs())
      or (p_tenant in (select app.member_orgs()) and app.piece_lisible(d.id))'),
    ('app.tva_a_cocher(uuid,text)',
     '(p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs()))',
     '(p_tenant in ' || c_societe || ' or p_tenant in (select app.engaged_orgs())
          or (p_tenant in (select app.member_orgs()) and app.piece_lisible(e.piece_id)))'),
    ('app.tva_credit_reporte(uuid,text)',
     'p_tenant in (select app.member_orgs())', 'p_tenant in ' || c_societe),
    ('app.reevaluations_a_faire(uuid)',
     'p_dossier in (select app.member_orgs() union select app.engaged_orgs())',
     'p_dossier in ' || c_societe || ' or p_dossier in (select app.engaged_orgs())'),
    ('facturation.entete_de_facture(uuid)',
     'x.payeur_tenant_id in (select app.member_orgs())', 'x.payeur_tenant_id in ' || c_societe),
    ('public.cours_de_change_saisir(uuid,text,text,date,numeric,integer,text,text,uuid,numeric)',
     '       or (not app.livres_tenus_par_le_cabinet(p_org) and app.peut_superviser(p_org))) then',
     '       or p_org in (select app.dossiers_du_comptable_interne())
       or (not app.livres_tenus_par_le_cabinet(p_org) and app.peut_superviser(p_org))) then')
  loop
    v_corps := pg_get_functiondef(v_porte::regprocedure);
    if (length(v_corps) - length(replace(v_corps, v_avant, ''))) <> length(v_avant) then
      raise exception 'règle de lecture introuvable dans %', v_porte;
    end if;
    execute replace(v_corps, v_avant, v_apres);
  end loop;
end;
$droits$;

commit;
