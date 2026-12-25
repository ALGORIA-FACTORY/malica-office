-- La relecture en grand de la zone que le moteur signale s'allume (25 décembre 2026, décision du
-- dirigeant : « tout doit s'allumer »).
--
-- Livrée éteinte par 20261231684500. Le second lecteur LOCAL relit la zone signalée ; rien ne sort
-- du serveur, aucun modèle n'est appelé, aucun coût d'appel. La relecture n'est gardée que si elle
-- prouve les lignes sans rien perdre. Pour revenir en arrière : remettre la valeur à 0.
--
-- _Gardé par_ apps/api/src/malica/lecture/relecture-haute-definition.test.ts.

update ref.socle_params s
   set value_num = 1
  from ref.jurisdiction_packs p
 where p.id = s.pack_version_id
   and p.jurisdiction = 'TN'
   and s.code = 'lecture.relecture_haute_definition';

do $$
begin
  if not exists (select 1 from ref.socle_params
                  where code = 'lecture.relecture_haute_definition' and value_num = 1) then
    raise exception 'la relecture en grand n''est pas allumée';
  end if;
end $$;
