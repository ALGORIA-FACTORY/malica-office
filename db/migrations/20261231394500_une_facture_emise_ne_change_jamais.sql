-- Une facture émise ne change jamais : aucune colonne, statut compris.
--
-- ================================================================== POURQUOI
--
-- Décision du CEO du 28 novembre 2026 : « une facture émise ne change jamais ; la correction
-- est un avoir manuel, et rien d'autre ». Mesuré le même jour (audit des prix D8, B4) : le
-- propriétaire de la base peut réécrire HT, TVA et TTC d'une facture émise en restant cohérent
-- avec le CHECK `factures_ttc_coherent`, et il n'existe aucun déclencheur d'immutabilité sur
-- les montants. Seuls `encaissements` et `releve_factures` portaient déjà `app.deny_mutation`.
--
-- ================================================================== CE QUI SE FAIT
--
--   1. Une facture naît, entière, par UN INSERT : toutes ses colonnes (numéro, montants, taux,
--      timbre, payeur, destinataire, client, couverture, ancre, statut) se posent à la
--      naissance. Aucun flux existant ne la réécrit ensuite (relevé des fonctions de la base :
--      aucune ne contient UPDATE ni DELETE sur `factures`). Ses lignes naissent dans la MÊME
--      transaction. Ses encaissements, eux, arrivent plus tard : ils s'ajoutent (INSERT) et
--      ne changent jamais (`app.deny_mutation`, déjà posé : pas de second déclencheur).
--   2. `UPDATE` et `DELETE` de `factures` et de `facture_lignes` : refusés, pour toutes les
--      colonnes, y compris le statut, et y compris pour le propriétaire de la base (un
--      déclencheur s'applique au propriétaire ; seule une migration ou une session qui le lève
--      explicitement le contourne, et un test interdit à toute migration de le faire :
--      `une-facture-emise-ne-change-jamais.test.ts`). TRUNCATE aussi.
--   3. Une ligne ne s'ajoute à une facture que dans la transaction qui l'a fait naître : sinon
--      ajouter une ligne à une facture émise la changerait.
--   4. `facturation.facture_vivante(id)` : l'état « annulée » se DÉRIVE d'un avoir total ; la
--      colonne `statut` n'a plus d'écrivain. Les anciennes valeurs `annulee` et
--      `irrecouvrable` restent lues (une ligne de production a pu les porter : INCERTAIN,
--      `select statut, count(*) from facturation.factures group by 1` à lancer en
--      production avant le nettoyage final qui les retirera du CHECK).
--   5. `facturation.encours_v` : l'état et le reste dû tiennent compte des avoirs émis.
--
-- Hors périmètre ici, volontairement : la fiscalité de l'émission (lot P2), le cœur de
-- facturation (lot P1). Les prédicats `statut <> 'annulee'` des fonctions de P1 se
-- remplaceront par `facture_vivante` dans leur lot.

begin;

-- --- 1 et 2. Le gel ---------------------------------------------------------------------

create or replace function facturation.une_facture_emise_ne_change_jamais()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'refus.facture.figee' using errcode = 'restrict_violation',
    detail = format('%s interdit sur %s.%s : une facture émise ne change jamais, '
                    'une erreur se corrige par un avoir manuel depuis la tour',
                    tg_op, tg_table_schema, tg_table_name);
end
$$;
revoke all on function facturation.une_facture_emise_ne_change_jamais() from public;

create trigger une_facture_emise_ne_change_jamais
  before update or delete on facturation.factures
  for each row execute function facturation.une_facture_emise_ne_change_jamais();

create trigger une_ligne_emise_ne_change_jamais
  before update or delete on facturation.facture_lignes
  for each row execute function facturation.une_facture_emise_ne_change_jamais();

create trigger une_facture_ne_se_vide_jamais
  before truncate on facturation.factures
  for each statement execute function facturation.une_facture_emise_ne_change_jamais();

create trigger une_ligne_ne_se_vide_jamais
  before truncate on facturation.facture_lignes
  for each statement execute function facturation.une_facture_emise_ne_change_jamais();

-- --- 3. Une ligne naît avec sa facture, jamais après -------------------------------------
-- `created_at` vaut `now()` : l'instant de la transaction qui a fait naître la facture. Une
-- ligne posée plus tard, par une autre transaction, s'ajouterait à une facture émise.

create or replace function facturation.une_ligne_nait_avec_sa_facture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from facturation.factures f
                  where f.id = new.facture_id and f.created_at = now()) then
    raise exception 'refus.facture.figee' using errcode = 'restrict_violation',
      detail = 'une ligne ne s''ajoute qu''à une facture née dans la même transaction';
  end if;
  return new;
end
$$;
revoke all on function facturation.une_ligne_nait_avec_sa_facture() from public;

create trigger une_ligne_nait_avec_sa_facture
  before insert on facturation.facture_lignes
  for each row execute function facturation.une_ligne_nait_avec_sa_facture();

-- --- 4. Vivante : dérivée, plus jamais écrite --------------------------------------------

create or replace function facturation.facture_vivante(p_facture uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select f.avoir_de is null
        -- Lues tant que le nettoyage final n'a pas retiré ces valeurs du CHECK.
        and f.statut not in ('annulee', 'irrecouvrable')
        and not (f.montant_ht::numeric > 0
                 and coalesce((select sum(-a.montant_ht::numeric)
                                 from facturation.factures a where a.avoir_de = f.id), 0)
                     >= f.montant_ht::numeric)
       from facturation.factures f
      where f.id = p_facture),
    false)
$$;
revoke all on function facturation.facture_vivante(uuid) from public, anon;
grant execute on function facturation.facture_vivante(uuid) to authenticated, malica_api;
comment on function facturation.facture_vivante(uuid) is
  'Une facture est vivante tant qu''un avoir total ne l''a pas soldée : l''état se dérive, '
  'la colonne statut n''a plus d''écrivain (décision du CEO du 28 novembre 2026).';

-- --- 5. L'encours tient compte des avoirs -------------------------------------------------
-- Les colonnes d'avant gardent leur nom, leur type et leur place ; `credite` s'ajoute.
-- Une facture soldée par un avoir total ne réclame plus rien (le timbre non reversé ne
-- relance personne).

create or replace view facturation.encours_v with (security_invoker = true) as
  select f.id as facture_id,
         f.licence_id,
         f.numero,
         f.periode,
         f.emise_le,
         f.echeance_le,
         f.montant_ttc,
         coalesce(e.encaisse, 0::numeric) as encaisse,
         case when facturation.facture_vivante(f.id)
              then greatest(0::numeric,
                            f.montant_ttc::numeric - coalesce(c.credite, 0::numeric)
                            - coalesce(e.encaisse, 0::numeric))
              else 0::numeric end as reste_du,
         case
           when not facturation.facture_vivante(f.id) then 'annulee'
           when coalesce(e.encaisse, 0::numeric)
                >= f.montant_ttc::numeric - coalesce(c.credite, 0::numeric) then 'payee'
           when coalesce(e.encaisse, 0::numeric) > 0::numeric then 'partielle'
           when f.echeance_le < current_date then 'en_retard'
           else 'a_echoir'
         end as etat,
         greatest(0, current_date - f.echeance_le) as jours_de_retard,
         coalesce(c.credite, 0::numeric) as credite
    from facturation.factures f
    left join lateral (select sum(en.montant::numeric) as encaisse
                         from facturation.encaissements en
                        where en.facture_id = f.id) e on true
    left join lateral (select sum(-a.montant_ttc::numeric) as credite
                         from facturation.factures a
                        where a.avoir_de = f.id) c on true
   where f.avoir_de is null;

commit;
