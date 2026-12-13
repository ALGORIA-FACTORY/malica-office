-- La date et le numéro d'une facture ont les libellés d'en-tête qu'elles impriment
-- (12 décembre 2026, lot 2.2 du réveil du sudoku).
--
-- ================================================================== POURQUOI
--
-- Jeu des 50 factures du dirigeant, rejoué avec la grille que la base livre : treize dates
-- d'émission et onze numéros imprimés se taisaient. Plusieurs portaient un libellé
-- qu'aucun repère ne disait :
--
--   — « Date de facture : 3 juillet 2026 » (50/19), « Émise le 05/01/2026 » (50/26),
--     « Invoice date : Jul 1, 2026 » (50/18), « DATE D'ÉMISSION » au-dessus de sa
--     colonne (50/03, 50/28, 50/47) ;
--   — « Invoice No. BP20260712-07 » (50/20) : le repère « Invoice No » existe, mais le
--     libellé normalisé garde sa ponctuation ; « FACTURE N. 0045-B » (50/45).
--
-- Et une date en anglais (« Jul 1, 2026 ») ne se lisait pas : aucun mois anglais au pack,
-- et une date en lettres ne se lisait que jour, mois, année.
--
-- ================================================================== CE QUI CHANGE
--
--   1. `date_emission` (grille « facture ») gagne « Date de facture », « Émission »,
--      « Émise le » et « Invoice date ». `numero_facture` gagne « Invoice No. »
--      et « Facture N. ». Jamais « # » seul : un signe n'est pas un libellé.
--   2. `ref.mois_en_lettres` admet la langue `en`, et le pack tunisien porte les mois
--      anglais, entiers et abrégés (« Jul », « Sept »).
--   3. `ref.conventions_de_date.ordres_en_lettres` : les ordres qu'une date EN LETTRES peut
--      suivre. Le pack tunisien lit jour-mois-année (« 1er juillet 2026 ») et
--      mois-jour-année (« Jul 1, 2026 ») : le nom du mois dit son rang, rien n'est deviné.
--      Les suffixes ordinaux anglais (« 1st », « 2nd », « 3rd », « 4th ») rejoignent
--      « er » et « re ».
--
-- R10 : défauts livrés, que l'expertise corrige. REJEU (R11) : aucune horloge n'écrit dans
-- `ref`.

begin;

-- ===================================================================== 1. LES REPÈRES

update ref.grille_champs c
   set reperes_fr = coalesce(c.reperes_fr, '{}')
                    || array(select r from unnest(array['Date de facture', 'Émission', 'Émise le',
                                                        'Invoice date']) r
                              where not (r = any (coalesce(c.reperes_fr, '{}'))))
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'facture' and c.code = 'date_emission';

update ref.grille_champs c
   set reperes_fr = coalesce(c.reperes_fr, '{}')
                    || array(select r from unnest(array['Invoice No.', 'Facture N.']) r
                              where not (r = any (coalesce(c.reperes_fr, '{}'))))
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'facture' and c.code = 'numero_facture';

-- ===================================================================== 2. LES MOIS ANGLAIS

alter table ref.mois_en_lettres drop constraint mois_en_lettres_langue_check;
alter table ref.mois_en_lettres
  add constraint mois_en_lettres_langue_check check (langue in ('fr', 'ar', 'en'));

insert into ref.mois_en_lettres (pack_version_id, langue, nom, mois, valid_from)
select p.id, 'en', m.nom, m.mois, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('January', 1), ('February', 2), ('March', 3), ('April', 4), ('May', 5), ('June', 6),
   ('July', 7), ('August', 8), ('September', 9), ('October', 10), ('November', 11),
   ('December', 12),
   ('Jan', 1), ('Feb', 2), ('Mar', 3), ('Apr', 4), ('Jun', 6), ('Jul', 7), ('Aug', 8),
   ('Sep', 9), ('Sept', 9), ('Oct', 10), ('Nov', 11), ('Dec', 12)
 ) as m(nom, mois)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, nom, valid_from) do nothing;

-- ===================================================================== 3. L'ORDRE EN LETTRES

alter table ref.conventions_de_date
  add column ordres_en_lettres text[] not null default array['jma'],
  add constraint conventions_de_date_ordres_en_lettres_check check (
    cardinality(ordres_en_lettres) > 0 and ordres_en_lettres <@ array['jma', 'mja']);

comment on column ref.conventions_de_date.ordres_en_lettres is
  'Les ordres qu''une date dont le mois est en lettres peut suivre : jma (« 1er juillet 2026 »), '
  'mja (« Jul 1, 2026 »). Le nom du mois dit son rang : aucun ordre n''est deviné.';

update ref.conventions_de_date c
   set ordres_en_lettres = array['jma', 'mja'],
       suffixes_ordinaux = c.suffixes_ordinaux
                           || array(select s from unnest(array['st', 'nd', 'rd', 'th']) s
                                     where not (s = any (c.suffixes_ordinaux)))
  from ref.jurisdiction_packs p
 where p.id = c.pack_version_id and p.jurisdiction = 'TN' and p.version = '2026.1';

do $$
begin
  if exists (select 1 from ref.grille_champs c
              where exists (select 1 from unnest(c.reperes_fr || coalesce(c.reperes_ar, '{}')) r
                             where btrim(r, ' #.:') = '')) then
    raise exception 'un repère sans lettre ni chiffre (« # » seul) n''est pas un libellé';
  end if;
  if not exists (select 1 from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
                  where g.code = 'facture' and c.code = 'date_emission'
                    and 'Invoice date' = any (c.reperes_fr)) then
    raise exception 'date_emission : les libellés d''en-tête manquent';
  end if;
end $$;

commit;
