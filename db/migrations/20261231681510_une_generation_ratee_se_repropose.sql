-- ======================================================================
--  Une génération ratée ne condamne plus son format (25 décembre 2026).
--
--  Revue du moteur, EC-07 : la clé `generation_recette:<signature>` était posée
--  une fois pour toutes, avec `on conflict do nothing`. Une panne qui épuisait
--  les reprises, ou un refus, et ce format n'avait plus jamais de recette.
--
--  La clé compte désormais les générations finies sans recette, comme la
--  lecture d'une pièce après un échec. Trois règles :
--    - une génération vivante (à faire, prise, en panne) : aucune autre ;
--    - finie par une panne : le prochain exemple en propose une nouvelle ;
--    - finie par un refus ou une erreur : la même demande recevrait la même
--      réponse, et se paierait. Il faut autant d'exemples NOUVEAUX que le seuil
--      `fabrique.seuil.generation.pieces_min` (celui du cabinet compris).
--
--  Seul le corps change : signature, propriétaire et droits restent.
-- ======================================================================

begin;

create or replace function fabrique.generation_proposer(p_tenant uuid, p_signature text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min      numeric;
  v_pieces   integer;
  v_piece    uuid;
  v_travail  uuid;
  v_passees  integer;
  v_vivantes integer;
  v_refusees integer;
begin
  -- Sans borne, on ne propose rien : la fonction lève si elle manque (R4).
  select b.valeur into v_min
    from fabrique.bornes_de_generation(p_tenant) b
   where b.borne = 'pieces_min';

  -- Un format qui a déjà un lecteur n'en redemande pas un.
  if exists (select 1 from fabrique.recettes r
              where r.tenant_id = p_tenant and r.signature_cle = p_signature) then
    return null;
  end if;

  -- Ce que les générations précédentes de ce format sont devenues. Le dernier FAIT dit le refus,
  -- pas l'état : une pièce remplacée rend l'état « refuse » sans qu'aucun modèle ait répondu.
  select count(*),
         count(*) filter (where t.etat in ('a_faire', 'en_cours', 'abandonne', 'en_panne')),
         count(*) filter (where t.dernier_fait in ('refus_metier', 'erreur_technique'))
    into v_passees, v_vivantes, v_refusees
    from fabrique.travaux g
    join fabrique.etat_des_travaux_v t on t.travail_id = g.id
   where g.tenant_id = p_tenant
     and g.nature = 'generation_recette'
     and g.signature_cle = p_signature;
  if v_vivantes > 0 then
    return null;
  end if;

  -- Des PIÈCES DISTINCTES, et seulement les exemples qui nourrissent une recette. Le compte est
  -- celui que l'appelant VOIT : un intrus compte zéro et ne propose rien.
  select count(distinct e.piece_id) into v_pieces
    from fabrique.exemples e
   where e.tenant_id = p_tenant
     and e.signature_cle = p_signature
     and e.usage = 'apprentissage'
     and e.nourrit_une_recette;

  if v_pieces < v_min * (1 + v_refusees) then
    return null;
  end if;

  -- La pièce de rattachement : le dernier exemple qualifié de ce format.
  select e.piece_id into v_piece
    from fabrique.exemples e
   where e.tenant_id = p_tenant
     and e.signature_cle = p_signature
     and e.usage = 'apprentissage'
     and e.nourrit_une_recette
   order by e.qualifie_le desc, e.id desc
   limit 1;

  -- PAS DEUX FOIS : l'index unique départage deux propositions simultanées, qui comptent le même
  -- nombre de générations passées. Zéro ligne rendue veut dire « déjà proposée ».
  insert into fabrique.travaux
    (tenant_id, piece_id, nature, cle_idempotence, signature_cle)
  values
    (p_tenant, v_piece, 'generation_recette',
     'generation_recette:' || p_signature
       || case when v_passees = 0 then '' else ':' || v_passees::text end,
     p_signature)
  on conflict (tenant_id, cle_idempotence) do nothing
  returning id into v_travail;

  return v_travail;
end
$$;

commit;
