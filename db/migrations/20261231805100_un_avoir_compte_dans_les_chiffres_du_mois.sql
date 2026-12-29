-- Un avoir compte dans les chiffres du mois.
--
-- La vue des pièces qui comptent écartait le type « avoir », parce qu'il ne porte pas d'écriture à
-- lui seul : son côté (achat ou vente) se dit à part. Un avoir typé ainsi ne diminuait donc rien. Il
-- compte désormais comme les autres ; qui l'additionne lit son côté (`app.cote_de_la_piece`).

begin;

create or replace view public.pieces_qui_comptent_v with (security_invoker = true) as
 SELECT p.id,
    p.tenant_id,
    p.vis,
    p.status,
    p.document_kind,
    p.transmise_le,
    p.created_at,
        CASE
            WHEN pe.lisible THEN 'cabinet'::text
            ELSE 'lecture'::text
        END AS source,
    p.status = 'lue'::text AS estimation
   FROM capture.pieces p
     JOIN ref.document_types t ON t.code = p.document_kind
     LEFT JOIN app.pieces_prises_en_charge() pe(piece_id, ecriture_id, lisible) ON pe.piece_id = p.id
  WHERE (t.porte_ecriture OR t.signe < 0) AND p.vis <> 'personnel'::app.vis_t AND p.doublon_de IS NULL AND ((p.status = ANY (ARRAY['proposee'::text, 'comptabilisee'::text, 'supervisee'::text])) OR p.status = 'lue'::text AND (( SELECT a.normalisation ->> 'etat'::text
           FROM capture.analyses a
          WHERE a.piece_id = p.id
          ORDER BY a.created_at DESC
         LIMIT 1)) = 'tranche'::text) AND NOT (EXISTS ( SELECT 1
           FROM capture.remplacements r
          WHERE r.piece_id = p.id));

commit;
