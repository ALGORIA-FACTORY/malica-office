-- « Parler à Malica » calcule aussi avec un nombre écrit en lettres.
--
-- La personne écrit « sept mois de retard ». Le calcul n'admettait que les nombres écrits en chiffres :
-- il refusait 7, et la réponse s'ouvrait sur ce refus. Les mots de nombre existent déjà en base, par
-- pack et par langue (`ref.nombres_en_lettres`), pour les montants des pièces : la configuration de
-- l'assistant les rend, et le code n'en écrit aucun (R4).
--
-- Même fonction, une clé de plus.

begin;

create or replace function public.assistant_configuration()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  return (
  with c as (
    select k.id, k.texte, k.decide_le from plateforme.assistant_consignes k
     order by k.decide_le desc, k.id desc limit 1
  ), r as (
    select to_jsonb(g) - 'decide_par' - 'motif' as j, g.modele_courant, g.modele_difficile
      from plateforme.assistant_reglages g
     order by g.decide_le desc, g.id desc limit 1
  )
  select jsonb_build_object(
    'consigne', (select jsonb_build_object('id', c.id, 'texte', c.texte, 'decide_le', c.decide_le) from c),
    'reglage', (select r.j from r),
    'tarifs', coalesce((
      select jsonb_agg(jsonb_build_object(
               'model', p.model, 'role', p.role,
               'in', p.price_in_per_mtok, 'out', p.price_out_per_mtok)
             order by p.model, p.role)
        from agents.model_pricing p, r
       where (p.model in (r.modele_courant, r.modele_difficile) or p.role = 'recherche_web')
         and p.effective_from <= current_date
         and (p.effective_to is null or p.effective_to > current_date)), '[]'::jsonb),
    'plafond', app.plafond_de_l_assistant(),
    -- Ce qui rend un chiffre liant ; absent, la garde juge tout chiffre.
    'garde', (select jsonb_build_object(
                'marques_liantes', to_jsonb(g.marques_liantes),
                'entier_liant_des', g.entier_liant_des)
                from plateforme.assistant_gardes g
               order by g.decide_le desc, g.id desc limit 1),
    -- Le mode de relecture ; absent, le serveur retient.
    'relecture', (select l.mode from plateforme.assistant_relectures l
                   order by l.decide_le desc, l.id desc limit 1),
    -- Quand le corpus ne répond pas ; absent, la garde retire comme avant.
    'sans_texte', (select l.sans_texte from plateforme.assistant_relectures l
                    order by l.decide_le desc, l.id desc limit 1),
    -- Ce qu'un chiffre de mémoire doit porter pour partir marqué ; vide, rien ne se marque.
    'unites_marquables', (select to_jsonb(l.unites_marquables) from plateforme.assistant_relectures l
                           order by l.decide_le desc, l.id desc limit 1),
    -- La recherche sur internet ; absente ou coupée, l'outil n'est pas offert au modèle.
    'web', (select jsonb_build_object(
              'active', l.web = 'active',
              'outil', l.web_outil,
              'recherches_max', l.web_recherches_max)
              from plateforme.assistant_relectures l
             order by l.decide_le desc, l.id desc limit 1),
    -- Les mots de nombre des packs en vigueur : « sept mois » se calcule comme « 7 mois ».
    'nombres_en_lettres', coalesce((
      select jsonb_agg(distinct jsonb_build_object('mot', n.mot, 'nature', n.nature, 'valeur', n.valeur))
        from ref.nombres_en_lettres n
       where n.valid_from <= current_date
         and (n.valid_to is null or n.valid_to >= current_date)), '[]'::jsonb)));
end
$function$;

revoke all on function public.assistant_configuration() from public, anon;
grant execute on function public.assistant_configuration() to authenticated;

commit;
