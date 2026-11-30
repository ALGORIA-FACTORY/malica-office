-- La tour liste les silences que S1b a nommés (lot S1b, audit des silences, R8).
--
-- `plateforme.a_traiter()` est la liste unique de ce qui attend une personne (S0, P1b, S1). Cette
-- migration lui ajoute les familles de S1b sans réécrire celles des autres : les familles sont rendues
-- par `plateforme.a_traiter_s1b()`, et `a_traiter` est RELUE dans sa définition en vigueur puis
-- complétée de deux changements, faits par remplacement de texte et vérifiés (une définition qui ne
-- contient pas le texte attendu arrête la migration au lieu d'être écrasée) :
--   1. la branche des blocages ne rend plus que les deux familles de S1 (les nôtres ont leur porte, celles de
--      S1a leur fonction `a_traiter_suite`) ;
--   2. une ligne « courriel_en_echec » se ferme dès qu'un envoi ultérieur du même sujet, au même
--      destinataire et par le même canal existe, quelle que soit sa décision (parti, ou retenu par une
--      préférence) ;
--   3. cette ligne dit sa porte : `plateforme.notification_reposter` (20261231397920) ;
--   4. la ligne « descente_refusee » dit sa porte (`plateforme.descente_reprogrammer`, 20261231397930) et sa
--      cause comme une clé (`facturation.cle_du_refus`, jamais le texte brut avec ses valeurs).
-- Cette migration doit venir après les migrations qui redéfinissent `a_traiter` (397600, 397700) ; si une
-- autre migration la redéfinit ensuite en entier, elle doit reprendre `a_traiter_s1b()`.
-- Familles de S1b : notification_sans_destinataire, echeance_sans_fuseau, courriel_bloque,
-- recharge_automatique_inoperante, notification_paiement_rejetee.
-- _Gardé par_ apps/api/src/facturation/les-familles-de-la-tour-de-s1b.test.ts et les épreuves de chaque
-- constat.

begin;

create or replace function plateforme.a_traiter_s1b()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
  select x.famille, x.objet_id, x.societe, x.montant, x.devise, x.depuis, x.cle_du_refus, x.porte
    from (
      select b.famille, b.objet as objet_id, b.societe, null::numeric as montant, null::text as devise,
             b.depuis, b.cle as cle_du_refus,
             case b.famille when 'notification_sans_destinataire' then 'plateforme.blocage_clore'
                            else 'public.cabinet_fuseau_definir' end as porte
        from facturation.blocages_ouverts_v b
       where b.famille in ('notification_sans_destinataire', 'echeance_sans_fuseau')
      union all
      select 'courriel_bloque'::text, c.envoi_id, c.tenant_id, null::numeric, null::text, c.depuis,
             c.cle, c.porte
        from notif.courriels_bloques_v c
      union all
      select 'recharge_automatique_inoperante'::text, r.licence_id, r.societe, null::numeric, null::text,
             r.depuis::timestamptz, r.cle, null::text
        from facturation.recharges_automatiques_inoperantes_v r
      union all
      select 'notification_paiement_rejetee'::text, n.objet_id, plateforme.organisation_de_la_plateforme(),
             null::numeric, null::text, n.depuis, n.cle, null::text
        from facturation.notifications_rejetees_v n
    ) x;
end
$function$;
revoke all on function plateforme.a_traiter_s1b() from public, anon;
grant execute on function plateforme.a_traiter_s1b() to authenticated;

do $mig$
declare
  v_def text := pg_get_functiondef('plateforme.a_traiter()'::regprocedure);
  v_nouv text := v_def;
begin
  if position('plateforme.a_traiter_s1b()' in v_def) = 0 then
    v_nouv := replace(v_nouv,
      E'from facturation.blocages_ouverts_v b\n      union all',
      E'from facturation.blocages_ouverts_v b\n       where b.famille in (''demande_non_posee'', ''passage_en_erreur'')\n      union all');
    -- Depuis S1a (397820), la branche des blocages porte déjà un filtre (la licence sans société se lit
    -- dans sa famille propre) : la restriction aux deux familles de S1 s'y ajoute, elle ne le remplace pas.
    v_nouv := replace(v_nouv,
      E'       where not (b.cle = ''refus.facturation.licence_sans_societe''',
      E'       where b.famille in (''demande_non_posee'', ''passage_en_erreur'')\n         and not (b.cle = ''refus.facturation.licence_sans_societe''');
    v_nouv := replace(v_nouv,
      E'and n.decision = ''a_remettre'' and n.cree_le > e.cree_le)',
      E'and n.id <> e.id and n.motif_abandon is distinct from ''canal_en_echec'' and n.cree_le >= e.cree_le)');
    v_nouv := replace(v_nouv,
      E'e.donnees ->> ''cle'', null::text',
      E'e.donnees ->> ''cle'', ''plateforme.notification_reposter''');
    v_nouv := replace(v_nouv,
      E'd.traitee_le, d.motif_fin, null::text',
      E'd.traitee_le, facturation.cle_du_refus(d.motif_fin), ''plateforme.descente_reprogrammer''');
    v_nouv := replace(v_nouv,
      E'    ) x\n   order by x.depuis',
      E'      union all\n      select s.famille, s.objet_id, s.societe, s.montant, s.devise, s.depuis, s.cle_du_refus, s.porte\n        from plateforme.a_traiter_s1b() s\n    ) x\n   order by x.depuis');
    if v_nouv = v_def
       or position('b.famille in (''demande_non_posee'', ''passage_en_erreur'')' in v_nouv) = 0
       or position('n.motif_abandon is distinct from ''canal_en_echec''' in v_nouv) = 0
       or position('plateforme.notification_reposter' in v_nouv) = 0
       or position('plateforme.descente_reprogrammer' in v_nouv) = 0
       or position('plateforme.a_traiter_s1b()' in v_nouv) = 0 then
      raise exception 'a_traiter n''a pas la forme attendue : la migration S1b ne la complète pas';
    end if;
    execute v_nouv;
  end if;
end
$mig$;

commit;
