-- Les portes publiques lisent le jour de la plateforme sans repli sur la date de session (S1, T14).
--
-- `plateforme.jour_de_la_plateforme()` retombait sur `current_date` (le jour de la SESSION, qui peut
-- différer du jour de la plateforme d'une journée) quand aucun émetteur n'est en vigueur. S1
-- (20261231397100) l'a gardée « avant quatre portes publiques » qui la lisent avant de refuser
-- `paiement_indisponible`. Les portes qui la lisent sont aujourd'hui `forfait_demander`,
-- `annuel_souscrire`, `mon_annuel`, `forfait_changer` et `facturation.descente_programmer` : toutes lisent
-- désormais le jour par `facturation.jour_de_la_plateforme()` (qui lève `refus.referentiel.manquant`
-- quand le jour n'existe pas), sans jamais deviner :
--   - `facturation.emetteur_en_vigueur()` dit s'il existe un émetteur en vigueur (la seule question que
--     posait le repli) ; `facturation.jour_de_la_plateforme_ou_null()` rend le jour, ou `null` sans émetteur ;
--   - `mon_annuel` (une lecture) rend son état fermé `paiement_indisponible` avec un jour `null`, au lieu
--     d'un jour de session ; `annuel_souscrire` le refuse (`refus.annuel.ferme`, motif `paiement_indisponible`) ;
--   - `forfait_demander` refuse d'emblée `refus.forfait.paiement_indisponible` sans émetteur : aucun jour,
--     donc aucun changement d'offre à chiffrer ; `forfait_changer` et `descente_programmer` lisent le jour
--     strict (la seconde ne le lit que périmètre ouvert, donc émetteur désigné).
-- Reste le seul lecteur tolérant : le déclencheur `le_statut_inscrit_le_service` (20261231397400) qui date
-- un changement de statut et ne doit pas dépendre de l'émetteur (une licence suspendue sans émetteur ne
-- facture rien : il n'existe alors aucune période dont le jour pourrait être faux).
-- Les corps sont RELUS dans leur définition en vigueur (d'autres lots les ont modifiés) et corrigés par
-- remplacement de texte vérifié : un texte absent arrête la migration au lieu d'écraser une correction.

begin;

create or replace function facturation.emetteur_en_vigueur()
 returns boolean
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  perform plateforme.fuseau_de_la_plateforme();
  return true;
exception when no_data_found then
  return false;
end
$function$;

create or replace function facturation.jour_de_la_plateforme_ou_null()
 returns date
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  if not facturation.emetteur_en_vigueur() then
    return null;
  end if;
  return facturation.jour_de_la_plateforme();
end
$function$;

revoke all on function facturation.emetteur_en_vigueur() from public, anon, authenticated;
revoke all on function facturation.jour_de_la_plateforme_ou_null() from public, anon, authenticated;

-- `forfait_changer` appartient au rôle « portier » (écriture bornée de l'historique de forfait) : il lit le
-- jour strict comme il lisait le lecteur tolérant, que ce rôle pouvait exécuter.
do $mig$
begin
  if exists (select 1 from pg_roles where rolname = 'portier') then
    grant execute on function facturation.jour_de_la_plateforme() to portier;
  end if;
end
$mig$;

do $mig$
declare
  v_def  text;
  v_nouv text;
  v_cas  constant text :=
    'case\s+when\s+exists\s*\(select 1 from facturation\.emetteurs em where em\.valide_des <= plateforme\.jour_de_la_plateforme\(\)\)\s+then\s+plateforme\.jour_de_la_plateforme\(\)\s+end';
  v_gar  constant text :=
    'exists\s*\(select 1 from facturation\.emetteurs em where em\.valide_des <= plateforme\.jour_de_la_plateforme\(\)\)';
  v_porte text;
begin
  foreach v_porte in array array['public.forfait_demander(text,uuid)', 'public.annuel_souscrire(uuid)',
                                 'public.mon_annuel(uuid)', 'public.forfait_changer(text,uuid,date)',
                                 'facturation.descente_programmer(uuid,text,uuid)']
  loop
    v_def := pg_get_functiondef(v_porte::regprocedure);
    v_nouv := v_def;
    if v_porte = 'public.mon_annuel(uuid)' then
      v_nouv := replace(v_nouv, 'plateforme.jour_de_la_plateforme()',
                        'facturation.jour_de_la_plateforme_ou_null()');
    else
      v_nouv := regexp_replace(v_nouv, v_cas, 'facturation.jour_de_la_plateforme_ou_null()', 'g');
      v_nouv := regexp_replace(v_nouv, v_gar, 'facturation.emetteur_en_vigueur()', 'g');
      v_nouv := replace(v_nouv, 'plateforme.jour_de_la_plateforme()',
                        'facturation.jour_de_la_plateforme()');
    end if;
    if v_porte = 'public.forfait_demander(text,uuid)' then
      -- Aucun émetteur : aucun jour, donc aucun changement d'offre à chiffrer.
      v_nouv := regexp_replace(v_nouv, E'\\nbegin\\n',
        E'\nbegin\n  if not facturation.emetteur_en_vigueur() then\n'
        || E'    raise exception ''refus.forfait.paiement_indisponible'' using errcode = ''check_violation'';\n'
        || E'  end if;\n');
    end if;
    if v_nouv = v_def or position('plateforme.jour_de_la_plateforme' in v_nouv) <> 0 then
      raise exception '% n''a pas la forme attendue : la lecture du jour ne se corrige pas', v_porte;
    end if;
    execute v_nouv;
  end loop;
end
$mig$;

comment on function plateforme.jour_de_la_plateforme() is
  'Lecteur tolérant du jour, réservé au déclencheur de statut de licence (jour de session sans émetteur). '
  'Tout ce qui facture ou refuse lit facturation.jour_de_la_plateforme() ou facturation.jour_de_la_plateforme_ou_null().';

commit;
