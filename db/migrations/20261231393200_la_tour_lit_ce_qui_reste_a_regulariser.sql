-- Inscrire, clore et lire ce qui reste à régulariser (lot S0, suite de 20261231393100).
--
-- Contrat publié pour les lots P1 et S1 (spec de la règle simple, § 4.3) :
--   facturation.a_regulariser_inscrire(paiement uuid, effet text, cle text, detail jsonb) -> void
-- appelée par le sous-bloc d'un effet dont l'échec ne doit PAS défaire le constat de l'argent reçu :
-- l'exception reste attrapée par l'appelant, mais elle est nommée ici, tracée dans le journal d'audit
-- et visible dans la tour. Aucune de ces fonctions n'est accordée à un rôle de connexion : elles
-- s'appellent depuis des fonctions de la base ; la porte de la tour (`paiement_reprendre`, lot S1)
-- est celle qui les atteint, et elle vérifie `app.is_platform()` avant tout.
--
-- Ce lot ne branche rien dans le chemin du paiement : tant que P1 et S1 ne l'appellent pas, aucune
-- ligne ne naît d'elle-même (voir le rapport du lot).

begin;

-- ---------------------------------------------------------------- 1. inscrire
create function facturation.a_regulariser_inscrire(
  p_paiement uuid, p_effet text, p_cle text, p_detail jsonb default '{}'::jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_cle    text := split_part(btrim(coalesce(p_cle, '')), '?', 1);
  v_licence uuid;
  v_payeur  uuid;
  v_acteur  uuid;
  v_tenant  uuid;
begin
  if v_cle = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from facturation.effets_a_regulariser e where e.code = p_effet) then
    raise exception 'refus.regularisation.effet_inconnu' using errcode = 'check_violation';
  end if;
  select p.licence_id, p.payeur_tenant_id, p.cree_par into v_licence, v_payeur, v_acteur
    from facturation.paiements_en_ligne p where p.id = p_paiement;
  if not found then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;

  -- Deux échecs simultanés du même effet n'écrivent pas deux fois la même ligne.
  perform pg_advisory_xact_lock(hashtextextended('a_regulariser:' || p_paiement || ':' || p_effet, 0));

  -- Idempotente : la même cause, encore ouverte pour ce paiement et cet effet, ne se redouble pas.
  if exists (select 1 from facturation.paiements_a_regulariser r
              where r.paiement_id = p_paiement and r.effet = p_effet and r.cle = v_cle
                and not exists (select 1 from facturation.paiements_regularises c
                                 where c.a_regulariser_id = r.id)) then
    return;
  end if;

  insert into facturation.paiements_a_regulariser (paiement_id, effet, cle, detail)
  values (p_paiement, p_effet, v_cle, coalesce(p_detail, '{}'::jsonb));

  -- Le journal d'audit dit le fait. Son locataire : le payeur, sinon la société facturée, sinon
  -- la plateforme ; jamais « pas d'audit » (audit des silences S20). Si aucun n'existe, la ligne
  -- ci-dessus reste, et la tour la montre : elle est la trace, l'audit en est le double.
  v_tenant := coalesce(v_payeur, facturation.societe_facturee(v_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, coalesce(auth.uid(), v_acteur), 'paiement.a_regulariser', 'facturation',
            'paiements_en_ligne', p_paiement,
            jsonb_build_object('effet', p_effet, 'cle', v_cle));
  end if;
end
$function$;
revoke all on function facturation.a_regulariser_inscrire(uuid, text, text, jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. clore
-- Ferme toutes les lignes ouvertes d'un effet de ce paiement, par un acte nommé. Appelée par la
-- porte de reprise de la tour une fois l'effet produit (`repris`) ou l'argent rendu (`rembourse`).
create function facturation.a_regulariser_clore(
  p_paiement uuid, p_effet text, p_issue text, p_motif text)
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_acteur uuid := auth.uid();
  v_n      integer;
  v_tenant uuid;
begin
  if v_acteur is null then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if coalesce(btrim(p_motif), '') = '' or p_issue not in ('repris', 'rembourse') then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('a_regulariser:' || p_paiement || ':' || p_effet, 0));

  with ouvertes as (
    select r.id from facturation.paiements_a_regulariser r
     where r.paiement_id = p_paiement and r.effet = p_effet
       and not exists (select 1 from facturation.paiements_regularises c
                        where c.a_regulariser_id = r.id)
  ), ferme as (
    insert into facturation.paiements_regularises (a_regulariser_id, issue, motif, regularise_par)
    select o.id, p_issue, btrim(p_motif), v_acteur from ouvertes o
    returning 1
  )
  select count(*) into v_n from ferme;
  if v_n = 0 then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;

  select coalesce(p.payeur_tenant_id, facturation.societe_facturee(p.licence_id),
                  plateforme.organisation_de_la_plateforme())
    into v_tenant from facturation.paiements_en_ligne p where p.id = p_paiement;
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, v_acteur, 'paiement.regularise', 'facturation', 'paiements_en_ligne',
            p_paiement,
            jsonb_build_object('effet', p_effet, 'issue', p_issue, 'motif', btrim(p_motif)));
  end if;
  return v_n;
end
$function$;
revoke all on function facturation.a_regulariser_clore(uuid, text, text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. lire
-- Une seule définition de « ouvert » : la tour et ses compteurs la lisent ici. La vue lit avec les
-- droits de son lecteur (security_invoker) ; ses tables ne sont accordées à personne, seule une
-- fonction de la base la lit.
create view facturation.paiements_a_regulariser_ouverts_v with (security_invoker = true) as
  select r.id as ligne_id,
         r.paiement_id,
         r.effet,
         e.porte,
         r.cle,
         r.detail,
         r.constate_le as depuis,
         coalesce(p.payeur_tenant_id, facturation.societe_facturee(p.licence_id)) as societe,
         p.montant_ttc as montant,
         p.devise
    from facturation.paiements_a_regulariser r
    join facturation.effets_a_regulariser e on e.code = r.effet
    join facturation.paiements_en_ligne p on p.id = r.paiement_id
   where not exists (select 1 from facturation.paiements_regularises c
                      where c.a_regulariser_id = r.id);
revoke all on facturation.paiements_a_regulariser_ouverts_v from public, anon, authenticated;

-- Squelette de la vue unique de la tour (audit des silences § 5) : une ligne par objet bloqué.
-- Aujourd'hui, une seule famille : les paiements reçus dont un effet reste à régulariser. Les autres
-- (passages en erreur, descentes refusées, courriels abandonnés, liens non constatés, dossiers
-- fermés, relevés non réglés, licences non servies) s'y ajoutent par les lots qui les nomment, en
-- redéfinissant cette fonction avec les mêmes colonnes.
create function plateforme.a_traiter()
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
    select 'paiement_a_regulariser'::text, v.paiement_id, v.societe, v.montant::numeric,
           v.devise, v.depuis, v.cle, v.porte
      from facturation.paiements_a_regulariser_ouverts_v v
     order by v.depuis, v.ligne_id;
end
$function$;
revoke all on function plateforme.a_traiter() from public, anon;
grant execute on function plateforme.a_traiter() to authenticated;

commit;
