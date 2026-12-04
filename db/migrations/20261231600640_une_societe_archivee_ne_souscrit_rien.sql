-- Une société archivée ne souscrit ni ne paie rien (re-test famille F, 4 décembre 2026, F-18).
--
-- CE QUI ÉTAIT FAUX. Le garde de 20261231600600 laisse `facturation` hors de son champ (la
-- facturation a ses propres règles d'archivage, SOC-05). Depuis que le dirigeant voit sa société
-- archivée (F-02), il atteignait « Passer à l'abonnement » : une demande de montée
-- (`conversion_essai`) et un paiement en ligne sont nés, puis ont été marqués `paye`, sur une
-- société archivée. Encaisser une société archivée est une faute.
--
-- CE QUE POSE CETTE MIGRATION. Un seul garde, `facturation.une_societe_archivee_ne_souscrit_rien()`,
-- déclencheur d'insertion posé sur les trois tables où naît un geste payant :
--   - `facturation.montees_demandees` (la montée, la conversion de l'essai) ;
--   - `facturation.paiements_en_ligne` (tout paiement : montée, forfait, recharge, annuel, facture) ;
--   - `facturation.paiement_evenements` (le lien de paiement créé, le paiement constaté).
-- Il refuse par `refus.societe.archivee` quand la société que la ligne nomme est archivée (la
-- société de la montée, ou celle qui paie), ou quand la licence n'a plus aucune société vivante.
-- Une licence qui garde une société vivante paie pour elle : rien ne change. Ne sont pas visés,
-- comme au garde de 600600 : l'opérateur de la plateforme, les tâches du serveur (le retour du
-- prestataire, sans personne derrière l'appel) et les comptes de service. Rien n'est modifié ni
-- effacé de ce qui existe.
--
-- REJEU (R11) : `create or replace`, `drop trigger if exists`. Aucune donnée écrite.

begin;

create or replace function facturation.une_societe_archivee_ne_souscrit_rien()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paiement facturation.paiements_en_ligne%rowtype;
  v_societe  uuid;
  v_licence  uuid;
begin
  if (auth.uid() is null and app.api_tenant() is null)
     or (select app.service()) is not null then
    return new;
  end if;
  if tg_table_name = 'montees_demandees' then
    v_societe := new.par_societe;
    v_licence := new.licence_id;
  else
    if tg_table_name = 'paiements_en_ligne' then
      v_paiement := new;
    else
      select * into v_paiement from facturation.paiements_en_ligne p where p.id = new.paiement_id;
    end if;
    v_licence := v_paiement.licence_id;
    v_societe := coalesce(v_paiement.payeur_tenant_id,
                          (select m.par_societe from facturation.montees_demandees m
                            where m.id = v_paiement.montee_demandee_id));
  end if;
  if (exists (select 1 from identity.organizations o
               where o.id = v_societe and o.archived_at is not null)
      or (v_licence is not null
          and exists (select 1 from facturation.licence_organisations lo
                       where lo.licence_id = v_licence)
          and not exists (select 1 from facturation.licence_organisations lo
                            join identity.organizations o on o.id = lo.tenant_id
                           where lo.licence_id = v_licence and o.archived_at is null)))
     and not app.is_platform() then
    raise exception 'refus.societe.archivee'
      using errcode = '42501', hint = 'organisation.archivee';
  end if;
  return new;
end
$$;

revoke all on function facturation.une_societe_archivee_ne_souscrit_rien() from public, anon, authenticated;

drop trigger if exists une_societe_archivee_ne_souscrit_rien on facturation.montees_demandees;
create trigger une_societe_archivee_ne_souscrit_rien
  before insert on facturation.montees_demandees
  for each row execute function facturation.une_societe_archivee_ne_souscrit_rien();

drop trigger if exists une_societe_archivee_ne_souscrit_rien on facturation.paiements_en_ligne;
create trigger une_societe_archivee_ne_souscrit_rien
  before insert on facturation.paiements_en_ligne
  for each row execute function facturation.une_societe_archivee_ne_souscrit_rien();

drop trigger if exists une_societe_archivee_ne_souscrit_rien on facturation.paiement_evenements;
create trigger une_societe_archivee_ne_souscrit_rien
  before insert on facturation.paiement_evenements
  for each row execute function facturation.une_societe_archivee_ne_souscrit_rien();

commit;
