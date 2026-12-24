-- La TVA du mois de la société n'attend pas la comptabilité (23 décembre 2026).
--
-- POURQUOI. Sur le pilote, une société suivie par un cabinet voyait « Aucune facture comptée ce
-- mois-ci » tant que ses pièces n'étaient pas envoyées au cabinet : `pieces_qui_comptent_v`
-- n'admettait une pièce seulement LUE (l'estimation) que si personne ne tenait ses livres
-- (20261231120000). La carte de TVA et « Vos charges » restaient vides en attendant.
--
-- LA RÈGLE (décision du CEO, 23 décembre 2026) : la pièce lue dont le jugement a tranché les
-- montants compte tout de suite, en estimation, qu'un cabinet tienne les livres ou non. La
-- comptabilité la corrige ensuite par ses gestes : une pièce retournée sort (son statut n'est plus
-- ni « lue » ni transmis), une pièce classée sans écriture sort (son type ne porte plus
-- d'écriture), un sens changé la déplace (son type), et une pièce prise en charge pèse de ce que
-- le cabinet a inscrit (`source = 'cabinet'`).
--
-- Seule la société lit cette vue (sa carte de TVA, `extraitsTransmis`, et « Vos charges ») ; les
-- chiffres du cabinet passent par ses écritures (`bookedExtracts`) et ne changent pas.

create or replace view public.pieces_qui_comptent_v with (security_invoker = true) as
  select p.id, p.tenant_id, p.vis, p.status, p.document_kind, p.transmise_le, p.created_at,
         case when pe.lisible then 'cabinet' else 'lecture' end as source,
         p.status = 'lue' as estimation
    from capture.pieces p
    join ref.document_types t on t.code = p.document_kind
    left join app.pieces_prises_en_charge() pe on pe.piece_id = p.id
   where t.porte_ecriture
     and p.vis <> 'personnel'::app.vis_t
     and p.doublon_de is null
     and (p.status in ('proposee', 'comptabilisee', 'supervisee')
          or (p.status = 'lue'
              and (select a.normalisation ->> 'etat' from capture.analyses a
                    where a.piece_id = p.id order by a.created_at desc limit 1) = 'tranche'))
     -- Une version précédente n'entre dans aucune déclaration : c'est la
     -- photo qui l'a remplacée qui compte.
     and not exists (select 1 from capture.remplacements r where r.piece_id = p.id);
