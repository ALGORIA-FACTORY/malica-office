-- Un réglage des factures ne se double pas (G-12, retest de la tour du 3 décembre 2026).
--
-- Un double clic sur « Enregistrer » (Tour › Factures) écrivait deux versions identiques dans
-- `plateforme.reglages_factures` (même série, même date, même contenu), donc deux `factures.reglees` au
-- journal. L'écran ne part plus qu'une fois (`useGesteUnique`) ; la base tient la règle pour toute écriture :
--
--   * une version IDENTIQUE à celle qui vaut déjà à la même date (la dernière décidée pour ce jour) est
--     refusée : `refus.facturation.reglage_identique`. Revenir à un réglage d'avant, après un autre, reste
--     un vrai changement et passe ;
--   * les écritures se sérialisent (verrou consultatif de transaction, clé = l'oid de la table) : deux
--     enregistrements concurrents ne peuvent pas, chacun sans voir l'autre, écrire la même version.
--
-- Un déclencheur avant insertion : la règle vaut pour `plateforme.factures_regler` comme pour toute autre
-- porte future, en un seul endroit.
--
-- Gardé par apps/api/src/un-reglage-des-factures-ne-se-double-pas.test.ts.

begin;

create or replace function plateforme.un_reglage_des_factures_ne_se_double_pas()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  d plateforme.reglages_factures;
begin
  perform pg_advisory_xact_lock('plateforme.reglages_factures'::regclass::oid::bigint);
  select x.* into d from plateforme.reglages_factures x
   where x.valide_des = new.valide_des
   order by x.rang desc limit 1;
  if d.id is not null
     and (d.serie, d.chiffres, d.adresse, d.rne, d.site_web, d.conditions_paiement,
          d.banque_titulaire, d.banque_nom, d.banque_agence, d.banque_rib, d.banque_iban,
          d.banque_bic, d.banque_devise, d.jours_echeance)
         is not distinct from
         (new.serie, new.chiffres, new.adresse, new.rne, new.site_web, new.conditions_paiement,
          new.banque_titulaire, new.banque_nom, new.banque_agence, new.banque_rib, new.banque_iban,
          new.banque_bic, new.banque_devise, new.jours_echeance) then
    raise exception 'refus.facturation.reglage_identique' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function plateforme.un_reglage_des_factures_ne_se_double_pas() from public, anon, authenticated;

drop trigger if exists un_reglage_des_factures_ne_se_double_pas on plateforme.reglages_factures;
create trigger un_reglage_des_factures_ne_se_double_pas
  before insert on plateforme.reglages_factures
  for each row execute function plateforme.un_reglage_des_factures_ne_se_double_pas();

commit;
