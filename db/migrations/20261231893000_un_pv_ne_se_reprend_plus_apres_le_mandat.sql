-- Un procès-verbal ne se reprend plus après la fin du mandat (29 décembre 2026).
--
-- Constat : créer et envoyer un procès-verbal exigent un mandat actif ; `public.pv_modifier`, non.
-- Un brouillon d'un client en archive se modifiait encore, alors que l'archive est en lecture seule.
--
-- Ce que ce fichier pose : la modification suit la règle de l'envoi. Un procès-verbal sans client
-- et un brouillon d'un client sous mandat se modifient comme avant.

begin;

CREATE OR REPLACE FUNCTION public.pv_modifier(p_id uuid, p_titre text, p_avec_participants boolean, p_participants text, p_avec_decisions boolean, p_decisions text, p_sections jsonb, p_chiffres jsonb, p_avec_ton boolean, p_ton text, p_redige_par_malica boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (p_sections is not null and jsonb_typeof(p_sections) <> 'array')
     or (p_chiffres is not null and jsonb_typeof(p_chiffres) <> 'array')
     or (p_titre is not null and btrim(p_titre) = '') then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  -- La même règle que l'envoi : sans mandat actif, le dossier se relit, rien ne s'y ajoute.
  if exists (select 1 from collab.pv_reunions v
              where v.id = p_id and v.client_tenant_id is not null
                and not exists (select 1 from identity.engagements e
                                 where e.cabinet_org_id = v.cabinet_tenant_id
                                   and e.pme_org_id = v.client_tenant_id
                                   and e.status = 'actif')) then
    raise exception 'refus.pv.mandat_inactif' using errcode = '22023';
  end if;
  update collab.pv_reunions
     set titre             = coalesce(p_titre, titre),
         participants      = case when p_avec_participants then p_participants else participants end,
         decisions         = case when p_avec_decisions then p_decisions else decisions end,
         sections          = coalesce(p_sections, sections),
         chiffres          = coalesce(p_chiffres, chiffres),
         -- Des chiffres écrits maintenant sont arrêtés au jour de la réunion
         -- (`arreteDuCumul`, 5 novembre 2026), qu'ils aient changé ou non.
         arrete            = case when p_chiffres is not null then at else arrete end,
         ton               = case when p_avec_ton then p_ton else ton end,
         redige_par_malica = coalesce(p_redige_par_malica, redige_par_malica)
   where id = p_id;
  if not found then
    raise exception 'refus.introuvable.proces_verbal' using errcode = '42501';
  end if;
end
$function$;

commit;
