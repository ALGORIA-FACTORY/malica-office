-- Une pièce se nomme par son propre numéro.
--
-- Constat du 28 décembre 2026 : l'export, la réévaluation à la clôture et le rapprochement
-- choisissaient chacun, parmi toutes les références lues, celle dont le nom ressemble à « facture »,
-- et à défaut n'importe laquelle. Un avoir sortait sous le numéro de la facture qu'il corrige, une
-- pièce sans numéro sous le matricule de son fournisseur. Une lecture incomplète, elle, perdait son
-- numéro bien qu'il soit lu.
--
-- Une seule règle, ici : le numéro de la dernière lecture de la facture, complète ou non. Sans
-- numéro lu, nul : l'appelant n'affiche rien, il n'emprunte rien.
--
-- Sous les droits de l'appelant : les politiques de `capture.extractions` décident de ce qu'il lit.

begin;

create or replace function app.numero_de_la_piece(p_piece uuid) returns text
language sql stable set search_path = '' as $$
  -- Les noms que les lectures ont donnés à ce numéro, dans l'ordre du libellé d'une pièce
  -- (packages/socle, `libelle-de-piece.ts`).
  select coalesce(nullif(btrim(l.dites ->> 'invoice_no'), ''),
                  nullif(btrim(l.dites ->> 'document_no'), ''),
                  nullif(btrim(l.dites ->> 'numero'), ''),
                  nullif(btrim(l.dites ->> 'reference'), ''))
    from (select x.payload -> 'references' as dites
            from capture.extractions x
           where x.piece_id = p_piece and x.contract in ('extract.v1', 'extract.v1.partiel')
           order by x.created_at desc
           limit 1) l
$$;

comment on function app.numero_de_la_piece(uuid) is
  'Le numéro imprimé sur la pièce, tel que sa dernière lecture l''a trouvé ; nul s''il ne l''a pas '
  'été. Jamais le numéro d''une autre pièce, jamais un matricule. L''appelant donne la version '
  'courante (app.version_courante).';

revoke all on function app.numero_de_la_piece(uuid) from public, anon;
grant execute on function app.numero_de_la_piece(uuid) to authenticated;

commit;
