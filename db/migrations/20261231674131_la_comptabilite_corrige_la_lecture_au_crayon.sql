-- La comptabilité qui supervise un dossier corrige la lecture d'une pièce typée (maquette de la
-- revue par chemise, 24 décembre 2026) : un relevé que le moteur n'a pas lu se remplit à la revue.
--
-- `capture_lecture_corriger` s'exécute sous les politiques de son appelant, et l'insertion d'une
-- précision était réservée aux membres du dossier : la base refusait le cabinet. Une politique EN
-- PLUS, bornée à ce que le crayon écrit (`lu.<champ>`) : le type, la date et les parties d'une
-- pièce gardent leurs portes.

begin;

create policy capture_precisions_ins_superviseur on capture.precisions
  for insert
  with check (champ like 'lu.%'
              and app.supervise_le_dossier(tenant_id)
              and app.piece_lisible(piece_id));

comment on policy capture_precisions_ins_superviseur on capture.precisions is
  'Le cabinet qui supervise le dossier corrige la lecture d''une pièce qu''il voit, champ par champ. '
  'Le membre du dossier garde sa politique, `capture_precisions_ins`.';

commit;
