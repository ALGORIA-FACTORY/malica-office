-- La note d'une pièce suit le garde des sociétés archivées (F-03).
--
-- `capture.notes_de_piece` (`20261231665090`) est une table d'organisation : une société
-- archivée se lit, elle ne s'écrit plus. Le garde commun (`20261231600600`) n'est posé qu'aux
-- tables qui existaient alors ; il manquait à celle-ci. On le pose à toute table que
-- `app.tables_qu_une_archive_fige()` couvre et qui ne le porte pas encore : aucune table n'est
-- nommée ici.

do $$
declare
  v_table regclass;
begin
  for v_table in
    select t from app.tables_qu_une_archive_fige() t
     where not exists (select 1 from pg_trigger g
                        where g.tgrelid = t and g.tgname = 'une_societe_archivee_ne_s_ecrit_plus')
  loop
    execute format(
      'create trigger une_societe_archivee_ne_s_ecrit_plus
         before insert or update or delete on %s
         for each row execute function app.une_societe_archivee_ne_s_ecrit_plus()', v_table);
  end loop;
end
$$;
