-- Le rattachement d'une société à la licence de son dirigeant se dit (R-15).
--
-- Cause. `facturation.societe_rejoint_la_licence_du_dirigeant` (dernier corps : 20261228100000)
-- écrit l'audit `licence.rattachee`, mais personne n'en est averti. Le rattachement se fait aussi
-- sans geste du dirigeant (`dirigeant_arrive`, une société créée par sa comptabilité) : il apprenait
-- par sa facture qu'une société de plus partageait son abonnement.
--
-- Ce que pose cette migration, au plus petit changement :
--   1. le gabarit `licence.rattachee`, canal `app`, fr/en/ar (aucun courriel : l'avis est une
--      information, le dossier de la société le montre) ;
--   2. `societe_rejoint_la_licence_du_dirigeant` : une ligne de plus, `notif.emettre` à la société
--      rattachée, après l'audit, une fois par société (clé du sujet). Corps inchangé sinon.
--
-- _Gardé par_ apps/api/src/facturation/le-rattachement-a-la-licence-se-dit.test.ts.

begin;

insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton)
values
  ('licence.rattachee', 'app', 'fr', null,
   '{{societe}} rejoint votre abonnement',
   'La société {{societe}} est désormais rattachée à votre abonnement Malica Office.',
   null, null, date '2026-12-03', 'en_cours'),
  ('licence.rattachee', 'app', 'en', null,
   '{{societe}} joins your subscription',
   'The company {{societe}} is now attached to your Malica Office subscription.',
   null, null, date '2026-12-03', 'en_cours'),
  ('licence.rattachee', 'app', 'ar', null,
   'انضمّت {{societe}} إلى اشتراككم',
   'أصبحت الشركة {{societe}} مرتبطة باشتراككم في Malica Office.',
   null, null, date '2026-12-03', 'en_cours');

CREATE OR REPLACE FUNCTION facturation.societe_rejoint_la_licence_du_dirigeant(p_tenant uuid, p_au_dela boolean, p_par text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_lic uuid;
begin
  select lo.licence_id into v_lic
    from facturation.licence_organisations lo where lo.tenant_id = p_tenant;
  if v_lic is not null then
    return v_lic;   -- déjà rattachée : on ne la déplace pas.
  end if;
  v_lic := facturation.licence_d_accueil(p_au_dela);
  if v_lic is null then
    return null;
  end if;
  insert into facturation.licence_organisations (licence_id, tenant_id)
  values (v_lic, p_tenant);
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (p_tenant, auth.uid(), 'licence.rattachee', 'facturation', 'licences', v_lic,
          jsonb_build_object('par', p_par));
  -- Le rattachement se dit à la société rattachée (R-15), une fois.
  perform notif.emettre(
    p_tenant, 'licence.rattachee',
    jsonb_build_object('societe', (select o.name from identity.organizations o where o.id = p_tenant),
                       'licence_id', v_lic, 'par', p_par),
    null, 'licence.rattachee:' || p_tenant::text);
  return v_lic;
end
$function$;

commit;
