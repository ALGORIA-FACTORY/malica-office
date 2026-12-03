-- Les portes publiques ne devinent plus l'EXISTENCE d'un émetteur ni le jour d'un fait de facturation (S1, T14).
--
-- `plateforme.jour_de_la_plateforme()` retombait sur `current_date` (le jour de la SESSION, qui peut différer du
-- jour de la plateforme) quand aucun émetteur n'est en vigueur ; les portes publiques la lisaient avant de
-- refuser `paiement_indisponible`, et la question « existe-t-il un émetteur ? » se posait avec ce jour deviné.
-- Ici :
--   - `facturation.emetteur_en_vigueur()` répond à cette question sans aucun jour ;
--     `facturation.jour_de_la_plateforme_ou_null()` rend le jour de la plateforme, ou `null` sans émetteur
--     (jamais le jour de la session) ;
--   - `forfait_demander` et `annuel_souscrire` posent leur jour de facturation par `ou_null` et leur garde
--     « émetteur » par `emetteur_en_vigueur` : tout ce qui facture est donc daté du jour de la plateforme, ou
--     refusé (`refus.forfait.paiement_indisponible`, `refus.annuel.ferme`) ; `mon_annuel` (une lecture) lit
--     `ou_null` et rend son état fermé `paiement_indisponible` ; `facturation.descente_programmer` (qui ne lit le
--     jour que périmètre ouvert, donc émetteur désigné) lit le jour strict, qui lève `refus.referentiel.manquant`.
-- RESTE, par choix et prouvé par `les-portes-publiques-lisent-le-jour-sans-repli.test.ts` : le lecteur tolérant sert
-- encore (1) aux lectures de grille de `forfait_demander` et au jour par défaut de `forfait_changer` (un changement
-- gratuit : sans émetteur il ne naît ni demande, ni période, ni facture, tout ce qui facture lève), (2) au
-- déclencheur de statut de licence (20261231397400), qui date un changement de statut et ne doit pas dépendre de
-- l'émetteur. Sans émetteur, aucun fait de facturation ne peut porter un jour de session.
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
                                 'public.mon_annuel(uuid)',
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
      if v_porte = 'facturation.descente_programmer(uuid,text,uuid)' then
        v_nouv := replace(v_nouv, 'plateforme.jour_de_la_plateforme()',
                          'facturation.jour_de_la_plateforme()');
      end if;
    end if;
    if v_nouv = v_def
       or (v_porte <> 'public.forfait_demander(text,uuid)'
           and position('plateforme.jour_de_la_plateforme' in v_nouv) <> 0) then
      raise exception '% n''a pas la forme attendue : la lecture du jour ne se corrige pas', v_porte;
    end if;
    execute v_nouv;
  end loop;
end
$mig$;

comment on function plateforme.jour_de_la_plateforme() is
  'Lecteur tolérant du jour (jour de session SANS émetteur en vigueur) : lectures de grille de forfait_demander, '
  'jour par défaut de forfait_changer, déclencheur de statut de licence. Aucun fait de facturation ne le lit : '
  'ils lisent facturation.jour_de_la_plateforme() ou facturation.jour_de_la_plateforme_ou_null().';

commit;
