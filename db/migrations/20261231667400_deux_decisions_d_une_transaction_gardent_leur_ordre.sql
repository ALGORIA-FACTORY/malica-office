-- Deux décisions prises dans la même transaction gardent leur ordre (11 décembre 2026).
--
-- POURQUOI. La décision « en vigueur » d'un réglage est la plus récente :
-- `order by decide_le desc, id desc limit 1`. `decide_le` valait `now()`, l'heure du
-- DÉBUT de la transaction : deux décisions prises dans la même transaction portaient la
-- même heure, et l'égalité se tranchait par `id`, un uuid tiré au hasard. La CI l'a
-- montré sur main (l-essai-gratuit-ouvre-sans-payer : 0 jour, puis 14, et la base
-- retenait 0 une fois sur deux).
--
-- CE QUI CHANGE. `decide_le` prend `clock_timestamp()`, l'heure réelle de l'écriture,
-- comme parametrage.reglages_comptables depuis le 8 novembre 2026 : la dernière décision
-- écrite est la dernière en date. Seul le DÉFAUT change ; aucune ligne n'est réécrite.
-- Les colonnes qui portaient un autre défaut (ou aucun) ne sont pas touchées.
do $$
declare
  c record;
begin
  for c in
    select n.nspname as schema_, t.relname as table_
    from pg_attribute a
    join pg_class t on t.oid = a.attrelid and t.relkind = 'r'
    join pg_namespace n on n.oid = t.relnamespace
    join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attname = 'decide_le'
      and not a.attisdropped
      and pg_get_expr(d.adbin, d.adrelid) = 'now()'
  loop
    execute format('alter table %I.%I alter column decide_le set default clock_timestamp()',
                   c.schema_, c.table_);
  end loop;
end
$$;
