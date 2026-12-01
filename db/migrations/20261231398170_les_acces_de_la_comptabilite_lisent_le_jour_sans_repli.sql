-- Les cinq portes `acces_*` de la comptabilité datent leur geste (proposition, réponse, arrêt, changement d'offre)
-- par `plateforme.jour_de_la_plateforme()`, qui retombe sur le jour de la SESSION quand aucun émetteur n'est en
-- vigueur. Or ce jour décide de la frontière de période où la prise en charge prend effet (R6) : un fait de
-- facturation ne se date pas d'un jour deviné. Elles lisent maintenant `facturation.jour_de_la_plateforme()`, qui
-- lève `refus.referentiel.manquant` sans émetteur, nommément (même règle que 20261231398110).
-- Les corps sont relus dans leur définition en vigueur et corrigés par remplacement de texte vérifié.

begin;

do $mig$
declare
  v_f regprocedure;
  v_def text;
begin
  foreach v_f in array array[
    'public.acces_arreter(uuid)'::regprocedure,
    'public.acces_changer_offre(uuid,text)'::regprocedure,
    'public.acces_descente_repondre(uuid,boolean)'::regprocedure,
    'public.acces_proposer(uuid,uuid,text)'::regprocedure,
    'public.acces_repondre(uuid,boolean)'::regprocedure
  ] loop
    v_def := pg_get_functiondef(v_f);
    if position('plateforme.jour_de_la_plateforme()' in v_def) = 0 then
      raise exception '% n''a pas la forme attendue : le lecteur tolérant du jour est introuvable', v_f;
    end if;
    execute replace(v_def, 'plateforme.jour_de_la_plateforme()', 'facturation.jour_de_la_plateforme()');
    if position('plateforme.jour_de_la_plateforme()' in pg_get_functiondef(v_f)) > 0 then
      raise exception '% lit encore le lecteur tolérant', v_f;
    end if;
  end loop;
end
$mig$;

commit;
