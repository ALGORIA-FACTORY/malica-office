-- Une pièce rangée sans établissement prend celui par défaut de sa société (29 décembre 2026).
--
-- Constat : la société des photos se choisit avant de les ranger. Pour une autre société que celle
-- ouverte, l'appareil ne connaît pas l'établissement (et hors ligne il ne peut pas le demander) :
-- la pièce entrait sans établissement.
--
-- Ce que ce fichier pose : `capture_piece_register` donne à une pièce dont l'établissement n'est pas
-- dit celui par défaut de SA société, parmi ceux qui ne sont pas fermés. Dit, il est gardé.
-- Un envoi qui présente la même clé au même instant rend la même pièce : l'inscription et la
-- reprise sont deux instructions. Le reste est inchangé.

begin;

CREATE OR REPLACE FUNCTION public.capture_piece_register(p_tenant uuid, p_source text, p_storage_path text, p_idempotency_key text, p_entity uuid DEFAULT NULL::uuid, p_vis app.vis_t DEFAULT 'partage'::app.vis_t, p_sha256 text DEFAULT NULL::text, p_page_count smallint DEFAULT NULL::smallint, p_document_kind text DEFAULT NULL::text, p_source_piece uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_nouvelle boolean;
  v_source uuid;
  v_tenant_source uuid;
  v_vis_source app.vis_t;
  v_vis app.vis_t := p_vis;
begin
  if p_document_kind is not null
     and not exists (select 1 from ref.document_types d where d.code = p_document_kind) then
    raise exception '%', app.refus_avec_valeurs('refus.referentiel.type_de_document', 'type', (p_document_kind)::text)
      using errcode = 'foreign_key_violation';
  end if;

  -- La pièce source doit être du MÊME dossier. Sinon le lien pointerait hors
  -- du dossier et la RLS rendrait un reçu orphelin sans dire pourquoi.
  if p_source_piece is not null then
    -- Une pièce issue d'une version précédente l'est de sa version courante :
    -- rien de nouveau ne s'accroche à une version gelée, et le côté est celui
    -- de la courante.
    select id, tenant_id, vis into v_source, v_tenant_source, v_vis_source
      from capture.pieces where id = app.version_courante(p_source_piece);
    if v_tenant_source is null or v_tenant_source <> p_tenant then
      raise exception 'refus.introuvable.piece'
        using errcode = '42501';
    end if;
    -- Une pièce dérivée a la visibilité de sa source, quoi qu'on déclare :
    -- jamais partagée si sa source ne l'est pas.
    v_vis := v_vis_source;
  end if;

  insert into capture.pieces (tenant_id, entity_id, vis, source, storage_path,
                              sha256, page_count, idempotency_key,
                              document_kind, document_kind_statut, source_piece_id, type_declare)
  values (p_tenant,
          coalesce(p_entity, (select e.id from identity.entities e
                               where e.tenant_id = p_tenant and e.archived_at is null
                               order by e.is_default desc, e.created_at, e.id
                               limit 1)),
          v_vis, p_source, p_storage_path,
          p_sha256, p_page_count, p_idempotency_key,
          p_document_kind,
          -- Sans type déclaré : à déterminer, la lecture tranchera.
          -- Type déclaré sur une pièce DÉRIVÉE : confirmé — Malica l'a faite.
          -- Type déclaré sur une pièce autonome : à confirmer, la lecture a
          -- le dernier mot.
          case
            when p_document_kind is null then 'a_determiner'
            when v_source is not null then 'confirme'
            else 'a_confirmer'
          end,
          v_source,
          -- Le type que la personne déclare à l'import d'une pièce autonome : gardé tel
          -- quel, jamais écrasé par une lecture (23 décembre 2026).
          case when v_source is null then p_document_kind end)
  on conflict (tenant_id, idempotency_key) do nothing
  returning id into v_id;
  v_nouvelle := v_id is not null;

  -- La clé a déjà sa pièce. Elle se retrouve par une instruction à part : celle-ci voit la pièce
  -- qu'un autre envoi vient de valider, et les règles de lecture s'y appliquent comme ailleurs.
  if not v_nouvelle then
    update capture.pieces
       set updated_at = now()
     where tenant_id = p_tenant and idempotency_key = p_idempotency_key
    returning id into v_id;
    if v_id is null then
      raise exception 'refus.geste.non_permis' using errcode = '42501';
    end if;
  end if;

  -- Un renvoi (même clé) rend la même pièce, et n'est pas une capture de plus.
  if v_nouvelle then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (p_tenant, auth.uid(), 'piece.captured', 'capture', 'pieces', v_id,
            jsonb_build_object('source', p_source, 'document_kind', p_document_kind,
                               'source_piece_id', v_source));
  end if;

  return v_id;
end
$function$;

commit;
