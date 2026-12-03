-- La quittance qui règle une facture se prouve par ses propres lignes (OCR-38, 1er décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Recette du 27 novembre (OCR-38) : la quittance d'une vente (« Montant TTC de la facture »,
-- « Retenue à la source (certificat remis) » ou « Avoir … », puis « Net reçu ») n'était pas lue.
-- La grille `recu_quittance` ne connaissait que la quittance de LOYER : sa preuve P01a
-- (montant reçu = loyer + TVA + charges + timbre − retenue) prenait le TTC de la facture pour un
-- loyer et la retenue imprimée pour une retenue sur loyer. Au banc du jeu mensuel (20 quittances
-- en texte) : 14 valeurs de loyer et 12 retenues INVENTÉES — la pièce n'imprime aucun loyer —,
-- et un net reçu non prouvé sur six pièces.
--
-- ================================================================== CE QUI CHANGE
--
-- Additif : la preuve du loyer reste, et ne se joue plus que si « Loyer » est imprimé
-- (`si_annoncee`, comme les variantes de retenue de la facture). Une variante de plus,
-- `facture_reglee` :
--
--   P01b   montant reçu = TTC de la facture − retenue à la source − avoir déduit
--          (la retenue et l'avoir sont facultatifs : imprimés ou absents, jamais devinés)
--
-- et trois champs que la pièce imprime : le TTC de la facture réglée, la retenue à la source
-- opérée au règlement, l'avoir déduit. Ils reprennent les concepts de la facture (TTC, retenue) ;
-- l'avoir déduit a le sien. « Facture réglée » devient un repère de la facture visée.
--
-- INCERTAIN : les repères arabes de ces trois champs ne sont pas relevés (aucune quittance
-- arabe dans le jeu) ; ils s'ajoutent sans déploiement dès qu'une pièce les porte.
-- R4 : aucun taux ni seuil ici. R7 : aucune pièce lue ne change d'issue, la preuve du loyer
-- se joue encore sur toute quittance qui imprime « Loyer ». REJEU (R11) : aucune horloge.

begin;

insert into ref.concepts (pack_version_id, code, libelle, expert, porte_sur_une_partie, statut, valid_from)
select p.id, 'avoir_deduit', 'Avoir déduit du règlement', 'montant', false, 'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN'
   and not exists (select 1 from ref.concepts c where c.pack_version_id = p.id and c.code = 'avoir_deduit');

insert into ref.grille_champs (grille_id, parcelle, code, libelle, type, obligatoire, condition,
                               reperes_fr, reperes_ar, format_code, groupe, fondement,
                               source_fondement, statut, concept_id, role, repetee)
select g.id, 'Montants', v.code, v.libelle, 'montant', 'non', null,
       v.reperes_fr, '{}'::text[], null, null,
       'pratique (quittance d''une facture de vente)', 'pratique', 'defaut_a_valider', k.id, null, false
  from ref.grilles g
 cross join (values
   ('ttc_facture_reglee', 'Montant TTC de la facture réglée', 'total_ttc',
    array['Montant TTC de la facture']::text[]),
   ('retenue_source_reglement', 'Retenue à la source opérée au règlement', 'retenue_source',
    array['Retenue à la source']::text[]),
   ('avoir_deduit', 'Avoir déduit du règlement', 'avoir_deduit',
    array['Avoir']::text[])
 ) as v(code, libelle, concept, reperes_fr)
  join ref.concepts k on k.pack_version_id = g.pack_version_id and k.code = v.concept
 where g.code = 'recu_quittance'
   and not exists (select 1 from ref.grille_champs x where x.grille_id = g.id and x.code = v.code);

update ref.grille_champs c
   set reperes_fr = c.reperes_fr || array['Facture réglée']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'recu_quittance' and c.code = 'ref_facture_reglee'
   and not ('Facture réglée' = any (c.reperes_fr));

-- La preuve du loyer ne se joue que sur une quittance qui imprime un loyer.
update ref.grille_preuves p
   set expression = p.expression || '{"si_annoncee": "montant_loyer_principal"}'::jsonb
  from ref.grilles g
 where g.id = p.grille_id and g.code = 'recu_quittance' and p.code = 'P01a'
   and not (p.expression ? 'si_annoncee');

insert into ref.grille_preuves (grille_id, code, regle, genre, expression, statut, variante)
select g.id, 'P01b',
       'Quittance d''une facture : montant reçu = TTC de la facture − retenue à la source − avoir déduit (facultatifs, jamais devinés) — ajouté par Malica',
       'arithmetique',
       '{"op": "somme", "total": "montant_recu", "parties": ["ttc_facture_reglee", "-retenue_source_reglement?", "-avoir_deduit?"], "si_annoncee": "ttc_facture_reglee"}'::jsonb,
       'defaut_a_valider', 'facture_reglee'
  from ref.grilles g
 where g.code = 'recu_quittance'
   and not exists (select 1 from ref.grille_preuves x where x.grille_id = g.id and x.code = 'P01b');

do $$
declare n integer; m integer;
begin
  select count(*) into n from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
   where g.code = 'recu_quittance'
     and c.code in ('ttc_facture_reglee', 'retenue_source_reglement', 'avoir_deduit');
  select count(*) into m from ref.grilles where code = 'recu_quittance';
  if n <> 3 * m then
    raise exception 'recu_quittance : % champ(s) de règlement, % attendus', n, 3 * m;
  end if;
  select count(*) into n from ref.grille_preuves p join ref.grilles g on g.id = p.grille_id
   where g.code = 'recu_quittance' and p.code = 'P01b';
  if n <> m then
    raise exception 'recu_quittance : % preuve(s) P01b, % attendue(s)', n, m;
  end if;
end $$;

commit;
