-- Un rayon de l'espace privé se renomme (UX-15, recette du 27 novembre 2026).
--
-- « Aucun moyen de renommer un rayon » : un rayon n'a pas de fiche, c'est le mot que portent les
-- rangements d'une personne (`capture.rangements_prives.rayon`, 20261203090000). Le renommer, c'est
-- changer ce mot sur TOUS ses rangements de la société — les siens, jamais ceux d'un autre, même de
-- même nom : la politique de la table ne lui rend que les lignes dont il est l'auteur.
--
-- Une porte, comme `piece_privee_ranger` : `portier`, security definer, aucune écriture directe.
-- Renommer vers un rayon qui existe déjà les fond (c'est ce que dit le nouveau mot) ; le nom donné à
-- chaque papier ne bouge pas. Le rayon proposé (un code : `sante`) se renomme comme un autre : le mot
-- de la personne remplace alors le code, traduit à l'écran jusque-là.
--
-- _Gardé par_ apps/api/src/l-espace-prive-a-ses-rayons.test.ts, « renommer un rayon ».

begin;

create or replace function public.rayon_renommer(p_tenant uuid, p_ancien text, p_nouveau text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ancien  text := btrim(coalesce(p_ancien, ''));
  v_nouveau text := btrim(coalesce(p_nouveau, ''));
  v_n       integer;
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  if char_length(v_ancien) not between 1 and 40
     or char_length(v_nouveau) not between 1 and 40
     or v_ancien = v_nouveau then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  update capture.rangements_prives
     set rayon = v_nouveau
   where tenant_id = p_tenant and user_id = auth.uid() and rayon = v_ancien;
  get diagnostics v_n = row_count;
  return jsonb_build_object('renommes', v_n);
end
$$;

comment on function public.rayon_renommer(uuid, text, text) is
  'Change le mot d''un rayon sur tous les rangements privés de l''appelant dans la société (UX-15).';

alter function public.rayon_renommer(uuid, text, text) owner to portier;
revoke all on function public.rayon_renommer(uuid, text, text) from public, anon;
grant execute on function public.rayon_renommer(uuid, text, text) to authenticated;

commit;
