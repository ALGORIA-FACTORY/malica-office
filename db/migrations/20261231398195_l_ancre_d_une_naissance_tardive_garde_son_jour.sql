-- L'ancre d'une licence née avant la part de son titulaire ne se perd plus après un mois court (oracle de
-- facturation, famille f « depart-sans-facture », mesuré le 31 janvier 2027).
--
-- Une licence née le 31 janvier dont la comptabilité paie tout n'a aucune période à payer par son titulaire :
-- ses cycles courent, sans facture. Quand la comptabilité part, à la frontière du 28 février, la part du
-- titulaire naît (`naissance`) : `periode_due` posait alors l'ancre au jour où elle naît (le 28), et la
-- période allait du 28 février au 28 mars au lieu du 31 mars. Une échéance anniversaire se compte depuis l'ancre
-- de la licence (`echeance_de`), jamais depuis la dernière frontière : l'ancre du 31 survit aux mois courts.
--
-- La naissance garde donc l'ancre de la licence (son premier jour dans l'historique des forfaits) quand son
-- premier jour est une frontière de cette ancre ; sinon (une part qui naît hors cycle) l'ancre est ce jour,
-- comme avant. Les autres causes (conversion d'essai, réactivation, montée, reprise) ne changent pas.
-- Corps relu dans sa définition en vigueur, corrigé par remplacement vérifié.

begin;

do $mig$
declare
  v_def  text;
  v_neuf text;
begin
  v_def := pg_get_functiondef('facturation.periode_due(uuid,date)'::regprocedure);
  v_neuf := replace(v_def,
    E'      ''le'', v_du, ''ancre'', v_du);\n  end if;',
    E'      ''le'', v_du, ''ancre'',\n      case when not exists (select 1 from facturation.essais s\n                             where s.licence_id = p_licence and s.converti_le is not null)\n                and v_origine is not null and v_origine < v_du\n                and (facturation.echeance_de(v_origine, v_du)).debut = v_du\n           then v_origine else v_du end);\n  end if;');
  if v_neuf = v_def then raise exception 'periode_due : la naissance est introuvable'; end if;
  v_def := v_neuf;
  v_neuf := replace(v_def, E'  o       record;\nbegin\n  select x.* into l',
    E'  o       record;\n  v_origine date;\nbegin\n  select x.* into l');
  if v_neuf = v_def then raise exception 'periode_due : la déclaration est introuvable'; end if;
  v_def := v_neuf;
  v_neuf := replace(v_def, E'  if e.id is null then\n    v_du := facturation.debut_de_la_suite(p_licence, p_jour);',
    E'  if e.id is null then\n    select min(h.effet_du) into v_origine from facturation.forfait_historique h where h.licence_id = p_licence;\n    v_du := facturation.debut_de_la_suite(p_licence, p_jour);');
  if v_neuf = v_def then raise exception 'periode_due : la lecture de la suite est introuvable'; end if;
  execute v_neuf;

  -- Le devis lit l'ancre demandée pour un renouvellement ; une naissance la lit aussi (sinon l'ancre calculée
  -- plus haut serait perdue au chiffrage).
  v_def := pg_get_functiondef('facturation.devis_de_periode(uuid,text,date,jsonb)'::regprocedure);
  v_neuf := replace(v_def, 'v_ancre := case when p_cause = ''renouvellement''',
                           'v_ancre := case when p_cause in (''renouvellement'', ''naissance'')');
  if v_neuf = v_def then raise exception 'devis_de_periode : la lecture de l''ancre est introuvable'; end if;
  execute v_neuf;
end
$mig$;

commit;
