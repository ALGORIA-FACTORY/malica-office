-- Combien de règles de droit une réponse peut consulter : un réglage, plus un nombre écrit dans le code.
--
-- Constat du 30 décembre 2026 : le serveur refusait la troisième consultation du droit dans une même
-- réponse. Une question qui croise l'impôt, la TVA, l'autorisation d'exercer et le contrat de travail
-- en demande une par règle ; les dernières n'étaient jamais lues, et la réponse disait que le texte
-- manquait. La limite reste, contre une boucle, et passe de deux à quatre.
--
-- `assistant_configuration` rend la ligne entière : la colonne y arrive sans la réécrire.
-- `assistant_regler` recopie la valeur en vigueur, que l'écran ne propose pas.

begin;

alter table plateforme.assistant_reglages
  add column if not exists conseils_max integer not null default 4
  constraint assistant_reglages_conseils_max_check check (conseils_max between 1 and 8);

comment on column plateforme.assistant_reglages.conseils_max is
  'Consultations du droit au plus dans une réponse : une par règle que la question touche.';

CREATE OR REPLACE FUNCTION plateforme.assistant_regler(p_modele_courant text, p_modele_difficile text, p_longueur_difficile integer, p_mots_difficiles text[], p_effort_courant text, p_effort_difficile text, p_reflexion_courant text, p_reflexion_difficile text, p_iterations_max integer, p_sortie_max_jetons integer, p_tours_transmis integer, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_modele text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if coalesce(btrim(p_motif), '') = ''
     or p_effort_courant not in ('low', 'medium', 'high')
     or p_effort_difficile not in ('low', 'medium', 'high')
     or p_reflexion_courant not in ('disabled', 'between_tools', 'adaptive')
     or p_reflexion_difficile not in ('disabled', 'between_tools', 'adaptive')
     or p_iterations_max not between 1 and 12
     or p_sortie_max_jetons not between 256 and 16384
     or p_tours_transmis not between 0 and 40
     or p_longueur_difficile not between 40 and 4000 then
    raise exception 'refus.assistant.saisie' using errcode = 'check_violation';
  end if;
  -- R8 : un modèle sans tarif en vigueur s'exécuterait sans coût journalisé.
  foreach v_modele in array array[p_modele_courant, p_modele_difficile] loop
    if not exists (select 1 from agents.model_pricing p
                    where p.model = v_modele and p.role = 'chat' and p.provider = 'anthropic'
                      and p.effective_from <= current_date
                      and (p.effective_to is null or p.effective_to > current_date)) then
      raise exception 'refus.assistant.modele_sans_tarif'
        using errcode = '22023', detail = v_modele;
    end if;
  end loop;
  insert into plateforme.assistant_reglages
    (modele_courant, modele_difficile, longueur_difficile, mots_difficiles,
     effort_courant, effort_difficile, reflexion_courant, reflexion_difficile,
     iterations_max, sortie_max_jetons, tours_transmis, conseils_max, motif, decide_par)
  values
    (p_modele_courant, p_modele_difficile, p_longueur_difficile, coalesce(p_mots_difficiles, '{}'),
     p_effort_courant, p_effort_difficile, p_reflexion_courant, p_reflexion_difficile,
     p_iterations_max, p_sortie_max_jetons, p_tours_transmis,
     -- L'écran ne le propose pas : un autre réglage changé ne doit pas l'effacer.
     (select g.conseils_max from plateforme.assistant_reglages g order by g.decide_le desc, g.id desc limit 1),
     btrim(p_motif), auth.uid())
  returning id into v_id;
  return (select to_jsonb(g) - 'decide_par' from plateforme.assistant_reglages g where g.id = v_id);
end
$function$;

commit;
