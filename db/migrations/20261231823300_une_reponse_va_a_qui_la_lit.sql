-- Le jour, les réglages, un arbitrage ou un paiement : la réponse va à qui les lit.
--
-- La suite de `20261231823000` : un identifiant qu'on ne lit pas a la réponse d'un identifiant
-- inconnu ; qui le lit garde la sienne.
--
--   * `public.jour_du_dossier`, `app.relecture_de_nuit`, `app.reglages_du_jugement_a_jour` :
--     le dossier ne compte que s'il est ouvert à la personne (`app.dossier_ouvert`).
--   * `public.arbitrage_decider` : un seul refus « introuvable », sous un seul code.
--   * `public.paiement_encore_du` : le même refus que `public.paiement_verrouiller`, sa voisine.
--   * `app.ecriture_non_contre_passee` et `app.cours_de_la_ligne_conforme` ne servent que le
--     portier : elles lui sont réservées.
--
-- _Vérifié par_ apps/api/src/chaque-fonction-regarde-qui-demande.test.ts (l'inventaire) et
-- apps/api/src/une-fonction-repond-a-qui-lit-le-dossier.test.ts.

begin;

CREATE OR REPLACE FUNCTION public.jour_du_dossier(p_dossier uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (now() at time zone app.fuseau_du_cabinet(
            case when app.dossier_ouvert(p_dossier)
                 then coalesce(app.cabinet_du_parametrage(p_dossier), p_dossier) end))::date
$function$;

CREATE OR REPLACE FUNCTION app.relecture_de_nuit(p_dossier uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_pack uuid;
  v_nuit text;
  v_delai text;
  v_heures numeric;
  v_jour date;
begin
  -- La tour coupe la relecture de nuit pour toute la plateforme
  -- (plateforme.reglages_relecture_nuit.actif) : aucun dossier n'a alors de relecture à
  -- programmer, quel que soit son propre réglage. Sans réglage de la tour, rien non plus.
  if not coalesce((plateforme.relecture_nuit_en_vigueur()).actif, false) then
    return null;
  end if;

  -- Le jour du cabinet qui règle le dossier, dans son fuseau : le calendrier
  -- où il a daté ses réglages.
  v_jour := (now() at time zone app.fuseau_du_cabinet(
              case when app.dossier_ouvert(p_dossier)
                   then coalesce(app.cabinet_du_parametrage(p_dossier), p_dossier) end))::date;
  select j.id into v_pack
    from identity.organizations o
    join ref.jurisdiction_packs j on j.jurisdiction = o.jurisdiction
   where o.id = p_dossier
     and j.effective_from <= v_jour
     and (j.effective_to is null or j.effective_to >= v_jour)
   order by j.effective_from desc
   limit 1;
  if v_pack is null then
    raise exception 'refus.referentiel.pack_absent' using errcode = 'no_data_found';
  end if;

  select max(r.valeur) filter (where r.code = 'lecture.relecture_nuit'),
         max(r.valeur) filter (where r.code = 'lecture.relecture_delai_heures')
    into v_nuit, v_delai
    from app.reglage_comptable(p_dossier, v_pack, v_jour) r
   where r.code in ('lecture.relecture_nuit', 'lecture.relecture_delai_heures');

  if v_nuit is null or v_nuit = 'coupee' then
    return null;
  end if;
  if v_nuit <> 'active' or v_delai is null or v_delai !~ '^[0-9]+([.][0-9]+)?$' then
    raise exception 'refus.relecture.reglage_illisible' using errcode = '22023';
  end if;
  v_heures := v_delai::numeric;
  return v_heures;
end
$function$;

CREATE OR REPLACE FUNCTION app.reglages_du_jugement_a_jour(p_dossier uuid, p_controles jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(bool_and(
           (select jsonb_object_agg(r.code, r.valeur)
              from app.reglages_resolus((select case when app.dossier_ouvert(p_dossier) then p_dossier end),
                                        (c -> 'preuves' -> 'reglages' ->> 'pack')::uuid,
                                        (c -> 'preuves' -> 'reglages' ->> 'jour')::date) r
             where c -> 'preuves' -> 'reglages' -> 'valeurs' ? r.code)
           is not distinct from (c -> 'preuves' -> 'reglages' -> 'valeurs')), true)
    from jsonb_array_elements(case when jsonb_typeof(p_controles) = 'array'
                                   then p_controles else '[]'::jsonb end) c
   where jsonb_typeof(c -> 'preuves' -> 'reglages') = 'object'
$function$;

CREATE OR REPLACE FUNCTION public.arbitrage_decider(p_id uuid, p_decision text, p_reponse text, p_article text, p_message text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_a agents.arbitrages%rowtype;
  v_reponse text := nullif(btrim(p_reponse), '');
  v_article text := nullif(btrim(p_article), '');
  v_origine text;
begin
  select * into v_a from agents.arbitrages where id = p_id;
  if v_a.id is null or v_a.cabinet_tenant_id not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.arbitrage' using errcode = '42501';
  end if;
  if p_decision not in ('approuvee', 'corrigee', 'ecartee') then
    raise exception 'refus.arbitrage.decision_inconnue' using errcode = 'check_violation';
  end if;
  if v_a.statut not in ('en_attente', 'repondue') then
    raise exception 'refus.arbitrage.deja_decide' using errcode = 'check_violation';
  end if;
  if v_a.statut = 'repondue' and p_decision = 'ecartee' then
    raise exception 'refus.arbitrage.reponse_envoyee' using errcode = 'check_violation';
  end if;
  if p_decision = 'corrigee' and v_reponse is null then
    raise exception 'refus.reponse.vide' using errcode = 'check_violation';
  end if;

  update agents.arbitrages
     set statut = p_decision,
         reponse_cabinet = case when p_decision = 'corrigee' then v_reponse else null end,
         article_cabinet = case when p_decision = 'corrigee' then v_article else null end,
         decide_par = auth.uid(),
         decide_le = now()
   where id = p_id;

  -- Le message part dans le fil du client, s''il existe encore. Il est signé
  -- Malica dans le fil — c''est elle qui parle au client — mais le journal
  -- d''audit dit qui a décidé.
  if p_message is not null and length(btrim(p_message)) > 0
     and v_a.conversation_id is not null
     and exists (select 1 from agents.conversations c where c.id = v_a.conversation_id) then
    -- La réponse arbitrée est écrite par la BASE, au nom du cabinet qui vient
    -- de décider : la marque d'origine est posée le temps de cette ligne,
    -- puis rendue (20261022440000 réserve ces écritures au serveur).
    v_origine := coalesce(current_setting('malica.origine', true), '');
    perform set_config('malica.origine', 'serveur', true);
    insert into agents.conversation_messages (conversation_id, role, contenu)
    values (v_a.conversation_id, 'assistant', p_message);
    perform set_config('malica.origine', v_origine, true);
  end if;

  perform notif.emettre(v_a.tenant_id, 'conseil.decide', jsonb_build_object('arbitrage_id', p_id, 'decision', p_decision,
                             'conversation_id', v_a.conversation_id, 'theme', v_a.theme));

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_a.tenant_id, auth.uid(),
          case p_decision when 'approuvee' then 'conseil.approuve'
                          when 'corrigee' then 'conseil.corrige'
                          else 'conseil.ecarte' end,
          'agents', 'arbitrages', p_id,
          jsonb_build_object('cabinet', v_a.cabinet_tenant_id, 'depuis', v_a.statut,
                             'article', v_article, 'certitude', v_a.certitude));

  return (select to_jsonb(v) from public.arbitrages_v v where v.id = p_id);
end $function$;

CREATE OR REPLACE FUNCTION public.paiement_encore_du(p_paiement uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p facturation.paiements_en_ligne;
begin
  select * into p from facturation.paiements_en_ligne where id = p_paiement;
  if current_setting('role', true) = 'authenticated'
     and (p.id is null
          or not (facturation.peut_payer(p.licence_id, p.payeur_tenant_id) or app.is_platform())) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  -- Un règlement ne se paie que si chacun de ses paiements est encore ouvert, au montant que la base
  -- rechiffre ce jour : un paiement réglé ou remplacé entre-temps le périme (jamais deux fois le même dû).
  if p.objet = 'reglement' then
    if exists (select 1 from facturation.reglement_membres m
                 join facturation.paiements_en_ligne_v v on v.paiement_id = m.membre_id
                where m.reglement_id = p.id and v.etat in ('paye', 'remplace')) then
      raise exception 'refus.reglement.perime' using errcode = 'check_violation';
    end if;
    if (facturation.reglement_chiffrer(array(select m.membre_id from facturation.reglement_membres m
                                              where m.reglement_id = p.id order by m.ordinal))
          ->> 'ttc')::numeric <> p.montant_ttc then
      raise exception 'refus.paiement.montant_perime' using errcode = 'check_violation';
    end if;
    return true;
  end if;
  if p.objet is distinct from 'facture' then
    if exists (select 1 from facturation.paiements_en_ligne_v v
                where v.paiement_id = p.id and v.etat = 'remplace') then
      raise exception 'refus.paiement.remplace' using errcode = 'check_violation';
    end if;
    if p.objet = 'montee_demandee' and p.payeur_tenant_id is null
       and exists (select 1 from facturation.montees_demandees d
                    where d.id = p.montee_demandee_id
                      and (facturation.demande_a_rechiffrer(d.id) ->> 'ttc')::numeric
                          > (d.devis ->> 'ttc')::numeric) then
      raise exception 'refus.paiement.montant_perime' using errcode = 'check_violation';
    end if;
    return true;
  end if;
  if facturation.reste_du_payable(p.facture_id) <> p.montant_ttc then
    raise exception 'refus.paiement.montant_perime' using errcode = 'check_violation';
  end if;
  return true;
end
$function$;

revoke execute on function app.ecriture_non_contre_passee(uuid) from public, anon, authenticated;
grant execute on function app.ecriture_non_contre_passee(uuid) to portier;
revoke execute on function app.cours_de_la_ligne_conforme(uuid, text, text, numeric)
  from public, anon, authenticated;
grant execute on function app.cours_de_la_ligne_conforme(uuid, text, text, numeric) to portier;

commit;
