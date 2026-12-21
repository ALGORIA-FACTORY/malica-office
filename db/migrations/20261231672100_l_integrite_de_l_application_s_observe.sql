-- L'attestation Play Integrity de l'application Android, en observation
-- (21 décembre 2026, `apps/api/src/integrite-play.ts`).
--
-- L'étape `integrite` garde le verdict résumé : concordance du défi, motif,
-- niveau de l'appareil, reconnaissance de l'application par Play, licence ;
-- en cas d'échec, le NOM de l'erreur seulement. Jamais le jeton, jamais une
-- valeur personnelle.
--
-- REJEU (R11) : l'étape est posée à l'identique à chaque passage.

begin;

insert into observabilite.etapes (code, cles_autorisees, description) values
  ('integrite', '{concorde,motif,appareil,application,licence,erreur}',
   'L''attestation Play Integrity de l''application Android, observée sans rien refuser.')
on conflict (code) do update
   set cles_autorisees = excluded.cles_autorisees,
       description     = excluded.description;

commit;
